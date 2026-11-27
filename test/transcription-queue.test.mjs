import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{RecordingStore}=require('../src/recordings.cjs'),{Library}=require('../src/library.cjs');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t,count=3){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'memora-queue-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const jobs=[],events=[];
 const store=new RecordingStore(path.join(root,'recordings'),{notify:m=>events.push(m),spawn:(_binary,args)=>{
  const child=new EventEmitter();child.stderr=new EventEmitter();child.kill=()=>queueMicrotask(()=>child.emit('close',null));
  const prefix=args[args.indexOf('-of')+1],id=store.job.id;
  const previous=jobs.at(-1);if(previous)assert.notEqual(JSON.parse(fs.readFileSync(path.join(store.sessions.get(previous.id).directory,'session.json'))).status,'transcribing','previous result must be durable before starting next');
  jobs.push({id,child,finish:(code=0)=>{if(!code)fs.writeFileSync(prefix+'.json',JSON.stringify({transcription:[{offsets:{from:0,to:500},text:'Uma frase sintética.'}]}));child.emit('close',code);}});return child;
 }});
 const model=path.join(root,'model');fs.writeFileSync(model,'test');store.configure({binary:process.execPath,model});
 const recordings=[];for(let i=0;i<count;i++){const r=store.begin([{key:'computer',label:'Sintético'}]);store.append(r.id,0,{computer:new Uint8Array(32000).fill(12)});store.finish(r.id);recordings.push(r);}
 return {store,jobs,recordings,events,root};
}
test('FIFO requests return immediately, deduplicate current/pending, and run strictly after durable completion',async t=>{
 const {store,jobs,recordings:[a,b,c]}=fixture(t);
 assert.equal(store.requestTranscription(a.id).started,true);
 assert.equal(store.requestTranscription(b.id).position,1);
 assert.equal(store.requestTranscription(c.id).position,2);
 assert.equal(store.requestTranscription(a.id).duplicate,true);assert.equal(store.requestTranscription(b.id).duplicate,true);
 assert.equal(jobs.length,1);assert.equal(store.queueInfo().length,2);assert.equal(store.info().queue[1].id,c.id);
 assert.equal(store.list().find(r=>r.id===c.id).queuePosition,2);
 assert.equal(JSON.parse(fs.readFileSync(path.join(c.directory,'session.json'))).queuePosition,undefined);
 jobs[0].finish();await turn();assert.equal(jobs[1].id,b.id);assert.equal(store.queueInfo()[0].position,1);
 jobs[1].finish();await turn();assert.equal(jobs[2].id,c.id);jobs[2].finish();await turn();assert.equal(store.job,null);assert.deepEqual(store.queueInfo(),[]);
});
test('media import publishes a standard WAV and joins the queue with the chosen date',async t=>{
 const {store,jobs,recordings:[first],root}=fixture(t,1);
 const file=path.join(root,'Reunião anterior.mov');
 fs.writeFileSync(file,'original sintético');
 store.requestTranscription(first.id);
 const receipt=await store.importMedia(file,'2024-02-29',async(input,output)=>{
  assert.equal(input,file);
  fs.writeSync(output,Buffer.alloc(32000,5));
 },new AbortController().signal);
 assert.equal(receipt.position,1);
 const saved=store.sessions.get(receipt.id);
 const date=new Date(saved.metadata.startedAt);
 assert.deepEqual([date.getFullYear(),date.getMonth()+1,date.getDate()],[2024,2,29]);
 assert.equal(date.getHours(),12);
 assert.equal(saved.metadata.hasStartTime,false);
 assert.equal(saved.metadata.title,'Reunião anterior');
 assert.equal(saved.metadata.durationMs,1000);
 assert.deepEqual(fs.readdirSync(saved.directory).sort(),['computer.wav','session.json']);
 const library=new Library(store,path.join(root,'engine'));
 assert.equal(library.audioClip(receipt.id,'computer',0,1000).audio.byteLength,32044);
 assert.equal(fs.statSync(path.join(saved.directory,'computer.wav')).mode&0o777,0o600);
 assert.equal(fs.readFileSync(file,'utf8'),'original sintético');
 jobs[0].finish();await turn();
 assert.equal(jobs[1].id,receipt.id);
 jobs[1].finish(2);await turn();
 const reopened=new RecordingStore(store.root);
 assert.equal(reopened.sessions.get(receipt.id).metadata.status,'failed');
 assert.ok(fs.existsSync(path.join(saved.directory,'computer.wav')));
});
test('failed or aborted media extraction leaves no meeting or partial audio',async t=>{
 const {store,root}=fixture(t,0);
 const file=path.join(root,'Vídeo inválido.mov');
 fs.writeFileSync(file,'fixture');
 const controller=new AbortController();
 const original=fs.readdirSync(store.root);
 await assert.rejects(store.importMedia(file,'2024-02-30',()=>assert.fail('invalid date reached decoder'),controller.signal),/data válida/);
 await assert.rejects(store.importMedia(file,'2024-02-29',()=>assert.fail('invalid time reached decoder'),controller.signal,{time:'24:30'}),/horário de início válido/);
 await assert.rejects(store.importMedia(file,'2024-02-29',()=>assert.fail('invalid title reached decoder'),controller.signal,{title:'a'.repeat(161)}),/160 caracteres/);
 await assert.rejects(store.importMedia(file,'2024-02-29',async(_input,output)=>{
  fs.writeSync(output,Buffer.alloc(2048));
  throw Error('falha na extração');
 },controller.signal),/falha na extração/);
 await assert.rejects(store.importMedia(file,'2024-02-29',async(_input,output)=>{
  fs.writeSync(output,Buffer.alloc(2048));
  controller.abort();
 },controller.signal),{name:'AbortError'});
 assert.equal(store.sessions.size,0);
 assert.deepEqual(fs.readdirSync(store.root),original);
});
test('failed or cancelled current attempt advances once, without retrying it',async t=>{
 const {store,jobs,recordings:[a,b,c]}=fixture(t);store.requestTranscription(a.id);store.requestTranscription(b.id);store.requestTranscription(c.id);
 jobs[0].finish(2);await turn();assert.equal(store.sessions.get(a.id).metadata.status,'failed');assert.equal(jobs[1].id,b.id);
 const current=store.job;store.cancel();await current.done;await turn();assert.equal(store.sessions.get(b.id).metadata.status,'cancelled');assert.equal(jobs[2].id,c.id);jobs[2].finish();await turn();assert.equal(jobs.length,3);
});
test('queue cancellation reindexes without touching saved session or current analysis',async t=>{
 const {store,jobs,recordings:[a,b,c]}=fixture(t);const original=fs.readFileSync(path.join(b.directory,'session.json'));
 store.requestTranscription(a.id);store.requestTranscription(b.id);store.requestTranscription(c.id);
 assert.deepEqual(store.cancelQueued(b.id),{id:b.id,cancelled:true,removed:true});assert.equal(store.cancelQueued(b.id).cancelled,false);assert.equal(store.cancelQueued(a.id).cancelled,false);
 assert.equal(store.queueInfo()[0].id,c.id);assert.equal(store.queueInfo()[0].position,1);assert.deepEqual(fs.readFileSync(path.join(b.directory,'session.json')),original);
 jobs[0].finish();await turn();assert.equal(jobs[1].id,c.id);jobs[1].finish();await turn();
});
test('recording reservation and active capture pause queue until release or saved finish',async t=>{
 const {store,jobs,recordings:[a,b]}=fixture(t);const reservation=await store.prepareRecording();
 assert.equal(store.requestTranscription(a.id).queued,true);await turn();assert.equal(jobs.length,0);
 const recording=store.begin([{key:'computer',label:'Another synthetic'}],reservation.token);await turn();assert.equal(jobs.length,0);
 store.requestTranscription(b.id);store.append(recording.id,0,{computer:new Uint8Array(100).fill(12)});store.finishAndTranscribe(recording.id,null,{automatic:false});await turn();assert.equal(jobs[0].id,a.id);
 jobs[0].finish();await turn();jobs[1].finish();await turn();
 const reservation2=await store.prepareRecording();store.requestTranscription(a.id);store.releaseRecording(reservation2.token);await turn();assert.equal(jobs[2].id,a.id);jobs[2].finish();await turn();
});
test('shutdown clears volatile queue and never starts next; reopening does not resume',async t=>{
 const {store,jobs,recordings:[a,b]}=fixture(t);store.requestTranscription(a.id);store.requestTranscription(b.id);await store.shutdown();await turn();assert.equal(jobs.length,1);assert.deepEqual(store.queueInfo(),[]);assert.throws(()=>store.requestTranscription(b.id),/encerrando/);
 const restored=new RecordingStore(store.root);assert.equal(restored.job,null);assert.deepEqual(restored.queueInfo(),[]);assert.equal(restored.sessions.get(b.id).metadata.status,'saved');
});
test('invalid/missing/deleted/edited audio cannot enter queue, and queued files are protected',async t=>{
 const {store,jobs,recordings:[a,b,c],root}=fixture(t);assert.throws(()=>store.requestTranscription('unknown'),/desconhecida/);
 store.editingSession=b.id;assert.throws(()=>store.requestTranscription(b.id),/edição/);store.editingSession=null;
 fs.unlinkSync(path.join(c.directory,'computer.wav'));assert.throws(()=>store.requestTranscription(c.id),/disponível/);
 store.requestTranscription(a.id);store.requestTranscription(b.id);const library=new Library(store,path.join(root,'engine'));assert.equal(library.protected(b.id),true);assert.equal(library.list().find(x=>x.id===b.id).queuePosition,1);
 store.cancelQueued(b.id);assert.equal(library.protected(b.id),false);jobs[0].finish();await turn();
});
test('request invalidated while waiting is skipped and later jobs remain usable',async t=>{
 const {store,jobs,recordings:[a,b,c]}=fixture(t);store.requestTranscription(a.id);store.requestTranscription(b.id);store.requestTranscription(c.id);
 fs.unlinkSync(path.join(b.directory,'computer.wav'));jobs[0].finish();await turn();assert.equal(jobs[1].id,c.id);assert.equal(store.sessions.get(b.id).metadata.status,'saved');jobs[1].finish();await turn();
});
test('pending FIFO cannot be bypassed by raw transcription or a cancelled recording dialog',async t=>{
 const {store,jobs,recordings:[a,b,c]}=fixture(t);store.requestTranscription(a.id);store.requestTranscription(b.id);
 let answer;const prepare=store.prepareRecording(()=>new Promise(resolve=>{answer=resolve;}));jobs[0].finish();await turn();assert.equal(jobs.length,1);
 await assert.rejects(store.transcribe(c.id),/andamento/);answer(false);assert.equal(await prepare,null);await turn();assert.equal(jobs[1].id,b.id);jobs[1].finish();await turn();
});

test('queued sessions reject direct text edits and reader editing/retry without modifying files',async t=>{
 const {store,jobs,recordings:[a,b],root}=fixture(t);store.requestTranscription(a.id);store.requestTranscription(b.id);
 const library=new Library(store,path.join(root,'engine')),before=fs.readFileSync(path.join(b.directory,'session.json'));
 assert.throws(()=>library.textEdits.saveMany(b.id,'revision',[{segmentId:'segment',text:'Changed'}]),/Aguarde/);
 const {ReaderTextEdit}=require('../src/reader-text-edit.cjs'),editor=new ReaderTextEdit(store,library);assert.equal(editor.status(b.id).enabled,false);assert.throws(()=>editor.begin(b.id,'revision','segment'),/Aguarde/);
 const {ReaderRetranscribe}=require('../src/reader-retranscribe.cjs'),retry=new ReaderRetranscribe(store,library);assert.match(retry.status(b.id).reason,/fila/);assert.equal(retry.status(b.id).enabled,false);
 assert.deepEqual(fs.readFileSync(path.join(b.directory,'session.json')),before);assert.equal(fs.existsSync(path.join(b.directory,'text-edits.json')),false);
 store.cancelQueued(b.id);jobs[0].finish();await turn();
});
