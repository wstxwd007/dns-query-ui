// Explicit isolated harness. No production mounts, listeners or data creation.
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createAppServer } from '../server.mjs';
import { isolatedStorage } from '../dqi-coverage-probe.mjs';
import { validateConsistentCopy } from './dqi-check-copy.mjs';
import { seedSynthetic } from './dqi-synthetic-fixture.mjs';
process.umask(0o077);
const root='/tmp/dqi-isolated-run';
if(process.env.DQI_COVERAGE_PROBE!=='1'||process.env.DQI_COVERAGE_CANDIDATE!=='isolated-v1'
   || !process.env.APP_USER||!process.env.APP_PASSWORD||!process.env.DQI_COVERAGE_TOKEN||process.env.DQI_COVERAGE_TOKEN.length<32) throw Error('Isolated probe approval missing');
const paths=[process.env.CONFIG_PATH,process.env.LOG_DATABASE_PATH,process.env.ARCHIVE_DIRECTORY];
if(!isolatedStorage(paths)||!paths.every(p=>p.startsWith(root+'/')))throw Error('Private isolated paths required');
const mode=process.env.DQI_DATASET_MODE;
if(!['synthetic','consistent-copy'].includes(mode))throw Error('Explicit isolated dataset mode required');
const marker=root+'/DQI-SYNTHETIC-SEED.json';
let seeded=false;
if(mode==='synthetic'&&existsSync(process.env.LOG_DATABASE_PATH)){
  if(!existsSync(marker))throw Error('Existing synthetic database lacks completed private seed marker');
  const m=JSON.parse(readFileSync(marker,'utf8'));
  if(m.format!=='dqi-synthetic-seed-v1'||m.complete!==true)throw Error('Invalid synthetic seed marker');
  seeded=true;
}
if(mode==='consistent-copy'&&(!existsSync(root+'/CONSISTENT-COPY.json')||!existsSync(process.env.LOG_DATABASE_PATH)))throw Error('Verified consistent-copy declaration required');
if(mode==='consistent-copy')validateConsistentCopy(root);
mkdirSync(root,{recursive:true,mode:0o700});
process.env.DASHBOARD_SNAPSHOT_BACKFILL='0';process.env.DASHBOARD_SNAPSHOT_ENABLED='0';
const app=createAppServer({learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false});
await app.logs.ready;
// Let normal initialization/maintenance finish before seeding the synthetic copy.
for(let i=0;i<100&&app.logs.pending.size;i++)await new Promise(r=>setTimeout(r,20));
if(mode==='synthetic'&&!seeded){
  await seedSynthetic(app,Number(process.env.DQI_SYNTHETIC_ROWS||10000));
  writeFileSync(marker,JSON.stringify({format:'dqi-synthetic-seed-v1',complete:true})+'\n',{mode:0o600,flag:'wx'});
}
app.listen(Number(process.env.PORT||80),process.env.DQI_UI_PREVIEW==='1'?'0.0.0.0':'127.0.0.1',()=>console.log(JSON.stringify({ready:true,isolated_only:true,dataset:mode})));
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>{app.close(async()=>{await app.closeStorage();process.exit(0);});});
