import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=(p)=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const dashboard=source('src/components/Dashboard.svelte');
const pulse=source('src/components/DashboardPulse.svelte');
const behavior=source('src/components/Behavior.svelte');
const portrait=source('src/components/BehaviorVisual.svelte');
const maintenance=source('src/components/Maintenance.svelte');
const css=source('src/unified-r8.css');
test('R8 only adds page-scoped presentation CSS after the R7 stylesheet',()=>{
 assert.match(source('src/main.ts'),/import "\.\/dashboard-consolidated\.css";\nimport "\.\/unified-r8\.css";/);
 for(const selector of ['.dashboard-page','.behavior-page','.maintenance-page','.behavior-detail-inspector'])assert.ok(css.includes(selector));
 assert.match(css,/\[data-theme="dark"\]/);
 assert.match(css,/prefers-color-scheme:dark/);
 assert.match(css,/@media\(max-width:520px\)/);
 assert.match(css,/@media\(prefers-reduced-motion:reduce\)/);
});
test('R8 dashboard retains live source metrics and log drilldowns',()=>{
 assert.equal((dashboard.match(/<DashboardPulse/g)||[]).length,1);
 assert.match(dashboard,/data\.summary\.actualQueries/);
 assert.match(dashboard,/data\.summary\.blocked/);
 assert.match(dashboard,/responseType:'NotBlocked'/);
 assert.match(dashboard,/responseType:'Blocked'/);
 assert.match(pulse,/safeActual\/safeTotal/);
 assert.match(pulse,/safeBlocked\/safeTotal/);
 assert.match(pulse,/aria-label=\{`实际解析/);
});
test('Behavior summary tiles retain six live interactive filters',()=>{
 assert.match(behavior,/\["stable", "observe", "anomalous", "high", "learning"\]/);
 assert.match(behavior,/summaryGlyphs\[key\]/);
 assert.match(behavior,/onclick=\{\(\) => toggleSummaryFilter\(key\)\}/);
 assert.match(behavior,/onclick=\{\(\) => toggleSummaryFilter\("guardian"\)\}/);
 assert.match(behavior,/data\.coverage\.actualCoverage/);
});
test('Device detail preserves website attribution, new domain and full guardian evidence',()=>{
 for(const k of ['overview','services','domains','anomalies','guardian','dns'])assert.ok(behavior.includes(`"${k}"`));
 assert.match(behavior,/detailTab === "guardian"/);
 assert.match(behavior,/detailTab === "anomalies"/);
 assert.match(behavior,/儿童守护证据/);
 assert.match(behavior,/RecognitionBasis/);
 assert.match(portrait,/serviceGroups\?\.online/);
 assert.match(portrait,/serviceGroups\?\.infrastructure/);
 assert.match(portrait,/client\.guardianEnabled/);
});
test('Maintenance uses original diagnostics, history and incident actions',()=>{
 for(const expr of ['data.health','data.current.current15','data.health.p95Delta','activeIncidents','openIncident(incident)','loadHistory','openCurrentDiagnostic'])assert.ok(maintenance.includes(expr),expr);
 assert.doesNotMatch(css,/\.maintenance-page[^\{]*\{[^}]*display:\s*none/);
});
