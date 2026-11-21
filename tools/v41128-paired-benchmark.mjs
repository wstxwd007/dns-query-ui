// R3.2/R3.2 performance fix, paired in the SAME Worker/data/cutoff. Public synthetic only.
import {mkdtemp,rm,writeFile,readFile} from 'node:fs/promises';import path from 'node:path';import {createHash} from 'node:crypto';
import {canonicalBehaviorPayload} from '../tests/helpers/canonical-behavior.mjs';
import {createAppServer,statisticsExclusionFilter} from '../server.mjs';import {behaviorAnalysis,normalizeBehaviorSettings} from '../behavior-analytics.mjs';import {behaviorAnalysis as reference} from '../tests/fixtures/v41128-r4-behavior-reference.mjs';import {seedPerformanceFixture} from './dqi-r321-fixture.mjs';
const output=path.resolve(process.argv[2]),count=Number(process.argv[3]||10000),iterations=Number(process.argv[4]||20),trial=Number(process.argv[5]||1);if(!Number.isInteger(iterations)||iterations<5||iterations>40)throw Error('Invalid benchmark iterations');
const root=await mkdtemp('/tmp/dqi-isolated-r321-paired-');process.env.DQI_ISOLATED_TEST='1';
const sources=Object.fromEntries(['cn-priority','full'].map(p=>[p,new URL('../tests/fixtures/dqi-v041/'+p,import.meta.url).pathname]));
const app=createAppServer({configPath:path.join(root,'settings.sqlite'),logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false,username:'synthetic',password:'local-only',coverageProbe:{enabled:true,candidate:'isolated-v1',token:'t'.repeat(32)},dqi:{sources,storageRoot:path.join(root,'intelligence')}});
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),stripTiming=canonicalBehaviorPayload;
let timer;
try{
 await app.logs.ready;const fixture=await seedPerformanceFixture(app,{count});for(const[type,value]of[['domain','img.qpic.cn'],['raw_qname_exact','bad name'],['client','192.0.2.5'],['qtype','AAAA'],['diagnostic','blocked']])app.database.prepare('INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)').run(type,value,fixture.asOf);
 const settings=normalizeBehaviorSettings(),notes=[{clientIp:'192.0.2.1',guardianEnabled:true}],results={},windows=count>10000?['3d','7d']:['6h','24h','3d','7d'],modes=count>10000?['full']:['off','cn-priority','full'];let peakRss=process.memoryUsage().rss,peakPending=0;
 timer=setInterval(()=>{peakRss=Math.max(peakRss,process.memoryUsage().rss);peakPending=Math.max(peakPending,app.logs.pending.size);},5);
 for(const[modeIndex,mode]of modes.entries()){
  await app.dqi.control(mode==='off'?'disable':'enable',mode==='off'?undefined:mode);results[mode]={};
  for(const[windowIndex,window]of windows.entries()){
   const samples=[],warmup=[],digests=new Set();
   for(let i=-2;i<iterations;i++){
    const order=(i+trial+modeIndex+windowIndex)%2===0?['baseline','candidate']:['candidate','baseline'],pair={};
    for(const variant of order){let index=0;const queries=[],started=performance.now(),cpuStart=process.cpuUsage();const timed=method=>async(sql,params)=>{const name=['current','baseline','domains'][index++],t0=performance.now();const{result,timing}=await app.logs.queryTimed(method,sql,params);queries.push({name,bound_parameters:params.length,rows:result.length,...timing,wall_ms:performance.now()-t0});return result;};const logs={all:timed('all'),behaviorAll:timed('behaviorAll')};
     const value=await(variant==='baseline'?reference:behaviorAnalysis)({logs,settings,notes,now:new Date(fixture.asOf),window,exclusionFilter:statisticsExclusionFilter(app.database)}),formalMs=performance.now()-started;
     const enriched=await app.dqi.enrich(value,'r321-static-rules'),totalMs=performance.now()-started,cpu=process.cpuUsage(cpuStart),normalized=stripTiming(enriched);if(mode!=='off'&&enriched.dqiOverlay?.status!=='ok')throw Error('DQI overlay unavailable');
     const digest=hash(normalized);digests.add(digest);pair[variant]={formal_ms:formalMs,total_ms:totalMs,cpu_ms:(cpu.user+cpu.system)/1000,overlay_ms:enriched.dqiOverlay?.elapsedMs??0,queries,queryCount:index,business_sha256:digest};if(index!==3)throw Error('Business query count drift');
    }
    if(pair.baseline.business_sha256!==pair.candidate.business_sha256)throw Error('Baseline/candidate payload mismatch');(i<0?warmup:samples).push({order,...pair});
   }
   if(digests.size!==1)throw Error('Unstable frozen business payload');results[mode][window]={warmup_pairs:warmup,samples,business_sha256:[...digests][0]};
  }
 }
 const project_sha256=createHash('sha256').update(await readFile(new URL('../behavior-analytics.mjs',import.meta.url))).digest('hex');
 const measured_files_sha256=Object.fromEntries(await Promise.all(['server.mjs','behavior-analytics.mjs','duck-log-store.mjs','log-worker-client.mjs','log-worker.mjs'].map(async name=>[name,createHash('sha256').update(await readFile(new URL('../'+name,import.meta.url))).digest('hex')])));
 await writeFile(output,JSON.stringify({format:'v41128-r4-paired-synthetic-performance-v1',trial,fixture,iterations,warmup_pairs_per_cell:2,project_sha256,measured_files_sha256,results,rss_shared_process_peak:peakRss,worker_pending_peak:peakPending,plan_cache:await app.logs.call('behaviorPlanStatus'),archive_present:(await app.logs.get('SELECT count(*) n FROM all_logs WHERE archived')).n>0,schema:app.database.prepare('PRAGMA user_version').get().user_version,real_qnap:'NOT TESTED',limitations:'Fresh aggregation, same Worker and page cache; no OS cache flush. Alternating AB/BA; full payload equality enforced. RSS is shared across implementations, not an isolated memory delta.'},null,2)+'\n');console.log(JSON.stringify({ok:true,trial,count,iterations,real_qnap:'NOT TESTED'}));
}finally{clearInterval(timer);await app.closeStorage();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;}
