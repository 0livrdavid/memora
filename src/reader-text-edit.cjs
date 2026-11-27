const {randomUUID}=require('node:crypto');
const BLOCKED='Salve ou cancele a edição antes de sair.';
class ReaderTextEdit{
 constructor(store,library,{confirmationPending=()=>false,notify=()=>{}}={}){Object.assign(this,{store,library,confirmationPending,notify});this.current=null;this.tools=null;}
 status(id){const reason=this.store.closed?'O aplicativo está encerrando.':this.current?.id===id?'Salve ou cancele a edição antes de refazer a transcrição.':this.library.protected(id)?'Aguarde a gravação ou análise desta reunião terminar.':this.confirmationPending()?'Confirme ou cancele a nova transcrição.':'';return {enabled:!reason,reason};}
 guard(){if(this.current){try{this.notify(BLOCKED);}catch{}throw Error(BLOCKED);}}
 data(id,revision){this.guard();const status=this.status(id);if(!status.enabled)throw Error(status.reason);const data=this.library.transcript(id);if(data.revision!==revision)throw Error('A transcrição mudou. Reabra o texto antes de editar.');return data;}
 lease(data,details){const current=this.current={id:data.id,revision:data.revision,token:randomUUID(),...details};this.store.editingSession=data.id;return structuredClone(current);}
 // Retained internally for compatibility with existing segment corrections.
 begin(id,revision,segmentId){const data=this.data(id,revision),segment=data.segments.find(s=>s.segmentId===segmentId);if(!segment)throw Error('Trecho inválido.');return this.lease(data,{kind:'segment',segmentId,segment:{text:segment.text,startMs:segment.startMs,endMs:segment.endMs,speakerId:segment.speakerId,source:segment.source}});}
 async beginWord(id,revision,segmentId,offset,stillViewing=()=>true){
  this.tools=await import('./edit-text.mjs');const data=this.data(id,revision);if(!stillViewing())throw Error('A reunião mudou. Abra o texto desejado novamente.');const segment=data.segments.find(s=>s.segmentId===segmentId),word=segment&&this.tools.wordAt(segment.text,offset);if(!word)throw Error('Selecione uma palavra do texto para editar.');
  return this.lease(data,{kind:'word',segmentId,word,segment:{text:segment.text,startMs:segment.startMs,endMs:segment.endMs,speakerId:segment.speakerId,source:segment.source}});
 }
 async beginBlock(id,revision,blockIndex,stillViewing=()=>true){
  const [{transcriptBlocks},tools]=await Promise.all([import('./transcript-blocks.mjs'),import('./edit-text.mjs')]);this.tools=tools;const data=this.data(id,revision);if(!stillViewing())throw Error('A reunião mudou. Abra o bloco desejado novamente.');const block=Number.isInteger(blockIndex)&&blockIndex>=0&&transcriptBlocks(data.segments)[blockIndex];if(!block)throw Error('Bloco inválido.');
  const parts=block.phrases.map((phrase,index)=>{const segment=data.segments[phrase.segmentIndex];return {partId:'part-'+index,segmentId:segment.segmentId,text:phrase.text,start:phrase.textStart,end:phrase.textEnd,startMs:phrase.startMs,endMs:phrase.endMs,approximate:Boolean(phrase.approximate)};});
  return this.lease(data,{kind:'block',blockIndex,startMs:block.startMs,endMs:block.endMs,speakerId:block.speakerId,source:block.source,parts});
 }
 require(id,token){if(!this.current||this.current.id!==id||this.current.token!==token)throw Error('Edição desatualizada. O rascunho não foi salvo.');return this.current;}
 save(id,token,payload){
  const current=this.require(id,token);let data;
  if(current.kind==='segment')data=this.library.textEdits.save(id,current.revision,current.segmentId,payload);
  else{
   const before=this.library.transcript(id);if(before.revision!==current.revision)throw Error('A transcrição mudou. Seu rascunho foi mantido; cancele para carregar a versão atual.');
   if(current.kind==='word'){
    if(!this.tools.singleWord(payload))throw Error('Digite apenas uma palavra, com até 200 caracteres e sem espaços. Para editar frases, use Editar.');
    const segment=before.segments.find(s=>s.segmentId===current.segmentId),w=current.word;if(!segment||segment.text.slice(w.start,w.end)!==w.text)throw Error('A palavra mudou. Seu rascunho foi mantido.');
    const patched=this.tools.patchParts(before.segments,[{partId:'word',segmentId:current.segmentId,...w}],[{partId:'word',text:payload}]);data=this.library.textEdits.saveMany(id,current.revision,patched.updates);current.word={start:w.start,end:w.start+payload.length,text:payload};
   }else{
    const patched=this.tools.patchParts(before.segments,current.parts,payload);data=this.library.textEdits.saveMany(id,current.revision,patched.updates);current.parts=patched.parts;
   }
  }
  current.revision=data.revision;return data;
 }
 end(id,token){this.require(id,token);this.current=null;this.store.editingSession=null;return true;}
 abandon(){this.current=null;this.store.editingSession=null;}
}
module.exports={ReaderTextEdit,BLOCKED};
