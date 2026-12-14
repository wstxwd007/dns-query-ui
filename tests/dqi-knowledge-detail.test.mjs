import assert from 'node:assert/strict';
import {once} from 'node:events';
import test from 'node:test';
import {createAppServer} from '../server.mjs';
import {panelView} from '../src/lib/dqi-knowledge-panel.mjs';

test('Knowledge uses authorized on-demand event identity and stays off the log list lookup path', async t=>{
  const user='qa',password='test',token='local-synthetic';
  const auth='Basic '+Buffer.from(user+':'+password).toString('base64');
  const calls=[];
  for(const enabled of [false,true]){
    const app=createAppServer({configPath:':memory:',logDatabasePath:':memory:',username:user,password,ingestToken:token,
      geoAutoUpdate:false,learningEnabled:false,notificationIntervalMs:0,
      ...(enabled?{knowledgeResearch:{detail:host=>{calls.push(host);return {statements:[]};}}}:{})});
    app.listen(0,'127.0.0.1');
    await once(app,'listening');
    t.after(async()=>{await new Promise(resolve=>app.close(resolve));await app.closeStorage();});
    const base='http://127.0.0.1:'+app.address().port;
    const dns={timestamp:new Date().toISOString(),clientIp:'192.0.2.31',protocol:'Udp',responseCode:'NoError',
      question:{questionName:'proof.example.test',questionType:'A',questionClass:'IN'}};
    const post=(path,body,authorization=auth,extra={})=>fetch(base+path,{method:'POST',
      headers:{'Content-Type':'application/json',...(authorization?{Authorization:authorization}:{}),...extra},body:JSON.stringify(body)});
    const ingest=await post('/api/ingest',{events:[{Timestamp:dns.timestamp,RenderedMessage:JSON.stringify(dns),Properties:{}}]},'Bearer '+token);
    assert.equal((await ingest.json()).accepted,1);
    const list=await(await post('/api/query',{pageSize:10})).json();
    assert.equal(list.knowledgeAvailable,enabled?true:undefined);
    assert.equal(calls.length,0);
    const id=list.rows[0].id;
    assert.equal((await post('/api/knowledge-detail',{id},null)).status,401);
    assert.equal((await post('/api/knowledge-detail',{id},auth,{'Sec-Fetch-Site':'cross-site'})).status,404);
    assert.equal((await post('/api/knowledge-detail',{id,domain:'injected.example.test'})).status,enabled?400:404);
    assert.equal((await post('/api/knowledge-detail',{id})).status,enabled?200:404);
  }
  assert.deepEqual(calls,['proof.example.test']);
});

test('reference projection rejects unsupported, whitespace and unpaired surrogate labels',()=>{
  const settings={enabled:true,expanded:true};
  const row={source:'v2fly',scope:'exact',display_label:'公开记录',raw_label:'service',scope_domain:'proof.example.test',
    source_kind:'list',label_basis:'manual_lexical_translation',line_no:1,snapshot_sha256:'1'.repeat(64),record_sha256:'2'.repeat(64),match_relation:'exact_host'};
  const payload={format:'dqi-knowledge-panel-v1',research_only:true,recognized:false,state:'source_statements_only',generation:1,statements:[row]};
  assert.ok(panelView(payload,settings));
  assert.equal(panelView({...payload,recognized:true},settings),null);
  for(const label of ['   ','\ud800','\u200d']){
    assert.equal(panelView({...payload,statements:[{...row,display_label:label}]},settings),null);
  }
});
