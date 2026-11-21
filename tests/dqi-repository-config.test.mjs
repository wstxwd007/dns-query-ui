import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,stat,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {readDqiRepositoryConfig,writeDqiRepositoryConfig} from '../dqi-repository-config.mjs';
test('repository config accepts only canonical GitHub owner/repo URLs and persists privately',async()=>{
  const root=await mkdtemp(join(tmpdir(),'dqi-repo-config-')),file=join(root,'source.json');
  try{
    const saved=writeDqiRepositoryConfig('https://github.com/example-owner/example-dqi/',{file});
    assert.deepEqual(saved,{repository:'example-owner/example-dqi',url:'https://github.com/example-owner/example-dqi'});
    assert.deepEqual(readDqiRepositoryConfig(file),saved);
    assert.equal((await stat(file)).mode&0o777,0o600);
  }finally{await rm(root,{recursive:true,force:true});}
});
test('repository config rejects arbitrary hosts, paths, credentials and URL modifiers',()=>{
  for(const value of ['https://github.com.evil.test/a/b','https://github.com/a/b/tree/main','https://user:pass@github.com/a/b',
    'https://github.com/a/b?download=1','https://github.com/a/b#fragment','http://github.com/a/b','https://github.com/a/..',
    'https://raw.githubusercontent.com/a/b/main/file.zip','a/b/extra',''])assert.throws(()=>writeDqiRepositoryConfig(value,{file:'/tmp/dqi-invalid-config.json'}));
});
