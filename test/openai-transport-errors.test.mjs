import {test} from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';const require=createRequire(import.meta.url);const {OpenAIClient,transportFailure}=require('../src/openai-client.cjs');
test('transport classifications are allowlisted and never retain raw details',()=>{
 for(const [code,reason] of [['ENOTFOUND','DNS'],['ECONNRESET','CONNECTION'],['CERT_HAS_EXPIRED','TLS'],['UND_ERR_CONNECT_TIMEOUT','TIMEOUT'],['secret-token','UNKNOWN']]){
  const e=transportFailure({message:'secret-token',cause:{code,message:'private transcript'}});assert.equal(e.code,'OPENAI_TRANSPORT_'+reason);assert.ok(!e.message.includes('secret-token'));assert.ok(!e.message.includes('private'));assert.equal(e.cause,undefined);
 }
 assert.equal(transportFailure({}, {timedOut:true,cancelled:true}).code,'OPENAI_TRANSPORT_TIMEOUT');assert.equal(transportFailure({}, {cancelled:true}).code,'OPENAI_TRANSPORT_CANCELLED');
});
test('failed fetch remains exactly one attempt and controller is released',async()=>{
 let calls=0;const client=new OpenAIClient({epoch:1,read:()=> 'synthetic-secret'},{fetchImpl:async()=>{calls++;throw Object.assign(Error('synthetic-secret'),{cause:{code:'ENOTFOUND'}})}});
 await assert.rejects(client.request('/models',{method:'GET'}),{code:'OPENAI_TRANSPORT_DNS'});assert.equal(calls,1);assert.equal(client.controllers.size,0);
});
test('explicit cancellation is distinguished from transport failure without retry',async()=>{
 let calls=0;const client=new OpenAIClient({epoch:1,read:()=> 'synthetic-secret'},{fetchImpl:async(_url,{signal})=>{calls++;return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('do not expose')),{once:true}))}});
 const pending=client.request('/models',{method:'GET'});client.abort();await assert.rejects(pending,{code:'OPENAI_TRANSPORT_CANCELLED'});assert.equal(calls,1);assert.equal(client.controllers.size,0);
});
test('120 second deadline is identified as timeout, not user cancellation',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let calls=0;
 const client=new OpenAIClient({epoch:1,read:()=> 'synthetic-secret'},{fetchImpl:async(_url,{signal})=>{calls++;return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('internal details')),{once:true}))}});
 const pending=assert.rejects(client.request('/models',{method:'GET'}),{code:'OPENAI_TRANSPORT_TIMEOUT'});t.mock.timers.tick(120000);await pending;assert.equal(calls,1);assert.equal(client.controllers.size,0);
});
