const fs=require('node:fs'),path=require('node:path');
const {randomUUID,createHash}=require('node:crypto');
const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {openSource,readPcm,wavHeader,RATE}=require('./meeting-audio.cjs');

const stagingName=/^\.meeting-split-[a-zA-Z0-9]{6}$/;
const sessionName=/^\d{4}-\d{2}-\d{2}T[\d-]+Z-[a-f0-9-]{36}$/;
function exists(file){return Boolean(fs.lstatSync(file,{throwIfNoEntry:false}));}
function json(file,value){fs.writeFileSync(file,JSON.stringify(value,null,2),{flag:'wx',mode:0o600,flush:true});}

function recoverMeetingSplits(root) {
 for(const entry of fs.readdirSync(root,{withFileTypes:true})){
  if(!entry.isDirectory()||!stagingName.test(entry.name))continue;
  const staging=path.join(root,entry.name),journal=path.join(staging,'split.json'),held=path.join(staging,'original');
  try{
   if(!exists(journal)){if(!exists(held))fs.rmSync(staging,{recursive:true,force:true});continue;}
   if(!fs.lstatSync(journal).isFile())continue;
   const {original,parts}=JSON.parse(fs.readFileSync(journal,'utf8'));
   if(!Array.isArray(parts)||parts.length!==2||new Set([original,...parts]).size!==3||![original,...parts].every(name=>typeof name==='string'&&sessionName.test(name)))continue;
   const source=path.join(root,original),published=parts.map(name=>path.join(root,name));
   const prepared=file=>{
    if(!fs.lstatSync(file,{throwIfNoEntry:false})?.isDirectory())return false;
    try{
     const metadata=JSON.parse(fs.readFileSync(path.join(file,'session.json'),'utf8'));
     return metadata.splitOrigin===original.slice(-36)&&metadata.id===path.basename(file).slice(-36)&&
      metadata.sources.length>0&&metadata.sources.every(({key})=>['microphone','computer'].includes(key)&&fs.lstatSync(path.join(file,key+'.wav')).isFile());
    }catch{return false;}
   };
   if(exists(held)&&!exists(source)&&published.every(prepared)){
    fs.rmSync(staging,{recursive:true,force:true});continue;
   }
   if(!exists(source)&&fs.lstatSync(held,{throwIfNoEntry:false})?.isDirectory())fs.renameSync(held,source);
   if(!fs.lstatSync(source,{throwIfNoEntry:false})?.isDirectory())continue;
   for(const file of published){
    if(!fs.lstatSync(file,{throwIfNoEntry:false})?.isDirectory())continue;
    const metadata=JSON.parse(fs.readFileSync(path.join(file,'session.json'),'utf8'));
    if(metadata.splitOrigin===original.slice(-36)&&metadata.id===path.basename(file).slice(-36))fs.rmSync(file,{recursive:true,force:true});
   }
   fs.rmSync(staging,{recursive:true,force:true});
  }catch{ /* Leave an interrupted or unfamiliar transaction available for recovery. */ }
 }
}

function wordBoundary(text,fraction) {
 const target=Math.round(text.length*fraction);
 const matches=[...text.matchAll(/\s+/g)];
 if(!matches.length)return target<text.length/2?0:text.length;
 return matches.reduce((best,item)=>Math.abs(item.index-target)<Math.abs(best-target)?item.index:best,matches[0].index);
}

function segmentsWithin(segments,start,end) {
 const result=[];
 for(const segment of segments){
  if(segment.endMs<=start||segment.startMs>=end)continue;
  const {text}=segment,span=segment.endMs-segment.startMs;
  const first=start<=segment.startMs?0:wordBoundary(text,(start-segment.startMs)/span);
  const last=end>=segment.endMs?text.length:wordBoundary(text,(end-segment.startMs)/span);
  const selected=text.slice(first,last),trimmed=selected.trim();
  if(!trimmed)continue;
  const shift=first+selected.length-selected.trimStart().length;
  const clipped=first!==0||last!==text.length||segment.startMs<start||segment.endMs>end;
  result.push({oldId:segment.segmentId,shift,segment:{
   source:segment.source,speakerId:segment.speakerId,startMs:Math.max(start,segment.startMs)-start,
   endMs:Math.min(end,segment.endMs)-start,text:trimmed,
   approximate:Boolean(segment.approximate||clipped),uncertain:Boolean(segment.uncertain)
  }});
 }
 return result;
}

