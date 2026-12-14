/** Offline signature and per-file integrity preflight for the separate v2 channel. */
import {createHash,createPublicKey,verify} from 'node:crypto';
import {verifyCandidateFiles,FORMAT as BUNDLE_FORMAT} from './dqi-next-v2-reader.mjs';

const REPOSITORY = 'wstxwd007/dns-query-intelligence';
const CHANNEL = 'dqi-publisher-channel-v2';
const INDEX_FORMAT = 'dqi-display-index-v2';
const FORMAT = 'dqi-publisher-envelope-v2';
const SHA = /^[a-f0-9]{64}$/;
const ID = /^dqi-v2-[a-f0-9]{64}$/;
const CAPABILITIES = ['display','icons'];
const keys = (value,fields) => value && !Array.isArray(value) &&
  JSON.stringify(Object.keys(value).sort()) === JSON.stringify([...fields].sort());
const FLAGS = {candidate_only:true, guardian_authorized:false, risk_scoring_authorized:false, blocking_authorized:false};
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const V2_POLICY = Object.freeze({repository:REPOSITORY,channel:CHANNEL,format:FORMAT,index:INDEX_FORMAT,
  bundle_format:BUNDLE_FORMAT,schema_version:2,capabilities:Object.freeze(CAPABILITIES),...FLAGS});
const FIELDS = Object.keys(V2_POLICY).filter(k=>k!=='index').concat(
  ['key_id','sequence','issued_at','expires_at','bundle_id','manifest_sha256','index_sha256']);
const deny = name => {throw Error('DQI_V2_PREFLIGHT_'+name);};

const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
  value !== null && typeof value === 'object' ? '{'+Object.keys(value).sort()
    .map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}' : JSON.stringify(value);

const stamp = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value))
    deny('TIME');
  const result = Date.parse(value);
  if (!Number.isFinite(result) || new Date(result).toISOString() !== value) deny('TIME');
  return result;
};

export function publicKeyId(publicKey) {
  const key = publicKey?.type === 'public' ? publicKey : createPublicKey(publicKey);
  if (key.asymmetricKeyType!=='ed25519') deny('KEY');
  return sha256(key.export({format:'der',type:'spki'}));
}

export function signingBytes(envelope) {
  return Buffer.from('DQI-PUBLISHER-ENVELOPE-V2\n'+canonical(Object.fromEntries(FIELDS.map(name=>[name,envelope[name]]))));
}

export function indexFor(root, manifestSha256) {
  const manifest = verifyCandidateFiles(root,manifestSha256);
  return {format:INDEX_FORMAT,repository:REPOSITORY,channel:CHANNEL,bundle_id:manifest.bundle_id,
    manifest_sha256:manifestSha256,files:manifest.files};
}

export function verifyPreflight(root,envelope,indexBytes,{publicKey,expectedKeyId,minimumSequence,now=Date.now(),inspectExpired=false}={}) {
  if (!keys(envelope,[...FIELDS,'signature']) || envelope.format!==FORMAT ||
      envelope.repository!==REPOSITORY || envelope.channel!==CHANNEL || envelope.bundle_format!==BUNDLE_FORMAT ||
      envelope.schema_version!==2 || canonical(envelope.capabilities)!==canonical(CAPABILITIES) ||
      Object.entries(FLAGS).some(([k,v])=>envelope[k]!==v) || !ID.test(envelope.bundle_id) ||
      !SHA.test(envelope.manifest_sha256) || !SHA.test(envelope.index_sha256)) deny('CLAIMS');
  if (!Number.isSafeInteger(now) || !Number.isSafeInteger(minimumSequence) || minimumSequence<1 ||
      !Number.isSafeInteger(envelope.sequence) || envelope.sequence<minimumSequence) deny('SEQUENCE');
  const issued = stamp(envelope.issued_at), expires = stamp(envelope.expires_at);
  if (issued>now || (expires<=now && inspectExpired!==true) || expires-issued>7*86400000 || expires<=issued) deny('EXPIRY');
  if (!SHA.test(expectedKeyId) || envelope.key_id!==expectedKeyId || publicKeyId(publicKey)!==expectedKeyId)
    deny('TRUST');
  const signature = Buffer.from(envelope.signature,'base64');
  if (signature.length!==64 || signature.toString('base64')!==envelope.signature ||
      !verify(null,signingBytes(envelope),publicKey,signature)) deny('SIGNATURE');
  if (!Buffer.isBuffer(indexBytes) || indexBytes.length>65536 || sha256(indexBytes)!==envelope.index_sha256)
    deny('INDEX');
  const expected = indexFor(root,envelope.manifest_sha256);
  if (envelope.bundle_id!==expected.bundle_id || canonical(JSON.parse(indexBytes))!==canonical(expected))
    deny('ARTIFACT');
  return Object.freeze({sequence:envelope.sequence,expires,bundleId:expected.bundle_id,
    manifestSha256:envelope.manifest_sha256,current:expires>now,preflightOnly:true});
}
