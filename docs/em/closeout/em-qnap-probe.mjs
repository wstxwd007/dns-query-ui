import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
const [phase,name] = process.argv.slice(2);
assert.match(name,/^em-closeout-[a-f0-9]+\.invalid$/);
const database = new DatabaseSync('/data/settings.sqlite',{readOnly:true});
let token,metadata;
try {
  token = database.prepare("SELECT setting_value FROM app_settings WHERE setting_key='ingest_token'").get()?.setting_value;
  metadata = {schema:database.prepare('PRAGMA user_version').get().user_version,
    notes:database.prepare('SELECT count(*) AS n FROM client_notes').get().n,
    exclusions:database.prepare('SELECT count(*) AS n FROM statistic_exclusions').get().n};
} finally {database.close();}
assert.equal(metadata.schema,4111);
async function api(endpoint,body,authorization){
  const response=await fetch('http://127.0.0.1'+endpoint,{
    ...(body ? {method:'POST',body:JSON.stringify(body),
      headers:{'content-type':'application/json',...(authorization?{authorization}:{})}}:{}),
    signal:AbortSignal.timeout(120000)});
  assert.equal(response.status,200, phase+' '+endpoint);
  return response.json();
}
const health=await api('/healthz');
assert.equal(health.schemaVersion,4111);
if(phase!=='j2-rollback'){
  assert.equal(health.buildRevision,'r41128-ca0734cc0219');
  assert.equal(health.uiAssetSha256,'6dba179fba689e6e2be91fdf8d348d4c763e32e50e53a9fe2923fafab4bf2e46');
}
const db=await api('/api/health');
assert.ok(db.total>0);
const marks = {};
if(phase==='em-write'){
  assert.ok(token,'The isolated settings database has no ingest token');
  const current=new Date().toISOString();
  const got=await api('/api/ingest',[{timestamp:current,clientIp:'192.0.2.254',protocol:'Udp',responseType:'Recursive',
    rcode:'NoError',responseRtt:1,question:{questionName:name,questionType:'A',questionClass:'IN'}}],'Bearer '+token);
  assert.equal(got.accepted,1);
}
if(phase!=='initial'){
  const result=await api('/api/query',{domain:name,includeExcluded:true,pageSize:10});
  marks.syntheticRows=result.rows.filter(row=>row.domain===name).length;
  assert.equal(marks.syntheticRows,1);
}
const newest=Date.parse(db.newest),oldest=Date.parse(db.oldest);
assert.ok(Number.isFinite(newest)&&Number.isFinite(oldest)&&newest>=oldest);
const day=86400000;
const windows={};
for(const [label,from,to] of [['recent',newest-day,newest+1],['historical',oldest,oldest+day]]){
  const result=await api('/api/query',{from:new Date(from).toISOString(),to:new Date(to).toISOString(),includeExcluded:true,pageSize:10});
  windows[label]=result.rows.length;
  assert.ok(windows[label]>0);
}
console.log(JSON.stringify({phase,buildRevision:health.buildRevision,uiAssetSha256:health.uiAssetSha256??null,
  storage:db.storage,total:db.total,windows,...marks,...metadata}));
