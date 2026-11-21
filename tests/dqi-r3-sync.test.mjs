import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,stat,rm,symlink} from 'node:fs/promises';
import {createDqiManager} from '../dqi-manager.mjs';
import {syncDqiFromGitHub} from '../dqi-github-source.mjs';
import {githubSyncFailure,readGithubSyncReceipt,saveGithubSyncReceipt} from '../dqi-sync-status.mjs';
const classId='dqi-class-36a2637a47843690b0a419ccb92e04f7cf8f7e38f202f9c9b207567af4838d8d';
const receipt={at:'2026-10-31T01:00:00Z',profile:'full',artifactId:123,artifactCreatedAt:'2026-10-30T00:00:00Z',cacheGeneratedAt:'2026-10-30T00:00:00Z',classificationId:classId};
test('connect timeout remains a sanitized connection-stage error through source and manager wrappers',async t=>{
  process.env.DQI_GITHUB_EVIDENCE_PREVIEW='1';t.after(()=>delete process.env.DQI_GITHUB_EVIDENCE_PREVIEW);
  const stages=[];let calls=0;
  await assert.rejects(syncDqiFromGitHub({repository:'example-owner/example-dqi',profile:'full',tokenReader:async()=> 'github_pat_'+'x'.repeat(40),onStage:s=>stages.push(s),fetchImpl:async(url,options)=>{
    calls++;assert.match(url,/^https:\/\/api\.github\.com\/repos\/wstxwd007\/dns-query-intelligence\/actions\/artifacts/);
    assert.match(options.headers.authorization,/^Bearer github_pat_/);
    throw Object.assign(new TypeError('PRIVATE_TOKEN_AND_DNS_MUST_NOT_LEAK'),{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});
  }}),e=>{
    const again=githubSyncFailure(e,e.operation);assert.equal(again.code,'DQI_GITHUB_CONNECT_TIMEOUT');assert.equal(again.stage,'connect');assert.equal(again.operation,'artifact_list');assert.equal(again.networkCode,'UND_ERR_CONNECT_TIMEOUT');
    assert.doesNotMatch(JSON.stringify(again),/PRIVATE|github_pat|\/data|Bearer/);return true;
  });
  assert.equal(calls,1);assert.deepEqual(stages,['token_read','artifact_list']);
});
test('sync receipt persists only bounded public metadata atomically and rejects invalid/link data',async t=>{
  const root=await mkdtemp('/tmp/dqi-sync-state-');t.after(()=>rm(root,{recursive:true,force:true}));
  assert.equal(await saveGithubSyncReceipt(root,{...receipt,token:'NEVER_SAVE',url:'NEVER_SAVE',domain:'NEVER_SAVE'}),true);
  const text=await readFile(root+'/sync-state-full.json','utf8');assert.doesNotMatch(text,/NEVER_SAVE|token|domain|url/);
  assert.equal((await stat(root+'/sync-state-full.json')).mode&0o777,0o600);assert.deepEqual(await readGithubSyncReceipt(root,'full'),receipt);
  assert.equal(await saveGithubSyncReceipt(root,{...receipt,artifactId:-1}),false);
  await writeFile(root+'/sync-state-full.json','{broken');assert.equal(await readGithubSyncReceipt(root,'full'),null);
  await symlink(root+'/sync-state-full.json',root+'/sync-state-cn-priority.json');assert.equal(await readGithubSyncReceipt(root,'cn-priority'),null);
});
test('online success, offline cache and disabled states preserve original business fields and independent sync metadata',async t=>{
  process.env.DQI_GITHUB_EVIDENCE_PREVIEW='1';
  const root=await mkdtemp('/tmp/dqi-r3-sync-worker-');const workerFile=root+'/reader.mjs';
  const adapter=new URL('../dqi-readonly-adapter.mjs',import.meta.url).href,fixture=new URL('./fixtures/dqi-v033/full',import.meta.url).pathname;
  await writeFile(workerFile,`import{parentPort}from'node:worker_threads';import{openCandidateForIsolatedTest}from${JSON.stringify(adapter)};process.env.DQI_ISOLATED_TEST='1';const reader=openCandidateForIsolatedTest({bundleRoot:${JSON.stringify(fixture)},profile:'full',isolated:true,allowUnsignedCandidate:true});parentPort.on('message',({id,method,args})=>{const result=method==='init'?[{...reader.metadata,status:'available'}]:method==='enable'?reader.metadata:method==='match'?reader.matchBatch(args[0],{asOf:args[1]}):true;parentPort.postMessage({id,result});});`);
  let online=true,networkCalls=0,reuseSame=false;
  const manager=createDqiManager({paths:[],githubPreview:true,storageRoot:'/data/dqi-github/managed',githubRoot:'/data/dqi-github',sources:{'cn-priority':'/data/dqi-github/cn-priority',full:'/data/dqi-github/full'},githubProfile:'full',workerUrl:new URL('file://'+workerFile),githubReceiptImpl:async()=>receipt,githubSyncImpl:async({onStage})=>{
    networkCalls++;onStage('artifact_list');if(!online)throw Object.assign(new TypeError('PRIVATE_ERROR'),{cause:{code:'UND_ERR_CONNECT_TIMEOUT'}});
    return {...receipt,createdAt:receipt.artifactCreatedAt,unchanged:reuseSame};
  }});
  t.after(async()=>{await manager.close();await rm(root,{recursive:true,force:true});delete process.env.DQI_GITHUB_EVIDENCE_PREVIEW;});
  const base={performance:{queryCount:3},clients:[{scoreBreakdown:{newDomains:0},guardian:{attention:false},services:[{service:'京东',serviceId:'jd',known:true,source:'builtin',samples:[{domain:'jd.com',count:8,actual:7,blocked:1}]}]}]};
  const strip=v=>Array.isArray(v)?v.map(strip):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([k])=>!['dqi','dqiOverlay'].includes(k)).map(([k,x])=>[k,strip(x)])):v;
  assert.equal(await manager.enrich(base),base);
  await manager.githubSync();let status=manager.status();assert.equal(status.github.databaseLoaded,true);assert.equal(status.github.cache.loadedFrom,'online');assert.equal(status.github.lastAttempt.status,'success');assert.equal(status.github.lastOnlineSuccess.at,receipt.at);assert.equal(status.production.enableAllowed,false);
  assert.deepEqual(strip(await manager.enrich(base)),base);
  const cached=await manager.enrich(base);
  reuseSame=true;await manager.githubSync();
  assert.equal(manager.status().github.lastAttempt.unchanged,true);
  assert.equal(await manager.enrich(base),cached,'unchanged verified DB must not flush already enriched behavior cache');
  online=false;await assert.rejects(manager.githubSync());status=manager.status();assert.equal(status.enabled,true);assert.equal(status.github.databaseLoaded,true);assert.equal(status.github.lastAttempt.stage,'connect');assert.equal(status.github.lastAttempt.errorCode,'UND_ERR_CONNECT_TIMEOUT');assert.equal(status.github.lastOnlineSuccess.at,receipt.at);assert.doesNotMatch(JSON.stringify(status),/PRIVATE_ERROR|\/data|tokenFile/);
  assert.equal(await manager.githubRestore(),true);status=manager.status();assert.equal(status.github.cache.loadedFrom,'cache');assert.equal(status.github.lastAttempt.status,'failed');assert.equal(status.github.lastOnlineSuccess.at,receipt.at);assert.equal((await manager.enrich(base)).dqiOverlay.quality.agree,1);assert.deepEqual(strip(await manager.enrich(base)),base);
  await manager.control('disable');assert.equal(await manager.enrich(base),base);assert.equal(manager.status().github.databaseLoaded,false);assert.equal(networkCalls,3);
  await manager.close();await assert.rejects(manager.githubSync(),e=>e.code==='DQI_MANAGER_CLOSED');
});
