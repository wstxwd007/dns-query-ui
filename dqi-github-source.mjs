/**
 * Read-only legacy GitHub Actions artifact source; disabled unless explicitly enabled.
 * No DNS data, analytics results, or logs are ever sent to GitHub.
 * This is explicitly candidate-only local evidence (never production-trusted intelligence).
 */
import { readFile, writeFile, mkdir, mkdtemp, rename, rm, lstat } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { githubSyncFailure, saveGithubSyncReceipt, readGithubSyncReceipt } from './dqi-sync-status.mjs';
import { inspectCandidateBundle, openCandidateForIsolatedTest, openCandidateForOfflineValidation, BUNDLE_FILES, V040_BUNDLE_FILES } from './dqi-readonly-adapter.mjs';
import { readDqiRepositoryConfig } from './dqi-repository-config.mjs';


export const DQI_ARTIFACT_NAMES=Object.freeze({
  'cn-priority':'dqi-v033-cn-priority-candidate-not-for-production',
  full:'dqi-v033-full-candidate-not-for-production'
});
export const DQI_V040_ARTIFACT_NAMES=Object.freeze({'cn-priority':'dqi-v040-cn-priority-candidate-not-for-production',full:'dqi-v040-full-candidate-not-for-production'});
export const DQI_V041_ARTIFACT_NAMES=Object.freeze({'cn-priority':'dqi-v041-cn-priority-candidate-not-for-production',full:'dqi-v041-full-candidate-not-for-production'});
const MAX_ARCHIVE=16*1024*1024,MAX_FILES=160,MAX_TOTAL=64*1024*1024;
const UNIFIED_FILES=['unified-manifest.json','candidate-bundle.json',...BUNDLE_FILES,'app-catalog/dns-app-catalog.sqlite','app-catalog/manifest.json','app-catalog/SHA256SUMS','icons/manifest.json'];
const ALLOWED_FILES=new Set(['publisher-signature.json','candidate-bundle.json',...V040_BUNDLE_FILES,...UNIFIED_FILES]);
function fail(code){throw Object.assign(new Error(code),{code});}
function equalSafePath(name){return /^[A-Za-z0-9._/-]+$/.test(name)&&!name.startsWith('/')&&!name.split('/').some(p=>['','..','.'].includes(p));}
function githubRedirect(url){
  let u;try{u=new URL(url);}catch{return false;}
  const host=u.hostname.toLowerCase();
  return u.protocol==='https:' && (host==='objects.githubusercontent.com'||host.endsWith('.actions.githubusercontent.com')
    ||host.endsWith('.githubusercontent.com')||host.endsWith('.blob.core.windows.net'));
}
function crc32(buffer){let c=~0;for(const b of buffer){c^=b;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (~c)>>>0;}
/** Extract only the fixed DQI inventory using ZIP central-directory bounds and CRC validation. */
export function readDqiArtifactZip(bytes,{unified=false}={}){
  if(!Buffer.isBuffer(bytes)||bytes.length>MAX_ARCHIVE||bytes.length<22)fail('DQI_GITHUB_ZIP_LIMIT');
  let eocd=-1;
  for(let p=bytes.length-22;p>=Math.max(0,bytes.length-65557);p--){if(bytes.readUInt32LE(p)===0x06054b50){eocd=p;break;}}
  if(eocd<0||bytes.readUInt16LE(eocd+4)||bytes.readUInt16LE(eocd+6))fail('DQI_GITHUB_ZIP_INVALID');
  const count=bytes.readUInt16LE(eocd+10),size=bytes.readUInt32LE(eocd+12),off=bytes.readUInt32LE(eocd+16);
  if(count>MAX_FILES+20||off+size>eocd)fail('DQI_GITHUB_ZIP_LIMIT');
  const files=new Map();let p=off,total=0;
  for(let i=0;i<count;i++){
    if(p+46>off+size||bytes.readUInt32LE(p)!==0x02014b50)fail('DQI_GITHUB_ZIP_INVALID');
    const flags=bytes.readUInt16LE(p+8),method=bytes.readUInt16LE(p+10),crc=bytes.readUInt32LE(p+16);
    const compressed=bytes.readUInt32LE(p+20),plain=bytes.readUInt32LE(p+24);
    const nlen=bytes.readUInt16LE(p+28),elen=bytes.readUInt16LE(p+30),clen=bytes.readUInt16LE(p+32);
    const local=bytes.readUInt32LE(p+42),external=bytes.readUInt32LE(p+38);
    if(p+46+nlen+elen+clen>off+size)fail('DQI_GITHUB_ZIP_INVALID');
    const name=bytes.toString('utf8',p+46,p+46+nlen);p+=46+nlen+elen+clen;
    if(name.endsWith('/'))continue;
    if(!(ALLOWED_FILES.has(name)||/^icons\/[a-z][a-z0-9-]{0,47}\.png$/.test(name))||!equalSafePath(name)||files.has(name)||flags&1||![0,8].includes(method)
       ||(external>>>16 & 0o170000)===0o120000)fail('DQI_GITHUB_ZIP_CONTENT');
    total+=plain;if(total>MAX_TOTAL||plain>32*1024*1024||compressed>MAX_ARCHIVE||files.size>=MAX_FILES)fail('DQI_GITHUB_ZIP_LIMIT');
    if(local+30>bytes.length||bytes.readUInt32LE(local)!==0x04034b50)fail('DQI_GITHUB_ZIP_INVALID');
    const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);
    if(start+compressed>bytes.length)fail('DQI_GITHUB_ZIP_INVALID');
    const packed=bytes.subarray(start,start+compressed);
    const data=method===8?inflateRawSync(packed,{maxOutputLength:Math.max(plain,1)}):Buffer.from(packed);
    if(data.length!==plain||crc32(data)!==crc)fail('DQI_GITHUB_ZIP_CORRUPT');
    files.set(name,data);
  }
  let binding;try{binding=JSON.parse(files.get('candidate-bundle.json')?.toString('utf8'));}catch{fail('DQI_GITHUB_ZIP_CONTENT');}
  let expected=unified?UNIFIED_FILES.filter(n=>n!=='icons/manifest.json'):['candidate-bundle.json',...(binding?.format==='dqi-candidate-bundle-v3'?V040_BUNDLE_FILES:BUNDLE_FILES)];
  if(unified && files.has('publisher-signature.json'))expected.push('publisher-signature.json');
  if(unified && files.has('icons/manifest.json')){
    let iconDoc;try{iconDoc=JSON.parse(files.get('icons/manifest.json').toString('utf8'));}catch{fail('DQI_GITHUB_ZIP_CONTENT');}
    if(iconDoc?.format!=='dqi-icon-pack-v1'||!Array.isArray(iconDoc.icons)||iconDoc.icons.length>128)fail('DQI_GITHUB_ZIP_CONTENT');
    const keys=new Set();
    for(const item of iconDoc.icons){
      if(!item||typeof item.key!=='string'||!/^[a-z][a-z0-9-]{0,47}$/.test(item.key)||keys.has(item.key)||item.file!==item.key+'.png')fail('DQI_GITHUB_ZIP_CONTENT');
      keys.add(item.key);expected.push('icons/'+item.file);
    }
    expected.push('icons/manifest.json');
  }
  if(unified){let m;try{m=JSON.parse(files.get('unified-manifest.json')?.toString('utf8'));}catch{fail('DQI_GITHUB_ZIP_CONTENT');}
    if(m.format!=='dqi-unified-full-v1'||m.profile!=='full'||m.candidate_only!==true||m.signed!==false)fail('DQI_GITHUB_ZIP_CONTENT');}
  if(files.size!==expected.length||expected.some(name=>!files.has(name)))fail('DQI_GITHUB_ZIP_INCOMPLETE');
  return files;
}
// Preserve the same actionable HTTP error at list, run, redirect and CDN stages.
function checkHttpResponse(res,download=false){
  if(res.ok)return;
  if(download&&[401,403,404,410].includes(res.status))fail('DQI_GITHUB_DOWNLOAD_UNAVAILABLE');
  const remaining=res.headers?.get('x-ratelimit-remaining');
  fail(res.status===401?'DQI_GITHUB_AUTH_FAILED':res.status===429||(res.status===403&&(remaining==='0'||res.headers?.get('retry-after')))?'DQI_GITHUB_RATE_LIMITED':res.status===403?'DQI_GITHUB_READ_PERMISSION_DENIED':res.status===404?'DQI_GITHUB_REPOSITORY_NOT_ACCESSIBLE':res.status===410?'DQI_GITHUB_ARTIFACT_EXPIRED':res.status>=500?'DQI_GITHUB_SERVICE_UNAVAILABLE':'DQI_GITHUB_API_FAILED');
}
export async function jsonResponse(url,token,fetchImpl){
  const res=await fetchImpl(url,{headers:{'accept':'application/vnd.github+json','authorization':'Bearer '+token,
    'x-github-api-version':'2022-11-28','user-agent':'dns-query-ui-dqi-github-reader'},redirect:'error',signal:AbortSignal.timeout(15000)});
  checkHttpResponse(res);
  // Real fetch Responses are bounded before parsing. Test doubles may expose json only.
  try{if(res.body){const bytes=await readBytes(res,2*1024*1024);return JSON.parse(bytes.toString('utf8'));}return await res.json();}catch(e){if(e.code)throw e;fail('DQI_GITHUB_API_INVALID');}
}
async function readBytes(response,limit){
  if(!response.ok||!response.body)fail('DQI_GITHUB_DOWNLOAD_FAILED');
  const n=Number(response.headers.get('content-length'));if(n>limit)fail('DQI_GITHUB_ZIP_LIMIT');
  const blocks=[];let size=0;for await(const block of response.body){size+=block.length;if(size>limit)fail('DQI_GITHUB_ZIP_LIMIT');blocks.push(block);}
  return Buffer.concat(blocks,size);
}
export async function downloadArtifact(url,token,fetchImpl,onStage=()=>{},artifactId,repository){
  onStage('artifact_redirect');
  let api;try{api=new URL(url);}catch{fail('DQI_GITHUB_URL_INVALID');}
  if(api.protocol!=='https:'||api.hostname!=='api.github.com'||api.port||api.username||api.password||api.search||api.hash||api.pathname!=='/repos/'+repository+'/actions/artifacts/'+artifactId+'/zip')fail('DQI_GITHUB_URL_INVALID');
  const r=await fetchImpl(url,{headers:{authorization:'Bearer '+token,accept:'application/vnd.github+json',
    'x-github-api-version':'2022-11-28','user-agent':'dns-query-ui-dqi-github-reader'},redirect:'manual',signal:AbortSignal.timeout(30000)});
  if(![301,302,307].includes(r.status)){checkHttpResponse(r);fail('DQI_GITHUB_DOWNLOAD_FAILED');}
  const location=r.headers.get('location');if(!location||!githubRedirect(location))fail('DQI_GITHUB_URL_INVALID');
  onStage('download');
  const data=await fetchImpl(location,{redirect:'error',signal:AbortSignal.timeout(30000)}); // NEVER forward PAT to CDN
  checkHttpResponse(data,true);
  return readBytes(data,MAX_ARCHIVE);
}
export async function tokenFromFile(tokenFile){
  if(!tokenFile||!resolve(tokenFile).startsWith('/data/')||resolve(tokenFile)!==tokenFile)fail('DQI_GITHUB_TOKEN_PATH');
  let st;try{st=await lstat(tokenFile);}catch(error){fail(error.code==='ENOENT'?'DQI_GITHUB_TOKEN_MISSING':'DQI_GITHUB_TOKEN_UNREADABLE');}
  if(!st.isFile()||st.isSymbolicLink()||st.size>512||(st.mode&0o077)!==0)fail('DQI_GITHUB_TOKEN_PERMISSIONS');
  let token;try{token=(await readFile(tokenFile,'utf8')).trim();}catch{fail('DQI_GITHUB_TOKEN_UNREADABLE');}
  if(!/^(ghp_|github_pat_)[A-Za-z0-9_]{20,}$/.test(token))fail('DQI_GITHUB_TOKEN_INVALID');
  return token;
}
function localRoot(root){return typeof root==='string'&&/^\/data\/[a-zA-Z0-9_./-]+$/.test(root)&&resolve(root)===root&&!root.split('/').includes('..');}
async function selectCandidate({tokenFile,profile,dataVersion,fetchImpl,tokenReader,markStage,repository}){
  repository=repository||readDqiRepositoryConfig()?.repository;
  if(!repository||!/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repository))fail('DQI_GITHUB_CONFIG_INVALID');
  if(process.env.DQI_GITHUB_EVIDENCE_PREVIEW!=='1')fail('DQI_GITHUB_NOT_ENABLED');
  if(!Object.hasOwn(DQI_ARTIFACT_NAMES,profile)||!['0.3.3','0.4.0','0.4.1'].includes(dataVersion))fail('DQI_GITHUB_CONFIG_INVALID');
  markStage('token_read');
  const token=await tokenReader(tokenFile);
  const name=(dataVersion==='0.4.1'?DQI_V041_ARTIFACT_NAMES:dataVersion==='0.4.0'?DQI_V040_ARTIFACT_NAMES:DQI_ARTIFACT_NAMES)[profile];
  const endpoint=`https://api.github.com/repos/${repository}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`;
  markStage('artifact_list');
  const artifacts=[];
  for(let page=1;page<=3;page++){
    const j=await jsonResponse(endpoint+(page===1?'':'&page='+page),token,fetchImpl);
    if(!Array.isArray(j.artifacts)||j.artifacts.length>100)fail('DQI_GITHUB_API_INVALID');
    artifacts.push(...j.artifacts);
    if(j.artifacts.length<100||Number.isSafeInteger(j.total_count)&&artifacts.length>=j.total_count)break;
  }
  const j={artifacts};
  // Do not rely on caller-controlled workflow labels. Only the expected artifact name/profile and a successful main workflow are valid.
  const candidates=j.artifacts.filter(a=>a.name===name&&!a.expired&&Number.isSafeInteger(a.id)&&a.id>0
    &&typeof a.created_at==='string'&&typeof a.archive_download_url==='string'
    &&Number.isFinite(Date.parse(a.created_at))&&Number.isSafeInteger(a.workflow_run?.id)&&a.workflow_run.id>0&&a.workflow_run?.head_branch==='main');
  candidates.sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
  if(!candidates.length)fail(j.artifacts.some(a=>a.name===name&&a.expired)?'DQI_GITHUB_ARTIFACT_EXPIRED':j.artifacts.some(a=>a.name===name)?'DQI_GITHUB_RUN_UNVERIFIED':'DQI_GITHUB_ARTIFACT_MISSING');
  // Prefer successfully completed artifacts; Actions may expose artifacts before run conclusion.
  let selected=null;
  for(const c of candidates.slice(0,10)){
    markStage('run_verify');
    const run=await jsonResponse(`https://api.github.com/repos/${repository}/actions/runs/${c.workflow_run.id}`,token,fetchImpl);
    if(run.name==='V2Fly candidate database (manual review only)'&&run.conclusion==='success'&&run.head_branch==='main') {selected=c;break;}
  }
  if(!selected)fail('DQI_GITHUB_RUN_UNVERIFIED');
  return {selected,token,repository};
}
/** Read-only remote version inspection. No archive is downloaded or activated. */
export async function inspectDqiGitHubOnline({tokenFile='/data/dqi-github.token',profile='full',dataVersion='0.3.3',fetchImpl=fetch,tokenReader=tokenFromFile,repository}={}){
  const {selected,repository:resolvedRepository}=await selectCandidate({tokenFile,profile,dataVersion,fetchImpl,tokenReader,markStage:()=>{},repository});
  return {profile,dataVersion,artifactId:selected.id,artifactName:selected.name,createdAt:selected.created_at,expiresAt:selected.expires_at||null,sourceConfigured:Boolean(resolvedRepository)};
}
async function fetchCandidate(options){
  const {selected,token,repository}=await selectCandidate(options);
  const bytes=await downloadArtifact(selected.archive_download_url,token,options.fetchImpl,options.markStage,selected.id,repository);
  options.markStage('unpack');
  return {files:readDqiArtifactZip(bytes),selected};
}

