import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHash,sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {CHANNEL_ASSET,CONTENT_INDEX,channelMessage,verifyChannel,verifyChannelIndex,verifyStoredChannel,normalizePublisherRepository} from '../dqi-publisher-channel.mjs';
import {inspectPublisherRelease,downloadPublisherRelease} from '../dqi-publisher-release-source.mjs';
import {readDqiArtifactZip} from '../dqi-github-source.mjs';
import {createUnifiedCandidateManager} from '../dqi-unified-source.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const {publicKey,privateKey}=generateKeyPairSync('ed25519');
const keyId='test-owner-v1';
const trust={format:'dqi-publisher-trust-v1',minimum_sequence:1,keys:[{id:keyId,public_key:publicKey.export({type:'spki',format:'pem'})}]};
const zip=readFileSync(resolve('tests/fixtures/dqi-unified-r5-icon-synthetic.zip'));
const files=readDqiArtifactZip(zip,{unified:true});
const manifest=JSON.parse(files.get('unified-manifest.json').toString('utf8'));
const effective=sha(Buffer.from('publisher-channel-v1-realistic-fixture'));
const tag='dqi-full-'+effective.slice(0,32);
const index={format:'dqi-full-release-index-v1',tag,effective_data_sha256:effective,asset:'dqi-unified-full.zip',asset_bytes:zip.length,
  asset_sha256:sha(zip),unified_id:manifest.unified_id,candidate_only:true,signed:false,publisher_signed:false};
const indexBytes=Buffer.from(JSON.stringify(index));
function channel(sequence=1,overrides={}){
 const now=Date.now(),doc={format:'dqi-publisher-channel-v1',repository:'example-owner/example-dqi',key_id:keyId,sequence,
  issued_at:new Date(now-10000).toISOString(),expires_at:new Date(now+3600000).toISOString(),release_tag:tag,
  asset:'dqi-unified-full.zip',asset_sha256:sha(zip),index:'dqi-unified-full-index.json',index_sha256:sha(indexBytes),
  unified_id:manifest.unified_id,scopes:['display','icons'],candidate_only:true,guardian_authorized:false,risk_scoring_authorized:false,...overrides};
 return {...doc,signature:sign(null,channelMessage(doc),privateKey).toString('base64')};
}
function remoteOf(doc){return {releaseTag:doc.release_tag,contentVersion:effective,unifiedId:doc.unified_id,repository:'example-owner/example-dqi',
  channel:doc,channelBytes:Buffer.from(JSON.stringify(doc)),indexBytes,publisher:verifyChannel(doc,trust,{repository:'example-owner/example-dqi'})};}
