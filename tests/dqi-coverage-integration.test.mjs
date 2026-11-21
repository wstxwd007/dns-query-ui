import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, readdir, stat, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
import { DuckLogStore } from '../duck-log-store.mjs';
import { LogWorkerClient } from '../log-worker-client.mjs';
import { createAppServer, statisticsExclusionFilter } from '../server.mjs';
import { exportAggregate, validateAggregate } from '../dqi-coverage-export.mjs';
import { accessStatus, isolatedStorage, PROBE_PATH, createCoverageProbe } from '../dqi-coverage-probe.mjs';
const NOW = '2026-10-30T12:00:00.000Z';
const row = (qname, seconds, extra={}) => ({ eventHash: qname+'-'+seconds, qname,
  timestamp:new Date(Date.parse(NOW)+seconds*1000).toISOString(), clientIp:'192.0.2.1', protocol:'Udp',
  responseType:'Recursive', rcode:'NoError', responseRtt:20, qtype:'A',qclass:'IN',answers:'',
  diagnosticClass:'normal',rawJson:'{}',createdAt:NOW,...extra });
function settings() {
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE statistic_exclusions(id INTEGER PRIMARY KEY, rule_type TEXT, rule_value TEXT, created_at TEXT)');
  return db;
}

test('real DuckDB + Parquet: five canonical exclusions, boundaries, mixed case and invalid names', async t=>{
  const root=await mkdtemp(path.join(tmpdir(),'dqi-isolated-fixture-'));
  const store=new DuckLogStore({databasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive')});
  const db=settings();
  t.after(async()=>{db.close();await store.close();await rm(root,{recursive:true,force:true});});
  await store.init();
  const rows=[row('mixed.example',-10),row('MiXeD.Example',-11),row('mixed.example',-200000),
    row('raw name',-20),row('type.example',-30,{qtype:'AAAA'}),
    row('diag.example',-40,{responseType:'Blocked'}),row('client.example',-50,{clientIp:'192.0.2.9'}),
    row('at-start24.example',-86400),row('at-start7.example',-604800),
    row('before7.example',-604801),row('at-end.example',0),row('invalid..name',-90),row(' ', -80)];
  await store.ingest(rows);
  const original=await exportAggregate({logs:store,exclusionFilter:statisticsExclusionFilter(db),now:NOW});
  assert.equal(original.totals.raw_7d,11);assert.equal(original.totals.raw_24h,9);
  assert.equal(original.rows.find(r=>r.normalized_domain==='mixed.example').raw_7d,3);
  assert.ok(original.rows.some(r=>r.normalized_domain==='')); // retained in denominator accounting
  await store.archiveDay('2026-10-23');
  await store.archiveDay('2026-10-28');
  assert.ok(store.archiveFiles.length>=1);
  const cold=await exportAggregate({logs:store,exclusionFilter:statisticsExclusionFilter(db),now:NOW});
  assert.deepEqual(cold.rows,original.rows);
  for(const [type,value,excluded7,excluded24] of [
    ['domain','mixed.example',3,2],['raw_qname_exact','raw name',1,1],['client','192.0.2.9',1,1],
    ['qtype','AAAA',1,1],['diagnostic','blocked',1,1]]) {
    db.exec('DELETE FROM statistic_exclusions');db.prepare('INSERT INTO statistic_exclusions VALUES(1,?,?,?)').run(type,value,NOW);
    const result=await exportAggregate({logs:store,exclusionFilter:statisticsExclusionFilter(db),now:NOW});
    assert.equal(result.excluded.queries_7d,excluded7,type);assert.equal(result.excluded.queries_24h,excluded24,type);
  }
  db.exec('DELETE FROM statistic_exclusions');db.prepare('INSERT INTO statistic_exclusions VALUES(1,?,?,?)').run('domain','*.example',NOW);
  const glob=await exportAggregate({logs:store,exclusionFilter:statisticsExclusionFilter(db),now:NOW});
  assert.ok(glob.excluded.queries_7d>0);
  const empty=await exportAggregate({logs:store,exclusionFilter:statisticsExclusionFilter(db),now:'2027-01-01T00:00:00.000Z'});
  assert.deepEqual(empty.rows,[]);assert.equal(empty.totals.raw_7d,0);
});

test('real Worker interrupt waits for ACK, preserves table and subsequent queries',async t=>{
  const logs=new LogWorkerClient({databasePath:':memory:'});t.after(()=>logs.close());await logs.ready;
  await logs.all('CREATE TEMP TABLE probe_canary AS SELECT 42 AS value');
  const sql='SELECT SUM(a.i*b.i) FROM range(100000000) a(i), range(10000000) b(i)';
  const started=performance.now();
  await assert.rejects(logs.all(sql,[],null,{timeoutMs:100}),e=>e.code==='DQI_TIMEOUT');
  assert.ok(performance.now()-started<10000);assert.equal(logs.pending.size,0);
  assert.equal((await logs.get('SELECT value FROM probe_canary')).value,42);
  const cancel=new AbortController();
  const task=logs.all(sql,[],null,{signal:cancel.signal,timeoutMs:10000});
  const timer=setTimeout(()=>cancel.abort(),50);
  await assert.rejects(task,e=>e.code==='DQI_CANCELLED');clearTimeout(timer);
  assert.equal((await logs.get('SELECT 5 AS value')).value,5);
  await assert.rejects(logs.all('SELECT missing_column FROM probe_canary',[],null,{timeoutMs:1000}));
  assert.equal((await logs.get('SELECT COUNT(*) AS n FROM probe_canary')).n,1);
});

test('bounded reads refuse busy Worker and pre-aborted signals',async t=>{
  const logs=new LogWorkerClient({databasePath:':memory:'});t.after(()=>logs.close());await logs.ready;
  const regular=logs.all('SELECT SUM(i) FROM range(1000000) r(i)');
  await assert.rejects(logs.all('SELECT 1',[],null,{timeoutMs:1000}),e=>e.code==='DQI_BUSY');
  await regular;
  const controller=new AbortController();controller.abort();
  await assert.rejects(logs.all('SELECT 1',[],null,{signal:controller.signal}),e=>e.code==='DQI_CANCELLED');
});

test('aggregate rejects unsafe/negative/null counts, duplicates and inconsistent excluded subsets',()=>{
  const valid={normalized_domain:'example.org',raw_24h:2,raw_7d:4,included_24h:1,included_7d:2};
  for(const v of [-1,NaN,Infinity,2**53,'9007199254740993',null,true,'1.1','1e3']) {
    assert.throws(()=>validateAggregate([{...valid,raw_7d:v}]), e=>e.code==='DQI_INVALID_COUNT');
  }
  assert.throws(()=>validateAggregate([valid,valid]), e=>e.code==='DQI_INVALID_RESULT');
  assert.throws(()=>validateAggregate([{...valid,raw_24h:2,raw_7d:3,included_24h:0,included_7d:3}]),e=>e.code==='DQI_INCONSISTENT');
});

const request=(extra={})=>({method:'POST',url:PROBE_PATH,headers:{host:'127.0.0.1:80','x-dqi-probe-token':'t'.repeat(32)},socket:{remoteAddress:'127.0.0.1'},...extra});
const gates=()=>({enabled:true,candidate:'isolated-v1',token:'t'.repeat(32),username:'probe',password:'password',paths:[':memory:',':memory:',''],startedAt:Date.now()});
test('gates deny LAN/forwarded/origin/disabled/expired/missing-auth/production storage and bad token',async()=>{
  assert.equal(accessStatus(request(),gates()),200);
  for(const g of [{enabled:false},{candidate:''},{username:''},{password:''},{token:'short'},{paths:['/data/settings.sqlite']},{startedAt:Date.now()-1800001}]) assert.equal(accessStatus(request(),{...gates(),...g}),404);
  for(const address of ['192.0.2.1','10.0.0.3','127.0.0.2'])assert.equal(accessStatus(request({socket:{remoteAddress:address}}),gates()),404);
  for(const host of ['localhost','example.org','192.0.2.1'])assert.equal(accessStatus(request({headers:{host}}),gates()),404);
  for(const extra of [{origin:'http://evil.example'},{forwarded:'for=192.0.2.1'},{'x-forwarded-for':'192.0.2.1'},{'x-dqi-probe-token':'bad'}]) assert.equal(accessStatus(request({headers:{...request().headers,...extra}}),gates()),403);
  assert.equal(isolatedStorage(['/tmp/dqi-isolated-ok/hot.duckdb']),true);
  assert.equal(isolatedStorage(['/tmp/dqi-isolated-ok/../secret']),false);
});

async function appFixture(t,probe={}) {
  const app=createAppServer({configPath:':memory:',logDatabasePath:':memory:',ingestToken:'synthetic-only',username:'probe',password:'password',learningEnabled:false,notificationIntervalMs:0,
    coverageProbe:{enabled:true,candidate:'isolated-v1',token:'t'.repeat(32),cooldownMs:0,...probe}});
  app.listen(0,'127.0.0.1');await once(app,'listening');
  t.after(async()=>{await new Promise(r=>app.close(r));await app.closeStorage();});
  await app.logs.ready;
  for(let i=0;i<100;i++) {if(!app.logs.pending.size) {await new Promise(r=>setTimeout(r,5));if(!app.logs.pending.size)break;}await new Promise(r=>setTimeout(r,5));}
  const base='http://127.0.0.1:'+app.address().port;
  const headers={authorization:'Basic '+Buffer.from('probe:password').toString('base64'),'x-dqi-probe-token':'t'.repeat(32)};
  return {app,base,headers,call:extra=>fetch(base+PROBE_PATH,{method:'POST',headers,...extra})};
}

test('HTTP probe disabled by default; Basic auth/token/method/body guards fail privately',async t=>{
  const f=await appFixture(t,{enabled:false});assert.equal((await f.call()).status,404);
  const g=await appFixture(t);
  for(const [extra,status] of [[{headers:{}},401],[{headers:{...g.headers,authorization:'Basic bad'}},401],[{headers:{...g.headers,'x-dqi-probe-token':'wrong'}},403],[{method:'GET'},404],[{body:'SELECT * FROM all_logs'},400]]) {
    const r=await g.call(extra);assert.equal(r.status,status);const body=await r.text();assert.doesNotMatch(body,/SELECT|all_logs|192\.0\.2|\/data|password|tttt/);
  }
  const before=await g.app.logs.get('SELECT COUNT(*) AS n FROM dns_logs');
  const r=await g.call();assert.equal(r.status,200);const out=await r.json();assert.equal(out.complete,true);assert.equal(out.totals.raw_7d,0);
  assert.deepEqual(await g.app.logs.get('SELECT COUNT(*) AS n FROM dns_logs'),before);
});

test('HTTP cap rejects whole export; failures do not expose raw names or SQL',async t=>{
  const f=await appFixture(t,{maxDomains:1});
  await f.app.logs.ingest([row('private-a.example',-1,{timestamp:new Date(Date.now()-1000).toISOString()}),row('private-b.example',-2,{timestamp:new Date(Date.now()-2000).toISOString()})]);
  const r=await f.call();assert.equal(r.status,413);assert.doesNotMatch(await r.text(),/private-|SELECT|\/tmp/);
  // Native errors are sanitized by the probe handler, not the general API catch.
  const original=f.app.logs.all.bind(f.app.logs);f.app.logs.all=async()=>{throw new Error('SELECT private-a.example /data/private token');};
  const failure=await f.call();assert.equal(failure.status,500);assert.doesNotMatch(await failure.text(),/private-a|SELECT|\/data|token/);f.app.logs.all=original;
});

test('HTTP mutex, rate limit and overload are separate admission failures',async t=>{
  const f=await appFixture(t,{cooldownMs:10000});
  const original=f.app.logs.all.bind(f.app.logs);let release;
  f.app.logs.all=()=>new Promise(resolve=>{release=()=>resolve([]);});
  const first=f.call();for(let i=0;i<100&&!release;i++) await new Promise(r=>setTimeout(r,2));
  assert.equal((await f.call()).status,409);release();assert.equal((await first).status,200);
  assert.equal((await f.call()).status,429);f.app.logs.all=original;
  const g=await appFixture(t,{maxRssBytes:1});assert.equal((await g.call()).status,503);
});

test('HTTP disconnect aborts bounded read and keeps mutual exclusion until ACK',async t=>{
  const f=await appFixture(t);let observed=false;
  const original=f.app.logs.all.bind(f.app.logs);
  f.app.logs.all=(_sql,_params,_scope,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>{observed=true;setTimeout(()=>reject(Object.assign(new Error('cancelled'),{code:'DQI_CANCELLED'})),40);},{once:true});
  });
  const controller=new AbortController();const pending=f.call({signal:controller.signal});
  await new Promise(r=>setTimeout(r,20));controller.abort();await assert.rejects(pending);
  await new Promise(r=>setTimeout(r,10));assert.equal((await f.call()).status,409);
  await new Promise(r=>setTimeout(r,80));assert.equal(observed,true);f.app.logs.all=original;
  assert.equal((await f.call()).status,200);
});

