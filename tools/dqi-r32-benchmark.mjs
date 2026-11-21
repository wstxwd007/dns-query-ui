// Reproducible public/synthetic-only acceptance benchmark; never reads /data.
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {once} from 'node:events';
import path from 'node:path';
import os from 'node:os';
import {createHash}from'node:crypto';
import {createAppServer} from '../server.mjs';
import {seedSynthetic} from './dqi-r32-synthetic-fixture.mjs';
import {benchmarkIntegration,percentile} from './dqi-integration-benchmark.mjs';
import {openCandidateForIsolatedTest} from '../dqi-readonly-adapter.mjs';
const root=await mkdtemp('/tmp/dqi-isolated-local-');process.env.DQI_ISOLATED_TEST='1';
const sources=Object.fromEntries(['cn-priority','full'].map(p=>[p,new URL('../tests/fixtures/'+(process.env.R32_BENCH_DATA||'dqi-v040')+'/'+p,import.meta.url).pathname]));
const app=createAppServer({configPath:path.join(root,'settings.sqlite'),logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false,username:'synthetic',password:'local-only',coverageProbe:{enabled:true,candidate:'isolated-v1',token:'t'.repeat(32)},dqi:{sources,storageRoot:path.join(root,'intelligence')}});
let timer;
try{
  await app.logs.ready;
  for(let i=0;i<100&&app.logs.pending.size;i++)await new Promise(r=>setTimeout(r,20));
  const frozenFixture=await seedSynthetic(app,10000);
  app.listen(0,'127.0.0.1');await once(app,'listening');
  const bulk={};
  for(const profile of ['cn-priority','full']){
    const names=JSON.parse(await readFile(new URL('../tests/fixtures/dqi-benchmark-domains.json',import.meta.url),'utf8'));
    const start=performance.now();const reader=openCandidateForIsolatedTest({bundleRoot:sources[profile],profile,isolated:true,allowUnsignedCandidate:true});const load=performance.now()-start;
    const elapsed=[];for(let i=0;i<30;i++){const start=performance.now();reader.matchBatch(names);elapsed.push(performance.now()-start);}reader.close();
    bulk[profile]={batch_size:names.length,iterations:30,load_ms:+load.toFixed(3),match_ms:{p50:percentile(elapsed,.5),p95:percentile(elapsed,.95)}};
  }
  let rssPeak=0,pendingPeak=0;
  timer=setInterval(()=>{rssPeak=Math.max(rssPeak,process.memoryUsage().rss);pendingPeak=Math.max(pendingPeak,app.logs.pending.size);},5);
  const http=await benchmarkIntegration({base:'http://127.0.0.1:'+app.address().port,headers:{authorization:'Basic '+Buffer.from('synthetic:local-only').toString('base64'),'x-dqi-probe-token':'t'.repeat(32),'content-type':'application/json'},iterations:10,observe:()=>({rss:process.memoryUsage().rss,pending:app.logs.pending.size})});
  const measuredFiles=['server.mjs','behavior-analytics.mjs','dqi-behavior-overlay.mjs','dqi-readonly-adapter.mjs','dqi-reader-worker.mjs','dqi-manager.mjs','dqi-github-source.mjs'];
  const measured_files_sha256=Object.fromEntries(await Promise.all(measuredFiles.map(async name=>[name,createHash('sha256').update(await readFile(new URL('../'+name,import.meta.url))).digest('hex')])));
  const report={measured_files_sha256,format:'dqi-r32-repeated-same-input-performance-v1',candidate_database:process.env.R32_BENCH_DATA||'dqi-v040',real_qnap_status:'NOT TESTED',generated_at:new Date().toISOString(),node:process.version,platform:process.platform,arch:process.arch,cpu:os.cpus()[0]?.model,synthetic_fixture:frozenFixture,synthetic_rows:10000,archive_present:(await app.logs.get('SELECT COUNT(*) AS n FROM all_logs WHERE archived')).n>0,settings_schema:app.database.prepare('PRAGMA user_version').get().user_version,bulk,http,rss_peak_sampled:rssPeak,worker_pending_peak_sampled:pendingPeak,production_evidence:false,private_household_input:false};
  await writeFile(process.argv[2]||new URL('../docs/dqi-integration/local-benchmark.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify({ok:true,synthetic_rows:report.synthetic_rows,archive_present:report.archive_present,settings_schema:report.settings_schema,bulk}));
}finally{clearInterval(timer);if(app.listening)await new Promise(r=>app.close(r));await app.closeStorage();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;}
