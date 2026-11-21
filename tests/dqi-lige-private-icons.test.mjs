import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {readFileSync} from 'node:fs';
import {readDqiArtifactZip} from '../dqi-github-source.mjs';
import {verifyUnifiedDirectory} from '../dqi-unified-source.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':
  value&&typeof value==='object'?'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}':JSON.stringify(value);
const LIGE_REPOSITORY='lige47/lige_icon';
const LIGE_LICENSE='NOASSERTION; attribution-required; private-use-only';
const LIGE_INDEX_URL='https://github.com/lige47/lige_icon/blob/main/ligeicon.json';
const COMMIT='0123456789abcdef0123456789abcdef01234567';
const INDEX_SHA='a'.repeat(64);
const fixtureZip=readFileSync(new URL('./fixtures/dqi-unified-r5-icon-synthetic.zip',import.meta.url));

function makeFiles(mutate=()=>{}){
  const files=new Map(readDqiArtifactZip(fixtureZip,{unified:true}));
  const icons=JSON.parse(files.get('icons/manifest.json').toString('utf8'));
  const row=icons.icons.find(item=>item.key==='kuaishou');
  const png=files.get('icons/kuaishou.png');
  row.source=LIGE_REPOSITORY;
  row.license=LIGE_LICENSE;
  row.kind='brand-mark-third-party-trademark';
  icons.provenance={...(icons.provenance||{}),kuaishou:{
    key:'kuaishou',catalog:'lige-icon',reviewed:true,trademark_notice:true,
    upstream_file:'kuaishou.png',local_file:'lige-kuaishou.png',
    upstream_path:'icon/03CNSoft/kuaishou.png',upstream_name:'kuaishou',
    commit:COMMIT,sha256:sha(png),
    source_url:`https://raw.githubusercontent.com/${LIGE_REPOSITORY}/${COMMIT}/icon/03CNSoft/kuaishou.png`,
    redistribution_reviewed:false,license:LIGE_LICENSE,personal_use_only:true,
    attribution_required:true,attribution:'离歌图标库（GitHub: lige47/lige_icon）；转载注明出处',
    review_scope:'private display only; community artwork; no official-brand or endorsement claim',
    review_status:'source-and-app-mapping-reviewed; upstream artwork rights not independently verified',
    app_id:'kuaishou',icon_key:'kuaishou',index_url:LIGE_INDEX_URL,
    index_commit:COMMIT,index_sha256:INDEX_SHA,
  }};
  mutate(icons.provenance.kuaishou,row);
  const iconBytes=Buffer.from(JSON.stringify(icons));
  files.set('icons/manifest.json',iconBytes);
  const manifest=JSON.parse(files.get('unified-manifest.json').toString('utf8'));
  manifest.files['icons/manifest.json']={bytes:iconBytes.length,sha256:sha(iconBytes)};
  manifest.unified_id='dqi-unified-'+sha(Buffer.from(canonical(Object.fromEntries(
    ['core_classification_id','app_content_sha256','files','profile'].map(k=>[k,manifest[k]])
  ))));
  files.set('unified-manifest.json',Buffer.from(JSON.stringify(manifest)));
  return files;
}

async function verifyFiles(t,files){
  const root=await mkdtemp(join(tmpdir(),'dqi-lige-ui-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  for(const [name,bytes] of files){
    const target=join(root,name);
    await mkdir(dirname(target),{recursive:true});
    await writeFile(target,bytes);
  }
  const oldNodeEnv=process.env.NODE_ENV;
  const oldPreview=process.env.DQI_TEST_UNIFIED_PREVIEW;
  process.env.NODE_ENV='test';
  process.env.DQI_TEST_UNIFIED_PREVIEW='1';
  try{return await verifyUnifiedDirectory(root,{trustFile:join(root,'missing-owner-trust.json')});}
  finally{
    if(oldNodeEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldNodeEnv;
    if(oldPreview===undefined)delete process.env.DQI_TEST_UNIFIED_PREVIEW;else process.env.DQI_TEST_UNIFIED_PREVIEW=oldPreview;
  }
}

test('Lige private-use icon provenance is accepted and mapped to the exact App Catalog icon_key',async t=>{
  const result=await verifyFiles(t,makeFiles());
  t.after(()=>{result.reader.close();result.coreReader.close();});
  assert.ok(result.metadata.displayIconKeys.includes('kuaishou'));
  assert.ok(result.metadata.brandIconKeys.includes('kuaishou'));
  assert.equal(result.reader.getApp('kuaishou').icon_key,'kuaishou');
  assert.equal(result.metadata.publisher.authenticated,false,'unsigned fixture remains a candidate, not authenticated');
});

test('Lige app_id/icon_key mismatch is rejected even before publisher authentication',async t=>{
  await assert.rejects(verifyFiles(t,makeFiles(provenance=>{provenance.app_id='tencent-video';})),
    error=>error.code==='DQI_UNIFIED_ICON_PROVENANCE_INVALID');
});

test('Lige rights claims cannot be upgraded to redistribution permission',async t=>{
  await assert.rejects(verifyFiles(t,makeFiles(provenance=>{provenance.redistribution_reviewed=true;})),
    error=>error.code==='DQI_UNIFIED_ICON_PROVENANCE_INVALID');
});

test('Lige source URL must be pinned to the reviewed repository, commit and path',async t=>{
  await assert.rejects(verifyFiles(t,makeFiles(provenance=>{provenance.source_url='https://attacker.invalid/kuaishou.png';})),
    error=>error.code==='DQI_UNIFIED_ICON_PROVENANCE_INVALID');
});

test('Lige index and asset identities must be full immutable hashes',async t=>{
  await assert.rejects(verifyFiles(t,makeFiles(provenance=>{provenance.index_commit='main';})),
    error=>error.code==='DQI_UNIFIED_ICON_PROVENANCE_INVALID');
});
