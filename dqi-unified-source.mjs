/**
 * Opt-in, candidate-only GitHub unified-full downloader. App Catalog is readable
 * after strict verification; original classifier remains separately controlled.
 * Never treats an unsigned App catalog as production classification.
 */
import {githubSyncFailure} from './dqi-sync-status.mjs';
import {verifyDirectoryPublisher, TRUST_FILE} from './dqi-publisher-trust.mjs';
import {CHANNEL_ASSET,CONTENT_INDEX,verifyStoredChannel,verifyChannel} from './dqi-publisher-channel.mjs';
import {validateIconPng} from './dqi-icon-validation.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { readFile, writeFile, mkdir, mkdtemp, rm, rename, cp, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { inspectPublisherRelease, downloadPublisherRelease } from './dqi-publisher-release-source.mjs';
import { openUnifiedCorePreview, BUNDLE_FILES, normalizeDqiDomain, MAX_INPUT } from './dqi-readonly-adapter.mjs';
import { behaviorEvidenceDomains,overlayBehaviorEvidence } from './dqi-behavior-overlay.mjs';
import { overlayBehaviorAppCandidates } from './dqi-app-behavior.mjs';
import { openDqiAppCatalog } from './dqi-app-catalog-reader.mjs';
import {createDqiWorkerQueue} from './dqi-worker-queue.mjs';
import { DISPLAY_PREVIEW_FILE, compileDisplayPreview, publisherAllowsDisplay, projectLogDisplay, attachLogDisplayMatches } from './dqi-log-display.mjs';

