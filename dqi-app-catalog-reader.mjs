/**
 * Read-only DNS App Catalog candidate companion. Does NOT supply production
 * attribution, risk scores, device-usage sessions or child-guardian verdicts.
 */
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, realpathSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { normalizeDqiDomain } from './dqi-readonly-adapter.mjs';

const HASH=/^[a-f0-9]{64}$/;
const hash=(bytes)=>createHash('sha256').update(bytes).digest('hex');
const canonical=(row)=>JSON.stringify(row);
function fail(code){throw Object.assign(new Error(code),{code});}

export function openDqiAppCatalog(directory){
  const root=realpathSync(resolve(directory));
  const manifestPath=join(root,'manifest.json'),dbPath=join(root,'dns-app-catalog.sqlite');
  const manifest=JSON.parse(readFileSync(manifestPath,'utf8'));
  const asset=manifest.asset;
  if(manifest.format!=='dqi-dns-app-catalog-v1'||manifest.schema_version!==1||manifest.candidate_only!==true||
     asset?.name!=='dns-app-catalog.sqlite'||!HASH.test(String(asset?.sha256||''))||
     !HASH.test(String(manifest.content_sha256||''))||manifest.build_id!=='dqi-app-'+manifest.content_sha256.slice(0,20))fail('DQI_APP_MANIFEST_INVALID');
  const st=statSync(dbPath);
  if(!st.isFile()||st.size>16*1024*1024||st.size!==asset.bytes||hash(readFileSync(dbPath))!==asset.sha256)fail('DQI_APP_ASSET_INVALID');
  const database=new DatabaseSync(dbPath,{readOnly:true,allowExtension:false});
  try{
    database.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
    if(database.prepare('PRAGMA integrity_check').get()?.integrity_check!=='ok'||database.prepare('PRAGMA foreign_key_check').get())fail('DQI_APP_INTEGRITY_FAILED');
    if(database.prepare("SELECT 1 FROM sqlite_schema WHERE type IN ('view','trigger')").get())fail('DQI_APP_SCHEMA_INVALID');
    const metadata=Object.fromEntries(database.prepare('SELECT key,value FROM metadata').all().map(r=>[r.key,r.value]));
    if(metadata.format!==manifest.format||metadata.schema_version!=='1'||metadata.candidate_only!=='true'||metadata.content_sha256!==manifest.content_sha256)fail('DQI_APP_METADATA_INVALID');
    const schema=[['catalog_sources','source_id,upstream_url,license_id,redistribution_reviewed,upstream_version','source_id'],
      ['applications','app_id,name,name_zh,category,icon_key,source_id','app_id'],
      ['dns_evidence','domain,match_mode,app_id,dns_role,confidence,review_status,source_id,reference','domain,match_mode,app_id,dns_role,source_id']];
    const sh=createHash('sha256').update('DQI-DNS-APP-SEMANTIC-V1\n');
    for(const [table,columns,order] of schema){
      const fields=columns.split(',');
      for(const row of database.prepare(`SELECT ${columns} FROM ${table} ORDER BY ${order}`).iterate()){
        sh.update(table+':'+canonical(fields.map(c=>row[c]))+'\n');
      }
    }
    if(sh.digest('hex')!==manifest.content_sha256)fail('DQI_APP_SEMANTIC_MISMATCH');
    for(const [table,key] of [['catalog_sources','sources'],['applications','apps'],['dns_evidence','dns_evidence']]){
      if(database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n!==manifest[key])fail('DQI_APP_COUNT_MISMATCH');
    }
    if(database.prepare("SELECT COUNT(*) AS n FROM dns_evidence WHERE review_status='reviewed'").get().n!==manifest.reviewed_evidence)fail('DQI_APP_REVIEW_MISMATCH');
  }catch(e){database.close();throw e;}
  let closed=false;
  return Object.freeze({
    metadata:Object.freeze({format:manifest.format,buildId:manifest.build_id,appCount:manifest.apps,
      candidateCount:manifest.dns_evidence,reviewedCount:manifest.reviewed_evidence,
      contentSha256:manifest.content_sha256,generatedAt:manifest.created_at,candidateOnly:true}),
    listApps(limit=100){
      if(closed)fail('DQI_APP_CLOSED');if(!Number.isSafeInteger(limit)||limit<1||limit>500)fail('DQI_APP_LIMIT');
      return database.prepare('SELECT app_id,name,name_zh,category,icon_key FROM applications ORDER BY app_id LIMIT ?').all(limit);
    },
    getApp(appId){
      if(closed)fail('DQI_APP_CLOSED');
      if(typeof appId!=='string'||!/^[a-z][a-z0-9-]{0,47}$/.test(appId))fail('DQI_APP_ID_INVALID');
      return database.prepare('SELECT app_id,name,name_zh,category,icon_key FROM applications WHERE app_id=?').get(appId)??null;
    },
    lookup(qname,{includeCandidates=false}={}){
      if(closed)fail('DQI_APP_CLOSED');
      const domain=normalizeDqiDomain(qname);
      if(!domain)return {status:'invalid',primary_app:null,evidence:[]};
      const labels=domain.split('.'),values=labels.slice(0,-1).map((_,i)=>labels.slice(i).join('.'));
      const query=`SELECT e.domain,e.match_mode,e.app_id,e.dns_role,e.confidence,e.review_status,e.source_id,e.reference,a.name,a.name_zh,a.category,a.icon_key
        FROM dns_evidence e JOIN applications a ON e.app_id=a.app_id
        WHERE e.domain IN (${values.map(()=>'?').join(',')})
          AND (e.match_mode='suffix' OR (e.match_mode='exact' AND e.domain=?))
          ${includeCandidates?'':"AND e.review_status='reviewed'"}
        ORDER BY LENGTH(e.domain) DESC,e.app_id LIMIT 200`;
      const rows=database.prepare(query).all(...values,domain);
      if(!rows.length)return {status:'unclassified',primary_app:null,evidence:[]};
      const dedicated=rows.filter(r=>r.dns_role==='dedicated');
      if(!dedicated.length)return {status:rows.every(r=>r.dns_role==='infrastructure')?'infrastructure':'shared',primary_app:null,evidence:rows};
      const strongest=dedicated.filter(r=>r.domain.length===Math.max(...dedicated.map(v=>v.domain.length)));
      const apps=[...new Set(strongest.map(r=>r.app_id))];
      return {status:apps.length===1?'associated':'ambiguous',primary_app:apps.length===1?apps[0]:null,evidence:rows};
    },
    close(){if(!closed){closed=true;database.close();}}
  });
}
