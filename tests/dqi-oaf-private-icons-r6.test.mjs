import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {readDqiArtifactZip} from '../dqi-github-source.mjs';
import {createUnifiedCandidateManager} from '../dqi-unified-source.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const source='openappfilter/feature-library';
const license='feature-library; image-rights-unverified; private-use-only';
function fixture(mutate=()=>{}){
  const files=new Map(readDqiArtifactZip(readFileSync(resolve('tests/fixtures/dqi-unified-r5-icon-synthetic.zip')),{unified:true}));
  const original=JSON.parse(files.get('icons/manifest.json'));
  const png=files.get('icons/amap.png');
  original.icons.push({key:'wechat',file:'wechat.png',sha256:sha(png),source,license,kind:'brand-mark-third-party-trademark'});
  original.provenance={...original.provenance,wechat:{
    key:'wechat',catalog:'openappfilter',reviewed:true,trademark_notice:true,
    upstream_file:'oaf-wechat.png',upstream_path:'app_icons/1002.png',oaf_app_id:'1002',oaf_app_name:'微信',
    archive_name:'feature3.0_cn_20260410-free.bin',feature_version:'v26.4.10',
    archive_sha256:'e5233edfc724520f9988ddb9fe611dc4d73fae3e6a7b0bb75f3684b5ae46a6ed',
    feature_cfg_sha256:'2c4afc1bc08a5861f656ab87a61454ee3a0a8aeb7f6206e7f1b6d739b396d0d4',
    sha256:sha(png),source_url:'https://doc.openappfilter.com/en/download.html',
    redistribution_reviewed:false,personal_use_only:true,artwork_rights:'not-independently-verified'
  }};
  mutate(original);
  files.set('icons/wechat.png',png);
  files.set('icons/manifest.json',Buffer.from(JSON.stringify(original)));
  const doc=JSON.parse(files.get('unified-manifest.json'));
  for(const [name,blob] of files)if(name!=='unified-manifest.json')doc.files[name]={bytes:blob.length,sha256:sha(blob)};
  doc.unified_id='dqi-unified-'+sha(Buffer.from(canonical(Object.fromEntries(['core_classification_id','app_content_sha256','files','profile'].map(k=>[k,doc[k]])))));
  files.set('unified-manifest.json',Buffer.from(JSON.stringify(doc)));
  return {files,doc};
}
async function run(f,expected){
  const root=await mkdtemp(join(tmpdir(),'dqi-oaf-r6-'));
  const env=process.env.NODE_ENV,flag=process.env.DQI_TEST_UNIFIED_PREVIEW;
  process.env.NODE_ENV='test';process.env.DQI_TEST_UNIFIED_PREVIEW='1';
  const m=createUnifiedCandidateManager({root,allowTestRoot:true,enabled:true,autoSchedule:false,
    remoteInspect:async()=>({releaseTag:'dqi-full-r6-oaf-test',contentVersion:'test',unifiedId:f.doc.unified_id}),
    remoteDownload:async()=>f.files});
  try{
    if(expected){await m.sync();assert.equal(m.status().loaded,true);assert.ok(await m.getIcon('wechat',{brandOnly:true}));
      assert.ok(await m.getIcon('wechat',{displayOnly:true}),'reviewed OAF image is display-eligible');
      for(const key of ['douyin','kuaishou']){
        const icon=await m.getIcon(key,{displayOnly:true});
        assert.ok(icon?.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),`${key} DQI symbolic artwork is display-eligible`);
        assert.equal(await m.getIcon(key,{brandOnly:true}),null,`${key} symbolic artwork is not a third-party brand mark`);
      }}
    else {await assert.rejects(m.sync(),{code:'DQI_UNIFIED_ICON_PROVENANCE_INVALID'});assert.equal(m.status().loaded,false);}
  }finally{m.close();await rm(root,{recursive:true,force:true});
    if(env===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=env;
    if(flag===undefined)delete process.env.DQI_TEST_UNIFIED_PREVIEW;else process.env.DQI_TEST_UNIFIED_PREVIEW=flag;}
}
test('R6 owner-only OAF icon accepted strictly as a display image',()=>run(fixture(),true));
test('R6 OAF unreviewed identity is rejected before activation',()=>run(fixture(doc=>{doc.provenance.wechat.reviewed=false;}),false));
test('R6 OAF version/source identity tampering is rejected',()=>run(fixture(doc=>{doc.provenance.wechat.archive_name='unknown-release.zip';}),false));
