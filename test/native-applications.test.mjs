import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

test('native bundle paths retain app roots and map nested Chrome helpers to owning app', {skip:process.platform!=='darwin',timeout:60000},()=>{
 const source=fs.readFileSync(new URL('../native/Capture.swift',import.meta.url),'utf8');
 const resolver=source.slice(source.indexOf('func appBundleURL('),source.indexOf('func audioProcesses('));
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),'memora-native-app-qa-'));
 try{
  const root=path.join(temp,'Google Chrome.app'),contents=path.join(root,'Contents');fs.mkdirSync(contents,{recursive:true});
  fs.writeFileSync(path.join(contents,'Info.plist'),'<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.google.Chrome</string><key>CFBundleName</key><string>Google Chrome</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>');
  const swift=path.join(temp,'paths.swift');
  fs.writeFileSync(swift,`import Foundation\n${resolver}\nlet root=CommandLine.arguments[1]\nlet executable=root+"/Contents/MacOS/Google Chrome"\nlet helper=root+"/Contents/Frameworks/Google Chrome Framework.framework/Versions/157/Helpers/Google Chrome Helper.app/Contents/MacOS/Google Chrome Helper"\nlet checks:[String:Bool]=[\n"appRoot":appBundleURL(root)?.path == root,\n"trailingSlash":appBundleURL(root+"/")?.path == root,\n"parentOfExecutable":appBundleURL(executable)?.path == root,\n"outerAppOwnsNestedHelper":appBundleURL(helper)?.path == root,\n"bundleIdentity":appBundleURL(helper).flatMap{Bundle(url:$0)?.bundleIdentifier} == "com.google.Chrome",\n"notLoosePrefix":appBundleURL("/Applications/Google Chrome.app.backup/Contents/MacOS/Chrome") == nil,\n"noApp":appBundleURL("/usr/bin/example") == nil,\n"spaceAndPercent":appBundleURL("/Applications/100% Browser.app/Contents/MacOS/Browser")?.path == "/Applications/100% Browser.app"\n]\nprint(String(data:try! JSONSerialization.data(withJSONObject:checks,options:.sortedKeys),encoding:.utf8)!)\n`);
  const run=spawnSync('xcrun',['swift',swift,root],{encoding:'utf8',timeout:55000});assert.equal(run.status,0,run.stderr||String(run.error));const checks=JSON.parse(run.stdout);assert.equal(Object.keys(checks).length,8);for(const [name,passed] of Object.entries(checks))assert.equal(passed,true,name);
 }finally{fs.rmSync(temp,{recursive:true,force:true});}
});
