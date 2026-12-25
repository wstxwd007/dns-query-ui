/** Loopback preview over an already selected, private QA storage copy. */
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {once} from 'node:events';
import {openKnowledgeResearch} from '../dqi-knowledge-research.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const v1Pin='13818e47eeb7d0f6b0cb81a673efb89084f33674fa8d1ab37370572a6dab4fe2';
const v2Pin='26f980a32d9ebf3cbba59abb9e50441e3631f0288bdb3f058bd5a65c59ae428a';

export async function assembleKnowledgePreview({dqiSource,v1Zip,v2Root,studyRoot,pin}){
  const ui=fileURLToPath(new URL('..',import.meta.url));
  const load=name=>import(pathToFileURL(resolve(dqiSource,name)));
  const [{readDqiArtifactZip},{consumer},{openCandidate,chooseDisplay}]=await Promise.all([
    load('tests/fixtures/dns-query-ui-j2/dqi-github-source.mjs'),load('tools/dqi-next-replay.mjs'),
    load('tools/dqi-next-v2-reader.mjs')]);
  const bytes=await readFile(v1Zip);
  if(hash(bytes)!==v1Pin||hash(await readFile(join(v2Root,'manifest.json')))!==v2Pin) throw Error('DQI_KNOWLEDGE_FROZEN_INPUT');
  const temp=await mkdtemp(join(tmpdir(),'dqi-knowledge-resolver-'));
  let legacy,v2,study;
  const close=async()=>{
    study?.close();
    v2?.close();
    legacy?.close();
    await rm(temp,{recursive:true,force:true,retryDelay:100,maxRetries:5});
  };
  try{
    for(const [name,data] of readDqiArtifactZip(bytes,{unified:true})){
      const target=resolve(temp,name);
      if(!target.startsWith(resolve(temp)+sep)) throw Error('DQI_KNOWLEDGE_V1_PATH');
      await mkdir(dirname(target),{recursive:true});
      await writeFile(target,data,{flag:'wx',mode:0o600});
    }
    const oldEnv = process.env.NODE_ENV;
    const oldFlag = process.env.DQI_TEST_UNIFIED_PREVIEW;
    process.env.NODE_ENV = 'test';
    process.env.DQI_TEST_UNIFIED_PREVIEW = '1';
    try { legacy = await consumer(temp,ui); }
    finally {
      if (oldEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = oldEnv;
      if (oldFlag === undefined) delete process.env.DQI_TEST_UNIFIED_PREVIEW; else process.env.DQI_TEST_UNIFIED_PREVIEW = oldFlag;
    }
    v2=await openCandidate(v2Root,{allowUnsignedCandidate:true,expectedManifestSha256:v2Pin});
    study=openKnowledgeResearch(studyRoot,{pin,isolated:true});
    return {
      detail(value){
        const domain=legacy.normalize(value);
        if(!domain)return null;
        const [old]=legacy.project([domain],{scoped:true});
        const current=v2.resolve(domain,{icons:false});
        const combined=chooseDisplay(current,old?.layer==='v1'?old:null,old?.layer==='core'?old:null);
        // Any Core/v1/v2 result, including an upstream hint or an ambiguity,
        // suppresses the research details. Exceptions never become unknown.
        return combined ? null : study.lookup(domain,'unknown');
      },close
    };
  }catch(error){await close();throw error;}
}

async function main(){
  const [path]=process.argv.slice(2);
  const config=JSON.parse(await readFile(path,'utf8'));
  if(config.mode!=='loopback-isolated-knowledge')throw Error('DQI_KNOWLEDGE_ISOLATION');
  const {username,password,ingestToken}=config;
  const memory=config.configPath===':memory:'&&config.logDatabasePath===':memory:';
  if(!memory){
    for(const file of [config.configPath,config.logDatabasePath,config.archiveDirectory]){
      if(typeof file!=='string'||!resolve(file).startsWith(resolve(config.isolatedDataRoot)+sep)||
        !resolve(config.isolatedDataRoot).split(sep).some(part=>/^j6-r3-knowledge-qa[.-]/.test(part))) throw Error('DQI_KNOWLEDGE_ISOLATED_PATH');
    }
  }
  if(!username||!password||!ingestToken) throw Error('DQI_KNOWLEDGE_QA_AUTH');
  const preview=config.enabled===true?await assembleKnowledgePreview(config):null;
  const {createAppServer}=await import('../server.mjs');
  const app=createAppServer({configPath:config.configPath,logDatabasePath:config.logDatabasePath,
    archiveDirectory:config.archiveDirectory,username,password,ingestToken,knowledgeResearch:preview,
    geoAutoUpdate:false,learningEnabled:false,notificationIntervalMs:0,strictShutdown:true});
  const stop=async()=>{
    await new Promise(resolve=>app.close(resolve));
    await app.closeStorage();
    await preview?.close();
  };
  for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>void stop().catch(()=>{process.exitCode=1;}));
  app.listen(config.port??0,'127.0.0.1');
  await once(app,'listening');
  console.log(JSON.stringify({status:'ready',port:app.address().port,knowledge:config.enabled===true}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  main().catch(error=>{console.error(/^DQI_KNOWLEDGE/.test(error.message)?error.message:'DQI_KNOWLEDGE_PREVIEW_FAILED');process.exitCode=1;});
}
