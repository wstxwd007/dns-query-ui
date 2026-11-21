// Bounded, private DQI synchronization metadata only. No token, URL or DNS input.
import {readFile, writeFile, rename, unlink, lstat} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
const DATE = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const TLS_CODES = new Set(['CERT_HAS_EXPIRED','CERT_NOT_YET_VALID','DEPTH_ZERO_SELF_SIGNED_CERT','SELF_SIGNED_CERT_IN_CHAIN','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','ERR_TLS_CERT_ALTNAME_INVALID']);
const NETWORK_CODES = new Set(['UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_SOCKET','ENOTFOUND','ECONNREFUSED','ECONNRESET','ETIMEDOUT']);
export function githubSyncFailure(error, operation) {
  let current=error, networkCode=NETWORK_CODES.has(error?.networkCode)||TLS_CODES.has(error?.networkCode)?error.networkCode:null;
  for(let n=0;current&&n<5;n++,current=current.cause) if(NETWORK_CODES.has(current.code)||TLS_CODES.has(current.code)){networkCode=current.code;break;}
  const connecting=['UND_ERR_CONNECT_TIMEOUT','ETIMEDOUT','ECONNREFUSED'].includes(networkCode);
  const stage=TLS_CODES.has(networkCode)?'tls':connecting?'connect':networkCode==='ENOTFOUND'?'dns':operation;
  const code=TLS_CODES.has(networkCode)?'DQI_GITHUB_TLS_FAILED':connecting?(networkCode==='ECONNREFUSED'?'DQI_GITHUB_CONNECT_FAILED':'DQI_GITHUB_CONNECT_TIMEOUT'):networkCode?'DQI_GITHUB_NETWORK_FAILED'
    :/^DQI_[A-Z_]+$/.test(error?.code||'')?error.code:error?.name==='TimeoutError'?'DQI_GITHUB_TIMEOUT':'DQI_GITHUB_SYNC_FAILED';
  return Object.assign(new Error(code),{code,stage,operation,networkCode});
}
function receiptFile(root,profile){
  if(!['cn-priority','full'].includes(profile))throw new Error('DQI_UNKNOWN_PROFILE');
  return join(root,'sync-state-'+profile+'.json');
}
function valid(value,profile){return value?.format==='dqi-github-sync-state-v1'&&value.profile===profile
  &&DATE(value.at)&&DATE(value.artifactCreatedAt)&&DATE(value.cacheGeneratedAt)
  &&Number.isSafeInteger(value.artifactId)&&value.artifactId>0&&/^dqi-class-[a-f0-9]{64}$/.test(value.classificationId||'');}
function publicReceipt(value){return {at:value.at,profile:value.profile,artifactId:value.artifactId,
  artifactCreatedAt:value.artifactCreatedAt,cacheGeneratedAt:value.cacheGeneratedAt,classificationId:value.classificationId};}
export async function readGithubSyncReceipt(root,profile){
  try{
    const file=receiptFile(root,profile),s=await lstat(file);
    if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size>4096)return null;
    const value=JSON.parse(await readFile(file,'utf8'));
    return valid(value,profile)?publicReceipt(value):null;
  }catch{return null;}
}
export async function saveGithubSyncReceipt(root,value){
  const receipt={format:'dqi-github-sync-state-v1',...publicReceipt(value)};
  if(!valid(receipt,value.profile))return false;
  const target=receiptFile(root,value.profile),tmp=target+'.'+randomUUID()+'.tmp';
  try{await writeFile(tmp,JSON.stringify(receipt)+'\n',{mode:0o600,flag:'wx'});await rename(tmp,target);return true;}
  catch{try{await unlink(tmp);}catch{}return false;}
}
