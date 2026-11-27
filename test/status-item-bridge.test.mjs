import {test} from 'node:test';import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';import {PassThrough,Writable} from 'node:stream';import {createRequire} from 'node:module';import fs from 'node:fs';import vm from 'node:vm';
const {StatusItemBridge,statusSnapshot,validAnchor}=createRequire(import.meta.url)('../src/status-item.cjs');
function fake(){const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.writes=[];child.killed=false;child.signals=[];child.stdin=new Writable({write(b,e,done){child.writes.push(b.toString());done()}});child.kill=signal=>{child.signals.push(signal);child.killed=true;return true};return child}
function setup(t){const child=fake(),events=[],options=[];const bridge=new StatusItemBridge({binary:'/isolated/status',assets:'/isolated/assets',spawnImpl:(...args)=>{options.push(args);return child},onReady:()=>events.push('ready'),onExit:()=>events.push('fallback'),onAction:e=>events.push(e)});t.after(()=>bridge.close());bridge.start();return {bridge,child,events,options}}
const line=(child,data)=>child.stdout.write(JSON.stringify(data===null?null:{...(['ready','action','anchor'].includes(data.type)?{visible:true,anchor:{x:100,y:0,width:24,height:24}}:{}),...data})+'\n');
test('private stdio launch, partial lines, ready once, bounded update and signed secondary-screen anchor',t=>{const {bridge,child,events,options}=setup(t);assert.deepEqual(options[0].slice(0,2),['/isolated/status',['--assets','/isolated/assets']]);assert.deepEqual(options[0][2].stdio,['pipe','pipe','pipe']);bridge.update({samples:10});assert.equal(child.writes.length,0);child.stdout.write('{"type":"rea');child.stdout.write('dy"}\n');line(child,{type:'ready'});assert.deepEqual(events,['ready']);bridge.update({sessionId:'s',recording:true,samples:16000});assert.equal(JSON.parse(child.writes[0]).type,'update');const anchor={x:-1400,y:-24,width:219,height:24};line(child,{type:'action',action:'marker',sessionId:'s',anchor});assert.deepEqual(events[1],{action:'marker',sessionId:'s',anchor});bridge.update({oversized:'x'.repeat(17000)});assert.equal(child.writes.length,1)});
test('unknown and pre-ready actions ignored; oversized session IDs never passed as trusted',t=>{const {child,events}=setup(t);line(child,{type:'action',action:'stop',sessionId:'s'});line(child,{type:'ready'});line(child,{type:'action',action:'pause',sessionId:'s'});line(child,{type:'action',action:'stop',sessionId:'s'.repeat(101)});assert.equal(events.length,2);assert.equal(events[1].sessionId,null)});
test('crash triggers fallback once, closes transport and never mutates recording store',t=>{const {bridge,child,events}=setup(t);const active={id:'meeting',samples:16000};line(child,{type:'ready'});child.emit('exit',1);child.emit('error',Error('late'));child.stdin.emit('error',Error('late'));bridge.update({recording:true});assert.deepEqual(events,['ready','fallback']);assert.equal(bridge.ready,false);assert.equal(bridge.closed,true);assert.deepEqual(active,{id:'meeting',samples:16000});assert.equal(child.writes.length,0)});
test('intentional close sends quit/EOF without fallback and discards late helper output',t=>{const {bridge,child,events}=setup(t);line(child,{type:'ready'});bridge.close();assert.equal(child.stdin.writableEnded,true);assert.equal(child.writes.at(-1),'{"type":"quit"}\n');line(child,{type:'action',action:'stop',sessionId:'s'});child.emit('exit',0);assert.deepEqual(events,['ready'])});
test('invalid JSON and oversized partial messages fail closed exactly once',t=>{for(const payload of ['{oops}\n','x'.repeat(65537)]){const {bridge,child,events}=setup(t);assert.doesNotThrow(()=>child.stdout.write(payload));assert.equal(bridge.closed,true);assert.deepEqual(events,['fallback'])}});
test('JSON null cannot crash parent and fails closed',t=>{const {bridge,child,events}=setup(t);assert.doesNotThrow(()=>line(child,null));assert.equal(bridge.closed,true);assert.deepEqual(events,['fallback'])});
test('helper stdout EOF triggers fallback even before process exit',t=>{const {bridge,child,events}=setup(t);line(child,{type:'ready'});child.stdout.emit('end');assert.equal(bridge.closed,true);assert.deepEqual(events,['ready','fallback'])});
test('synchronous spawn failure restores fallback rather than throwing',()=>{let exits=0;const bridge=new StatusItemBridge({binary:'missing',assets:'x',spawnImpl:()=>{throw Error('spawn failure')},onExit:()=>exits++});assert.doesNotThrow(()=>bridge.start());assert.equal(exits,1);assert.equal(bridge.closed,true)});
test('snapshot uses stored samples, guards pending/finalizing and live session, no wall-clock progress',()=>{const store={active:{metadata:{id:'s',samples:32000,localOnly:true}}};let s=statusSnapshot({store,images:{pending:true}});assert.equal(s.samples,32000);assert.equal(s.markerEnabled,true);assert.equal(s.imageEnabled,false);assert.equal(s.localOnly,true);assert.equal(s.liveEnabled,false);store.active.finalizing=true;s=statusSnapshot({store});assert.equal(s.stopping,true);assert.equal(s.markerEnabled,false);assert.equal(validAnchor({x:-1400,y:-24,width:219,height:24}),true);assert.equal(validAnchor({x:0,y:NaN,width:219,height:24}),false)});
test('main validates stale/missing session and finalizing before mutating actions; current stop uses existing renderer',async()=>{const source=fs.readFileSync(new URL('../src/main.cjs',import.meta.url),'utf8'),code=source.slice(source.indexOf('async function nativeStatusAction('),source.indexOf('\nfunction startNativeStatus('));const calls=[],scope={app:{isQuitting:false},store:{active:{metadata:{id:'current',localOnly:false}},persist:()=>calls.push('persist')},showPanel:m=>calls.push(['panel',m]),openWorkspace:async m=>calls.push(['workspace',m]),markMoment:()=>calls.push('mark'),requestWindowImage:async()=>calls.push('image'),windowImages:{choose:async()=>calls.push('choose')},windowAlive:()=>true,panel:{webContents:{send:(...a)=>calls.push(a)}},optionalOpenAI:{localOnly:()=>calls.push('local')},refreshNativeStatus:()=>{}};vm.createContext(scope);vm.runInContext(code,scope);for(const action of ['marker','image','stop','live','local-only']){await scope.nativeStatusAction({action,sessionId:'stale'});await scope.nativeStatusAction({action,sessionId:null})}assert.deepEqual(calls,[]);await scope.nativeStatusAction({action:'stop',sessionId:'current'});assert.deepEqual(calls,[['record:stop-request','current']]);scope.store.active.finalizing=true;await scope.nativeStatusAction({action:'image',sessionId:'current'});assert.equal(calls.length,1)});

