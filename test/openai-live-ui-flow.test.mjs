import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import vm from 'node:vm';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),{OptionalOpenAI}=require('../src/openai-service.cjs');
const source=fs.readFileSync(new URL('../src/recording.js',import.meta.url),'utf8');
const uiSource=source.slice(source.indexOf('function renderLive(){'),source.indexOf('if(config.diagnostic){let liveFixture;'));
const tick=()=>new Promise(r=>setImmediate(r));
class MockSocket {
 constructor(){this.readyState=0;this.bufferedAmount=0;this.listeners={};this.sent=[];}
 addEventListener(k,f){(this.listeners[k]??=[]).push(f)}
 emit(k,v={}){for(const f of this.listeners[k]||[])f(v)}
 event(v){this.emit('message',{data:JSON.stringify(v)})}
 open(){this.readyState=1;this.emit('open')}
 send(raw){const e=JSON.parse(raw);this.sent.push(e);if(e.type==='session.update')queueMicrotask(()=>this.event({type:'session.updated',session:{type:'transcription'}}));if(e.type==='input_audio_buffer.commit')queueMicrotask(()=>{this.event({type:'input_audio_buffer.committed',item_id:'synthetic-item'});this.event({type:'conversation.item.input_audio_transcription.completed',item_id:'synthetic-item',transcript:'O prazo sintético é terça-feira.'})})}
 close(){this.readyState=3;this.emit('close')}
}
function setup(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'memora-flow-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const metadata={id:'synthetic',sources:[{key:'microphone'}],samples:0,localOnly:false};const session={metadata,directory:root};
 const store={active:session,sessions:new Map([['synthetic',session]]),persist(){},config:{}};
 let networkFailure=false,requests=0,cloudListener=()=>{},gateResolve;
 const sockets=[];const service=new OptionalOpenAI(root,{store,library:{},vault:{epoch:0,status:()=>({configured:true}),read:()=> 'not-a-real-key'},socketFactory:()=>{const s=new MockSocket;sockets.push(s);return s},realtimeOptions:{turnFrames:1600,connectTimeout:100000,retryMs:100000},notify:()=>cloudListener(service.info()),fetchImpl:async(_url,options)=>{
  requests++;if(networkFailure)throw Object.assign(Error('secret must not show'),{cause:{code:'ECONNRESET'}});
  const input=JSON.parse(options.body).input;const payload=JSON.parse(input.find(x=>x.role==='user').content);assert.equal(payload.snippets.length,1);assert.equal(payload.snippets[0].text,'O prazo sintético é terça-feira.');
  if(gateResolve)await new Promise(resolve=>gateResolve.resolve=resolve);
  return {ok:true,text:async()=>JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({answer:'Terça-feira.',citations:[payload.snippets[0].id],insufficient:false})}]}]})};}});
 service.settings.update({enabled:true,consent:true,liveEnabled:true,liveModel:'gpt-live-transcribe',textModel:'gpt-6.2-sol'});
 const els=new Map;const $=id=>{if(!els.has(id))els.set(id,{hidden:false,disabled:false,textContent:'',value:'',children:[],replaceChildren(){this.children=[]},append(v){this.children.push(v)},focus(){}});return els.get(id)};
 const context=vm.createContext({$,latestOpenAIState:service.info(),config:{},current:{id:'synthetic'},questionMeetingId:null,questionPending:false,statusPopoverMode:'recording',lastStatusQuestion:'',currentLocalOnly:()=>metadata.localOnly,time:n=>String(n),renderStatusPopover(){},document:{createElement:()=>({textContent:''})},window:{sonora:{onCloudState:fn=>cloudListener=fn,question:q=>service.question(q),showPopover(){}}}});
 vm.runInContext(uiSource,context);const render=()=>{context.latestOpenAIState=service.info();context.renderLive()};
 t.after(()=>service.live?.halt('synthetic cleanup'));
 return {service,sockets,$,context,render,store,setFailure:v=>networkFailure=v,requests:()=>requests,gate:()=>gateResolve={},release:()=>gateResolve.resolve(),submit:()=>$('meeting-question-form').onsubmit({preventDefault(){}})};
}
test('real service + live socket + completed turn + question + recording UI gates end-to-end with mocks only',async t=>{
 const f=setup(t);f.render();assert.equal(f.$('meeting-question-open').hidden,true);
 f.service.startLive('synthetic');assert.equal(f.sockets.length,1);f.render();assert.equal(f.$('meeting-question-open').hidden,true);
 f.sockets[0].open();await tick();f.render();assert.equal(f.service.live.info().active,true);assert.equal(f.$('meeting-question-open').hidden,false);assert.equal(f.$('meeting-question-open').disabled,false);
 f.$('meeting-question-open').onclick();assert.equal(f.$('meeting-question-form').hidden,false);
 f.$('meeting-question').value='Qual prazo?';await f.submit();assert.match(f.$('meeting-answer').textContent,/não forneceu evidência/);assert.equal(f.requests(),0);
 const pcm=Buffer.alloc(3200);for(let i=0;i<1600;i++)pcm.writeInt16LE(900,i*2);f.service.feed('synthetic',0,{microphone:pcm});await tick();f.render();assert.equal(f.service.live.turns.length,1);assert.equal(f.$('live-preview').hidden,false);
 f.gate();const pending=f.submit();assert.equal(f.$('meeting-question-open').disabled,true);assert.equal(f.$('meeting-question-send').disabled,true);await f.submit();assert.equal(f.requests(),1);f.release();await pending;assert.match(f.$('meeting-answer').textContent,/Terça-feira/);assert.equal(f.$('meeting-question-send').disabled,false);
 f.setFailure(true);await f.submit();assert.equal(f.requests(),2);assert.match(f.$('meeting-answer').textContent,/conexão.*interrompida ou recusada/);assert.match(f.$('meeting-answer').textContent,/Não haverá nova tentativa automática/);assert.ok(!f.$('meeting-answer').textContent.includes('secret'));assert.equal(f.service.live.info().active,true);assert.equal(f.$('meeting-question-open').hidden,false);await tick();assert.equal(f.requests(),2);
 f.sockets[0].emit('error');f.render();assert.equal(f.$('meeting-question-open').hidden,true);assert.equal(f.$('meeting-question-send').disabled,true);assert.match(f.$('live-cloud-state').textContent,/Realtime interrompido/);assert.equal(f.store.active.metadata.id,'synthetic');
 f.context.current=null;f.render();assert.equal(f.$('meeting-question-form').hidden,true);
});
test('missing model, local-only, different session and failed handshake cannot expose send controls',async t=>{
 const f=setup(t);f.service.startLive('synthetic');f.sockets[0].emit('error');f.render();assert.equal(f.$('meeting-question-open').hidden,true);assert.equal(f.$('meeting-question-send').disabled,true);assert.match(f.$('live-cloud-state').textContent,/Realtime interrompido/);assert.equal(f.requests(),0);
 // A new mock session is a separate explicit start, not a transport retry.
 f.service.startLive('synthetic');f.sockets[1].open();await tick();f.render();assert.equal(f.$('meeting-question-open').hidden,false);
 f.service.settings.value.textModel='';f.render();assert.equal(f.$('meeting-question-open').disabled,true);f.service.settings.value.textModel='gpt-6.2-sol';
 f.store.active.metadata.localOnly=true;f.render();assert.equal(f.$('meeting-question-open').hidden,true);assert.match(f.$('live-cloud-state').textContent,/Somente local/);
 f.store.active.metadata.localOnly=false;f.context.current={id:'different'};f.render();assert.equal(f.$('meeting-question-open').hidden,true);assert.equal(f.$('meeting-question-send').disabled,true);assert.equal(f.requests(),0);
});
