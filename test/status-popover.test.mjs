import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
import {mountStatusPopover,finalizedCoverage,formatPopoverTime} from '../src/status-popover.mjs';
const html=fs.readFileSync(new URL('../src/index.html',import.meta.url),'utf8');
const source=fs.readFileSync(new URL('../src/status-popover.mjs',import.meta.url),'utf8');
function fixture(){const nodes=new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],{textContent:'',hidden:false,value:''}]));return {nodes,document:{body:{dataset:{}},getElementById:id=>nodes.get(id)}};}
test('markup preserves unique controls and adds isolated popover chrome',()=>{const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size);for(const id of ['record-toggle','record-toggle-label','record-retroactive','meeting-question','meeting-answer','record-mark','record-image','status-stop','status-ask-close','controller-fields'])assert.ok(ids.includes(id));assert.match(html,/href="recording.css"/);});
test('confirmed timestamp excludes partial invalid and explicitly nonfinal segments',()=>{assert.equal(finalizedCoverage([{endMs:1000},{endMs:9000,partial:true},{endMs:20000,final:false},{endMs:Infinity},{endMs:-2}]),1000);assert.equal(finalizedCoverage([]),null);assert.equal(formatPopoverTime(61000),'01:01');});
test('render and dismissal preserve question and answer and never claim full audio coverage',()=>{const {nodes,document}=fixture(),view=mountStatusPopover(document);nodes.get('meeting-question').value='Minha pergunta';view.render({mode:'ask',answer:'Resposta',lastQuestion:'Pergunta anterior',finalizedSegments:[{endMs:65000}]});assert.equal(nodes.get('status-coverage').textContent,'Texto confirmado até ~01:05');view.render({mode:'recording',elapsedMs:72000});assert.equal(nodes.get('meeting-answer').textContent,'Resposta');assert.equal(nodes.get('meeting-question').value,'Minha pergunta');assert.equal(nodes.get('status-clock').textContent,'01:12');assert.equal(nodes.get('status-stop').hidden,false);view.render({mode:'idle'});assert.equal(nodes.get('status-stop').hidden,true);assert.equal(nodes.get('status-coverage').textContent,'Sem trechos finalizados disponíveis');});
test('readiness is supplied, stop respects busy and module cannot perform capture or IPC',()=>{const {nodes,document}=fixture();mountStatusPopover(document).render({mode:'recording',readinessText:'Microfone indisponível',stopping:true,liveEnabled:false});assert.equal(nodes.get('status-readiness').textContent,'Microfone indisponível');assert.equal(nodes.get('status-stop').disabled,true);assert.equal(nodes.get('meeting-question-open').hidden,true);assert.doesNotMatch(source,/window\.sonora|ipcRenderer|getUserMedia|AudioContext|\.innerHTML/);});

test('recording panel keeps selection and privacy actions available only in the relevant state',()=>{
 const {nodes,document}=fixture(),view=mountStatusPopover(document);
 const picker=nodes.get('status-choose-window'),localOnly=nodes.get('status-local-only');
 view.render({mode:'recording',preparing:true});
 assert.equal(picker.disabled,true);
 assert.equal(localOnly.disabled,true);
 view.render({mode:'recording'});
 assert.equal(picker.disabled,false);
 assert.equal(picker.textContent,'Escolher janela');
 assert.equal(localOnly.disabled,false);
 const windowLabel='Google Chrome · Reunião de teste';
 view.render({mode:'recording',windowLabel,imageSelectionPending:true,localOnlyPending:true});
 assert.equal(picker.textContent,'Trocar janela');
 assert.equal(nodes.get('status-window').textContent,windowLabel);
 assert.equal(picker.disabled,true);
 assert.equal(localOnly.disabled,true);
 view.render({mode:'recording',windowLabel,localOnly:true});
 assert.equal(picker.disabled,false);
 assert.equal(localOnly.hidden,true);
 assert.equal(nodes.get('status-local-only-state').hidden,false);
 for(const mode of ['ask','idle']){
  view.render({mode});
  assert.equal(nodes.get('status-image-window').hidden,true);
  assert.equal(nodes.get('status-session-actions').hidden,true);
 }
});

test('main HUD has no dedicated X while question return and lifecycle hiding remain',()=>{
 const renderer=fs.readFileSync(new URL('../src/recording.js',import.meta.url),'utf8');
 const main=fs.readFileSync(new URL('../src/main.cjs',import.meta.url),'utf8');
 assert.doesNotMatch(html,/id="status-close"/);
 assert.doesNotMatch(renderer,/\$\('status-close'\)/);
 assert.match(html,/id="status-ask-close"/);
 assert.match(renderer,/\$\('status-ask-close'\)\.onclick/);
 assert.match(main,/input.key==='Escape'/);
 assert.match(main,/panel.on\('blur',closeOnBlur\)/);
 assert.match(main,/panel.on\('close',e=>/);
 assert.match(html,/id="status-stop"/);
});
