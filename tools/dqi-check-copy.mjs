// Validates a PRE-EXISTING clean shutdown copy; never creates a live snapshot.
import { lstatSync, readdirSync, readFileSync, openSync, readSync, closeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
export function validateConsistentCopy(root) {
  if(lstatSync(root).isSymbolicLink())throw Error('Invalid offline copy');
  const declarationPath=path.join(root,'CONSISTENT-COPY.json');
  if(lstatSync(declarationPath).size>8*1024*1024)throw Error('Declaration budget exceeded');
  const declaration=JSON.parse(readFileSync(declarationPath,'utf8'));
  if(declaration.format!=='dqi-consistent-copy-v1'||declaration.method!=='clean-shutdown-copy'
      ||declaration.source_state!=='stopped'||!Number.isFinite(Date.parse(declaration.captured_at))
      ||!declaration.file_sha256||Array.isArray(declaration.file_sha256))throw Error('Invalid offline declaration');
  const found={};let bytes=0,files=0;
  function digest(file){const h=createHash('sha256'),buffer=Buffer.alloc(65536),fd=openSync(file,'r');
    try{for(let n;(n=readSync(fd,buffer,0,buffer.length,null))>0;)h.update(buffer.subarray(0,n));return h.digest('hex');}finally{closeSync(fd);}}
  function visit(dir){for(const name of readdirSync(dir)){
    const p=path.join(dir,name),info=lstatSync(p),relative=path.relative(root,p).split(path.sep).join('/');
    if(info.isSymbolicLink()||(!info.isDirectory()&&!info.isFile()))throw Error('Unsafe offline member');
    if(info.isDirectory()){visit(p);continue;}
    if(relative==='CONSISTENT-COPY.json')continue;
    if(info.nlink!==1||relative.endsWith('.wal')||relative.endsWith('-wal')||relative.endsWith('-shm'))throw Error('Copy is not clean');
    bytes+=info.size;if(bytes>512*1024*1024||++files>20000)throw Error('Offline size budget exceeded');
    found[relative]=digest(p);
  }}
  visit(root);
  if(!found['settings.sqlite']||!found['dns-hot.duckdb']||Object.keys(found).length!==Object.keys(declaration.file_sha256).length
     ||Object.entries(found).some(([k,v])=>declaration.file_sha256[k]!==v))throw Error('Offline hashes do not match');
  return {validated:true,files:Object.keys(found).length,bytes,consistency:'operator-declared clean shutdown, byte inventory checked; no live-copy certification'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{console.log(JSON.stringify(validateConsistentCopy(process.argv[2])));}catch{console.error('DQI_OFFLINE_COPY_REFUSED');process.exitCode=1;}
}
