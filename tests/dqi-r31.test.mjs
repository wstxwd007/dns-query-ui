import test from 'node:test';import assert from 'node:assert/strict';
import {readFile,mkdtemp,writeFile,rm,stat}from'node:fs/promises';import {EventEmitter}from'node:events';import {join}from'node:path';
import {openCandidateForIsolatedTest}from'../dqi-readonly-adapter.mjs';
import {syncDqiFromGitHub,DQI_V040_ARTIFACT_NAMES}from'../dqi-github-source.mjs';
import {createLocalValidation,localValidationGate}from'../dqi-local-validation.mjs';
import {evaluateFrozen,compareLocal}from'../tools/dqi-local-compare.mjs';
const fixture=p=>new URL('./fixtures/dqi-v040/'+p,import.meta.url).pathname;
test('R31 >=1000 Python/Node v040 comparisons preserve include origin, roles and exact/suffix boundaries',async()=>{
 const data=JSON.parse(await readFile(new URL('./fixtures/dqi-v040-oracle.json',import.meta.url)));process.env.DQI_ISOLATED_TEST='1';let count=0;
 try{for(const profile of['cn-priority','full']){const reader=openCandidateForIsolatedTest({bundleRoot:fixture(profile),profile,isolated:true,allowUnsignedCandidate:true});
 try{for(const row of data.profiles[profile]){const result=reader.matchBatch([row.input],{asOf:data.asOf,includeEvidence:true})[0];count++;if(row.invalid){assert.equal(result.status,'invalid',row.input);continue;}
 const{evidence,...resolution}=result;assert.deepEqual(resolution,row.result,row.input);const order=e=>e.map(r=>JSON.stringify(Object.fromEntries(Object.entries(r).sort()))).sort();assert.deepEqual(order(evidence),order(row.evidence),row.input);}}finally{reader.close();}}
 assert.equal(count,data.sample_count);assert.ok(count>=1000);
 }finally{delete process.env.DQI_ISOLATED_TEST;}
});
test('R31 artifact_list distinguishes auth, permissions, rate, repository, expiry, service and malformed JSON',async()=>{
 process.env.DQI_GITHUB_EVIDENCE_PREVIEW='1';
 try{for(const[status,headers,code]of[[401,{},'AUTH_FAILED'],[403,{},'READ_PERMISSION_DENIED'],[403,{'x-ratelimit-remaining':'0'},'RATE_LIMITED'],[429,{},'RATE_LIMITED'],[404,{},'REPOSITORY_NOT_ACCESSIBLE'],[410,{},'ARTIFACT_EXPIRED'],[503,{},'SERVICE_UNAVAILABLE']]){
 await assert.rejects(syncDqiFromGitHub({repository:'example-owner/example-dqi',profile:'cn-priority',dataVersion:'0.4.0',tokenReader:async()=>'not-a-real-token',fetchImpl:async(url,options)=>{assert.ok(url.includes(DQI_V040_ARTIFACT_NAMES['cn-priority']));assert.equal(options.redirect,'error');return new Response('{}',{status,headers});}}),e=>e.code==='DQI_GITHUB_'+code&&e.operation==='artifact_list');}
 await assert.rejects(syncDqiFromGitHub({repository:'example-owner/example-dqi',tokenReader:async()=>'fixture',fetchImpl:async()=>new Response('not json')}),e=>e.code==='DQI_GITHUB_API_INVALID');
 await assert.rejects(syncDqiFromGitHub({repository:'example-owner/example-dqi',profile:'cn-priority',dataVersion:'0.3.3',tokenReader:async()=>'fixture',fetchImpl:async()=>Response.json({artifacts:[{name:'dqi-v033-cn-priority-candidate-not-for-production',expired:true}]})}),e=>e.code==='DQI_GITHUB_ARTIFACT_EXPIRED');
 }finally{delete process.env.DQI_GITHUB_EVIDENCE_PREVIEW;}
});
const req=()=>Object.assign(new EventEmitter(),{method:'POST',url:'/api/internal/dqi-local-validation',headers:{host:'127.0.0.1:80','x-dqi-local-token':'a'.repeat(64)},socket:{remoteAddress:'127.0.0.1'}});
test('R31 local gate rejects remote, Origin, forwarded, query, body, weak auth and disabled mode',()=>{
 const config={enabled:true,username:'local',password:'local'};assert.equal(localValidationGate(req(),config),true);
 for(const c of[{enabled:false},{username:''},{password:''}])assert.equal(localValidationGate(req(),{...config,...c}),false);
 for(const change of[{method:'GET'},{socket:{remoteAddress:'192.0.2.1'}},{url:'/api/internal/dqi-local-validation?x=1'},{headers:{host:'example.org'}},{headers:{...req().headers,origin:'http://127.0.0.1'}},{headers:{...req().headers,'x-forwarded-for':'127.0.0.1'}},{headers:{...req().headers,'content-length':'1'}}])assert.equal(localValidationGate(Object.assign(req(),change),config),false);
});
test('R31 one-shot token consumed before existing aggregate projection; frozen weighted comparison and no replay',async t=>{
 const root=await mkdtemp('/tmp/dqi-r31-local-');t.after(()=>rm(root,{recursive:true,force:true}));const tokenFile=join(root,'once');await writeFile(tokenFile,'a'.repeat(64),{mode:0o600});let calls=0;
 const rows=[{normalized_domain:'amap.com',raw_24h:3,raw_7d:7,included_24h:2,included_7d:5},{normalized_domain:'bad name',raw_24h:1,raw_7d:1,included_24h:1,included_7d:1}];
 const controller=createLocalValidation({enabled:true,username:'local',password:'local',tokenFile,getBusy:()=>false,getExclusionFilter:()=>({where:'1=1',params:[],ruleCount:0}),logs:{pending:new Map(),async all(sql,params,scope,options){calls++;assert.match(sql,/FROM all_logs/);assert.doesNotMatch(sql,/client_ip|device|raw_json/);assert.equal(options.timeoutMs,10000);return rows;}}});
 const response=new EventEmitter();response.writableFinished=true;const bad=req();bad.headers['x-dqi-local-token']='b'.repeat(64);await assert.rejects(controller.run(bad,response),e=>e.code==='DQI_LOCAL_TOKEN_INVALID');assert.equal(calls,0);assert.ok(await stat(tokenFile));const value=await controller.run(req(),response);assert.equal(value.local_only,true);assert.equal(value.candidate,'dqi-r31-local-validation-once');assert.equal(calls,1);await assert.rejects(stat(tokenFile));await assert.rejects(controller.run(req(),response),e=>e.code==='DQI_LOCAL_ONCE_CONSUMED');
 const input=join(root,'aggregate.json');await writeFile(input,JSON.stringify(value),{mode:0o600});const output=join(root,'results');
 const bundles=Object.fromEntries(['old','new'].map(v=>[v,Object.fromEntries(['cn-priority','full'].map(p=>[p,new URL('./fixtures/dqi-'+(v==='old'?'v033':'v040')+'/'+p,import.meta.url).pathname]))]));
 const report=await compareLocal({aggregatePath:input,bundles,output,synthetic:true});assert.equal(report.real_qnap_status,'NOT TESTED');const w=report.reports.new_full.windows.included_7d;assert.equal(w.queries,6);assert.equal(w.distribution.invalid.queries,1);assert.equal(w.layers.app.queries,5);assert.equal(w.distribution.resolved.domains,1);assert.equal(w.accuracy,null);assert.doesNotMatch(JSON.stringify(report),/amap\.com|bad name|192\.0\.2/);
 for(const file of['summary.json','private-review.csv','private-human-labels.csv'])assert.equal((await stat(join(output,file))).mode&0o777,0o600);
});
test('R31 primary role weights do not add parent membership and invalid stays in denominator',()=>{
 const rows=[{raw_24h:2,raw_7d:4,included_24h:1,included_7d:3},{raw_24h:1,raw_7d:2,included_24h:1,included_7d:2}].map((r,i)=>({...r,normalized_domain:i?'bad name':'amap.com'}));
 const out=evaluateFrozen(rows,[{status:'resolved',primary_service:'Amap',primary_entity_type:'app',associated_services:['Alibaba','Amap']},{status:'invalid'}]).included_7d;
 assert.equal(out.queries,5);assert.equal(out.layers.app.queries,3);assert.equal(out.distribution.invalid.queries,2);assert.equal(out.coverage_including_ambiguous.weighted_pct,60);
});
test('R31 downloaded v040 ZIP has exactly the reviewed inventory and no implicit extra files',async()=>{
 const{readDqiArtifactZip}=await import('../dqi-github-source.mjs');const{V040_BUNDLE_FILES}=await import('../dqi-readonly-adapter.mjs');const bytes=await readFile(new URL('./fixtures/dqi-v040-artifact.zip',import.meta.url));const files=readDqiArtifactZip(bytes);assert.equal(files.size,V040_BUNDLE_FILES.length+1);assert.ok(files.has('profile/include-overrides.json'));assert.ok(files.has('candidate-input/license-manifest.json'));assert.equal(JSON.parse(files.get('candidate-bundle.json')).profile,'full');assert.throws(()=>readDqiArtifactZip(bytes.subarray(0,50)));
});
test('R31 local distinct coverage merges trailing-dot equivalents while preserving exact query weights',()=>{
 const rows=['JD.COM','jd.com.'].map(normalized_domain=>({normalized_domain,raw_24h:2,raw_7d:3,included_24h:1,included_7d:2}));const out=evaluateFrozen(rows,rows.map(()=>({status:'resolved',primary_service:'JD',primary_entity_type:'app'}))).included_7d;
 assert.equal(out.unique_domains,1);assert.equal(out.input_qname_groups,2);assert.equal(out.queries,4);assert.equal(out.layers.app.domains,1);assert.equal(out.layers.app.queries,4);
});

