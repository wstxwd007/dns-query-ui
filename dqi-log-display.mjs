/** Display-only extension. No classifier, App usage, scoring or Guardian output. */
import {normalizeDqiDomain} from './dqi-readonly-adapter.mjs';
export const DISPLAY_PREVIEW_FILE='display/identity-preview.json';
const HASH=/^[a-f0-9]{64}$/;
const SLUG=/^[a-z][a-z0-9-]{0,47}$/;
const ID=/^(service|platform):[a-z0-9-]+$/;
const PURPOSE=/^[a-z][a-z0-9-]{0,63}$/;
// Explicit, existing local provider SVGs. This is provider branding, not App attribution.
// Never derive a provider from a hostname, label, or parent brand by string matching.
const PROVIDER_ICONS=Object.freeze({
  'service:apple':'apple','service:google':'google','service:cloudflare-dns':'cloudflare',
  'service:microsoft':'microsoft','platform:microsoft-exchange':'microsoft',
  'platform:microsoft-office':'microsoft','platform:microsoft-sharepoint':'microsoft',
  'platform:microsoft-teams':'microsoft','service:onedrive':'microsoft',
  'platform:android-management':'android','platform:github-api':'github'
});
const PURPOSE_LABELS=Object.freeze({'api':'服务接口','app-validation':'应用验证','authentication':'身份认证','cdn-static':'静态资源 / CDN','certificate-validation':'证书验证','cloud-service':'云服务','cloud-storage':'云存储','collaboration':'协作服务','connectivity-check':'联网检测','content-hosting':'内容托管','developer-platform':'开发者平台','device-activation':'设备激活','device-management':'设备管理','dns-resolution':'DNS 解析','email-protection':'邮件防护','email-service':'邮件服务','monitoring-analytics':'监测分析','office-service':'办公服务','product-website':'产品网站','push-notification':'推送通知','site-resource-dependency':'站点资源依赖','software-update':'软件更新','store-content':'应用商店内容','time-sync':'时间同步'});
const fail=()=>{throw Object.assign(new Error('DQI_DISPLAY_PREVIEW_INVALID'),{code:'DQI_DISPLAY_PREVIEW_INVALID'});};
const text=(s,max=160)=>typeof s==='string'&&s.length>0&&s.length<=max&&s.trim()===s&&!/[\u0000-\u001f\u007f]/u.test(s);
const plain=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,names)=>plain(x)&&Object.keys(x).sort().join(',')===[...names].sort().join(',');
const scopes=p=>JSON.stringify(p?.scopes)===JSON.stringify(['display','icons']);
export function publisherAllowsDisplay(p,now=Date.now()){
  return p?.authenticated===true&&p.expired!==true&&scopes(p)&&p.guardianEligible===false&&p.securityEligible===false&&Date.parse(p.expiresAt)>now;
}
export function compileDisplayPreview(bytes,manifest,reader,expectedSourceId){
  if(!Buffer.isBuffer(bytes)||bytes.length<1||bytes.length>512*1024)fail();
  let doc;try{doc=JSON.parse(bytes.toString('utf8'));}catch{fail();}
  if(!keys(doc,['format','candidate_only','scopes','guardian_authorized','risk_scoring_authorized','blocking_authorized','core_classification_id','app_content_sha256','source_unified_id','claims_sha256','claims','sources','service_display'])||
    doc.format!=='dqi-log-display-preview-v1'||doc.candidate_only!==true||!scopes(doc)||doc.guardian_authorized!==false||doc.risk_scoring_authorized!==false||doc.blocking_authorized!==false||
    doc.core_classification_id!==manifest.core_classification_id||doc.app_content_sha256!==manifest.app_content_sha256||!/^dqi-unified-[a-f0-9]{64}$/.test(doc.source_unified_id)||!HASH.test(doc.claims_sha256)||doc.source_unified_id!==expectedSourceId||
    !plain(doc.sources)||Object.keys(doc.sources).length>128||!Array.isArray(doc.claims)||doc.claims.length<1||doc.claims.length>2000||!plain(doc.service_display)||Object.keys(doc.service_display).length>128)fail();
  const brand=id=>id===null||(typeof id==='string'&&SLUG.test(id)&&!!reader.getApp(id));
  const sources=new Map();
  for(const [id,s] of Object.entries(doc.sources)){
    if(!text(id,100)||!keys(s,['title','url'])||!text(s.title,300)||!text(s.url,2048))fail();
    let u;try{u=new URL(s.url);}catch{fail();}if(u.protocol!=='https:'||u.username||u.password)fail();sources.set(id,s);
  }
  const claims=new Map(),seen=new Set();
  for(const r of doc.claims){
    if(!keys(r,['brand_app_id','dimensions','domain','expires_at','first_seen','label','match_mode','ownership_reviewed','purpose','reference','reviewed_at','role','service_id','source_id','source_version'])||
      typeof r.domain!=='string'||normalizeDqiDomain(r.domain)!==r.domain||!['exact','suffix','subdomains'].includes(r.match_mode)||!ID.test(r.service_id)||!text(r.label)||!PURPOSE.test(r.purpose)||!['shared-infrastructure','service','platform'].includes(r.role)||!brand(r.brand_app_id)||
      (r.role==='shared-infrastructure'&&r.brand_app_id!==null)||r.ownership_reviewed!==false||r.expires_at!==null||r.first_seen!==null||!sources.has(r.source_id)||!text(r.reference,1000)||!/^\d{4}-\d{2}-\d{2}$/.test(r.reviewed_at)||
      (r.source_version!==null&&!text(r.source_version,200)))fail();
    const d=r.dimensions;
    if(!keys(d,['domain_ownership','service_association','service_purpose','app_association','client_usage']))fail();
    for(const [k,state,confidence] of [['domain_ownership','unverified',null],['client_usage','unverified',null],['service_association','documented','high'],['service_purpose','documented','high'],['app_association',r.brand_app_id?'brand_display_only':'unverified',null]]){
      if(!keys(d[k],['state','confidence'])||d[k].state!==state||d[k].confidence!==confidence)fail();
    }
    const id=JSON.stringify([r.domain,r.match_mode,r.service_id]);if(seen.has(id))fail();seen.add(id);
    const row={domain:r.domain,match_mode:r.match_mode,serviceId:r.service_id,label:r.label,purpose:r.purpose,role:r.role,brandAppId:r.brand_app_id};
    if(!claims.has(r.domain))claims.set(r.domain,[]);claims.get(r.domain).push(Object.freeze(row));
  }
  const profile=new Map();
  for(const [id,r] of Object.entries(doc.service_display)){
    if(!keys(r,['baseline_service','brand_app_id','label'])||!text(r.baseline_service)||!text(r.label)||!brand(r.brand_app_id)||id!=='service:'+r.baseline_service.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||profile.has(r.baseline_service))fail();
    profile.set(r.baseline_service,Object.freeze({serviceId:id,label:r.label,brandAppId:r.brand_app_id}));
  }
  return Object.freeze({claims,profile,claimCount:doc.claims.length,matchIndex:indexClaims(claims)});
}
const strength=r=>r.domain.split('.').length*2+Number(r.match_mode==='exact');
const signature=r=>JSON.stringify([r.serviceId,r.label,r.purpose,r.role,r.brandAppId]);
function indexClaims(claims){
  const result=new Map();
  for(const [domain,rows] of claims){
    const entries={};
    function record(scope,row,key){
      const old=entries[scope];
      if(!old) entries[scope]={row,key,ambiguous:false};
      else if(old.key!==key) old.ambiguous=true;
    }
    for(const row of rows){
      const key=signature(row);
      if(row.match_mode==='exact') record('exact',row,key);
      else {
        if(row.match_mode==='suffix') record('suffix',row,key);
        record('children',row,key);
      }
    }
    result.set(domain,entries);
  }
  return result;
}
export function projectLogDisplay(name,core,extension,reader,brandKeys){
  const host=normalizeDqiDomain(name);if(!host||core?.domain!==host||!Array.isArray(core.evidence)||!extension)return null;
  const labels=host.split('.');
  let best, strongest=-1, coreStrength=-1;
  const index=extension.matchIndex??indexClaims(extension.claims);
  for(let i=0;i<labels.length-1;i++){
    const entry=index.get(labels.slice(i).join('.'));
    best=i===0?(entry?.exact??entry?.suffix):entry?.children;
    if(best){
      strongest=(labels.length-i)*2+Number(i===0&&entry.exact!==undefined);
      break;
    }
  }
  for(const row of core.evidence){
    if(row.evidence_kind==='service'&&row.service)coreStrength=Math.max(coreStrength,strength(row));
  }
  let status,label,purpose='unknown',brand=null,role='unknown',providerLogoKey=null;
  if(strongest>=0&&strongest>=coreStrength){
    if(best.ambiguous)return {status:'ambiguous',label:'归属待确认',purposeLabel:'多服务证据',logoKey:null,notUsageEvidence:true};
    ({label,purpose,role,brandAppId:brand}=best.row);status='documented_service';
    providerLogoKey=Object.hasOwn(PROVIDER_ICONS,best.row.serviceId)?PROVIDER_ICONS[best.row.serviceId]:null;
  }else if(core.status==='resolved'){
    const p=extension.profile.get(core.primary_service);label=p?.label||core.primary_service;brand=p?.brandAppId||null;purpose=core.purpose;status='upstream_hint';
  }else if(core.status==='ambiguous')return {status:'ambiguous',label:'归属待确认',purposeLabel:'多服务证据',logoKey:null,notUsageEvidence:true};
  else return null;
  if(!text(label))return null;
  const icon=brand&&role!=='shared-infrastructure'?reader.getApp(brand)?.icon_key:null;
  return {status,label,purposeLabel:Object.hasOwn(PURPOSE_LABELS,purpose)?PURPOSE_LABELS[purpose]:'服务关联',logoKey:icon&&brandKeys.includes(icon)?icon:null,providerLogoKey,notUsageEvidence:true};
}
/** Postprocessing only: original row and classifier remain untouched. */
export function attachLogDisplay(rows,names,results,extension,reader,brandKeys){
  if(results.length!==names.length)throw Error('DQI_DISPLAY_BATCH_INCOMPLETE');
  const matches=new Map(names.map((name,i)=>[name,projectLogDisplay(name,results[i],extension,reader,brandKeys)]));
  return attachLogDisplayMatches(rows,matches);
}

export function attachLogDisplayMatches(rows,matches){
  return rows.map(row=>{
    const d=row.serviceDisplay;
    // Do not supplant explicit local labels, Guardian custom category, or local/reverse DNS.
    if(d?.categorySource==='custom'||d?.source==='custom'||['reverse_dns','local_discovery'].includes(d?.role))return row;
    const p=matches.get(row.domain);if(!p|| (d?.known&&d.source!=='learned'&&p.status!=='documented_service'))return row;
    // Keep documented purpose and icon even when the local service label agrees.
    return {...row,dqiDisplay:p};
  });
}
