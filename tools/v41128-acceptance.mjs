/** Reproducible local acceptance, explicit exit status per step. No deployment. */
import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import path from 'node:path';
const out=path.resolve(process.argv[2]||'acceptance-results');mkdirSync(out,{recursive:true});
const report={node:process.version,platform:process.platform,arch:process.arch,real_qnap:'NOT TESTED',steps:[]};
if(Number(process.versions.node.split('.')[0])<24)throw Error('Node 24+ required');
for(const [name,args] of [['npm-ci',['ci','--no-audit','--no-fund']],['static-check',['run','check']],['npm-test',['test']],['release-verification',['run','verify:release']]]){
 const started=Date.now(),r=spawnSync('npm',args,{encoding:'utf8',maxBuffer:32*1024*1024});
 writeFileSync(path.join(out,name+'.log'),(r.stdout||'')+(r.stderr||''));
 report.steps.push({name,exitCode:r.status,signal:r.signal,elapsedMs:Date.now()-started});
 console.log(name+': '+(r.status===0?'PASS':'FAIL'));if(r.status!==0)break;
}
const imports=spawnSync(process.execPath,['--input-type=module','-e','await import("./dqi-full-release-source.mjs"); await import("./server.mjs"); const {DuckDBInstance}=await import("@duckdb/node-api"); await DuckDBInstance.create(":memory:"); console.log("RUNTIME_IMPORTS_AND_NATIVE=PASS")'],{encoding:'utf8'});
writeFileSync(path.join(out,'runtime-imports.log'),(imports.stdout||'')+(imports.stderr||''));report.steps.push({name:'runtime-imports-linux-glibc',exitCode:imports.status});
const docker=spawnSync('docker',['version','--format','{{.Server.Version}}'],{encoding:'utf8'});report.docker=docker.status===0?'AVAILABLE_NOT_BUILT':'NOT TESTED: Docker engine unavailable';
report.status=report.steps.length===5&&report.steps.every(x=>x.exitCode===0)?'LOCAL_CHECKS_PASS':'FAIL';writeFileSync(path.join(out,'results.json'),JSON.stringify(report,null,2)+'\n');if(report.status==='FAIL')process.exitCode=1;
