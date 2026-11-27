import {test} from 'node:test';import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';import {PassThrough,Writable} from 'node:stream';import {createRequire} from 'node:module';const {CaptureBridge}=createRequire(import.meta.url)('../src/native.cjs');
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
function fake(){const c=new EventEmitter();c.stdout=new PassThrough();c.stderr=new PassThrough();c.messages=[];c.signals=[];c.stdin=new Writable({write(b,_e,done){const m=JSON.parse(b);c.messages.push(m);c.stdout.write(JSON.stringify({id:m.id,result:{command:m.command,identity:m.identity}})+'\n');done();}});c.kill=s=>{c.signals.push(s);return true;};return c;}
test('close waits for old helper; concurrent requests never spawn a replacement before exit',async()=>{const children=[],b=new CaptureBridge({spawnChild:()=>{const c=fake();children.push(c);return c;}});await b.request('start','out');let exited=0;b.onExit=()=>exited++;const closing=b.close(),pending=b.request('list');await new Promise(r=>setImmediate(r));assert.equal(children.length,1);assert.deepEqual(children[0].signals,['SIGTERM']);assert.equal(b.close(),closing);children[0].emit('close');await closing;await pending;assert.equal(children.length,2);assert.equal(exited,0);children[1].emit('close');assert.equal(exited,1);});
test('native validation forwards bounded generation data to current helper',async()=>{const child=fake(),b=new CaptureBridge({spawnChild:()=>child}),identity={uid:'local.sonora.capture',generation:'fixture-generation',sourceUID:'out'};assert.deepEqual((await b.request('validate',undefined,identity)).identity,identity);child.emit('close');});
test('unresponsive own helper is killed before replacement; exit remains required',async()=>{const children=[],b=new CaptureBridge({closeTimeout:10,spawnChild:()=>{const c=fake();children.push(c);return c;}});await b.request('list');const closing=b.close(),pending=b.request('list');await new Promise(r=>setTimeout(r,30));assert.deepEqual(children[0].signals,['SIGTERM','SIGKILL']);assert.equal(children.length,1);children[0].emit('close');await closing;await pending;assert.equal(children.length,2);children[1].emit('close');});

test('app catalog uses the standalone helper and supports the legacy reply without icons',async t=>{
 const directory=mkdtempSync(join(tmpdir(),'memora-app-catalog-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const binary=join(directory,'catalog-fixture');
 const app={id:'com.example.App',name:'Example',running:false};
 const withIcon={...app,icon:'fixture'};
 const result=apps=>JSON.stringify({id:0,result:{apps,processes:[]}});
 const capture=new CaptureBridge({binary,spawnChild:()=>assert.fail('The live capture helper must not be used')});
 for(const [response,expected] of [[result([withIcon]),withIcon],['',app]]){
  writeFileSync(binary,`#!/bin/sh
case "$1" in
 --app-picker) printf '%s' '${response}';;
 --apps) printf '%s' '${result([app])}';;
 *) exit 1;;
esac
`,{mode:0o700});
  assert.deepEqual(await capture.appCatalog(),{apps:[expected]});
 }
 assert.equal(capture.child,null);
});
