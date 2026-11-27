const fs=require('node:fs'),path=require('node:path');
const {normalizeWindow}=require('./transcription-window.cjs');
class ReaderRetranscribe{
 constructor(store,library,{controllerBusy=()=>false,confirm=async()=>false,notify=()=>{}}={}){Object.assign(this,{store,library,controllerBusy,confirm,notify});this.pending=null;}
 emit(){try{this.notify();}catch{}}
 status(id,{ignorePending=false}={}){
  const s=this.library.session(id),m=s.metadata,job=this.store.job,working=job?.id===id;let reason='';
  if(this.store.editingSession===id)reason='Salve ou cancele a edição do trecho antes de refazer a transcrição.';
  else if(this.store.queued?.(id))reason='Esta reunião já está na fila de transcrição.';
  else if(this.pending&&!ignorePending)reason='Confirme ou cancele a nova transcrição.';
  else if(this.store.active)reason='Aguarde a gravação terminar para refazer a transcrição.';
  else if(job)reason=working?'Refazendo esta transcrição · '+(m.progress?.stage==='speakers'?'Diarização':m.progress?.phase||'Análise em andamento'):'Outra reunião está em análise. Aguarde a conclusão ou encerre a análise no painel.';
  else if(this.store.recordingReservation||this.controllerBusy())reason='Aguarde a preparação ou finalização da operação atual.';
  else if(m.audioDeletedAt||!m.sources?.length||m.sources.some(source=>{if(!['microphone','computer'].includes(source.key))return true;try{const file=path.join(s.directory,source.key+'.wav');fs.accessSync(file,fs.constants.R_OK);return !fs.lstatSync(file).isFile();}catch{return true;}}))reason='Áudio indisponível ou incompleto. A transcrição continua disponível para leitura.';
  else if(this.store.closed)reason='O aplicativo está encerrando.';
  else if(!this.store.checkConfig().ready)reason='O processamento local está indisponível. Confira as configurações.';
  let progress=null;
  if(working){
   if(job.cancelled)progress={stage:'cancelling'};
   else if(m.progress)progress={stage:m.progress.stage,phase:m.progress.phase,percent:m.progress.percent};
  }
  return {id,enabled:!reason,reason,working,progress,pending:this.pending?.id===id,lastOutcome:m.status,lastError:['failed','cancelled'].includes(m.status)?m.error:null};
 }
 async request(id,revision,stillViewing=()=>true,range){
  if(this.pending)throw Error('Já existe uma confirmação de transcrição aberta.');
  const ready=this.status(id);if(!ready.enabled)throw Error(ready.reason);
  const before=this.library.reader(id);if(before.revision!==revision)throw Error('A transcrição mudou. Reabra a reunião antes de transcrever.');
  const window=normalizeWindow(range,this.library.session(id).metadata.samples);
  const reservation=this.pending={id};this.emit();
  try{
   if((before.hasTranscript||window)&&!await this.confirm(before,window))return {cancelled:true,id};
   if(!stillViewing())throw Error('A reunião mudou. Abra a transcrição desejada antes de refazer.');
   const checked=this.status(id,{ignorePending:true});if(!checked.enabled)throw Error(checked.reason);
   if(this.library.reader(id).revision!==revision)throw Error('A transcrição mudou durante a confirmação. Reabra a reunião.');
   const done=this.store.transcribe(id,window);done.then(()=>this.emit(),()=>this.emit());
   if(this.store.job?.id!==id){const result=await done;throw Error(result.error||'Não foi possível iniciar a nova transcrição.');}
   return {started:true,id,attempt:this.store.job.attempt};
  }finally{if(this.pending===reservation)this.pending=null;this.emit();}
 }
}
module.exports={ReaderRetranscribe};
