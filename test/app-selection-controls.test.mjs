import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const source=fs.readFileSync(new URL('../src/workspace.js',import.meta.url),'utf8');
function fixture(){
 const nodes=new Map(),picker={disabled:false,setDisabled(value){this.disabled=value;}};
 const $=id=>{if(!nodes.has(id))nodes.set(id,{disabled:false,querySelectorAll:()=>[]});return nodes.get(id);};
 const context=vm.createContext({$,document:{querySelector:()=>null},selected:()=>null,canTranscribe:()=>false,
  error:()=>{},data:{sessions:[],preferences:{}},panelState:{ready:true},pending:false,shortcutFields:[],appPicker:picker});
 vm.runInContext(source.slice(source.indexOf('const locked='),source.indexOf('function drawCalendar')),context);
 return {context,$,picker,run:code=>vm.runInContext(code,context)};
}
test('refresh action unlocks application mode and picker on success and error',async()=>{for(const fail of [false,true]){const f=fixture();f.context.operation=async()=>{assert.equal(f.$('system-audio-mode').disabled,true);assert.equal(f.picker.disabled,true);if(fail)throw Error('source unavailable');};await f.run('action(operation)');assert.equal(f.$('system-audio-mode').disabled,false);assert.equal(f.picker.disabled,false);}});
test('live busy/recording/analysis state locks app controls and unlocks after settling',()=>{const f=fixture();for(const set of ['panelState.busy=true','panelState.recording=true','data.processing={id:"test"}','data.active={id:"test"}','panelState.ready=false']){f.run(set+';controls()');assert.equal(f.$('system-audio-mode').disabled,true);assert.equal(f.picker.disabled,true);f.run('panelState={ready:true};data={sessions:[],preferences:{}};controls()');assert.equal(f.$('system-audio-mode').disabled,false);assert.equal(f.picker.disabled,false);}});
test('repeated action while pending cannot save another selection',async()=>{const f=fixture();let finish,calls=0;f.context.operation=()=>{calls++;return new Promise(r=>finish=r);};const first=f.run('action(operation)');await f.run('action(operation)');assert.equal(calls,1);finish();await first;assert.equal(f.$('system-audio-mode').disabled,false);});
