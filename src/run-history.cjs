const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
// Repeated analyses are one reference. Old entries lack IDs: equal durations are
// conservatively grouped rather than pretending they are independent recordings.
function references(runs){
 const groups=new Map(),legacyDurations=new Set(runs.filter(r=>!r.recordingId).map(r=>r.audioMs));
 for(const r of runs){const id=r.recordingId&&!legacyDurations.has(r.audioMs)?'id:'+r.recordingId:'duration:'+r.audioMs;let values=groups.get(id);if(!values)groups.set(id,values=[]);values.push(r.elapsedMs/r.audioMs);}
 return [...groups.values()].map(values=>{values.sort((a,b)=>a-b);return {ratio:values[Math.floor(values.length/2)],low:values[0],high:values.at(-1)};});
}
class RunHistory{
 constructor(file,{hardware=process.platform+':'+process.arch+':'+os.cpus()[0]?.model,clock=Date.now}={}){this.file=file;this.hardware=hardware;this.clock=clock;this.runs=[];try{const d=JSON.parse(fs.readFileSync(file));if(Array.isArray(d.runs))this.runs=d.runs.filter(r=>r&&Number.isFinite(r.elapsedMs)&&r.elapsedMs>0&&Number.isFinite(r.audioMs)&&r.audioMs>0).slice(-200);}catch{}}
 key(metadata,config){return JSON.stringify([this.hardware,config.backend,config.language,config.threads,metadata.sources.map(s=>s.key).sort(),'large-v3:int8:nemotron:q8:v2']);}
 estimate(metadata,config){
  const audioMs=metadata.durationMs*metadata.sources.length,key=this.key(metadata,config),profile=this.runs.filter(r=>r.key===key),comparable=profile.filter(r=>r.audioMs>=audioMs/2&&r.audioMs<=audioMs*2),nearby=profile.filter(r=>r.audioMs>=audioMs/4&&r.audioMs<=audioMs*4);
  const info={count:comparable.length,required:3,profileCount:profile.length,comparableReferences:references(comparable).length};
  if(!Number.isFinite(audioMs)||audioMs<=0)return {available:false,...info};
  const preferred=info.comparableReferences>=3,used=comparable.length?comparable:nearby,refs=references(used);
  // One close measured run is useful as a deliberately wide preliminary range.
  // Extrapolation (up to 4x) needs at least two independent references.
  if(!refs.length||!comparable.length&&refs.length<2)return {available:false,...info};
  const ratios=refs.map(r=>r.ratio).sort((a,b)=>a-b),low=preferred?ratios[Math.floor((ratios.length-1)*.2)]*.8:Math.min(...refs.map(r=>r.low))*.5,high=preferred?ratios[Math.ceil((ratios.length-1)*.8)]*1.25:Math.max(...refs.map(r=>r.high))*2;
  return {available:true,...info,mode:preferred?'comparable':'preliminary',sampleCount:used.length,referenceCount:refs.length,extrapolated:!comparable.length,legacyReferences:used.some(r=>!r.recordingId),lowMs:Math.floor(low*audioMs/30000)*30000,highMs:Math.max(30000,Math.ceil(high*audioMs/30000)*30000),includes:'preparation-transcription-diarization-finalization'};
 }
 record(metadata,config,elapsedMs){const audioMs=metadata.durationMs*metadata.sources.length;if(!Number.isFinite(elapsedMs)||elapsedMs<1||!Number.isFinite(audioMs)||audioMs<=0)return;const recordingId=typeof metadata.id==='string'&&metadata.id?metadata.id:undefined;this.runs.push({key:this.key(metadata,config),audioMs,elapsedMs,at:new Date(this.clock()).toISOString(),...(recordingId?{recordingId}:{})});this.runs=this.runs.slice(-200);fs.mkdirSync(path.dirname(this.file),{recursive:true,mode:0o700});const tmp=this.file+'.tmp';fs.writeFileSync(tmp,JSON.stringify({schemaVersion:1,runs:this.runs}),{mode:0o600});fs.renameSync(tmp,this.file);}
}
module.exports={RunHistory};
