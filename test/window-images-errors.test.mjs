import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {WindowImages}=createRequire(import.meta.url)('../src/window-images.cjs');
function fixture(request){
 const calls=[],saved=[],notifications=[];
 const bridge={request:async(...args)=>{calls.push(args);return request(...args)},close:async()=>{}};
 const store={active:{metadata:{id:'synthetic-meeting',samples:16000}}};
 const images={add:(...args)=>{saved.push(args);return {id:'synthetic-image'}}};
 const controller=new WindowImages({bridge,store,images,notify:()=>notifications.push(controller.info())});
 return {controller,bridge,store,calls,saved,notifications};
}
const chosen={token:'synthetic-token',title:'Synthetic window',app:'Synthetic app'};
test('the HUD only receives action feedback while settings retains selection information',async()=>{
 const f=fixture(async()=>chosen);
 assert.equal(f.controller.info().feedback,'');
 assert.match(f.controller.info().message,/Escolha uma janela/);
 await f.controller.choose();
 assert.equal(f.controller.info().feedback,'');
 assert.match(f.controller.info().message,/Synthetic window/);
});
test('permission denied during choose is explicit, clears pending and never retries',async()=>{
 const f=fixture(async()=>{throw Error('Screen recording permission denied (synthetic)')});
 await assert.rejects(f.controller.choose(),/permission denied/);
 assert.equal(f.controller.pending,false);assert.equal(f.controller.selection,null);assert.match(f.controller.info().feedback,/permission denied/);
 await new Promise(r=>setImmediate(r));assert.deepEqual(f.calls,[['choose']]);assert.equal(f.saved.length,0);
 assert.equal(f.notifications[0].pending,true);assert.equal(f.notifications.at(-1).pending,false);
});
test('capture permission failure retains target, clears pending and only retries on new explicit request',async()=>{
 const f=fixture(async(name)=>{if(name==='choose')return chosen;throw Error('Capture permission denied (synthetic)')});
 await f.controller.choose();await assert.rejects(f.controller.capture(),/permission denied/);
 assert.equal(f.controller.pending,false);assert.equal(f.controller.selection,chosen);assert.match(f.controller.info().message,/permission denied/);
 await new Promise(r=>setImmediate(r));assert.deepEqual(f.calls.map(c=>c[0]),['choose','capture']);assert.equal(f.saved.length,0);
 await assert.rejects(f.controller.capture(),/permission denied/);assert.deepEqual(f.calls.map(c=>c[0]),['choose','capture','capture']);assert.equal(f.controller.pending,false);
});
test('helper exit clears selected window and blocks another capture without new selection',async()=>{
 const f=fixture(async()=>chosen);await f.controller.choose();f.bridge.onExit();
 assert.equal(f.controller.selection,null);assert.equal(f.controller.info().selection,null);assert.match(f.controller.info().message,/Escolha novamente/);
 await assert.rejects(f.controller.capture(),/escolha uma janela/);assert.deepEqual(f.calls,[['choose']]);assert.equal(f.saved.length,0);
});
test('mismatched capture token cannot save, clears pending and never retries',async()=>{
 const f=fixture(async name=>name==='choose'?chosen:{token:'different-token',png:'AA=='});
 await f.controller.choose();await assert.rejects(f.controller.capture(),/janela mudou/);
 assert.equal(f.saved.length,0);assert.equal(f.controller.pending,false);assert.match(f.controller.info().message,/descartada/);
 await new Promise(r=>setImmediate(r));assert.deepEqual(f.calls.map(c=>c[0]),['choose','capture']);
});
test('helper exit during pending capture invalidates late result; duplicate request is ignored',async()=>{
 let resolveCapture;const f=fixture(async name=>name==='choose'?chosen:new Promise(resolve=>resolveCapture=resolve));
 await f.controller.choose();const pending=f.controller.capture();assert.equal(f.controller.pending,true);assert.deepEqual(await f.controller.capture(),{ignored:true});
 f.bridge.onExit();assert.equal(f.controller.selection,null);resolveCapture({...chosen,png:'AA=='});await assert.rejects(pending,/janela mudou/);
 assert.equal(f.controller.pending,false);assert.equal(f.saved.length,0);await new Promise(r=>setImmediate(r));assert.deepEqual(f.calls.map(c=>c[0]),['choose','capture']);
});
