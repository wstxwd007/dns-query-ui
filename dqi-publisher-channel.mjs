/** DQI Publisher Channel v1 verifier. The local owner-pinned public key is the only trust anchor.
 * Channel authorizes presentation (display/icons) only, never Guardian or risk classification.
 */
import {createHash,createPublicKey,verify} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readPublisherTrust} from './dqi-publisher-trust.mjs';

export const CHANNEL_TAG='dqi-publisher-channel';
export const CHANNEL_ASSET='dqi-publisher-channel.json';
export const CONTENT_INDEX='dqi-unified-full-index.json';
export const CONTENT_ZIP='dqi-unified-full.zip';
export const CHANNEL_FORMAT='dqi-publisher-channel-v1';
const DEFAULT_REPOSITORY='';
export function normalizePublisherRepository(value){
  if(typeof value!=='string')fail('DQI_REPOSITORY_INVALID');
  const raw=value.trim();
  const match=raw.match(/^(?:https:\/\/github\.com\/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})?)\/([A-Za-z0-9_.-]{1,100})\/?$/);
  if(!match||match[2].endsWith('.git')||match[2]==='.'||match[2]==='..')fail('DQI_REPOSITORY_INVALID');
  return `${match[1]}/${match[2]}`;
}
const KEYS=['format','repository','key_id','sequence','issued_at','expires_at','release_tag','asset','asset_sha256','index','index_sha256','unified_id','scopes','candidate_only','guardian_authorized','risk_scoring_authorized','signature'].sort();
const HASH=/^[a-f0-9]{64}$/;
const SHA=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Object.assign(new Error(code),{code});};
const TS=/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
function parseDate(value){const ms=Date.parse(value);return typeof value==='string'&&TS.test(value)&&Number.isFinite(ms)&&new Date(ms).toISOString()===value?ms:NaN;}
export function channelMessage(c){return Buffer.from('DQI-PUBLISHER-CHANNEL-V1\n'+JSON.stringify([
  c.format,c.repository,c.key_id,c.sequence,c.issued_at,c.expires_at,c.release_tag,
  c.asset,c.asset_sha256,c.index,c.index_sha256,c.unified_id,c.scopes,
  c.candidate_only,c.guardian_authorized,c.risk_scoring_authorized]));}
export function verifyChannel(channel,trust,{now=Date.now(),minimumSequence=0,allowExpired=false,repository=DEFAULT_REPOSITORY}={}){
  if(!trust)fail('DQI_PUBLISHER_NOT_CONFIGURED');
  const c=channel;
  if(!c||Array.isArray(c)||typeof c!=='object'||JSON.stringify(Object.keys(c).sort())!==JSON.stringify(KEYS)||
    c.format!==CHANNEL_FORMAT||c.repository!==normalizePublisherRepository(repository)||
    !/^[A-Za-z0-9_-]{1,64}$/.test(c.key_id||'')||!Number.isSafeInteger(c.sequence)||
    c.sequence<Math.max(trust.minimum_sequence,minimumSequence,1)||
    !/^dqi-full-[a-f0-9]{32}$/.test(c.release_tag||'')||
    c.asset!==CONTENT_ZIP||c.index!==CONTENT_INDEX||!HASH.test(c.asset_sha256||'')||!HASH.test(c.index_sha256||'')||
    !/^dqi-unified-[a-f0-9]{64}$/.test(c.unified_id||'')||
    JSON.stringify(c.scopes)!==JSON.stringify(['display','icons'])||
    c.candidate_only!==true||c.guardian_authorized!==false||c.risk_scoring_authorized!==false||
    typeof c.signature!=='string')fail('DQI_CHANNEL_CLAIMS_INVALID');
  const issued=parseDate(c.issued_at),expires=parseDate(c.expires_at);
  if(!Number.isFinite(issued)||!Number.isFinite(expires)||issued>now+300000||expires<=issued||expires-issued>7*86400000)fail('DQI_CHANNEL_TIME_INVALID');
  if(!allowExpired&&expires<=now)fail('DQI_CHANNEL_EXPIRED');
  const pub=trust.keys.find(k=>k.id===c.key_id);
  if(!pub)fail('DQI_CHANNEL_KEY_UNKNOWN');
  const signature=Buffer.from(c.signature,'base64');
  if(signature.length!==64||signature.toString('base64')!==c.signature)fail('DQI_CHANNEL_SIGNATURE_INVALID');
  if(!verify(null,channelMessage(c),createPublicKey(pub.public_key),signature))fail('DQI_CHANNEL_SIGNATURE_INVALID');
  return Object.freeze({authenticated:true,keyId:c.key_id,sequence:c.sequence,expiresAt:c.expires_at,
    expired:expires<=now,scopes:['display','icons'],securityEligible:false,guardianEligible:false});
}
export function verifyChannelIndex(channel,indexBytes,{zipBytes}={}){
  if(!Buffer.isBuffer(indexBytes)||indexBytes.length>65536||SHA(indexBytes)!==channel.index_sha256)fail('DQI_CHANNEL_INDEX_HASH_INVALID');
  let index;try{index=JSON.parse(indexBytes.toString('utf8'));}catch{fail('DQI_CHANNEL_INDEX_INVALID');}
  if(index.format!=='dqi-full-release-index-v1'||index.tag!==channel.release_tag||
     index.unified_id!==channel.unified_id||index.asset!==CONTENT_ZIP||
     index.asset_sha256!==channel.asset_sha256||
     !Number.isSafeInteger(index.asset_bytes)||index.asset_bytes<1||index.asset_bytes>16*1024*1024||
     index.candidate_only!==true||index.signed!==false||index.publisher_signed!==false||
     !HASH.test(index.effective_data_sha256||'')||index.tag!=='dqi-full-'+index.effective_data_sha256.slice(0,32))fail('DQI_CHANNEL_INDEX_INVALID');
  if(zipBytes&&(zipBytes.length!==index.asset_bytes||SHA(zipBytes)!==channel.asset_sha256))fail('DQI_CHANNEL_ZIP_HASH_INVALID');
  return index;
}
export async function verifyStoredChannel(directory,{trustFile,minimumSequence=0,allowExpired=true}={}){
  let channelBytes,indexBytes;
  try{[channelBytes,indexBytes]=await Promise.all([
    readFile(join(directory,CHANNEL_ASSET)),readFile(join(directory,CONTENT_INDEX))]);}
  catch(e){if(e.code==='ENOENT')fail('DQI_CHANNEL_METADATA_MISSING');throw e;}
  if(channelBytes.length>8192)fail('DQI_CHANNEL_CLAIMS_INVALID');
  let channel;try{channel=JSON.parse(channelBytes.toString('utf8'));}catch{fail('DQI_CHANNEL_CLAIMS_INVALID');}
  const trust=await readPublisherTrust(trustFile);
  const publisher=verifyChannel(channel,trust,{minimumSequence,allowExpired});
  const index=verifyChannelIndex(channel,indexBytes);
  return {publisher,channel,index,indexBytes,channelBytes};
}
