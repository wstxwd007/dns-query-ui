/**
 * DNS Query Intelligence v0.3.3 / v0.4.0 / v0.4.1 candidate evidence adapter (isolated candidate validation only).
 * Node.js 24+ native SQLite. No network, writes, app configuration, telemetry or risk scoring.
 * The primary DNS Query UI integration must be reviewed against its full current source.
 */
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, lstatSync, realpathSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { domainToASCII } from 'node:url';
import { isIP } from 'node:net';

const HEX64 = /^[a-f0-9]{64}$/i;
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const MAX_INPUT = 500;
const OFFLINE_VALIDATION=Symbol('read-only candidate validation; never a trusted classifier');
const APPROVED_IDS = Object.freeze({
  'cn-priority': ['dqi-class-b6889859ffdf67a7b487c6fbc7725faf60a5bf2ccd24094681dde2b7d6105e26', 'dqi-class-30ced861406251cf2047932bcdf938dbee7309526bd7a0cb9846079004fb0a86', 'dqi-class-93926f4e33d674fd81e10f00b5e3d13062e36d7142077707174056962e5396e3'],
  full: ['dqi-class-0b5f0d5476ae2773a5fc9b7f3aff17533fd3316404e15310987accae5e19cb51', 'dqi-class-36a2637a47843690b0a419ccb92e04f7cf8f7e38f202f9c9b207567af4838d8d', 'dqi-class-dc76419998688641ba63810ee31e952f3a83ccf54722b43d3c0bcae6164e453d']
});

function deny(code) { throw Object.assign(new Error(`DQI_${code}`), { code: `DQI_${code}` }); }
function digest(buf) { return createHash('sha256').update(buf).digest('hex'); }
function fileDigest(file){const fd=openSync(file,'r'),hash=createHash('sha256'),buffer=Buffer.allocUnsafe(65536);try{let count;while((count=readSync(fd,buffer,0,buffer.length,null)))hash.update(buffer.subarray(0,count));return hash.digest('hex');}finally{closeSync(fd);}}
function fileHeader(file){const fd=openSync(file,'r'),buffer=Buffer.alloc(20);try{readSync(fd,buffer,0,20,0);return buffer;}finally{closeSync(fd);}}

