import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const file=(p)=>readFileSync(new URL(`../${p}`,import.meta.url),'utf8');
const pulse=file('src/components/DashboardPulse.svelte');
const dashboard=file('src/components/Dashboard.svelte');
const behavior=file('src/components/Behavior.svelte');
const visual=file('src/components/BehaviorVisual.svelte');
const dqi=file('src/components/DqiSettings.svelte');
const styles=file('src/design-system.css');
test('Dashboard interactive visual uses original actual and blocked metrics and existing log filters',()=>{
  assert.match(dashboard,/total=\{data\.summary\.total\}/);
  assert.match(dashboard,/actual=\{data\.summary\.actualQueries\}/);
  assert.match(dashboard,/blocked=\{data\.summary\.blocked\}/);
  assert.match(dashboard,/dashboard-hotspots-panel/);
  assert.match(dashboard,/data\.topClients/);
  assert.match(dashboard,/data\.topDomains/);
  assert.doesNotMatch(pulse,/dashboard-pulse-hotspots/);
  assert.match(dashboard,/onActual=\{\(\) => logWindow\(\{ responseType: 'NotBlocked' \}\)\}/);
  assert.match(dashboard,/onBlocked=\{\(\) => logWindow\(\{ responseType: 'Blocked' \}\)\}/);
  assert.match(pulse,/actualShare=\$derived\(safeTotal>0\?/);
  assert.match(pulse,/blockedShare=\$derived\(safeTotal>0\?/);
  assert.match(pulse,/点击图形或图例查看日志/);
  assert.match(pulse,/<button onclick=\{onActual\}>/);
  assert.match(pulse,/<button onclick=\{onBlocked\}>/);
  assert.doesNotMatch(pulse,/app usage|bandwidth/i);
});
test('Behavior status visualization retains original category filters',()=>{
  assert.match(behavior,/onclick=\{\(\) => toggleSummaryFilter\(key\)\}/);
  assert.match(behavior,/onclick=\{\(\) => toggleSummaryFilter\("guardian"\)\}/);
  assert.match(behavior,/data\.clients\.length/);
  assert.match(behavior,/behavior-filter-meter/);
  assert.match(behavior,/behavior-result-count" role="status" aria-live="polite"/);
});
test('Guardian ratio denominator is enabled guardian count, not all devices',()=>{
  assert.match(behavior,/data\.summary\.guardianAttention\|\|0\)\/Math\.max\(1,Number\(data\.summary\.guardianDevices\)\)/);
});
test('Behavior detail preserves current selected zone and true new-domain fraction',()=>{
  assert.match(visual,/selected=id/);
  assert.match(visual,/data-active-section=\{selected\}/);
  assert.match(visual,/detailRegion\?\.scrollIntoView/);
  assert.match(visual,/behaviorActualNewDomainRate\?\?c\.actualNewDomainRate/);
  assert.match(visual,/仅使用 API 已提供的分子与分母/);
});
test('DQI unified status displays failure and provenance, without a second online data source',()=>{
  assert.match(dqi,/dqi-status-overview/);
  assert.match(dqi,/dqi-sync-warning/);
  assert.match(dqi,/<details class="dqi-timeline">/);
  assert.match(dqi,/<details class="dqi-policy-disclosure">/);
  assert.match(dqi,/查看版本与来源标识/);
  assert.match(dqi,/legacy\?\.github\?\.databaseLoaded/);
  assert.match(dqi,/发布者签名状态与分类审核分开验证；签名不代表分类准确或获得儿童守护授权/);
  assert.doesNotMatch(dqi,/\/api\/dqi\/sync/);
});
test('Responsive visuals expose keyboard focus and reduced-motion support',()=>{
  for(const token of ['.dashboard-pulse-flow>button:focus-visible','.behavior-readmore summary:focus-visible','.dqi-status-overview','.portrait-domain-meter']) assert.ok(styles.includes(token),token);
  assert.match(styles,/@container \(max-width:480px\)/);
  assert.match(styles,/@media\(prefers-reduced-motion:reduce\)/);
});
