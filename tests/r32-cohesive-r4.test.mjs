import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sourceFingerprint } from '../build-fingerprint.mjs';
const read=(name)=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('cohesive theme is imported after legacy CSS and tracked by build revision',()=>{
 const main=read('src/main.ts');
 assert.ok(main.indexOf('"./cohesive-theme.css"')>main.indexOf('"./design-system.css"'));
 const style=read('src/cohesive-theme.css');
 assert.match(style,/--co-panel:/);
 assert.match(style,/:root\[data-theme="dark"\]/);
 assert.match(style,/prefers-color-scheme:dark/);
 assert.match(style,/\.dashboard-status-overview/);
 assert.match(style,/\.dashboard-pulse/);
 assert.match(style,/\.portrait-kpi-disclosure/);
 assert.match(style,/\.settings-card/);
 assert.match(sourceFingerprint(new URL('..',import.meta.url).pathname).buildRevision,/^r41132-[0-9a-f]{12}$/);
});
test('semantic profile is above optional raw DNS composition',()=>{
 const behavior=read('src/components/BehaviorVisual.svelte');
 assert.ok(behavior.indexOf('class="profile-zones"') < behavior.indexOf('class="portrait-kpi-disclosure"'));
 assert.match(behavior,/<details class="portrait-kpi-disclosure">/);
 assert.match(behavior,/<div class="portrait-kpis visual-kpis"/);
 assert.match(behavior,/serviceName\(s\)/);
 assert.match(behavior,/filter\(\(s:any\)=>s.actual>0\)/);
 assert.match(behavior,/c\.actual/);
 assert.match(behavior,/c\.blocked/);
 assert.match(behavior,/class:chosen=\{selected===section.id\}/);
});
test('candidate remains display-only and DuckDB Fix1 guard remains',()=>{
 const docker=read('Dockerfile');
 assert.match(docker,/DuckDB native binding ready/);
 assert.match(docker,/node-bindings-linux-x64-musl@1\.5\.5-r\.1/);
 const behavior=read('src/components/BehaviorVisual.svelte');
 assert.match(behavior,/仅基于原守护规则/);
 assert.match(behavior,/candidateOnly|DQI 候选归属/);
});
test('theme-color updates participating Android browser chrome without forcing user theme',()=>{
 const app=read('src/App.svelte');
 assert.match(app,/dns-query-theme/);
 assert.match(app,/meta\[name="theme-color"\]/);
 assert.match(app,/value === "system" && prefersDark/);
});
test('unified theme reduces chart void space only on mobile and retains real-series behavior',()=>{
 const css=read('src/cohesive-theme.css');
 assert.match(css,/\.dashboard-page \.chart-panel\{--trend-height:168px\}/);
 const dashboard=read('src/components/Dashboard.svelte');
 assert.match(dashboard,/data\.series\.some/);
 assert.match(dashboard,/visibleSeriesTotal\(item\)/);
});
