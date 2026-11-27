const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto'),{ask}=require('./openai-question.cjs');
const running=new WeakSet();
const syntheticDurationMs=5261;
function idle(service){const s=service.store;return !s.active&&!s.job&&!s.recordingReservation&&!s.editingSession&&!s.queueStarting&&!s.transcriptionQueue?.length&&!service.live?.info().active&&!service.summaries?.size;}
async function runDiagnostic(service){
 if(running.has(service))throw Error('Diagnóstico já em andamento.');
 const v=service.settings.value;
 if(!v.enabled||!v.consent||v.fileModel!=='gpt-transcribe'||!v.textModel||!service.vault.status().configured)throw Error('Salve a integração, consentimento, chave e modelos antes do teste.');
 if(!idle(service))throw Error('Finalize gravações, análises, fila e edições antes do teste.');
 running.add(service);
 try{
  const permitted=()=>idle(service)&&service.settings.value.enabled&&service.settings.value.consent;
  const wav=fs.readFileSync(path.join(__dirname,'fixtures/openai-diagnostic.wav'));
  if(wav.length>500000||createHash('sha256').update(wav).digest('hex')!=='90322925b7113a2cfc523321139fead199d23acdc7d993b70bee1f90bb40cfd6')throw Error('Fixture sintética inválida.');
  const transcription=await service.client.transcribe(wav,{model:v.fileModel,language:'pt',audioMs:syntheticDurationMs});
  if(!permitted())throw Error('Estado alterado durante o teste. Pergunta não enviada.');
  const meeting={info:()=>({active:permitted()}),turns:[{id:'synthetic-1',source:'synthetic',startMs:0,endMs:syntheticDurationMs,text:transcription}]};
  const answer=await ask({client:service.client,meeting,model:v.textModel,question:'Quem prepara o relatório e quando ficou a revisão?'});
  return {synthetic:true,transcription,answer,realtimeTested:false,historyCreated:false};
 }finally{running.delete(service);}
}
module.exports={runDiagnostic};
