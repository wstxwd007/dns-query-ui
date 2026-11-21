import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {diagnoseDqiGitHub,DQI_ARTIFACT_NAMES,DQI_V040_ARTIFACT_NAMES,DQI_V041_ARTIFACT_NAMES} from '../dqi-github-source.mjs';
import {githubSyncFailure} from '../dqi-sync-status.mjs';
const token='github_pat_'+'SYNTHETIC'.repeat(6),repo='example-owner/example-dqi';
const artifact=(name,id=81)=>({id,name,expired:false,created_at:'2026-11-03T00:00:00Z',archive_download_url:`https://api.github.com/repos/${repo}/actions/artifacts/${id}/zip`,workflow_run:{id:42,head_branch:'main'}});
const run={name:'V2Fly candidate database (manual review only)',conclusion:'success',head_branch:'main'};
async function probe(t,{version='0.4.1',profile='full',intercept}={}){
 process.env.DQI_GITHUB_EVIDENCE_PREVIEW='1';t.after(()=>delete process.env.DQI_GITHUB_EVIDENCE_PREVIEW);
 const short=version.replaceAll('.',''),name=({'0.3.3':DQI_ARTIFACT_NAMES,'0.4.0':DQI_V040_ARTIFACT_NAMES,'0.4.1':DQI_V041_ARTIFACT_NAMES})[version][profile];
 const bytes=await readFile(new URL('./fixtures/github-artifacts/'+short+'-'+profile+'.zip',import.meta.url)),calls=[];
 const report=await diagnoseDqiGitHub({repository:repo,dataVersion:version,profile,tokenReader:async()=>token,fetchImpl:async(url,options)=>{
  calls.push({url,options});const override=await intercept?.(url,options);if(override)return override;
  if(url.includes('/actions/artifacts?'))return Response.json({total_count:1,artifacts:[artifact(name)]});
  if(url.includes('/actions/runs/'))return Response.json(run);
  if(url.endsWith('/81/zip'))return new Response(null,{status:302,headers:{location:'https://fixture.blob.core.windows.net/archive?PRIVATE_SIGNED_URL'}});
  if(url.includes('fixture.blob.core.windows.net'))return new Response(bytes);
  throw Error('Unexpected fixture request');
 }});
 return {report,calls,bytes,name};
}
test('GitHub chain validates all six real candidate ZIPs without cache writes or PAT forwarding',async t=>{
 const before=(await readdir(tmpdir())).filter(x=>x.startsWith('dqi-github-diagnose-')).sort();
 const hashes=JSON.parse(await readFile(new URL('./fixtures/github-artifacts/SHA256.json',import.meta.url)));
 for(const version of ['0.3.3','0.4.0','0.4.1'])for(const profile of ['cn-priority','full']){
  const {report,calls,bytes}=await probe(t,{version,profile});assert.equal(report.ok,true,JSON.stringify(report));assert.equal(report.cacheChanged,false);assert.equal(report.signatureVerified,false);assert.equal(calls.length,4);
  const expected=hashes[version.replaceAll('.','')+'-'+profile+'.zip'];assert.equal(createHash('sha256').update(bytes).digest('hex'),expected.sha256);assert.equal(report.classificationId,expected.classification_id);
  assert.deepEqual(report.stages.map(x=>x.stage),['token_read','artifact_list','run_verify','artifact_redirect','download','unpack','validate','complete']);
  for(const c of calls.slice(0,3))assert.equal(c.options.headers.authorization,'Bearer '+token);
  assert.equal(calls[3].options.headers,undefined);assert.equal(calls[3].options.redirect,'error');
  assert.doesNotMatch(JSON.stringify(report),/SYNTHETIC|PRIVATE_SIGNED|archive_download_url|192\.0\.2|\/data|Bearer/);
 }
 assert.deepEqual((await readdir(tmpdir())).filter(x=>x.startsWith('dqi-github-diagnose-')).sort(),before);
});
test('HTTP failures retain actionable reason and actual operation at list, run, redirect and download',async t=>{
 const cases=[[401,{},'AUTH_FAILED'],[403,{},'READ_PERMISSION_DENIED'],[403,{'x-ratelimit-remaining':'0'},'RATE_LIMITED'],[429,{},'RATE_LIMITED'],[404,{},'REPOSITORY_NOT_ACCESSIBLE'],[410,{},'ARTIFACT_EXPIRED'],[503,{},'SERVICE_UNAVAILABLE']];
 for(const [part,operation]of [['artifacts?','artifact_list'],['runs/','run_verify'],['81/zip','artifact_redirect'],['fixture.blob','download']])for(const [status,headers,code]of cases){
  const {report}=await probe(t,{intercept:url=>url.includes(part)?new Response('PRIVATE_ERROR',{status,headers}):null});assert.equal(report.ok,false);assert.equal(report.errorCode,'DQI_GITHUB_'+(operation==='download'&&[401,403,404,410].includes(status)?'DOWNLOAD_UNAVAILABLE':code));assert.equal(report.operation,operation);assert.equal(report.cacheChanged,false);assert.doesNotMatch(JSON.stringify(report),/PRIVATE_ERROR/);
 }
});
test('bounded list pagination finds a second-page reviewed artifact, never trusts Link URLs',async t=>{
 let pages=0;const name=DQI_V041_ARTIFACT_NAMES.full;
 const {report,calls}=await probe(t,{intercept:url=>{if(!url.includes('artifacts?'))return null;pages++;return Response.json({total_count:101,artifacts:pages===1?Array.from({length:100},(_,i)=>({...artifact(name,i+100),expired:true})):[artifact(name)]},{headers:{link:'<https://evil.example/steal>; rel="next"'}});}});
 assert.equal(report.ok,true);assert.equal(pages,2);assert.ok(calls[1].url.endsWith('&page=2'));assert.ok(calls.every(c=>!c.url.includes('evil.example')));
 let bounded=0;const x=await probe(t,{intercept:url=>url.includes('artifacts?')?(bounded++,Response.json({total_count:1000,artifacts:Array.from({length:100},(_,i)=>({...artifact(name,i+100),expired:true}))})):null});assert.equal(x.report.errorCode,'DQI_GITHUB_ARTIFACT_EXPIRED');assert.equal(bounded,3);
});
test('unverified runs, mismatched download IDs, hostile redirects and corrupt ZIPs fail closed',async t=>{
 for(const intercept of[
  url=>url.includes('runs/')?Response.json({...run,head_branch:'feature'}):null,
  url=>url.includes('artifacts?')?Response.json({artifacts:[{...artifact(DQI_V041_ARTIFACT_NAMES.full),archive_download_url:`https://api.github.com/repos/${repo}/actions/artifacts/999/zip`}]}):null,
  url=>url.endsWith('/81/zip')?new Response(null,{status:302,headers:{location:'https://evil.example/steal'}}):null,
  url=>url.includes('fixture.blob')?new Response('broken archive'):null,
 ]){
  const {report}=await probe(t,{intercept});assert.equal(report.ok,false);assert.equal(report.cacheChanged,false);assert.ok(!report.stages.some(x=>x.stage==='complete'));
 }
});
test('TLS, timeout and token failures are sanitized and classified without changing trust',async t=>{
 for(const code of ['CERT_HAS_EXPIRED','UNABLE_TO_VERIFY_LEAF_SIGNATURE','ERR_TLS_CERT_ALTNAME_INVALID']){
  const original=Object.assign(new TypeError('PRIVATE_TOKEN_AND_HOST'),{cause:{code}}),first=githubSyncFailure(original,'artifact_list'),twice=githubSyncFailure(first,first.operation);assert.equal(twice.code,'DQI_GITHUB_TLS_FAILED');assert.equal(twice.stage,'tls');assert.equal(twice.networkCode,code);assert.doesNotMatch(JSON.stringify(twice),/PRIVATE/);
 }
 const {report}=await probe(t,{intercept:()=>{throw Object.assign(new TypeError('SECRET'),{cause:{code:'CERT_HAS_EXPIRED'}});}});assert.equal(report.errorCode,'DQI_GITHUB_TLS_FAILED');assert.equal(report.stage,'tls');
 process.env.DQI_GITHUB_EVIDENCE_PREVIEW='1';t.after(()=>delete process.env.DQI_GITHUB_EVIDENCE_PREVIEW);
 const missing=await diagnoseDqiGitHub({repository:repo,tokenFile:'/data/guaranteed-missing-dqi-test-token'});assert.equal(missing.errorCode,'DQI_GITHUB_TOKEN_MISSING');assert.equal(missing.operation,'token_read');
 delete process.env.DQI_GITHUB_EVIDENCE_PREVIEW;let read=false;const disabled=await diagnoseDqiGitHub({tokenReader:()=>{read=true;}});assert.equal(disabled.errorCode,'DQI_GITHUB_NOT_ENABLED');assert.equal(read,false);
});
