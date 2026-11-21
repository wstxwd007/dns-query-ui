import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sourceFingerprint} from '../build-fingerprint.mjs';
const source=(p)=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const css=source('src/r8-preview-colors.css');

test('R8-R1 preview colors are the last CSS import and preserve user theme preference',()=>{
 const main=source('src/main.ts');
 assert.match(main,/import "\.\/unified-r8\.css";\nimport "\.\/r8-preview-colors\.css";/);
 assert.match(css,/:root\[data-theme="dark"\]/);
 assert.match(css,/:root:not\(\[data-theme="dark"\]\):not\(\[data-theme="light"\]\)/);
 assert.match(css,/@media\(max-width:520px\)/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});
test('all four dashboard metrics retain live click drilldown and gain distinct color/icon',()=>{
 const dash=source('src/components/Dashboard.svelte');
 const metric=source('src/components/ui/UiMetric.svelte');
 for(const icon of ['stack','resolver','shield','pulse']){
  assert.match(dash,new RegExp(`icon="${icon}"`));
  assert.match(metric,new RegExp(`icon === '${icon}'`));
 }
 for(const field of ['data.summary.total','data.summary.actualQueries','data.summary.blocked','data.summary.dnsHealthyRate']){
  assert.ok(dash.includes(field),field);
 }
 assert.match(metric,/onclick=\{onSelect\}/);
 assert.match(css,/nth-child\(3\)[\s\S]*?--r8c-metric-bg:var\(--r8c-purple\)/);
 assert.match(css,/nth-child\(4\)[\s\S]*?--r8c-metric-bg:var\(--r8c-green\)/);
});
test('behavior color remains semantic without altering filtering and guardian',()=>{
 const behavior=source('src/components/Behavior.svelte');
 for(const state of ['stable','observe','anomalous','high','learning','guardian']){
  assert.match(css,new RegExp(`button\\.${state}`));
 }
 assert.match(behavior,/toggleSummaryFilter\(key\)/);
 assert.match(behavior,/toggleSummaryFilter\("guardian"\)/);
 assert.match(behavior,/data\.summary\.guardianDevices/);
});
test('maintenance status colors preserve all original status levels and source diagnostics',()=>{
 const maintenance=source('src/components/Maintenance.svelte');
 for(const state of ['observe','warning','critical','incomplete']){
  assert.match(css,new RegExp(`health-overview\\.${state}`));
 }
 assert.match(maintenance,/data\.health\.status/);
 assert.match(maintenance,/openIncident\(incident\)/);
 assert.match(maintenance,/data\.current\.current15/);
 assert.match(source('Dockerfile'),/DuckDB native binding ready/);
});
test('R8-R1 source revision is derived from current source, not a hard-coded screenshot',()=>{
 const info=sourceFingerprint(new URL('..',import.meta.url).pathname);
 assert.match(info.buildRevision,/^r41128-[a-f0-9]{12}$/);
 assert.ok(!css.includes('2,700'));
 assert.ok(!css.includes('1,770'));
});
