import {readFileSync,mkdtempSync,rmSync,cpSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {isolatedV2Preview} from './dqi-v2-isolated-preview.mjs';

const [source,producer] = process.argv.slice(2);
if (!source || !producer) throw Error('Provide an isolated v2 bundle and DQI source checkout');
const module = name => import(pathToFileURL(join(producer,'tools',name)));
const {verifyPreflight,V2_POLICY,publicKeyId,indexFor,signingBytes,sha256} = await module('publisher-v2-preflight.mjs');
const {openCandidate,chooseDisplay} = await module('dqi-next-v2-reader.mjs');
const now = Date.parse('2026-12-12T12:00:00.000Z');
const {publicKey,privateKey} = generateKeyPairSync('ed25519');
const expectedKeyId = publicKeyId(publicKey);
const manifestSha256 = createHash('sha256').update(readFileSync(join(source,'manifest.json'))).digest('hex');
const index = indexFor(source,manifestSha256);
const indexBytes = Buffer.from(JSON.stringify(index));
const claims = {...V2_POLICY,key_id:expectedKeyId,sequence:10,issued_at:new Date(now-1000).toISOString(),
  expires_at:new Date(now+60000).toISOString(),bundle_id:index.bundle_id,
  manifest_sha256:manifestSha256,index_sha256:sha256(indexBytes)};
delete claims.index;
const envelope = patch => {
  const value = {...claims,...patch};
  return {...value,signature:sign(null,signingBytes(value),privateKey).toString('base64')};
};
const trust = {publicKey,expectedKeyId,minimumSequence:10};
const verifySchema = root => execFileSync('python',['-m','tools.dqi_next_v2','verify',root],{cwd:producer,stdio:'pipe'});

test('isolated v2 verifies, keeps active state on install failure, and switches only at a higher sequence',()=>{
  const temp = mkdtempSync(join(tmpdir(),'dqi-r6-ui-'));
  const stateRoot = join(temp,'state');
  let rejectSchema = false;
  const args = {stateRoot,verifyPreflight,openCandidate,chooseDisplay,trust,verifySchema(root) {
    if (rejectSchema) throw Error('DQI_V2_SIMULATED_SCHEMA_REJECTION');
    verifySchema(root);
  }};
  let manager = isolatedV2Preview(args);
  try {
    assert.equal(manager.resume(now),false);
    assert.equal(manager.install(source,envelope(),indexBytes,now).sequence,10);
    const resolved = manager.resolve('www.mi.com',{now});
    assert.equal(resolved.status,'documented_service');
    assert.equal(resolved.asset_id,null);
    assert.throws(()=>manager.install(source,envelope({sequence:9}),indexBytes,now),/SEQUENCE/);
    assert.throws(()=>manager.install(source,envelope({sequence:10}),indexBytes,now),/SEQUENCE/);
    assert.throws(()=>manager.install(source,{...envelope({sequence:11}),signature:'invalid'},indexBytes,now),/SIGNATURE/);
    assert.throws(()=>manager.install(source,envelope({sequence:11,guardian_authorized:true}),indexBytes,now),/CLAIMS/);
    assert.throws(()=>manager.install(source,envelope({sequence:11}),Buffer.from('{}'),now),/INDEX/);
    const corrupt = join(temp,'corrupt');
    cpSync(source,corrupt,{recursive:true});
    writeFileSync(join(corrupt,'assets.sqlite'),'bad');
    assert.throws(()=>manager.install(corrupt,envelope({sequence:11}),indexBytes,now),/FILE_IDENTITY/);
    rejectSchema = true;
    assert.throws(()=>manager.install(source,envelope({sequence:11}),indexBytes,now),/SCHEMA_REJECTION/);
    rejectSchema = false;
    assert.deepEqual(manager.resolve('www.mi.com',{now}),resolved);
    assert.equal(manager.install(source,envelope({sequence:11}),indexBytes,now).sequence,11);
    manager.close();
    manager = isolatedV2Preview(args);
    assert.equal(manager.resume(now),true);
    assert.throws(()=>manager.install(source,envelope({sequence:10}),indexBytes,now),/SEQUENCE/);
    assert.equal(manager.resolve('www.mi.com',{now:now+60000,v1:resolved}),null);
    const db = new DatabaseSync(join(source,'runtime.sqlite'),{readOnly:true});
    let assetRule;
    try { assetRule=db.prepare("SELECT domain,asset_id FROM rules WHERE match_mode='exact' AND asset_id IS NOT NULL LIMIT 1").get(); }
    finally { db.close(); }
    assert.ok(assetRule);
    assert.equal(manager.asset(assetRule.asset_id,{now,icons:true}),null);
    assert.equal(manager.resolve(assetRule.domain,{now,icons:true}).asset_id,null);
    assert.ok(manager.asset(assetRule.asset_id,{now,icons:true,privateMode:false}).content.length);
    manager.close();
    manager = isolatedV2Preview(args);
    assert.throws(()=>manager.install(source,envelope(),indexBytes,now),/RESTORE_REQUIRED/);
    const later = now+65000;
    assert.equal(manager.resume(later),false);
    assert.equal(manager.resolve('www.mi.com',{now:later,v1:resolved}),null);
    const next = {issued_at:new Date(later-10).toISOString(),expires_at:new Date(later+1000).toISOString()};
    assert.throws(()=>manager.install(source,envelope({...next,sequence:10}),indexBytes,later),/SEQUENCE/);
    assert.equal(manager.install(source,envelope({...next,sequence:12}),indexBytes,later).sequence,12);
  } finally {
    manager.close();
    rmSync(temp,{force:true,recursive:true,maxRetries:5,retryDelay:100});
  }
});