function fakeGithub(doc,{tamperIndex=false,badRedirect=false}={}){
 const b=Buffer.from(JSON.stringify(doc));const payloads=new Map([[1,b],[2,tamperIndex?Buffer.concat([indexBytes,Buffer.from(' ') ]):indexBytes],[3,zip]]);
 return async(url,opt={})=>{
  const u=String(url);
  if(u.endsWith('/releases/tags/dqi-publisher-channel'))return Response.json({tag_name:'dqi-publisher-channel',draft:false,prerelease:true,
    assets:[{id:1,name:CHANNEL_ASSET,state:'uploaded',size:b.length}]});
  if(u.endsWith('/releases/tags/'+tag))return Response.json({tag_name:tag,draft:false,prerelease:false,
    assets:[{id:2,name:CONTENT_INDEX,state:'uploaded',size:indexBytes.length},{id:3,name:'dqi-unified-full.zip',state:'uploaded',size:zip.length}]});
  const m=u.match(/\/releases\/assets\/(\d+)$/);
  if(m)return new Response(null,{status:302,headers:{location:badRedirect?'https://attacker.invalid/file':'https://release-assets.githubusercontent.com/'+m[1]}});
  const n=u.match(/release-assets\.githubusercontent\.com\/(\d+)$/);
  if(n){assert.equal(opt.headers?.authorization,undefined,'private token must not travel to CDN');return new Response(payloads.get(Number(n[1])));}
  throw Error('Unexpected URL '+u);
 };
}
test('repository normalization accepts only canonical GitHub repository URLs',()=>{
 assert.equal(normalizePublisherRepository('https://github.com/example-owner/example-dqi/'),'example-owner/example-dqi');
 assert.equal(normalizePublisherRepository('example-owner/example-dqi'),'example-owner/example-dqi');
 for(const bad of ['https://github.com.evil.test/a/b','http://github.com/a/b','https://github.com/a/b/tree/main',
   'https://user:pass@github.com/a/b','https://github.com/a/b?x=1','https://github.com/a/b.git','a/b/extra','']) {
   assert.throws(()=>normalizePublisherRepository(bad));
 }
});
test('channel v1 independently authenticates exact scope, content index and time bounds',()=>{
 const d=channel();assert.equal(verifyChannel(d,trust,{repository:'example-owner/example-dqi'}).authenticated,true);
 assert.equal(verifyChannelIndex(d,indexBytes,{zipBytes:zip}).unified_id,manifest.unified_id);
 for(const bad of [ {...d,scopes:['display','icons','guardian']},{...d,guardian_authorized:true},{...d,sequence:0},
  {...d,release_tag:'dqi-full-'+'a'.repeat(32)},{...d,signature:'A'.repeat(88)} ])assert.throws(()=>verifyChannel(bad,trust,{repository:'example-owner/example-dqi'}));
 assert.throws(()=>verifyChannel(d,trust,{minimumSequence:2,repository:'example-owner/example-dqi'}),/DQI_CHANNEL_CLAIMS_INVALID/);
 assert.throws(()=>verifyChannelIndex(d,Buffer.concat([indexBytes,Buffer.from(' ')])),/DQI_CHANNEL_INDEX_HASH_INVALID/);
 const past=channel(1,{issued_at:new Date(Date.now()-7200000).toISOString(),expires_at:new Date(Date.now()-3600000).toISOString()});
 assert.throws(()=>verifyChannel(past,trust,{repository:'example-owner/example-dqi'}),/DQI_CHANNEL_EXPIRED/);
 assert.equal(verifyChannel(past,trust,{allowExpired:true,repository:'example-owner/example-dqi'}).expired,true);
});
test('reader uses pinned channel tag, validates Ed25519 before downloading ZIP, and never leaks token to CDN',async()=>{
 const doc=channel();const root=await mkdtemp(join(tmpdir(),'dqi-channel-net-'));const trustFile=join(root,'owner.json');
 await writeFile(trustFile,JSON.stringify(trust));
 try{
  const remote=await inspectPublisherRelease({trustFile,repository:'example-owner/example-dqi',tokenReader:async()=> 'dummy',fetchImpl:fakeGithub(doc)});
  assert.equal(remote.publisher.sequence,1);assert.equal(remote.releaseTag,tag);
  const unpacked=await downloadPublisherRelease(remote,{fetchImpl:fakeGithub(doc)});
  assert.equal(unpacked.get('unified-manifest.json').toString('utf8'),files.get('unified-manifest.json').toString('utf8'));
  await assert.rejects(inspectPublisherRelease({trustFile,repository:'example-owner/example-dqi',tokenReader:async()=> 'dummy',fetchImpl:fakeGithub({...doc,signature:'A'.repeat(88)})}),/DQI_CHANNEL_SIGNATURE_INVALID/);
  await assert.rejects(inspectPublisherRelease({trustFile,repository:'example-owner/example-dqi',tokenReader:async()=> 'dummy',fetchImpl:fakeGithub(doc,{badRedirect:true})}),/DQI_CHANNEL_REDIRECT_INVALID/);
  await assert.rejects(inspectPublisherRelease({trustFile,repository:'example-owner/example-dqi',tokenReader:async()=> 'dummy',fetchImpl:fakeGithub(doc,{tamperIndex:true})}),/DQI_CHANNEL_SIZE_INVALID|DQI_CHANNEL_INDEX_HASH_INVALID/);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('missing trust anchor refuses online lookup before any GitHub request',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dqi-no-trust-'));let calls=0;
 try{await assert.rejects(inspectPublisherRelease({repository:'example-owner/example-dqi',trustFile:join(root,'missing.json'),tokenReader:async()=>{calls++;return 'dummy';},
   fetchImpl:async()=>{calls++;throw Error('should not happen');}}),/DQI_PUBLISHER_NOT_CONFIGURED/);
  assert.equal(calls,0);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('signed manager updates pointer without redownloading unchanged content, keeps sequence across restart, rejects replay',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dqi-channel-manager-'));const trustFile=join(root,'owner.json');
 await writeFile(trustFile,JSON.stringify(trust));
 const old=process.env.NODE_ENV,flag=process.env.DQI_TEST_UNIFIED_PREVIEW;
 process.env.NODE_ENV='test';process.env.DQI_TEST_UNIFIED_PREVIEW='1';
 let current=channel(1),downloads=0;
 const config={root,trustFile,allowTestRoot:true,enabled:true,autoSchedule:false,
   repository:'example-owner/example-dqi',remoteInspect:async()=>remoteOf(current),remoteDownload:async()=>{downloads++;return new Map(files);}};
 let manager=createUnifiedCandidateManager(config);
 try{
  const inspected=await manager.inspect();assert.equal(Object.hasOwn(inspected,'source'),false,'repository identity is not exposed in inspection response');
  await manager.sync();assert.equal(downloads,1);assert.equal(manager.status().current.publisher.sequence,1);
  await manager.sync();assert.equal(downloads,1);assert.equal(manager.status().lastAttempt.unchanged,true);
  current=channel(2);await manager.sync();
  assert.equal(downloads,1,'new signature over the same content must not redownload ZIP');
  assert.equal(manager.status().acceptedSequence,2);assert.equal(manager.status().current.publisher.sequence,2);
  const before=manager.status().current.unifiedId;
  const acceptedDoc=current;
  current=channel(1);await assert.rejects(manager.sync(),e=>e.code==='DQI_CHANNEL_REPLAY');
  assert.equal(manager.status().current.unifiedId,before);
  manager.close();
  manager=createUnifiedCandidateManager(config);
  // Ensure restore has completed before using authenticated cache.
  current=acceptedDoc;await manager.sync();assert.equal(downloads,1);
  assert.equal(manager.status().acceptedSequence,2);
  const accepted=JSON.parse(await readFile(join(root,'channel-accepted.json'),'utf8'));
  assert.equal(accepted.sequence,2);
  const result=await verifyStoredChannel(join(root,'full'),{trustFile,minimumSequence:2,repository:'example-owner/example-dqi'});
  assert.equal(result.publisher.sequence,2);
 }finally{manager.close();await rm(root,{recursive:true,force:true});
  if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;
  if(flag===undefined)delete process.env.DQI_TEST_UNIFIED_PREVIEW;else process.env.DQI_TEST_UNIFIED_PREVIEW=flag;}
});
