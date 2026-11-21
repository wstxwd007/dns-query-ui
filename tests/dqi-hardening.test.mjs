import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,cp,readFile,writeFile,rm,symlink,unlink} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';import {createHash} from 'node:crypto';
import {openCandidateForIsolatedTest,inspectCandidateBundle,safeFile} from '../dqi-readonly-adapter.mjs';
const source=new URL('./fixtures/dqi-v033/cn-priority',import.meta.url).pathname;
async function modified(t){process.env.DQI_ISOLATED_TEST='1';const root=await mkdtemp('/tmp/dqi-isolated-hardening-');await cp(source,root,{recursive:true});t.after(async()=>{await rm(root,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;});return root;}
async function repack(root){
  const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
  const db=await readFile(root+'/candidate-db/intelligence.sqlite'),manifest=JSON.parse(await readFile(root+'/candidate-db/manifest.json','utf8'));
  manifest.assets[0]={name:'intelligence.sqlite',bytes:db.length,sha256:hash(db)};await writeFile(root+'/candidate-db/manifest.json',JSON.stringify(manifest));
  const bundle=JSON.parse(await readFile(root+'/candidate-bundle.json','utf8'));
  for(const name of Object.keys(bundle.files)){const data=await readFile(root+'/'+name);bundle.files[name]={bytes:data.length,sha256:hash(data)};}
  await writeFile(root+'/candidate-bundle.json',JSON.stringify(bundle));
}
function open(root){return openCandidateForIsolatedTest({bundleRoot:root,profile:'cn-priority',isolated:true,allowUnsignedCandidate:true});}
test('unsafe paths and symlinked mandatory files are rejected before SQLite opens',async t=>{
  const root=await modified(t);assert.throws(()=>safeFile(root,'../candidate-bundle.json'),/DQI_UNSAFE_PATH/);
  const member=root+'/profile/purposes.json';await unlink(member);await symlink(source+'/profile/purposes.json',member);assert.throws(()=>open(root),/DQI_UNSAFE_FILE/);
});
test('unknown schema cannot be made valid by rewriting unsigned file hashes',async t=>{
  const root=await modified(t);const p=root+'/candidate-db/manifest.json',m=JSON.parse(await readFile(p,'utf8'));m.schema_version=999;await writeFile(p,JSON.stringify(m));await repack(root);assert.throws(()=>open(root),/DQI_MANIFEST_MISMATCH/);
});
test('SQLite view/trigger injection is rejected even after all unsigned hashes are rewritten',async t=>{
  const root=await modified(t);const db=new DatabaseSync(root+'/candidate-db/intelligence.sqlite');db.exec('CREATE VIEW injected AS SELECT * FROM metadata');db.close();await repack(root);assert.throws(()=>open(root),/DQI_SQLITE_SCHEMA/);
});
test('semantic identity is recomputed independently of unsigned SQLite file hash',async t=>{
  const root=await modified(t);const db=new DatabaseSync(root+'/candidate-db/intelligence.sqlite');db.exec("UPDATE indicators SET service='Forged' WHERE domain='jd.com'");db.close();await repack(root);assert.throws(()=>open(root),/DQI_CONTENT_IDENTITY_MISMATCH/);
});
test('live WAL sidecars are refused without opening them',async t=>{
  const root=await modified(t);await writeFile(root+'/candidate-db/intelligence.sqlite-wal','');assert.throws(()=>inspectCandidateBundle(root,'cn-priority'),/DQI_WAL_DATABASE_REJECTED/);
});
test('displayed source commit must agree with content-bound SQLite source rows, not only loose metadata',async t=>{
  const root=await modified(t);const fake='f'.repeat(40);
  const b=JSON.parse(await readFile(root+'/candidate-bundle.json','utf8'));b.source_commit=fake;await writeFile(root+'/candidate-bundle.json',JSON.stringify(b));
  const p=root+'/candidate-input/import-report.json',report=JSON.parse(await readFile(p,'utf8'));report.source_commit=fake;await writeFile(p,JSON.stringify(report));
  await writeFile(root+'/upstream/V2FLY-COMMIT',fake+'\n');await repack(root);assert.throws(()=>open(root),/DQI_SOURCE_IDENTITY_MISMATCH/);
});
