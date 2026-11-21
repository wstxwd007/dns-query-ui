import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const root=new URL('../',import.meta.url);
const read=(name)=>readFileSync(new URL(name,root),'utf8');

test('adaptive portrait sizing depends on inner panel container, not just viewport',()=>{
 const css=read('src/design-system.css');
 assert.match(css,/container-name:portraitMain/);
 assert.match(css,/@container portraitMain \(min-width:680px\)/);
 assert.match(css,/grid-template-columns:repeat\(12,minmax\(0,1fr\)\)/);
 assert.match(css,/@container behaviorVisual \(min-width:1220px\)/);
 assert.match(css,/\.portrait-context \{ display:none; \}/);
});
test('portrait exposes selections while explanatory material is collapsed',()=>{
 const component=read('src/components/BehaviorVisual.svelte');
 assert.match(component,/class="portrait-hint"/);
 assert.match(component,/<details class="portrait-scope">/);
 assert.match(component,/aria-pressed=\{selected===section.id\}/);
 assert.match(component,/data-active-section=\{selected\}/);
 assert.match(component,/label="识别依据 \/ DQI 候选归属"/);
 assert.doesNotMatch(component,/<details class="portrait-attribution">/);
 assert.doesNotMatch(component,/<p class="portrait-scope">/);
});
test('visual bars use the max item in their section but retain actual-resolution denominator labels',()=>{
 const component=read('src/components/BehaviorVisual.svelte');
 assert.match(component,/const rankMax=\$derived/);
 assert.match(component,/Number\(service.actual\)\/rankMax/);
 assert.match(component,/占设备实际解析/);
});
test('QNAP build source fingerprint is generated from actual source inside Node 24',()=>{
 const build=read('tools/qnap-dns-r32.sh');
 assert.match(build,/docker run --rm --network none/);
 assert.match(build,/sourceFingerprint\(process.cwd\(\)\)/);
 assert.match(build,/docker build --pull=false/);
 assert.doesNotMatch(build,/R32_REV=\$\(sed -n/);
});
