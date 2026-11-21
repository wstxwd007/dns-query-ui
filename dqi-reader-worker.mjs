import { parentPort, workerData } from 'node:worker_threads';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync, renameSync, cpSync, rmSync, lstatSync, existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { openCandidateForIsolatedTest, inspectCandidateBundle, BUNDLE_FILES } from './dqi-readonly-adapter.mjs';
const root=workerData.storageRoot;
let reader=null,pointer=null,queue=Promise.resolve();
const releases=path.join(root,'releases'),pointerFile=path.join(root,'pointer.json');
const sources=workerData.sources;
const githubPreview=workerData.githubPreview===true;
function fail(code){throw Object.assign(new Error(code),{code});}
function stateFile(){
  if(!existsSync(pointerFile))return null;
  if(lstatSync(pointerFile).isSymbolicLink())fail('DQI_POINTER_INVALID');
  const p=JSON.parse(readFileSync(pointerFile,'utf8'));
  if(p.format!=='dqi-private-pointer-v1')fail('DQI_POINTER_INVALID');
  for(const v of [p.active,p.previous].filter(Boolean))if(!/^[a-zA-Z0-9_-]+$/.test(v.release)||!['cn-priority','full'].includes(v.profile))fail('DQI_POINTER_INVALID');
  return p;
}
function writePointer(next){
  const tmp=pointerFile+'.'+randomUUID()+'.tmp';
  writeFileSync(tmp,JSON.stringify(next)+'\n',{mode:0o600,flag:'wx'});renameSync(tmp,pointerFile);pointer=next;
}
function metadata(profile){
  const checked=openCandidateForIsolatedTest({bundleRoot:sources[profile],profile,isolated:!githubPreview,allowUnsignedCandidate:!githubPreview,githubPreview});
  try{return {...checked.metadata,status:'available'};}finally{checked.close();}
}
function enable(profile){
  if(!sources[profile])fail('DQI_SOURCE_MISSING');
  mkdirSync(releases,{recursive:true,mode:0o700});
  // Verify immutable source inventory BEFORE copying; no links or arbitrary HTTP paths.
  const {inventory}=inspectCandidateBundle(sources[profile],profile);
  const stage=mkdtempSync(path.join(root,'.staging-'));let candidate;
  try{
    for(const name of ['candidate-bundle.json',...inventory]){
      const dest=path.join(stage,name);mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});cpSync(path.join(sources[profile],name),dest);
    }
    const old=pointer||stateFile();
    const release=profile+'-'+randomUUID(),target=path.join(releases,release);renameSync(stage,target);
    // Verify the final immutable copy exactly once, before the pointer or active reader changes.
    try{candidate=openCandidateForIsolatedTest({bundleRoot:target,profile,isolated:!githubPreview,allowUnsignedCandidate:!githubPreview,githubPreview});}
    catch(error){rmSync(target,{recursive:true,force:true});throw error;}
    if(old?.active?.profile===profile&&old.active.updatedAt&&Date.parse(candidate.metadata.updatedAt)<Date.parse(old.active.updatedAt)){candidate.close();candidate=null;rmSync(target,{recursive:true,force:true});fail('DQI_VERSION_ROLLBACK');}
    const next={format:'dqi-private-pointer-v1',active:{release,profile,classificationId:candidate.classification_id,updatedAt:candidate.metadata.updatedAt},previous:old?.active||null};
    writePointer(next);
    const previous=reader;reader=candidate;candidate=null;previous?.close();
    return reader.metadata;
  }finally{candidate?.close();if(existsSync(stage))rmSync(stage,{recursive:true,force:true});}
}
function rollback(){
  const p=pointer||stateFile();if(!p?.previous)fail('DQI_NO_PREVIOUS');
  const target=path.join(releases,p.previous.release);
  const nextReader=openCandidateForIsolatedTest({bundleRoot:target,profile:p.previous.profile,isolated:!githubPreview,allowUnsignedCandidate:!githubPreview,githubPreview});
  try{writePointer({...p,active:p.previous,previous:p.active});}catch(e){nextReader.close();throw e;}
  const old=reader;reader=nextReader;old?.close();return reader.metadata;
}
async function handle({method,args=[]}){
  if(method==='init'){
    mkdirSync(root,{recursive:true,mode:0o700});pointer=stateFile();
    return Object.entries(sources).map(([profile])=>{try{return metadata(profile);}catch{return {profile,status:'unavailable',reasonCode:'DQI_SOURCE_INVALID'};}});
  }
  if(method==='enable')return enable(args[0]);
  if(method==='rollback')return rollback();
  if(method==='disable'){reader?.close();reader=null;return true;}
  if(!reader)fail('DQI_NOT_ACTIVE');
  if(method==='match'){
    const [names,asOf]=args;if(!Array.isArray(names)||names.length>5000)fail('DQI_BATCH_LIMIT');
    const result=[];for(let i=0;i<names.length;i+=500)result.push(...reader.matchBatch(names.slice(i,i+500),{asOf}));return result;
  }
  if(method==='evidence'){
    const result=reader.matchBatch([args[0]],{includeEvidence:true})[0];
    if((result.evidence?.length||0)>100)fail('DQI_EVIDENCE_LIMIT');
    return result;
  }
  fail('DQI_OPERATION_REJECTED');
}
parentPort.on('message',message=>{queue=queue.then(async()=>{
  try{parentPort.postMessage({id:message.id,result:await handle(message)});}
  catch(error){parentPort.postMessage({id:message.id,error:{code:/^DQI_[A-Z_]+$/.test(error?.code||'')?error.code:'DQI_READER_FAILED'}});}
});});
