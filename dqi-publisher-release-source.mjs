/** Signed, fixed-tag GitHub DQI publisher channel reader. No credential leaves api.github.com. */
import {createHash} from 'node:crypto';
import {jsonResponse,tokenFromFile,readDqiArtifactZip} from './dqi-github-source.mjs';
import {readPublisherTrust,TRUST_FILE} from './dqi-publisher-trust.mjs';
import {CHANNEL_TAG,CHANNEL_ASSET,CONTENT_INDEX,CONTENT_ZIP,verifyChannel,verifyChannelIndex,normalizePublisherRepository} from './dqi-publisher-channel.mjs';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Object.assign(new Error(code),{code});};
function assetIn(release,name,max){
  if(!Array.isArray(release.assets)||release.assets.length>20)fail('DQI_CHANNEL_RELEASE_INVALID');
  const found=release.assets.filter(a=>a.name===name);
  if(found.length!==1)fail('DQI_CHANNEL_ASSET_INVALID');
  const a=found[0];
  if(!Number.isSafeInteger(a.id)||a.id<1||a.state!=='uploaded'||!Number.isSafeInteger(a.size)||a.size<1||a.size>max)fail('DQI_CHANNEL_ASSET_INVALID');
  return a;
}
function approvedCdn(url){try{const u=new URL(url),h=u.hostname.toLowerCase();return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&
    (h==='release-assets.githubusercontent.com'||h==='objects.githubusercontent.com'||h.endsWith('.releases.githubusercontent.com'));}catch{return false;}}
async function downloadAsset(a,token,fetchImpl,limit,apiBase){
  const response=await fetchImpl(`${apiBase}/releases/assets/${a.id}`,{headers:{accept:'application/octet-stream',authorization:'Bearer '+token,
    'x-github-api-version':'2022-11-28','user-agent':'dns-query-ui-publisher-channel'},redirect:'manual',signal:AbortSignal.timeout(30000)});
  let cdn;
  if(response.status===200){
    // Private GitHub repositories can stream binary content directly from the API.
    cdn=response;
  }else{
    if(![301,302,307].includes(response.status))fail('DQI_CHANNEL_REDIRECT_INVALID');
    const destination=response.headers?.get('location');if(!destination||!approvedCdn(destination))fail('DQI_CHANNEL_REDIRECT_INVALID');
    cdn=await fetchImpl(destination,{redirect:'error',signal:AbortSignal.timeout(45000)});
  }
  if(!cdn.ok||!cdn.body)fail('DQI_CHANNEL_DOWNLOAD_FAILED');
  const len=cdn.headers?.get('content-length');
  if(len!==null&&len!==undefined&&Number(len)>limit)fail('DQI_CHANNEL_TOO_LARGE');
  const parts=[];let size=0;
  for await(const part of cdn.body){size+=part.length;if(size>limit)fail('DQI_CHANNEL_TOO_LARGE');parts.push(part);}
  const bytes=Buffer.concat(parts,size);
  if(bytes.length!==a.size)fail('DQI_CHANNEL_SIZE_INVALID');
  if(typeof a.digest==='string'&&/^sha256:[a-f0-9]{64}$/.test(a.digest)&&sha(bytes)!==a.digest.slice(7))fail('DQI_CHANNEL_DIGEST_INVALID');
  return bytes;
}
export async function inspectPublisherRelease({tokenFile='/data/dqi-github.token',trustFile=TRUST_FILE,
   tokenReader=tokenFromFile,fetchImpl=fetch,minimumSequence=0,repository}={}){
  repository=normalizePublisherRepository(repository);
  const API='https://api.github.com/repos/'+repository;
  // Fail closed before any network access when the owner has not installed the trust anchor.
  const trust=await readPublisherTrust(trustFile);
  if(!trust)fail('DQI_PUBLISHER_NOT_CONFIGURED');
  const token=await tokenReader(tokenFile);
  const channelRelease=await jsonResponse(`${API}/releases/tags/${CHANNEL_TAG}`,token,fetchImpl);
  if(channelRelease.draft!==false||channelRelease.prerelease!==true||channelRelease.tag_name!==CHANNEL_TAG)fail('DQI_CHANNEL_RELEASE_INVALID');
  const channelAsset=assetIn(channelRelease,CHANNEL_ASSET,8192);
  const channelBytes=await downloadAsset(channelAsset,token,fetchImpl,8192,API);
  let channel;try{channel=JSON.parse(channelBytes.toString('utf8'));}catch{fail('DQI_CHANNEL_CLAIMS_INVALID');}
  const publisher=verifyChannel(channel,trust,{minimumSequence,repository});
  const release=await jsonResponse(`${API}/releases/tags/${channel.release_tag}`,token,fetchImpl);
  if(release.draft!==false||release.prerelease!==false||release.tag_name!==channel.release_tag)fail('DQI_CHANNEL_CONTENT_RELEASE_INVALID');
  const indexAsset=assetIn(release,CONTENT_INDEX,65536);
  const archive=assetIn(release,CONTENT_ZIP,16*1024*1024);
  const indexBytes=await downloadAsset(indexAsset,token,fetchImpl,65536,API);
  const index=verifyChannelIndex(channel,indexBytes);
  if(archive.size!==index.asset_bytes)fail('DQI_CHANNEL_INDEX_INVALID');
  return {releaseTag:channel.release_tag,contentVersion:index.effective_data_sha256,
    unifiedId:index.unified_id,apps:index.apps,coreRecordCount:index.core_record_count,
    createdAt:release.published_at??release.created_at??null,source:repository,repository,
    assetName:CONTENT_ZIP,assetSha256:index.asset_sha256,token,archive,
    channel,channelBytes,indexBytes,publisher};
}
export async function downloadPublisherRelease(remote,{fetchImpl=fetch}={}){
  if(!remote?.channel||!remote.indexBytes||!remote.publisher?.authenticated)fail('DQI_CHANNEL_NOT_VERIFIED');
  const apiBase='https://api.github.com/repos/'+normalizePublisherRepository(remote.repository);
  const bytes=await downloadAsset(remote.archive,remote.token,fetchImpl,16*1024*1024,apiBase);
  verifyChannelIndex(remote.channel,remote.indexBytes,{zipBytes:bytes});
  const files=readDqiArtifactZip(bytes,{unified:true});
  if(files.has('publisher-signature.json'))fail('DQI_CHANNEL_EMBEDDED_SIGNATURE_FORBIDDEN');
  return files;
}
