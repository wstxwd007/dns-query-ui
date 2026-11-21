import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {inspectFullRelease,downloadFullRelease} from '../dqi-full-release-source.mjs';
import {readDqiArtifactZip} from '../dqi-github-source.mjs';
import {createUnifiedCandidateManager} from '../dqi-unified-source.mjs';

const zip=readFileSync(resolve('tests/fixtures/dqi-unified-r3-full-synthetic.zip'));
const manifest=JSON.parse(readDqiArtifactZip(zip,{unified:true}).get('unified-manifest.json').toString());
const hash=data=>createHash('sha256').update(data).digest('hex');
const effective=hash('test-effective-r4');
const tag='dqi-full-'+effective.slice(0,32);
const index={format:'dqi-full-release-index-v1',tag,effective_data_sha256:effective,asset:'dqi-unified-full.zip',
  asset_bytes:zip.length,asset_sha256:hash(zip),unified_id:manifest.unified_id,candidate_only:true,signed:false};
const indexBytes=Buffer.from(JSON.stringify(index));
function fakeFetch({tamperZip=false,otherRedirect=false}={}){
  return async(url,opts={})=>{
    const u=String(url);
    if(u.endsWith('/releases/latest'))return Response.json({tag_name:tag,draft:false,prerelease:false,published_at:'2026-11-05T00:00:00Z',
      assets:[{id:1,name:'dqi-unified-full-index.json',state:'uploaded',size:indexBytes.length},
        {id:2,name:'dqi-unified-full.zip',state:'uploaded',size:zip.length}]});
    if(u.endsWith('/releases/assets/1')||u.endsWith('/releases/assets/2'))return new Response(null,{status:302,
      headers:{location:otherRedirect?'https://untrusted.example/asset':'https://release-assets.githubusercontent.com/'+u.split('/').at(-1)}});
    if(u==='https://release-assets.githubusercontent.com/1'){
      assert.equal(opts.headers?.authorization,undefined,'token must not reach CDN');
      return new Response(indexBytes);
    }
    if(u==='https://release-assets.githubusercontent.com/2'){
      assert.equal(opts.headers?.authorization,undefined,'token must not reach CDN');
      const bytes=Buffer.from(zip);if(tamperZip)bytes[80]^=1;
      return new Response(bytes);
    }
    throw new Error('unexpected URL '+u);
  };
}

test('legacy release reader uses the configured repository; same content has a durable tag',async()=>{
  const remote=await inspectFullRelease({repository:'example-owner/example-dqi',tokenReader:async()=> 'dummy',fetchImpl:fakeFetch()});
  assert.equal(remote.releaseTag,tag);assert.equal(remote.unifiedId,manifest.unified_id);
  const files=await downloadFullRelease(remote,{fetchImpl:fakeFetch()});
  assert.equal(files.get('unified-manifest.json').toString(),JSON.stringify(manifest,null,2)+'\n');
});
test('rejects untrusted CDN redirect, even when release metadata looks valid',async()=>{
  await assert.rejects(inspectFullRelease({repository:'example-owner/example-dqi',tokenReader:async()=> 'dummy',fetchImpl:fakeFetch({otherRedirect:true})}),
    /DQI_RELEASE_REDIRECT_INVALID/);
});
test('checks ZIP sha256 before unpacking',async()=>{
  const remote=await inspectFullRelease({repository:'example-owner/example-dqi',tokenReader:async()=> 'dummy',fetchImpl:fakeFetch()});
  await assert.rejects(downloadFullRelease(remote,{fetchImpl:fakeFetch({tamperZip:true})}),/DQI_RELEASE_DIGEST_INVALID/);
});
test('local manager downloads once, reuses verified cache on unchanged release and retains cache on error',async()=>{
  const root=mkdtempSync(join(tmpdir(),'dqi-full-r4-'));
  const original=process.env.NODE_ENV,previousFlag=process.env.DQI_TEST_UNIFIED_PREVIEW;process.env.NODE_ENV='test';process.env.DQI_TEST_UNIFIED_PREVIEW='1';
  let downloads=0,fail=false;
  const manager=createUnifiedCandidateManager({root,allowTestRoot:true,enabled:true,autoSchedule:false,
    remoteInspect:async()=>{if(fail)throw Object.assign(new Error('offline'),{code:'DQI_RELEASE_TEST_OFFLINE'});
      return {releaseTag:tag,contentVersion:effective,unifiedId:manifest.unified_id,assetName:'dqi-unified-full.zip'};},
    remoteDownload:async()=>{downloads++;return readDqiArtifactZip(zip,{unified:true});}});
  try{
    await manager.sync();
    assert.equal(manager.status().loaded,true);
    assert.equal(manager.status().current.corePreviewVerified,true);
    const before={clients:[{clientIp:'192.0.2.1',services:[{service:'unknown',known:false,samples:[{domain:'example.com',count:3}]}],guardian:{attention:false}}]};
    const enriched=await manager.enrich(before);
    assert.equal(enriched.dqiOverlay.enabled,true);
    assert.equal(enriched.dqiOverlay.enrichedDomains,1);
    assert.equal(enriched.clients[0].services[0].samples[0].dqi.classificationId,manager.status().current.coreClassificationId);
    assert.deepEqual(before.clients[0].guardian,{attention:false});

    await manager.sync();
    assert.equal(downloads,1);
    assert.equal(manager.status().lastAttempt.unchanged,true);
    fail=true;
    await assert.rejects(manager.sync(),/offline/);
    assert.equal(manager.status().loaded,true);
    assert.equal(manager.status().lastAttempt.status,'failed');
  }finally{manager.close();rmSync(root,{recursive:true,force:true});process.env.NODE_ENV=original; if(previousFlag===undefined)delete process.env.DQI_TEST_UNIFIED_PREVIEW;else process.env.DQI_TEST_UNIFIED_PREVIEW=previousFlag;}
});
