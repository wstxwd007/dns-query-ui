// Offline comparison only. Input and all domain-bearing review files stay on NAS.
import {readFile,writeFile,mkdir,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {openCandidateForOfflineValidation,normalizeDqiDomain} from '../dqi-readonly-adapter.mjs';
import{validateIndependentLabels,scoreIndependentLabels}from'../dqi-local-labels.mjs';
import {validateAggregate} from '../dqi-coverage-export.mjs';
import {describeDomain} from '../domain-intelligence.mjs';
import {compareDqiAttribution} from '../dqi-comparison.mjs';
const keys=['raw_24h','raw_7d','included_24h','included_7d'];
const empty=()=>Object.fromEntries(['resolved','ambiguous','unmatched','invalid'].map(k=>[k,{domains:0,queries:0}]));
const percentage=(n,d)=>d?Math.round(n/d*10000)/100:null;
export function evaluateFrozen(rows,results){
  return Object.fromEntries(keys.map(key=>{
    const distribution=empty(),layers={},agreement={agree:0,conflict:0,candidateOnly:0},domainAgreement={agree:0,conflict:0,candidateOnly:0},groups=new Map();let total=0,inputGroups=0;
    rows.forEach((row,i)=>{const n=row[key];if(!n)return;inputGroups++;const normalized=normalizeDqiDomain(row.normalized_domain),groupKey=normalized?'valid:'+normalized:'invalid:'+row.normalized_domain;
      const existing=groups.get(groupKey),r=results[i];
      if(existing){if(existing.result.status!==r.status||existing.result.primary_service!==r.primary_service)throw Error('inconsistent canonical resolution');existing.queries+=n;}
      else groups.set(groupKey,{result:r,queries:n,domain:row.normalized_domain});
    });
    for(const {result:r,queries:n,domain}of groups.values()){
      total+=n;distribution[r.status].domains++;distribution[r.status].queries+=n;
      if(r.status==='resolved'){const role=r.primary_entity_type||'unlayered';layers[role]??={domains:0,queries:0};layers[role].domains++;layers[role].queries+=n;
        const state=compareDqiAttribution({status:r.status,primaryService:r.primary_service},describeDomain(domain)).state;if(state in agreement){agreement[state]+=n;domainAgreement[state]++;}
      }
    }
    const layerGroups=Object.fromEntries(['app_specific','provider_only','infrastructure','advertising_telemetry','service','unlayered'].map(k=>[k,{domains:0,queries:0}]));
    for(const[role,counts]of Object.entries(layers)){const key=role==='app'?'app_specific':role==='provider'?'provider_only':['cdn','cloud','dns','system-update'].includes(role)?'infrastructure':['advertising','analytics','telemetry'].includes(role)?'advertising_telemetry':role==='service'?'service':'unlayered';layerGroups[key].domains+=counts.domains;layerGroups[key].queries+=counts.queries;}
    const unique=groups.size;
    const matched=distribution.resolved.queries+distribution.ambiguous.queries,matchedUnique=distribution.resolved.domains+distribution.ambiguous.domains;
    return[key,{unique_domains:unique,input_qname_groups:inputGroups,normalization:'DQI canonical valid names; invalid raw groups retained separately',queries:total,distribution,layers,layer_groups:layerGroups,existing_builtin_query_comparison:agreement,existing_builtin_domain_comparison:domainAgreement,coverage_including_ambiguous:{distinct_pct:percentage(matchedUnique,unique),weighted_pct:percentage(matched,total)},unique_resolution_only:{distinct_pct:percentage(distribution.resolved.domains,unique),weighted_pct:percentage(distribution.resolved.queries,total)},accuracy:null}];
  }));
}
const csvCell=x=>'"'+String(x??'').replaceAll('"','""')+'"';
export async function compareLocal({aggregatePath,bundles,output,synthetic=false,labelsPath=null}){
  const info=await lstat(aggregatePath);if(!info.isFile()||info.isSymbolicLink()||info.nlink!==1||info.size>32*1024*1024||(info.mode&0o077))throw Error('private regular aggregate required');
  const bytes=await readFile(aggregatePath);if(bytes.length>32*1024*1024)throw Error('aggregate input too large');const aggregate=JSON.parse(bytes);
  if(!aggregate.complete||aggregate.format!=='dqi-qnap-aggregate-v2')throw Error('incomplete aggregate');
  const checked=validateAggregate(aggregate.rows);if(JSON.stringify(checked.totals)!==JSON.stringify(aggregate.totals))throw Error('aggregate totals mismatch');
  await mkdir(output,{mode:0o700});if(await realpath(output)!==resolve(output)||((await lstat(output)).mode&0o077))throw Error('private output directory required');
  // Explicit read-only verifier; never impersonates the isolated HTTP probe or changes server flags.
  {
    let labels=null;if(labelsPath){const st=await lstat(labelsPath);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16*1024*1024||(st.mode&0o077))throw Error('private labels required');if(synthetic)throw Error('synthetic evaluation cannot claim independent human precision');labels=validateIndependentLabels(JSON.parse(await readFile(labelsPath,'utf8')));}
    const names=checked.rows.map(r=>r.normalized_domain),reports={},review=[],oldResults={};
    for(const version of ['old','new'])for(const profile of ['cn-priority','full']){
      const root=resolve(bundles[version][profile]),started=performance.now();let reader;
      try{reader=openCandidateForOfflineValidation({bundleRoot:root,profile});const loaded=performance.now();const results=[];
        for(let i=0;i<names.length;i+=500)results.push(...reader.matchBatch(names.slice(i,i+500),{asOf:aggregate.window.end.slice(0,10)}));
        if(version==='old')oldResults[profile]=results;
        reports[version+'_'+profile]={classification_id:reader.classification_id,load_ms:loaded-started,match_ms:performance.now()-loaded,rss_bytes:process.memoryUsage().rss,database_version:reader.metadata.databaseVersion,sqlite_bytes:(await lstat(join(root,'candidate-db/intelligence.sqlite'))).size,windows:evaluateFrozen(checked.rows,results),human_holdout:labels?scoreIndependentLabels(labels,names,results,version==='new'?oldResults[profile]:null):{status:'NOT TESTED',precision_pct:null,false_positive_pct:null,new_rule_misassignment_pct:null}};
        results.forEach((r,i)=>{const comparison=compareDqiAttribution({status:r.status,primaryService:r.primary_service},describeDomain(names[i]));if(r.status!=='resolved'||comparison.state==='conflict')review.push({version,profile,domain:names[i],included_7d:checked.rows[i].included_7d,status:r.status,candidate:r.primary_service||'',entity_type:r.primary_entity_type||'unlayered',builtin:comparison.builtinService,review_reason:comparison.state});});
      }finally{reader?.close();}
    }
    const report={format:'dqi-r32-frozen-comparison-v1',generated_at:new Date().toISOString(),input_sha256:createHash('sha256').update(bytes).digest('hex'),input_scope:synthetic?'SYNTHETIC':'NAS-local aggregate; environment must be confirmed by operator',real_qnap_status:synthetic?'NOT TESTED':'NOT TESTED until operator signs environment/measurement record',source_window:aggregate.window,exclusions:aggregate.exclusions,reports,independent_precision:labels?{status:'OPERATOR_LABELS_SUPPLIED',scope:'See per-profile labelled subset; no automatic PASS'}:{status:'NOT TESTED',value:null,reason:'Requires independent human-labelled observations; rule self-resolution is not accuracy'},limitations:'Coverage denominator includes invalid inputs explicitly. Counts are DNS requests after/before statistics exclusions, NOT actual=total-blocked. Layers form one primary attribution per query; parent associations do not add weights. Domain review files are private and must not be uploaded.'};
    await writeFile(join(output,'summary.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
    review.sort((a,b)=>b.included_7d-a.included_7d);const top=review.slice(0,500),columns=['version','profile','domain','included_7d','status','candidate','entity_type','builtin','review_reason'];
    await writeFile(join(output,'private-review.csv'),[columns.map(csvCell).join(','),...top.map(r=>columns.map(k=>csvCell(r[k])).join(','))].join('\n')+'\n',{flag:'wx',mode:0o600});
    await writeFile(join(output,'private-human-labels.csv'),'domain,expected_service,expected_entity_type,expected_status,reviewer,source_reference,reviewed_at,independent_of_rules\n'+[...new Set(top.map(r=>r.domain))].map(d=>csvCell(d)+',,,,,,,').join('\n')+'\n',{flag:'wx',mode:0o600});
    await writeFile(join(output,'private-human-labels.json'),JSON.stringify({format:'dqi-independent-holdout-v1',independent_holdout:false,source_assisted:null,synthetic:false,rows:[...new Set(top.map(r=>r.domain))].map(domain=>({domain,expected_status:null,expected_service:null,expected_entity_type:null,reviewer:'',source_reference:'',reviewed_at:''}))},null,2)+'\n',{flag:'wx',mode:0o600});
    return report;
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{const config=JSON.parse(await readFile(process.argv[2],'utf8'));await compareLocal(config);console.log('Local comparison complete. Keep all files on NAS; independent precision remains NOT TESTED.');}catch{console.error('Local comparison failed; check private config, aggregate completeness, pinned bundles and output path.');process.exitCode=1;}
}