test('R31 actual server keeps local export invisible by default and uses real Basic Auth when opted in',async t=>{
 const{createAppServer}=await import('../server.mjs');const{once}=await import('node:events');const previous=process.env.DQI_LOCAL_VALIDATION;
 t.after(()=>{if(previous===undefined)delete process.env.DQI_LOCAL_VALIDATION;else process.env.DQI_LOCAL_VALIDATION=previous;});
 for(const enabled of[false,true]){process.env.DQI_LOCAL_VALIDATION=enabled?'1':'0';const app=createAppServer({configPath:':memory:',logDatabasePath:':memory:',username:'local',password:'private',learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false});
 app.listen(0,'127.0.0.1');await once(app,'listening');try{const url='http://127.0.0.1:'+app.address().port+'/api/internal/dqi-local-validation';assert.equal((await fetch(url,{method:'POST'})).status,enabled?401:404);assert.equal((await fetch(url)).status,404);const out=await fetch(url,{method:'POST',headers:{authorization:'Basic '+Buffer.from('local:private').toString('base64'),origin:'http://127.0.0.1'}});assert.equal(out.status,404);}finally{await new Promise(r=>app.close(r));await app.closeStorage();}}
});

test('R31 offline verifier needs no fake isolation flags and cannot enable a trusted classifier',async()=>{
 const{openCandidateForOfflineValidation}=await import('../dqi-readonly-adapter.mjs');const previous=process.env.DQI_ISOLATED_TEST;delete process.env.DQI_ISOLATED_TEST;
 try{assert.throws(()=>openCandidateForIsolatedTest({bundleRoot:fixture('full'),profile:'full'}),e=>e.code==='DQI_PRODUCTION_REJECTED');const reader=openCandidateForOfflineValidation({bundleRoot:fixture('full'),profile:'full'});try{assert.equal(reader.metadata.signed,false);assert.equal(reader.metadata.authenticated,false);assert.equal(reader.matchBatch(['amap.com'])[0].primary_service,'Amap');assert.equal(reader.enable,undefined);}finally{reader.close();}}finally{if(previous!==undefined)process.env.DQI_ISOLATED_TEST=previous;}
});
