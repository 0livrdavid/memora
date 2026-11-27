import {mountReaderComments} from '../src/reader-comments.mjs';
import {mountReaderImages} from '../src/reader-images.mjs';
import {renderMarkdown,summarySource} from '../src/reader-markdown.mjs';
import {captureReaderIPC} from './reader-ipc-harness.mjs';
import {mountReaderAI} from '../src/reader-ai.mjs';
import {readerPages,pageForSegment,searchSegments} from '../src/reader-pages.mjs';
import {renderSpeakerPanel,speakerDisplay} from '../src/speaker-panel.mjs';
import {wordTokens,wordAt,patchParts} from '../src/edit-text.mjs';
import {transcriptBlocks,BLOCK_LIMITS} from '../src/transcript-blocks.mjs';
import{test}from'node:test';import assert from'node:assert/strict';import fs from'node:fs';import os from'node:os';import path from'node:path';import vm from'node:vm';import{createRequire}from'node:module';import{preferredBundle}from'../scripts/app-bundle.mjs';import{createPlayback}from'../src/reader-playback.mjs';const require=createRequire(import.meta.url),{readBuild}=require('../src/app-build.cjs');
class E{get open(){return this._open||false}set open(value){this._open=value;this.listeners?.toggle?.()}constructor(){this.dataset={};this.open=false;this.children=[];this.textContent='';this.hidden=false;this.value='';this.plays=0;this.pauses=0;this.style={};this.paused=true;this.listeners={};this.classList={toggle(){},add(){}};}addEventListener(k,f){this.listeners[k]=f}setAttribute(k,v){this[k]=v}getAttribute(k){return this[k]||null}hidePopover(){this.open=false}append(...x){this.children.push(...x)}replaceChildren(...x){this.children=x}removeAttribute(k){this[k]=''}focus(){this.focused=true}select(){this.selected=true}showModal(){this.open=true}close(){this.open=false}load(){}pause(){this.pauses++;this.paused=true}play(){this.plays++;this.paused=false;return Promise.resolve()}}
async function reader(initial,options={}){const html=fs.readFileSync(new URL('../src/reader.html',import.meta.url),'utf8'),nodes={};for(const m of html.matchAll(/id="([^"]+)"/g))nodes[m[1]]=new E();let data=initial,changed,renamed,requests=[],names=[],renames=[],retried=[],textEdits=[],editLease,editBlocked,operation,listeners={},revoked=0;const context=vm.createContext({mountReaderAI,mountReaderComments,mountReaderImages,renderMarkdown,summarySource,speakerDisplay,readerPages,pageForSegment,searchSegments,requestAnimationFrame:fn=>setTimeout(fn,0),setTimeout,Event,renderSpeakerPanel,wordTokens,wordAt,transcriptBlocks,BLOCK_LIMITS,createPlayback:options=>createPlayback({...options,makeURL:()=> 'blob:fixture',releaseURL:()=>revoked++}),document:{body:new E(),dispatchEvent(){},querySelector:selector=>selector==='main'?(nodes.main??=Object.assign(new E(),{scrollTop:0})):selector==='.reader-paging'?(nodes.paging??=new E()):null,getElementById:id=>nodes[id],querySelectorAll:selector=>Object.values(nodes).flatMap(n=>elements(n,e=>e.className===selector.slice(1))),createElement:()=>new E(),createTextNode:text=>Object.assign(new E(),{textContent:text}),documentElement:{scrollWidth:700}},innerWidth:700,URL:{createObjectURL:()=> 'blob:fixture',revokeObjectURL:()=>revoked++},Blob:class{},phrases:s=>s,timestamp:ms=>String(ms),window:{addEventListener:(event,fn)=>listeners[event]=fn,reader:{editBlocked:fn=>editBlocked=fn,beginWordEdit:async(id,revision,segmentId,offset)=>{textEdits.push(['word',id,revision,segmentId,offset]);if(options.beginWordEdit)return options.beginWordEdit(id,revision,segmentId,offset);const segment=data.segments.find(s=>s.segmentId===segmentId);editLease={id,revision,kind:'word',segmentId,token:'fixture-token',word:wordAt(segment.text,offset),segment:structuredClone(segment)};return structuredClone(editLease);},beginBlockEdit:async(id,revision,index)=>{textEdits.push(['block',id,revision,index]);const block=transcriptBlocks(data.segments)[index];editLease={id,revision,kind:'block',token:'fixture-token',blockIndex:index,startMs:block.startMs,endMs:block.endMs,speakerId:block.speakerId,source:block.source,parts:block.phrases.map((p,i)=>({partId:'part-'+i,segmentId:data.segments[p.segmentIndex].segmentId,text:p.text,start:p.textStart,end:p.textEnd,startMs:p.startMs,endMs:p.endMs,approximate:p.approximate}))};return structuredClone(editLease);},saveTextEdit:async(id,token,payload)=>{textEdits.push(['save',id,token,payload]);if(data.revision!==editLease.revision)throw Error('A transcrição mudou. Seu rascunho foi mantido.');if(options.saveTextEdit)await options.saveTextEdit(id,token,payload);const parts=editLease.kind==='word'?[{partId:'word',segmentId:editLease.segmentId,...editLease.word}]:editLease.parts,changes=editLease.kind==='word'?[{partId:'word',text:payload}]:payload,patched=patchParts(data.segments,parts,changes);data={...data,revision:'edited-'+textEdits.length,segments:data.segments.map(s=>{const update=patched.updates.find(u=>u.segmentId===s.segmentId);return update?{...s,...update,edited:true}:s;})};return {revision:data.revision};},endTextEdit:async(id,token)=>{textEdits.push(['end',id,token]);return true;},operation:fn=>operation=fn,retryState:async()=>data.retry,retranscribe:async(id,revision)=>{retried.push([id,revision]);return options.retranscribe?options.retranscribe(id,revision):{cancelled:true}},rename:async(id,title)=>{renames.push([id,title]);if(options.rename)return options.rename(id,title);if(!title.trim()||title.trim().length>160)throw Error('Use um nome de 1 a 160 caracteres.');data={...data,title:title.trim()};renamed({id,title:data.title});return {id,title:data.title};},get:async()=>structuredClone(data),close(){},renamed:f=>renamed=f,changed:f=>changed=f,block:async(...x)=>{requests.push(['block',...x]);return {audio:new Uint8Array(44)};},phrase:async(...x)=>{requests.push(['phrase',...x]);return {audio:new Uint8Array(44)};},clips:async(revision,speakerId)=>data.segments.filter(s=>s.speakerId===speakerId&&data.audioSources.includes(s.source)),clip:async(...x)=>{requests.push(x);return {audio:new Uint8Array(44)};},sample:async(...x)=>{requests.push(x);return{audio:new Uint8Array(44),count:2,startMs:0}},name:async(...x)=>{names.push(x);data.speakers.find(s=>s.id===x[1]).name=x[2];}}}});const source=fs.readFileSync(new URL('../src/reader.js',import.meta.url),'utf8').replace(/^import .*?;\n/gm,'');await vm.runInContext('(async()=>{'+source+'})()',context);return{nodes,requests,names,renames,retried,textEdits,blocked:message=>editBlocked(message),operation:state=>operation(state),listeners,get title(){return context.document.title},get revoked(){return revoked},async change(next){data=next;await changed();}};}
const legacy=()=>({id:'fixture',title:'Fixture',startedAt:new Date().toISOString(),durationMs:3000,resultId:'legacy',revision:'rev',audioSources:['computer'],speakers:[],segments:[{source:'computer',text:'Texto fixture',startMs:0,endMs:1000}]}),diarized=()=>({...legacy(),resultId:'diarized-result',speakers:[{id:'remote-1',name:'Remoto 1',label:'Remoto 1'}],segments:[{source:'computer',speakerId:'remote-1',text:'Texto fixture',startMs:0,endMs:1000,uncertain:false}]});
test('legacy transcript keeps speaker details collapsed and never starts processing or playback',async()=>{const ui=await reader(legacy());assert.equal(ui.nodes['speaker-settings'].hidden,false);assert.equal(ui.nodes['speaker-settings'].open,false);assert.equal(ui.nodes['speaker-count'].textContent,'0');assert.equal(ui.nodes['speaker-empty'].hidden,false);assert.match(ui.nodes['speaker-empty'].textContent,/Nenhum falante identificado/);assert.equal(ui.nodes['speaker-list'].children.length,0);assert.equal(ui.nodes['phrase-audio'].plays,0);assert.equal(ui.requests.length,0);assert.equal(ui.names.length,0);});
test('diarized transcript exposes naming and explicit navigation through available clips',async()=>{const d=diarized();d.segments.push({...d.segments[0],startMs:1200,endMs:2200});const ui=await reader(d);assert.equal(ui.nodes['speaker-settings'].hidden,false);assert.equal(ui.nodes['speaker-empty'].hidden,true);assert.equal(ui.nodes['speaker-list'].children.length,1);assert.equal(ui.nodes['phrase-audio'].plays,0);const row=ui.nodes['speaker-list'].children[0],form=row.children[0],player=row.children[1];await player.children[1].onclick();player.children[2].onclick();await player.children[1].onclick();assert.deepEqual(ui.requests.map(a=>a[2]),[0,1]);assert.equal(ui.nodes['phrase-audio'].plays,2);form.children[0].children[0].value='Pessoa fixture';await form.onsubmit({preventDefault(){}});assert.equal(ui.names.length,1);assert.deepEqual(Array.from(ui.names[0]),['diarized-result','remote-1','Pessoa fixture']);});
test('switching to transcript without speakers stops old audio and shows the explanation',async()=>{const ui=await reader(diarized());await ui.nodes['speaker-list'].children[0].children[1].children[1].onclick();const before=ui.nodes['phrase-audio'].pauses;await ui.change(legacy());assert.ok(ui.nodes['phrase-audio'].pauses>before);assert.equal(ui.nodes['speaker-list'].children.length,0);assert.equal(ui.nodes['speaker-empty'].hidden,false);assert.equal(ui.revoked,1);});
test('instance build metadata reports actual bundle path and launcher prefers only matching installed project',t=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'memora-build-info-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const installed=path.join(root,'Applications/Memora.app'),resources=path.join(installed,'Contents/Resources/app');fs.mkdirSync(resources,{recursive:true});const meta={build:'2026-10-30-speaker-discovery',entry:path.join(root,'src/main.cjs'),data:path.join(root,'.local')};fs.writeFileSync(path.join(resources,'memora-build.json'),JSON.stringify(meta));const app={getPath:()=>path.join(installed,'Contents/MacOS/Electron'),getAppPath:()=>resources,getVersion:()=> '0.1.0'};assert.deepEqual(readBuild(app),{id:meta.build,bundle:installed,version:'0.1.0'});assert.equal(preferredBundle(root,installed),installed);meta.entry='/other-project/src/main.cjs';fs.writeFileSync(path.join(resources,'memora-build.json'),JSON.stringify(meta));assert.equal(preferredBundle(root,installed),path.join(root,'.local/macos/Memora.app'));meta.build='<invalid>';fs.writeFileSync(path.join(resources,'memora-build.json'),JSON.stringify(meta));assert.equal(readBuild(app).id,'desenvolvimento');});
test('experimental result without speakers does not incorrectly tell user to switch backend',async()=>{const data=legacy();data.engine={name:'whisperx-nemotron-experimental'};const ui=await reader(data);assert.match(ui.nodes['speaker-empty'].textContent,/Nenhum falante identificado/);assert.doesNotMatch(ui.nodes['speaker-empty'].textContent,/selecione Configurações/);assert.equal(ui.nodes['phrase-audio'].plays,0);});

function elements(node,predicate){return [...(predicate(node)?[node]:[]),...node.children.flatMap(child=>elements(child,predicate))];}
test('grouped reader renders one name and range, keeps text and exposes individual timestamps and clips',async()=>{
 const data=diarized();data.segments.push({...data.segments[0],text:'Segundo trecho.',startMs:1200,endMs:2200});const ui=await reader(data),content=ui.nodes['reader-content'];
 assert.equal(content.children.length,1);const origins=elements(content,n=>n.className==='origin');assert.equal(origins.length,1);assert.equal(origins[0].children[0].textContent,'Pessoa 1');
 const details=elements(content,n=>n.className==='block-segments');assert.equal(details.length,1);assert.equal(details[0].children[0].textContent,'Trechos');assert.equal(details[0].open,false);assert.equal(details[0].children[0].title,'Tempos e áudio de 2 trechos');
 const block=elements(content,n=>n.className?.split(' ').includes('block-play'))[0];await block.onclick();assert.deepEqual(Array.from(ui.requests[0]),['block','rev',0]);
 details[0].open=true;const clips=elements(content,n=>n.className==='phrase-play');assert.equal(clips.length,2);await clips[1].onclick();assert.deepEqual(Array.from(ui.requests[1]),['phrase','rev',1,1200,2200]);assert.equal(block.textContent,'▶');
 data.audioSources=[];await ui.change(data);assert.equal(elements(content,n=>n.className?.split(' ').includes('block-play'))[0].disabled,true);assert.ok(elements(content,n=>n.className==='phrase-play').every(n=>n.disabled));
});


test('reader starts paused with compact information, speaker count and the full audio selected',async()=>{
 const data=diarized();data.durationMs=12000;data.audioUrl='memora-audio://meeting/demo';const ui=await reader(data);
 assert.equal(ui.nodes['speaker-settings'].open,false);
 assert.equal(ui.nodes['speaker-count'].textContent,'1');assert.match(ui.nodes['reader-meta'].textContent,/12 s · 1 falante$/);
 assert.equal(ui.nodes['player-context'].textContent,'Áudio da reunião: na íntegra');
 assert.equal(ui.nodes['reader-full-audio'].src,data.audioUrl);assert.equal(ui.nodes['reader-full-audio'].plays,0);
 assert.equal(ui.nodes['reader-audio-full']['aria-pressed'],'true');
 assert.equal(ui.nodes['phrase-audio'].src,'');assert.equal(ui.nodes['phrase-audio'].plays,0);assert.equal(ui.nodes['playback-stop'].hidden,true);
 const html=fs.readFileSync(new URL('../src/reader.html',import.meta.url),'utf8');
 assert.ok(html.indexOf('id="playback"')<html.indexOf('id="speaker-settings"'));
 assert.match(html,/<strong>Memora<\/strong>/);assert.match(html,/id="reader-close"[^>]*>Fechar<\/button>/);
 assert.doesNotMatch(html,/<audio[^>]*\s(?:src|autoplay)=/);
});

test('single blocks keep original text and closed Trechos with exact playable interval',async()=>{
 const data=diarized();data.segments[0].text='<script>untrusted</script> Texto original.';
 const before=JSON.stringify(data),ui=await reader(data),content=ui.nodes['reader-content'];
 assert.equal(JSON.stringify(data),before);assert.equal(content.children.length,1);
 const details=elements(content,n=>n.className==='block-segments');assert.equal(details.length,1);assert.equal(details[0].open,false);
 assert.equal(details[0].children[0].textContent,'Trechos');assert.equal(details[0].children[0].title,'Tempos e áudio de 1 trecho');
 const text=elements(content,n=>n.textContent===data.segments[0].text);assert.equal(text.length,1);assert.equal(text[0].children.length,0);
 const row=elements(content,n=>n.className?.split(' ').includes('single-play'))[0];assert.equal(row.textContent,'▶');
 await row.onclick();assert.deepEqual(Array.from(ui.requests[0]),['phrase','rev',0,0,1000]);assert.equal(row.textContent,'Ⅱ');assert.equal(row['aria-pressed'],'true');assert.match(row['aria-label'],/^Pausar · Ouvir trecho/);
 assert.equal(ui.nodes['playback-stop'].hidden,false);await row.onclick();assert.equal(row.textContent,'▶');assert.equal(row['aria-pressed'],'false');
 ui.nodes['playback-stop'].onclick();assert.equal(row.textContent,'▶');assert.equal(ui.nodes['playback-stop'].hidden,true);
 elements(content,n=>n.className==='block-segments')[0].open=true;const clip=elements(content,n=>n.className==='phrase-play')[0];await clip.onclick();assert.deepEqual(Array.from(ui.requests.at(-1)),['phrase','rev',0,0,1000]);
});

test('review badges preserve uncertainty without rendering the long explanatory paragraph',async()=>{
 const data=diarized();data.warning='Confira nomes por amostra. Diarização identifica grupos por fonte, não pessoas conhecidas. Respostas curtas podem não ser detectadas.';data.segments[0].uncertain=true;data.segments[0].origin={overlap:true,echoRisk:true};
 const ui=await reader(data),content=ui.nodes['reader-content'];
 assert.equal(ui.nodes['reader-warning-indicator'].hidden,false);
 assert.equal(ui.nodes['reader-warning'],undefined);
 assert.doesNotMatch(fs.readFileSync(new URL('../src/reader.html',import.meta.url),'utf8'),/id="reader-warning"/);
 assert.equal(ui.nodes['reader-warning-indicator'].title,data.warning);
 const badge=elements(content,n=>n.className==='review-badge')[0];assert.equal(badge.textContent,'Revisar');
 assert.match(badge.title,/incerta/);assert.match(badge.title,/Sobreposição/);assert.match(badge.title,/eco/);
 const caution=elements(content,n=>n.className==='segment-caution')[0];assert.equal(caution.textContent,badge.title);
 assert.equal(elements(content,n=>n.className==='block-segments')[0].open,false);
});

test('long blocks disable only their whole-block action and missing audio preserves all text',async()=>{
 const data=diarized();data.segments.push({...data.segments[0],text:'Último trecho.',startMs:610000,endMs:612000});
 const ui=await reader(data),content=ui.nodes['reader-content'];
 const block=elements(content,n=>n.className?.split(' ').includes('block-play'))[0];assert.equal(block.disabled,true);assert.match(block.title,/10 minutos/);
 assert.ok(elements(content,n=>n.className==='phrase-play').every(n=>!n.disabled));
 data.audioSources=[];await ui.change(data);assert.match(ui.nodes['player-context'].textContent,/Áudio indisponível/);
 assert.ok(elements(content,n=>n.className==='phrase-play').every(n=>n.disabled));
 assert.ok(elements(content,n=>n.textContent==='Último trecho.').length);assert.equal(ui.nodes['phrase-audio'].plays,0);
});

test('naming refresh keeps current disclosures open but changing result folds them and stops playback',async()=>{
 const data=diarized(),ui=await reader(data);ui.nodes['speaker-settings'].open=true;
 const form=ui.nodes['speaker-list'].children[0].children[0];form.children[0].children[0].value='Pessoa fixture';await form.onsubmit({preventDefault(){}});
 assert.equal(ui.nodes['speaker-settings'].open,true);
 assert.equal(elements(ui.nodes['reader-content'],n=>n.className==='speaker-name')[0].textContent,'Pessoa fixture');
 await ui.change(legacy());assert.equal(ui.nodes['speaker-settings'].open,false);
 assert.equal(ui.nodes['speaker-count'].textContent,'0');assert.equal(ui.nodes['phrase-audio'].src,'');
});

test('speaker selector renders one card and keeps the chosen speaker on naming refresh',async()=>{
 const data=diarized();
 data.speakers.push({id:'remote-2',name:'Remoto 2',label:'Remoto 2'});
 data.segments.push({...data.segments[0],speakerId:'remote-2',text:'Segunda pessoa.',startMs:1100,endMs:2100});
 const ui=await reader(data),select=ui.nodes['speaker-select'],list=ui.nodes['speaker-list'];
 assert.deepEqual(select.children.map(option=>option.textContent),['Pessoa 1','Pessoa 2']);
 assert.equal(select.value,'remote-1');
 assert.equal(list.children.length,1);
 select.value='remote-2';await select.onchange();
 assert.equal(list.children.length,1);
 const [row]=list.children,[form,player,preview]=row.children;
 assert.equal(row.dataset.speakerId,'remote-2');
 assert.equal(preview.textContent,'Segunda pessoa.');
 await player.children[1].onclick();
 assert.deepEqual(Array.from(ui.requests[0]),['rev','remote-2',0]);
 form.children[0].children[0].value='Helena';await form.onsubmit({preventDefault(){}});
 assert.equal(select.value,'remote-2');
 assert.equal(select.children[1].textContent,'Helena');
 assert.equal(list.children[0].dataset.speakerId,'remote-2');
 await ui.change({...data,speakers:[data.speakers[0]]});
 assert.equal(select.value,'remote-1');
 await ui.change(legacy());
 assert.equal(select.hidden,true);
 assert.equal(list.children.length,0);
});


test('meeting rename is visible, selects current title, persists safely and keeps speaker names unchanged',async()=>{
 const data=diarized(),before=JSON.stringify(data),ui=await reader(data),n=ui.nodes;
 assert.equal(n['reader-rename'].disabled,false);n['reader-rename'].onclick();assert.equal(n['reader-rename-form'].hidden,false);assert.equal(n['reader-rename-title'].value,'Fixture');assert.equal(n['reader-rename-title'].selected,true);
 n['reader-rename-title'].value='  Reunião <img> / equipe  ';await n['reader-rename-form'].onsubmit({preventDefault(){}});
 assert.deepEqual(ui.renames,[['fixture','  Reunião <img> / equipe  ']]);assert.equal(n['reader-title'].textContent,'Reunião <img> / equipe');assert.equal(ui.title,'Reunião <img> / equipe · Memora');assert.equal(n['reader-rename-form'].hidden,true);assert.equal(n['reader-rename'].focused,true);assert.match(n['reader-rename-state'].textContent,/atualizado/);assert.equal(JSON.stringify(data),before);assert.equal(ui.names.length,0);assert.equal(ui.requests.length,0);
});
test('cancel and Escape close meeting rename without writes; invalid title stays editable',async()=>{
 const ui=await reader(legacy()),n=ui.nodes;
 n['reader-rename'].onclick();n['reader-rename-title'].value='Cancelado';n['reader-rename-cancel'].onclick();assert.equal(n['reader-rename-form'].hidden,true);assert.deepEqual(ui.renames,[]);
 n['reader-rename'].onclick();let prevented=false;ui.listeners.keydown({key:'Escape',preventDefault(){prevented=true}});assert.equal(prevented,true);assert.equal(n['reader-rename-form'].hidden,true);assert.deepEqual(ui.renames,[]);
 n['reader-rename'].onclick();n['reader-rename-title'].value='   ';await n['reader-rename-form'].onsubmit({preventDefault(){}});assert.equal(n['reader-rename-form'].hidden,false);assert.equal(n['reader-rename-save'].disabled,false);assert.equal(n['reader-rename-state']['data-error'],'true');assert.equal(n['reader-title'].textContent,'Fixture');assert.equal(n['reader-rename-title'].focused,true);
});
test('meeting rename rejects duplicate submits and cannot rename another session after navigation',async()=>{
 let finish;const ui=await reader(legacy(),{rename:(id,title)=>new Promise(resolve=>finish=()=>resolve({id,title}))}),n=ui.nodes;
 n['reader-rename'].onclick();n['reader-rename-title'].value='Somente primeira';const request=n['reader-rename-form'].onsubmit({preventDefault(){}});
 assert.equal(n['reader-rename-save'].disabled,true);assert.equal(n['reader-rename-cancel'].disabled,true);await n['reader-rename-form'].onsubmit({preventDefault(){}});n['reader-rename-cancel'].onclick();assert.equal(n['reader-rename-form'].hidden,false);assert.equal(ui.renames.length,1);
 await ui.change({...legacy(),id:'other',title:'Outra reunião'});assert.equal(n['reader-rename-form'].hidden,true);assert.equal(n['reader-rename-state'].hidden,true);finish();await request;assert.equal(n['reader-title'].textContent,'Outra reunião');assert.equal(n['reader-rename'].disabled,false);assert.equal(n['reader-rename-state'].hidden,true);
 n['reader-rename'].onclick();await ui.change({...legacy(),id:'third',title:'Terceira reunião'});await n['reader-rename-form'].onsubmit({preventDefault(){}});assert.equal(ui.renames.length,1);
});
test('reader meeting rename IPC validates sender and displayed ID and broadcasts the updated title',()=>{
 const sender={},calls=[];
 const {handlers}=captureReaderIPC({reader:{webContents:sender},readerId:'session-a',library:{rename:(id,title)=>{calls.push(['rename',id,title]);return {id,title}}},refreshLibrary:(ids,result)=>calls.push(['refresh',Array.from(ids),result])});
 const handler=handlers.get('reader:rename');
 assert.throws(()=>handler({sender:{}},'session-a','No'),/Janela inválida/);assert.throws(()=>handler({sender},'session-b','No'),/reunião mudou/);assert.deepEqual(calls,[]);
 assert.deepEqual(handler({sender},'session-a','Novo'),{id:'session-a',title:'Novo'});assert.deepEqual(calls,[['rename','session-a','Novo'],['refresh',['session-a'],{id:'session-a',title:'Novo'}]]);
 const preload=fs.readFileSync(new URL('../src/reader-preload.cjs',import.meta.url),'utf8');assert.match(preload,/rename:\(id,title\)=>ipcRenderer.invoke\('reader:rename',id,title\)/);
});

test('renaming only the meeting title keeps active audio and expanded transcript details intact',async()=>{
 const ui=await reader(diarized()),n=ui.nodes,block=n['reader-content'].children[0],detail=elements(block,value=>value.className==='block-segments')[0];detail.open=true;n['speaker-settings'].open=true;
 await elements(block,value=>value.className==='phrase-play')[0].onclick();const pauses=n['phrase-audio'].pauses;
 n['reader-rename'].onclick();n['reader-rename-title'].value='Novo título';await n['reader-rename-form'].onsubmit({preventDefault(){}});
 assert.equal(n['reader-content'].children[0],block);assert.equal(detail.open,true);assert.equal(n['phrase-audio'].paused,false);assert.equal(n['phrase-audio'].pauses,pauses);assert.equal(n['speaker-settings'].open,true);
});
test('retry button submits the displayed ID/revision once and cancel leaves the current text intact',async()=>{let release;const gate=new Promise(r=>release=r),data={...diarized(),retry:{id:'fixture',enabled:true}},ui=await reader(data,{retranscribe:()=>gate}),n=ui.nodes,content=n['reader-content'].children[0];const first=n['reader-retranscribe'].onclick();await n['reader-retranscribe'].onclick();assert.deepEqual(ui.retried,[['fixture','rev']]);assert.equal(n['reader-retranscribe'].disabled,true);release({cancelled:true});await first;assert.equal(n['reader-retranscribe'].disabled,false);assert.match(n['reader-retranscribe-state'].textContent,/cancelada/);assert.equal(n['reader-content'].children[0],content);});
test('retry operation updates explain missing audio and progress without rebuilding the reader or stopping playback',async()=>{const ui=await reader({...diarized(),retry:{id:'fixture',enabled:true}}),n=ui.nodes,content=n['reader-content'].children[0],pauses=n['phrase-audio'].pauses;ui.operation({id:'fixture',enabled:false,reason:'Áudio indisponível'});assert.equal(n['reader-retranscribe'].disabled,true);assert.equal(n['reader-retranscribe-state'].textContent,'Áudio indisponível');ui.operation({id:'fixture',enabled:false,working:true,reason:'Diarização em andamento'});assert.equal(n['reader-retranscribe']['aria-label'],'Refazendo transcrição…');assert.equal(n['reader-content'].children[0],content);assert.equal(n['phrase-audio'].pauses,pauses);});
test('reader header shows measured audio progress and returns to an indeterminate bar for other stages',async()=>{
 const ui=await reader({...diarized(),hasTranscript:false,retry:{id:'fixture',enabled:false,working:true,progress:{stage:'preparation'}}});
 const n=ui.nodes,bar=n['reader-progress-bar'],label=n['reader-progress-label'];
 assert.equal(n['reader-progress'].hidden,false);
 assert.equal(label.textContent,'Preparando…');
 for(const percent of [0,42,100]){
  ui.operation({id:'fixture',working:true,progress:{stage:'transcription',percent}});
  assert.equal(label.textContent,percent+'%');assert.equal(bar.value,percent);
 }
 ui.operation({id:'fixture',working:true,progress:{stage:'transcription',phase:'Alinhando os tempos no Mac',percent:100}});
 assert.equal(label.textContent,'Alinhando tempos');assert.equal(bar.value,'');
 for(const [stage,text] of [['speakers','Separando falantes'],['finalization','Finalizando…'],['cancelling','Encerrando…']]){
  ui.operation({id:'fixture',working:true,progress:{stage,percent:100}});
  assert.equal(label.textContent,text);assert.equal(bar.value,'');
 }
 ui.operation({id:'other',working:false});assert.equal(n['reader-progress'].hidden,false);
 ui.operation({id:'fixture',working:false,enabled:true});assert.equal(n['reader-progress'].hidden,true);
});
test('a late retry response cannot change another meeting and releases its temporary disabled state',async()=>{let release;const gate=new Promise(r=>release=r),ui=await reader({...diarized(),retry:{id:'fixture',enabled:true}},{retranscribe:()=>gate});const first=ui.nodes['reader-retranscribe'].onclick();await ui.change({...diarized(),id:'other',title:'Outra reunião',retry:{id:'other',enabled:true}});release({cancelled:true});await first;assert.equal(ui.nodes['reader-title'].textContent,'Outra reunião');assert.equal(ui.nodes['reader-retranscribe'].disabled,false);assert.equal(ui.nodes['reader-retranscribe-state'].textContent,'');});


const editFixture=()=>{const d=diarized();d.retry={enabled:true};d.segments[0].segmentId='segment-edit-fixture';d.segments[0].text='Olá, palavra repetida, palavra!';return d;};
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
const inline=ui=>elements(ui.nodes['reader-content'],n=>n.className==='inline-word-input')[0];
const inlineButtons=ui=>elements(ui.nodes['reader-content'],n=>n.className==='inline-word-actions')[0].children;
const press=(key)=>({key,preventDefault(){},stopPropagation(){}});
test('word selection by keyboard opens an inline editor and preserves punctuation and the other occurrence',async()=>{
 const ui=await reader(editFixture()),span=elements(ui.nodes['reader-content'],n=>n.className==='transcript-text')[0];span.onkeydown(press('ArrowRight'));span.onkeydown(press('Enter'));await tick();
 assert.equal(ui.nodes['text-editor'].open,false);assert.equal(inline(ui).value,'palavra');assert.equal(inline(ui).focused,true);assert.equal(ui.nodes['reader-retranscribe'].disabled,true);inline(ui).value='termo';await inlineButtons(ui)[0].onclick();
 const updated=elements(ui.nodes['reader-content'],n=>n.className==='transcript-text')[0];assert.equal(updated.textContent,'Olá, termo repetida, palavra!');assert.equal(updated.focused,true);assert.equal(inline(ui),undefined);assert.equal(ui.nodes['text-edit-notice'].textContent,'Palavra salva.');
});
test('inline Escape cancellation and unload guard preserve unsaved text explicitly',async()=>{
 const ui=await reader(editFixture()),span=elements(ui.nodes['reader-content'],n=>n.className==='transcript-text')[0];span.onkeydown(press('F2'));await tick();inline(ui).value='Rascunho';const unload={preventDefault(){this.prevented=true}};ui.listeners.beforeunload(unload);assert.equal(unload.prevented,true);assert.equal(unload.returnValue,false);
 inline(ui).listeners.keydown(press('Escape'));await tick();assert.equal(inline(ui),undefined);assert.equal(ui.textEdits.some(x=>x[0]==='save'),false);assert.equal(elements(ui.nodes['reader-content'],n=>n.className==='transcript-text')[0].textContent,'Olá, palavra repetida, palavra!');
});
test('inline saving failures and external conflicts keep the draft until explicit cancellation',async()=>{
 let fail=true;const ui=await reader(editFixture(),{saveTextEdit:async()=>{if(fail)throw Error('Falha de disco simulada');}}),span=elements(ui.nodes['reader-content'],n=>n.className==='transcript-text')[0];span.onkeydown(press('Enter'));await tick();inline(ui).value='Correção';await inlineButtons(ui)[0].onclick();assert.equal(inline(ui).value,'Correção');assert.equal(inline(ui).disabled,false);assert.match(elements(ui.nodes['reader-content'],n=>n.className==='inline-word-state')[0].textContent,/Falha de disco/);
 const next=editFixture();next.title='Alteração externa';next.revision='external';await ui.change(next);assert.equal(inline(ui).value,'Correção');fail=false;await inlineButtons(ui)[0].onclick();assert.match(elements(ui.nodes['reader-content'],n=>n.className==='inline-word-state')[0].textContent,/mudou/);assert.equal(inline(ui).value,'Correção');ui.blocked('Salve ou cancele antes de sair.');assert.match(elements(ui.nodes['reader-content'],n=>n.className==='inline-word-state')[0].textContent,/Salve ou cancele/);await inlineButtons(ui)[1].onclick();assert.equal(ui.nodes['reader-title'].textContent,next.title);
});
test('pending inline save disables cancellation and duplicate submission until one commit finishes',async()=>{
 let finish;const gate=new Promise(resolve=>finish=resolve),ui=await reader(editFixture(),{saveTextEdit:()=>gate}),span=elements(ui.nodes['reader-content'],n=>n.className==='transcript-text')[0];span.onkeydown(press('Enter'));await tick();inline(ui).value='Olá';const buttons=inlineButtons(ui),first=buttons[0].onclick();await tick();assert.equal(buttons[1].disabled,true);assert.equal(inline(ui).disabled,true);await buttons[0].onclick();await buttons[1].onclick();assert.equal(ui.textEdits.filter(x=>x[0]==='save').length,1);finish();await first;assert.equal(inline(ui),undefined);
});
test('Editar opens every segment of a visual block and saves their changes together',async()=>{
 const data=editFixture();data.segments.push({...data.segments[0],segmentId:'segment-second',startMs:1200,endMs:2200,text:'Texto do segundo trecho.'});const ui=await reader(data),button=elements(ui.nodes['reader-content'],n=>n.className==='block-edit')[0];assert.equal(button.textContent,'Editar');await button.onclick();assert.equal(ui.nodes['text-editor'].open,true);const fields=elements(ui.nodes['text-editor-fields'],n=>n.className==='block-text-input');assert.equal(fields.length,2);assert.equal(fields[0].value,data.segments[0].text);assert.equal(fields[1].value,data.segments[1].text);fields[0].value='Primeiro trecho corrigido.';fields[1].value='Segundo trecho corrigido.';await ui.nodes['text-editor-form'].onsubmit({preventDefault(){}});assert.equal(ui.nodes['text-editor'].open,false);assert.equal(ui.nodes['text-edit-notice'].textContent,'Bloco salvo.');const spans=elements(ui.nodes['reader-content'],n=>n.className==='transcript-text');assert.equal(spans[0].textContent,'Primeiro trecho corrigido.');assert.equal(spans[1].textContent,'Segundo trecho corrigido.');assert.equal(ui.textEdits.filter(x=>x[0]==='save').length,1);
});
test('assistive activation reads the actual text and opens an inline word rather than a modal',async()=>{const ui=await reader(editFixture()),span=elements(ui.nodes['reader-content'],n=>n.className==='transcript-text')[0];assert.equal(span['aria-label'],'Olá, palavra repetida, palavra!');assert.match(span['aria-description'],/setas/);await span.onclick({detail:1});assert.equal(inline(ui),undefined);await span.onclick({detail:0});assert.equal(inline(ui).value,'Olá');assert.equal(ui.nodes['text-editor'].open,false);await inlineButtons(ui)[1].onclick();assert.equal(ui.textEdits.some(x=>x[0]==='save'),false);});

test('automatic microphone naming is prefilled, identified as a default and remains editable without a confirmation step',async()=>{const data=diarized();Object.assign(data.speakers[0],{source:'microphone',name:'Nome padrão',autoNamed:true,nameOrigin:'microphone-default'});data.segments[0].source='microphone';const ui=await reader(data),form=ui.nodes['speaker-list'].children[0].children[0];assert.equal(form.children[0].children[0].value,'Nome padrão');assert.equal(form.children[0].children[1].textContent,'Nome padrão do microfone');assert.equal(form.children[1].title,'Salvar nome');assert.equal(ui.names.length,0);assert.equal(ui.nodes['phrase-audio'].plays,0);assert.equal(elements(ui.nodes['reader-content'],n=>n.className==='speaker-name')[0].textContent,'Nome padrão');});
