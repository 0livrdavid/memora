import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const source=fs.readFileSync(new URL('../native/StatusItem.swift',import.meta.url),'utf8');
test('native status self-test exits before desktop initialization and exposes no capture or network APIs',()=>{
 assert.ok(source.indexOf('CommandLine.arguments.contains("--self-test")')<source.indexOf('let application=NSApplication.shared'));
 assert.match(source,/guiInitialized.*false/);assert.match(source,/NSStatusBar\.system\.statusItem/);assert.match(source,/item\?\.button/);
 for(const forbidden of ['NSWindow(','.view =','CGWindow','CGEvent','URLSession','SCStream','ScreenCaptureKit','Process()'])assert.ok(!source.includes(forbidden),forbidden);
 assert.ok(!source.includes('Timer('));assert.match(source,/sessionId.*state\.sessionId/);assert.match(source,/electronAnchor/);
});
test('EOF teardown removes status item and terminates; assets are argv-only; compact opens the panel',()=>{
 assert.match(source,/while let line = readLine\(\)/);assert.match(source,/DispatchQueue\.main\.async \{ self\?\.shutdown\(\) \}/);
 assert.match(source,/removeStatusItem/);assert.match(source,/NSApp\.terminate/);assert.match(source,/firstIndex\(of:"--assets"\)/);assert.ok(!source.includes('value["assetsPath"]'));
 assert.match(source,/state\.compact \|\| narrow/);assert.match(source,/button\.action=#selector\(open\(_:\)\)/);assert.doesNotMatch(source,/item\.menu=/);assert.match(source,/isTemplate=true/);assert.match(source,/setAccessibilityLabel/);
});
test('compiled Swift pure tests: sample timing, permissions, stale-session and coordinates; no GUI', {skip:process.platform!=='darwin'},()=>{
 const binary=fileURLToPath(new URL('../.local/memora-status',import.meta.url));assert.ok(fs.existsSync(binary),'Run node scripts/build-status.mjs first; tests never launch normal mode.');
 const result=spawnSync(binary,['--self-test'],{encoding:'utf8',timeout:5000});assert.equal(result.status,0,result.stderr);const report=JSON.parse(result.stdout);assert.equal(report.guiInitialized,false);assert.equal(report.passed,true);for(const [name,value] of Object.entries(report.checks))assert.equal(value,true,name);assert.ok(Object.keys(report.checks).length>=12);assert.ok(report.geometryChecks.length>=5);assert.ok(report.geometryChecks.every(Boolean));assert.equal(report.persistentRegistration,true);assert.deepEqual(report.visibilityEvents,["visibility","visibility","ready","visibility","visibility","anchor"]);
});
test('fatal indication stays within one native item and updates anchor after layout',()=>{assert.match(source,/button\.title="!"/);assert.match(source,/b.alert=action == "open" && !state.fatalMessage.isEmpty/);assert.match(source,/button\.toolTip="Memora · "\+state.fatalMessage/);assert.match(source,/defer \{ DispatchQueue\.main\.async/);assert.match(source,/self\?\.publishLayout\(\)/);assert.match(source,/announcedReady \? "anchor" : "ready"/)});

test('readiness never accepts no-window zero anchor and publishes health after layout',()=>{assert.match(source,/item.isVisible/);assert.match(source,/window.isVisible/);assert.match(source,/validStatusRect\(rect,screens:/);assert.match(source,/visibilityMonitor/);assert.ok(!source.includes("readinessAttempts"));assert.match(source,/"visible":false/);assert.match(source,/"visible":true/);assert.match(source,/event\["screen"\]/);assert.ok(!source.includes('render(); emit(["type":"ready"'));assert.match(source,/let bounds=anchor\(\)/);assert.match(source,/auxiliaryTopRightArea, right.width<260/)});

test('health diagnostics expose only public geometry needed to distinguish host offset from layout',()=>{for(const field of ['windowFrame','buttonFrame','buttonBounds','buttonBoundsInWindow','convertedScreenRect','windowScreenFrame','windowBaseOriginInScreen','contentFrame','contentBounds','screens'])assert.ok(source.includes('"'+field+'"'),field);assert.match(source,/"geometry":geometryDiagnostics\(\)/);assert.ok(!source.includes('CGWindowListCopyWindowInfo'));});

test('registered item survives hidden visible hidden without registration loops',()=>{assert.equal((source.match(/NSStatusBar\.system\.statusItem\(/g)||[]).length,1);assert.equal((source.match(/"type":"registered"/g)||[]).length,1);assert.match(source,/"type":"visibility","visible":false/);assert.match(source,/monitor.schedule\(deadline:.now\(\)\+1,repeating:1\)/);assert.match(source,/visibilityMonitor\?\.cancel\(\)/);const hidden=source.slice(source.indexOf('// Hidden Bar / menu overflow'),source.indexOf('func dispatch('));assert.ok(!hidden.includes('shutdown()'));assert.ok(!hidden.includes('removeStatusItem'));assert.match(source,/presentation.eventType\(visible:true\)/)});