const REPO='wstxwd007/dns-query-intelligence';
const ROOT='/data/dqi-unified';
const sha=data=>createHash('sha256').update(data).digest('hex');
// Keep this source/license/kind allowlist aligned with DQI R7's icon_assets.verify.
// Reject any unreviewed provider, invalid license or forged official-logo provenance.
const LIGE_REPOSITORY='lige47/lige_icon';
const LIGE_LICENSE='NOASSERTION; attribution-required; private-use-only';
const LIGE_INDEX_URL='https://github.com/lige47/lige_icon/blob/main/ligeicon.json';
const LIGE_PATH=/^icon\/03CNSoft\/[A-Za-z0-9][A-Za-z0-9._()+-]{0,120}\.png$/;
const REVIEWED_ICON_PROVENANCE=new Set([
  ['dns-query-intelligence','original-project-artwork','symbolic-not-official-logo'],
  ['homarr-labs/dashboard-icons','Apache-2.0','brand-mark-third-party-trademark'],
  ['simple-icons/simple-icons','CC0-1.0 (collection; brand rights reserved)','brand-mark-third-party-trademark'],
  ['sooyaaabo/IconLibrary','third-party-brand-artwork; rights reserved','brand-mark-third-party-trademark'],
  ['openappfilter/feature-library','feature-library; image-rights-unverified; private-use-only','brand-mark-third-party-trademark'],
  [LIGE_REPOSITORY,LIGE_LICENSE,'brand-mark-third-party-trademark'],
].map(parts=>JSON.stringify(parts)));
function canonical(value){if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';return JSON.stringify(value);}
function fail(code){throw Object.assign(new Error(code),{code});}

export async function inspectUnifiedOnline(options={}){
  return inspectPublisherRelease(options);
}

export async function verifyUnifiedDirectory(directory,options={}){
  const root=String(directory);
  const hasChannel=await stat(join(root,CHANNEL_ASSET)).then(f=>f.isFile(),e=>{if(e.code==='ENOENT')return false;throw e;});
  const stored=hasChannel?await verifyStoredChannel(root,options):null;
  const publisher=stored?.publisher??await verifyDirectoryPublisher(root,options);
  const manifest=JSON.parse(await readFile(join(root,'unified-manifest.json'),'utf8'));
  if(stored&&stored.index.unified_id!==manifest.unified_id)fail('DQI_CHANNEL_CONTENT_MISMATCH');
  if(manifest.format!=='dqi-unified-full-v1'||manifest.profile!=='full'||manifest.candidate_only!==true||manifest.signed!==false
     ||typeof manifest.files!=='object'||!manifest.files)fail('DQI_UNIFIED_MANIFEST_INVALID');
  const known=['candidate-bundle.json',...BUNDLE_FILES,'app-catalog/dns-app-catalog.sqlite','app-catalog/manifest.json','app-catalog/SHA256SUMS'];
  const hasDisplay=Object.hasOwn(manifest.files,DISPLAY_PREVIEW_FILE);
  if(hasDisplay){
    // A new research extension requires the owner-pinned signed Channel; an unsigned/legacy candidate is not enough.
    if(!stored||!publisher.authenticated||manifest.files[DISPLAY_PREVIEW_FILE]?.bytes>512*1024)fail('DQI_DISPLAY_PREVIEW_UNTRUSTED');
    known.push(DISPLAY_PREVIEW_FILE);
  }
  let icons=[];
  const ligeMappings=[];
  if(Object.hasOwn(manifest.files,'icons/manifest.json')){
    let iconDoc;try{iconDoc=JSON.parse(await readFile(join(root,'icons/manifest.json'),'utf8'));}catch{fail('DQI_UNIFIED_ICON_INVALID');}
    if(iconDoc?.format!=='dqi-icon-pack-v1'||!Array.isArray(iconDoc.icons)||iconDoc.icons.length>128)fail('DQI_UNIFIED_ICON_INVALID');
    const seen=new Set();
    for(const row of iconDoc.icons){
      if(!row||Object.keys(row).sort().join(',')!=='file,key,kind,license,sha256,source'||
        typeof row.key!=='string'||!/^[a-z][a-z0-9-]{0,47}$/.test(row.key)||seen.has(row.key)||
        row.file!==row.key+'.png'||!REVIEWED_ICON_PROVENANCE.has(JSON.stringify([row.source,row.license,row.kind]))||
        !/^([a-f0-9]{64})$/.test(row.sha256))fail('DQI_UNIFIED_ICON_INVALID');
      if(row.source==='openappfilter/feature-library'||row.source===LIGE_REPOSITORY||
         (publisher.authenticated && row.kind==='brand-mark-third-party-trademark')){
        const provenance=iconDoc.provenance?.[row.key];
        const repository=row.source;
        if(repository==='openappfilter/feature-library'){
          // Private owner-only OAF artwork: require approved app identity and
          // source version hashes. Never elevate this evidence into DNS policy.
          if(!provenance||provenance.catalog!=='openappfilter'||provenance.key!==row.key||
            provenance.reviewed!==true||provenance.personal_use_only!==true||
            provenance.redistribution_reviewed!==false||
            provenance.artwork_rights!=='not-independently-verified'||
            provenance.trademark_notice!==true||
            provenance.upstream_file!==`oaf-${row.key}.png`||
            !/^app_icons\/[0-9]{4}\.png$/.test(provenance.upstream_path||'')||
            provenance.upstream_path!==`app_icons/${provenance.oaf_app_id}.png`||
            !/^[a-f0-9]{64}$/.test(provenance.sha256||'')||
            !/^[a-f0-9]{64}$/.test(provenance.archive_sha256||'')||
            !/^[a-f0-9]{64}$/.test(provenance.feature_cfg_sha256||'')||
            !['feature3.0_en_20250703.tar.gz','feature3.0_cn_20260410-free.bin'].includes(provenance.archive_name)||
            provenance.source_url!=='https://doc.openappfilter.com/en/download.html')
            fail('DQI_UNIFIED_ICON_PROVENANCE_INVALID');
        }else if(repository===LIGE_REPOSITORY){
          const path=provenance?.upstream_path;
          const name=provenance?.upstream_file;
          const commit=provenance?.commit;
          if(!provenance||provenance.catalog!=='lige-icon'||provenance.key!==row.key||
            provenance.reviewed!==true||provenance.personal_use_only!==true||
            provenance.redistribution_reviewed!==false||provenance.attribution_required!==true||
            provenance.trademark_notice!==true||provenance.license!==LIGE_LICENSE||
            provenance.attribution!=='离歌图标库（GitHub: lige47/lige_icon）；转载注明出处'||
            provenance.review_scope!=='private display only; community artwork; no official-brand or endorsement claim'||
            provenance.review_status!=='source-and-app-mapping-reviewed; upstream artwork rights not independently verified'||
            provenance.index_url!==LIGE_INDEX_URL||
            typeof provenance.index_commit!=='string'||!/^[a-f0-9]{40}$/.test(provenance.index_commit)||
            typeof provenance.index_sha256!=='string'||!/^[a-f0-9]{64}$/.test(provenance.index_sha256)||
            provenance.icon_key!==row.key||typeof provenance.app_id!=='string'||!/^[a-z][a-z0-9-]{0,47}$/.test(provenance.app_id)||
            typeof commit!=='string'||!/^[a-f0-9]{40}$/.test(commit)||
            typeof provenance.sha256!=='string'||!/^[a-f0-9]{64}$/.test(provenance.sha256)||
            typeof path!=='string'||!LIGE_PATH.test(path)||name!==path.split('/').at(-1)||
            provenance.upstream_name!==name.slice(0,-4)||provenance.local_file!=='lige-'+row.key+'.png'||
            provenance.source_url!==`https://raw.githubusercontent.com/${LIGE_REPOSITORY}/${commit}/${path}`)
            fail('DQI_UNIFIED_ICON_PROVENANCE_INVALID');
          ligeMappings.push({appId:provenance.app_id,iconKey:row.key});
        }else{
          const folder=repository==='homarr-labs/dashboard-icons'?'png':repository==='simple-icons/simple-icons'?'icons':null;
          if(!folder||!provenance||provenance.redistribution_reviewed!==true||
            !/^[a-f0-9]{40}$/.test(provenance.commit||'')||!/^[a-f0-9]{64}$/.test(provenance.sha256||'')||
            !/^[a-z0-9-]+\.(png|svg)$/.test(provenance.upstream_file||'')||
            provenance.source_url!==`https://raw.githubusercontent.com/${repository}/${provenance.commit}/${folder}/${provenance.upstream_file}`)
            fail('DQI_UNIFIED_ICON_PROVENANCE_INVALID');
        }
      }
      seen.add(row.key);const file='icons/'+row.file;
      const bytes=await readFile(join(root,file));
      if(bytes.length<41||bytes.length>256*1024||!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))||
         bytes.toString('ascii',12,16)!=='IHDR'||bytes.readUInt32BE(16)<32||bytes.readUInt32BE(16)>256||
         bytes.readUInt32BE(20)<32||bytes.readUInt32BE(20)>256||sha(bytes)!==row.sha256)fail('DQI_UNIFIED_ICON_INVALID');
      validateIconPng(bytes);
      known.push(file);icons.push(row);
    }
    known.push('icons/manifest.json');
  }
  if(Object.keys(manifest.files).length!==known.length||known.some(n=>!Object.hasOwn(manifest.files,n)))fail('DQI_UNIFIED_MANIFEST_INVALID');
  let displayBytes=null;
  for(const [name,entry] of Object.entries(manifest.files)){
    if(!/^[a-zA-Z0-9._/-]+$/.test(name)||name.startsWith('/')||name.split('/').some(p=>!p||p==='.'||p==='..')
      ||!Number.isSafeInteger(entry.bytes)||entry.bytes<0||!/^([a-f0-9]{64})$/.test(entry.sha256))fail('DQI_UNIFIED_MANIFEST_INVALID');
    const data=await readFile(join(root,name));
    if(data.byteLength!==entry.bytes||sha(data)!==entry.sha256)fail('DQI_UNIFIED_HASH_INVALID');
    if(name===DISPLAY_PREVIEW_FILE)displayBytes=data;
  }
  const identity=sha(Buffer.from(canonical(Object.fromEntries(['core_classification_id','app_content_sha256','files','profile'].map(k=>[k,manifest[k]])))));
  if(manifest.unified_id!=='dqi-unified-'+identity)fail('DQI_UNIFIED_IDENTITY_INVALID');
  const core=JSON.parse(await readFile(join(root,'candidate-bundle.json'),'utf8'));
  if(core.classification_id!==manifest.core_classification_id||core.profile!=='full'||core.candidate_only!==true)fail('DQI_UNIFIED_CORE_INVALID');
  let reader,coreReader;
  try{
    reader=openDqiAppCatalog(join(root,'app-catalog'));
    for(const mapping of ligeMappings){
      const app=reader.getApp(mapping.appId);
      if(!app||app.icon_key!==mapping.iconKey)fail('DQI_UNIFIED_ICON_PROVENANCE_INVALID');
    }
    const meta=reader.metadata;
    if(meta.contentSha256!==manifest.app_content_sha256||meta.appCount!==manifest.apps||
      meta.candidateCount!==manifest.dns_evidence||meta.reviewedCount!==manifest.reviewed_evidence)fail('DQI_UNIFIED_CATALOG_INVALID');
    // Unlike the old fixed classification pin, every new V2Fly commit receives
    // strict core semantic validation but only read-only candidate access.
    coreReader=openUnifiedCorePreview({bundleRoot:root});
    if(coreReader.metadata.classificationId!==manifest.core_classification_id||
       coreReader.metadata.recordCount!==manifest.core_record_count)fail('DQI_UNIFIED_CORE_INVALID');
    let displayPreview=null;
    if(hasDisplay){
      const original=Object.fromEntries(['core_classification_id','app_content_sha256','files','profile'].map(k=>[k,manifest[k]]));
      original.files=Object.fromEntries(Object.entries(original.files).filter(([name])=>name!==DISPLAY_PREVIEW_FILE));
      const baseId='dqi-unified-'+sha(Buffer.from(canonical(original)));
      displayPreview=compileDisplayPreview(displayBytes,manifest,reader,baseId);
    }
    return {reader,coreReader,displayPreview,metadata:{format:manifest.format,unifiedId:manifest.unified_id,
      coreClassificationId:manifest.core_classification_id,corePreviewVerified:true,
      publisher,coreApproved:false,coreRecordCount:coreReader.metadata.recordCount,
      coreDatabaseVersion:manifest.core_database_version,displayPreviewClaimCount:displayPreview?.claimCount??0,appCatalog:meta,iconCount:icons.length,iconKeys:icons.map(i=>i.key),iconHashes:Object.fromEntries(icons.map(i=>[i.key,i.sha256])),brandIconKeys:icons.filter(i=>i.kind==='brand-mark-third-party-trademark'&&i.source!=='sooyaaabo/IconLibrary').map(i=>i.key),
      displayIconKeys:icons.filter(i=>(i.kind==='symbolic-not-official-logo'&&i.source==='dns-query-intelligence')||(i.kind==='brand-mark-third-party-trademark'&&i.source!=='sooyaaabo/IconLibrary')).map(i=>i.key),candidateOnly:true,signed:false}};
  }catch(e){reader?.close();coreReader?.close();throw e;}

}

