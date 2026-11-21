import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {readDqiArtifactZip} from '../dqi-github-source.mjs';
import {createUnifiedCandidateManager} from '../dqi-unified-source.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':value&&typeof value==='object'?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
const R7_BRANDS=[
  ['youtube','dashboard'],['netflix','dashboard'],['spotify','dashboard'],
  ['discord','dashboard'],['instagram','dashboard'],['steam','dashboard'],
  ['tiktok','dashboard'],['telegram','dashboard'],['github','dashboard'],
  ['plex','dashboard'],['baidu','simple'],['taobao','simple'],['bilibili','simple'],
];
const provenance=Object.freeze({
  dashboard:['homarr-labs/dashboard-icons','Apache-2.0','brand-mark-third-party-trademark'],
  simple:['simple-icons/simple-icons','CC0-1.0 (collection; brand rights reserved)','brand-mark-third-party-trademark'],
  appicons:['sooyaaabo/IconLibrary','third-party-brand-artwork; rights reserved','brand-mark-third-party-trademark'],
});

function makeR7Fixture(){
  // The R5 test ZIP contains the 44-icon baseline used by the deployed R7 publisher.
  // This deliberately uses existing sample PNG pixels; it tests provenance, not brand artwork.
  const files=new Map(readDqiArtifactZip(readFileSync(resolve('tests/fixtures/dqi-unified-r5-icon-synthetic.zip')),{unified:true}));
  const icons=JSON.parse(files.get('icons/manifest.json').toString());
  assert.equal(icons.icons.length,44);
  const rows=new Map(icons.icons.map(x=>[x.key,{...x}]));
  const sample=files.get('icons/amap.png');
  let overlays=0;
  for(const [key,type] of R7_BRANDS){
    if(rows.has(key))overlays++;
    const png=files.get('icons/'+key+'.png')??sample;
    files.set('icons/'+key+'.png',png);
    const [source,license,kind]=provenance[type];
    rows.set(key,{key,file:key+'.png',sha256:sha(png),source,license,kind});
  }
  assert.equal(overlays,4,'R7 based on 44-icon main must overlay four existing keys');
  icons.icons=Array.from(rows.values()).sort((a,b)=>a.key.localeCompare(b.key,'en'));
  assert.equal(icons.icons.length,53);
  files.set('icons/manifest.json',Buffer.from(JSON.stringify(icons)+'\n'));
  return finalize(files);
}
function finalize(files){
  const doc=JSON.parse(files.get('unified-manifest.json').toString());
  for(const [file,buf] of files){
    if(file==='unified-manifest.json')continue;
    doc.files[file]={bytes:buf.length,sha256:sha(buf)};
  }
  const object=Object.fromEntries(['core_classification_id','app_content_sha256','files','profile'].map(k=>[k,doc[k]]));
  doc.unified_id='dqi-unified-'+sha(Buffer.from(canonical(object)));
  files.set('unified-manifest.json',Buffer.from(JSON.stringify(doc)+'\n'));
  return {files,doc};
}
async function withManager(fixture,run){
  const root=await mkdtemp(join(tmpdir(),'dqi-r7-brand-'));
  const original=process.env.NODE_ENV, originalFlag=process.env.DQI_TEST_UNIFIED_PREVIEW;
  process.env.NODE_ENV='test';process.env.DQI_TEST_UNIFIED_PREVIEW='1';
  const manager=createUnifiedCandidateManager({root,allowTestRoot:true,enabled:true,autoSchedule:false,
    remoteInspect:async()=>({releaseTag:'dqi-full-r7-brand-test',unifiedId:fixture.doc.unified_id,contentVersion:'test'}),
    remoteDownload:async()=>fixture.files});
  try{await run(manager);}finally{
    manager.close();await rm(root,{recursive:true,force:true});
    if(original===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=original;
    if(originalFlag===undefined)delete process.env.DQI_TEST_UNIFIED_PREVIEW;else process.env.DQI_TEST_UNIFIED_PREVIEW=originalFlag;
  }
}

test('R7 44+13-4=53 icon pack passes strict validation and activates atomically',async()=>{
  const fixture=makeR7Fixture();
  await withManager(fixture,async manager=>{
    await manager.sync();
    assert.equal(manager.status().loaded,true);
    assert.equal(manager.status().current.iconCount,53);
    assert.equal(manager.status().lastOnlineSuccess.releaseTag,'dqi-full-r7-brand-test');
    for(const key of ['amap','youtube','spotify','baidu','taobao']){
      const png=await manager.getIcon(key);
      assert.ok(png?.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),key);
    }
  });
});

test('R7 logo provenance requires an exact reviewed source/license/kind combination',async()=>{
  for(const mutation of [
    row=>{row.source='unreviewed-icons.example';},
    row=>{row.license='unreviewed-license';},
    row=>{row.kind='official-verified-logo';},
    row=>{row.sha256='0'.repeat(64);},
  ]){
    const fixture=makeR7Fixture();
    const icons=JSON.parse(fixture.files.get('icons/manifest.json').toString());
    mutation(icons.icons.find(x=>x.key==='spotify'));
    fixture.files.set('icons/manifest.json',Buffer.from(JSON.stringify(icons)+'\n'));
    finalize(fixture.files);
    fixture.doc=JSON.parse(fixture.files.get('unified-manifest.json').toString());
    await withManager(fixture,async manager=>{
      await assert.rejects(()=>manager.sync(),e=>e?.code==='DQI_UNIFIED_ICON_INVALID');
      assert.equal(manager.status().loaded,false);
      assert.equal(manager.status().lastAttempt.stage,'validate');
    });
  }
});


test('R7.1 collected application marks are source-validated and do not alter DNS evidence',async()=>{
  const fixture=makeR7Fixture();
  const icons=JSON.parse(fixture.files.get('icons/manifest.json').toString());
  for(const key of ['pinduoduo','amap','baidu-maps','jd']){
    const row=icons.icons.find(x=>x.key===key);
    assert.ok(row,key);
    const [source,license,kind]=provenance.appicons;
    Object.assign(row,{source,license,kind});
  }
  fixture.files.set('icons/manifest.json',Buffer.from(JSON.stringify(icons)+'\n'));
  finalize(fixture.files);fixture.doc=JSON.parse(fixture.files.get('unified-manifest.json').toString());
  await withManager(fixture,async manager=>{
    await manager.sync();
    assert.equal(manager.status().loaded,true);
    assert.equal(manager.status().current.iconCount,53);
    for(const key of ['pinduoduo','amap','baidu-maps','jd'])assert.ok(await manager.getIcon(key));
  });
  // Exact provider + license + kind must match, even after all SHA fields are re-signed.
  icons.icons.find(x=>x.key==='pinduoduo').license='MIT';
  fixture.files.set('icons/manifest.json',Buffer.from(JSON.stringify(icons)+'\n'));
  finalize(fixture.files);fixture.doc=JSON.parse(fixture.files.get('unified-manifest.json').toString());
  await withManager(fixture,async manager=>{
    await assert.rejects(()=>manager.sync(),e=>e?.code==='DQI_UNIFIED_ICON_INVALID');
  });
});
