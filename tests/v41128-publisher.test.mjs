import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {sha256,signatureMessage,verifyPublisherSignature} from '../dqi-publisher-trust.mjs';
import {readDqiArtifactZip} from '../dqi-github-source.mjs';
import {createUnifiedCandidateManager} from '../dqi-unified-source.mjs';
import {validateIconPng} from '../dqi-icon-validation.mjs';
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const trust={format:'dqi-publisher-trust-v1',minimum_sequence:1,keys:[{id:'test-only',public_key:publicKey.export({type:'spki',format:'pem'})}]};
const files=readDqiArtifactZip(readFileSync('tests/fixtures/dqi-unified-r5-icon-synthetic.zip'),{unified:true});
const manifest=files.get('unified-manifest.json'),unifiedId=JSON.parse(manifest).unified_id;
function envelope(sequence=2,extra={}){
 const c={format:'dqi-publisher-signature-v1',repository:'example-owner/example-dqi',key_id:'test-only',sequence,
 issued_at:new Date(Date.now()-10000).toISOString(),expires_at:new Date(Date.now()+3600000).toISOString(),
 unified_id:unifiedId,manifest_sha256:sha256(manifest),scopes:['display','icons'],...extra};
 return {...c,signature:sign(null,signatureMessage(c),privateKey).toString('base64')};
}
test('publisher authentication never grants security or Guardian authority',()=>{
 const result=verifyPublisherSignature(manifest,envelope(),trust,{repository:'example-owner/example-dqi'});
 assert.equal(result.authenticated,true);assert.equal(result.securityEligible,false);assert.equal(result.guardianEligible,false);
});
test('forgery, wrong owner, scope escalation, expiration, rollback and content change fail closed',()=>{
 const valid=envelope();
 for(const c of [{...valid,signature:'A'.repeat(86)+'=='},envelope(2,{repository:'attacker/repo'}),envelope(2,{key_id:'unknown'}),envelope(2,{scopes:['display','icons','guardian']}),envelope(0),envelope(2,{expires_at:new Date(0).toISOString()})])assert.throws(()=>verifyPublisherSignature(manifest,c,trust,{repository:'example-owner/example-dqi'}));
 assert.throws(()=>verifyPublisherSignature(Buffer.concat([manifest,Buffer.from(' ')]),valid,trust,{repository:'example-owner/example-dqi'}));
 assert.throws(()=>verifyPublisherSignature(manifest,valid,trust,{minimumSequence:3,repository:'example-owner/example-dqi'}));
 assert.throws(()=>verifyPublisherSignature(manifest,valid,null,{repository:'example-owner/example-dqi'}));
});
test('signed cache survives rejected updates; missing signature cannot downgrade, icon bytes are rehashed',async()=>{
 const root=await mkdtemp(join(tmpdir(),'dqi-publisher-'));const trustFile=join(root,'owner.json');await writeFile(trustFile,JSON.stringify(trust));
 const old=process.env.NODE_ENV,flag=process.env.DQI_TEST_UNIFIED_PREVIEW;process.env.NODE_ENV='test';process.env.DQI_TEST_UNIFIED_PREVIEW='1';
 let currentFiles=new Map(files);currentFiles.set('publisher-signature.json',Buffer.from(JSON.stringify(envelope())));let tag='test-2';
 const manager=createUnifiedCandidateManager({root,trustFile,repository:'example-owner/example-dqi',allowTestRoot:true,enabled:true,autoSchedule:false,
 remoteInspect:async()=>({releaseTag:tag,unifiedId,contentVersion:tag}),remoteDownload:async()=>currentFiles});
 try{
  await manager.sync();assert.equal(manager.status().current.publisher.authenticated,true);
  const before=manager.status().current.unifiedId;tag='test-unsigned';currentFiles=new Map(files);
  await assert.rejects(manager.sync(),e=>e.code==='DQI_PUBLISHER_SIGNATURE_REQUIRED');assert.equal(manager.status().current.unifiedId,before);
  tag='test-replay';currentFiles.set('publisher-signature.json',Buffer.from(JSON.stringify(envelope(1))));
  await assert.rejects(manager.sync(),e=>e.code==='DQI_PUBLISHER_CLAIMS_INVALID');assert.equal(manager.status().lastOnlineSuccess.releaseTag,'test-2');
  assert.ok(await manager.getIcon('amap'));assert.equal(await manager.getIcon('amap',{brandOnly:true}),null);
  await writeFile(join(root,'full/icons/amap.png'),Buffer.alloc(90));assert.equal(await manager.getIcon('amap'),null);
 }finally{manager.close();await rm(root,{recursive:true,force:true});if(old===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=old;if(flag===undefined)delete process.env.DQI_TEST_UNIFIED_PREVIEW;else process.env.DQI_TEST_UNIFIED_PREVIEW=flag;}
});
test('PNG verifier rejects corrupt CRC, truncation and trailing payload',()=>{
 const png=files.get('icons/amap.png');const meta=validateIconPng(png);assert.ok(meta.width>=32);
 const corrupt=Buffer.from(png);corrupt[32]^=1;
 for(const b of [corrupt,png.subarray(0,png.length-1),Buffer.concat([png,Buffer.from('payload')])])assert.throws(()=>validateIconPng(b));
});
