import {phrases} from './phrases.mjs';
// UTF-16 offsets match DOM ranges and String.slice, including accented/astral text.
export function wordTokens(text){return [...text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’\-‐‑][\p{L}\p{M}\p{N}]+)*/gu)].map(m=>({text:m[0],start:m.index,end:m.index+m[0].length}));}
export function wordAt(text,offset){return Number.isInteger(offset)&&offset>=0?wordTokens(text).find(word=>word.start<=offset&&offset<word.end)||null:null;}
export function singleWord(text){const words=typeof text==='string'&&wordTokens(text);return Boolean(words&&text.length<=200&&words.length===1&&words[0].start===0&&words[0].end===text.length);}
export function patchParts(segments,parts,changes){
 if(!Array.isArray(changes)||changes.length>parts.length)throw Error('Alterações do bloco inválidas.');
 const selected=new Map();
 for(const change of changes){if(!change||typeof change!=='object'||Object.keys(change).some(k=>!['partId','text'].includes(k))||typeof change.text!=='string'||!change.text.trim()||change.text.length>20000||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(change.text)||selected.has(change.partId)||!parts.some(p=>p.partId===change.partId))throw Error('Informe texto válido em cada trecho do bloco, sem apagar todo o trecho.');selected.set(change.partId,change.text);}
 const updates=[],nextParts=parts.map(p=>({...p}));
 for(const segmentId of new Set(parts.filter(p=>selected.has(p.partId)).map(p=>p.segmentId))){
  const segment=segments.find(s=>s.segmentId===segmentId);if(!segment)throw Error('O bloco mudou. Seu rascunho foi mantido.');
  const patches=parts.filter(p=>p.segmentId===segmentId&&selected.has(p.partId)).sort((a,b)=>a.start-b.start);let cursor=0,text='';
  for(const p of patches){if(!Number.isInteger(p.start)||!Number.isInteger(p.end)||p.start<cursor||p.end>segment.text.length||p.end<=p.start||segment.text.slice(p.start,p.end)!==p.text)throw Error('O bloco mudou. Seu rascunho foi mantido.');text+=segment.text.slice(cursor,p.start)+selected.get(p.partId);cursor=p.end;}
  text+=segment.text.slice(cursor);
  const textParts=phrases([segment]).map(part=>{const within=patches.filter(p=>p.start<part.textEnd&&p.end>part.textStart);if(within.some(p=>p.start<part.textStart||p.end>part.textEnd))throw Error('A alteração atravessa limites de trechos.');const shift=patches.filter(p=>p.end<=part.textStart).reduce((n,p)=>n+selected.get(p.partId).length-(p.end-p.start),0),delta=within.reduce((n,p)=>n+selected.get(p.partId).length-(p.end-p.start),0);return {textStart:part.textStart+shift,textEnd:part.textEnd+shift+delta,startMs:part.startMs,endMs:part.endMs,approximate:Boolean(part.approximate)};});
  updates.push({segmentId,text,textParts});
  for(const p of nextParts.filter(p=>p.segmentId===segmentId)){const original=parts.find(x=>x.partId===p.partId),shift=patches.filter(x=>x.end<=original.start).reduce((n,x)=>n+selected.get(x.partId).length-(x.end-x.start),0);p.start=original.start+shift;p.text=selected.get(p.partId)??original.text;p.end=p.start+p.text.length;}
 }
 return {updates,parts:nextParts};
}
