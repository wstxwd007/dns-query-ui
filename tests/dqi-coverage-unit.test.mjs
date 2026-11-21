import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAggregateQuery,exportAggregate,isLoopback} from '../dqi-coverage-export.mjs';

test('parameter ordering and 7d/24h boundaries', () => {
  const f={where:'NOT (qname = ? OR client_ip = ?)', params:['ignore.test','192.0.2.1'],ruleCount:2};
  const q=buildAggregateQuery(f,'start24','start7','end');
  assert.deepEqual(q.params,['start24','start24','ignore.test','192.0.2.1',
    'ignore.test','192.0.2.1','start7','end',50001]);
  assert.equal((q.sql.match(/FROM all_logs/g)||[]).length,1);
});

test('zero exclusions and local endpoint guard', () => {
  const q=buildAggregateQuery({where:'1 = 1',params:[],ruleCount:0},'a','b','c');
  assert.deepEqual(q.params,['a','a','b','c',50001]);
  assert.equal(isLoopback('::ffff:127.0.0.1'),true);
  assert.equal(isLoopback('10.0.0.3'),false);
  assert.equal(isLoopback('192.168.11.1'),false);
});

test('single query, matching totals and no domains in metadata', async () => {
  let invoked=0;
  const res=await exportAggregate({logs:{all:async (sql, params)=>{
    invoked++;
    assert.match(sql,/included_7d/);
    assert.equal(params.length,7);
    return [{normalized_domain:'www.example.com',raw_24h:4,raw_7d:10,
      included_24h:3,included_7d:8}];
  }},exclusionFilter:{where:'qtype <> ?',params:['PTR'],ruleCount:1},now:new Date('2026-10-30T04:00:00.000Z')});
  assert.equal(invoked,1);
  assert.equal(res.totals.included_7d,8);
  assert.equal(res.complete,true);
  assert.equal(res.rows.length,1);
  assert.equal(res.window.start7,'2026-10-23T04:00:00.000Z');
});

test('bounded export rejects truncated results', async()=>{
  await assert.rejects(()=>exportAggregate({logs:{all:async()=>[
    {normalized_domain:'a.com',raw_24h:1,raw_7d:1,included_24h:1,included_7d:1},
    {normalized_domain:'b.com',raw_24h:1,raw_7d:1,included_24h:1,included_7d:1}
  ]},exclusionFilter:{where:'1 = 1',params:[],ruleCount:0},maxDomains:1}),
  e => e.code === "DQI_DOMAIN_CAP");
});

test('invalid aggregates cause failure', async()=>{
  await assert.rejects(()=>exportAggregate({logs:{all:async()=>[
    {normalized_domain:'bad.example',raw_24h:3,raw_7d:2,included_24h:0,included_7d:0}
  ]},exclusionFilter:{where:'1=1',params:[],ruleCount:0}}),e => e.code === "DQI_INCONSISTENT");
});