/** An unchanged GitHub artifact may reuse its previously validated, pinned SQLite bundle.
 * This never trusts the receipt by itself: the complete on-disk bundle is revalidated
 * (including SQLite schema, semantic identity and classification pin) before reuse.
 * Invalid or missing local state returns null so the regular verified download runs. */
export async function reusableGithubCandidate({root,profile,dataVersion,selected}){
  const receipt=await readGithubSyncReceipt(root,profile);
  if(!receipt||receipt.artifactId!==selected?.id||receipt.artifactCreatedAt!==selected.created_at)return null;
  try{
    const current=join(root,profile),check=inspectCandidateBundle(current,profile);
    if(check.manifest.version!==dataVersion+'-candidate'||check.bundle.classification_id!==receipt.classificationId)return null;
    const reader=openCandidateForOfflineValidation({bundleRoot:current,profile});
    try{if(reader.metadata?.classificationId!==receipt.classificationId)return null;}finally{reader.close();}
    const at=new Date().toISOString(),cacheGeneratedAt=check.manifest.created_at;
    const receiptPersisted=await saveGithubSyncReceipt(root,{profile,at,artifactId:selected.id,artifactCreatedAt:selected.created_at,cacheGeneratedAt,classificationId:receipt.classificationId});
    return {at,cacheGeneratedAt,receiptPersisted,profile,source:'github-actions',artifactId:selected.id,createdAt:selected.created_at,
      candidateOnly:true,originAuthenticatedBy:'GitHub token and TLS',signatureVerified:false,unchanged:true,
      classificationId:receipt.classificationId};
  }catch{return null;}
}

