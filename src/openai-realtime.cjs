const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');const {privateJSON}=require('./recordings.cjs');
const ENDPOINT='wss://api.openai.com/v1/realtime?intent=transcription';
class Resample24k{
 constructor(){this.reset();}
 reset(){this.count=0;this.next=0;this.previous=0;}
 push(bytes){const out=[];for(let offset=0;offset<bytes.length;offset+=2){const value=bytes.readInt16LE(offset),index=this.count++;while(this.next<=index*3){const fraction=index?(this.next-(index-1)*3)/3:1;out.push(Math.round(index?this.previous+(value-this.previous)*fraction:value));this.next+=2;}this.previous=value;}return this.encode(out);}
 flush(){const out=[];while(this.next<this.count*3){out.push(this.previous);this.next+=2;}return this.encode(out);}
 encode(values){const bytes=Buffer.alloc(values.length*2);values.forEach((v,i)=>bytes.writeInt16LE(Math.max(-32768,Math.min(32767,v)),i*2));return bytes;}
}
class RealtimeMeeting{
 constructor({store,session,settings,vault,notify=()=>{},onUsage=()=>{},socketFactory,connectTimeout=8000,retryMs=1500,finishTimeout=6000,turnFrames=160000}){
  Object.assign(this,{store,session,settings,vault,notify,onUsage,connectTimeout,retryMs,finishTimeout});this.turnFrames=Math.max(1600,Math.min(160000,turnFrames));this.id=session.metadata.id;this.state='starting';this.error='';this.turns=[];this.channels=new Map();this.stopped=false;this.finishing=false;this.questionPending=false;this.epoch=vault.epoch;
  if(socketFactory)this.socketFactory=socketFactory;else{const W=globalThis.WebSocket;if(!W||!W.toString().includes('WebSocketInit'))throw Error('Este runtime não oferece WebSocket com autenticação protegida; gravação local preservada.');this.socketFactory=(url,options)=>new W(url,options);}
 }
 allowed(){const v=this.settings.value;return !this.stopped&&this.store.active?.metadata.id===this.id&&!this.session.metadata.localOnly&&v.enabled&&v.consent&&v.liveEnabled&&v.liveModel==='gpt-live-transcribe'&&this.vault.status().configured&&this.epoch===this.vault.epoch;}
 start(){if(!this.allowed())return;this.session.metadata.realtimeAttempted=true;this.store.persist(this.session);for(const source of this.session.metadata.sources){const channel={source:source.key,hash:createHash('sha256'),retries:0,generation:0,configured:false,incomplete:false,queue:[],queueFrames:0,pending:[],items:new Map(),early:new Map(),resampler:new Resample24k(),lastEnd:null,turn:null};this.channels.set(source.key,channel);this.connect(channel);}this.notify();}
 connect(c){if(!this.allowed()||this.finishing)return;const generation=++c.generation;c.lost=false;c.configured=false;let socket;try{socket=this.socketFactory(ENDPOINT,{headers:{Authorization:'Bearer '+this.vault.read()}});c.socket=socket;}catch{this.lost(c,generation);return;}
  c.timer=setTimeout(()=>this.lost(c,generation),this.connectTimeout);
  socket.addEventListener('open',()=>{if(c.generation!==generation||!this.allowed()){try{socket.close();}catch{}return;}this.send(c,{type:'session.update',session:{type:'transcription',audio:{input:{format:{type:'audio/pcm',rate:24000},transcription:{model:'gpt-live-transcribe'},turn_detection:null}}}});});
  socket.addEventListener('message',event=>{if(c.generation!==generation||this.stopped)return;try{if(typeof event.data!=='string'||event.data.length>1024*1024)throw Error();this.event(c,JSON.parse(event.data));}catch{this.lost(c,generation);}});
  socket.addEventListener('error',()=>this.lost(c,generation));socket.addEventListener('close',()=>{if(!this.stopped)this.lost(c,generation);});
 }
 send(c,event){if(!this.allowed()||c.socket?.readyState!==1)return false;if(c.socket.bufferedAmount>1024*1024){this.lost(c,c.generation);return false;}try{c.socket.send(JSON.stringify(event));return true;}catch{this.lost(c,c.generation);return false;}}
 event(c,event){if(event.type==='session.updated'){if(event.session?.type&&event.session.type!=='transcription'){this.lost(c,c.generation);return;}clearTimeout(c.timer);c.configured=true;this.state='active';const queue=c.queue;c.queue=[];c.queueFrames=0;for(const item of queue)this.feedChannel(c,item.bytes,item.startFrame);this.notify();return;}
  if(event.type==='error'||event.type==='conversation.item.input_audio_transcription.failed'){this.lost(c,c.generation);return;}
  if(event.type==='input_audio_buffer.committed'){if(c.items.has(event.item_id))return;const turn=c.pending.shift();if(!turn||typeof event.item_id!=='string'){c.incomplete=true;return;}turn.itemId=event.item_id;c.items.set(event.item_id,turn);if(c.early.has(event.item_id)){const events=c.early.get(event.item_id);c.early.delete(event.item_id);for(const e of events)this.event(c,e);}return;}
  if(['conversation.item.input_audio_transcription.delta','conversation.item.input_audio_transcription.completed'].includes(event.type)){
   const turn=c.items.get(event.item_id);if(!turn){if(c.early.size>=100){this.lost(c,c.generation);return;}const events=c.early.get(event.item_id)||[];if(events.length>=100){this.lost(c,c.generation);return;}events.push(event);c.early.set(event.item_id,events);return;}
   if(event.type.endsWith('.delta')){if(typeof event.delta!=='string'||event.delta.length>20000)throw Error();turn.preview=(turn.preview||'')+event.delta;if(turn.preview.length>100000)throw Error();}
   else{
    if(typeof event.transcript!=='string'||event.transcript.length>100000)throw Error();
    const firstCompletion=!turn.completed;
    turn.text=event.transcript;turn.completed=true;turn.preview='';
    if(firstCompletion){
     this.turns.push(turn);
     this.onUsage({model:'gpt-live-transcribe',usage:event.usage,audioMs:turn.frames/16});
    }
   }
   this.notify();
  }
 }
 lost(c,generation){if(this.stopped||generation!==c.generation||c.lost)return;c.lost=true;c.incomplete=true;c.configured=false;clearTimeout(c.timer);for(const item of c.queue)item.bytes.fill(0);c.queue=[];c.queueFrames=0;c.pending=[];c.items.clear();c.early.clear();c.turn=null;c.resampler.reset();try{c.socket?.close();}catch{}this.error='Realtime interrompido em uma fonte. A gravação local continua; a transcrição final usará o fluxo local.';if(!this.finishing&&this.allowed()&&c.retries<1){c.retries++;c.retryTimer=setTimeout(()=>this.connect(c),this.retryMs);}this.notify();}
 feed(id,startFrame,chunks){if(id!==this.id||!this.allowed()||this.finishing)return;const cutoff=Math.ceil((this.session.metadata.retroactiveMs||0)*16);for(const [source,raw]of Object.entries(chunks)){const c=this.channels.get(source);if(!c)continue;const end=startFrame+raw.length/2,from=Math.max(startFrame,cutoff);if(from>=end)continue;const bytes=Buffer.from(raw.buffer,raw.byteOffset+(from-startFrame)*2,(end-from)*2);c.hash.update(bytes);if(!c.configured){c.queue.push({bytes:Buffer.from(bytes),startFrame:from});c.queueFrames+=bytes.length/2;while(c.queueFrames>64000){const old=c.queue.shift();old.bytes.fill(0);c.queueFrames-=old.bytes.length/2;c.incomplete=true;}}else this.feedChannel(c,bytes,from);}}
 feedChannel(c,bytes,startFrame){if(!this.allowed())return;const count=bytes.length/2;if(c.lastEnd!==null&&c.lastEnd!==startFrame){c.incomplete=true;c.resampler.reset();}c.lastEnd=startFrame+count;
  const silent=!bytes.some(v=>v!==0);if(!c.turn&&silent)return;if(!c.turn)c.turn={id:randomUUID(),source:c.source,startMs:startFrame/16,endMs:startFrame/16,frames:0,silence:0,completed:false,approximate:true};
  const encoded=c.resampler.push(bytes);if(!this.send(c,{type:'input_audio_buffer.append',audio:encoded.toString('base64')}))return;c.turn.endMs=(startFrame+count)/16;c.turn.frames+=count;c.turn.silence=silent?c.turn.silence+count:0;
  if(c.turn.frames>=this.turnFrames||c.turn.frames>=1600&&c.turn.silence>=8000)this.commit(c);
 }
 commit(c){if(!c.turn)return;if(c.turn.frames<1600){c.incomplete=true;c.turn=null;c.resampler.reset();return;}const tail=c.resampler.flush();if(tail.length&&!this.send(c,{type:'input_audio_buffer.append',audio:tail.toString('base64')}))return;const turn=c.turn;c.turn=null;c.resampler.reset();c.pending.push(turn);if(!this.send(c,{type:'input_audio_buffer.commit',event_id:'commit_'+turn.id}))c.incomplete=true;}
 info(){const previews=[...this.channels.values()].flatMap(c=>[...c.items.values()].filter(t=>!t.completed&&t.preview).map(t=>({...t,text:t.preview,partial:true})));return {id:this.id,state:this.state,active:!this.stopped&&this.allowed()&&[...this.channels.values()].some(c=>c.configured),error:this.error,questionPending:this.questionPending,turns:[...this.turns,...previews].sort((a,b)=>a.startMs-b.startMs).slice(-60).map(({id,source,startMs,endMs,text,partial})=>({id,source,startMs,endMs,text,partial:partial===true,approximate:true})),notice:'Prévia Realtime · intervalos aproximados; sem identificação de falantes. Nunca substitui a gravação local.'};}
 halt(message='Envio ao vivo encerrado.'){if(this.stopped)return;this.stopped=true;this.error=message;for(const c of this.channels.values()){clearTimeout(c.timer);clearTimeout(c.retryTimer);for(const item of c.queue)item.bytes.fill(0);c.queue=[];c.incomplete=true;try{c.socket?.close();}catch{}}this.stopped=true;this.state='stopped';this.notify();}
 async finish(){if(this.stopped)return this.write(false);this.finishing=true;this.state='finishing';for(const c of this.channels.values()){clearTimeout(c.retryTimer);if(c.queue.length&&!c.configured)c.incomplete=true;if(c.configured)this.commit(c);}this.notify();const until=Date.now()+this.finishTimeout;while(Date.now()<until&&[...this.channels.values()].some(c=>c.pending.length||[...c.items.values()].some(t=>!t.completed))&&this.allowed())await new Promise(r=>setTimeout(r,20));
  const complete=this.allowed()&&[...this.channels.values()].every(c=>!c.incomplete&&!c.pending.length&&[...c.items.values()].every(t=>t.completed));this.stopped=true;this.state='finished';for(const c of this.channels.values()){clearTimeout(c.timer);clearTimeout(c.retryTimer);for(const item of c.queue)item.bytes.fill(0);c.queue=[];try{c.socket?.close();}catch{}}const artifact=this.write(complete);this.notify();return artifact;
 }
 write(complete){if(this.artifact)return this.artifact;const artifact={schemaVersion:1,sessionId:this.id,model:'gpt-live-transcribe',state:complete?'completed':'partial',complete,retroactiveExcluded:true,pcmSHA256:Object.fromEntries([...this.channels.values()].map(c=>[c.source,c.pcmDigest??=(c.hash.digest('hex'))])),turns:this.turns.map(({id,source,startMs,endMs,text})=>({id,source,startMs,endMs,text,approximate:true})),notice:this.error||'Tempos são intervalos de envio, não tempos de palavras. Diarização será local.'};privateJSON(path.join(this.session.directory,'realtime-transcript.json'),artifact);this.artifact=artifact;return artifact;}
}
module.exports={RealtimeMeeting,Resample24k,ENDPOINT};
