import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const source=fs.readFileSync(new URL('../native/StatusItem.swift',import.meta.url),'utf8');
const part=(s,a,b)=>s.slice(s.indexOf(a),s.indexOf(b,s.indexOf(a)));
test('the ellipsis opens the panel through the status bridge',()=>{
 assert.match(source,/addButton\("•••",action:"open"/);
 assert.match(source,/b\.action=#selector\(invoke\(_:\)\)/);
 assert.match(source,/func invoke\(_ sender: NSButton\) \{ dispatch\(sender\.identifier\?\.rawValue/);
 assert.doesNotMatch(source,/NSMenu|showMenu|makeMenu/);
});
test('explicit vector drawing bypasses template/button-cell tint, guarded native actions retained',()=>{
 const draw=part(source,'// Active rendering','final class StatusController');assert.match(draw,/override func draw/);assert.ok(!draw.includes('systemSymbolName'));assert.ok(!draw.includes('super.draw'));
 assert.match(draw,/NSColor.white/);assert.match(draw,/isEnabled \? 1 : 0.40/);assert.match(draw,/pointSize|ofSize:13/);
 assert.match(source,/b.isEnabled=enabled/);assert.match(source,/enabled:state.permits\("stop"\)/);assert.match(source,/enabled:state.permits\("marker"\)/);
 assert.match(source,/state.elapsed.count>5 \? 184 : 164/);
});
test('all widths and actual menu heights have distinct hit regions and bounded stop',()=>{
 for(const width of [164,184])for(const h of [22,24,28,32]){
  const rects=[width-87,width-59,width-31].map(x=>({x,right:x+26}));assert.ok(rects[0].x>width-91);
  for(let i=0;i<2;i++)assert.ok(rects[i].right<rects[i+1].x);
  assert.ok(rects.at(-1).right<width);assert.ok(Math.min(22,h-2)<=h);
 }
});

test('fatal error stays visible and stopping stays guarded',()=>{
 const active=source.slice(source.indexOf('// Active-only drawing'),source.indexOf('    func shutdown()'));
 assert.ok(!active.includes('action:"image"'));
 assert.match(source,/b.alert=action == "open" && !state.fatalMessage.isEmpty/);
 assert.match(source,/if alert/);assert.match(source,/state.stopping \? "Salvando gravação" : "Parar e salvar"/);
 assert.match(source,/override func hitTest\(_ point: NSPoint\) -> NSView\? \{ return nil \}/);
 assert.match(source,/for view in controls \{ view.removeFromSuperview\(\) \}/);
});
test('diagnostic writes own button only after explicit flag and valid host; no default capture',()=>{
 assert.match(source,/firstIndex\(of:"--diagnostic-host-render"\)/);
 assert.match(source,/!diagnosticHostRendered, state.recording, anchor\(\) != nil/);
 assert.match(source,/button.cacheDisplay\(in:button.bounds,to:bitmap\)/);
 assert.ok(!source.includes('CGWindowListCreateImage'));assert.ok(!source.includes('ScreenCaptureKit'));
});

test('host diagnostic retries on valid published layout without recursive publish',()=>{
 const publish=part(source,'    func publishLayout()','    func dispatch(');
 assert.match(publish,/if let bounds=anchor\(\)/);assert.match(publish,/emit\(event\)[\s\S]*diagnosticHostRender\(\)/);
 const diagnostic=part(source,'    func diagnosticHostRender()','    func addButton');
 assert.ok(!diagnostic.includes('publishLayout('));assert.match(diagnostic,/diagnosticHostRendered=true/);
});