/** Durable release consumer; fixed remote, single active cache, one rollback copy. */
export function createUnifiedCandidateManager({root=ROOT,tokenFile='/data/dqi-github.token',fetchImpl=fetch,enabled=process.env.DQI_GITHUB_EVIDENCE_PREVIEW==='1',
    remoteInspect=inspectUnifiedOnline,remoteDownload=downloadPublisherRelease,allowTestRoot=false,
    autoSchedule=true,trustFile=TRUST_FILE,logDisplayEnabled=process.env.DQI_LOG_DISPLAY_PREVIEW==='1'}={}){
  if(trustFile!==TRUST_FILE&&!(allowTestRoot&&process.env.NODE_ENV==='test'))fail('DQI_TRUST_CONFIG_INVALID');
  if(root!==ROOT&&!(allowTestRoot&&process.env.NODE_ENV==='test'))fail('DQI_UNIFIED_ROOT_INVALID');
  let displayPreview=null,displayCache=null;
  let active=null,reader=null,coreReader=null,attempt=null,pending=null,lastSuccess=null,accepted=null,acceptanceInvalid=false,timer=null,nextCheckAt=null,failures=0,closed=false;
  const legacyTest=(allowTestRoot&&process.env.NODE_ENV==='test'&&remoteInspect!==inspectUnifiedOnline);
  function channelDigest(bytes){return sha(bytes);}
  async function loadAccepted(){
    try{const doc=JSON.parse(await readFile(join(root,'channel-accepted.json'),'utf8'));
      if(doc.format!=='dqi-channel-acceptance-v1'||!Number.isSafeInteger(doc.sequence)||doc.sequence<1||
        !/^[a-f0-9]{64}$/.test(doc.digest||'')||!/^dqi-full-[a-f0-9]{32}$/.test(doc.releaseTag||''))fail('DQI_CHANNEL_ACCEPTANCE_INVALID');
      accepted=doc;
    }catch(e){if(e.code!=='ENOENT'){acceptanceInvalid=true;throw e;}}
  }
  async function saveAccepted(remote){
    const doc={format:'dqi-channel-acceptance-v1',sequence:remote.channel.sequence,digest:channelDigest(remote.channelBytes),releaseTag:remote.releaseTag};
    const temp=join(root,'channel-accepted.'+randomUUID()+'.tmp');
    try{await writeFile(temp,JSON.stringify(doc)+'\n',{mode:0o600,flag:'wx'});await rename(temp,join(root,'channel-accepted.json'));}
    finally{await rm(temp,{force:true});}
    accepted=doc;
    acceptanceInvalid=false;
  }
  function checkPointer(remote){
    if(acceptanceInvalid)fail('DQI_CHANNEL_ACCEPTANCE_INVALID');
    if(!remote.channel){if(!legacyTest)fail('DQI_CHANNEL_NOT_VERIFIED');return;}
    if(!remote.publisher?.authenticated||!Buffer.isBuffer(remote.channelBytes)||!Buffer.isBuffer(remote.indexBytes))fail('DQI_CHANNEL_NOT_VERIFIED');
    const floor=accepted?.sequence||0;
    if(remote.channel.sequence<floor||(remote.channel.sequence===floor&&accepted?.digest!==channelDigest(remote.channelBytes)))fail('DQI_CHANNEL_REPLAY');
    if(active?.publisher?.authenticated&&remote.channel.sequence<active.publisher.sequence)fail('DQI_CHANNEL_REPLAY');
  }
  const queue=createDqiWorkerQueue(()=>new Worker(new URL('./dqi-unified-preview-worker.mjs',import.meta.url),{
    workerData:{bundleRoot:join(root,'full')},resourceLimits:{maxOldGenerationSizeMb:64}
  }));

  async function restore({checkAcceptance=true}={}){try{
    await loadAccepted();
    const next=await verifyUnifiedDirectory(join(root,'full'),{trustFile,minimumSequence:accepted?.sequence||0});
    if(accepted&&checkAcceptance){
      const bytes=await readFile(join(root,'full',CHANNEL_ASSET));
      if(next.metadata.publisher.sequence!==accepted.sequence||sha(bytes)!==accepted.digest){
        next.reader.close();next.coreReader.close();fail('DQI_CHANNEL_REPLAY');
      }
    }
    if(!accepted&&next.metadata.publisher?.authenticated){
      const bytes=await readFile(join(root,'full',CHANNEL_ASSET)).catch(e=>{if(e.code==='ENOENT')return null;throw e;});
      if(bytes)accepted={format:'dqi-channel-acceptance-v1',sequence:next.metadata.publisher.sequence,digest:sha(bytes),releaseTag:''};
    }
    reader?.close();coreReader?.close();reader=next.reader;coreReader=next.coreReader;active=next.metadata;displayPreview=next.displayPreview;
    // Each verified installation, including a renewal of the same content, owns its projections.
    displayCache=logDisplayEnabled&&displayPreview?{matches:new Map(),inFlight:null}:null;
    try{const receipt=JSON.parse(await readFile(join(root,'last-success.json'),'utf8'));
      if(receipt.unifiedId===active.unifiedId&&typeof receipt.releaseTag==='string')lastSuccess=receipt;
    }catch{}
    return true;
  }catch{return false;}}
  async function inspect(){
    if(!enabled)fail('DQI_UNIFIED_DISABLED');
    await ready;
    const remote=await remoteInspect({tokenFile,fetchImpl,trustFile,minimumSequence:accepted?.sequence||0});
    checkPointer(remote);
    return {releaseTag:remote.releaseTag,contentVersion:remote.contentVersion,unifiedId:remote.unifiedId,
      publisher:remote.publisher?{authenticated:true,sequence:remote.publisher.sequence,keyId:remote.publisher.keyId,expiresAt:remote.publisher.expiresAt}:null,
      createdAt:remote.createdAt,assetName:remote.assetName,source:REPO,
      downloaded:remote.releaseTag===lastSuccess?.releaseTag&&Boolean(active),
      pointerRefreshNeeded:Boolean(remote.channel&&remote.channel.sequence>(accepted?.sequence||0))};
  }
  function status(){return {configured:enabled,format:'dqi-unified-full-v1',source:REPO,
    distribution:'publisher-channel-v1',assetName:'dqi-unified-full.zip',loaded:Boolean(reader),
    current:active,logDisplayPreviewEnabled:logDisplayEnabled,logDisplayPreviewActive:Boolean(logDisplayEnabled&&displayPreview&&reader&&coreReader&&publisherAllowsDisplay(active?.publisher)),acceptedSequence:accepted?.sequence??active?.publisher?.sequence??0,lastAttempt:attempt,lastOnlineSuccess:lastSuccess,
    nextCheckAt,legacyCoreAutomaticallyActivated:false,workerQueue:queue.status(),
    displayCompletion:{...displayCounts,outstanding:displayPages.size}};}
  async function sync(){
    if(!enabled)fail('DQI_UNIFIED_DISABLED');
    if(pending)return pending;
    pending=(async()=>{
      attempt={at:new Date().toISOString(),status:'running',stage:'release_check'};
      await ready;
      const remote=await remoteInspect({tokenFile,fetchImpl,trustFile,minimumSequence:accepted?.sequence||0});
      checkPointer(remote);
      const sameContent=Boolean(active&&remote.releaseTag===lastSuccess?.releaseTag&&remote.unifiedId===active.unifiedId);
      const samePointer=remote.channel&&accepted?.digest===channelDigest(remote.channelBytes);
      if(sameContent&&((legacyTest&&!remote.channel)||samePointer)){
        const cached=await verifyUnifiedDirectory(join(root,'full'),{trustFile,minimumSequence:accepted?.sequence||0});
        cached.reader.close();cached.coreReader.close();
        attempt={...attempt,status:'success',stage:'cache_reuse',unchanged:true,completedAt:new Date().toISOString()};
        return status();
      }
      const reuseContent=sameContent&&Boolean(remote.channel);
      attempt.stage=reuseContent?'pointer_refresh':'download';
      const files=reuseContent?null:await remoteDownload(remote,{fetchImpl});
      attempt.stage='unpack';
      await mkdir(root,{recursive:true,mode:0o700});
      const stage=await mkdtemp(join(root,'.staging-'));
      try{
        if(reuseContent){
          // Refresh the 72-hour pointer without downloading the same large database ZIP.
          await cp(join(root,'full'),stage,{recursive:true,force:true});
          await rm(join(stage,CHANNEL_ASSET),{force:true});
          await rm(join(stage,CONTENT_INDEX),{force:true});
        }else{
          for(const [name,data] of files){
            if(!/^[a-zA-Z0-9._/-]+$/.test(name)||name.split('/').some(p=>!p||p==='.'||p==='..'))fail('DQI_UNIFIED_PATH_INVALID');
            const file=join(stage,name);await mkdir(join(file,'..'),{recursive:true,mode:0o700});
            await writeFile(file,data,{mode:0o600,flag:'wx'});
          }
        }
        if(remote.channel){
          await writeFile(join(stage,CHANNEL_ASSET),remote.channelBytes,{mode:0o600,flag:'wx'});
          await writeFile(join(stage,CONTENT_INDEX),remote.indexBytes,{mode:0o600,flag:'wx'});
        }
        attempt.stage='validate';
        const checked=await verifyUnifiedDirectory(stage,{trustFile,minimumSequence:Math.max(accepted?.sequence||0,active?.publisher?.sequence||0)});
        const valid=checked.metadata.unifiedId===remote.unifiedId&&
          (!remote.channel||(checked.metadata.publisher.authenticated&&checked.metadata.publisher.sequence===remote.channel.sequence))&&
          (!active?.publisher?.authenticated||checked.metadata.publisher.authenticated||legacyTest);
        checked.reader.close();checked.coreReader.close();
        if(!valid)fail('DQI_RELEASE_IDENTITY_MISMATCH');
        const next=join(root,'full'),previous=join(root,'.previous-full');
        await rm(previous,{force:true,recursive:true});
        closeDisplayPages();
        await queue.reset();
        // Native SQLite readers keep file handles open. Windows refuses to rename
        // their containing directory until both active readers are closed.
        reader?.close();coreReader?.close();reader=null;coreReader=null;
        let movedPrevious=false,installedStage=false;
        try{
          try{await rename(next,previous);movedPrevious=true;}
          catch(e){if(e.code!=='ENOENT')throw e;}
          await rename(stage,next);installedStage=true;
          if(!await restore({checkAcceptance:false}))fail('DQI_UNIFIED_ACTIVE_INVALID');
          if(remote.channel)await saveAccepted(remote);
        }catch(e){
          // Releasing newly opened SQLite readers is also required before
          // removing a rejected stage or moving the previous cache back.
          reader?.close();coreReader?.close();reader=null;coreReader=null;
          if(movedPrevious){
            try{
              if(installedStage)await rm(next,{force:true,recursive:true});
              await rename(previous,next);
            }catch{} // Keep .previous-full for boot recovery if rollback is blocked.
          }else if(installedStage){
            await rm(next,{force:true,recursive:true}).catch(()=>{});
          }
          await restore().catch(()=>false); // Reopen the surviving, verified active cache.
          throw e;
        }
        lastSuccess={releaseTag:remote.releaseTag,contentVersion:remote.contentVersion,
          at:new Date().toISOString(),unifiedId:active.unifiedId,sequence:active?.publisher?.sequence??0};
        try{const f=join(root,'last-success.'+randomUUID()+'.tmp');
          await writeFile(f,JSON.stringify(lastSuccess)+'\n',{mode:0o600,flag:'wx'});
          await rename(f,join(root,'last-success.json'));
        }catch{} // Do not invalidate the verified, active cache on receipt failure.
        attempt={...attempt,status:'success',stage:reuseContent?'pointer_refreshed':'complete',unchanged:reuseContent,completedAt:new Date().toISOString()};
        return status();
      }finally{await rm(stage,{force:true,recursive:true});}
    })().catch(e=>{
      const failure=githubSyncFailure(e,attempt?.stage||'release_check');
      attempt={...attempt,status:'failed',errorCode:failure.code,networkCode:failure.networkCode,stage:failure.stage,operation:failure.operation,completedAt:new Date().toISOString()};
      throw e;
    }).finally(()=>{pending=null;});
    return pending;
  }
  function schedule(ms){
    if(closed||!enabled||!autoSchedule)return;
    clearTimeout(timer);nextCheckAt=new Date(Date.now()+ms).toISOString();
    timer=setTimeout(async()=>{
      try{await sync();failures=0;schedule(24*60*60*1000);}
      catch{failures=Math.min(failures+1,4);schedule([0,10*60000,30*60000,2*3600000,6*3600000][failures]);}
    },ms);timer.unref?.();
  }
  async function boot(){
    if(await restore())return true;
    // Recover a power loss between moving the active directory aside and installing the new one.
    try{await stat(join(root,'full'));return false;}catch(e){if(e.code!=='ENOENT')return false;}
    try{
      const old=await verifyUnifiedDirectory(join(root,'.previous-full'),{trustFile,minimumSequence:accepted?.sequence||0});
      old.reader.close();old.coreReader.close();
      await rename(join(root,'.previous-full'),join(root,'full'));
      return await restore();
    }catch{return false;}
  }
  const ready=enabled?boot():Promise.resolve(false);
  if(enabled)schedule(5000);
  function canDisplay(cache){
    return cache&&cache===displayCache&&!closed&&!pending&&reader&&coreReader&&publisherAllowsDisplay(active?.publisher);
  }
  function fillDisplayCache(cache,names){
    const {brandIconKeys}=active;
    const extension=displayPreview,appReader=reader;
    const generation=active;
    // Worker admission remains outside the raw query response.
    cache.inFlight=new Promise(resolve=>setImmediate(resolve)).then(async()=>{
      try{
        if(!canDisplay(cache))return;
        const results=await queue.submit({names,includeEvidence:true,lane:'log',generation,
          expiresAt:Date.parse(generation.publisher.expiresAt),valid:()=>canDisplay(cache)});
        if(!canDisplay(cache)||results.length!==names.length)return;
        for(const [index,name] of names.entries()){
          const item=projectLogDisplay(name,results[index],extension,appReader,brandIconKeys);
          if(cache.matches.size>=4096)cache.matches.delete(cache.matches.keys().next().value);
          cache.matches.set(name,item&&Object.freeze(item));
        }
      }catch{
        // Display enrichment remains optional if the isolated reader fails.
      }finally{
        cache.inFlight=null;
      }
    });
  }
  const displayPages=new Map();
  const displayCounts={issued:0,requests:0,rejected:0,updates:0,invalidated:0};
  function endDisplayPage(ticket,page,invalidated=false){
    if(displayPages.get(ticket)!==page)return;
    displayPages.delete(ticket);
    clearTimeout(page.timer);
    if(invalidated&&page.end)displayCounts.invalidated++;
    page.end?.();
  }
  function closeDisplayPages(){
    for(const [ticket,page] of displayPages)endDisplayPage(ticket,page,true);
  }
  function issueDisplayPage(rows){
    const cache=displayCache;
    if(!canDisplay(cache)||!rows.length||rows.length>500||displayPages.size>=32)return undefined;
    const expiresInMs=Math.min(8000,Date.parse(active.publisher.expiresAt)-Date.now());
    if(expiresInMs<=0)return undefined;
    const ticket=randomUUID();
    // Keep only the information used to apply the original row-level display rules.
    const page={cache,rows:rows.map(({domain,serviceDisplay})=>({domain,serviceDisplay})),end:null};
    page.timer=setTimeout(()=>endDisplayPage(ticket,page),expiresInMs);
    page.timer.unref?.();
    displayPages.set(ticket,page);
    displayCounts.issued++;
    return {ticket,expiresInMs};
  }
  function watchDisplayPage(ticket,indices,send,end){
    displayCounts.requests++;
    const page=displayPages.get(ticket);
    if(!page||page.end||!canDisplay(page.cache)){
      displayCounts.rejected++;
      return null;
    }
    const cache=page.cache;
    const visible=[...new Set(indices.filter(index=>Number.isInteger(index)&&index>=0&&index<page.rows.length))];
    const first=visible.length?visible:Array.from({length:Math.min(32,page.rows.length)},(_,i)=>i);
    const selected=new Set(first);
    const rest=page.rows.map((_,index)=>index).filter(index=>!selected.has(index));
    const isCurrent=()=>displayPages.get(ticket)===page&&canDisplay(cache);
    const expiresInMs=Math.max(0,Math.min(15*60*1000,Date.parse(active.publisher.expiresAt)-Date.now()));
    page.end=end;
    clearTimeout(page.timer);
    page.timer=setTimeout(()=>endDisplayPage(ticket,page,true),expiresInMs);
    page.timer.unref?.();
    function emit(indices){
      const projections=attachLogDisplayMatches(indices.map(index=>page.rows[index]),cache.matches);
      const updates=projections.flatMap((row,i)=>row.dqiDisplay?[[indices[i],row.dqiDisplay]]:[]);
      if(updates.length){
        displayCounts.updates++;
        send({updates});
      }
    }
    setImmediate(async()=>{
      if(!isCurrent())return endDisplayPage(ticket,page,true);
      send({expiresInMs:Math.min(expiresInMs,Date.parse(active.publisher.expiresAt)-Date.now())});
      if(!isCurrent())return;
      // Join existing fill, then allow one bounded retry that favors the first viewport.
      if(cache.inFlight)await cache.inFlight;
      if(!isCurrent())return endDisplayPage(ticket,page,true);
      const missing=[...new Set(first.map(index=>page.rows[index].domain)
        .filter(domain=>typeof domain==='string'&&domain.length<=1024&&!cache.matches.has(domain)))];
      if(missing.length&&!cache.inFlight)fillDisplayCache(cache,missing);
      if(cache.inFlight)await cache.inFlight;
      if(!isCurrent())return endDisplayPage(ticket,page,true);
      emit(first);
      if(isCurrent())emit(rest);
    });
    return ()=>endDisplayPage(ticket,page);
  }
  function lookupCoreBatch(names){
    const map=new Map();
    if(!active||!coreReader||closed||pending||!Array.isArray(names)||!names.length)return map;
    if(active.publisher?.authenticated&&Date.parse(active.publisher.expiresAt)<=Date.now())return map;
    const unique=[];
    const seen=new Set();
    for(const raw of names){
      const normalized=normalizeDqiDomain(raw);
      if(normalized&&!seen.has(normalized)){seen.add(normalized);unique.push(normalized);}
    }
    try{
      for(let i=0;i<unique.length;i+=MAX_INPUT){
        const chunk=unique.slice(i,i+MAX_INPUT);
        const hits=coreReader.matchBatch(chunk);
        for(let j=0;j<chunk.length;j++){
          if(hits[j])map.set(chunk[j],hits[j]);
        }
      }
    }catch{}
    return map;
  }
  function coversDomain(name){
    if(!active||!coreReader||closed||pending)return false;
    if(active.publisher?.authenticated&&Date.parse(active.publisher.expiresAt)<=Date.now())return false;
    const domain=normalizeDqiDomain(name);
    if(!domain)return false;
    try{
      const hit=coreReader.matchBatch([domain])[0];
      return Boolean(hit?.status==='resolved'&&typeof hit.primary_service==='string'&&hit.primary_service.trim());
    }catch{
      return false;
    }
  }
  const knowledgeReady=()=>!closed&&!pending&&Boolean(coreReader&&reader&&displayPreview&&publisherAllowsDisplay(active?.publisher));
  return {status,inspect,sync,issueDisplayPage,watchDisplayPage,
    lookupCoreBatch,coversDomain,
    async getIcon(key,{brandOnly=false,displayOnly=false}={}){
      if(brandOnly&&!active?.brandIconKeys?.includes(key))return null;
      if(displayOnly&&!active?.displayIconKeys?.includes(key))return null;
      if(!active||typeof key!=='string'||!/^[a-z][a-z0-9-]{0,47}$/.test(key)||!active.iconKeys?.includes(key))return null;
      const data=await readFile(join(root,'full','icons',key+'.png')).catch(()=>null);
      if(!data||data.length>256*1024||sha(data)!==active?.iconHashes?.[key])return null;
      return data;
    },
    listIcons(){return active?.iconKeys||[];},listApps(limit=100){return reader?reader.listApps(limit):[];},
    lookup(name,includeCandidates=false){return reader?.lookup(name,{includeCandidates})??{status:'unavailable',primary_app:null,evidence:[]};},
    lookupCore(name){return coreReader?.matchBatch([name])[0]??{status:'unavailable',primary_service:null};},
    knowledgeReady,
    knowledgeStatus(name){
      if(!knowledgeReady())return 'unavailable';
      const hit=coreReader.matchBatch([name],{includeEvidence:true})[0];
      if(hit?.domain!==name)return 'unavailable';
      if(hit.status!=='unmatched'||projectLogDisplay(name,hit,displayPreview,reader,active.brandIconKeys))return 'matched';
      return 'unknown';
    },
    decorateLogRows(rows){
      const cache=displayCache;
      if(!canDisplay(cache)||!Array.isArray(rows)||rows.length>500)return rows;
      if(!cache.inFlight){
        const missing=new Set();
        for(const {domain} of rows){
          if(typeof domain==='string'&&domain.length<=1024&&!cache.matches.has(domain))missing.add(domain);
        }
        if(missing.size)fillDisplayCache(cache,[...missing]);
      }
      // Reapply local policy to every row, including cache hits.
      return cache.matches.size?attachLogDisplayMatches(rows,cache.matches):rows;
    },
    async enrich(payload,{signal}={}){
      if(!active||!coreReader)return payload;
      const names=behaviorEvidenceDomains(payload);
      if(names.length>5000)return {...payload,dqiOverlay:{enabled:true,status:'capacity-limited',enrichedDomains:0,maxDomains:5000}};
      if(!names.length)return payload;
      const generation=active;
      const expiresAt=generation.publisher?.authenticated?Date.parse(generation.publisher.expiresAt):Infinity;
      const valid=()=>!closed&&active===generation&&Boolean(coreReader)&&expiresAt>Date.now();
      const results=await queue.submit({names,lane:'behavior',generation,valid,signal,expiresAt});
      if(!valid())fail('DQI_UNIFIED_READER_CHANGED');
      const enriched=overlayBehaviorEvidence(payload,{profile:'full',classification_id:generation.coreClassificationId,matchBatch:()=>results});
      return reader ? overlayBehaviorAppCandidates(enriched,reader) : enriched;
    },
    close(){closed=true;clearTimeout(timer);nextCheckAt=null;closeDisplayPages();void queue.reset();reader?.close();coreReader?.close();reader=null;coreReader=null;}};
}
