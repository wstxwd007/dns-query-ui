import {createHash} from 'node:crypto';
import {closeSync,fstatSync,lstatSync,mkdtempSync,openSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {normalizeDqiDomain} from './dqi-readonly-adapter.mjs';
import {isKnowledgeAuthorization} from './vendor/dqi-v2/publisher-v2-knowledge.mjs';

const files={'knowledge-r2.sqlite':16*1024*1024,'psl.dat':2*1024*1024,'lexicon-r2.json':512*1024};
const flags={candidate_only:true,approved:false,production_eligible:false,recognized:false,guardian_authorized:false,
  risk_scoring_authorized:false,blocking_authorized:false,h1_authorized:false,distribution_status:'review_required'};
const scopes=new Set(['exact','suffix','subdomains']);
const sources=new Set(['v2fly','adguard','disconnect','tracker_radar','public_endpoint_leads']);
const privateLabels=new Set(['internal','intranet','local','localhost','lan','home','test','invalid','example','corp','onion']);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const sha=/^[0-9a-f]{64}$/;
const validText=(value,max=500)=>typeof value==='string'&&value.trim().length>0&&value.length<=max&&!/[\p{C}]/u.test(value);

function verifiedBytes(root,name,expected){
  const path=join(root,name);
  const st=lstatSync(path);
  if(!st.isFile()||st.size<1||st.size>files[name]) throw Error('DQI_KNOWLEDGE_FILE');
  const fd=openSync(path,'r');
  try{
    const opened=fstatSync(fd);
    if(opened.ino!==st.ino||opened.dev!==st.dev||opened.size!==st.size) throw Error('DQI_KNOWLEDGE_SWAP');
    const bytes=readFileSync(fd);
    if(bytes.length!==st.size||digest(bytes)!==expected) throw Error('DQI_KNOWLEDGE_HASH');
    return bytes;
  }finally{closeSync(fd);}
}

function suffixLists(source){
  const icann=new Set(),all=new Set();
  let internal=true;
  for(const line of source.split(/\r?\n/)){
    if(line.includes('===BEGIN PRIVATE DOMAINS===')) internal=false;
    const rule=line.trim();
    if(!rule||rule.startsWith('//')) continue;
    const prefix=rule.startsWith('!')?'!':rule.startsWith('*.')?'*.':'';
    const value=normalizeDqiDomain('a.'+rule.slice(prefix.length))?.slice(2);
    if(value){all.add(prefix+value);if(internal)icann.add(prefix+value);}
  }
  function length(labels,rules){
    let best=1;
    for(let i=0;i<labels.length;i++){
      const tail=labels.slice(i).join('.');
      const depth=labels.length-i;
      if(rules.has('!'+tail)) return depth-1;
      if(rules.has(tail)) best=Math.max(best,depth);
      if(i+1<labels.length&&rules.has('*.'+labels.slice(i+1).join('.'))) best=Math.max(best,depth);
    }
    return best;
  }
  return domain=>{
    const parts=domain.split('.');
    if(parts.some(p=>privateLabels.has(p)||/^(internal|intranet)-|-(internal|intranet)$/.test(p))||!icann.has(parts.at(-1))) return false;
    const suffix=length(parts,all);
    return suffix<parts.length&&suffix===length(parts,icann);
  };
}

const empty=state=>({format:'dqi-knowledge-panel-v1',research_only:true,recognized:false,state,statements:[]});

/** Explicit, owner-controlled isolated assembly. The pin is supplied by the
 * already-authorized installer. Digest verification alone never authorizes use. */
export function openKnowledgeResearch(root,{pin,isolated=false}={}){
  if(isolated!==true) throw Error('DQI_KNOWLEDGE_PIN');
  return openKnowledge(root,pin);
}

export function openPublisherKnowledge(root,authorization){
  if(!isKnowledgeAuthorization(authorization)||authorization.expires<=Date.now())throw Error('DQI_KNOWLEDGE_AUTHORIZATION');
  return openKnowledge(root,authorization,authorization.policySha256);
}

function openKnowledge(root,pin,litePolicy){
  if(!Number.isSafeInteger(pin?.sequence)||pin.sequence<1||
    Object.keys(pin.hashes??{}).length!==3||!Object.keys(files).every(name=>sha.test(pin.hashes[name]??''))) throw Error('DQI_KNOWLEDGE_PIN');
  for(const sidecar of ['-wal','-shm','-journal']){
    if(lstatSync(join(root,'knowledge-r2.sqlite'+sidecar),{throwIfNoEntry:false})) throw Error('DQI_KNOWLEDGE_SIDECAR');
  }
  const bytes=verifiedBytes(root,'knowledge-r2.sqlite',pin.hashes['knowledge-r2.sqlite']);
  const boundary=suffixLists(verifiedBytes(root,'psl.dat',pin.hashes['psl.dat']).toString('utf8'));
  verifiedBytes(root,'lexicon-r2.json',pin.hashes['lexicon-r2.json']);
  const privateRoot=mkdtempSync(join(tmpdir(),'dqi-knowledge-'));
  let db;
  const close=()=>{try{db?.close();}finally{db=null;rmSync(privateRoot,{recursive:true,force:true});}};
  try{
    const file=join(privateRoot,'research.sqlite');
    writeFileSync(file,bytes,{flag:'wx',mode:0o600});
    db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
    if(db.prepare('PRAGMA application_id').get().application_id!==1146178353||db.prepare('PRAGMA user_version').get().user_version!==1||
      db.prepare('PRAGMA quick_check').get().quick_check!=='ok') throw Error('DQI_KNOWLEDGE_SCHEMA');
    const tables=db.prepare("SELECT name,type FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
    if(tables.map(row=>row.type+':'+row.name).join(',')!=='table:holds,table:lexical_display,table:metadata,table:record_provenance,table:statements')throw Error('DQI_KNOWLEDGE_STRUCTURE');
    const meta=Object.fromEntries(db.prepare('SELECT key,value FROM metadata').all().map(({key,value})=>[key,JSON.parse(value)]));
    if(meta.format!=='dqi-knowledge-research-v1'||meta.r2?.format!=='dqi-knowledge-research-r2'||
      !Object.keys(flags).every(key=>meta.flags?.[key]===flags[key])||meta.r2.distribution_status!=='review_required'||
      meta.r2.upstream_authentication!=='not_established'||meta.r2.lexicon_sha256!==pin.hashes['lexicon-r2.json']||
      meta.input_hashes?.['psl.dat']!==pin.hashes['psl.dat']||!Object.values(meta.input_hashes).includes(meta.r2.source_snapshot_sha256))throw Error('DQI_KNOWLEDGE_METADATA');
    if(litePolicy){
      const admission=meta.r2.source_admission;
      const allowed=new Set(['adguard','public_endpoint_leads','v2fly']);
      if(admission?.profile!=='lite-candidate'||admission.policy_sha256!==litePolicy||
        admission.distribution_authorized!==false||!Array.isArray(admission.allow_sources)||
        !admission.allow_sources.length||new Set(admission.allow_sources).size!==admission.allow_sources.length||
        admission.allow_sources.some(source=>!allowed.has(source)))throw Error('DQI_KNOWLEDGE_LITE_PROFILE');
      for(const table of ['statements','record_provenance','lexical_display']){
        if(db.prepare('SELECT source FROM '+table+' WHERE source NOT IN (SELECT value FROM json_each(?)) LIMIT 1')
          .get(JSON.stringify(admission.allow_sources)))throw Error('DQI_KNOWLEDGE_LITE_SOURCE');
      }
    }
    const hold=db.prepare('SELECT 1 FROM holds WHERE domain IN (SELECT value FROM json_each(?)) LIMIT 1');
    const statements=db.prepare(`
      WITH labels AS (SELECT value AS domain, key FROM json_each(?))
      SELECT s.domain AS scope_domain,s.scope,s.source,s.raw_label,s.source_kind,s.research_entity,
        COALESCE(s.translated_label,l.display_label,p.document_label,s.raw_label) AS display_label,
        CASE WHEN s.translated_label IS NOT NULL THEN 'r1_frozen_label' WHEN l.display_label IS NOT NULL THEN l.basis
             WHEN p.document_label IS NOT NULL THEN 'unverified_document_lead' ELSE 'raw_source_label' END AS label_basis,
        p.line_no,p.record_sha256
      FROM labels JOIN statements s USING(domain)
      LEFT JOIN record_provenance p USING(domain,scope,source,raw_label)
      LEFT JOIN lexical_display l USING(source,raw_label)
      WHERE s.scope='suffix' OR (labels.key=0 AND s.scope='exact') OR (labels.key>0 AND s.scope='subdomains')
      ORDER BY s.domain,s.scope,s.source,s.raw_label LIMIT 65
    `);
    return Object.freeze({
      counts:Object.freeze({...meta.r2.counts}),
      lookup(host,combinedStatus){
        if(!db||combinedStatus!=='unknown') return empty('combined_result_not_unknown');
        const domain=normalizeDqiDomain(host);
        if(!domain||!boundary(domain)) return empty('boundary_hold');
        const parts=domain.split('.');
        const ancestors=JSON.stringify(parts.slice(0,-1).map((_,i)=>parts.slice(i).join('.')));
        if(hold.get(ancestors)) return empty('boundary_review');
        const rows=statements.all(ancestors);
        if(rows.length>64) return empty('too_many_statements');
        if(!rows.length) return empty('no_source_statement');
        if(!rows.every(r=>sources.has(r.source)&&scopes.has(r.scope)&&Number.isSafeInteger(r.line_no)&&r.line_no>=1&&
          sha.test(r.record_sha256)&&[r.raw_label,r.display_label,r.source_kind,r.label_basis].every(value=>validText(value)))) return empty('unavailable');
        const conflict=new Set(rows.map(r=>r.research_entity).filter(Boolean)).size>1;
        return {...empty(conflict?'conflicting_source_labels':'source_statements_only'),generation:pin.sequence,
          statements:rows.map(({research_entity,...r})=>({...r,match_relation:r.scope==='exact'?'exact_host':'list_scope_only',
            snapshot_sha256:meta.r2.source_snapshot_sha256}))};
      },close
    });
  }catch(error){close();throw error;}
}
