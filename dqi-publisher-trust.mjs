/** Detached Ed25519 publisher authentication. Never grants Guardian/scoring authority. */
import {createHash, createPublicKey, verify} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
export const TRUST_FILE='/data/dqi-publisher-trust.json';
export const SIGNATURE_FILE='publisher-signature.json';
const fail=code=>{throw Object.assign(new Error(code),{code});};
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export function signatureMessage(claims){return Buffer.from('DQI-PUBLISHER-V1\n'+JSON.stringify([
  claims.repository,claims.key_id,claims.sequence,claims.issued_at,claims.expires_at,
  claims.unified_id,claims.manifest_sha256,claims.scopes
]));}
export async function readPublisherTrust(file=TRUST_FILE){
  let bytes;try{bytes=await readFile(file);}catch(e){if(e.code==='ENOENT')return null;fail('DQI_TRUST_CONFIG_INVALID');}
  try{
    if(bytes.length>16384)throw Error();
    const doc=JSON.parse(bytes);
    if(doc.format!=='dqi-publisher-trust-v1'||!Array.isArray(doc.keys)||doc.keys.length<1||doc.keys.length>8||
      !Number.isSafeInteger(doc.minimum_sequence)||doc.minimum_sequence<1)throw Error();
    const ids=new Set();for(const key of doc.keys){
      if(!/^[a-zA-Z0-9_-]{1,64}$/.test(key.id)||ids.has(key.id)||typeof key.public_key!=='string'||
        createPublicKey(key.public_key).asymmetricKeyType!=='ed25519')throw Error();ids.add(key.id);
    }
    return doc;
  }catch{fail('DQI_TRUST_CONFIG_INVALID');}
}
export function verifyPublisherSignature(manifestBytes,envelope,trust,{now=Date.now(),minimumSequence=0,repository}={}){
  if(!trust)fail('DQI_PUBLISHER_NOT_CONFIGURED');
  const c=envelope;
  if(!c||Object.keys(c).sort().join(',')!=='expires_at,format,issued_at,key_id,manifest_sha256,repository,scopes,sequence,signature,unified_id'||
    c.format!=='dqi-publisher-signature-v1'||typeof repository!=='string'||c.repository!==repository||
    !Number.isSafeInteger(c.sequence)||c.sequence<Math.max(trust.minimum_sequence,minimumSequence)||
    !Array.isArray(c.scopes)||c.scopes.length!==2||c.scopes[0]!=='display'||c.scopes[1]!=='icons'||
    typeof c.signature!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(c.signature))fail('DQI_PUBLISHER_CLAIMS_INVALID');
  const issued=Date.parse(c.issued_at),expires=Date.parse(c.expires_at);
  if(!Number.isFinite(issued)||!Number.isFinite(expires)||issued>now+300000||expires<=now||expires<=issued||expires-issued>366*86400000)fail('DQI_PUBLISHER_EXPIRED');
  const key=trust.keys.find(k=>k.id===c.key_id);
  if(!key)fail('DQI_PUBLISHER_KEY_UNKNOWN');
  if(c.manifest_sha256!==sha256(manifestBytes)||c.unified_id!==JSON.parse(manifestBytes).unified_id)fail('DQI_PUBLISHER_CONTENT_MISMATCH');
  if(!verify(null,signatureMessage(c),createPublicKey(key.public_key),Buffer.from(c.signature,'base64')))fail('DQI_PUBLISHER_SIGNATURE_INVALID');
  return Object.freeze({authenticated:true,keyId:c.key_id,sequence:c.sequence,expiresAt:c.expires_at,
    scopes:['display','icons'],securityEligible:false,guardianEligible:false});
}
export async function verifyDirectoryPublisher(directory,{trustFile=TRUST_FILE,minimumSequence=0,repository}={}){
  const trust=await readPublisherTrust(trustFile);
  let bytes;try{bytes=await readFile(join(directory,SIGNATURE_FILE));}catch(e){
    if(e.code!=='ENOENT')throw e;
    if(trust)fail('DQI_PUBLISHER_SIGNATURE_REQUIRED');
    return {authenticated:false,reason:'OWNER_KEY_NOT_CONFIGURED',scopes:[],securityEligible:false,guardianEligible:false};
  }
  if(bytes.length>8192)fail('DQI_PUBLISHER_CLAIMS_INVALID');
  // An unknown signature is never silently downgraded to an unsigned candidate.
  let envelope;try{envelope=JSON.parse(bytes);}catch{fail('DQI_PUBLISHER_CLAIMS_INVALID');}
  return verifyPublisherSignature(await readFile(join(directory,'unified-manifest.json')),envelope,trust,{minimumSequence,repository});
}