test('real 50001-domain export refuses complete result and leaves log count unchanged',async t=>{
  const store=new DuckLogStore({databasePath:':memory:'});await store.init();t.after(()=>store.close());
  await store.all(`INSERT INTO dns_logs(event_hash,timestamp,qname,raw_json,created_at)
    SELECT 'cap-'||i::VARCHAR, ?, 'cap-'||i::VARCHAR||'.synthetic.example', '{}', ? FROM range(50001) t(i)`,[NOW,NOW]);
  await assert.rejects(exportAggregate({logs:store,exclusionFilter:{where:'1=1',params:[],ruleCount:0},now:new Date(Date.parse(NOW)+1)}),e=>e.code==='DQI_DOMAIN_CAP');
  assert.equal((await store.get('SELECT COUNT(*) AS n FROM dns_logs')).n,50001);
});

test('private CSV publication is atomic, owner-only and retains invalid-name weights',async t=>{
  const {publishPrivate}=await import('../tools/dqi-probe-client.mjs');
  const parent=await mkdtemp('/tmp/dqi-coverage-private-parent-');const output=parent+'-published';
  t.after(async()=>{await rm(parent,{recursive:true,force:true});await rm(output,{recursive:true,force:true});});
  const payload=await exportAggregate({logs:{all:async()=>[
    {normalized_domain:'a,"quoted".example',raw_24h:2,raw_7d:3,included_24h:1,included_7d:2},
    {normalized_domain:'',raw_24h:1,raw_7d:1,included_24h:1,included_7d:1}
  ]},exclusionFilter:{where:'1=1',params:[],ruleCount:0},now:NOW});
  payload.resources={isolated_only:true,worker_pending_peak_sampled:1,worker_pending_peak:1,rss_before:1,rss_peak_sampled:1,timeout_ms:10000};
  assert.equal(publishPrivate(payload,output).complete,true);
  assert.equal((await stat(output)).mode & 0o777,0o700);
  for(const file of await readdir(output))assert.equal((await stat(path.join(output,file))).mode & 0o777,0o400);
  const csv=await readFile(path.join(output,'domains-24h-raw.csv'),'utf8');
  assert.match(csv,/"a,""quoted"".example",2/);assert.match(csv,/,1\n/);
  const metadata=await readFile(path.join(output,'scope-report.json'),'utf8');assert.doesNotMatch(metadata,/quoted/);
  assert.throws(()=>publishPrivate(payload,output));
  const target=parent+'-invalid';
  const bad={...payload,totals:{...payload.totals,raw_7d:999}};
  assert.throws(()=>publishPrivate(bad,target));await assert.rejects(stat(target));
  assert.throws(()=>publishPrivate(payload,'/data/dqi')); // never creates /data output
});

