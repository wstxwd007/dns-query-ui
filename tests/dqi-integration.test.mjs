import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readFile,writeFile,cp,readdir,stat } from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { createAppServer } from '../server.mjs';
import { createDqiManager } from '../dqi-manager.mjs';
import { openCandidateForIsolatedTest,inspectCandidateBundle,normalizeDqiDomain,BUNDLE_FILES } from '../dqi-readonly-adapter.mjs';
import { productionDqiGate,verifyDqiSignature,TRUSTED_DQI_PUBLISHERS } from '../dqi-trust.mjs';
const sources=Object.fromEntries(['cn-priority','full'].map(p=>[p,new URL('./fixtures/dqi-v033/'+p,import.meta.url).pathname]));
const sample={summary:{high:0,actual:7,blocked:2},performance:{queryCount:3},clients:[{clientIp:'192.0.2.1',score:9,scoreBreakdown:{newDomain:0},guardian:{attention:false},current:{total:9,actual:7,blocked:2},services:[{service:'原归属',source:'catalog',samples:[{domain:'jd.com',count:9,actual:7,blocked:2}]}],newDomains:[{domain:'unknown.example',count:1}]}]};
function stripDqi(value){if(Array.isArray(value))return value.map(stripDqi);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!['dqi','dqiOverlay'].includes(k)).map(([k,v])=>[k,stripDqi(v)]));return value;}
async function fixture(t,options={}){
  process.env.DQI_ISOLATED_TEST='1';
  const root=await mkdtemp('/tmp/dqi-isolated-integration-');
  const app=createAppServer({configPath:path.join(root,'settings.sqlite'),logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),
    learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,username:'probe',password:'test-only',
    coverageProbe:{enabled:true,candidate:'isolated-v1',token:'t'.repeat(32),cooldownMs:0},
    dqi:{storageRoot:path.join(root,'intelligence'),sources,...options}});
  app.listen(0,'127.0.0.1');await once(app,'listening');await app.logs.ready;
  await new Promise(r=>setTimeout(r,30));
  const base='http://127.0.0.1:'+app.address().port;
  const headers={authorization:'Basic '+Buffer.from('probe:test-only').toString('base64'),'content-type':'application/json','x-dqi-probe-token':'t'.repeat(32)};
  t.after(async()=>{await new Promise(r=>app.close(r));await app.closeStorage();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  return {root,app,base,headers,control:(action,profile)=>fetch(base+'/api/internal/dqi-intelligence',{method:'POST',headers,body:JSON.stringify({action,...(profile?{profile}:{})})})};
}

test('production rejects candidates, unsigned data and runtime-injected keys',()=>{
  assert.deepEqual(TRUSTED_DQI_PUBLISHERS,{});assert.ok(Object.isFrozen(TRUSTED_DQI_PUBLISHERS));
  assert.equal(productionDqiGate({schema_version:3},{}).ok,false);
  assert.equal(productionDqiGate({schema_version:2,sample_data_only:true},{candidate_only:true,signed:false}).code,'DQI_CANDIDATE_REJECTED');
  assert.equal(productionDqiGate({schema_version:2,sample_data_only:false},{candidate_only:false,signed:true}).code,'DQI_SIGNATURE_REQUIRED');
  assert.equal(verifyDqiSignature(Buffer.from('manifest'),'bad','runtime-key').ok,false);
});
test('all official bundle assets are mandatory and hashes cannot conceal changed policy',async t=>{
  process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-bundle-');t.after(async()=>{await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  for(const file of BUNDLE_FILES){
    const out=path.join(root,'copy');await cp(sources['cn-priority'],out,{recursive:true});
    await writeFile(path.join(out,file),'changed');
    assert.throws(()=>openCandidateForIsolatedTest({bundleRoot:out,profile:'cn-priority',isolated:true,allowUnsignedCandidate:true}));
    await rm(out,{recursive:true,force:true});
  }
  const out=path.join(root,'missing');await cp(sources['cn-priority'],out,{recursive:true});
  const b=JSON.parse(await readFile(path.join(out,'candidate-bundle.json'),'utf8'));delete b.files[BUNDLE_FILES[0]];await writeFile(path.join(out,'candidate-bundle.json'),JSON.stringify(b));
  assert.throws(()=>inspectCandidateBundle(out,'cn-priority'),/DQI_INCOMPLETE_BUNDLE/);
});
test('reader is read-only, watches active assets and refuses >50k input',async t=>{
  process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-reader-');await cp(sources.full,root,{recursive:true});t.after(async()=>{await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  const reader=openCandidateForIsolatedTest({bundleRoot:root,profile:'full',isolated:true,allowUnsignedCandidate:true});t.after(()=>reader.close());
  assert.throws(()=>reader.matchBatch(Array(50001).fill('jd.com')),/DQI_BATCH_LIMIT/);
  assert.throws(()=>reader.matchBatch(['jd.com'],{asOf:'2026-02-31'}),/DQI_INVALID_DATE/);
  assert.ok(reader.matchBatch(['youtube.com'],{includeEvidence:true})[0].evidence.length);
  assert.equal((await readdir(path.join(root,'candidate-db'))).some(n=>n.endsWith('-wal')||n.endsWith('-shm')),false);
  await writeFile(path.join(root,'profile/purposes.json'),'{}');
  assert.throws(()=>reader.matchBatch(['jd.com']),/DQI_ACTIVE_ASSET_CHANGED/);
});
test('manager default-off is exact identity and production paths cannot create private state',async t=>{
  const manager=createDqiManager({paths:['/data/settings.sqlite'],storageRoot:'/data/intelligence',sources,eligible:true});t.after(()=>manager.close());
  assert.equal(await manager.enrich(sample),sample);
  await assert.rejects(manager.control('enable','full'),e=>e.code==='DQI_PRODUCTION_REJECTED');
  assert.equal(manager.status().production.enableAllowed,false);
});
test('staging, atomic pointer, active/previous reader lifecycle, rollback and disable preserve payload',async t=>{
  process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-isolated-manager-');const m=createDqiManager({paths:[],storageRoot:root,sources,eligible:true});t.after(async()=>{await m.close();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  await m.control('enable','cn-priority');const first=await m.enrich(sample,'local-rule-version-a');
  assert.deepEqual(stripDqi(first),sample);assert.equal(first.clients[0].services[0].samples[0].dqi.primaryService,'JD');assert.equal(sample.clients[0].services[0].samples[0].dqi,undefined);
  assert.equal(await m.enrich(sample,'local-rule-version-a'),first);
  assert.notEqual(await m.enrich(sample,'local-rule-version-b'),first);
  await m.control('enable','full');let p=JSON.parse(await readFile(path.join(root,'pointer.json'),'utf8'));assert.equal(p.active.profile,'full');assert.equal(p.previous.profile,'cn-priority');
  await m.control('rollback');assert.equal(m.status().active.profile,'cn-priority');
  assert.equal((await stat(path.join(root,'pointer.json'))).mode&0o777,0o600);
  await m.control('disable');assert.equal(await m.enrich(sample),sample);assert.equal(m.status().profiles.some(p=>p.status==='active'),false);
  assert.equal((await readdir(path.join(root,'releases'))).length,2); // previous builds retained
});
test('failed new source leaves the previous reader usable, not a half-switched pointer',async t=>{
  process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-isolated-switch-');
  const m=createDqiManager({paths:[],storageRoot:root,sources:{...sources,full:path.join(root,'absent')},eligible:true});t.after(async()=>{await m.close();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  await m.control('enable','cn-priority');const before=await readFile(path.join(root,'pointer.json'),'utf8');
  await assert.rejects(m.control('enable','full'));assert.equal(await readFile(path.join(root,'pointer.json'),'utf8'),before);
  assert.equal(m.status().active.profile,'cn-priority');assert.equal((await m.enrich(sample)).dqiOverlay.status,'ok');
});
test('reader timeout is fail closed, main Behavior payload remains usable',async t=>{
  process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-isolated-timeout-');
  const file=path.join(root,'stall.mjs');await writeFile(file,"import{parentPort}from'node:worker_threads';parentPort.on('message',()=>{});setInterval(()=>{},1000);");
  const m=createDqiManager({paths:[],storageRoot:root,sources,eligible:true,loadTimeoutMs:50,workerUrl:new URL('file://'+file)});t.after(async()=>{await m.close();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  await assert.rejects(m.control('enable','full'),e=>e.code==='DQI_TIMEOUT');assert.equal(await m.enrich(sample),sample);assert.equal(m.status().enabled,false);
});
test('HTTP activation cannot bypass R1 gate and evidence is bounded/authenticated',async t=>{
  const f=await fixture(t);
  assert.equal((await fetch(f.base+'/api/internal/dqi-intelligence',{method:'POST',headers:{...f.headers,'x-dqi-probe-token':'bad'},body:'{}'})).status,403);
  assert.equal((await fetch(f.base+'/api/internal/dqi-intelligence',{method:'POST',headers:{...f.headers,origin:'http://evil.test'},body:'{}'})).status,403);
  assert.equal((await f.control('enable','cn-priority')).status,200);
  let r=await fetch(f.base+'/api/dqi/evidence',{method:'POST',headers:f.headers,body:JSON.stringify({domain:'jd.com'})});assert.equal(r.status,200);assert.equal((await r.json()).primary_service,'JD');
  r=await fetch(f.base+'/api/dqi/evidence',{method:'POST',headers:f.headers,body:JSON.stringify({sql:'SELECT secrets'})});assert.equal(r.status,400);assert.doesNotMatch(await r.text(),/SELECT|secrets|\/tmp/);
  r=await fetch(f.base+'/api/dqi/evidence',{method:'POST',body:JSON.stringify({domain:'jd.com'})});assert.equal(r.status,401);
});
test('all Behavior windows retain original business JSON, query count, exclusion counts and snapshot state',async t=>{
  const f=await fixture(t);t.mock.timers.enable({apis:['Date'],now:Date.now()});const now=Date.now()-10000;
  await f.app.logs.ingest(Array.from({length:100},(_,i)=>({eventHash:'dqi-behavior-'+i,timestamp:new Date(now-i*3600000).toISOString(),
    clientIp:'192.0.2.1',qname:i%3===0?'jd.com':'unknown.example',qtype:'A',qclass:'IN',protocol:'Udp',responseType:i%7===0?'Blocked':'Recursive',rcode:'NoError',responseRtt:20,rawJson:'{}',createdAt:new Date(now).toISOString()})));
  f.app.database.prepare("INSERT INTO client_notes(client_ip,note,guardian_enabled,updated_at) VALUES(?,?,?,?)").run('192.0.2.1','synthetic',1,new Date(now).toISOString());
  f.app.database.prepare("INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)").run('domain','unknown.example',new Date(now).toISOString());
  const before={};for(const window of ['6h','24h','3d','7d'])before[window]=await(await fetch(f.base+'/api/behavior?window='+window,{headers:f.headers})).json();
  const dbBefore=await f.app.logs.get('SELECT COUNT(*) AS n FROM all_logs');
  assert.equal((await f.control('enable','full')).status,200);
  for(const window of ['6h','24h','3d','7d']){
    const out=await(await fetch(f.base+'/api/behavior?window='+window,{headers:f.headers})).json();
    assert.equal(out.dqiOverlay.status,'ok');assert.equal(out.performance.queryCount,3);
    assert.deepEqual(stripDqi(out),before[window]);
    const client=out.clients[0];if(client)assert.equal(client.current.actual,client.current.total-client.current.blocked);
  }
  assert.deepEqual(await f.app.logs.get('SELECT COUNT(*) AS n FROM all_logs'),dbBefore);
  await f.control('disable');const off=await(await fetch(f.base+'/api/behavior?window=24h',{headers:f.headers})).json();assert.deepEqual(off,before['24h']);
});

test('restart retains private releases but defaults OFF; explicit rollback revalidates previous library',async t=>{
  process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-isolated-restart-');let m=createDqiManager({paths:[],storageRoot:root,sources,eligible:true});
  t.after(async()=>{await m.close();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  await m.control('enable','cn-priority');await m.control('enable','full');await m.close();
  const pointer=await readFile(path.join(root,'pointer.json'),'utf8');
  m=createDqiManager({paths:[],storageRoot:root,sources,eligible:true});
  assert.equal(m.status().enabled,false);assert.equal(await m.enrich(sample),sample);assert.equal(await readFile(path.join(root,'pointer.json'),'utf8'),pointer);
  await m.control('rollback');assert.equal(m.status().active.profile,'cn-priority');assert.deepEqual(stripDqi(await m.enrich(sample)),sample);
});
test('implicit same-profile downgrade refuses an older timestamp and preserves pointer',async t=>{
  process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-isolated-downgrade-');
  const pointer={format:'dqi-private-pointer-v1',active:{release:'future-release',profile:'full',updatedAt:'2099-01-01T00:00:00Z'},previous:null};
  await writeFile(path.join(root,'pointer.json'),JSON.stringify(pointer));
  const m=createDqiManager({paths:[],storageRoot:root,sources,eligible:true});t.after(async()=>{await m.close();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  await assert.rejects(m.control('enable','full'),e=>e.code==='DQI_VERSION_ROLLBACK');assert.equal(m.status().enabled,false);assert.deepEqual(JSON.parse(await readFile(path.join(root,'pointer.json'),'utf8')),pointer);assert.equal(await m.enrich(sample),sample);
});
test('candidate overlay cannot outlive the original R1 thirty-minute session',async t=>{
  process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-isolated-expiry-');const m=createDqiManager({paths:[],storageRoot:root,sources,eligible:true});
  t.after(async()=>{await m.close();await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});
  await m.control('enable','cn-priority');const originalNow=Date.now;
  try{Date.now=()=>originalNow()+1800001;assert.equal(await m.enrich(sample),sample);assert.equal(m.status().enabled,false);assert.equal(m.status().isolatedAvailable,false);assert.equal(m.status().reasonCode,'DQI_SESSION_EXPIRED');await assert.rejects(m.control('enable','full'),e=>e.code==='DQI_SESSION_EXPIRED');}
  finally{Date.now=originalNow;}
});


test('local DQI behavior sample endpoint exports HMAC aggregates without client IPs',async t=>{
  const f=await fixture(t);
  const now=new Date();
  const stamp=new Date(now.getTime()-5*60*1000).toISOString();
  const createdAt=now.toISOString();
  const rows=[
    {eventHash:'a'.repeat(64),timestamp:stamp,clientIp:'192.168.1.20',protocol:'Udp',responseType:'Recursive',responseRtt:1,rcode:'NoError',qname:'api.example.com',qtype:'A',qclass:'IN',answers:'',diagnosticClass:'normal',rawJson:'{}',createdAt},
    {eventHash:'b'.repeat(64),timestamp:stamp,clientIp:'192.168.1.20',protocol:'Udp',responseType:'Cached',responseRtt:1,rcode:'NoError',qname:'api.example.com',qtype:'A',qclass:'IN',answers:'',diagnosticClass:'normal',rawJson:'{}',createdAt},
    {eventHash:'c'.repeat(64),timestamp:stamp,clientIp:'192.168.1.20',protocol:'Udp',responseType:'Blocked',responseRtt:1,rcode:'NoError',qname:'blocked.example.com',qtype:'A',qclass:'IN',answers:'',diagnosticClass:'blocked',rawJson:'{}',createdAt},
    {eventHash:'d'.repeat(64),timestamp:stamp,clientIp:'192.168.1.20',protocol:'Udp',responseType:'Recursive',responseRtt:1,rcode:'NxDomain',qname:'missing.example.com',qtype:'A',qclass:'IN',answers:'',diagnosticClass:'nxdomain',rawJson:'{}',createdAt}
  ];
  await f.app.logs.ingest(rows);
  const response=await fetch(f.base+'/api/dqi/behavior-sample?days=7',{headers:f.headers});
  assert.equal(response.status,200);
  const raw=await response.text();
  const sample=JSON.parse(raw);
  assert.equal(sample.format,'dqi-local-behavior-sample-v1');
  assert.equal(sample.events.length,1);
  assert.equal(sample.events[0].query_count,2);
  assert.equal(sample.events[0].domain,'api.example.com');
  assert.doesNotMatch(raw,/192\.168\.1\.20|blocked\.example\.com|missing\.example\.com/);
  assert.equal(sample.privacy.raw_client_ip_included,false);
  assert.equal((await stat(path.join(f.root,'dqi-behavior-hmac.key'))).mode&0o777,0o600);
  assert.equal((await fetch(f.base+'/api/dqi/behavior-sample?days=14',{headers:f.headers})).status,400);
  assert.equal((await fetch(f.base+'/api/dqi/behavior-sample?days=7')).status,401);
});
