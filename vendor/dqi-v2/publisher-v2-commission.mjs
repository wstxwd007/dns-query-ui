/** Prepared v2 commissioning, release metadata and durable acceptance state. */
import {createPublicKey} from 'node:crypto';
import {lstatSync,realpathSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {platform} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {publicKeyId,V2_POLICY} from './publisher-v2-preflight.mjs';
import {refreshV2Authority,v2ReleaseRoutes,verifyV2Distribution} from './publisher-v2-trust.mjs';

const FORMAT='dqi-publisher-v2-commissioning-v1';
const STATE_ID=0x44515632;
const ROOT_ID=/^[0-9a-f]{64}$/;
const positive=value=>Number.isSafeInteger(value)&&value>=1;
const fail=reason=>{throw Error('DQI_V2_COMMISSION_'+reason);};
const fields=['format','enabled','repository','channel','root_public_key_pem','root_key_id',
  'minimum_epoch','minimum_release_sequence'];

export function commissioningPolicy(doc){
  if (!doc || JSON.stringify(Object.keys(doc).sort())!==JSON.stringify([...fields].sort()) ||
      doc.format!==FORMAT || doc.enabled!==true || doc.repository!==V2_POLICY.repository ||
      doc.channel!==V2_POLICY.channel || !ROOT_ID.test(doc.root_key_id) ||
      !positive(doc.minimum_epoch) || !positive(doc.minimum_release_sequence) ||
      typeof doc.root_public_key_pem!=='string' || doc.root_public_key_pem.length>1024 ||
      !doc.root_public_key_pem.startsWith('-----BEGIN PUBLIC KEY-----\n')) fail('CONFIG');
  const rootPublicKey=createPublicKey(doc.root_public_key_pem);
  if (publicKeyId(rootPublicKey)!==doc.root_key_id) fail('ROOT_PIN');
  return Object.freeze({rootPublicKey,expectedRootKeyId:doc.root_key_id,minimumEpoch:doc.minimum_epoch,
    minimumReleaseSequence:doc.minimum_release_sequence});
}

export function checkedReleaseAssets(doc,bundleId){
  const route=v2ReleaseRoutes(bundleId);
  const limits={'dqi-publisher-v2-trust.json':32768,'dqi-publisher-v2-envelope.json':8192,
    'dqi-display-v2-index.json':65536,'manifest.json':65536};
  if(!doc || doc.tag_name!==route.tag || doc.draft!==false || doc.prerelease!==false ||
     !Array.isArray(doc.assets) || doc.assets.length!==route.assets.length) fail('RELEASE');
  const known=new Set(), ids=new Set();
  return doc.assets.map(asset=>{
    if(!asset || typeof asset!=='object') fail('ASSET');
    const {id,name,size,state}=asset;
    if(!route.assets.includes(name) || known.has(name) || !positive(id) || ids.has(id) ||
       !positive(size) || size>(limits[name]??64*1024*1024) || state!=='uploaded') fail('ASSET');
    known.add(name); ids.add(id);
    return Object.freeze({name,size,apiUrl:'https://api.github.com/repos/'+V2_POLICY.repository+'/releases/assets/'+id});
  });
}

export function openCommissionedState(filename,config,{initialize=false,readOnly=false}={}){
  if(initialize&&readOnly) fail('STATE_AVAILABILITY');
  const policy=commissioningPolicy(config);
  const path=resolve(filename);
  const parent=dirname(path);
  const parentInfo=lstatSync(parent);
  const canonicalParent=realpathSync(parent);
  const distinct=platform()==='win32'?canonicalParent.toLowerCase()!==parent.toLowerCase():canonicalParent!==parent;
  if(distinct || !parentInfo.isDirectory() || (process.getuid &&
     (parentInfo.uid!==process.getuid() || (parentInfo.mode&0o022)!==0))) fail('STATE_PARENT');
  const prior=lstatSync(path,{throwIfNoEntry:false});
  if((initialize&&prior)||(!initialize&&!prior)) fail('STATE_AVAILABILITY');
  if(prior && !prior.isFile()) fail('STATE_TYPE');

  const journal=lstatSync(path+'-journal',{throwIfNoEntry:false});
  if(journal && !journal.isFile()) fail('STATE_TYPE');
  if(['-wal','-shm'].some(suffix=>lstatSync(path+suffix,{throwIfNoEntry:false}))) fail('STATE_TYPE');
  const db=new DatabaseSync(path,{readOnly,allowExtension:false});
  try{
    db.exec('PRAGMA trusted_schema=OFF;');
    if(readOnly) db.exec('PRAGMA busy_timeout=100; PRAGMA query_only=ON;');
    else db.exec('PRAGMA busy_timeout=2500; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;');
    if(initialize){
      db.exec('BEGIN IMMEDIATE');
      try{
        db.exec('PRAGMA application_id='+STATE_ID+'; PRAGMA user_version=1; CREATE TABLE floor ('+
          'id INTEGER PRIMARY KEY CHECK(id=1), root TEXT NOT NULL, trust TEXT, last_sequence INTEGER NOT NULL,'+
          'generation TEXT) STRICT;');
        db.prepare('INSERT INTO floor VALUES (1,?,NULL,?,NULL)').run(policy.expectedRootKeyId,policy.minimumReleaseSequence-1);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    }
    if(db.prepare('PRAGMA application_id').get().application_id!==STATE_ID ||
       db.prepare('PRAGMA user_version').get().user_version!==1) fail('STATE_SCHEMA');
    const read=db.prepare('SELECT root,trust,last_sequence,generation FROM floor WHERE id=1');
    const update=db.prepare('UPDATE floor SET trust=?,last_sequence=?,generation=? WHERE id=1');
    function current(){
      const row=read.get();
      if(!row || row.root!==policy.expectedRootKeyId || !Number.isSafeInteger(row.last_sequence) ||
         row.last_sequence<policy.minimumReleaseSequence-1) fail('STATE_PIN');
      return {trust:row.trust?JSON.parse(row.trust):undefined,lastSequence:row.last_sequence,
        generation:row.generation?JSON.parse(row.generation):null};
    }
    current();
    function acceptance(now){
      const state=current();
      const {generation,trust,lastSequence}=state;
      const valid=generation && trust && trust.epoch>=policy.minimumEpoch && generation.sequence===lastSequence &&
        generation.sequence>=Math.max(trust.minimumSequence,policy.minimumReleaseSequence) &&
        generation.expires>now && !trust.revoked.includes(generation.keyId);
      return {...state,generation:valid?generation:null};
    }
    if(readOnly) return {acceptance:(now=Date.now())=>acceptance(now),close:()=>db.close()};
    function change(fn){
      db.exec('BEGIN IMMEDIATE');
      try{
        const result=fn(current());
        update.run(JSON.stringify(result.trust),result.lastSequence,
          result.generation?JSON.stringify(result.generation):null);
        db.exec('COMMIT');
        return result;
      }catch(error){db.exec('ROLLBACK');throw error;}
    }
    return {
      install({root,envelope,index,trust,validatePrepared,now=Date.now()}){
        if(typeof validatePrepared!=='function') fail('STAGING');
        return change(previous=>{
          const verified=verifyV2Distribution(root,envelope,index,trust,
            {...policy,priorTrust:previous.trust,lastSequence:previous.lastSequence,now});
          if(validatePrepared(root,verified.receipt)!==true) fail('STAGING');
          return {trust:verified.trustState,lastSequence:verified.receipt.sequence,generation:verified.receipt};
        }).generation;
      },
      refresh(trust,now=Date.now()){
        return change(previous=>{
          const refreshed=refreshV2Authority(previous.generation,trust,{...policy,prior:previous.trust,now});
          return {trust:refreshed.trustState,lastSequence:previous.lastSequence,
            generation:refreshed.current?previous.generation:null};
        }).generation;
      },
      active(now=Date.now()){
        return acceptance(now).generation;
      },
      close(){db.close();}
    };
  }catch(error){db.close();throw error;}
}
