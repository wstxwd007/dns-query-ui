import test from 'node:test';import assert from 'node:assert/strict';import {readFile,mkdtemp,rm} from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
import {createAppServer,statisticsExclusionFilter} from '../server.mjs';
import {behaviorAnalysis,normalizeBehaviorSettings} from '../behavior-analytics.mjs';
import {behaviorAnalysis as reference} from './fixtures/r32-behavior-reference.mjs';
import {setLearnedEntries} from '../domain-intelligence.mjs';
import {seedPerformanceFixture} from '../tools/dqi-r321-fixture.mjs';
import {canonicalBehaviorPayload} from './helpers/canonical-behavior.mjs';
test('frozen R3.2 business reference has the original supplied implementation SHA',async()=>{
 const metadata=JSON.parse(await readFile(new URL('./fixtures/r32-behavior-reference.json',import.meta.url)));const text=(await readFile(new URL('./fixtures/r32-behavior-reference.mjs',import.meta.url),'utf8')).split('\n').slice(1).join('\n').replace('"../../domain-intelligence.mjs"','"./domain-intelligence.mjs"');assert.equal(createHash('sha256').update(text).digest('hex'),metadata.original_sha256);
});
test('optimized Behavior SQL preserves every R3.2 field over hot/Parquet, all windows, exclusions and Guardian',async t=>{
 const root=await mkdtemp('/tmp/dqi-r321-behavior-contract-');const app=createAppServer({configPath:path.join(root,'settings.sqlite'),logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false});
 t.after(async()=>{setLearnedEntries([]);await app.closeStorage();await rm(root,{recursive:true,force:true});});await app.logs.ready;
 const fixture=await seedPerformanceFixture(app,{count:3000});assert.ok((await app.logs.get('SELECT count(*) n FROM all_logs WHERE archived')).n>0);
 const notes=[{clientIp:'192.0.2.1',guardianEnabled:true},{clientIp:'192.0.2.2',guardianEnabled:false}];let checked=0;
 for(const excluded of[false,true]){
  if(excluded)for(const[type,value]of[['domain','img.qpic.cn'],['raw_qname_exact','bad name'],['client','192.0.2.5'],['qtype','AAAA'],['diagnostic','blocked']])app.database.prepare('INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)').run(type,value,fixture.asOf);
  for(const learned of[false,true]){
   assert.equal(setLearnedEntries(learned?[{domain:'learned.example',serviceId:'youtube',confidence:'high'}]:[]),learned?1:0);
   for(const guardian of[false,true])for(const window of['6h','24h','3d','7d','']){
    const settings=normalizeBehaviorSettings({minimumQueries:10,guardian:{enabled:guardian,allowedStart:guardian?'22:00':'06:30',allowedEnd:guardian?'06:00':'22:00',minimumDomainQueries:3,customRules:{fraud:'*.risk.example',game:'quote\'domain.example;semi;colon.example;news.safe.example'}}});const input={logs:app.logs,settings,notes,window,now:new Date(fixture.asOf),exclusionFilter:statisticsExclusionFilter(app.database)};
    const old=await reference(input),current=await behaviorAnalysis(input);assert.deepEqual(current,old,JSON.stringify({excluded,learned,guardian,window}));for(const c of current.clients)assert.equal(c.current.actual,c.current.total-c.current.blocked);checked++;
   }
  }
 }
 assert.equal(checked,40);
});
test('parameter packing preserves legacy native text binding and exact/suffix boundaries for custom rules',async t=>{
 const root=await mkdtemp('/tmp/dqi-r321-rule-boundaries-');const app=createAppServer({configPath:':memory:',logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false});
 t.after(async()=>{setLearnedEntries([]);await app.closeStorage();await rm(root,{recursive:true,force:true});});await app.logs.ready;
 const now=new Date('2026-11-03T04:00:00.000Z'),names=['risk.example','child.risk.example','evilrisk.example','risk.example.evil.test','APP.EXAMPLE.ORG.','😀.example','odd\ud800.example','back\\slash.example','nu\u0000l.example'];
 await app.logs.ingest(names.map((qname,i)=>({eventHash:'r321-boundary-'+i,timestamp:new Date(+now-1000).toISOString(),clientIp:'192.0.2.21',protocol:'Udp',responseType:'Recursive',rcode:'NoError',responseRtt:20,qname,qtype:'A',qclass:'IN',answers:'',diagnosticClass:'normal',rawJson:'{}',createdAt:now.toISOString()})));
 const customRules={fraud:['risk.example','😀.example','odd\ud800.example','back\\slash.example','nu\u0000l.example','\' OR TRUE --.example']},settings=normalizeBehaviorSettings({minimumQueries:10,guardian:{customRules,minimumDomainQueries:1}});
 const input={logs:app.logs,settings,notes:[{clientIp:'192.0.2.21',guardianEnabled:true}],window:'24h',now};assert.deepEqual(await behaviorAnalysis(input),await reference(input));
 for(const custom of[{}, {fraud:'risk.example'},customRules]){const next={...input,settings:normalizeBehaviorSettings({minimumQueries:10,guardian:{customRules:custom,minimumDomainQueries:1}})};assert.deepEqual(await behaviorAnalysis(next),await reference(next),'changed JSON rules must rebind an existing plan');}
 for(const client of['192.0.2.21','192.0.2.99','192.0.2.21']){const next={...input,exclusionFilter:{where:'client_ip <> ?',params:[client],ruleCount:1}};assert.deepEqual(await behaviorAnalysis(next),await reference(next),'changed exclusion parameter must not reuse an old value');}
 const noRows={...input,now:new Date('2027-01-01T00:00:00Z')};assert.deepEqual(await behaviorAnalysis(noRows),await reference(noRows));
});
test('Behavior plan cache is bounded, rebinds parameters and invalidates on archive/retention/reset',async t=>{
 const root=await mkdtemp('/tmp/dqi-r321-plan-lifecycle-');const app=createAppServer({configPath:':memory:',logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false});
 t.after(async()=>{await app.closeStorage();await rm(root,{recursive:true,force:true});});await app.logs.ready;
 const select='SELECT ?::INTEGER AS value';assert.deepEqual(await app.logs.behaviorAll(select,[11]),[{value:11}]);assert.deepEqual(await app.logs.behaviorAll(select,[29]),[{value:29}]);
 // Startup maintenance may rebuild all_logs and correctly invalidate the first plan.
 await app.logs.behaviorAll(select,[31]);
 assert.ok((await app.logs.call('behaviorPlanStatus')).hits>=1);await assert.rejects(app.logs.behaviorAll(select,[]));assert.deepEqual(await app.logs.behaviorAll(select,[37]),[{value:37}]);
 await assert.rejects(app.logs.behaviorAll('CREATE TABLE r321_forbidden(n INTEGER)'),/SELECT only/);assert.equal((await app.logs.get("SELECT count(*) n FROM duckdb_tables() WHERE table_name='r321_forbidden'")).n,0);
 await assert.rejects(app.logs.queryTimed('ingest','SELECT 1'),/Only read/);await assert.rejects(app.logs.queryTimed('behaviorAll','SELECT 1',[],{start:'x',end:'y'}),/Dashboard/);
 for(let i=0;i<18;i++)await app.logs.behaviorAll('SELECT ?::INTEGER AS value /* shape '+i+' */',[i]);assert.equal((await app.logs.call('behaviorPlanStatus')).entries,12);
 const day='2026-11-01',entry=i=>({eventHash:'r321-lifecycle-'+i,timestamp:day+'T01:0'+i+':00.000Z',clientIp:'192.0.2.1',protocol:'Udp',responseType:'Recursive',rcode:'NoError',responseRtt:20,qname:'jd.com',qtype:'A',qclass:'IN',answers:'',diagnosticClass:'normal',rawJson:'{}',createdAt:'2026-11-03T04:00:00.000Z'}),count='SELECT count(*) n FROM all_logs';
 await app.logs.ingest([entry(1)]);assert.equal((await app.logs.behaviorAll(count))[0].n,1);await app.logs.call('archiveDay',day);const firstGeneration=(await app.logs.call('behaviorPlanStatus')).generation;assert.equal((await app.logs.behaviorAll(count))[0].n,1);
 await app.logs.ingest([entry(2)]);assert.equal((await app.logs.behaviorAll(count))[0].n,2,'prepared plans must see new hot rows');await app.logs.call('archiveDay',day);assert.ok((await app.logs.call('behaviorPlanStatus')).generation>firstGeneration);assert.equal((await app.logs.behaviorAll(count))[0].n,2,'rewritten Parquet is rebound without double count');
 await app.logs.deleteBefore(day+'T01:02:00.000Z');assert.equal((await app.logs.behaviorAll(count))[0].n,1,'partial Parquet retention invalidates old plan');
 await app.logs.clearAll();assert.equal((await app.logs.behaviorAll(count))[0].n,0,'reset cannot reuse old archive plan');
});
test('small-fixture clients with exactly equal R32 rank retain every field while unspecified tie order is normalized',async t=>{
 const root=await mkdtemp('/tmp/dqi-r321-equal-rank-');const app=createAppServer({configPath:':memory:',logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false});
 t.after(async()=>{await app.closeStorage();await rm(root,{recursive:true,force:true});});await app.logs.ready;const fixture=await seedPerformanceFixture(app,{count:1000});
 for(const[type,value]of[['domain','img.qpic.cn'],['raw_qname_exact','bad name'],['client','192.0.2.5'],['qtype','AAAA'],['diagnostic','blocked']])app.database.prepare('INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)').run(type,value,fixture.asOf);
 const input={logs:app.logs,settings:normalizeBehaviorSettings(),notes:[{clientIp:'192.0.2.1',guardianEnabled:true}],now:new Date(fixture.asOf),window:'6h',exclusionFilter:statisticsExclusionFilter(app.database)};
 for(let i=0;i<4;i++)assert.deepEqual(canonicalBehaviorPayload(await behaviorAnalysis(input)),canonicalBehaviorPayload(await reference(input)));
 const original=await reference(input),mutated=structuredClone(original);mutated.clients[0].current.actual++;assert.notDeepEqual(canonicalBehaviorPayload(mutated),canonicalBehaviorPayload(original),'normalization cannot conceal a changed count');
 const reordered=structuredClone(original);reordered.clients.reverse();assert.notDeepEqual(canonicalBehaviorPayload(reordered),canonicalBehaviorPayload(original),'non-tied ranking order must remain significant');
});
