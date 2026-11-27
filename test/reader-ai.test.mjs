import {captureReaderIPC} from './reader-ipc-harness.mjs';
import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createRequire} from 'node:module';import {mountReaderAI} from '../src/reader-ai.mjs';
import {summarySource} from '../src/reader-markdown.mjs';
const {ReaderAI}=createRequire(import.meta.url)('../src/reader-ai.cjs');
const {readSummary}=createRequire(import.meta.url)('../src/openai-summary.cjs');
const {MeetingAnnotations}=createRequire(import.meta.url)('../src/meeting-annotations.cjs');
const cited=(text='Sexta-feira.',reference=1)=>({value:{parts:[{text,references:[reference]}],limitation:''},inputTokens:120});
const chatId='00000000-0000-4000-8000-000000000001';
function fixture(t){const directory=fs.mkdtempSync(path.join(os.tmpdir(),'reader-ai-'));t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const data={id:'selected',revision:'r1',segments:[{segmentId:'retro',startMs:0,endMs:1000,text:'prazo retroativo privado'},{segmentId:'hit',startMs:2000,endMs:3000,text:'O prazo do projeto é sexta-feira.',source:'microphone'},{segmentId:'unrelated',startMs:4000,endMs:5000,text:'Bananas na cozinha.'}]};const session={directory,metadata:{localOnly:false,retroactiveMs:1500}};const calls=[],s={settings:{value:{enabled:true,consent:true,textModel:'mock',summaryEnabled:true,summaryTemplate:'TEMPLATE EXISTENTE'}},vault:{status:()=>({configured:true})},summaries:new Set(),library:{session:id=>{assert.equal(id,'selected');return session;},transcript:id=>{assert.equal(id,'selected');return data;},protected:id=>s.summaries.has(id)},client:{structured:async(...args)=>{calls.push(args);return cited();}}};return {s,data,session,calls,ai:new ReaderAI(s)};}
test('capabilities/read and opening renderer cause zero generation or transmission',t=>{const f=fixture(t);assert.equal(f.ai.state('selected').enabled,true);assert.equal(f.calls.length,0);const nodes=new Map();const doc={getElementById:id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',value:'',replaceChildren(){}});return nodes.get(id);}};let invocations=0;const data={id:'selected',revision:'r1',ai:f.ai.state('selected')};mountReaderAI(doc,{summary:()=>invocations++,question:()=>invocations++},()=>data,()=>{}).render(data);assert.equal(invocations,0);assert.equal(f.calls.length,0);});
test('chat sends compact complete revised sources with speakers, moments and authorized summary',async t=>{
 const f=fixture(t);
 f.data.speakers=[{id:'operator',name:'Nome revisado'}];
 f.data.segments[1].speakerId='operator';
 f.data.markers=[{timeMs:800,label:'Momento protegido'},{timeMs:2200,label:'Prazo'}];
 f.data.summary={decisions:[
  {text:'Informação protegida',citations:[{segmentId:'retro'}]},
  {text:'Decisão citada',citations:[{segmentId:'hit'}]}
 ],missing:['Detalhe protegido sem citação']};
 const state=f.ai.state('selected',f.data);
 assert.deepEqual([state.context.segments,state.context.moments,state.context.cutoffMs,state.context.hasSummary],[2,1,1500,true]);
 assert.equal(f.calls.length,0);
 const result=await f.ai.ask('selected','r1','Qual é o prazo do projeto?',[],{chatId});
 assert.deepEqual(result.parts[0].citations,[{id:'hit',startMs:2000,endMs:3000}]);
 assert.equal(result.usage.inputTokens,120);
 const input=f.calls[0][1],sources=input[1].content;
 assert.match(input[0].content,/assistente da reunião/);
 assert.match(sources,/1\|2000\|3000\|1\|"O prazo do projeto é sexta-feira."/);
 assert.match(sources,/2\|4000\|5000\|2\|"Bananas na cozinha."/);
 assert.match(sources,/Nome revisado/);assert.match(sources,/2200\|"Prazo"\|1/);assert.match(sources,/Decisão citada/);
 assert.doesNotMatch(sources,/retroativo privado|Momento protegido|Informação protegida|Detalhe protegido/);
 assert.equal(f.s.summaries.size,0);
});
test('history follows the session and viewer, and clearing discards only that conversation',async t=>{
 const f=fixture(t);
 await f.ai.ask('selected','r1','Qual é o prazo?',[],{chatId},'first');
 await f.ai.ask('selected','r1','E o que mais?',[],{chatId},'first');
 assert.match(f.calls[1][1][2].content,/Qual é o prazo/);
 assert.match(f.calls[1][1][2].content,/Sexta-feira/);
 await f.ai.ask('selected','r1','Outra aba',[],{chatId},'second');
 assert.equal(f.calls[2][1].length,3);
 assert.deepEqual(f.ai.clear('selected',chatId,'first'),{cleared:true});
 await f.ai.ask('selected','r1','Nova conversa',[],{chatId},'first');
 assert.equal(f.calls[3][1].length,3);
 await f.ai.ask('selected','r1','Outra pergunta da aba',[],{chatId},'second');
 assert.match(f.calls[4][1][2].content,/Outra aba/);
});
test('sends the full source for questions without keyword matches and accepts a transparent limitation',async t=>{
 const f=fixture(t);
 f.s.client.structured=async(...args)=>{f.calls.push(args);return {value:{parts:[],limitation:'O orçamento não foi mencionado.'},inputTokens:120};};
 const result=await f.ai.ask('selected','r1','Orçamento financeiro?');
 assert.equal(result.limitation,'O orçamento não foi mencionado.');
 assert.deepEqual(result.parts,[]);
 assert.equal(f.calls.length,1);
});
test('over-limit context requires explicit excerpt mode and cites only the supplied selection',async t=>{
 const f=fixture(t);
 f.data.segments[1].text='documentação '.repeat(420000);
 await assert.rejects(f.ai.ask('selected','r1','Qual o assunto?'),/ultrapassa o limite estimado/);
 assert.equal(f.calls.length,0);
 f.s.client.structured=async(...args)=>{f.calls.push(args);return cited('Trecho encontrado.',2);};
 const result=await f.ai.ask('selected','r1','Bananas?',[],{chatId,scope:'excerpts'});
 assert.equal(result.parts[0].citations[0].id,'unrelated');
 assert.match(f.calls[0][1][1].content,/seleção parcial/);
 assert.doesNotMatch(f.calls[0][1][1].content,/documentação/);
});
test('an annotation batch uses verified quotes and marks drafts sent only after a valid response',async t=>{
 const f=fixture(t),note={id:'note',segmentId:'hit',start:2,end:7,quote:'prazo',text:'Confirmar a data',sent:false};
 f.s.library.annotations={comments:()=>({items:[note]}),markCommentsSent:(_id,items)=>{assert.deepEqual(items,[note]);note.sent=true;return [note];}};
 await assert.rejects(f.ai.ask('selected','r1','',['missing']),/anotações mudaram/);
 note.segmentId='retro';await assert.rejects(f.ai.ask('selected','r1','',['note']),/disponível para envio/);
 note.segmentId='hit';const result=await f.ai.ask('selected','r1','',['note']);
 assert.equal(result.annotations[0].sent,true);
 assert.deepEqual(JSON.parse(f.calls[0][1].at(-1).content).annotations.map(item=>[item.text,item.comment]),[['prazo','Confirmar a data']]);
 assert.equal(f.calls.length,1);
});
test('analysis annotations use rendered Markdown offsets and persist beside transcript annotations',async t=>{
 const f=fixture(t),annotations=f.s.library.annotations=new MeetingAnnotations(f.s.library);
 f.data.summary={fingerprint:'fixture-summary',markdown:'### Decisões\n\n- **Prazo** sexta. [00:00:02](#t=2000)'};
 const {id,blocks}=summarySource(f.data.summary,'r1');
 assert.equal(blocks[1].text,'Prazo sexta. 00:00:02');
 const add={type:'add',kind:'summary',summaryId:id,ranges:[{blockId:2,start:0,end:11}],text:'Detalhar prazo'};
 assert.throws(()=>annotations.changeComment('selected','r1',{...add,summaryId:'outro'}),/desatualizado/);
 annotations.changeComment('selected','r1',{type:'add',segmentId:'hit',start:2,end:7,text:'Nota de fala'});
 const [,analysis]=annotations.changeComment('selected','r1',add);
 assert.equal(analysis.quote,'Prazo sexta');
 assert.deepEqual(analysis.anchors,[{kind:'summary',summaryId:id,blockId:2,start:0,end:11,quote:'Prazo sexta'}]);
 assert.equal(analysis.number,2);
 assert.deepEqual(annotations.comments('selected').items.map(item=>item.quote),['prazo','Prazo sexta']);
 const result=await f.ai.ask('selected','r1','',[analysis.id]);
 const payload=JSON.parse(f.calls[0][1].at(-1).content);
 assert.deepEqual(payload.annotations,[{source:'summary',references:[1],text:'Prazo sexta',comment:'Detalhar prazo'}]);
 assert.deepEqual(result.annotations.map(item=>item.sent),[false,true]);
 assert.equal(annotations.changeComment('selected','r1',{type:'edit',id:analysis.id,text:'Revisar'})[1].text,'Revisar');
 assert.equal(annotations.changeComment('selected','r1',{type:'remove',id:analysis.id}).length,1);
});
test('a changed summary or citation to the protected intro cannot be sent by an analysis annotation',async t=>{
 const f=fixture(t),annotations=f.s.library.annotations=new MeetingAnnotations(f.s.library);
 f.data.summary={fingerprint:'fixture-summary',markdown:'- Introdução [00:00:00](#t=0) e [00:00:02](#t=2000)'};
 const [note]=annotations.changeComment('selected','r1',{type:'add',kind:'summary',summaryId:'fixture-summary',ranges:[{blockId:0,start:0,end:10}],text:'Investigar'});
 await assert.rejects(f.ai.ask('selected','r1','',[note.id]),/fora dos trechos/);
 f.data.summary.markdown='- Texto atualizado [00:00:02](#t=2000)';
 await assert.rejects(f.ai.ask('selected','r1','',[note.id]),/análise mudou/);
 assert.equal(f.calls.length,0);
 assert.equal(annotations.comments('selected').items[0].sent,false);
});
test('local-only, disabled, no consent/model/key, busy and stale revision fail closed',async t=>{for(const condition of ['local','disabled','consent','model','key','busy','revision']){const f=fixture(t);if(condition==='local')f.session.metadata.localOnly=true;if(condition==='disabled')f.s.settings.value.enabled=false;if(condition==='consent')f.s.settings.value.consent=false;if(condition==='model')f.s.settings.value.textModel='';if(condition==='key')f.s.vault.status=()=>({configured:false});if(condition==='busy')f.s.summaries.add('selected');await assert.rejects(f.ai.ask('selected',condition==='revision'?'stale':'r1','Qual prazo?'));assert.equal(f.calls.length,0);}});
test('keeps grounded items and a limitation while removing invalid items from the displayed reply and history',async t=>{
 const f=fixture(t);
 f.s.client.structured=async()=>({value:{parts:[
  {text:'Afirmação sem referência',references:[]},
  {text:'Afirmação com referência misturada',references:[1,999]},
  {text:'**Prazo:** sexta-feira.',references:[1]}
 ],limitation:'A hora exata não foi mencionada.'}});
 const result=await f.ai.ask('selected','r1','Qual é o prazo?',[],{chatId});
 assert.deepEqual(result.parts,[{text:'**Prazo:** sexta-feira.',citations:[{id:'hit',startMs:2000,endMs:3000}]}]);
 assert.match(result.limitation,/A hora exata não foi mencionada\./);
 assert.match(result.limitation,/Parte da resposta ficou de fora/);
 f.s.client.structured=async(_model,input)=>{
  assert.match(input[2].content,/sexta-feira/);
  assert.doesNotMatch(input[2].content,/Afirmação/);
  return cited();
 };
 await f.ai.ask('selected','r1','E a hora?',[],{chatId});
});
test('reports a lack of verifiable evidence and preserves pending notes when all citations fail',async t=>{
 const f=fixture(t),note={id:'note',segmentId:'hit',start:2,end:7,quote:'prazo',text:'Confirmar a data',sent:false};
 f.s.library.annotations={comments:()=>({items:[note]}),markCommentsSent:()=>assert.fail('note must stay pending')};
 f.s.client.structured=async()=>cited('Sem fundamento',999);
 const result=await f.ai.ask('selected','r1','Qual prazo?',['note']);
 assert.deepEqual(result.parts,[]);
 assert.match(result.limitation,/Não encontrei evidência verificável/);
 assert.equal(result.annotations,undefined);
 assert.equal(f.s.summaries.size,0);
});
test('revision changes discard the whole reply and release the lock',async t=>{
 const f=fixture(t);
 f.s.client.structured=async()=>{f.data.revision='r2';return cited('Sexta');};
 await assert.rejects(f.ai.ask('selected','r1','Qual prazo?'),/mudou/);
 assert.equal(f.s.summaries.size,0);
});
test('explicit summary preserves existing schema/template/cache and never sends retroactive content',async t=>{const f=fixture(t);f.s.client.structured=async(...args)=>{f.calls.push(args);return {decisions:[{text:'Prazo sexta.',citations:['hit']}],actions:[],pending:[],missing:[]};};const first=await f.ai.summarize('selected','r1');assert.equal(first.state,'completed');assert.equal(f.calls[0][1][1].content,'TEMPLATE EXISTENTE');assert.ok(!f.calls[0][1][2].content.includes('retroativo privado'));assert.deepEqual(await f.ai.summarize('selected','r1'),first);assert.equal(f.calls.length,1);f.s.settings.value.summaryEnabled=false;await assert.rejects(f.ai.summarize('selected','r1'));});
test('regenerating a summary promotes the validated version and preserves evidence for older annotations',async t=>{
 const f=fixture(t),annotationStore=new MeetingAnnotations(f.s.library);
 f.s.library.annotations=annotationStore;
 const response=text=>({decisions:[{text,citations:['hit']}],actions:[],pending:[],missing:[]});
 f.s.client.structured=async()=>response('Prazo sexta.');
 const first=await f.ai.summarize('selected','r1');
 f.data.summary=first;
 const {blocks}=summarySource(first,'r1');
 const block=blocks.find(item=>item.text.startsWith('Prazo sexta.'));
 const [note]=annotationStore.changeComment('selected','r1',{
  type:'add',kind:'summary',summaryId:first.fingerprint,
  ranges:[{blockId:block.id,start:0,end:'Prazo sexta.'.length}],text:'Confirmar o prazo'
 });
 let resolve;
 f.s.client.structured=()=>new Promise(done=>{resolve=done;});
 const pending=f.ai.summarize('selected','r1',true);
 assert.deepEqual(readSummary(f.session.directory,'r1'),first);
 await assert.rejects(f.ai.summarize('selected','r1',true),/Aguarde/);
 resolve(response('O prazo é sexta-feira.'));
 const second=await pending;
 f.data.summary=second;
 assert.notEqual(second.fingerprint,first.fingerprint);
 assert.deepEqual(readSummary(f.session.directory,'r1'),second);
 assert.deepEqual(readSummary(f.session.directory,'r1',first.fingerprint),first);
 assert.deepEqual(await f.ai.summarize('selected','r1'),second);
 f.s.client.structured=async(_model,input)=>{
  assert.deepEqual(JSON.parse(input.at(-1).content).annotations,[
   {source:'summary',references:[1],text:'Prazo sexta.',comment:'Confirmar o prazo'}
  ]);
  return cited();
 };
 const reply=await f.ai.ask('selected','r1','',[note.id]);
 assert.equal(reply.annotations[0].sent,true);
});
test('a failed or stale rerun leaves the current summary and releases the lock',async t=>{
 const f=fixture(t),valid={decisions:[{text:'Prazo sexta.',citations:['hit']}],actions:[],pending:[],missing:[]};
 f.s.client.structured=async()=>valid;
 const first=await f.ai.summarize('selected','r1');
 f.s.client.structured=async()=>{throw Error('OpenAI indisponível.');};
 await assert.rejects(f.ai.summarize('selected','r1',true),/indisponível/);
 assert.deepEqual(readSummary(f.session.directory,'r1'),first);
 f.s.client.structured=async()=>{f.data.revision='r2';return valid;};
 await assert.rejects(f.ai.summarize('selected','r1',true),/transcrição mudou/);
 assert.deepEqual(readSummary(f.session.directory,'r1'),first);
 assert.equal(readSummary(f.session.directory,'r2'),null);
 assert.equal(f.s.summaries.size,0);
 await assert.rejects(f.ai.summarize('selected','r2','true'),/Opção de resumo inválida/);
});
test('concurrent same-meeting requests cannot duplicate transmission',async t=>{const f=fixture(t);let resolve;f.s.client.structured=()=>new Promise(r=>resolve=r);const pending=f.ai.ask('selected','r1','Qual prazo?');await assert.rejects(f.ai.ask('selected','r1','Qual prazo?'),/Aguarde/);resolve(cited('Sexta'));await pending;assert.equal(f.s.summaries.size,0);});
test('reader markup keeps summary generation inside the summary card',()=>{
 const html=fs.readFileSync(new URL('../src/reader.html',import.meta.url),'utf8');
 const ids=[...html.matchAll(/id="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(new Set(ids).size,ids.length);
 assert.ok(html.indexOf('id="openai-summary"')<html.indexOf('id="reader-info"'));
 const card=html.match(/<section id="reader-summary-card"[\s\S]+?<\/section>/)?.[0];
 assert.match(card,/<section[^>]*>\s*<button id="reader-summary-generate"/);
 assert.match(card,/<details id="openai-summary"[^>]* open hidden>/);
});
test('summary card is available before generation and reports progress and errors outside chat',async()=>{
 const nodes=new Map();
 const doc={getElementById(id){
  if(!nodes.has(id))nodes.set(id,{value:'',replaceChildren(){}});
  return nodes.get(id);
 }};
 const ai={enabled:true,summaryEnabled:true,summaryRegeneration:true};
 let data={id:'one',revision:'r1',hasTranscript:false,ai:null},rendered;
 const api={summary:async()=>{throw Error('Resumo indisponível.');}};
 const view=mountReaderAI(doc,api,()=>data,result=>{rendered=result;});
 view.render(data);
 const card=nodes.get('reader-summary-card'),button=nodes.get('reader-summary-generate');
 const state=nodes.get('reader-summary-state');
 assert.equal(card.hidden,true);
 data={...data,hasTranscript:true,ai};
 view.render(data);
 assert.equal(card.hidden,false);
 assert.equal(button.disabled,false);
 const pending=button.onclick();
 assert.equal(state.textContent,'Gerando resumo…');
 assert.equal(button.disabled,true);
 await pending;
 assert.equal(state.textContent,'Resumo indisponível.');
 assert.equal(nodes.get('reader-ai-state').textContent,'');
 assert.equal(button.disabled,false);
 const summary={markdown:'### Resumo'};
 api.summary=async(...args)=>{assert.deepEqual(args,['one','r1',false]);return summary;};
 await button.onclick();
 assert.equal(rendered,summary);
 assert.equal(card.hidden,false);
 assert.equal(nodes.get('reader-summary-heading').hidden,true);
 assert.equal(button.disabled,false);
 assert.equal(button.textContent,'Refazer resumo');
 assert.equal(state.textContent,'');
 const updated={markdown:'### Resumo refeito'};
 api.summary=async(...args)=>{assert.deepEqual(args,['one','r1',true]);return updated;};
 const regenerate=button.onclick();
 assert.equal(state.textContent,'Refazendo resumo…');
 assert.equal(data.summary,summary);
 await regenerate;
 assert.equal(rendered,updated);
 assert.equal(button.disabled,false);
});
test('plain Enter submits the chat form and Shift+Enter keeps native editing',()=>{
 const nodes=new Map();
 const doc={getElementById(id){
  if(!nodes.has(id))nodes.set(id,{value:'',replaceChildren(){}});
  return nodes.get(id);
 }};
 const data={id:'one',revision:'r1',ai:{enabled:true}};
 mountReaderAI(doc,{},()=>data,()=>{}).render(data);
 const input=nodes.get('reader-question'),button=nodes.get('reader-question-send'),submissions=[];
 nodes.get('reader-question-form').requestSubmit=submitter=>submissions.push(submitter);
 const pressEnter=(options={})=>{
  const event={key:'Enter',defaultPrevented:false,preventDefault(){this.defaultPrevented=true;},...options};
  input.onkeydown(event);
  return event.defaultPrevented;
 };
 assert.equal(pressEnter(),true);
 assert.equal(submissions.length,0);
 input.value='Qual é o prazo?';
 input.oninput();
 assert.equal(pressEnter({shiftKey:true}),false);
 assert.equal(pressEnter({isComposing:true}),false);
 assert.equal(pressEnter({repeat:true}),true);
 assert.equal(submissions.length,0);
 assert.equal(pressEnter(),true);
 assert.deepEqual(submissions,[button]);
});
test('renderer requires explicit action and discards late answers after meeting switch',async()=>{const nodes=new Map(),doc={getElementById:id=>{if(!nodes.has(id))nodes.set(id,{textContent:'',value:'',replaceChildren(...children){this.children=children;}});return nodes.get(id);},createElement:()=>({textContent:''})};let data={id:'one',revision:'r1',ai:{enabled:true,summaryEnabled:true}},resolve,calls=0;const view=mountReaderAI(doc,{question:()=>{calls++;return new Promise(r=>resolve=r);}},()=>data,()=>{});view.render(data);doc.getElementById('reader-question').value='prazo';const pending=doc.getElementById('reader-question-form').onsubmit({preventDefault(){}});assert.equal(calls,1);data={id:'two',revision:'r2',ai:{enabled:false,reason:'Somente local'}};view.render(data);resolve({answer:'private old answer',citations:[]});await pending;assert.equal(doc.getElementById('reader-ai-answer').textContent,'');assert.equal(doc.getElementById('reader-question').value,'');assert.equal(doc.getElementById('reader-question-send').disabled,true);});
test('renders chat Markdown, links only verified citations, and hides the native IPC prefix',async()=>{
 const node=localName=>({localName,value:'',children:[],append(...children){this.children.push(...children);},replaceChildren(){this.children=[];}});
 const nodes=new Map();
 const doc={getElementById:id=>{if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},createElement:node,createTextNode:text=>({textContent:text})};
 const data={id:'one',revision:'r1',ai:{enabled:true}};
 const jumps=[];
 const api={question:async()=>({
  parts:[{text:'1. **Prazo** sexta-feira [00:00:40](#t=40000)\n2. *Confirmar* [endereço](https://example.com)',citations:[{id:'hit',startMs:2000}]}],
  limitation:'A **hora exata** não foi mencionada.'
 })};
 mountReaderAI(doc,api,()=>data,()=>{},{seek:(...args)=>jumps.push(args)}).render(data);
 const send=()=>{
  nodes.get('reader-question').value='prazo';
  return nodes.get('reader-question-form').onsubmit({preventDefault(){}});
 };
 await send();
 const descendants=element=>[element,...(element.children||[]).flatMap(descendants)];
 const rendered=descendants(nodes.get('reader-ai-answer'));
 assert.deepEqual(rendered.filter(item=>item.localName==='strong').map(item=>item.children[0].textContent),['Prazo','hora exata']);
 assert.equal(rendered.find(item=>item.localName==='ol').children.length,2);
 assert.equal(rendered.filter(item=>item.localName==='a').length,0);
 const buttons=rendered.filter(item=>item.localName==='button');
 assert.deepEqual(buttons.map(item=>item.textContent),['00:00:02']);
 buttons[0].onclick();
 assert.deepEqual(jumps,[[2000,'hit']]);
 api.question=async()=>{throw Error("Error invoking remote method 'reader:question': Error: A transcrição mudou.");};
 await send();
 assert.equal(nodes.get('reader-ai-state').textContent,'A transcrição mudou.');
});
test('reader IPC pins sender and meeting before and after async response and get never generates',async()=>{
 let release,calls=0;
 const invoke=()=>{calls++;return new Promise(resolve=>{release=resolve;});};
 const cleared=[];
 const {handlers,scope}=captureReaderIPC({optionalOpenAI:{summarize:invoke,ask:invoke,state:()=>({enabled:true}),clear:(...args)=>cleared.push(args)},
  library:{reader:()=>({hasTranscript:true,audioSources:[]}),annotations:{comments:()=>({items:[]})},images:{list:()=>[]}},preferences:{info:()=>({userName:''})},
  readerRetry:{status:()=>({})},readerTextEdit:{status:()=>({})}});
 const sender=scope.reader.webContents;
 handlers.get('reader:get')({sender});assert.equal(calls,0);
 for(const endpoint of ['summary','question']){
  const handler=handlers.get('reader:'+endpoint);
  assert.throws(()=>handler({sender:{}},'one','rev','Pergunta'),/Janela inválida/);
  await assert.rejects(handler({sender},'two','rev','Pergunta'),/reunião mudou/);
  const pending=handler({sender},'one','rev','Pergunta');
  scope.readerId='two';release({});
  await assert.rejects(pending,/reunião mudou/);
  scope.readerId='one';
 }
 assert.equal(calls,2);
 const clear=handlers.get('reader:chat-clear');
 assert.throws(()=>clear({sender:{}},'one',chatId),/Janela inválida/);
 assert.throws(()=>clear({sender},'two',chatId),/reunião mudou/);
 clear({sender},'one',chatId);
 assert.deepEqual(cleared,[['one',chatId,undefined]]);
});
