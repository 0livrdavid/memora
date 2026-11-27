import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {RecordingRecovery,boundedStream,fallbackMicrophone} from '../src/recording-recovery.mjs';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('duplicate disconnects share one reconnection; other channel is untouched',async()=>{
 const gate=deferred(),disposed=[],opened=[],events=[];
 const r=new RecordingRecovery({open:async key=>{opened.push(key);return gate.promise;},dispose:e=>disposed.push(e),changed:(...e)=>events.push(e)});
 const mic={id:'mic'},old={id:'old'},next={id:'new'};r.set('microphone',mic);r.set('computer',old);
 const a=r.reconnect('computer'),b=r.reconnect('computer');assert.equal(a,b);await Promise.resolve();await Promise.resolve();gate.resolve(next);assert.equal(await a,true);
 assert.deepEqual(opened,['computer']);assert.deepEqual(disposed,[old]);assert.equal(r.entries.get('microphone'),mic);assert.equal(r.entries.get('computer'),next);await r.close();
});
test('failure preserves live channel and retries later without ending recording',async()=>{
 let attempts=0,errors=0;const r=new RecordingRecovery({open:async()=>{if(++attempts===1)throw Error('device missing');return {id:'next'};},dispose:()=>{},failed:()=>errors++});const mic={id:'mic'};r.set('microphone',mic);r.set('computer',{id:'old'});
 assert.equal(await r.reconnect('computer'),false);assert.equal(r.entries.get('microphone'),mic);assert.equal(errors,1);assert.equal(await r.reconnect('computer'),true);await r.close();
});
test('stop during reconnect disposes late source and never reconnects after close',async()=>{
 const gate=deferred(),disposed=[];let opens=0;const r=new RecordingRecovery({open:async()=>{opens++;return gate.promise;},dispose:e=>disposed.push(e)});
 const pending=r.reconnect('microphone');await Promise.resolve();const stopping=r.close();const late={id:'late'};gate.resolve(late);assert.equal(await pending,false);await stopping;assert.deepEqual(disposed,[late]);assert.equal(await r.reconnect('microphone'),false);assert.equal(opens,1);
});
test('bounded getUserMedia disposes a source arriving after timeout',async()=>{
 const gate=deferred();let stops=0;const stream={getTracks:()=>[{stop:()=>stops++}]};await assert.rejects(boundedStream(()=>gate.promise,{timeoutMs:5}),/não respondeu/);gate.resolve(stream);await Promise.resolve();await Promise.resolve();assert.equal(stops,1);
});
test('fallback chooses default then physical input and excludes own/virtual devices',()=>{
 const devices=[{kind:'audioinput',deviceId:'mem',label:'Memora'},{kind:'audioinput',deviceId:'phys',label:'Built-in'},{kind:'audioinput',deviceId:'default',label:'Default Built-in'}];assert.equal(fallbackMicrophone(devices).deviceId,'default');assert.equal(fallbackMicrophone(devices.slice(0,2)).deviceId,'phys');assert.equal(fallbackMicrophone(devices.slice(0,1)),null);
});
test('PCM worklet keeps equal-length channels and silence during reconnect gaps',()=>{
 let Processor;const messages=[];class AudioWorkletProcessor{constructor(){this.port={postMessage:m=>messages.push(m)};}}
 vm.runInNewContext(fs.readFileSync(new URL('../src/pcm-worklet.js',import.meta.url),'utf8'),{AudioWorkletProcessor,registerProcessor:(_,p)=>{Processor=p;}});
 const p=new Processor(),a=new Float32Array(128).fill(.3),b=new Float32Array(128).fill(.7),out=[[new Float32Array(128)]];
 p.process([[a],[b]],out);p.process([[a],[]],out);p.process([[a],[b]],out);p.port.onmessage({data:'stop'});
 const channels=messages[0].channels;assert.equal(channels[0].byteLength,768);assert.equal(channels[1].byteLength,768);
 const d=new DataView(channels[1]);for(let i=128;i<256;i++)assert.equal(d.getInt16(i*2,true),0);assert.ok(d.getInt16(0,true)>0);assert.ok(d.getInt16(512,true)>0);
});
test('renderer disconnect handlers use recovery and synthetic hook is diagnostic-gated',()=>{
 const code=fs.readFileSync(new URL('../src/recording.js',import.meta.url),'utf8');assert.ok(code.includes("void recoverSource(session,key)"));assert.ok(code.includes("void recoverSource(current,'computer')"));assert.ok(code.includes('if(config?.diagnostic&&(session.diagnosticRecoveryOpen||diagnosticRetroSources))'));assert.ok(!code.includes("stop('Uma fonte de áudio foi desconectada.')"));assert.ok(!code.includes('elsevoid'));assert.ok(code.includes('await session.recovery?.close()'));
});
