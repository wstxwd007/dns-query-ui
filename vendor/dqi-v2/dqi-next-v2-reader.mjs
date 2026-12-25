/** Reference reader for isolated v2 candidate verification. */
import {createHash} from 'node:crypto';
import {lstatSync, readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {normalizeDqiDomain} from '../../dqi-readonly-adapter.mjs';

export const FORMAT = 'dqi-display-bundle-v2';
export const LIMITS = Object.freeze({rules:100000, sources:10000, services:10000, assets:2000});
const APPLICATION_IDS = {
  'runtime.sqlite':0x44515232, 'entities.sqlite':0x44514532,
  'assets.sqlite':0x44514132, 'provenance.sqlite':0x44515032,
};
const SCOPES = ['display','icons'];
const SHA = /^[0-9a-f]{64}$/;
const hash = data => createHash('sha256').update(data).digest('hex');
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
  value !== null && typeof value === 'object'
    ? '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}'
    : JSON.stringify(value);
const reject = code => {throw Object.assign(new Error('DQI_V2_' + code), {code:'DQI_V2_' + code});};
const typedKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && same(Object.keys(value).sort(), [...keys].sort());
const database = (path, id) => {
  const db = new DatabaseSync(path, {readOnly:true, allowExtension:false});
  try {
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;');
    if (db.prepare('PRAGMA application_id').get().application_id !== id ||
        db.prepare('PRAGMA user_version').get().user_version !== 2) reject('SQLITE_VERSION');
    return db;
  } catch (error) { db.close(); throw error; }
};

export function verifyCandidateFiles(root, expectedManifestSha256) {
  const names = Object.keys(APPLICATION_IDS);
  if (!same(readdirSync(root).sort(), ['manifest.json', ...names].sort())) reject('INVENTORY');
  const manifestFile = join(root,'manifest.json');
  if (!lstatSync(manifestFile).isFile() || lstatSync(manifestFile).size > 64 * 1024) reject('MANIFEST');
  const bytes = readFileSync(manifestFile);
  if (!SHA.test(expectedManifestSha256 || '') || hash(bytes) !== expectedManifestSha256) reject('MANIFEST_PIN');
  const {bundle_id, ...content} = JSON.parse(bytes);
  if (!typedKeys(content,['format','schema_version','candidate_only','signed','capabilities','guardian_authorized',
    'risk_scoring_authorized','blocking_authorized','files','counts','pins','limits_profile'])
    || content.format !== FORMAT || content.schema_version !== 2 || content.candidate_only !== true || content.signed !== false
    || content.guardian_authorized !== false || content.risk_scoring_authorized !== false
    || content.blocking_authorized !== false || !same(content.capabilities,SCOPES)
    || content.limits_profile !== 'v2-research-100k'
    || bundle_id !== 'dqi-v2-' + hash(canonical(content))
    || !typedKeys(content.files,names) || !typedKeys(content.counts,Object.keys(LIMITS))
    || Object.keys(LIMITS).some(k => !Number.isSafeInteger(content.counts[k])
                                || content.counts[k] < 0 || content.counts[k] > LIMITS[k])) reject('MANIFEST');
  let total = 0;
  for (const [name,id] of Object.entries(APPLICATION_IDS)) {
    const entry = content.files[name];
    const path = join(root,name);
    const stat = lstatSync(path);
    if (!typedKeys(entry,['application_id','bytes','sha256']) || entry.application_id !== id || !stat.isFile()
      || stat.size < 1 || stat.size > 64*1024*1024 || (total += stat.size) > 128*1024*1024
      || stat.size !== entry.bytes || !SHA.test(entry.sha256)
      || hash(readFileSync(path)) !== entry.sha256) reject('FILE_IDENTITY');
  }
  return Object.freeze({...content,bundle_id});
}

const meaningful = row => [row.service_id,row.provider_id,row.purpose_id,row.review_level,row.role,row.label,row.app_id,row.asset_id];
const strength = row => row.matched_scope.domain.split('.').length * 2 + Number(row.matched_scope.match_mode === 'exact');
const ambiguous = (domain, scope) => ({status:'ambiguous', domain, matched_scope:scope, label:'归属待确认',
  service_id:null, provider_id:null, purpose_id:null, app_id:null, asset_id:null, not_usage_evidence:true});

export const providerNamespaceFallback = row => row?.status === 'documented_service'
  && row.review_level === 'L1' && row.role === 'platform' && row.service_id == null;

export function chooseDisplay(v2, v1, core) {
  // Provider namespace only fills a miss. A legacy hit or ambiguity is still evidence.
  const hits = [v1 || core ? (providerNamespaceFallback(v2) ? null : v2) : v2,v1,core].filter(Boolean);
  if (!hits.length) return null;
  const best = Math.max(...hits.map(strength));
  const strongest = hits.filter(row => strength(row) === best);
  const docs = strongest.filter(row => row.status !== 'upstream_hint');
  const compare = docs.length ? docs : strongest;
  const first = compare[0];
  const projection = row => [row.service_id ?? null, row.semantic_purpose ?? row.purpose_id ?? null,
    row.role, row.app_id ?? null];
  const providers = new Set(compare.map(row => row.provider_id ?? null)
    .filter(id => id !== null || !first.service_id));
  if (compare.some(row => row.status === 'ambiguous') || providers.size > 1
    || !compare.every(row => same(projection(row), projection(first)))) {
    return ambiguous(first.domain ?? first.matched_scope.domain, first.matched_scope);
  }
  return first;
}

export function openCandidate(root, {expectedManifestSha256, allowUnsignedCandidate=false}={}) {
  if (allowUnsignedCandidate !== true) reject('UNSIGNED');
  const manifest = verifyCandidateFiles(root,expectedManifestSha256);
  const connections = [];
  const open = name => {
    const db = database(join(root,name),APPLICATION_IDS[name]);
    connections.push(db);
    return db;
  };
  try {
    const runtime = open('runtime.sqlite');
    const entities = open('entities.sqlite');
    const atHost = runtime.prepare('SELECT * FROM rules WHERE domain = ? LIMIT 9');
    const ancestorMatches = runtime.prepare(
      'SELECT r.* FROM json_each(?) AS s ' +
      "CROSS JOIN (SELECT 'subdomains' AS mode UNION ALL SELECT 'suffix') AS m " +
      'CROSS JOIN rules AS r ON r.domain = s.value AND r.match_mode = m.mode ' +
      'ORDER BY s.key, r.match_mode, r.rule_id LIMIT 9');
    const purpose = entities.prepare('SELECT label_zh,r3_purpose FROM purposes WHERE purpose_id = ?');
    const provider = entities.prepare('SELECT label_zh FROM providers WHERE provider_id = ?');
    let iconStatement, closed = false;
    function resolve(input, {icons=false}={}) {
      if (closed) reject('CLOSED');
      const domain = normalizeDqiDomain(input);
      if (!domain) return null;
      const rows = atHost.all(domain);
      if (rows.length > 8) reject('RULE_FANOUT');
      const exact = rows.filter(row => row.match_mode === 'exact');
      let best = exact.length ? exact : rows.filter(row => row.match_mode === 'suffix');
      if (!best.length) {
        const labels = domain.split('.');
        const ancestors = labels.slice(1,-1).map((_,i) => labels.slice(i+1).join('.'));
        if (!ancestors.length) return null;
        const candidates = ancestorMatches.all(JSON.stringify(ancestors));
        if (!candidates.length) return null;
        best = candidates.filter(row => row.domain === candidates[0].domain);
        if (best.length > 8) reject('RULE_FANOUT');
      }
      const row = best[0];
      const matched_scope = {domain:row.domain, match_mode:row.match_mode};
      if (best.some(r => !same(meaningful(row), meaningful(r)))) return ambiguous(domain, matched_scope);
      const usage = row.purpose_id ? purpose.get(row.purpose_id) : null;
      if (row.purpose_id && !usage) reject('ENTITY_REFERENCE');
      const owner = row.provider_id ? provider.get(row.provider_id) : null;
      if (row.provider_id && !owner) reject('ENTITY_REFERENCE');
      return {...row, domain, status:'documented_service', matched_scope,
        semantic_purpose:usage?.r3_purpose ?? row.purpose_id,
        purpose_label:usage?.label_zh ?? null, provider_label:owner?.label_zh ?? null,
        asset_id:icons ? row.asset_id : null, not_usage_evidence:true};
    }

    return {
      manifest, resolve,
      resolveBatch(names, options) {
        if (!Array.isArray(names) || names.length > 500) reject('BATCH_LIMIT');
        return names.map(name => resolve(name,options));
      },
      asset(id, {icons=false}={}) {
        if (closed) reject('CLOSED');
        if (!icons || !id) return null;
        iconStatement ??= open('assets.sqlite').prepare('SELECT * FROM assets WHERE asset_id=?');
        const item = iconStatement.get(id);
        if (!item) return null;
        if (item.media_type !== 'image/png' || item.content.length > 256 * 1024 ||
            hash(item.content) !== item.sha256) reject('ASSET');
        return item;
      },
      close() {
        if (closed) return;
        closed = true;
        for (const db of connections.reverse()) db.close();
      },
    };
  } catch (error) {
    for (const db of connections.reverse()) db.close();
    throw error;
  }
}
