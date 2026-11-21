import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read = path => readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const dashboard=read('src/components/Dashboard.svelte');
const pulse=read('src/components/DashboardPulse.svelte');
const styles=read('src/dashboard-consolidated.css');
const main=read('src/main.ts');

test('one request overview merges status, four metrics and actual-vs-blocked chart',()=>{
 assert.equal((dashboard.match(/class="dashboard-unified-overview"/g)||[]).length,1);
 const start=dashboard.indexOf('class="dashboard-unified-overview"');
 const end=dashboard.indexOf('class="dashboard-support-metrics"', start);
 const scope=dashboard.slice(start,end);
 assert.match(scope,/class="dashboard-status-overview"/);
 assert.match(scope,/class="dashboard-core-metrics"/);
 assert.match(scope,/<DashboardPulse/);
 assert.equal((dashboard.match(/<DashboardPulse/g)||[]).length,1);
 assert.equal((dashboard.match(/class="dashboard-core-metrics"/g)||[]).length,1);
 assert.match(pulse,/实际解析 = 总查询 − 策略拦截/);
 assert.match(pulse,/safeActual\/safeTotal/);
 assert.match(pulse,/safeBlocked\/safeTotal/);
 assert.match(dashboard,/responseType:'NotBlocked'/);
 assert.match(dashboard,/responseType:'Blocked'/);
});
test('rankings have one API-backed area with Top 3, Top 10 and existing full-list drawer',()=>{
 assert.equal((dashboard.match(/dashboard-hotspots-panel/g)||[]).length,1);
 assert.equal((dashboard.match(/class="ranking-grid dashboard-hotspot-grid"/g)||[]).length,1);
 assert.match(dashboard,/\.slice\(0, expanded \? 10 : 3\)/);
 assert.match(dashboard,/openRanking\(block\.type, block\.title\)/);
 assert.match(dashboard,/toggleHotspotExpansion\(block\.type\)/);
 assert.match(dashboard,/block\.filters\.client \? \{ clientIp: item\.value \} : \{ domain: item\.value, \.\.\.block\.filters \}/);
 assert.match(dashboard,/data\.topDomains/);
 assert.match(dashboard,/data\.topBlocked/);
 assert.match(dashboard,/data\.topClients/);
 assert.doesNotMatch(pulse,/pulse-hotspot-rows|dashboard-pulse-hotspots/);
});
test('rankings label global share but chart bar is relative to category top',()=>{
 assert.match(dashboard,/rankingShare\(block\.type, Number\(item\.count\)\)\.toFixed\(1\)/);
 assert.match(dashboard,/Number\(item\.count\) \/ categoryMax \* 100/);
 assert.match(dashboard,/条形相对榜首/);
});
test('trend uses existing real buckets and retains diagnostic toggling and drilldown',()=>{
 assert.equal((dashboard.match(/dashboard-trend-glance/g)||[]).length,1);
 assert.match(dashboard,/当前窗口查询.*data\.summary\.total/);
 assert.match(dashboard,/其中策略拦截.*data\.summary\.blocked/);
 assert.match(dashboard,/图表最高柱.*peakTrendBucket/);
 assert.match(dashboard,/当前分桶速率.*currentBucketRate/);
 assert.match(dashboard,/data\.series as item, index/);
 assert.match(dashboard,/onclick=\{\(\) => selectBucket\(item\)\}/);
 assert.match(dashboard,/onclick=\{\(\) => toggleChartSegment\(segment\.key\)\}/);
});
test('themes and container-responsive columns are defined after shared design CSS',()=>{
 assert.match(main,/cohesive-theme\.css";\nimport "\.\/dashboard-consolidated\.css"/);
 assert.match(styles,/\.dashboard-unified-overview/);
 assert.match(styles,/\.dashboard-hotspot-grid/);
 assert.match(styles,/@container \(max-width:1100px\)/);
 assert.match(styles,/@container \(max-width:700px\)/);
 assert.match(styles,/@media\(prefers-reduced-motion:reduce\)/);
 assert.match(styles,/@media\(pointer:coarse\)/);
});
