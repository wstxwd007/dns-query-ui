import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {openCandidateForOfflineValidation} from '../dqi-readonly-adapter.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync,cpSync,appendFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {normalizeDqiDomain,resolveDqiEvidence,openCandidateForIsolatedTest} from '../dqi-readonly-adapter.mjs';

const taxonomy={parents:{'Cloud':'Provider','Game':'Provider'},taxonomy_sha256:'fixture'};
const e=(service,domain='example.com',match_mode='exact',category='platform',purpose='unknown')=>({
  evidence_kind:'service', service,domain,match_mode,category,purpose
});
test('indexed direct matches preserve SQL ordering, suffix inheritance and evidence isolation', t => {
  const bundleRoot = fileURLToPath(new URL('./fixtures/dqi-v033/full',import.meta.url));
  const reader = openCandidateForOfflineValidation({bundleRoot,profile:'full'});
  t.after(() => reader.close());
  const db = new DatabaseSync(join(bundleRoot,'candidate-db','intelligence.sqlite'),{readOnly:true});
  t.after(() => db.close());
  const names = db.prepare('SELECT DISTINCT domain FROM indicators ORDER BY domain LIMIT 500').all().map(r=>r.domain);
  const inputs = names.slice(0,30).flatMap(name=>[name,'child.'+name]);
  const opts = {asOf:'2026-12-19',includeEvidence:true};
  const expected = reader.matchBatch(inputs,opts);
  reader.matchBatch(names,opts);
  const actual = reader.matchBatch(inputs,opts);
  assert.deepEqual(actual,expected);
  actual[0].evidence[0].purpose = 'changed';
  assert.deepEqual(reader.matchBatch(inputs,opts),expected);
  assert.deepEqual(reader.matchBatch(inputs,{asOf:opts.asOf}),expected.map(({evidence,...rest})=>rest));
});

