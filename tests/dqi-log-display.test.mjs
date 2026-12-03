import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {compileDisplayPreview,projectLogDisplay,publisherAllowsDisplay,attachLogDisplay,DISPLAY_PREVIEW_FILE} from '../dqi-log-display.mjs';
import {verifyUnifiedDirectory,createUnifiedCandidateManager} from '../dqi-unified-source.mjs';
import {readDqiArtifactZip} from '../dqi-github-source.mjs';
import {CHANNEL_ASSET,CONTENT_INDEX,channelMessage,verifyChannel} from '../dqi-publisher-channel.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const manifest={core_classification_id:'core',app_content_sha256:'apps'};
const reader={getApp:id=>id==='youtube'?{icon_key:'youtube'}:null};
const row={brand_app_id:'youtube',dimensions:{domain_ownership:{state:'unverified',confidence:null},client_usage:{state:'unverified',confidence:null},app_association:{state:'brand_display_only',confidence:null},service_association:{state:'documented',confidence:'high'},service_purpose:{state:'documented',confidence:'high'}},domain:'example.com',expires_at:null,first_seen:null,label:'示例平台',match_mode:'subdomains',ownership_reviewed:false,purpose:'api',reference:'example',reviewed_at:'2026-12-03',role:'platform',service_id:'platform:example',source_id:'s',source_version:null};
const doc={format:'dqi-log-display-preview-v1',candidate_only:true,scopes:['display','icons'],guardian_authorized:false,risk_scoring_authorized:false,blocking_authorized:false,...manifest,source_unified_id:'dqi-unified-'+'0'.repeat(64),claims_sha256:'1'.repeat(64),claims:[row],sources:{s:{title:'test',url:'https://example.com/'}},service_display:{'service:youtube':{baseline_service:'YouTube',label:'YouTube',brand_app_id:'youtube'}}};
const compile=d=>compileDisplayPreview(Buffer.from(JSON.stringify(d)),manifest,reader,doc.source_unified_id);
const core=(domain,overrides={})=>({domain,status:'unmatched',evidence:[],...overrides});
test('claim matching, exact/suffix boundary, stronger core, ambiguous, shared, and no usage inference',()=>{
 const ext=compile(doc),get=(d,c=core(d),e=ext)=>projectLogDisplay(d,c,e,reader,['youtube']);
 assert.equal(get('a.example.com').logoKey,'youtube');assert.equal(get('a.example.com').notUsageEvidence,true);
 assert.equal(get('example.com'),null);assert.equal(get('example.com.evil.test'),null);
 assert.equal(get('a.example.com',core('a.example.com',{status:'resolved',primary_service:'YouTube',purpose:'unknown',evidence:[{domain:'a.example.com',match_mode:'exact',evidence_kind:'service',service:'YouTube'}]})).status,'upstream_hint');
 const conflict=compile({...doc,claims:[row,{...row,service_id:'platform:other',label:'other'}]});assert.equal(get('a.example.com',core('a.example.com'),conflict).status,'ambiguous');
 const shared=compile({...doc,claims:[{...row,role:'shared-infrastructure',brand_app_id:null,dimensions:{...row.dimensions,app_association:{state:'unverified',confidence:null}}}]});assert.equal(get('a.example.com',core('a.example.com'),shared).logoKey,null);
 assert.equal(projectLogDisplay('a.example.com',core('a.example.com'),ext,reader,[]).logoKey,null);
});
test('rejects altered scope, source, brand, inferred usage, and binding',()=>{
 for(const d of [{...doc,guardian_authorized:true},{...doc,scopes:['display','icons','guardian']},{...doc,app_content_sha256:'bad'},{...doc,source_unified_id:'dqi-unified-'+'a'.repeat(64)},{...doc,claims:[{...row,role:'shared-infrastructure'}]},{...doc,claims:[{...row,brand_app_id:'missing'}]},{...doc,claims:[{...row,ownership_reviewed:true}]},{...doc,claims:[{...row,source_id:'missing'}]},{...doc,claims:[{...row,dimensions:{...row.dimensions,client_usage:{state:'documented',confidence:'high'}}}]}])assert.throws(()=>compile(d),/DQI_DISPLAY_PREVIEW_INVALID/);
});
test('signed exact display scope and expiry; local classifier, count, policy and raw rows unchanged',()=>{
 const p={authenticated:true,guardianEligible:false,securityEligible:false,scopes:['display','icons'],expiresAt:new Date(Date.now()+60000).toISOString()};
 assert.equal(publisherAllowsDisplay(p),true);for(const x of [{...p,authenticated:false},{...p,expired:true},{...p,expiresAt:'2000-01-01'},{...p,securityEligible:true}])assert.equal(publisherAllowsDisplay(x),false);
 const a={domain:'a.example.com',serviceDisplay:{known:false},blocked:true,count:3},b={...a,serviceDisplay:{known:true,categorySource:'custom'}},c={...a,serviceDisplay:{role:'reverse_dns'}};
 const result=attachLogDisplay([a,b,c],[a.domain],[core(a.domain)],compile(doc),reader,['youtube']);
 assert.equal(result[0].dqiDisplay.logoKey,'youtube');assert.equal(result[0].serviceDisplay,a.serviceDisplay);assert.equal(result[0].blocked,true);assert.equal(result[0].count,3);assert.equal(result[1],b);assert.equal(result[2],c);assert.equal('dqiDisplay' in a,false);
});
test('documented provider icon is separate from App brand and preserved for equal local labels',()=>{
 const shared={...row,service_id:'service:apple',label:'Apple',role:'shared-infrastructure',brand_app_id:null,dimensions:{...row.dimensions,app_association:{state:'unverified',confidence:null}}};
 const ext=compile({...doc,claims:[shared]});
 const a={domain:'a.example.com',serviceDisplay:{known:true,service:'Apple',source:'builtin'},count:4};
 const [output]=attachLogDisplay([a],[a.domain],[core(a.domain)],ext,reader,['youtube']);
 assert.equal(output.dqiDisplay.providerLogoKey,'apple');assert.equal(output.dqiDisplay.logoKey,null);
 assert.equal(output.serviceDisplay,a.serviceDisplay);assert.equal(output.count,4);assert.equal(a.dqiDisplay,undefined);
 const other=compile({...doc,claims:[{...shared,service_id:'service:unmapped'}]});
 assert.equal(projectLogDisplay(a.domain,core(a.domain),other,reader,[]).providerLogoKey,null);
 const conflict=compile({...doc,claims:[shared,{...shared,service_id:'service:google'}]});
 assert.equal(projectLogDisplay(a.domain,core(a.domain),conflict,reader,[]).providerLogoKey,undefined);
});
const real=process.env.DQI_JOINT_PREVIEW_ZIP;
test('real candidate: temporary Ed25519 channel, old release compatibility, tamper rejection and manager log projection',{skip:!real},async()=>{
 const zip=readFileSync(real),files=readDqiArtifactZip(zip,{unified:true});
 const m=JSON.parse(files.get('unified-manifest.json'));
 const indexBytes=readFileSync(join(dirname(real),'dqi-unified-full-index.json'));
 const index=JSON.parse(indexBytes);const {publicKey,privateKey}=generateKeyPairSync('ed25519');
 const trust={format:'dqi-publisher-trust-v1',minimum_sequence:1,keys:[{id:'joint-qa-only',public_key:publicKey.export({type:'spki',format:'pem'})}]};
 const now=Date.now();const doc={format:'dqi-publisher-channel-v1',repository:'wstxwd007/dns-query-intelligence',key_id:'joint-qa-only',sequence:1,issued_at:new Date(now-1000).toISOString(),expires_at:new Date(now+3600000).toISOString(),release_tag:index.tag,asset:index.asset,asset_sha256:hash(zip),index:CONTENT_INDEX,index_sha256:hash(indexBytes),unified_id:m.unified_id,scopes:['display','icons'],candidate_only:true,guardian_authorized:false,risk_scoring_authorized:false};
 const channel={...doc,signature:sign(null,channelMessage(doc),privateKey).toString('base64')};const channelBytes=Buffer.from(JSON.stringify(channel));
 const root=await mkdtemp(join(tmpdir(),'dqi-joint-qa-'));const trustFile=join(root,'trust.json'),stage=join(root,'stage');
 const oldEnv=process.env.NODE_ENV,oldFlag=process.env.DQI_TEST_UNIFIED_PREVIEW;
 process.env.NODE_ENV='test';process.env.DQI_TEST_UNIFIED_PREVIEW='1';
 let manager;
 try{
  await writeFile(trustFile,JSON.stringify(trust));
  for(const [n,b] of files){const p=join(stage,n);await mkdir(dirname(p),{recursive:true});await writeFile(p,b);}
  await assert.rejects(verifyUnifiedDirectory(stage,{trustFile:join(root,'missing.json')}),/DQI_DISPLAY_PREVIEW_UNTRUSTED/);
  await writeFile(join(stage,CHANNEL_ASSET),channelBytes);await writeFile(join(stage,CONTENT_INDEX),indexBytes);
  const verified=await verifyUnifiedDirectory(stage,{trustFile});
  assert.equal(verified.metadata.displayPreviewClaimCount,96);assert.equal(verified.metadata.coreRecordCount,4310);assert.equal(verified.metadata.appCatalog.appCount,102);
  const names=['mesu.apple.com','foo.push.apple.com','push.apple.com','www.bilibili.com','alicdn.com','alicdn.com.evil.test','api.steampowered.com','kousuan.yuanfudao.com','quantapi.eastmoney.com'];
  const previews=names.map(name=>projectLogDisplay(name,verified.coreReader.matchBatch([name],{includeEvidence:true})[0],verified.displayPreview,verified.reader,verified.metadata.brandIconKeys));
  assert.equal(previews[0].status,'documented_service');assert.equal(previews[0].providerLogoKey,'apple');assert.equal(previews[0].logoKey,null);assert.equal(previews[1].status,'documented_service');assert.equal(previews[3].logoKey,'bilibili');assert.equal(previews[4].logoKey,null);assert.equal(previews[5],null);assert.equal(previews[7].logoKey,null);
  if(process.env.DQI_JOINT_EVIDENCE_JSON)await writeFile(process.env.DQI_JOINT_EVIDENCE_JSON,JSON.stringify(names.map((domain,i)=>({domain,display:previews[i]})),null,2));
  if(process.env.DQI_JOINT_PARITY_JSON){
    const expected=JSON.parse(readFileSync(process.env.DQI_JOINT_PARITY_JSON,'utf8'));
    const errors=[];let checked=0,providerOnly=0;const providers={};
    for(let i=0;i<expected.length;i+=500){
      const batch=expected.slice(i,i+500),results=verified.coreReader.matchBatch(batch.map(r=>r.domain),{includeEvidence:true});
      batch.forEach((r,j)=>{
        const v=projectLogDisplay(r.domain,results[j],verified.displayPreview,verified.reader,verified.metadata.brandIconKeys);
        if(v?.providerLogoKey&&!v.logoKey){providerOnly++;providers[v.providerLogoKey]=(providers[v.providerLogoKey]||0)+1;}
        const actual=v?{status:v.status,label:v.label,logoKey:v.logoKey}:{status:'unmatched',label:'未知服务',logoKey:null};
        const want={status:r.status,label:r.label,logoKey:r.logoKey};
        if(JSON.stringify(actual)!==JSON.stringify(want))errors.push({domain:r.domain,actual,want});checked++;
      });
    }
    assert.deepEqual(errors,[]);console.log('R2_PYTHON_NODE_PARITY_PASS',checked);console.log('J2_PROVIDER_ONLY_VECTORS',JSON.stringify({providerOnly,providers}));
  }
  verified.reader.close();verified.coreReader.close();
  await writeFile(join(stage,DISPLAY_PREVIEW_FILE),Buffer.concat([files.get(DISPLAY_PREVIEW_FILE),Buffer.from(' ')]));
  await assert.rejects(verifyUnifiedDirectory(stage,{trustFile}),/DQI_UNIFIED_HASH_INVALID/);
  const remote={releaseTag:index.tag,contentVersion:index.effective_data_sha256,unifiedId:m.unified_id,channel,channelBytes,indexBytes,publisher:verifyChannel(channel,trust)};
  manager=createUnifiedCandidateManager({root:join(root,'cache'),trustFile,allowTestRoot:true,enabled:true,logDisplayEnabled:true,autoSchedule:false,remoteInspect:async()=>remote,remoteDownload:async()=>new Map(files)});
  await manager.sync();assert.equal(manager.status().logDisplayPreviewActive,true);const rows=[{domain:'mesu.apple.com',serviceDisplay:{known:false},count:1}];
  // First cold Worker may exceed the display budget; a warm retry must work.
  let output=rows;for(let i=0;i<20&&!output[0].dqiDisplay;i++){output=await manager.decorateLogRows(rows);if(!output[0].dqiDisplay)await new Promise(r=>setTimeout(r,100));}
  assert.equal(output[0].dqiDisplay.label,'Apple 系统更新目录');assert.equal(output[0].count,1);assert.equal(rows[0].dqiDisplay,undefined);
 }finally{manager?.close();await new Promise(r=>setTimeout(r,100));await rm(root,{recursive:true,force:true});if(oldEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldEnv;if(oldFlag===undefined)delete process.env.DQI_TEST_UNIFIED_PREVIEW;else process.env.DQI_TEST_UNIFIED_PREVIEW=oldFlag;}
});