/** Explicit, local read-only diagnosis. Uses the identical authenticated download
 * chain and pinned offline validator, then removes its private temporary copy.
 * Never changes current/previous cache, receipt, active reader or DNS state. */
export async function diagnoseDqiGitHub({tokenFile='/data/dqi-github.token',profile='full',dataVersion='0.3.3',fetchImpl=fetch,tokenReader=tokenFromFile,repository}={}){
  let operation='configuration',stageRoot;
  const stages=[],started=performance.now(),markStage=value=>{operation=value;stages.push({stage:value,elapsedMs:Math.round(performance.now()-started)});};
  try{
    const {files,selected}=await fetchCandidate({tokenFile,profile,dataVersion,fetchImpl,tokenReader,markStage,repository});
    stageRoot=await mkdtemp(join(tmpdir(),'dqi-github-diagnose-'));
    for(const [name,data] of files){const target=join(stageRoot,name);await mkdir(resolve(target,'..'),{recursive:true,mode:0o700});await writeFile(target,data,{mode:0o600,flag:'wx'});}
    markStage('validate');
    const reader=openCandidateForOfflineValidation({bundleRoot:stageRoot,profile});
    let metadata;try{metadata=reader.metadata;if(metadata.databaseVersion!==dataVersion+'-candidate')fail('DQI_GITHUB_PROFILE_VERSION_MISMATCH');}finally{reader.close();}
    markStage('complete');
    return {format:'dqi-github-local-diagnosis-v1',ok:true,profile,dataVersion,stages,artifactId:selected.id,classificationId:metadata.classificationId,recordCount:metadata.recordCount,candidateOnly:true,signatureVerified:false,cacheChanged:false};
  }catch(error){const e=githubSyncFailure(error,operation);return {format:'dqi-github-local-diagnosis-v1',ok:false,profile:Object.hasOwn(DQI_ARTIFACT_NAMES,profile)?profile:null,dataVersion:['0.3.3','0.4.0','0.4.1'].includes(dataVersion)?dataVersion:null,stages,errorCode:e.code,stage:e.stage,operation:e.operation,networkCode:e.networkCode,cacheChanged:false};}
  finally{if(stageRoot)await rm(stageRoot,{recursive:true,force:true});}
}

