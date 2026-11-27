import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';import {EventEmitter} from 'node:events';
const require=createRequire(import.meta.url),{RecordingStore}=require('../src/recordings.cjs'),{Library}=require('../src/library.cjs'),{Preferences}=require('../src/preferences.cjs'),{WindowImages}=require('../src/window-images.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=','base64');
function fixture(t){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'memora-image-test-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const store=new RecordingStore(path.join(dir,'recordings')),library=new Library(store,path.join(dir,'models')),session=store.begin([{key:'microphone',label:'Synthetic'}]);store.append(session.id,0,{microphone:new Uint8Array(32000)});return {store,library,session,dir};}
const image=()=>({png,width:1,height:1,timeMs:500,requestedAt:new Date().toISOString(),capturedAt:new Date().toISOString(),windowTitle:'Synthetic slide',windowApp:'Synthetic app'});
test('persistent app allowlist is not preset; invalid empty mode never degrades into global',t=>{const {dir}=fixture(t),file=path.join(dir,'prefs.json'),adapter={register:()=>true,unregister(){}};let p=new Preferences(file,adapter,()=>{});assert.equal(p.value.systemAudioMode,'all');assert.deepEqual(p.value.systemAudioApps,[]);assert.equal(p.value.imageShortcut,'');p.update({systemAudioMode:'apps',systemAudioApps:['com.google.Chrome','com.hnc.Discord']});p=new Preferences(file,adapter,()=>{});assert.equal(p.value.systemAudioMode,'apps');assert.equal(p.value.systemAudioApps.length,2);assert.throws(()=>p.update({systemAudioApps:['com.google.Chrome','com.google.Chrome']}));assert.throws(()=>p.update({systemAudioMode:'fallback'}));assert.throws(()=>p.update({imageShortcut:p.value.shortcut}));assert.throws(()=>p.update({markerShortcut:'F8',imageShortcut:'F8'}));p.update({systemAudioApps:[]});assert.equal(p.value.systemAudioMode,'apps');});
test('snapshot only during active intentional recording; timestamps and PNG integrity survive reopen',t=>{const {store,library,session}=fixture(t);const saved=library.images.add(session.id,image());assert.equal(library.images.list(session.id).length,1);assert.equal(library.images.read(session.id,saved.id).metadata.timeMs,500);assert.deepEqual(Buffer.from(library.images.read(session.id,saved.id).png),png);store.finish(session.id);assert.throws(()=>library.images.add(session.id,image()),/terminou/);assert.equal(library.list()[0].imageCount,1);});
test('only images cleanup requires confirmation, leaves audio/transcript/tags/meeting bytes untouched',async t=>{const {store,library,session}=fixture(t);library.images.add(session.id,image());store.finish(session.id);fs.writeFileSync(path.join(session.directory,'transcript.json'),'{"segments":[]}');library.annotations.tags(session.id,['Keep']);const protectedFiles=['microphone.wav','transcript.json','session.json','meeting-notes.json'].filter(n=>fs.existsSync(path.join(session.directory,n))),before=Object.fromEntries(protectedFiles.map(n=>[n,fs.readFileSync(path.join(session.directory,n))]));let plan=library.preview({date:'9999-12-30',audio:false,transcripts:false,images:true});assert.equal(plan.imageCount,1);assert.equal(plan.fileCount,2);assert.ok(library.storage().images>=png.length);assert.equal((await library.confirm(plan.token,async()=>false)).cancelled,true);assert.equal(library.images.list(session.id).length,1);plan=library.preview({date:'9999-12-30',audio:false,transcripts:false,images:true});const result=await library.confirm(plan.token,async p=>p.images&&!p.audio&&!p.transcripts);assert.equal(result.files,2);assert.equal(library.images.list(session.id).length,0);for(const [n,data]of Object.entries(before))assert.deepEqual(fs.readFileSync(path.join(session.directory,n)),data);assert.ok(store.sessions.has(session.id));});
test('audio/transcript cleanup excludes images; dates/protected meetings and stale plans respected',t=>{const {store,library,session}=fixture(t);const saved=library.images.add(session.id,image());assert.equal(library.preview({date:'9999-12-30',audio:false,transcripts:false,images:true}).fileCount,0);store.finish(session.id);assert.equal(library.preview({date:'2000-01-01',audio:false,transcripts:false,images:true}).fileCount,0);assert.equal(library.preview({date:'9999-12-30',audio:true,transcripts:true}).fileCount,1);const plan=library.preview({date:'9999-12-30',audio:false,transcripts:false,images:true});fs.appendFileSync(path.join(session.directory,'image-'+saved.id+'.json'),' ');assert.throws(()=>library.apply(plan.token),/mudaram/);assert.ok(fs.existsSync(path.join(session.directory,'microphone.wav')));});
test('symlinks, changed PNG and wrong meeting never expose arbitrary file contents',t=>{const {store,library,session,dir}=fixture(t),saved=library.images.add(session.id,image());store.finish(session.id);const target=path.join(session.directory,'image-'+saved.id+'.png');fs.writeFileSync(target,Buffer.alloc(png.length));assert.throws(()=>library.images.read(session.id,saved.id),/mudou/);fs.unlinkSync(target);const other=path.join(dir,'not-a-meeting.png');fs.writeFileSync(other,png);fs.symlinkSync(other,target);assert.deepEqual(library.images.list(session.id),[]);assert.throws(()=>library.images.read(session.id,saved.id));});
test('controller never captures automatically; one deliberate request, ignores repeat; late image discarded after stop',async t=>{const {store,library,session}=fixture(t);let calls=[],complete;const bridge={async request(name){calls.push(name);if(name==='choose')return {token:'selected',title:'Synthetic',app:'Test'};return new Promise(r=>complete=r);},close(){}};const controller=new WindowImages({bridge,store,images:library.images});assert.deepEqual(calls,[]);await assert.rejects(controller.capture());await controller.choose();const pending=controller.capture();assert.deepEqual(await controller.capture(),{ignored:true});store.finish(session.id);complete({...image(),png:png.toString('base64'),token:'selected'});await assert.rejects(pending,/terminou/);assert.equal(library.images.list(session.id).length,0);assert.deepEqual(calls,['choose','capture']);});
test('native source uses an explicit inclusive tap and single-window still API, never a display/stream fallback',()=>{const audio=fs.readFileSync(new URL('../native/Capture.swift',import.meta.url),'utf8'),screen=fs.readFileSync(new URL('../native/Images.swift',import.meta.url),'utf8');assert.match(audio,/description.isExclusive = false/);assert.match(audio,/mode == "apps" && included.isEmpty/);assert.match(audio,/selectedProcesses/);assert.match(screen,/allowedPickerModes = \[.singleWindow\]/);assert.match(screen,/SCScreenshotManager.captureImage/);assert.ok(!screen.includes('SCStream('));assert.ok(!screen.includes('CGRequestScreenCaptureAccess'));});

test('audio and images cleanup preserves the transcript', t=>{
 const {store,library,session}=fixture(t);
 library.images.add(session.id,image());
 store.finish(session.id);
 const transcript=path.join(session.directory,'transcript.json');
 fs.writeFileSync(transcript,'{"segments":[]}');
 const plan=library.preview({date:'9999-12-30',audio:true,transcripts:false,images:true});
 assert.equal(plan.fileCount,3);
 const result=library.apply(plan.token);
 assert.equal(result.files,3);
 assert.deepEqual(result.transcriptRemovedIds,[]);
 assert.equal(library.list()[0].hasTranscript,true);
 assert.equal(library.list()[0].hasAudio,false);
 assert.equal(library.images.list(session.id).length,0);
 assert.ok(fs.existsSync(path.join(session.directory,'session.json')));
});

test('cleanup of all types preserves read-only audio and transcripts when only images can be removed', t=>{
 const {store,library,session}=fixture(t);
 library.images.add(session.id,image());
 store.finish(session.id);
 const transcript=path.join(session.directory,'transcript.json');
 fs.writeFileSync(transcript,'{"segments":[]}');
 fs.chmodSync(transcript,0o400);
 fs.chmodSync(path.join(session.directory,'microphone.wav'),0o400);
 const plan=library.preview({date:'9999-12-30',audio:true,transcripts:true,images:true});
 assert.equal(plan.unwritableCount,2);
 const result=library.apply(plan.token);
 assert.equal(result.files,2);
 assert.deepEqual(result.transcriptRemovedIds,[]);
 assert.equal(library.list()[0].hasTranscript,true);
 assert.equal(library.list()[0].hasAudio,true);
 assert.equal(library.images.list(session.id).length,0);
 assert.equal(store.sessions.get(session.id).metadata.audioDeletedAt,undefined);
});
