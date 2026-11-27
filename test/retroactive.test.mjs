import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';import {RetroBuffer} from '../src/retro-buffer.mjs';
const require=createRequire(import.meta.url),{Preferences}=require('../src/preferences.cjs'),{RecordingStore}=require('../src/recordings.cjs');
const temporary=t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'memora-retro-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir;};
const pcm=(start,count,channel=0)=>{const data=new Uint8Array(count*2),v=new DataView(data.buffer);for(let i=0;i<count;i++)v.setInt16(i*2,((start+i)%10000)*(channel?-1:1),true);return data;};
const pair=(start,count)=>({microphone:pcm(start,count),computer:pcm(start,count,1)});
test('opt-in defaults false on fresh/upgrade/invalid; persists explicit bool; unrelated preferences preserved',t=>{
 const file=path.join(temporary(t),'preferences.json'),shortcuts={register:()=>true,unregister:()=>{}};
 let prefs=new Preferences(file,shortcuts,()=>{});assert.equal(prefs.value.retroactive,false);
 fs.writeFileSync(file,JSON.stringify({userName:'Keep',source:'my-output',popover:false}));prefs=new Preferences(file,shortcuts,()=>{});assert.equal(prefs.value.retroactive,false);
 assert.throws(()=>prefs.update({retroactive:'true'}));prefs.update({retroactive:true});prefs=new Preferences(file,shortcuts,()=>{});assert.equal(prefs.value.retroactive,true);assert.equal(prefs.value.userName,'Keep');assert.equal(prefs.value.source,'my-output');assert.equal(prefs.value.popover,false);
 prefs.update({retroactive:false});assert.equal(new Preferences(file,shortcuts,()=>{}).value.retroactive,false);
 fs.writeFileSync(file,'{"retroactive":1}');assert.equal(new Preferences(file,shortcuts,()=>{}).value.retroactive,false);
});
test('120-second cap cuts partial oldest block, keeps independent PCM aligned; discarded bytes zeroed',()=>{
 const ring=new RetroBuffer();let total=0;while(total<1920000+12345){const count=Math.min(4096,1932345-total);ring.push(pair(total,count));total+=count;}
 assert.equal(ring.frames,1920000);assert.equal(ring.availableMs,120000);assert.equal(ring.freeze(true),1920000);const entries=ring.take();let index=12345;for(const e of entries){assert.equal(e.channels.microphone.length,e.channels.computer.length);for(let i=0;i<e.frames;i++,index++){assert.equal(new DataView(e.channels.microphone.buffer,e.channels.microphone.byteOffset).getInt16(i*2,true),index%10000);assert.equal(new DataView(e.channels.computer.buffer,e.channels.computer.byteOffset).getInt16(i*2,true),-(index%10000)||0);}}assert.equal(index,total);
 const short=new RetroBuffer({rate:1,seconds:2});const old=pair(1,2);short.push(old);short.push(pair(3,2));assert.ok(old.microphone.every(v=>v===0));
});
test('fence preserves prehistory then pending live tail exactly once; ordinary capture excludes prehistory',()=>{
 for(const include of [true,false]){const ring=new RetroBuffer();ring.push(pair(0,100));assert.equal(ring.freeze(include),include?100:0);ring.push(pair(100,30));ring.push(pair(130,70));const entries=ring.take(),all=Buffer.concat(entries.map(e=>Buffer.from(e.channels.microphone)));assert.deepEqual(all,Buffer.from(pcm(include?0:100,include?200:100)));assert.equal(ring.frames,0);assert.equal(ring.tailFrames,0);}
});
test('explicit buffer reset discards all ring and frozen tail buffers; tail preparation bounded',()=>{
 const ring=new RetroBuffer({rate:1,tailSeconds:2}),old=pair(1,2),tail=pair(3,2);ring.push(old);ring.freeze(true);ring.push(tail);assert.throws(()=>ring.push(pair(5,1)),/demorou/);ring.clear();assert.equal(ring.availableMs,0);assert.equal(ring.frozen,null);for(const p of [old,tail])for(const v of Object.values(p))assert.ok(v.every(n=>n===0));ring.push(pair(20,1));assert.equal(ring.availableMs,1000);
});
test('real worklet fence flushes partial quantum before boundary and live audio; two channels no gap/duplicate',()=>{
 const events=[];let Processor;const context=vm.createContext({AudioWorkletProcessor:class{constructor(){this.port={postMessage:data=>events.push(data)};}},registerProcessor:(_name,p)=>Processor=p,ArrayBuffer,DataView});vm.runInContext(fs.readFileSync(new URL('../src/pcm-worklet.js',import.meta.url),'utf8'),context);const processor=new Processor();
 function process(start,count){const inputs=[0,1].map(c=>[Float32Array.from({length:count},(_,i)=>((start+i)%1000)/2000*(c?-1:1))]);processor.process(inputs,[[new Float32Array(count)]]);}
 process(0,128);process(128,128);processor.port.onmessage({data:{type:'fence',id:'commit'}});assert.equal(events[0].channels[0].byteLength,512);assert.equal(events[1].fence,'commit');process(256,128);processor.port.onmessage({data:'stop'});assert.equal(events.at(-1).stopped,true);
 for(const channel of [0,1]){const values=Buffer.concat(events.filter(e=>e.channels).map(e=>Buffer.from(e.channels[channel])));assert.equal(values.length,384*2);for(let i=0;i<384;i++)assert.equal(values.readInt16LE(i*2),Math.round(new Float32Array([i/2000*(channel?-1:1)])[0]*32767)||0);}
});
test('disk created only on intentional begin; effective start includes history and trigger retained',t=>{
 const root=path.join(temporary(t),'recordings'),store=new RecordingStore(root),before=fs.readdirSync(root);const ring=new RetroBuffer();ring.push(pair(0,4096));assert.deepEqual(fs.readdirSync(root),before);const frames=ring.freeze(true),triggeredAt=new Date().toISOString();const saved=store.begin([{key:'microphone',label:'Synthetic mic'},{key:'computer',label:'Synthetic system'}],undefined,{retroactiveMs:frames/16,triggeredAt});let seq=0;for(const e of ring.take())store.append(saved.id,seq++,e.channels);store.finish(saved.id);const metadata=store.sessions.get(saved.id).metadata;assert.equal(metadata.retroactiveMs,256);assert.equal(Date.parse(triggeredAt)-Date.parse(metadata.startedAt),256);for(const key of ['microphone','computer'])assert.equal(fs.statSync(path.join(saved.directory,key+'.wav')).size,44+4096*2);assert.throws(()=>store.begin([{key:'microphone',label:'X'}],undefined,{retroactiveMs:300001,triggeredAt}));
});
test('retroactive preparation never cancels an active analysis or reserves while disabled/confirming',async()=>{
 const source=fs.readFileSync(new URL('../src/main.cjs',import.meta.url),'utf8'),line=source.split('\n').find(line=>line.includes("handler('prepare-retro'"));let call,calls=0;
 const scope={handler:(_name,fn)=>call=fn,preferences:{value:{retroactive:false}},readerRetry:{pending:null},store:{active:null,job:null,prepareRecording:async confirm=>{calls++;assert.equal(await confirm(),false);return {token:'fixture'};}}};vm.runInNewContext(line,scope);
 assert.throws(()=>call(),/Aguarde/);scope.preferences.value.retroactive=true;scope.store.job={id:'still-processing'};assert.throws(()=>call(),/Aguarde/);assert.equal(calls,0);scope.store.job=null;scope.readerRetry.pending={id:'confirmation'};assert.throws(()=>call(),/Aguarde/);scope.readerRetry.pending=null;assert.deepEqual(await call(),{token:'fixture'});assert.equal(calls,1);
});
