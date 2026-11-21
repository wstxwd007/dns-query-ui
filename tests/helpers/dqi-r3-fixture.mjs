// Public/documentation-only domains and addresses. Synthetic candidate conflicts are deliberate UI fixtures.
import {behaviorAnalysis,normalizeBehaviorSettings} from '../../behavior-analytics.mjs';
import {overlayBehaviorEvidence} from '../../dqi-behavior-overlay.mjs';
import {normalizeDqiDomain} from '../../dqi-readonly-adapter.mjs';
export async function r3BehaviorFixture(){
  const names=['bilibili.com','jd.com','sdk.example.org','ambiguous.example','unmatched.example','bad name','sub.'+'longlabel'.repeat(6)+'.example.org'];
  const logRows=names.map((qname,i)=>({client_ip:'192.0.2.10',qname,count:100-i,blocked:i===1?5:0,first_seen:'2026-10-30T16:00:00.000Z',last_seen:'2026-10-31T01:00:00.000Z',is_new:true,is_actual_new:true,unique_domains:7,new_domains:7,actual_unique_domains:7,actual_new_domains:7,domain_rank:i+1,new_domain_rank:i+1}));
  let queries=0;
  const base=await behaviorAnalysis({logs:{async all(sql){queries++;
    if(sql.includes('WITH current_domains'))return logRows;
    if(sql.includes('0 AS outside_schedule'))return[{client_ip:'192.0.2.10',total:7000,blocked:50,unique_domains:20,active_days:7,cached:1000,cache_eligible:6000}];
    return[{client_ip:'192.0.2.10',total:679,blocked:5,unique_domains:7,active_days:1,cached:200,cache_eligible:650,failures:2,nxdomain:1,slow:1,outside_schedule:4,outside_schedule_actual:4,outside_schedule_blocked:0}];
  }},settings:normalizeBehaviorSettings({minimumQueries:30,guardian:{enabled:true,watchedCategories:['video'],minimumDomainQueries:3}}),notes:[{clientIp:'192.0.2.10',note:'合成测试终端',guardianEnabled:true}],now:new Date('2026-10-31T02:00:00Z'),window:'24h'});
  const reader={profile:'full',classification_id:'synthetic-r3-ui-fixture',matchBatch:names=>names.map(name=>{
    const domain=normalizeDqiDomain(name),service=domain==='bilibili.com'?'Bilibili':domain==='jd.com'?'Steam':domain?.endsWith('.example.org')?'Bilibili':null;
    return{domain,status:service?'resolved':domain==='ambiguous.example'?'ambiguous':domain?'unmatched':'invalid',primary_service:service,primary_category:'general',purpose:'unknown',associated_services:service?[service]:[],matched_evidence_count:service?1:0};
  })};
  return {base,overlay:overlayBehaviorEvidence(base,reader),queries};
}
