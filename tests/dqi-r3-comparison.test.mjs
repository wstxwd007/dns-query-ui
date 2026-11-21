import test from 'node:test';
import assert from 'node:assert/strict';
import {overlayBehaviorEvidence,behaviorEvidenceDomains} from '../dqi-behavior-overlay.mjs';
import {normalizeDqiDomain} from '../dqi-readonly-adapter.mjs';
import {compareDqiAttribution,dqiClientSamples,summarizeDqiSamples,candidateServiceClues} from '../dqi-comparison.mjs';
const legacy=(service,serviceId,known=true,source='builtin')=>({service,serviceId,known,source});
const resolved=primaryService=>({status:'resolved',primaryService});
function strip(value){if(Array.isArray(value))return value.map(strip);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([key])=>!['dqi','dqiOverlay'].includes(key)).map(([key,value])=>[key,strip(value)]));return value;}
test('R3 attribution equivalence is explicit; Chinese/English agree but broad provider or CDN does not imply an App',()=>{
  assert.equal(compareDqiAttribution(resolved('Bilibili'),legacy('哔哩哔哩','bilibili')).state,'agree');
  assert.equal(compareDqiAttribution(resolved('JD'),legacy('京东','jd')).state,'agree');
  assert.equal(compareDqiAttribution(resolved('Tencent Cloud'),legacy('腾讯云','tencent-cloud')).state,'agree');
  assert.equal(compareDqiAttribution(resolved('Tencent'),legacy('微信','wechat')).state,'conflict');
  assert.equal(compareDqiAttribution(resolved('Google'),legacy('YouTube','youtube')).state,'conflict');
  assert.equal(compareDqiAttribution(resolved('Alibaba'),legacy('阿里云 CDN','alibaba-cdn')).state,'conflict');
  assert.equal(compareDqiAttribution(resolved('NetEase'),legacy('未知','',false,'unknown')).state,'candidateOnly');
  assert.equal(compareDqiAttribution(resolved('Tencent'),{known:true,source:'custom',service:'example.org',category:'fraud'}).state,'candidateOnly');
  for(const status of ['ambiguous','unmatched','invalid'])assert.equal(compareDqiAttribution({status,primaryService:null},legacy('原服务','original')).state,status);
});
test('R3 global and per-device quality use the same deduplicated representative set, not duplicate views or DNS query weights',()=>{
  const names=['BILIBILI.COM.','different.example','candidate.example','ambiguous.example','unmatched.example','bad name'];
  const descriptors=[legacy('哔哩哔哩','bilibili'),legacy('YouTube','youtube'),legacy('unknown','',false,'unknown'),legacy('unknown','',false,'unknown'),legacy('unknown','',false,'unknown'),legacy('unknown','',false,'unknown')];
  const services=names.map((domain,i)=>({...descriptors[i],samples:[{domain,count:100-i,actual:80,blocked:20}]}));
  const original={summary:{actual:80,blocked:20},performance:{queryCount:3},clients:[{clientIp:'192.0.2.1',services,serviceGroups:{online:services},newDomains:names.map((domain,i)=>({domain,...descriptors[i],count:100-i})),guardian:{attention:false},scoreBreakdown:{newDomains:0}},{clientIp:'192.0.2.2',services:[{...descriptors[0],samples:[{domain:'bilibili.com',count:500}]}]}]};
  const before=structuredClone(original);let calls=0,inputs;
  const reader={profile:'full',classification_id:'public-synthetic',matchBatch(names){calls++;inputs=names;return names.map(name=>{
    const domain=normalizeDqiDomain(name);const index=names.indexOf(name);
    const service=index===0?'Bilibili':index===1?'Steam':index===2?'Tencent':null;
    return {domain,status:index<3?'resolved':index===3?'ambiguous':index===4?'unmatched':'invalid',primary_service:service,primary_category:'general',purpose:'unknown',associated_services:service?[service]:[],matched_evidence_count:service?1:0};
  });}};
  assert.equal(behaviorEvidenceDomains(original).length,6);
  const out=overlayBehaviorEvidence(original,reader);assert.equal(calls,1);assert.equal(inputs.length,6);assert.deepEqual(original,before);assert.deepEqual(strip(out),original);
  for(const q of [out.dqiOverlay.quality,out.clients[0].dqiOverlay.quality]){
    assert.equal(q.sampledTotal,6);assert.equal(q.resolved,3);assert.equal(q.ambiguous,1);assert.equal(q.unmatched,1);assert.equal(q.invalid,1);
    assert.equal(q.agree,1);assert.equal(q.conflict,1);assert.equal(q.candidateOnly,1);
    assert.equal(q.sampledTotal,q.resolved+q.ambiguous+q.unmatched+q.invalid);assert.equal(q.resolved,q.agree+q.conflict+q.candidateOnly);
  }
  assert.equal(out.dqiOverlay.quality.scopeLevel,'window');assert.equal(out.clients[0].dqiOverlay.quality.scopeLevel,'device');assert.equal(out.clients[1].dqiOverlay.quality.sampledTotal,1);
  const a=out.clients[0];assert.deepEqual(a.services[0].samples[0].dqi,a.serviceGroups.online[0].samples[0].dqi);assert.deepEqual(a.services[0].samples[0].dqi,a.newDomains[0].dqi);
  const rows=dqiClientSamples(a);assert.equal(rows.length,6);assert.equal(rows[0].comparison.state,'candidateOnly');assert.equal(rows[1].comparison.state,'conflict');
  assert.equal(summarizeDqiSamples(rows).sampledTotal,6);assert.equal(candidateServiceClues(rows).reduce((n,s)=>n+s.sampledDomains,0),3);
  assert.equal(a.dqiOverlay.reviewDomains.length,5);assert.equal(a.dqiOverlay.reviewDomains.some(row=>row.domain==='BILIBILI.COM.'),false);
});
test('R3 zero, invalid, ambiguous and over-budget sets never produce a false success denominator',()=>{
  const reader={matchBatch:names=>names.map(()=>({domain:null,status:'invalid',primary_service:null})),profile:'full',classification_id:'fixture'};
  assert.equal(overlayBehaviorEvidence({clients:[]},reader).dqiOverlay.quality.sampledTotal,0);
  const base={clients:[{services:[{known:false,samples:[{domain:'bad name'},{domain:'bad name'}]}]}]};
  const out=overlayBehaviorEvidence(base,reader);assert.equal(out.dqiOverlay.quality.invalid,1);assert.equal(out.dqiOverlay.quality.resolved,0);
  assert.equal(overlayBehaviorEvidence({clients:[{newDomains:[{domain:'one.example'},{domain:'two.example'}]}]},reader,{maxDomains:1}).dqiOverlay.status,'capacity-limited');
});
