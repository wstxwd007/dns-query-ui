import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {readDqiArtifactZip} from '../dqi-github-source.mjs';
import {createUnifiedCandidateManager} from '../dqi-unified-source.mjs';

const zip=readFileSync(resolve('tests/fixtures/dqi-unified-r5-icon-synthetic.zip'));
const files=readDqiArtifactZip(zip,{unified:true});
const manifest=JSON.parse(files.get('unified-manifest.json').toString());

test('new release carries 44 hash-bound, original static PNG assets including three maps',()=>{
  assert.equal(files.has('icons/manifest.json'),true);
  const meta=JSON.parse(files.get('icons/manifest.json').toString());
  assert.equal(meta.icons.length,44);
  for(const slug of ['douyin','kuaishou'])assert.ok(meta.icons.some(icon=>icon.key===slug),slug);
  for(const slug of ['amap','baidu-maps','tencent-maps']){
    const buf=files.get('icons/'+slug+'.png');
    assert.ok(buf?.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')));
  }
  assert.ok(manifest.files['icons/amap.png']);
});

test('tampered ZIP bytes cannot be accepted as unified Release',()=>{
  const changed=Buffer.from(zip); changed[130]^=1;
  assert.throws(()=>readDqiArtifactZip(changed,{unified:true}));
});

test('Unified Full manager atomically loads remote icons with core and App catalog, and rejects arbitrary filenames',async()=>{
  const root=mkdtempSync(join(tmpdir(),'dqi-r5-icons-'));
  const oldEnv=process.env.NODE_ENV,oldFlag=process.env.DQI_TEST_UNIFIED_PREVIEW;
  process.env.NODE_ENV='test'; process.env.DQI_TEST_UNIFIED_PREVIEW='1';
  const manager=createUnifiedCandidateManager({root,allowTestRoot:true,enabled:true,autoSchedule:false,
    remoteInspect:async()=>({releaseTag:'dqi-full-test-icon',contentVersion:'test-icon',unifiedId:manifest.unified_id}),
    remoteDownload:async()=>files});
  try{
    await manager.sync();
    assert.equal(manager.status().loaded,true);
    assert.equal(manager.status().current.iconCount,44);
    assert.ok(manager.listIcons().includes('amap'));
    assert.ok((await manager.getIcon('amap')).subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')));
    assert.equal(await manager.getIcon('../etc/passwd'),null);
    assert.equal(await manager.getIcon('unknown-brand'),null);
  }finally{manager.close();rmSync(root,{recursive:true,force:true});if(oldEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldEnv;
    if(oldFlag===undefined)delete process.env.DQI_TEST_UNIFIED_PREVIEW;else process.env.DQI_TEST_UNIFIED_PREVIEW=oldFlag;}
});
