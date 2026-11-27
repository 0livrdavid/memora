const path=require('node:path'),{createHash}=require('node:crypto');
const {readAnnotation,writeAnnotation}=require('./meeting-annotations.cjs');
const LIMIT=20000,MAX_BYTES=2*1024*1024;
function textValue(text){if(typeof text!=='string'||!text.trim()||text.length>LIMIT||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))throw Error('Use de 1 a 20.000 caracteres, sem controles inválidos.');return text.replace(/\r\n?/g,'\n').trim();}
function validParts(parts,text){return Array.isArray(parts)&&parts.length>0&&parts.every((p,i)=>p&&Object.keys(p).every(k=>['textStart','textEnd','startMs','endMs','approximate'].includes(k))&&Number.isInteger(p.textStart)&&Number.isInteger(p.textEnd)&&p.textStart>=0&&p.textEnd>p.textStart&&p.textEnd<=text.length&&(!i||p.textStart>=parts[i-1].textEnd)&&Number.isFinite(p.startMs)&&Number.isFinite(p.endMs)&&p.startMs>=0&&p.endMs>=p.startMs&&typeof p.approximate==='boolean');}
class TranscriptEdits{
 constructor(library){this.library=library;}
 file(id){return path.join(this.library.session(id).directory,'text-edits.json');}
 read(id){const v=readAnnotation(this.file(id),{schemaVersion:1,byRevision:{}}),object=x=>x&&typeof x==='object'&&!Array.isArray(x);if(v.schemaVersion!==1||!object(v.byRevision)||Object.entries(v.byRevision).some(([revision,scope])=>!/^[a-f0-9]{64}$/.test(revision)||!object(scope)||Object.entries(scope).some(([segment,e])=>!/^seg-[a-f0-9]{24}-\d+$/.test(segment)||!object(e)||typeof e.updatedAt!=='string'||!Number.isFinite(Date.parse(e.updatedAt))||typeof e.text!=='string'||e.textParts!==undefined&&!validParts(e.textParts,e.text)||!e.text.trim()||e.text.length>LIMIT||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(e.text))))throw Error('Correções de texto inválidas. O arquivo existente foi preservado.');return v;}
 decorate(data){
  const edits=this.read(data.id).byRevision[data.rawRevision];if(!edits)return data;
  data.segments=data.segments.map(s=>{const entry=edits[s.segmentId];if(!entry)return s;if(entry.textParts?.some(p=>p.startMs<s.startMs||p.endMs>s.endMs))throw Error('Limites das correções inválidos. O arquivo existente foi preservado.');return {...s,originalText:s.text,text:entry.text,...(entry.textParts?{textParts:entry.textParts}:{}),edited:true,editedAt:entry.updatedAt};});
  data.revision=createHash('sha256').update(data.revision+JSON.stringify(edits)).digest('hex');return data;
 }
 save(id,revision,segmentId,text){return this.saveMany(id,revision,[{segmentId,text:textValue(text)}]);}
 saveMany(id,revision,changes){
  const l=this.library;if(l.store.closed)throw Error('O aplicativo está encerrando.');if(l.store.active?.metadata.id===id||l.store.job?.id===id||l.store.queued?.(id))throw Error('Aguarde a gravação ou análise desta reunião terminar.');
  const data=l.transcript(id);if(data.revision!==revision)throw Error('A transcrição mudou. Seu rascunho foi mantido; cancele para carregar a versão atual.');
  if(!Array.isArray(changes)||changes.length>data.segments.length)throw Error('Alterações inválidas.');
  const seen=new Set(),validated=changes.map(change=>{if(!change||typeof change!=='object'||Object.keys(change).some(k=>!['segmentId','text','textParts'].includes(k))||seen.has(change.segmentId))throw Error('Alterações inválidas.');seen.add(change.segmentId);textValue(change.text);const segment=data.segments.find(s=>s.segmentId===change.segmentId);if(!segment)throw Error('Trecho desatualizado. Seu rascunho foi mantido.');if(change.textParts!==undefined&&(!validParts(change.textParts,change.text)||change.textParts.some(p=>p.startMs<segment.startMs||p.endMs>segment.endMs)))throw Error('Limites de trechos inválidos.');return {segment,text:change.text,textParts:change.textParts};});
  if(validated.every(({segment,text})=>text===segment.text))return data;
  const all=this.read(id),scope=all.byRevision[data.rawRevision]||={};
  for(const {segment,text,textParts} of validated){if(text===(segment.originalText??segment.text))delete scope[segment.segmentId];else scope[segment.segmentId]={text,updatedAt:new Date().toISOString(),...(textParts?{textParts}:{})};}
  if(!Object.keys(scope).length)delete all.byRevision[data.rawRevision];
  if(Buffer.byteLength(JSON.stringify(all,null,2))>MAX_BYTES)throw Error('Limite de correções desta reunião atingido. Seu rascunho foi mantido.');
  writeAnnotation(this.file(id),all);return l.transcript(id);
 }
}
module.exports={TranscriptEdits,textValue};