test('isolated paths reject symlink escapes',async t=>{
  const root=await mkdtemp('/tmp/dqi-isolated-symlink-');t.after(()=>rm(root,{recursive:true,force:true}));
  await symlink('/tmp',path.join(root,'escape'));
  assert.equal(isolatedStorage([path.join(root,'escape','hot.duckdb')]),false);
});

test('clean-copy checker verifies complete inventory and rejects WAL/unlisted changes',async t=>{
  const {validateConsistentCopy}=await import('../tools/dqi-check-copy.mjs');
  const {createHash}=await import('node:crypto');
  const root=await mkdtemp('/tmp/dqi-consistent-copy-fixture-');t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new DuckLogStore({databasePath:path.join(root,'dns-hot.duckdb'),archiveDirectory:path.join(root,'archive')});await store.init();await store.close();
  const config=new DatabaseSync(path.join(root,'settings.sqlite'));config.exec('CREATE TABLE copy_marker(value INTEGER)');config.close();
  const hashes={};for(const name of ['dns-hot.duckdb','settings.sqlite'])hashes[name]=createHash('sha256').update(await readFile(path.join(root,name))).digest('hex');
  await writeFile(path.join(root,'CONSISTENT-COPY.json'),JSON.stringify({format:'dqi-consistent-copy-v1',method:'clean-shutdown-copy',source_state:'stopped',captured_at:new Date().toISOString(),file_sha256:hashes}));
  assert.equal(validateConsistentCopy(root).validated,true);
  await writeFile(path.join(root,'dns-hot.duckdb.wal'),'live writer');assert.throws(()=>validateConsistentCopy(root));
});

test('actual server without configured Basic Auth cannot expose the probe',async t=>{
  const app=createAppServer({configPath:':memory:',logDatabasePath:':memory:',username:'',password:'',learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,
    coverageProbe:{enabled:true,candidate:'isolated-v1',token:'t'.repeat(32),username:'not-actual-auth',password:'not-actual-auth'}});
  app.listen(0,'127.0.0.1');await once(app,'listening');t.after(async()=>{await new Promise(r=>app.close(r));await app.closeStorage();});
  const r=await fetch('http://127.0.0.1:'+app.address().port+PROBE_PATH,{method:'POST',headers:{'x-dqi-probe-token':'t'.repeat(32)}});
  assert.equal(r.status,404);
});
