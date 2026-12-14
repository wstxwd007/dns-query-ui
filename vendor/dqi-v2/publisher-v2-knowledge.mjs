/** Separate owner authorization for the Knowledge Lite display supplement. */
import {verify} from 'node:crypto';
import {publicKeyId,sha256,V2_POLICY} from './publisher-v2-preflight.mjs';

export const KNOWLEDGE_FILES=Object.freeze(['knowledge-r2.sqlite','lexicon-r2.json','psl.dat']);
const admissible=new WeakSet();
const SHA=/^[a-f0-9]{64}$/;
const fields=['format','repository','channel','root_key_id','profile','scope','distribution_authorized',
  'bundle_id','manifest_sha256','sequence','policy_sha256','hashes','issued_at','expires_at'];
const exact=(obj,names)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).sort().join(',')===[...names].sort().join(',');
const refuse=()=>{throw Error('DQI_KNOWLEDGE_AUTHORIZATION');};

export function knowledgeAuthorizationBytes(doc){
  return Buffer.from('DQI-PUBLISHER-V2-KNOWLEDGE-ROOT-1\n'+
    JSON.stringify(fields.map(key=>key==='hashes'?KNOWLEDGE_FILES.map(name=>doc.hashes[name]):doc[key])));
}

export function verifyKnowledgeAuthorization(bytes,{policy,display,expectedSha256,now=Date.now()}){
  if(!Buffer.isBuffer(bytes)||bytes.length>8192||!SHA.test(expectedSha256??'')||sha256(bytes)!==expectedSha256) refuse();
  const doc=JSON.parse(bytes);
  if(!exact(doc,[...fields,'signature'])||doc.format!=='dqi-publisher-v2-knowledge-root-v1'||
    doc.repository!==V2_POLICY.repository||doc.channel!==V2_POLICY.channel||doc.root_key_id!==policy.expectedRootKeyId||
    publicKeyId(policy.rootPublicKey)!==doc.root_key_id||doc.profile!=='lite-candidate'||doc.scope!=='display'||
    doc.distribution_authorized!==true||!display||display.expires<=now||!/^dqi-v2-[a-f0-9]{64}$/.test(doc.bundle_id)||
    doc.bundle_id!==display.bundleId||doc.manifest_sha256!==display.manifestSha256||!SHA.test(doc.manifest_sha256)||
    !Number.isSafeInteger(doc.sequence)||doc.sequence!==display.sequence||doc.sequence<policy.minimumReleaseSequence||
    !SHA.test(doc.policy_sha256)||!exact(doc.hashes,KNOWLEDGE_FILES)||KNOWLEDGE_FILES.some(name=>!SHA.test(doc.hashes[name]))) refuse();
  const issued=Date.parse(doc.issued_at),expires=Date.parse(doc.expires_at);
  if(!Number.isSafeInteger(now)||!Number.isFinite(issued)||!Number.isFinite(expires)||
    new Date(issued).toISOString()!==doc.issued_at||new Date(expires).toISOString()!==doc.expires_at||
    issued>now||expires<=now||expires-issued>7*86400000) refuse();
  if(typeof doc.signature!=='string') refuse();
  const sig=Buffer.from(doc.signature,'base64');
  if(sig.length!==64||sig.toString('base64')!==doc.signature||
    !verify(null,knowledgeAuthorizationBytes(doc),policy.rootPublicKey,sig)) refuse();
  const receipt=Object.freeze({sequence:doc.sequence,profile:doc.profile,policySha256:doc.policy_sha256,
    hashes:Object.freeze({...doc.hashes}),expires:Math.min(expires,display.expires)});
  admissible.add(receipt);
  return receipt;
}

export function isKnowledgeAuthorization(receipt){
  return admissible.has(receipt);
}
