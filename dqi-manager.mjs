import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { isolatedStorage } from './dqi-coverage-probe.mjs';
import { normalizeDqiDomain } from './dqi-readonly-adapter.mjs';
import { behaviorEvidenceDomains,overlayBehaviorEvidence } from './dqi-behavior-overlay.mjs';
import { TRUSTED_DQI_PUBLISHERS } from './dqi-trust.mjs';
import { readGithubSyncReceipt, githubSyncFailure } from './dqi-sync-status.mjs';
import {syncDqiFromGitHub} from './dqi-github-source.mjs';
export const DQI_CONTROL_PATH='/api/internal/dqi-intelligence';
export function createDqiManager({paths,storageRoot,sources={},eligible=false,githubPreview=false,githubRoot='/data/dqi-github',githubTokenFile='/data/dqi-github.token',githubProfile='full',githubDataVersion='0.3.3',requestTimeoutMs=1000,loadTimeoutMs=5000,workerUrl=new URL('./dqi-reader-worker.mjs',import.meta.url),githubSyncImpl=syncDqiFromGitHub,githubReceiptImpl=readGithubSyncReceipt}={}){
  const expectedRoot=githubDataVersion==='0.4.1'?'/data/dqi-github/v041':githubDataVersion==='0.4.0'?'/data/dqi-github/v040':'/data/dqi-github';
  const localGitHub=githubPreview===true&&process.env.DQI_GITHUB_EVIDENCE_PREVIEW==='1'
    &&['0.3.3','0.4.0','0.4.1'].includes(githubDataVersion)&&githubRoot===expectedRoot&&storageRoot===expectedRoot+'/managed'
    &&sources['cn-priority']===expectedRoot+'/cn-priority'&&sources.full===expectedRoot+'/full';
  const isolatedAllowed=eligible&&process.env.DQI_ISOLATED_TEST==='1'&&storageRoot&&isolatedStorage([...paths,storageRoot+'/pointer.json']);
  const allowed=Boolean(localGitHub||isolatedAllowed);
  const expiresAt=localGitHub?Infinity:Date.now()+1800000;
  const candidateAvailable=()=>allowed&&Date.now()<expiresAt;
  function expire(){if(enabled&&!candidateAvailable()){lastError='DQI_SESSION_EXPIRED';void stop(lastError);}}
  let worker=null,nextId=1,enabled=false,active=null,operation=false,lastError=githubPreview===true&&process.env.DQI_GITHUB_EVIDENCE_PREVIEW==='1'&&!localGitHub?'DQI_GITHUB_CONFIG_INVALID':null,githubLastSync=null,overlayCache=new WeakMap();
  let profiles=['cn-priority','full'].map(profile=>({profile,status:sources[profile]?'not-loaded':'not-configured'}));
  const pending=new Map(),cache=new Map();
  let githubAttempt=null,cacheLoadedFrom=null,closed=false,kickoff=null,periodic=null;
  function error(code){return Object.assign(new Error(code),{code});}
  function safeCode(code){return /^DQI_[A-Z_]+$/.test(code||'')?code:'DQI_READER_FAILED';}
  function stop(code='DQI_DISABLED'){
    const old=worker;worker=null;enabled=false;active=null;cache.clear();overlayCache=new WeakMap();
    profiles=profiles.map(p=>p.status==='active'?{...p,status:'available'}:p);
    for(const p of pending.values()){clearTimeout(p.timer);p.reject(error(code));}pending.clear();
    return old?.terminate();
  }
  function call(method,args=[],timeout=requestTimeoutMs){
    if(!worker)return Promise.reject(error('DQI_NOT_ACTIVE'));
    if(method==='match'&&pending.size)return Promise.reject(error('DQI_BUSY'));
    const id=nextId++;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{lastError='DQI_TIMEOUT';void stop('DQI_TIMEOUT');},timeout);timer.unref?.();
      pending.set(id,{resolve,reject,timer});worker.postMessage({id,method,args});
    });
  }
  async function start(){
    if(worker)return;
    worker=new Worker(workerUrl,{workerData:{storageRoot,sources,githubPreview:localGitHub},resourceLimits:{maxOldGenerationSizeMb:64}});
    worker.on('message',({id,result,error:e})=>{const p=pending.get(id);if(!p)return;pending.delete(id);clearTimeout(p.timer);if(e)p.reject(error(safeCode(e.code)));else p.resolve(result);});
    const current=worker;
    current.on('error',()=>{if(worker===current){lastError='DQI_WORKER_FAILED';void stop(lastError);}});
    current.on('exit',()=>{if(worker===current){lastError='DQI_WORKER_EXITED';void stop(lastError);}});
    profiles=await call('init',[],loadTimeoutMs);
  }
  const manager={
    status(){expire();return {enabled,mode:enabled?(localGitHub?'github-candidate-evidence':'isolated-preview'):'disabled',isolatedAvailable:Boolean(isolatedAllowed)&&candidateAvailable(),
      github:{configured:Boolean(localGitHub),dataVersion:githubDataVersion,source:'wstxwd007/dns-query-intelligence',candidateOnly:true,
        signed:false,authentication:'GitHub API token (read-only)',lastSync:githubLastSync,
        databaseLoaded:Boolean(enabled&&active),
        cache:{generatedAt:active?.updatedAt||null,loadedFrom:cacheLoadedFrom,classificationId:active?.classificationId||null},
        lastAttempt:githubAttempt?{...githubAttempt}:null,lastOnlineSuccess:githubLastSync?{...githubLastSync}:null},
      production:{enableAllowed:false,reasonCode:'DQI_TRUST_NOT_CONFIGURED',pinnedPublisherCount:Object.keys(TRUSTED_DQI_PUBLISHERS).length},
      active:active?{...active}:null,profiles:profiles.map(p=>({...p})),reasonCode:lastError,
      integrityIsAuthenticity:false,privateDataUploaded:false};},
    async control(action,profile){
      if(!candidateAvailable())throw error(allowed?'DQI_SESSION_EXPIRED':'DQI_PRODUCTION_REJECTED');
      if(operation||pending.size)throw error('DQI_BUSY');operation=true;
      try{
        if(action==='disable'){await stop();lastError=null;return manager.status();}
        if(!['enable','rollback'].includes(action))throw error('DQI_OPERATION_REJECTED');
        if(action==='enable'&&!['cn-priority','full'].includes(profile))throw error('DQI_UNKNOWN_PROFILE');
        await start();
        const result=await call(action,action==='enable'?[profile]:[],loadTimeoutMs);
        if(!candidateAvailable()){void stop('DQI_SESSION_EXPIRED');throw error('DQI_SESSION_EXPIRED');}
        active=result;enabled=true;lastError=null;cache.clear();overlayCache=new WeakMap();
        profiles=profiles.map(p=>p.profile===result.profile?{...result,status:'active'}:{...p,status:p.status==='active'?'available':p.status});
        return manager.status();
      }catch(e){lastError=safeCode(e.code);throw error(lastError);}finally{operation=false;}
    },
    async githubSync(){
      if(!localGitHub)throw error('DQI_GITHUB_NOT_ENABLED');
      if(closed)throw error('DQI_MANAGER_CLOSED');
      if(operation||pending.size)throw error('DQI_BUSY');
      operation=true;
      githubAttempt={at:new Date().toISOString(),status:'running',stage:'configuration',operation:'configuration',errorCode:null,reasonCode:null};
      try {
        const report=await githubSyncImpl({root:githubRoot,tokenFile:githubTokenFile,profile:githubProfile,dataVersion:githubDataVersion,onStage:stage=>{githubAttempt={...githubAttempt,stage,operation:stage};}});
        if(closed)throw error('DQI_MANAGER_CLOSED');
        githubLastSync={at:report.at||new Date().toISOString(),artifactId:report.artifactId,profile:githubProfile,
          artifactCreatedAt:report.createdAt,cacheGeneratedAt:report.cacheGeneratedAt,classificationId:report.classificationId};
        githubAttempt={...githubAttempt,stage:'activate',operation:'activate'};
        // An identical, fully verified SQLite bundle needs no reader switch or cache flush.
        const sameActive=Boolean(report.unchanged&&enabled&&active?.classificationId===report.classificationId
          &&active?.profile===githubProfile&&worker);
        if(!worker)await start();
        const result=sameActive?active:await call('enable',[githubProfile],loadTimeoutMs);
        active=result;enabled=true;lastError=null;
        if(!sameActive){cache.clear();overlayCache=new WeakMap();}
        profiles=profiles.map(p=>p.profile===result.profile?{...result,status:'active'}:p);
        cacheLoadedFrom=report.unchanged?'cache':'online';
        githubAttempt={...githubAttempt,status:'success',stage:'complete',unchanged:Boolean(report.unchanged),completedAt:new Date().toISOString()};
        return manager.status();
      }catch(e){
        const failure=githubSyncFailure(e,e.operation||githubAttempt?.operation||'unknown');
        lastError=safeCode(failure.code);
        githubAttempt={...githubAttempt,status:'failed',stage:failure.stage,operation:failure.operation,
          errorCode:failure.networkCode||failure.code,reasonCode:lastError,completedAt:new Date().toISOString()};
        throw error(lastError);
      }finally{operation=false;}
    },
    async githubRestore(){
      if(!localGitHub||operation||closed)return false;
      operation=true;
      try{
        const receipt=await githubReceiptImpl(githubRoot,githubProfile);
        if(closed)return false;
        await start();
        const result=await call('enable',[githubProfile],loadTimeoutMs);
        active=result;enabled=true;lastError='DQI_GITHUB_OFFLINE_USING_CACHE';cacheLoadedFrom='cache';
        cache.clear();overlayCache=new WeakMap();
        if(receipt?.classificationId===result.classificationId)githubLastSync=receipt;
        profiles=profiles.map(p=>p.profile===result.profile?{...result,status:'active'}:p);
        return true;
      }catch{return false;}finally{operation=false;}
    },
    async enrich(payload,overrideVersion='none'){
      expire();
      if(!enabled||!active)return payload;
      const identity=active.classificationId,day=new Date().toISOString().slice(0,10),version=String(overrideVersion);
      const names=behaviorEvidenceDomains(payload);
      if(names.length>5000)return {...payload,dqiOverlay:{enabled:true,status:'capacity-limited',enrichedDomains:0,maxDomains:5000}};
      const key=identity+'|'+version+'|'+day;
      const memo=overlayCache.get(payload);if(memo?.key===key)return memo.value;
      const value=(async()=>{
        const started=performance.now(),missing=new Map();
        for(const name of names){
          const normalized=normalizeDqiDomain(name),k=(normalized||'invalid')+'|'+key;
          if(!cache.has(k))missing.set(normalized||name,{normalized,name,key:k});
        }
        const unknown=[...missing.values()];
        if(unknown.length){
          const batch=await call('match',[unknown.map(v=>v.name),day]);
          if(identity!==active?.classificationId||!enabled)throw error('DQI_STATE_CHANGED');
          for(let i=0;i<unknown.length;i++){cache.set(unknown[i].key,batch[i]);if(cache.size>10000)cache.delete(cache.keys().next().value);}
        }
        const results=names.map(name=>cache.get((normalizeDqiDomain(name)||'invalid')+'|'+key));
        if(results.some(v=>!v))throw error('DQI_STATE_CHANGED');
        const out=overlayBehaviorEvidence(payload,{profile:active.profile,classification_id:identity,matchBatch:()=>results});
        return {...out,dqiOverlay:{...out.dqiOverlay,elapsedMs:Math.round((performance.now()-started)*100)/100,cacheKeysIncludeOverride:true}};
      })().catch(async e=>{const code=safeCode(e.code);if(!['DQI_BUSY','DQI_STATE_CHANGED'].includes(code)){lastError=code;void stop(code);}return {...payload,dqiOverlay:{enabled:true,status:'unavailable',reasonCode:code,enrichedDomains:0}};});
      overlayCache.set(payload,{key,value});return value;
    },
    async lookupDomains(domains=[]){
      expire();
      if(!enabled||!active||!Array.isArray(domains)||!domains.length)return new Map();
      const identity=active.classificationId,day=new Date().toISOString().slice(0,10);
      const unique=[];
      const seen=new Set();
      for(const raw of domains){
        const normalized=normalizeDqiDomain(raw);
        if(!normalized||seen.has(normalized))continue;
        seen.add(normalized);
        unique.push(normalized);
        if(unique.length>=50)break;
      }
      if(!unique.length)return new Map();
      const key=identity+'|lookup|'+day;
      const missing=[];
      for(const name of unique){if(!cache.has(name+'|'+key))missing.push(name);}
      try{
        if(missing.length){
          const batch=await call('match',[missing,day]);
          if(identity!==active?.classificationId||!enabled)return new Map();
          for(let i=0;i<missing.length;i++){
            cache.set(missing[i]+'|'+key,batch[i]);
            if(cache.size>10000)cache.delete(cache.keys().next().value);
          }
        }
        const hits=new Map();
        for(const name of unique){
          const hit=cache.get(name+'|'+key);
          if(hit&&hit.status==='resolved'&&hit.primary_service)hits.set(name,hit);
        }
        return hits;
      }catch{return new Map();}
    },
    async evidence(domain){
      expire();
      if(!enabled||!active)throw error('DQI_NOT_ACTIVE');
      if(pending.size||operation)throw error('DQI_BUSY');
      const name=normalizeDqiDomain(domain);if(!name)throw error('DQI_INVALID_DOMAIN');
      try{return await call('evidence',[name]);}
      catch(e){const code=safeCode(e.code);if(code!=='DQI_BUSY'){lastError=code;void stop(code);}throw error(code);}
    },
    async close(){closed=true;clearTimeout(kickoff);clearInterval(periodic);await stop();}
  };
  if(localGitHub){
    // Startup never blocks the main DNS service. Network and data errors leave
    // builtin service attribution working and may restore last verified cache.
    // Unified-full is the update target. Legacy v0.3.3 is offline fallback only;
    // never refresh old Actions artifacts unless explicitly opted in.
    const legacyOnline=process.env.DQI_LEGACY_GITHUB_SYNC==='1';
    kickoff=setTimeout(()=>{void (legacyOnline?manager.githubSync().catch(()=>manager.githubRestore()):manager.githubRestore());},3000);
    kickoff.unref?.();
    if(legacyOnline){periodic=setInterval(()=>{void manager.githubSync().catch(()=>{});},24*60*60*1000);periodic.unref?.();}
  }
  return manager;
}
export function dqiOverrideVersion(settings,learning){
  return createHash('sha256').update(JSON.stringify({customRules:settings.guardian?.customRules||{},learning:learning?.lastSuccessAt||learning?.version||''})).digest('hex');
}
