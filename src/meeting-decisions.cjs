const path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {readAnnotation,writeAnnotation}=require('./meeting-annotations.cjs');
const object=v=>v&&typeof v==='object'&&!Array.isArray(v),segmentID=v=>typeof v==='string'&&/^seg-[a-f0-9]{24}-\d+$/.test(v);
class MeetingDecisions{
 constructor(library){this.library=library;}
 file(id){return path.join(this.library.session(id).directory,'meeting-decisions.json');}
 read(id){
  const v=readAnnotation(this.file(id),{schemaVersion:1,byRevision:{}});
  if(v.schemaVersion!==1||!object(v.byRevision)||Object.entries(v.byRevision).some(([rev,scope])=>!/^[a-f0-9]{64}$/.test(rev)||!object(scope)||!Array.isArray(scope.actions)||scope.actions.length>500||new Set(scope.actions.map(a=>a?.id)).size!==scope.actions.length||scope.actions.some(a=>!object(a)||typeof a.id!=='string'||!['hide-group','hide-segment','merge'].includes(a.type)||typeof a.active!=='boolean'||typeof a.at!=='string'||!Number.isFinite(Date.parse(a.at))||!Array.isArray(a.segmentIds)||!a.segmentIds.length||a.segmentIds.length>100000||a.segmentIds.some(s=>!segmentID(s))||typeof a.label!=='string'||a.label.length>400||a.type==='merge'&&(typeof a.targetId!=='string'||a.reviewedAtBySegment!==undefined&&(!object(a.reviewedAtBySegment)||Object.entries(a.reviewedAtBySegment).some(([k,v])=>!segmentID(k)||typeof v!=='string'))))))throw Error('Decisões da reunião inválidas. Nenhum texto original foi exposto como substituto.');
  return v;
 }
 project(data,{management=false}={}){
  const stored=this.read(data.id),actions=stored.byRevision[data.rawRevision]?.actions||[],all=data.segments.map(s=>({...s})),existingIds=new Set(all.map(s=>s.segmentId));
  if(Object.entries(stored.byRevision).some(([rev,scope])=>rev!==data.rawRevision&&scope.actions.some(a=>a.active)))data.decisionNotice='Há decisões de outro resultado desta reunião. Remoções e junções são específicas de cada resultado; revise novamente esta transcrição.';
  for(const a of actions.filter(a=>a.active)){
   const ids=new Set(a.segmentIds);if(a.segmentIds.some(id=>!existingIds.has(id)))throw Error('Decisão aponta para trecho indisponível. Revise antes de usar o texto.');
   for(const s of all.filter(s=>ids.has(s.segmentId))){
    if(a.type==='merge'){
     if((a.reviewedAtBySegment?.[s.segmentId]||'')!==(s.reviewedAt||''))continue;
     const target=data.speakers.find(p=>p.id===a.targetId);if(!target)throw Error('Destino de junção indisponível. Revise as decisões antes de usar o texto.');
     s.preMergeSpeakerId??=s.speakerId;s.speakerId=target.id;s.speakerName=target.name||target.label;s.nameOrigin='user-merged';s.merged=true;
    }else s.excluded=true;
   }
  }
  const active=actions.filter(a=>a.active);if(actions.length)data.revision=createHash('sha256').update(data.revision+JSON.stringify(actions)).digest('hex');
  data.segments=all.filter(s=>!s.excluded);
  const used=new Set(data.segments.map(s=>s.speakerId));
  const names=this.library.speakerNames(data.id,data.resultId),named=s=>Boolean(s.name?.trim()&&(s.manual||s.self||s.autoNamed||s.name!==s.label||names[s.id]?.trim()));
  const groups=data.speakers.map(s=>({...s,named:named(s)}));
  if(active.length)data.speakers=data.speakers.filter(s=>used.has(s.id));
  data.decisionsSummary={excludedSegments:all.filter(s=>s.excluded).length,activeActions:active.length};
  if(management)data.speakerReview={speakers:groups.filter(s=>all.some(seg=>seg.speakerId===s.id)),segments:all,actions:active.map(a=>({id:a.id,type:a.type,label:a.label,count:a.segmentIds.length}))};
  return data;
 }
 prepare(id,revision,selection){
  const l=this.library;if(l.store.closed||l.protected(id))throw Error('Aguarde a gravação, análise ou edição terminar.');
  const d=l.transcript(id,{management:true});if(d.revision!==revision)throw Error('A transcrição mudou. Reabra a reunião antes de decidir.');
  if(!object(selection)||Object.keys(selection).some(k=>!['type','speakerId','segmentId','targetId','actionId'].includes(k)))throw Error('Decisão inválida.');
  const review=d.speakerReview,group=review.speakers.find(s=>s.id===selection.speakerId);let segments,label;
  if(selection.type==='undo'){
   const action=review.actions.find(a=>a.id===selection.actionId);if(!action)throw Error('Decisão desatualizada.');
   return {type:'undo',actionId:action.id,label:'Desfazer: '+action.label,count:action.count,rawRevision:d.rawRevision};
  }
  if(selection.type==='hide-segment'){
   const s=review.segments.find(s=>s.segmentId===selection.segmentId&&!s.excluded);if(!s)throw Error('Trecho indisponível ou já removido.');segments=[s];label='Remover trecho da reunião';
  }else if(['hide-group','merge'].includes(selection.type)){
   if(!group||!d.speakers.some(s=>s.id===group.id))throw Error('Falante indisponível nesta reunião.');
   segments=review.segments.filter(s=>s.speakerId===group.id);
   if(selection.type==='merge'){
    const target=review.speakers.find(s=>s.id===selection.targetId&&s.id!==group.id&&s.named&&d.speakers.some(p=>p.id===s.id));if(!target)throw Error('Escolha outra pessoa já nomeada e presente nesta reunião.');
    label='Juntar '+(group.name||group.label)+' ('+group.id+') com '+target.name+' ('+target.id+')';
   }else label='Remover '+(group.name||group.label)+' da reunião';
  }else throw Error('Decisão inválida.');
  if(!segments?.length)throw Error('Nenhum trecho selecionado.');
  return {type:selection.type,targetId:selection.type==='merge'?selection.targetId:undefined,segmentIds:segments.map(s=>s.segmentId),reviewedAtBySegment:Object.fromEntries(segments.map(s=>[s.segmentId,s.reviewedAt||''])),label:label.slice(0,400),count:segments.length,rawRevision:d.rawRevision};
 }
 apply(id,revision,selection){
  const plan=this.prepare(id,revision,selection),all=this.read(id),scope=all.byRevision[plan.rawRevision]||={actions:[]};
  if(plan.type==='undo')scope.actions.find(a=>a.id===plan.actionId).active=false;
  else{if(scope.actions.length>=500)throw Error('Limite de decisões desta reunião atingido.');scope.actions.push({id:randomUUID(),type:plan.type,active:true,at:new Date().toISOString(),segmentIds:plan.segmentIds,label:plan.label,...(plan.targetId?{targetId:plan.targetId,reviewedAtBySegment:plan.reviewedAtBySegment}:{})});}
  if(Buffer.byteLength(JSON.stringify(all,null,2))>2*1024*1024)throw Error('Limite de decisões desta reunião atingido.');
  writeAnnotation(this.file(id),all);return this.library.transcript(id,{management:true});
 }
}
module.exports={MeetingDecisions};