/**
 * Each refresh is user-authorized by the DQI_GITHUB_EVIDENCE_PREVIEW=1 runtime flag.
 * A profile's last-good directory is preserved until a fully validated replacement exists.
 * Refuse newer classification IDs until reviewed pins in the adapter are updated.
 */
export async function syncDqiFromGitHub({root='/data/dqi-github',tokenFile='/data/dqi-github.token',profile='full',dataVersion='0.3.3',fetchImpl=fetch,onStage=()=>{},tokenReader=tokenFromFile,repository}={}){
  let operation='configuration';
  const markStage=value=>{operation=value;onStage(value);};
  try{
  if(!localRoot(root))fail('DQI_GITHUB_CONFIG_INVALID');
  const {selected,token,repository:resolvedRepository}=await selectCandidate({tokenFile,profile,dataVersion,fetchImpl,tokenReader,markStage,repository});
  markStage('cache_verify');
  const reused=await reusableGithubCandidate({root,profile,dataVersion,selected});
  if(reused){markStage('cache_reuse');return reused;}
  const bytes=await downloadArtifact(selected.archive_download_url,token,fetchImpl,markStage,selected.id,resolvedRepository);
  markStage('unpack');
  const files=readDqiArtifactZip(bytes);
  await mkdir(root,{recursive:true,mode:0o700});
  const stages=join(root,'.staging-');const stage=await mkdtemp(stages);
  try{
    for(const [name,data] of files){
      const target=join(stage,name);await mkdir(resolve(target,'..'),{recursive:true,mode:0o700});
      await writeFile(target,data,{mode:0o600,flag:'wx'});
    }
    // Validates full source inventory, schema, hash and pinned classification identity; not a publisher signature.
    operation='validate';onStage(operation);
    const check=inspectCandidateBundle(stage,profile);
    if(check.manifest.version!==dataVersion+'-candidate')fail('DQI_GITHUB_PROFILE_VERSION_MISMATCH');
    const reader=openCandidateForIsolatedTest({bundleRoot:stage,profile,githubPreview:true});
    reader.close();
    operation='cache_publish';onStage(operation);
    const current=join(root,profile),back=join(root,'.previous-'+profile),pending=join(root,'.incoming-'+profile+'-'+randomUUID());
    await rename(stage,pending);
    await rm(back,{recursive:true,force:true});
    try{await rename(current,back);}catch(e){if(e.code!=='ENOENT')throw e;}
    try{await rename(pending,current);}catch(e){try{await rename(back,current);}catch{}throw e;}
    const at=new Date().toISOString(), cacheGeneratedAt=check.manifest.created_at;
    const receiptPersisted=await saveGithubSyncReceipt(root,{profile,at,artifactId:selected.id,artifactCreatedAt:selected.created_at,cacheGeneratedAt,classificationId:check.bundle.classification_id});
    return {at,cacheGeneratedAt,receiptPersisted,profile,source:'github-actions',artifactId:selected.id,createdAt:selected.created_at,
      candidateOnly:true,originAuthenticatedBy:'GitHub token and TLS',signatureVerified:false,unchanged:false,
      classificationId:check.bundle.classification_id};
  }finally{await rm(stage,{recursive:true,force:true});}
  }catch(error){throw githubSyncFailure(error,operation);}
}
