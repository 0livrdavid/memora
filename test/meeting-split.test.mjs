import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import recordings from '../src/recordings.cjs';
import libraryModule from '../src/library.cjs';
import splitting from '../src/meeting-split.cjs';

test('splitting publishes both WAVs and rebases the transcript, moments, images and comments before removing the original',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'memora-split-test-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const store=new recordings.RecordingStore(root),library=new libraryModule.Library(store,path.join(root,'models'));
 const r=store.begin([{key:'computer',label:'Fixture'}]);
 store.append(r.id,0,{computer:Buffer.alloc(32000,5)});
 store.append(r.id,1,{computer:Buffer.alloc(32000,5)});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=','base64');
 const at=new Date().toISOString();
 library.images.add(r.id,{png,width:1,height:1,timeMs:1450,requestedAt:at,capturedAt:at});
 store.finish(r.id);
 recordings.privateJSON(path.join(r.directory,'transcript.json'),{resultId:'fixture',speakers:[],segments:[
  {source:'computer',startMs:0,endMs:2000,text:'Primeira parte segunda parte'}
 ]});
 library.annotations.addMarker(r.id,1600,'Momento');library.annotations.tags(r.id,['Teste']);
 const before=library.transcript(r.id);
 library.annotations.changeComment(r.id,before.revision,{type:'add',segmentId:before.segments[0].segmentId,start:15,end:22,text:'Nota'});
 await assert.rejects(splitting.splitMeeting(library,r.id,0),/início e o fim/);
 assert.equal(store.sessions.has(r.id),true);
 const rename=fs.renameSync;
 fs.renameSync=(from,to)=>{
  if(from===r.directory&&path.basename(to)==='original')throw Error('falha simulada');
  return rename(from,to);
 };
 try{await assert.rejects(splitting.splitMeeting(library,r.id,1000),/falha simulada/);}
 finally{fs.renameSync=rename;}
 assert.equal(store.sessions.size,1);
 assert.equal(library.transcript(r.id).revision,before.revision);
 assert.deepEqual(fs.readdirSync(root),[path.basename(r.directory)]);
 const {ids}=await splitting.splitMeeting(library,r.id,1000);
 assert.equal(store.sessions.has(r.id),false);
 assert.equal(fs.existsSync(r.directory),false);
 const [first,second]=ids.map(id=>library.reader(id));
 assert.deepEqual([first.segments[0].text,second.segments[0].text],['Primeira parte','segunda parte']);
 assert.equal(second.segments[0].startMs,0);
 assert.equal(second.markers[0].timeMs,600);
 assert.equal(library.images.list(ids[1])[0].timeMs,450);
 assert.equal(library.annotations.comments(ids[1]).items[0].quote,'segunda');
 for(const id of ids){
  const file=path.join(library.session(id).directory,'computer.wav');
  assert.equal(fs.statSync(file).size,32044);
  assert.deepEqual(library.annotations.notes(id).tags,['Teste']);
 }
 assert.equal(new recordings.RecordingStore(root).sessions.size,2);
});
