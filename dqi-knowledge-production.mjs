/** Read the locally commissioned release. This module never initializes or updates Publisher state. */
import {closeSync,fstatSync,lstatSync,mkdtempSync,openSync,readSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {commissioningPolicy,openCommissionedState} from './vendor/dqi-v2/publisher-v2-commission.mjs';
import {sha256} from './vendor/dqi-v2/publisher-v2-preflight.mjs';
import {verifyTrust,verifyV2Distribution,v2ReleaseRoutes} from './vendor/dqi-v2/publisher-v2-trust.mjs';
import {verifyKnowledgeAuthorization} from './vendor/dqi-v2/publisher-v2-knowledge.mjs';
import {openPublisherKnowledge} from './dqi-knowledge-research.mjs';
import {normalizeDqiDomain} from './dqi-readonly-adapter.mjs';

const SHA=/^[a-f0-9]{64}$/;
const sameGeneration=(a,b)=>a&&b&&a.sequence===b.sequence&&a.bundleId===b.bundleId&&
  a.manifestSha256===b.manifestSha256&&a.keyId===b.keyId;

function localBytes(file,maxBytes){
  const expected=lstatSync(file);
  if(!expected.isFile()||expected.size<1||expected.size>maxBytes)throw Error('DQI_KNOWLEDGE_RELEASE_FILE');
  const fd=openSync(file,'r');
  try{
    const st=fstatSync(fd);
    if(st.dev!==expected.dev||st.ino!==expected.ino||st.size!==expected.size)throw Error('DQI_KNOWLEDGE_RELEASE_FILE');
    const bytes=Buffer.alloc(st.size);
    let offset=0;
    while(offset<bytes.length){
      const n=readSync(fd,bytes,offset,bytes.length-offset,offset);
      if(!n)throw Error('DQI_KNOWLEDGE_RELEASE_FILE');
      offset+=n;
    }
    const after=fstatSync(fd);
    if(after.size!==st.size||after.mtimeMs!==st.mtimeMs)throw Error('DQI_KNOWLEDGE_RELEASE_FILE');
    return bytes;
  }finally{closeSync(fd);}
}

const json=(file,max)=>JSON.parse(localBytes(file,max));
const identity=(file)=>{const stat=lstatSync(file);return stat.isFile()?stat.dev+':'+stat.ino:null;};

export function preparePublisherKnowledge({configPath,authorizationSha256,legacyReady,legacyStatus,onUnavailable=()=>{}}){
  let snapshot,state,display,knowledge;
  const close=()=>{
    try{knowledge?.close();}finally{
      try{display?.close();}finally{
        try{state?.close();}finally{if(snapshot)rmSync(snapshot,{recursive:true,force:true});}
      }
    }
  };
  try{
    if(configPath===':memory:'||!SHA.test(authorizationSha256??''))throw Error('DQI_KNOWLEDGE_RELEASE_PIN');
    const root=join(dirname(resolve(configPath)),'dqi-publisher-v2');
    const release=join(root,'active');
    const trustFile=join(root,'dqi-publisher-v2-trust.json');
    const authorization=join(release,'knowledge-authorization.json');
    const config=json(join(root,'commissioning.json'),4096);
    const policy=commissioningPolicy(config);
    const statePath=join(root,'state.sqlite');
    const stateId=identity(statePath);
    state=openCommissionedState(statePath,config,{readOnly:true});
    if(!stateId||identity(statePath)!==stateId)throw Error('DQI_KNOWLEDGE_STATE_REPLACED');
    const now=Date.now();
    const accepted=state.acceptance(now);
    if(!accepted.generation)throw Error('DQI_KNOWLEDGE_NO_COMMISSIONED_DISPLAY');
    const envelope=json(join(release,'dqi-publisher-v2-envelope.json'),8192);
    const index=localBytes(join(release,'dqi-display-v2-index.json'),65536);
    const trust=json(trustFile,32768);

    snapshot=mkdtempSync(join(tmpdir(),'dqi-knowledge-display-'));
    let totalBytes=0;
    for(const name of v2ReleaseRoutes(accepted.generation.bundleId).assets.slice(1)){
      const bytes=localBytes(join(release,'bundle',name),name==='manifest.json'?65536:64*1024*1024);
      if((totalBytes+=bytes.length)>128*1024*1024+65536)throw Error('DQI_KNOWLEDGE_DISPLAY_SIZE');
      writeFileSync(join(snapshot,name),bytes,{flag:'wx',mode:0o600});
    }
    const verified=verifyV2Distribution(snapshot,envelope,index,trust,
      {...policy,priorTrust:accepted.trust,lastSequence:accepted.lastSequence-1,now});
    if(!sameGeneration(accepted.generation,verified.receipt)||verified.trustState.digest!==accepted.trust.digest)
      throw Error('DQI_KNOWLEDGE_RELEASE_NOT_ACCEPTED');
    const permit=verifyKnowledgeAuthorization(localBytes(authorization,8192),
      {policy,display:verified.receipt,expectedSha256:authorizationSha256,now});
    display=verified.openReader();
    knowledge=openPublisherKnowledge(join(release,'knowledge-lite'),permit);

    let closed=false, withdraw=false;
    const available=()=>!closed&&!withdraw&&Date.now()<Math.min(permit.expires,accepted.generation.expires)&&legacyReady();
    return {
      available,
      detail(value){
        if(!available())return null;
        const domain=normalizeDqiDomain(value);
        if(!domain)return null;
        // Reads of authority and acceptance belong only to the optional detail path.
        // The signed trust document must agree with the independently persisted acceptance state.
        const now=Date.now();
        try{
          if(identity(statePath)!==stateId)throw Error('DQI_KNOWLEDGE_STATE_REPLACED');
          const current=state.acceptance(now);
          if(!sameGeneration(current.generation,verified.receipt)||
            sha256(localBytes(authorization,8192))!==authorizationSha256)throw Error('DQI_KNOWLEDGE_WITHDRAWN');
          const currentTrust=verifyTrust(json(trustFile,32768),{...policy,prior:current.trust,now});
          if(currentTrust.state.digest!==current.trust.digest)throw Error('DQI_KNOWLEDGE_TRUST_NOT_ACCEPTED');
          currentTrust.publisher(current.generation.keyId,current.generation.sequence);
        }catch{
          withdraw=true;
          return null;
        }
        // Any valid match or ambiguity is a veto; a missing legacy authority is unavailable.
        if(legacyStatus(domain)!=='unknown'||display.resolve(domain,{icons:false}))return null;
        const result=knowledge.lookup(domain,'unknown');
        return available()?result:null;
      },
      close(){if(!closed){closed=true;close();}}
    };
  }catch{
    try{close();}catch{ /* Optional display storage does not block startup. */ }
    onUnavailable();
    return null;
  }
}