async function splitMeeting(library,id,atMs) {
 const {store}=library,original=library.session(id),metadata=original.metadata;
 if(library.protected(id)||store.closed)throw Error('Aguarde a operação nesta reunião terminar.');
 const frame=Math.round(atMs*RATE/1000),length=metadata.samples;
 if(!Number.isSafeInteger(frame)||frame<=0||frame>=length||!Number.isSafeInteger(length)||!Number.isFinite(Date.parse(metadata.startedAt)))throw Error('Escolha um ponto entre o início e o fim da gravação.');
 const originalName=path.basename(original.directory);
 if(!sessionName.test(originalName))throw Error('Diretório da gravação inválido.');
 store.splitting.add(id);
 const sources=[],published=[];
 let staging,committed=false;
 try{
  for(const source of metadata.sources){
   try{sources.push({...openSource(original.directory,source.key),meta:source});}
   catch(error){if(error.code!=='ENOENT')throw error;}
  }
  if(!sources.length||Math.max(...sources.map(source=>source.samples))<length)throw Error('Áudio incompleto para dividir.');
  const notes=library.annotations.notes(id),images=library.images.list(id),reader=library.reader(id);
  const comments=reader.hasTranscript?library.annotations.comments(id):null;
  staging=fs.mkdtempSync(path.join(store.root,'.meeting-split-'));
  const title=reader.title;
  const parts=[[0,frame],[frame,length]].map(([start,end],index)=>{
   const partId=randomUUID(),startedAt=new Date(Date.parse(metadata.startedAt)+start*1000/RATE).toISOString();
   const name=startedAt.replace(/[:.]/g,'-')+'-'+partId;
   return {name,start,end,metadata:{schemaVersion:1,id:partId,title:title.slice(0,151).toWellFormed()+' · '+(index+1)+'/2',
    startedAt,endedAt:new Date(Date.parse(metadata.startedAt)+end*1000/RATE).toISOString(),status:'saved',
    sampleRate:RATE,samples:end-start,durationMs:(end-start)*1000/RATE,sources:sources.map(source=>source.meta),
    imported:metadata.imported===true,hasStartTime:metadata.hasStartTime,localOnly:metadata.localOnly===true,splitOrigin:id,
    retroactiveMs:Math.max(0,Math.min(end*1000/RATE,metadata.retroactiveMs||0)-start*1000/RATE),error:null}};
  });
  json(path.join(staging,'split.json'),{original:originalName,parts:parts.map(part=>part.name)});
  for(const part of parts){
   const directory=path.join(staging,part.name),start=part.start*1000/RATE,end=part.end*1000/RATE;
   fs.mkdirSync(directory,{mode:0o700});
   for(const source of sources){
    function* audio(){yield wavHeader((part.end-part.start)*2);yield* readPcm([source],part.start,part.end);}
    await pipeline(Readable.from(audio()),fs.createWriteStream(path.join(directory,source.meta.key+'.wav'),{flags:'wx',mode:0o600,flush:true}));
   }
   const contains=time=>time>=start&&(time<end||part.end===length&&time===end);
   json(path.join(directory,'annotations.json'),{schemaVersion:1,tags:notes.tags,markers:notes.markers.filter(m=>contains(m.timeMs)).map(m=>({...m,timeMs:m.timeMs-start}))});
   for(const image of images.filter(item=>contains(item.timeMs))){
    const {png}=library.images.read(id,image.id),stem=path.join(directory,'image-'+image.id);
    fs.writeFileSync(stem+'.png',png,{flag:'wx',mode:0o600,flush:true});
    json(stem+'.json',{...image,sessionId:part.metadata.id,timeMs:image.timeMs-start});
   }
   if(reader.hasTranscript){
    const segments=segmentsWithin(reader.segments,start,end);
    if(segments.length){
     const raw={schemaVersion:2,resultId:randomUUID(),sessionId:part.metadata.id,startedAt:part.metadata.startedAt,engine:reader.engine,
      speakers:reader.speakers.map(s=>({...s,label:s.name||s.label})),segments:segments.map(item=>item.segment)};
     json(path.join(directory,'transcript.json'),raw);part.metadata.status='completed';
     const revision=createHash('sha256').update(JSON.stringify(raw,null,2)).digest('hex').slice(0,24);
     const items=comments.items.flatMap(item=>{
      if(item.kind==='summary')return [];
      const anchors=(item.anchors||[item]).flatMap(anchor=>{
       const index=segments.findIndex(segment=>segment.oldId===anchor.segmentId);
       if(index<0)return [];
       const segment=segments[index],offset=anchor.start-segment.shift,length=segment.segment.text.length;
       const a=Math.max(0,offset),b=Math.min(length,anchor.end-segment.shift);
       if(a>=b||anchor.quote.slice(a-offset,b-offset)!==segment.segment.text.slice(a,b))return [];
       return [{segmentId:'seg-'+revision+'-'+index,start:a,end:b,quote:segment.segment.text.slice(a,b),timeMs:segment.segment.startMs}];
      });
      return anchors.length?[{...item,...anchors[0],anchors,quote:anchors.map(anchor=>anchor.quote).join(' ')}]:[];
     });
     if(items.length)json(path.join(directory,'reader-comments.json'),{schemaVersion:1,nextNumber:comments.nextNumber,items});
    }
   }
   json(path.join(directory,'session.json'),part.metadata);
  }
  if(store.closed||store.sessions.get(id)!==original)throw Error('A gravação mudou durante a divisão.');
  for(const part of parts){
   const directory=path.join(store.root,part.name);
   if(exists(directory))throw Error('Colisão ao salvar a parte da gravação.');
   fs.renameSync(path.join(staging,part.name),directory);published.push(directory);
  }
  fs.renameSync(original.directory,path.join(staging,'original'));committed=true;
  store.sessions.delete(id);
  for(const part of parts)store.sessions.set(part.metadata.id,{metadata:part.metadata,directory:path.join(store.root,part.name)});
  return {ids:parts.map(part=>part.metadata.id)};
 }finally{
  try{
   if(staging){
    if(!committed)for(const directory of published)fs.rmSync(directory,{recursive:true,force:true});
    fs.rmSync(staging,{recursive:true,force:true});
   }
  }catch{ /* Leave the journal to finish recovery when the app next opens. */ }
  finally{store.splitting.delete(id);}
 }
}

module.exports={recoverMeetingSplits,splitMeeting};
