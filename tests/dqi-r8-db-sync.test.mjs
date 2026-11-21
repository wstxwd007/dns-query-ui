import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {reusableGithubCandidate} from '../dqi-github-source.mjs';
import {saveGithubSyncReceipt,readGithubSyncReceipt} from '../dqi-sync-status.mjs';
import {inspectCandidateBundle} from '../dqi-readonly-adapter.mjs';

const source=new URL('./fixtures/dqi-v041/cn-priority',import.meta.url).pathname;
const selected={id:8401,created_at:'2026-11-03T00:00:00Z'};
async function setup(t){
  const root=await mkdtemp(join(tmpdir(),'dqi-r8-reuse-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await cp(source,join(root,'cn-priority'),{recursive:true});
  const bundle=inspectCandidateBundle(join(root,'cn-priority'),'cn-priority');
  const receipt={profile:'cn-priority',at:'2026-11-03T12:00:00Z',artifactId:selected.id,artifactCreatedAt:selected.created_at,cacheGeneratedAt:bundle.manifest.created_at,classificationId:bundle.bundle.classification_id};
  assert.equal(await saveGithubSyncReceipt(root,receipt),true);
  return {root,receipt};
}
test('v041 same GitHub artifact reuses a fully verified, pinned local SQLite without rewriting the bundle',async t=>{
  const {root,receipt}=await setup(t);
  const before=await readFile(join(root,'cn-priority/candidate-db/intelligence.sqlite'));
  const reused=await reusableGithubCandidate({root,profile:'cn-priority',dataVersion:'0.4.1',selected});
  assert.equal(reused.unchanged,true);
  assert.equal(reused.classificationId,receipt.classificationId);
  assert.equal(reused.artifactId,selected.id);
  assert.equal(reused.signatureVerified,false);
  assert.equal(reused.candidateOnly,true);
  assert.deepEqual(await readFile(join(root,'cn-priority/candidate-db/intelligence.sqlite')),before);
  assert.ok(Date.parse((await readGithubSyncReceipt(root,'cn-priority')).at)>=Date.parse(receipt.at));
});
test('never reuse database for a new remote artifact, mismatched version or modified receipt identity',async t=>{
  const {root,receipt}=await setup(t);
  assert.equal(await reusableGithubCandidate({root,profile:'cn-priority',dataVersion:'0.4.1',selected:{...selected,id:8402}}),null);
  assert.equal(await reusableGithubCandidate({root,profile:'cn-priority',dataVersion:'0.4.0',selected}),null);
  await saveGithubSyncReceipt(root,{...receipt,classificationId:'dqi-class-'+'f'.repeat(64)});
  assert.equal(await reusableGithubCandidate({root,profile:'cn-priority',dataVersion:'0.4.1',selected}),null);
});
test('corrupted local database is never reused, even with matching artifact ID and receipt',async t=>{
  const {root}=await setup(t),db=join(root,'cn-priority/candidate-db/intelligence.sqlite');
  const bytes=await readFile(db);bytes[bytes.length-80]^=0xff;await writeFile(db,bytes);
  assert.equal(await reusableGithubCandidate({root,profile:'cn-priority',dataVersion:'0.4.1',selected}),null);
});
test('unified settings checks one durable release source and keeps legacy cache display-only',async()=>{
  const {readFileSync}=await import('node:fs');
  const settings=readFileSync(new URL('../src/components/DqiSettings.svelte',import.meta.url),'utf8');
  assert.match(settings,/type="url" placeholder=/);
  assert.match(settings,/api\/dqi\/unified\/source-config/);
  assert.match(settings,/unified\.lastOnlineSuccess\.releaseTag/);
  assert.match(settings,/status === "failed"/);
  assert.match(settings,/旧版本离线回退/);
  assert.match(settings,/已完成 Ed25519 发布来源认证不代表分类准确率/);
  assert.doesNotMatch(settings,/\/api\/dqi\/control/);
  assert.doesNotMatch(settings,/\/api\/dqi\/sync/);
  assert.match(settings,/\/api\/dqi\/unified\/sync/);
});
