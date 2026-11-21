import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openDqiAppCatalog } from '../dqi-app-catalog-reader.mjs';

const fixture=resolve('tests/fixtures/dqi-app-r3');

test('App Catalog R2 is verified and candidate-only by default',()=>{
  const reader=openDqiAppCatalog(fixture);
  try {
    assert.equal(reader.metadata.appCount,49);
    assert.equal(reader.metadata.candidateCount,15);
    assert.equal(reader.metadata.reviewedCount,0);
    assert.equal(reader.listApps(100).length,49);
    assert.equal(reader.lookup('wechat.com').status,'unclassified');
    assert.equal(reader.lookup('unrelated.invalid').status,'unclassified');
    assert.equal(reader.lookup('weixin.qq.com',{includeCandidates:true}).primary_app,'wechat');
  } finally {reader.close();}
});

test('SQLite tampering is rejected by hash check',()=>{
  const dir=mkdtempSync(join(tmpdir(),'dqi-unified-test-'));
  try {
    for(const n of ['dns-app-catalog.sqlite','manifest.json']) cpSync(join(fixture,n),join(dir,n));
    const file=join(dir,'dns-app-catalog.sqlite');
    writeFileSync(file,Buffer.concat([readFileSync(file),Buffer.from('tamper')]));
    assert.throws(()=>openDqiAppCatalog(dir),/DQI_APP_ASSET_INVALID/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('unified archive parser accepts exact inventory and does not mistake it for legacy',async()=>{
  const { readDqiArtifactZip }=await import('../dqi-github-source.mjs');
  const zip=readFileSync(resolve('tests/fixtures/dqi-unified-r3-full-synthetic.zip'));
  const files=readDqiArtifactZip(zip,{unified:true});
  assert(files.has('unified-manifest.json'));
  assert(files.has('app-catalog/dns-app-catalog.sqlite'));
  assert.throws(()=>readDqiArtifactZip(zip));
  const modified=Buffer.from(zip);
  const start=30+modified.readUInt16LE(26)+modified.readUInt16LE(28);
  modified[start+4]^=0x01;
  assert.throws(()=>readDqiArtifactZip(modified,{unified:true}));
});