export const BUNDLE_FILES = Object.freeze([
  'candidate-db/intelligence.sqlite','candidate-db/manifest.json',
  'candidate-input/import-report.json','candidate-input/quality-report.json',
  'profile/profile-report.json','profile/mapping.json','profile/purposes.json',
  'profile/service-hierarchy.json','profile/import-policy.json','candidate-input/sources.json',
  'candidate-input/import-policy.json','candidate-input/records.jsonl','candidate-db/SHA256SUMS',
  'upstream/V2FLY-COMMIT','upstream/PSL-SHA256SUMS','upstream/public_suffix_list.dat','upstream/V2FLY-LICENSE'
]);
export const V040_BUNDLE_FILES=Object.freeze([...BUNDLE_FILES,'profile/include-overrides.json','profile/service-roles.json','candidate-input/license-manifest.json','upstream/SOURCE-FILES.json']);
export function safeFile(root, relative) {
  if (typeof relative!=='string' || !/^[a-zA-Z0-9._/-]+$/.test(relative) || relative.startsWith('/') || relative.split('/').some(p=>!p||p==='..'||p==='.')) deny('UNSAFE_PATH');
  const file=resolve(root,relative);
  if(!file.startsWith(root+sep))deny('UNSAFE_PATH');
  let current=root;
  for(const part of relative.split('/')) {
    current=join(current,part);const info=lstatSync(current);
    if(info.isSymbolicLink())deny('UNSAFE_FILE');
  }
  const info=lstatSync(file);
  if(!info.isFile()||info.nlink!==1||info.size>32*1024*1024||!realpathSync(file).startsWith(root+sep))deny('UNSAFE_FILE');
  return file;
}
function parseJSON(root, relative) { return JSON.parse(readFileSync(safeFile(root, relative), 'utf8')); }
function canonicalJSON(value) {
  // Python json.dumps(... sort_keys=True, ensure_ascii=False, separators=(',', ':')) for this string-only schema.
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonicalJSON(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
export function normalizeDqiDomain(input) {
  if(typeof input!=='string')return null;
  let name=input.trim().replace(/\.+$/,'').toLowerCase();
  if(!name||/[\s/:@?#\\%]/u.test(name)||name.length>1024)return null;
  // Python's stdlib IDNA2003 differs from WHATWG UTS46. Preserve ASCII
  // A-labels literally (including Python-accepted noncanonical xn-- labels),
  // and implement Nameprep's common compatibility/casefold mappings before
  // conversion. Broader Unicode equivalence remains a documented limitation.
  if(/[^\x00-\x7f]/u.test(name)) {
    name=name.normalize('NFKC').replace(/ß/g,'ss').replace(/ς/g,'σ')
      .replace(/[\u00ad\u034f\u1806\u180b-\u180d\u200b-\u200d\u2060\ufe00-\ufe0f\ufeff]/gu,'');
    name=domainToASCII(name);
  }
  if(!name||name.length>253||!name.includes('.')||!name.split('.').every(p=>LABEL.test(p))||isIP(name))return null;
  return name;
}
function ancestor(parent, child, parents) {
  const seen = new Set();let cur = child;
  while (Object.hasOwn(parents,cur)) {
    if (seen.has(cur)) deny('TAXONOMY_CYCLE');seen.add(cur);
    cur = parents[cur];if (cur === parent) return true;
  }
  return false;
}
function strength(e) {return [e.domain.split('.').length, Number(e.match_mode==='exact')];}
function greater(a,b) {return a[0]>b[0]||(a[0]===b[0]&&a[1]>b[1]);}
function same(a,b) {return a[0]===b[0]&&a[1]===b[1];}
export function resolveDqiEvidence(domain, evidence, taxonomy) {
  const parents = taxonomy.parents;
  const byService = new Map();
  for (const e of evidence) if (e.evidence_kind === 'service' && e.service) {
    if(!byService.has(e.service)) byService.set(e.service,[]);
    byService.get(e.service).push(e);
  }
  const associated = [...byService.keys()].sort();
  const threatCount = evidence.filter(e=>e.evidence_kind==='threat').length;
  const none = {domain,status:'unmatched',primary_service:null,primary_category:null,purpose:'unknown',associated_services:[],strongest_services:[],matched_evidence_count:evidence.length,unique_service_count:0,threat_evidence_count:threatCount,taxonomy_sha256:taxonomy.taxonomy_sha256};
  if (!associated.length) return none;
  let max=[-1,-1];const strengths=new Map();
  for (const [service,rows] of byService) {
    const value=rows.map(strength).reduce((a,b)=>greater(b,a)?b:a,[-1,-1]);
    strengths.set(service,value);if(greater(value,max))max=value;
  }
  const strongest=associated.filter(s=>same(strengths.get(s),max));
  const leaves=strongest.filter(s=>!strongest.some(other=>s!==other&&ancestor(s,other,parents)));
  let primary=leaves.length===1?leaves[0]:null;
  let category=null,purpose='unknown';
  if(primary) {
    const cats=new Set(byService.get(primary).map(e=>e.category));
    if(cats.size!==1) primary=null;
    else {
      category=[...cats][0];
      const purposes=new Set(byService.get(primary).filter(e=>e.domain===domain&&e.purpose!=='unknown').map(e=>e.purpose));
      if(purposes.size===1)purpose=[...purposes][0];
    }
  }
  let layers={};
  if(evidence.some(e=>e.entity_type)){const selected=(byService.get(primary)||[]).filter(e=>same(strength(e),max)),roles=new Set(selected.map(e=>e.entity_type)),providers=new Set(selected.map(e=>e.provider).filter(Boolean));layers={primary_entity_type:roles.size===1?[...roles][0]:'unknown',provider:providers.size===1?[...providers][0]:null,origin_groups:[...new Set(evidence.map(e=>e.origin_group).filter(Boolean))].sort()};}
  return {...layers,domain,status:primary?'resolved':'ambiguous',primary_service:primary,primary_category:category,purpose,
    associated_services:associated,strongest_services:leaves,matched_evidence_count:evidence.length,
    unique_service_count:byService.size,threat_evidence_count:threatCount,taxonomy_sha256:taxonomy.taxonomy_sha256};
}

function pythonRowJSON(row, confidenceIndex=-1) {
  return '['+row.map((value,i)=> {
    if(i===confidenceIndex&&typeof value==='number') {
      if(Number.isInteger(value))return value.toFixed(1);
      const absolute=Math.abs(value);
      if(absolute&&absolute<1e-4)return value.toExponential().replace(/e([+-])(\d)$/,'e$10$2');
    }
    return JSON.stringify(value);
  }).join(',')+']';
}
function semanticIdentity(db,pslHash,reviewed,rules) {
  const hash=createHash('sha256').update((reviewed?'DQI-SEMANTIC-IDENTITY-V3\n':'DQI-SEMANTIC-IDENTITY-V2\n')+pslHash+'\n');
  for(const row of db.prepare('SELECT source_id,upstream_url,license_id,redistributable,upstream_version FROM sources ORDER BY source_id').iterate()) {
    hash.update('S'+pythonRowJSON(Object.values(row))+'\n');
  }
  for(const row of db.prepare(`SELECT domain,match_mode,evidence_kind,category,service,purpose,source_id,confidence,first_seen,expires_at,upstream_ref
      FROM indicators ORDER BY domain,match_mode,evidence_kind,category,service,purpose,source_id,upstream_ref`).iterate()) {
    // Collect only domain membership during the mandatory verified pass.
    // A domain may carry both exact and suffix evidence.
    rules.set(row.domain, row.match_mode === 'suffix' || rules.get(row.domain) === true);
    hash.update('R'+pythonRowJSON(Object.values(row),7)+'\n');
  }
  if(reviewed)for(const row of db.prepare('SELECT i.domain,i.match_mode,i.service,i.upstream_ref,p.origin_group,p.entity_type,p.provider,p.reviewed_at,p.review_note,p.rule_sha256,p.source_sha256 FROM indicators i JOIN indicator_provenance p ON p.indicator_id=i.id ORDER BY i.domain,i.match_mode,i.evidence_kind,i.category,i.service,i.purpose,i.source_id,i.upstream_ref').iterate())hash.update('P'+pythonRowJSON(Object.values(row))+'\n');
  return hash.digest('hex');
}
export function inspectCandidateBundle(bundleRoot,profile,{allowUnpinned=false}={}) {
  if(!Object.hasOwn(APPROVED_IDS,profile))deny('UNKNOWN_PROFILE');
  if(lstatSync(bundleRoot).isSymbolicLink())deny('UNSAFE_PATH');
  const root=realpathSync(bundleRoot),bundle=parseJSON(root,'candidate-bundle.json');
  const reviewed=bundle.format==='dqi-candidate-bundle-v3',inventory=reviewed?V040_BUNDLE_FILES:BUNDLE_FILES;
  if(!['dqi-candidate-bundle-v2','dqi-candidate-bundle-v3'].includes(bundle.format)||bundle.candidate_only!==true||bundle.signed!==false||bundle.profile!==profile
      ||(!allowUnpinned&&!APPROVED_IDS[profile].includes(bundle.classification_id))||!bundle.files||typeof bundle.files!=='object')deny('UNAPPROVED_BUNDLE');
  const names=Object.keys(bundle.files).sort();
  if(canonicalJSON(names)!==canonicalJSON([...inventory].sort()))deny('INCOMPLETE_BUNDLE');
  let bytes=0;
  for(const name of names){
    const entry=bundle.files[name];
    if(!Number.isSafeInteger(entry?.bytes)||entry.bytes<0||!HEX64.test(entry.sha256))deny('INVALID_FILE_MANIFEST');
    bytes+=entry.bytes;if(bytes>64*1024*1024)deny('BUNDLE_SIZE');
    const file=safeFile(root,name);
    if(statSync(file).size!==entry.bytes||fileDigest(file)!==entry.sha256)deny('BUNDLE_HASH_MISMATCH');
  }
  const manifest=parseJSON(root,'candidate-db/manifest.json'),mapping=parseJSON(root,'profile/mapping.json');
  const profileReport=parseJSON(root,'profile/profile-report.json'),policy=parseJSON(root,'profile/import-policy.json');
  const purposes=parseJSON(root,'profile/purposes.json'),hierarchy=parseJSON(root,'profile/service-hierarchy.json');
  const imported=parseJSON(root,'candidate-input/import-report.json'),quality=parseJSON(root,'candidate-input/quality-report.json');
  if(manifest.schema_version!==(reviewed?3:2)||!(reviewed?['0.4.0-candidate','0.4.1-candidate']:allowUnpinned?['0.3.3-candidate','0.5.0-unified-candidate']:['0.3.3-candidate']).includes(manifest.version)||manifest.sample_data_only!==true
      ||manifest.build_id!==bundle.build_id||manifest.content_sha256!==bundle.content_sha256||manifest.record_count!==bundle.record_count
      ||!Number.isFinite(Date.parse(manifest.created_at))||!Number.isSafeInteger(manifest.record_count)||manifest.record_count<1||manifest.record_count>50000)deny('MANIFEST_MISMATCH');
  const asset=manifest.assets?.[0],dbFile=safeFile(root,'candidate-db/intelligence.sqlite'),data=fileHeader(dbFile);
  if(manifest.assets.length!==1||asset?.name!=='intelligence.sqlite'||bundle.files['candidate-db/intelligence.sqlite'].bytes!==asset.bytes||bundle.files['candidate-db/intelligence.sqlite'].sha256!==asset.sha256)deny('DATABASE_HASH_MISMATCH');
  if(data.subarray(0,16).toString()!=='SQLite format 3\0'||data[18]!==1||data[19]!==1)deny('WAL_DATABASE_REJECTED');
  for(const suffix of ['-wal','-shm','-journal']) { try { lstatSync(dbFile+suffix);deny('WAL_DATABASE_REJECTED'); } catch(e) {if(e.code!=='ENOENT')throw e;} }
  if(hierarchy.schema_version!==1||!hierarchy.parents||Array.isArray(hierarchy.parents)||typeof hierarchy.parents!=='object')deny('TAXONOMY_SCHEMA');
  const taxonomyHash=digest(Buffer.from(canonicalJSON(hierarchy))),namesSet=new Set(Object.values(mapping).map(x=>x.service));
  if(taxonomyHash!==bundle.taxonomy_sha256||profileReport.taxonomy_sha256!==taxonomyHash)deny('TAXONOMY_HASH_MISMATCH');
  const roles=reviewed?parseJSON(root,'profile/service-roles.json'):null;
  if(reviewed)for(const name of Object.keys(roles.services))namesSet.add(name);
  for(const [child,parent]of Object.entries(hierarchy.parents)) {
    if(!namesSet.has(child)||!namesSet.has(parent)||child===parent||ancestor(child,child,hierarchy.parents))deny('TAXONOMY_CYCLE');
  }
  const identity={profile,groups:mapping,purpose_overrides:purposes,import_policy:policy,...(reviewed?{include_overrides:parseJSON(root,'profile/include-overrides.json'),service_roles:roles}:{})};
  const profileHash=digest(Buffer.from(canonicalJSON(identity)));
  if(profileHash!==bundle.profile_sha256||profileHash!==profileReport.profile_sha256||profileReport.format!==(reviewed?'dqi-profile-v3':'dqi-profile-v2')||profileReport.candidate_only!==true
      ||canonicalJSON(Object.keys(mapping).sort())!==canonicalJSON(profileReport.selected_groups)||Object.keys(mapping).length!==profileReport.selected_group_count)deny('PROFILE_HASH_MISMATCH');
  const classification='dqi-class-'+digest(Buffer.from(canonicalJSON({build_id:bundle.build_id,profile_sha256:profileHash,taxonomy_sha256:taxonomyHash})));
  if(classification!==bundle.classification_id)deny('CLASSIFICATION_ID_MISMATCH');
  if(readFileSync(safeFile(root,'upstream/V2FLY-COMMIT'),'utf8').trim()!==bundle.source_commit
      ||digest(readFileSync(safeFile(root,'upstream/public_suffix_list.dat')))!==manifest.psl_sha256
      ||imported.source_commit!==bundle.source_commit||imported.records!==manifest.record_count||quality.database_records!==manifest.record_count
      ||!imported.candidate_only||!quality.candidate_only||quality.resolution_on_rule_domains?.taxonomy_sha256!==taxonomyHash
      ||canonicalJSON(policy)!==canonicalJSON(parseJSON(root,'candidate-input/import-policy.json'))
      ||canonicalJSON(policy)!==canonicalJSON(imported.import_policy))deny('SOURCE_IDENTITY_MISMATCH');
  if(reviewed){const license=parseJSON(root,'candidate-input/license-manifest.json');if(license.candidate_only!==true||license.sources.length!==1||license.sources[0].redistributable!==false||license.sources[0].notice_sha256!==digest(readFileSync(safeFile(root,'upstream/V2FLY-LICENSE'))))deny('SOURCE_IDENTITY_MISMATCH');}
  if(manifest.version==='0.4.1-candidate'){
    const reviews=identity.include_overrides,audit=reviews.source_review_manifest;
    if(audit?.source_id!=='v2fly'||audit.license_id!=='MIT'||audit.upstream_commit!==bundle.source_commit||audit.new_external_sources_imported!==false||canonicalJSON(audit.allowed_profiles)!==canonicalJSON(['cn-priority','full'])||audit.notice_sha256!==bundle.files['upstream/V2FLY-LICENSE'].sha256||!audit.reviewer||!audit.decision)deny('SOURCE_IDENTITY_MISMATCH');
    for(const review of [...Object.values(reviews.groups),...Object.values(reviews.domain_rules)])if((review.match_mode||review.reviewed_at===audit.reviewed_at)&&(review.match_mode!=='exact'||review.source_id!=='v2fly'||review.license_id!=='MIT'||review.upstream_commit!==bundle.source_commit||!review.reviewer||!review.decision||canonicalJSON(review.allowed_profiles)!==canonicalJSON(audit.allowed_profiles)))deny('SOURCE_IDENTITY_MISMATCH');
  }
  return {root,bundle,manifest,dbFile,reviewed,inventory,taxonomy:{parents:hierarchy.parents,taxonomy_sha256:taxonomyHash},profileReport};
}
export function openCandidateForIsolatedTest({bundleRoot,profile,isolated=false,allowUnsignedCandidate=false,githubPreview=false,offlinePermit,allowUnpinned=false}={}) {
  // Candidate evidence is never a trusted production release. This explicit, local
  // GitHub preview mode only adds service attribution, never policy or risk scores.
  const realRoot=typeof bundleRoot==='string'?realpathSync(bundleRoot):'';
  const localGitHub=(githubPreview===true&&process.env.DQI_GITHUB_EVIDENCE_PREVIEW==='1'
    &&(realRoot==='/data/dqi-github/cn-priority'||realRoot==='/data/dqi-github/full'||realRoot==='/data/dqi-github/v040/full'||realRoot==='/data/dqi-github/v040/cn-priority'||realRoot==='/data/dqi-github/v041/full'||realRoot==='/data/dqi-github/v041/cn-priority'
      ||/^\/data\/dqi-github\/(?:v04[01]\/)?(?:managed\/(?:releases\/[A-Za-z0-9_-]+|\.staging-[A-Za-z0-9_-]+)|\.staging-[A-Za-z0-9_-]+)$/.test(realRoot)));
  const isolatedAllowed=isolated&&allowUnsignedCandidate&&process.env.DQI_ISOLATED_TEST==='1';
  if(!isolatedAllowed&&!localGitHub&&offlinePermit!==OFFLINE_VALIDATION)deny('PRODUCTION_REJECTED');
  const {bundle,manifest,dbFile,taxonomy,reviewed,inventory}=inspectCandidateBundle(bundleRoot,profile,{allowUnpinned});
  if(localGitHub){const expected=realRoot.startsWith('/data/dqi-github/v041/')?'0.4.1-candidate':realRoot.startsWith('/data/dqi-github/v040/')?'0.4.0-candidate':'0.3.3-candidate';if(manifest.version!==expected)deny('GITHUB_PROFILE_VERSION_MISMATCH');}
  const taxonomyHash=taxonomy.taxonomy_sha256;
  const rules = new Map();
  const db=new DatabaseSync(dbFile,{readOnly:true,allowExtension:false});
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
    if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger') OR (type='table' AND sql NOT LIKE 'CREATE TABLE %')").get())deny('SQLITE_SCHEMA');
    for(const name of ['metadata','sources','indicators',...(reviewed?['indicator_provenance']:[])])if(db.prepare('PRAGMA table_xinfo('+name+')').all().some(c=>c.hidden))deny('SQLITE_SCHEMA');
    if(db.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||db.prepare('PRAGMA foreign_key_check').get())deny('SQLITE_INTEGRITY');
    const count=Number(db.prepare('SELECT COUNT(*) AS n FROM indicators').get().n),metadata=Object.fromEntries(db.prepare('SELECT key,value FROM metadata').all().map(r=>[r.key,r.value]));
    if(count!==bundle.record_count||metadata.schema_version!==(reviewed?'3':'2')||metadata.database_version!==manifest.version||metadata.sample_data_only!=='true'
        ||metadata.created_at!==manifest.created_at||metadata.build_id!==bundle.build_id||metadata.content_sha256!==bundle.content_sha256||metadata.psl_sha256!==manifest.psl_sha256)deny('SQLITE_SCHEMA');
    const sourceRows=db.prepare('SELECT source_id,upstream_url,license_id,redistributable,upstream_version FROM sources ORDER BY source_id').all();
    const catalog=parseJSON(realpathSync(bundleRoot),'candidate-input/sources.json');
    if(!Array.isArray(manifest.sources)||manifest.sources.length!==sourceRows.length||Object.keys(catalog).length!==sourceRows.length)deny('SOURCE_IDENTITY_MISMATCH');
    for(const row of sourceRows){
      const listed=manifest.sources.find(s=>s.source_id===row.source_id),input=catalog[row.source_id];
      if(!listed||!input||row.upstream_version!==bundle.source_commit
          ||listed.upstream_version!==row.upstream_version||input.upstream_version!==row.upstream_version
          ||listed.license_id!==row.license_id||input.license_id!==row.license_id||input.upstream_url!==row.upstream_url
          ||listed.redistributable!==Boolean(row.redistributable)||input.redistributable!==Boolean(row.redistributable))deny('SOURCE_IDENTITY_MISMATCH');
    }
    if(reviewed){
      const registry=parseJSON(realpathSync(bundleRoot),'profile/service-roles.json'),inventory=parseJSON(realpathSync(bundleRoot),'upstream/SOURCE-FILES.json'),license=parseJSON(realpathSync(bundleRoot),'candidate-input/license-manifest.json');
      if(license.new_external_sources_imported!==false||license.sources[0].source_id!=='v2fly'||license.sources[0].license_id!=='MIT'||license.sources[0].upstream_version!==bundle.source_commit||registry.schema_version!==1||inventory.format!=='dqi-upstream-files-v1')deny('SOURCE_IDENTITY_MISMATCH');
      const provenance=db.prepare('SELECT i.service,p.origin_group,p.entity_type,p.provider,p.reviewed_at,p.review_note,p.rule_sha256,p.source_sha256 FROM indicators i JOIN indicator_provenance p ON i.id=p.indicator_id').iterate();
      let provenanceCount=0;
      for(const row of provenance){provenanceCount++;const role=registry.services[row.service];if(!role||role.entity_type!==row.entity_type||role.provider!==row.provider||!row.reviewed_at||!row.review_note||!HEX64.test(row.rule_sha256)||inventory.files['data/'+row.origin_group]?.sha256!==row.source_sha256)deny('SOURCE_IDENTITY_MISMATCH');}
      if(provenanceCount!==count)deny('SQLITE_SCHEMA');
    }
    const content=semanticIdentity(db,manifest.psl_sha256,reviewed,rules);
    if(content!==manifest.content_sha256||'dqi-'+content.slice(0,20)!==manifest.build_id)deny('CONTENT_IDENTITY_MISMATCH');
  } catch(error) {db.close();throw error;}
  const watched=['candidate-bundle.json',...inventory].map(name=>{const file=safeFile(realpathSync(bundleRoot),name),s=statSync(file);return {file,bytes:s.size,mtime:s.mtimeMs,ino:s.ino};});
  let closed=false;const statements=new Map();
  // Only verified rule data is shared between calls. Index neither client
  // inputs nor decisions. Large bundles stay on the prepared SQL path.
  let evidenceIndex = null, directHits = 0;
  function buildEvidenceIndex() {
    const columns = 'domain,match_mode,evidence_kind,category,service,purpose,source_id,confidence,first_seen,expires_at,upstream_ref';
    const provenance = reviewed ? ',p.origin_group,p.entity_type,p.provider,p.reviewed_at,p.review_note,p.rule_sha256,p.source_sha256' : '';
    const join = reviewed ? ' JOIN indicator_provenance p ON p.indicator_id=indicators.id' : '';
    const index = new Map();
    let budget = 4 * 1024 * 1024;
    for (const row of db.prepare(`SELECT ${columns}${provenance} FROM indicators${join}
        ORDER BY domain,evidence_kind,source_id`).iterate()) {
      for (const field of Object.values(row)) if (typeof field === 'string') budget -= Buffer.byteLength(field);
      if (budget < 0) return null;
      if (!index.has(row.domain)) index.set(row.domain, []);
      index.get(row.domain).push(row);
    }
    return index;
  }
  function lookup(normalized,asOf,includeEvidence,possible) {
    if(!normalized)return {domain:null,status:'invalid',primary_service:null,primary_category:null,purpose:'unknown',associated_services:[],strongest_services:[],matched_evidence_count:0,unique_service_count:0,threat_evidence_count:0,taxonomy_sha256:taxonomyHash,...(includeEvidence?{evidence:[]}: {})};
    if (!possible) return {...resolveDqiEvidence(normalized, [], taxonomy), ...(includeEvidence ? {evidence:[]} : {})};
    const labels=normalized.split('.'),suffixes=labels.slice(0,-1).map((_,i)=>labels.slice(i).join('.'));
    if (rules.has(normalized) && ++directHits === 512 && bundle.record_count <= 12000) {
      evidenceIndex = buildEvidenceIndex();
    }
    if (evidenceIndex) {
      const evidence = [];
      for (const name of suffixes) {
        for (const row of evidenceIndex.get(name) ?? []) {
          if (row.expires_at !== null && row.expires_at < asOf) continue;
          if (row.match_mode !== 'suffix' && !(name === normalized && row.match_mode === 'exact')) continue;
          evidence.push({...row,purpose:name === normalized ? row.purpose : 'unknown'});
        }
      }
      return {...resolveDqiEvidence(normalized,evidence,taxonomy),...(includeEvidence ? {evidence} : {})};
    }
    const n=suffixes.length;
    const key=n+':'+(includeEvidence?'raw':'resolution');
    const provenance=reviewed?(includeEvidence?',p.origin_group,p.entity_type,p.provider,p.reviewed_at,p.review_note,p.rule_sha256,p.source_sha256':',p.origin_group,p.entity_type,p.provider'):'',join=reviewed?' JOIN indicator_provenance p ON p.indicator_id=indicators.id':'';
    const columns=includeEvidence?'domain,match_mode,evidence_kind,category,service,purpose,source_id,confidence,first_seen,expires_at,upstream_ref':'domain,match_mode,evidence_kind,category,service,purpose';
    if(!statements.has(key))statements.set(key,db.prepare(`SELECT ${columns}${provenance}
      FROM indicators${join} WHERE domain IN (${suffixes.map(()=>'?').join(',')}) AND (match_mode='suffix' OR (match_mode='exact' AND domain=?))
      AND (expires_at IS NULL OR expires_at>=?) ORDER BY LENGTH(domain) DESC,evidence_kind,source_id`));
    const evidence=statements.get(key).all(...suffixes,normalized,asOf).map(e=>({...e,purpose:e.domain===normalized?e.purpose:'unknown'}));
    return {...resolveDqiEvidence(normalized,evidence,taxonomy),...(includeEvidence?{evidence}: {})};
  }
  return Object.freeze({profile,classification_id:bundle.classification_id,taxonomy_sha256:taxonomyHash,
    metadata:Object.freeze({profile,classificationId:bundle.classification_id,buildId:bundle.build_id,sourceCommit:bundle.source_commit,
      taxonomySha256:taxonomyHash,profileSha256:bundle.profile_sha256,recordCount:bundle.record_count,updatedAt:manifest.created_at,
      databaseVersion:manifest.version,schemaVersion:manifest.schema_version,integrityVerified:true,authenticated:false,signed:false,candidateOnly:true}),
    matchBatch(names,{asOf=new Date().toISOString().slice(0,10),includeEvidence=false}={}) {
      if(closed)deny('CLOSED');
      for(const old of watched){try{const s=lstatSync(old.file);if(!s.isFile()||s.isSymbolicLink()||s.size!==old.bytes||s.mtimeMs!==old.mtime||s.ino!==old.ino)deny('ACTIVE_ASSET_CHANGED');}catch{deny('ACTIVE_ASSET_CHANGED');}}
      if(!Array.isArray(names)||names.length>MAX_INPUT)deny('BATCH_LIMIT');
      if(!/^\d{4}-\d{2}-\d{2}$/.test(asOf)||!Number.isFinite(Date.parse(asOf))||new Date(asOf).toISOString().slice(0,10)!==asOf)deny('INVALID_DATE');
      // Validation above runs for every batch. Keep duplicate results isolated
      // and never carry a lookup across dates, readers or evidence modes.
      const seen = new Map();
      return names.map(name => {
        const domain = normalizeDqiDomain(name);
        // Siblings without a direct rule share exactly the same inherited
        // evidence. Keep direct matches distinct: purposes never inherit.
        let key = domain;
        if (domain && !rules.has(domain)) {
          key = "";
          for (let i = domain.indexOf("."); i >= 0; i = domain.indexOf(".", i + 1)) {
            const parent = domain.slice(i + 1);
            if (!parent.includes(".")) break;
            if (rules.get(parent)) { key = "." + parent; break; }
          }
        }
        const hit = seen.get(key);
        if (hit) return {...hit, domain, associated_services:[...hit.associated_services],
          strongest_services:[...hit.strongest_services],
          ...(hit.origin_groups ? {origin_groups:[...hit.origin_groups]} : {}),
          ...(includeEvidence ? {evidence:hit.evidence.map(row => ({...row}))} : {})};
        const result = lookup(domain, asOf, includeEvidence, !!key);
        seen.set(key, result);
        return result;
      });
    },close(){if(!closed){closed=true;evidenceIndex=null;db.close();}}
  });
}

/** Explicit offline verifier: read-only, approved unsigned bundles, no app enablement or policy verdict. */
export function openCandidateForOfflineValidation({bundleRoot,profile}={}){
  return openCandidateForIsolatedTest({bundleRoot,profile,offlinePermit:OFFLINE_VALIDATION});
}

/** Only for the Unified Release core preview. Verified-but-unapproved DNS evidence
 * is read-only: this does not enable Guardian, risk scoring or the legacy worker. */
export function openUnifiedCorePreview({bundleRoot}={}) {
  const root=realpathSync(bundleRoot);
  if(!/^\/data\/dqi-unified\/(?:full|\.staging-[A-Za-z0-9_-]+)$/.test(root) &&
     !(process.env.NODE_ENV==='test'&&process.env.DQI_TEST_UNIFIED_PREVIEW==='1'))deny('UNIFIED_PREVIEW_ROOT');
  return openCandidateForIsolatedTest({bundleRoot,profile:'full',offlinePermit:OFFLINE_VALIDATION,allowUnpinned:true});
}
