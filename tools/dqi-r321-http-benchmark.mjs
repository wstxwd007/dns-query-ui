// Same harness against an explicitly supplied old/new SOURCE tree; never a NAS/remote endpoint.
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';import path from 'node:path';import {pathToFileURL} from 'node:url';import {once} from 'node:events';import {createHash} from 'node:crypto';import {seedPerformanceFixture} from './dqi-r321-fixture.mjs';
const project=path.resolve(process.argv[2]),output=path.resolve(process.argv[3]),asOf=process.argv[4];if(!asOf)throw Error('Explicit shared synthetic cutoff required');
const{createAppServer}=await import(pathToFileURL(path.join(project,'server.mjs')));const root=await mkdtemp('/tmp/dqi-isolated-r321-http-');process.env.DQI_ISOLATED_TEST='1';
const sources=Object.fromEntries(['cn-priority','full'].map(p=>[p,path.join(project,'tests/fixtures/dqi-v041',p)])),app=createAppServer({configPath:path.join(root,'settings.sqlite'),logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false,username:'synthetic',password:'local-only',coverageProbe:{enabled:true,candidate:'isolated-v1',token:'t'.repeat(32)},dqi:{sources,storageRoot:path.join(root,'intelligence')}});
let timer;
try{
 await app.logs.ready;const fixture=await seedPerformanceFixture(app,{count:10000,asOf});for(const[type,value]of[['domain','img.qpic.cn'],['raw_qname_exact','bad name'],['client','192.0.2.5'],['qtype','AAAA'],['diagnostic','blocked']])app.database.prepare('INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)').run(type,value,fixture.asOf);
 app.listen(0,'127.0.0.1');await once(app,'listening');const base='http://127.0.0.1:'+app.address().port,headers={authorization:'Basic '+Buffer.from('synthetic:local-only').toString('base64')},phases={},loads={};let peakRss=0,peakPending=0;
 timer=setInterval(()=>{peakRss=Math.max(peakRss,process.memoryUsage().rss);peakPending=Math.max(peakPending,app.logs.pending.size);},5);
 for(const mode of['off','cn-priority','full']){
  const start=performance.now();await app.dqi.control(mode==='off'?'disable':'enable',mode==='off'?undefined:mode);loads[mode]={elapsed_ms:performance.now()-start,rss_after_load:process.memoryUsage().rss};phases[mode]={};
  for(const window of['6h','24h','3d','7d']){
   const requests=[],warmup=[];for(let i=-1;i<15;i++)for(const refresh of[true,false]){
    const t0=performance.now(),response=await fetch(base+'/api/behavior?window='+window+(refresh?'&refresh=1':''),{headers,signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('Local HTTP failed');const value=await response.json();if(mode!=='off'&&value.dqiOverlay?.status!=='ok')throw Error('DQI overlay unavailable');
    (i<0?warmup:requests).push({requested:refresh?'refresh':'reuse',cache:response.headers.get('x-dns-behavior-cache'),elapsed_ms:performance.now()-t0,queryCount:value.performance?.queryCount,overlay_ms:value.dqiOverlay?.elapsedMs??0,clients:value.clients.length,total:value.clients.reduce((n,c)=>n+c.current.total,0),actual:value.clients.reduce((n,c)=>n+c.current.actual,0),blocked:value.clients.reduce((n,c)=>n+c.current.blocked,0)});
   }
   if(!requests.some(r=>r.clients>0)||requests.some(r=>r.queryCount!==3||r.actual!==r.total-r.blocked))throw Error('Invalid HTTP fixture/counts');phases[mode][window]={requests,warmup_requests:warmup};
  }
 }
 const measured_files_sha256=Object.fromEntries(await Promise.all(['server.mjs','behavior-analytics.mjs','dqi-manager.mjs','dqi-readonly-adapter.mjs','log-worker.mjs','log-worker-client.mjs','duck-log-store.mjs'].map(async name=>[name,createHash('sha256').update(await readFile(path.join(project,name))).digest('hex')])));
 await writeFile(output,JSON.stringify({format:'r321-source-http-performance-v1',fixture,measured_files_sha256,phases,loads,rss_peak_sampled:peakRss,worker_pending_peak:peakPending,plan_cache:typeof app.logs.behaviorAll==='function'?await app.logs.call('behaviorPlanStatus'):null,real_qnap:'NOT TESTED',limitations:'Local fresh source process, sequential requests; cache header recorded for EVERY sample. refresh != disk cold start. Reuse MISS must not be reported as a warm HIT.'},null,2)+'\n');console.log(JSON.stringify({ok:true,fixture_sha256:fixture.input_sha256,rss:peakRss,real_qnap:'NOT TESTED'}));
}finally{clearInterval(timer);if(app.listening)await new Promise(r=>app.close(r));await app.closeStorage();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;}
