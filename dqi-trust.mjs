// Immutable publisher pins. Empty until an independently reviewed signing key
// and production data/performance gate exist. No runtime/env key injection.
import { createPublicKey, verify } from 'node:crypto';
export const TRUSTED_DQI_PUBLISHERS = Object.freeze({});
export function verifyDqiSignature(bytes, signature, keyId) {
  const pem=Object.hasOwn(TRUSTED_DQI_PUBLISHERS,keyId)?TRUSTED_DQI_PUBLISHERS[keyId]:null;
  if(!pem)return {ok:false,code:'DQI_TRUST_NOT_CONFIGURED'};
  try {
    const key=createPublicKey(pem);
    if(key.asymmetricKeyType!=='ed25519')return {ok:false,code:'DQI_SIGNATURE_ALGORITHM'};
    return verify(null,bytes,key,Buffer.from(signature,'base64'))?{ok:true}:{ok:false,code:'DQI_SIGNATURE_INVALID'};
  }catch{return {ok:false,code:'DQI_SIGNATURE_INVALID'};}
}
export function productionDqiGate(manifest,bundle,signature=null) {
  if(manifest?.schema_version!==2)return {ok:false,code:'DQI_SCHEMA_REJECTED'};
  if(manifest.sample_data_only!==false||bundle?.candidate_only!==false||bundle?.signed!==true)return {ok:false,code:'DQI_CANDIDATE_REJECTED'};
  if(!signature)return {ok:false,code:'DQI_SIGNATURE_REQUIRED'};
  const checked=verifyDqiSignature(Buffer.from(JSON.stringify(manifest)),signature.signature,signature.keyId);
  if(!checked.ok)return checked;
  return {ok:false,code:'DQI_PRODUCTION_NOT_APPROVED'}; // No production activation path in R1.
}
