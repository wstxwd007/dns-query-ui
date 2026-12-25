/** Owner-rooted v2 trust and fixed Release routes. No signing or deployment entry point. */
import {createPublicKey,verify} from 'node:crypto';
import {openCandidate} from './dqi-next-v2-reader.mjs';
import {publicKeyId,sha256,verifyPreflight,V2_POLICY} from './publisher-v2-preflight.mjs';

const FORMAT='dqi-publisher-v2-trust-v1';
const HASH=/^[0-9a-f]{64}$/;
const ID=/^dqi-v2-[0-9a-f]{64}$/;
const ROOT_FIELDS=['format','repository','channel','root_key_id','epoch','minimum_sequence','issued_at','expires_at','keys','revoked'];
const KEY_FIELDS=['id','public_key_pem','from_sequence','through_sequence'];
const hasKeys=(obj,fields)=>obj && !Array.isArray(obj) &&
  JSON.stringify(Object.keys(obj).sort())===JSON.stringify([...fields].sort());
const sequence=x=>Number.isSafeInteger(x) && x>=1;
const deny=code=>{throw Error('DQI_V2_TRUST_'+code);};
const utc=x=>{
  if (typeof x!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(x)) deny('TIME');
  const time=Date.parse(x);
  if (!Number.isFinite(time) || new Date(time).toISOString()!==x) deny('TIME');
  return time;
};

export function trustSigningBytes(doc){
  const fields=ROOT_FIELDS.map(k=>k==='keys'?doc.keys.map(row=>KEY_FIELDS.map(f=>row[f])):doc[k]);
  return Buffer.from('DQI-PUBLISHER-V2-ROOT-TRUST\n'+JSON.stringify(fields));
}

export function verifyTrust(doc,{rootPublicKey,expectedRootKeyId,minimumEpoch,prior,now=Date.now()}={}){
  if (!hasKeys(doc,[...ROOT_FIELDS,'signature']) || !HASH.test(expectedRootKeyId) ||
      doc.format!==FORMAT || doc.repository!==V2_POLICY.repository || doc.channel!==V2_POLICY.channel ||
      doc.root_key_id!==expectedRootKeyId || publicKeyId(rootPublicKey)!==expectedRootKeyId ||
      !sequence(minimumEpoch) || !sequence(doc.epoch) || doc.epoch<minimumEpoch || !sequence(doc.minimum_sequence) || !Array.isArray(doc.keys) ||
      !Array.isArray(doc.revoked) || doc.keys.length>16 || doc.revoked.length>1024 ||
      new Set(doc.revoked).size!==doc.revoked.length || doc.revoked.some(id=>!HASH.test(id))) deny('CLAIMS');
  const issued=utc(doc.issued_at), expires=utc(doc.expires_at);
  if (!Number.isSafeInteger(now) || issued>now || expires<=now || expires<=issued || expires-issued>90*86400000)
    deny('EXPIRY');
  const sig=Buffer.from(doc.signature,'base64');
  const message=trustSigningBytes(doc);
  if (sig.length!==64 || sig.toString('base64')!==doc.signature ||
      !verify(null,message,rootPublicKey,sig)) deny('SIGNATURE');
  const digest=sha256(Buffer.concat([message,sig]));
  if (prior && (doc.epoch<prior.epoch || (doc.epoch===prior.epoch && digest!==prior.digest)
      || doc.minimum_sequence<prior.minimumSequence || prior.revoked.some(id=>!doc.revoked.includes(id))))
    deny('ROLLBACK');
  const publishers=new Map();
  for(const raw of doc.keys){
    if (!hasKeys(raw,KEY_FIELDS) || !HASH.test(raw.id) || raw.id===expectedRootKeyId ||
        publishers.has(raw.id) || doc.revoked.includes(raw.id) || !sequence(raw.from_sequence) ||
        !sequence(raw.through_sequence) || raw.through_sequence<raw.from_sequence ||
        typeof raw.public_key_pem!=='string' || raw.public_key_pem.length>1024 ||
        !raw.public_key_pem.startsWith('-----BEGIN PUBLIC KEY-----\n')) deny('PUBLISHER');
    const key=createPublicKey(raw.public_key_pem);
    if (publicKeyId(key)!==raw.id) deny('KEY_ID');
    publishers.set(raw.id,{key,from:raw.from_sequence,through:raw.through_sequence});
  }
  const state=Object.freeze({epoch:doc.epoch,digest,minimumSequence:doc.minimum_sequence,revoked:Object.freeze([...doc.revoked])});
  return {state,expires,publisher(id,seq){
    const entry=publishers.get(id);
    if (!entry || seq<entry.from || seq>entry.through) deny('REVOKED_OR_OUTSIDE_WINDOW');
    return entry.key;
  }};
}

export function v2ReleaseRoutes(bundleId){
  if (bundleId!==undefined && !ID.test(bundleId)) deny('ROUTE');
  const base='https://api.github.com/repos/'+V2_POLICY.repository+'/releases/tags/';
  const tag=bundleId===undefined ? V2_POLICY.channel : 'dqi-display-v2-'+bundleId.slice('dqi-v2-'.length);
  return Object.freeze({tag,releaseApi:base+tag,assets:Object.freeze(bundleId===undefined ?
    ['dqi-publisher-v2-trust.json','dqi-publisher-v2-envelope.json'] :
    ['dqi-display-v2-index.json','manifest.json','runtime.sqlite','entities.sqlite','assets.sqlite','provenance.sqlite'])});
}

export function verifyV2Distribution(root,envelope,index,doc,{priorTrust,lastSequence=0,...options}={}){
  if (!Number.isSafeInteger(lastSequence) || lastSequence<0 || lastSequence>=Number.MAX_SAFE_INTEGER) deny('SEQUENCE');
  const trust=verifyTrust(doc,{...options,prior:priorTrust});
  const publicKey=trust.publisher(envelope.key_id,envelope.sequence);
  const receipt=verifyPreflight(root,envelope,index,{publicKey,expectedKeyId:envelope.key_id,
    now:options.now,minimumSequence:Math.max(lastSequence+1,trust.state.minimumSequence)});
  const active=Object.freeze({...receipt,keyId:envelope.key_id,expires:Math.min(receipt.expires,trust.expires)});
  return Object.freeze({receipt:active,trustState:trust.state,routes:v2ReleaseRoutes(receipt.bundleId),
    openReader(){return openCandidate(root,{allowUnsignedCandidate:true,expectedManifestSha256:active.manifestSha256});}});
}

// Commit the verified trust state even when it invalidates the active bundle.
// The caller stores this next state before serving again or attempting a new install.
export function refreshV2Authority(active,doc,options){
  const trust=verifyTrust(doc,options);
  let current=Boolean(active && active.expires>(options.now??Date.now()) &&
                      active.sequence>=trust.state.minimumSequence);
  if(current){
    try{trust.publisher(active.keyId,active.sequence);}
    catch(error){
      if(error.message!=='DQI_V2_TRUST_REVOKED_OR_OUTSIDE_WINDOW') throw error;
      current=false;
    }
  }
  return Object.freeze({trustState:trust.state,current});
}