test('native and fallback tray share the recording panel and open navigation on the action display',async()=>{
 const source=fs.readFileSync(new URL('../src/main.cjs',import.meta.url),'utf8');
 const code=source.slice(source.indexOf('function toggleStatusPanel('),source.indexOf('\nfunction startNativeStatus('));
 const menu=[],handlers={},opened=[];
 const anchor={x:-1850,y:-100,width:24,height:24};
 const secondary={workArea:{x:-1920,y:-76,width:1920,height:1056}};
 const primary={workArea:{x:0,y:24,width:1440,height:876}};
 let visible=false;
 const scope=vm.createContext({
  app:{isQuitting:false},tray:null,nativeStatusUnavailable:true,
  store:{active:{metadata:{id:'current',samples:16000}}},
  panel:{isVisible:()=>visible,hide:()=>{visible=false;}},
  showPanel:()=>{visible=true;},windowAlive:()=>true,icon:()=>null,updateTray:()=>{},refreshNativeStatus:()=>{},
  openWorkspace:async(view,bounds)=>opened.push([view,bounds]),
  anchorDisplay:bounds=>bounds===anchor?secondary:null,
  screen:{getAllDisplays:()=>[secondary,primary],getDisplayNearestPoint:()=>primary,getCursorScreenPoint:()=>({x:25,y:25})},
  Tray:class{on(action,handler){handlers[action]=handler;}isDestroyed(){return false;}setToolTip(){}getBounds(){return anchor;}popUpContextMenu(items){menu.push(items);}},
  Menu:{buildFromTemplate:items=>items}
 });
 vm.runInContext(code,scope);
 await scope.nativeStatusAction({action:'open',sessionId:'current'});
 assert.equal(visible,true);
 scope.createFallbackTray();
 handlers.click();
 assert.equal(visible,false);
 handlers['right-click']();
 assert.equal(visible,true);
 assert.equal(menu.length,0);
 scope.store.active=null;
 handlers['right-click']();
 assert.equal(menu.length,1);
 menu[0].find(item=>item.label==='Histórico').click();
 menu[0].find(item=>item.label==='Configurações').click();
 await scope.nativeStatusAction({action:'settings',anchor});
 await scope.nativeStatusAction({action:'history',anchor:null});
 assert.deepEqual(opened,[['history',secondary.workArea],['settings',secondary.workArea],['settings',secondary.workArea],['history',primary.workArea]]);
});
test('anchor validation accepts secondary monitors but rejects absurd coordinates and dimensions',()=>{for(const anchor of [{x:100001,y:0,width:24,height:24},{x:0,y:-100001,width:24,height:24},{x:0,y:0,width:1001,height:24},{x:0,y:0,width:24,height:201},{x:Infinity,y:0,width:24,height:24}])assert.equal(validAnchor(anchor),false);assert.equal(validAnchor({x:-1600,y:-1200,width:219,height:24}),true)});
test('main helper-exit fallback is independent of store/capture, and does not recreate tray while quitting',()=>{const source=fs.readFileSync(new URL('../src/main.cjs',import.meta.url),'utf8'),code=source.slice(source.indexOf('function startNativeStatus('),source.indexOf('\nfunction feedback(',source.indexOf('function startNativeStatus(')));let callbacks,fallbacks=0;const forbidden=new Proxy({},{get(){throw Error('Recording subsystem touched')}}),scope={nativeStatus:null,nativeStatusTimer:null,nativeStatusUnavailable:false,StatusItemBridge:class{constructor(options){callbacks=options}start(){}},path:{join:(...a)=>a.join('/')},__dirname:'/isolated',app:{isQuitting:false},createFallbackTray:()=>fallbacks++,setInterval:()=>123,refreshNativeStatus:()=>{},store:forbidden,capture:forbidden};vm.createContext(scope);vm.runInContext(code,scope);scope.startNativeStatus();callbacks.onExit();assert.equal(fallbacks,1);assert.equal(scope.nativeStatusUnavailable,true);scope.app.isQuitting=true;callbacks.onExit();assert.equal(fallbacks,1)});
test('separate anchor updates replace stale idle bounds without dispatching actions',t=>{const {bridge,child,events}=setup(t);line(child,{type:'ready'});line(child,{type:'anchor',anchor:{x:100,y:0,width:24,height:24}});line(child,{type:'anchor',anchor:{x:100,y:0,width:219,height:24}});assert.equal(bridge.anchor.width,219);assert.deepEqual(events,['ready']);line(child,{type:'anchor',anchor:{x:Infinity,y:0,width:219,height:24}});assert.equal(bridge.anchor,null)});
test('active recording controls remain ready while another transcription job exists',()=>{const state=statusSnapshot({store:{active:{metadata:{id:'s',samples:16000}},job:{id:'other'},recordingReservation:{token:'pending'}},ready:false});assert.equal(state.ready,true);assert.equal(state.markerEnabled,true);assert.equal(state.samples,16000);});
test('unlaid-out native readiness never removes fallback',t=>{const {bridge,child,events}=setup(t);child.stdout.write(JSON.stringify({type:'ready',visible:true,anchor:{x:0,y:0,width:0,height:0}})+'\n');assert.equal(bridge.ready,false);assert.deepEqual(events,[]);line(child,{type:'ready',visible:false});assert.equal(bridge.ready,false);line(child,{type:'ready'});assert.equal(bridge.ready,true);line(child,{type:'unavailable',reason:'not-visible'});assert.equal(bridge.ready,false);assert.deepEqual(events,['ready','fallback']);});
test('main display validator rejects a geometrically bogus native ready',t=>{const {bridge,child,events}=setup(t);bridge.validateAnchor=a=>a.x>=0&&a.y===0;line(child,{type:'ready',anchor:{x:-99999,y:-9000,width:24,height:24}});assert.equal(bridge.ready,false);assert.deepEqual(events,[]);});
test('Hidden Bar concealment is not a crash and never recreates item or fallback',t=>{const {bridge,child,events}=setup(t);line(child,{type:'registered',visible:false});assert.equal(bridge.ready,true);assert.equal(bridge.presented,false);assert.deepEqual(events,['ready']);bridge.update({samples:16000});assert.equal(child.writes.length,1);line(child,{type:'visibility',visible:false,reason:'invalid-geometry',anchor:{x:-4230,y:0,width:24,height:24}});assert.equal(bridge.anchor,null);assert.equal(bridge.closed,false);line(child,{type:'ready',visible:true,anchor:{x:1400,y:0,width:24,height:24}});assert.equal(bridge.presented,true);assert.equal(bridge.anchor.x,1400);line(child,{type:'visibility',visible:false,reason:'hidden'});assert.equal(bridge.presented,false);assert.equal(bridge.anchor,null);assert.deepEqual(events,['ready']);assert.equal(child.killed,false);});

test('registration alone cannot retire the app-owned Tray; presentation handoff fires once',t=>{
 const child=fake();let registered=0,presented=0;
 const bridge=new StatusItemBridge({binary:'/isolated/status',assets:'/isolated/assets',spawnImpl:()=>child,onReady:()=>registered++,onPresented:()=>presented++});t.after(()=>bridge.close());bridge.start();
 line(child,{type:'registered',visible:false});assert.equal(registered,1);assert.equal(presented,0);
 line(child,{type:'visibility',visible:false,reason:'invalid-geometry'});assert.equal(presented,0);
 line(child,{type:'ready',visible:true,anchor:{x:1400,y:0,width:24,height:24}});assert.equal(presented,1);
 line(child,{type:'visibility',visible:false});line(child,{type:'anchor',visible:true,anchor:{x:1400,y:0,width:24,height:24}});assert.equal(presented,1);
});
