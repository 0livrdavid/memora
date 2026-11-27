import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
const source=fs.readFileSync(new URL('../src/recording.js',import.meta.url),'utf8'),html=fs.readFileSync(new URL('../src/index.html',import.meta.url),'utf8');
test('HUD exposes the local-only action only for the current recording',()=>{assert.match(html,/id="status-local-only"[^>]*type="button"/);assert.match(source,/await window\.sonora\.localOnly\(id\);applyLocalOnly\(id\)/);assert.match(source,/recordBegin\(session.sources,token\)/);assert.match(source,/config\?\.diagnostic===true&&diagnosticLocalOnly===true/);assert.doesNotMatch(source,/preferences\(\{[^}]*liveEnabled:true/);});
test('active and persisted local-only restrictions remain; no invisible next-meeting draft',()=>{const c=vm.createContext({current:null,config:{sessions:[{id:'old',localOnly:true}]}});vm.runInContext(source.match(/^const currentLocalOnly=.*$/m)[0],c);assert.equal(vm.runInContext('currentLocalOnly()',c),false);c.current={id:'old'};assert.equal(vm.runInContext('currentLocalOnly()',c),true);c.current={id:'new'};assert.equal(vm.runInContext('currentLocalOnly()',c),false);c.current.localOnly=true;assert.equal(vm.runInContext('currentLocalOnly()',c),true);});
test('native local-only event stays scoped to current meeting and refreshes live affordances',()=>{assert.match(source,/if\(current\?\.id===id\)\{current.localOnly=true;renderLive\(\);renderStatusPopover\(\);\}/);assert.match(source,/active=same&&live.active&&!currentLocalOnly\(\)/);assert.match(source,/liveEnabled:Boolean\(same&&live.realtime.active&&live.settings\?\.textModel&&!currentLocalOnly\(\)\)/);});

test('current local-only action commits once and can retry a failed save',()=>{
 const main=fs.readFileSync(new URL('../src/main.cjs',import.meta.url),'utf8');
 const metadata={id:'active',samples:0,localOnly:false},active={metadata};
 const writes=[],blocked=[];
 let failWrite=true;
 const store={active,persist(session){
  if(failWrite)throw Error('Falha simulada na escrita.');
  writes.push(session.metadata.localOnly);
 }};
 const context=vm.createContext({store,workspaceChanged(){},optionalOpenAI:{localOnly(id){assert.equal(metadata.localOnly,true);blocked.push(id);}}});
 vm.runInContext(main.slice(main.indexOf('function makeMeetingLocal'),main.indexOf('async function nativeStatusAction')),context);
 assert.throws(()=>context.makeMeetingLocal('stale'),/indisponível/);
 assert.throws(()=>context.makeMeetingLocal('active'),/indisponível/);
 metadata.samples=16000;
 assert.throws(()=>context.makeMeetingLocal('active'),/escrita/);
 assert.equal(metadata.localOnly,false);
 assert.deepEqual(blocked,[]);
 failWrite=false;
 assert.equal(context.makeMeetingLocal('active'),true);
 assert.equal(context.makeMeetingLocal('active'),true);
 assert.deepEqual(writes,[true]);
 assert.deepEqual(blocked,['active']);
 active.finalizing=true;
 assert.throws(()=>context.makeMeetingLocal('active'),/indisponível/);
});
