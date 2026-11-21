/** Legacy unsigned GitHub Release reader. Mainline updates use the signed Publisher Channel v1 reader. */
import { createHash } from 'node:crypto';
import { jsonResponse, tokenFromFile, readDqiArtifactZip } from './dqi-github-source.mjs';
import { readDqiRepositoryConfig } from './dqi-repository-config.mjs';
import { normalizePublisherRepository } from './dqi-publisher-channel.mjs';

export const FULL_ARCHIVE='dqi-unified-full.zip';
export const FULL_INDEX='dqi-unified-full-index.json';
const MAX_ZIP=16*1024*1024;
function fail(code){throw Object.assign(new Error(code),{code});}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
function cdnAllowed(url){try{
  const u=new URL(url),host=u.hostname.toLowerCase();
  return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
    (host==='release-assets.githubusercontent.com'||host==='objects.githubusercontent.com'||host.endsWith('.releases.githubusercontent.com'));
}catch{return false;}}
async function bytesWithin(response, limit){
  if(!response.ok||!response.body)fail('DQI_RELEASE_DOWNLOAD_FAILED');
  const n=Number(response.headers?.get('content-length'));
  if(Number.isFinite(n)&&n>limit)fail('DQI_RELEASE_TOO_LARGE');
  let size=0;const parts=[];
  for await(const part of response.body){size+=part.byteLength;if(size>limit)fail('DQI_RELEASE_TOO_LARGE');parts.push(part);}
  return Buffer.concat(parts,size);
}
async function releaseAsset(asset,token,fetchImpl,limit,apiBase){
  const id=asset.id;
  if(!Number.isSafeInteger(id)||id<=0||asset.state!=='uploaded'||!Number.isSafeInteger(asset.size)||asset.size>limit)fail('DQI_RELEASE_ASSET_INVALID');
  const url=`${apiBase}/releases/assets/${id}`;
  const r=await fetchImpl(url,{headers:{accept:'application/octet-stream',authorization:'Bearer '+token,
    'user-agent':'dns-query-ui-dqi-release-reader','x-github-api-version':'2022-11-28'},
    redirect:'manual',signal:AbortSignal.timeout(30000)});
  if(![301,302,307].includes(r.status))fail('DQI_RELEASE_REDIRECT_INVALID');
  const location=r.headers?.get('location');
  if(!location||!cdnAllowed(location))fail('DQI_RELEASE_REDIRECT_INVALID');
  // GitHub token must NEVER be forwarded to object/CDN storage.
  const response=await fetchImpl(location,{redirect:'error',signal:AbortSignal.timeout(45000)});
  const bytes=await bytesWithin(response,limit);
  if(bytes.length!==asset.size)fail('DQI_RELEASE_SIZE_INVALID');
  if(typeof asset.digest==='string'&&/^sha256:[a-f0-9]{64}$/.test(asset.digest)&&sha(bytes)!==asset.digest.slice(7))fail('DQI_RELEASE_DIGEST_INVALID');
  return bytes;
}

/** Fetch just the newest release and its small content index, not the database. */
export async function inspectFullRelease({tokenFile='/data/dqi-github.token',tokenReader=tokenFromFile,fetchImpl=fetch,repository}={}){
  repository=normalizePublisherRepository(repository||readDqiRepositoryConfig()?.repository);
  const apiBase='https://api.github.com/repos/'+repository;
  const token=await tokenReader(tokenFile);
  const release=await jsonResponse(`${apiBase}/releases/latest`,token,fetchImpl);
  if(release.draft===true||release.prerelease===true||!/^dqi-full-[a-f0-9]{32}$/.test(release.tag_name||'')||
     !Array.isArray(release.assets)||release.assets.length>20)fail('DQI_RELEASE_METADATA_INVALID');
  const pick=name=>{
    const found=release.assets.filter(a=>a.name===name);
    if(found.length!==1)fail('DQI_RELEASE_METADATA_INVALID');return found[0];
  };
  const archive=pick(FULL_ARCHIVE),indexAsset=pick(FULL_INDEX);
  const indexBytes=await releaseAsset(indexAsset,token,fetchImpl,65536,apiBase);
  let index;try{index=JSON.parse(indexBytes.toString('utf8'));}catch{fail('DQI_RELEASE_METADATA_INVALID');}
  if(index.format!=='dqi-full-release-index-v1'||index.tag!==release.tag_name||
     index.tag!=='dqi-full-'+String(index.effective_data_sha256).slice(0,32)||
     !/^[a-f0-9]{64}$/.test(index.effective_data_sha256)||
     index.asset!==FULL_ARCHIVE||index.asset_bytes!==archive.size||
     !/^[a-f0-9]{64}$/.test(index.asset_sha256)||
     index.candidate_only!==true||index.signed!==false||
     !/^dqi-unified-[a-f0-9]{64}$/.test(index.unified_id||''))fail('DQI_RELEASE_METADATA_INVALID');
  return {releaseTag:release.tag_name,contentVersion:index.effective_data_sha256,
    unifiedId:index.unified_id,apps:index.apps,coreRecordCount:index.core_record_count,
    createdAt:release.published_at??release.created_at??null,repository,
    assetName:FULL_ARCHIVE,assetSha256:index.asset_sha256,
    token,archive};
}

export async function downloadFullRelease(remote,{fetchImpl=fetch}={}){
  const repository=normalizePublisherRepository(remote.repository);
  const bytes=await releaseAsset(remote.archive,remote.token,fetchImpl,MAX_ZIP,'https://api.github.com/repos/'+repository);
  if(sha(bytes)!==remote.assetSha256)fail('DQI_RELEASE_DIGEST_INVALID');
  return readDqiArtifactZip(bytes,{unified:true});
}