test('hostname normalized conservatively',()=>{
  assert.equal(normalizeDqiDomain('JD.COM.'),'jd.com');
  assert.equal(normalizeDqiDomain('www.jd.com.'),'www.jd.com');
  assert.equal(normalizeDqiDomain('例子.中国'),'xn--fsqu00a.xn--fiqs8s');
  for(const invalid of ['https://jd.com','a/b.com','192.0.2.1','localhost','a..com','a@b.com','x .com'])assert.equal(normalizeDqiDomain(invalid),null);
});
test('unmatched domain is not risky and purpose unknown',()=>{
  const r=resolveDqiEvidence('unknown.example.com',[],taxonomy);
  assert.equal(r.status,'unmatched');assert.equal(r.primary_service,null);assert.equal(r.purpose,'unknown');
});
test('hierarchy resolves deepest strongest service',()=>{
  const rows=[e('Provider'),e('Game')];
  const r=resolveDqiEvidence('example.com',rows,taxonomy);
  assert.equal(r.status,'resolved');assert.equal(r.primary_service,'Game');assert.deepEqual(r.associated_services,['Game','Provider']);
});
test('sibling service evidence is ambiguous',()=>{
  const r=resolveDqiEvidence('example.com',[e('Cloud'),e('Game')],taxonomy);
  assert.equal(r.status,'ambiguous');assert.equal(r.primary_service,null);
});
test('stronger exact or longer suffix wins',()=>{
  let r=resolveDqiEvidence('sub.example.com',[e('Cloud','sub.example.com'),e('Provider','example.com','suffix')],taxonomy);
  assert.equal(r.primary_service,'Cloud');
  r=resolveDqiEvidence('example.com',[e('Cloud','example.com','suffix'),e('Game','example.com','exact')],taxonomy);
  assert.equal(r.primary_service,'Game');
});
test('purpose is never inherited from suffix parent',()=>{
  const r=resolveDqiEvidence('www.example.com',[e('Provider','example.com','suffix','platform','streaming')],taxonomy);
  assert.equal(r.status,'resolved');assert.equal(r.purpose,'unknown');
});
test('external service evidence never causes threat classification',()=>{
  const threat={evidence_kind:'threat',domain:'example.com',match_mode:'exact',category:'malware',service:''};
  const r=resolveDqiEvidence('example.com',[e('Provider'),threat],taxonomy);
  assert.equal(r.status,'resolved');assert.equal(r.threat_evidence_count,1);
  assert.equal(r.primary_category,'platform');
});
test('ordinary call cannot load candidate data',()=>{
  assert.throws(()=>openCandidateForIsolatedTest({bundleRoot:'/tmp',profile:'cn-priority'}),/DQI_PRODUCTION_REJECTED/);
});
const cn=new URL('./fixtures/dqi-v033/cn-priority',import.meta.url).pathname,full=new URL('./fixtures/dqi-v033/full',import.meta.url).pathname;
if(cn&&full){
  test('approved candidate bundles open read-only in explicit isolated mode',()=>{
    process.env.DQI_ISOLATED_TEST='1';
    for(const [root,profile] of [[cn,'cn-priority'],[full,'full']]){
      const reader=openCandidateForIsolatedTest({bundleRoot:root,profile,isolated:true,allowUnsignedCandidate:true});
      const results=reader.matchBatch(['jd.com','www.jd.com','meituan.com','youtube.com','weixin.qq.com','alipay.com']);
      assert.equal(results[0].primary_service,'JD');
      assert.equal(results[1].status,'unmatched');
      assert.equal(results[2].primary_service,'Meituan');
      assert.equal(results[3].status,profile==='full'?'resolved':'unmatched');
      assert.equal(results[4].purpose,'unknown');
      assert.equal(results[5].purpose,'unknown');
      assert.throws(()=>reader.matchBatch(Array(501).fill('jd.com')),/DQI_BATCH_LIMIT/);
      reader.close();assert.throws(()=>reader.matchBatch(['jd.com']),/DQI_CLOSED/);
    }
    delete process.env.DQI_ISOLATED_TEST;
  });
  test('tampered candidate is rejected before opening DB',()=>{
    process.env.DQI_ISOLATED_TEST='1';
    const root=mkdtempSync(join(tmpdir(),'dqi-readonly-tamper-'));
    try {
      cpSync(cn,root,{recursive:true});
      appendFileSync(join(root,'profile/service-hierarchy.json'),' ');
      assert.throws(()=>openCandidateForIsolatedTest({bundleRoot:root,profile:'cn-priority',isolated:true,allowUnsignedCandidate:true}),/DQI_BUNDLE_HASH_MISMATCH/);
    } finally {rmSync(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;}
  });
} else {
  test('real-v0.3.3-candidate integration requires DQI_TEST_CN_ROOT and DQI_TEST_FULL_ROOT', {skip:true},()=>{});
}

import {overlayBehaviorEvidence} from '../dqi-behavior-overlay.mjs';
test('behavior evidence overlay does not change risk, guardian, statistical totals or source payload',()=>{
  const payload={summary:{totalClients:1,high:0},coverage:{actual:19,actualCoverage:0.5},
    clients:[{clientIp:'192.0.2.3',score:12,guardian:{attention:false,actualRiskRequests:0},
      current:{actual:19,total:25},
      services:[{service:'未知',samples:[{domain:'jd.com',count:8}]}],
      serviceGroups:{unknown:[{service:'未知',samples:[{domain:'jd.com',count:8}]}]},
      newDomains:[{domain:'jd.com',count:8}]}]};
  const snapshot=structuredClone(payload);
  const reader={profile:'cn-priority',classification_id:'test-id',matchBatch:names=>names.map(()=>({status:'resolved',primary_service:'JD',primary_category:'commerce-service',purpose:'unknown',associated_services:['JD']}))};
  const out=overlayBehaviorEvidence(payload,reader);
  assert.deepEqual(payload,snapshot);
  assert.deepEqual(out.summary,payload.summary);
  assert.deepEqual(out.coverage,payload.coverage);
  assert.deepEqual(out.clients[0].current,payload.clients[0].current);
  assert.deepEqual(out.clients[0].guardian,payload.clients[0].guardian);
  assert.equal(out.clients[0].score,12);
  assert.equal(out.clients[0].services[0].samples[0].dqi.primaryService,'JD');
  assert.equal(out.clients[0].newDomains[0].dqi.purpose,'unknown');
  assert.equal(out.dqiOverlay.enrichedDomains,1);
});
test('behavior overlay refuses partial interpretation when capacity exceeded',()=>{
  const reader={matchBatch(){throw new Error('should not call');}};
  const payload={clients:[{services:[],newDomains:[{domain:'a.com'},{domain:'b.com'}]}]};
  const out=overlayBehaviorEvidence(payload,reader,{maxDomains:1});
  assert.equal(out.dqiOverlay.status,'capacity-limited');
  assert.equal(out.clients[0].newDomains[0].dqi,undefined);
});
