import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,access} from 'node:fs/promises';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';
const root=new URL('..',import.meta.url).pathname;
test('R32 local QNAP helper uses image-only overrides, verifies backup and refuses missing prerequisites',async t=>{
 const tmp=await mkdtemp('/tmp/r32-docker-stub-');t.after(()=>rm(tmp,{recursive:true,force:true}));
 const log=path.join(tmp,'calls');await writeFile(path.join(tmp,'docker'),'#!/bin/sh\nprintf "%s\\n" "$*" >> "$STUB_LOG"\ncase "$*" in *State.Running*) echo true;; *sourceFingerprint*) echo r41131-123456789abc 123456789abc;; esac\n',{mode:0o700});
 const env={...process.env,PATH:tmp+':'+process.env.PATH,STUB_LOG:log,R32_BACKUP_DIR:path.join(tmp,'backup')};
 const run=operation=>spawnSync('sh',['tools/qnap-dns-r32.sh',operation],{cwd:root,env,encoding:'utf8'});
 assert.equal(run('help').status,0);await assert.rejects(access(log));assert.equal(run('status').status,0);assert.equal(run('build').status,0);
 assert.notEqual(run('backup').status,0);assert.notEqual(run('upgrade').status,0);assert.notEqual(run('rollback').status,0);
 const calls=await readFile(log,'utf8');assert.match(calls,/--pull=false --build-arg DQI_BUILD_REVISION=r41131-[a-f0-9]{12}/);assert.doesNotMatch(calls,/compose|push|login| stop | rm /);
 const source=await readFile(path.join(root,'tools/qnap-dns-r32.sh'),'utf8');assert.match(source,/sha256sum -c SHA256SUMS/);assert.match(source,/pull_policy: never/);assert.doesNotMatch(source,/environment:|volumes:|ports:|network_mode:/);
});
test('R32 full-app loopback preview serves real production assets and synthetic APIs then exits cleanly',async t=>{
 const child=spawn(process.execPath,['tools/r32-local-preview.mjs'],{cwd:root,stdio:['ignore','pipe','pipe']});let output='',errors='';child.stdout.on('data',x=>output+=x);child.stderr.on('data',x=>errors+=x);
 const exited=once(child,'exit');t.after(()=>{if(child.exitCode===null)child.kill('SIGTERM');});
 const deadline=Date.now()+20000;while(!output.match(/http:\/\/127\.0\.0\.1:(\d+)/)&&child.exitCode===null&&Date.now()<deadline)await new Promise(r=>setTimeout(r,25));
 const match=output.match(/http:\/\/127\.0\.0\.1:(\d+)/);assert.ok(match,errors);const base=match[0],headers={authorization:'Basic '+Buffer.from('preview:synthetic-only').toString('base64')};
 const health=await(await fetch(base+'/healthz')).json();assert.equal(health.schemaVersion,4111);assert.match(health.buildRevision,/^r41131-[a-f0-9]{12}$/);
 for(const url of['/','/assets/app-v4.11.31.js','/assets/app-v4.11.31.css','/api/behavior?window=24h']){const response=await fetch(base+url,{headers});assert.equal(response.status,200,url);if(url.startsWith('/api/behavior')){const value=await response.json();assert.ok(value.clients.length);for(const c of value.clients)assert.equal(c.current.actual,c.current.total-c.current.blocked);}}
 child.kill('SIGTERM');const[code,signal]=await exited;assert.equal(code,0,errors);assert.equal(signal,null);
});
