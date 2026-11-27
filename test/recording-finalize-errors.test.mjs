import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
const {RecordingStore}=createRequire(import.meta.url)('../src/recordings.cjs');
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'memora-finalize-'));
 const store=new RecordingStore(path.join(root,'recordings'));
 const s=store.begin([{key:'microphone',label:'Synthetic mic'},{key:'computer',label:'Synthetic computer'}]);
 const pcm=Buffer.alloc(320,7);store.append(s.id,0,{microphone:pcm,computer:pcm});
 const active=store.active;
 t.after(()=>{for(const fd of Object.values(active.files))try{fs.closeSync(fd);}catch{}fs.rmSync(root,{recursive:true,force:true});});
 return {store,s,active,pcm};
}
function verifyAudio(s,pcm){for(const key of ['microphone','computer']){const b=fs.readFileSync(path.join(s.directory,key+'.wav'));assert.equal(b.readUInt32LE(40),pcm.length);assert.deepEqual(b.subarray(44),pcm);}}
for(const method of ['writeSync','fsyncSync','closeSync'])test(`${method} error on first channel still finalizes second; retains ownership and retry never auto-transcribes`,t=>{
 const {store,s,active,pcm}=fixture(t),fd=active.files.microphone,original=fs[method];let requested=0;
 store.requestTranscription=()=>{requested++;};let injected=false;
 fs[method]=(...args)=>{if(args[0]===fd&&!injected){injected=true;throw Object.assign(Error('synthetic EIO'),{code:'EIO'});}return original(...args);};
 try{assert.throws(()=>store.finishAndTranscribe(s.id),/synthetic EIO/);}finally{fs[method]=original;}
 assert.equal(store.active,active);assert.equal(active.metadata.status,'interrupted');assert.equal(active.metadata.finalizationPending,true);
 assert.equal(active.files.computer,undefined);
 const second=fs.readFileSync(path.join(s.directory,'computer.wav'));assert.equal(second.readUInt32LE(40),pcm.length);assert.deepEqual(second.subarray(44),pcm);
 assert.throws(()=>store.append(s.id,1,{microphone:pcm,computer:pcm}),/Sequência/);
 assert.throws(()=>store.begin([{key:'microphone',label:'Blocked'}]),/andamento/);
 assert.equal(JSON.parse(fs.readFileSync(path.join(s.directory,'session.json'))).finalizationPending,true);
 const result=store.finishAndTranscribe(s.id);assert.equal(result.status,'interrupted');assert.match(result.error,/synthetic EIO/);assert.equal(result.finalizationPending,undefined);assert.equal(store.active,null);assert.equal(requested,0);assert.deepEqual(active.files,{});verifyAudio(s,pcm);
});
test('short header writes are completed without changing PCM',t=>{
 const {store,s,pcm}=fixture(t),original=fs.writeSync;
 fs.writeSync=(fd,b,offset,length,position)=>original(fd,b,offset,Math.min(length,7),position);
 try{assert.equal(store.finish(s.id).status,'saved');}finally{fs.writeSync=original;}
 verifyAudio(s,pcm);
});
test('zero header write fails closed; shutdown retries finalization without analysis',async t=>{
 const {store,s,active,pcm}=fixture(t),original=fs.writeSync;fs.writeSync=(fd,...args)=>fd===active.files.microphone?0:original(fd,...args);
 try{assert.throws(()=>store.finish(s.id),/Cabeçalho/);}finally{fs.writeSync=original;}
 await store.shutdown();assert.equal(store.active,null);assert.equal(store.closed,true);verifyAudio(s,pcm);
});
test('metadata failure preserves stop ownership; retry saves interrupted without automatic analysis',t=>{
 const {store,s,active,pcm}=fixture(t),original=store.persist;let requested=0;store.requestTranscription=()=>requested++;
 store.persist=()=>{throw Error('synthetic metadata EIO');};
 assert.throws(()=>store.finishAndTranscribe(s.id),/metadata EIO/);assert.equal(store.active,active);assert.deepEqual(active.files,{});verifyAudio(s,pcm);
 store.persist=original;const result=store.finishAndTranscribe(s.id);assert.equal(result.status,'interrupted');assert.match(result.error,/metadata EIO/);assert.equal(requested,0);assert.equal(store.active,null);
});
test('startup repairs interrupted pending headers and clears durable pending marker',t=>{
 const {store,s,active,pcm}=fixture(t),original=fs.writeSync,fd=active.files.microphone;
 let injected=false;fs.writeSync=(n,...args)=>{if(n===fd&&!injected){injected=true;throw Error('synthetic header EIO');}return original(n,...args);};
 try{assert.throws(()=>store.finish(s.id));}finally{fs.writeSync=original;}
 const reopened=new RecordingStore(store.root);const metadata=reopened.sessions.get(s.id).metadata;
 assert.equal(metadata.status,'interrupted');assert.equal(metadata.finalizationPending,undefined);verifyAudio(s,pcm);reopened.close();
});
test('close error after actual close does not leave stale descriptor for retry',t=>{
 const {store,s,active,pcm}=fixture(t),original=fs.closeSync,fd=active.files.microphone;
 fs.closeSync=n=>{original(n);if(n===fd)throw Error('synthetic post-close EIO');};
 try{assert.throws(()=>store.finish(s.id),/post-close/);}finally{fs.closeSync=original;}
 assert.deepEqual(active.files,{});store.finish(s.id);verifyAudio(s,pcm);
});
