import {test} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const s=fs.readFileSync(new URL('../native/StatusItem.swift',import.meta.url),'utf8');
test('star points upward and is symmetric in flipped and unflipped coordinates',()=>{
 assert.match(s,/isFlipped \? -1 : 1/);
 for(const flip of [false,true]) {const pts=Array.from({length:10},(_,i)=>{const a=Math.PI/2+i*Math.PI/5,r=i%2?3.2:7;return [Math.cos(a)*r,(flip?-1:1)*(Math.sin(a)*r-.65)];});assert.ok(Math.abs(pts[0][0])<1e-12);assert.equal(flip?Math.min(...pts.map(p=>p[1])):Math.max(...pts.map(p=>p[1])),pts[0][1]);for(let i=1;i<5;i++){assert.ok(Math.abs(pts[i][0]+pts[10-i][0])<1e-10);assert.ok(Math.abs(pts[i][1]-pts[10-i][1])<1e-10);}}
});
test('stop disk stays inside capsule stroke with at least 2pt and targets unchanged',()=>{
 assert.match(s,/min\(20,bounds.height-7\)/);for(const h of [22,24,28]){const d=Math.min(20,h-7);assert.ok((h-d)/2-1.125>=2); /* rounded stroke inner edge 1.125; visible 2pt from capsule path .75 */assert.ok((h-d)/2-.75>=2);}
 for(const x of [87,59,31])assert.ok(s.includes(`x:width-${x},width:26`));assert.ok(!s.includes('NSShadow'));
});
