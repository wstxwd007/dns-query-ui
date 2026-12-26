import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const get=(p)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('four compact navigational tiles remain faithful to same API data and expose full text to assistive technology',()=>{
 const behavior=get('src/components/BehaviorVisual.svelte');
 assert.match(behavior,/compactTitle:'历史'/);
 assert.match(behavior,/compactValue:number\(c\.actual\)/);
 assert.match(behavior,/aria-label=\{`\$\{section\.title\}/);
 assert.match(behavior,/compactValue:client\.guardianEnabled\?/);
 assert.match(behavior,/class:chosen=\{selected===section.id\}/);
});
test('mobile second row is four compact blocks in real container, smaller widths fall back gracefully',()=>{
 const css=get('src/cohesive-theme.css');
 assert.match(css,/@container portraitMain \(min-width:350px\) and \(max-width:679px\)/);
 assert.match(css,/\.profile-zone:nth-child\(n\+3\)\{grid-column:span 3/);
 assert.match(css,/@container portraitMain \(max-width:349px\)/);
 assert.match(css,/\.zone-value-compact/);
});
test('service display preserves traceability but no longer exposes duplicate DQI panels by default',()=>{
 const behavior=get('src/components/BehaviorVisual.svelte');
 assert.doesNotMatch(behavior,/import DqiAttribution/);
 assert.match(behavior,/RecognitionBasis samples=\{service.samples\|\|\[\]\}/);
 assert.match(behavior,/label="识别依据 \/ DQI 候选归属"/);
 assert.match(behavior,/portrait-technical-note/);
});
test('history comparison is derived from actual and existing expected baseline',()=>{
 const behavior=get('src/components/BehaviorVisual.svelte');
 assert.match(behavior,/Number\(c\.actual\|\|0\)-Number\(base\.expectedActualQueries\)/);
 assert.match(behavior,/baselineDelta!==null/);
 assert.match(behavior,/当前展示窗口汇总对比（不含分时趋势）/);
});
test('production DuckDB driver validation and existing API remain untouched',()=>{
 const docker=get('Dockerfile');
 assert.match(docker,/DuckDB native binding ready/);
 assert.match(docker,/node-bindings-linux-x64-musl@1\.5\.5-r\.1/);
 const source=get('src/components/BehaviorVisual.svelte');
 assert.match(source,/实际风险/);
 assert.match(source,/c\.actual/);
 assert.match(source,/c\.blocked/);
});
