import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {openCommissionedState} from '../vendor/dqi-v2/publisher-v2-commission.mjs';
import {indexFor,publicKeyId,sha256,signingBytes,V2_POLICY} from '../vendor/dqi-v2/publisher-v2-preflight.mjs';
import {trustSigningBytes} from '../vendor/dqi-v2/publisher-v2-trust.mjs';
import {knowledgeAuthorizationBytes} from '../vendor/dqi-v2/publisher-v2-knowledge.mjs';
import {preparePublisherKnowledge} from '../dqi-knowledge-production.mjs';
import {openPublisherKnowledge} from '../dqi-knowledge-research.mjs';

const store=(path,body)=>{const b=Buffer.from(JSON.stringify(body));writeFileSync(path,b);return sha256(b);};
const sorted=value=>Array.isArray(value)?value.map(sorted):value&&typeof value==='object'?
  Object.fromEntries(Object.keys(value).sort().map(k=>[k,sorted(value[k])])):value;
const pem=p=>p.publicKey.export({format:'pem',type:'spki'});

function makeBundle(root){
  const files={};
  for(const [name,id] of Object.entries({'runtime.sqlite':0x44515232,'entities.sqlite':0x44514532,
    'assets.sqlite':0x44514132,'provenance.sqlite':0x44515032})){
    const path=join(root,name), db=new DatabaseSync(path);
    db.exec('PRAGMA application_id='+id+'; PRAGMA user_version=2;');
    if(name==='runtime.sqlite')db.exec(`CREATE TABLE rules(domain TEXT,match_mode TEXT,rule_id TEXT,
      service_id TEXT,provider_id TEXT,purpose_id TEXT,review_level TEXT,role TEXT,label TEXT,app_id TEXT,asset_id TEXT);
      INSERT INTO rules VALUES('known.fixture-dqi.com','exact','rule',NULL,NULL,NULL,'L1','platform','Known',NULL,NULL);`);
    if(name==='entities.sqlite')db.exec(`CREATE TABLE purposes(purpose_id TEXT,label_zh TEXT,r3_purpose TEXT);
      CREATE TABLE providers(provider_id TEXT,label_zh TEXT);`);
    db.close();
    const bytes=readFileSync(path);
    files[name]={application_id:id,bytes:bytes.length,sha256:sha256(bytes)};
  }
  const claims={format:V2_POLICY.bundle_format,schema_version:2,candidate_only:true,signed:false,capabilities:['display','icons'],
    guardian_authorized:false,risk_scoring_authorized:false,blocking_authorized:false,files,counts:{rules:1,assets:0,services:0,sources:0},
    pins:{},limits_profile:'v2-research-100k'};
  const manifest={...claims,bundle_id:'dqi-v2-'+sha256(Buffer.from(JSON.stringify(sorted(claims))))};
  const manifestSha=store(join(root,'manifest.json'),manifest);
  return {manifest,manifestSha};
}

function makeKnowledge(root){
  const psl='com\n',lexicon='[]\n',policySha='c'.repeat(64),snapshotSha='b'.repeat(64);
  writeFileSync(join(root,'psl.dat'),psl);writeFileSync(join(root,'lexicon-r2.json'),lexicon);
  const dbPath=join(root,'knowledge-r2.sqlite'),db=new DatabaseSync(dbPath);
  db.exec(`PRAGMA application_id=1146178353; PRAGMA user_version=1;
    CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT);
    CREATE TABLE holds(domain TEXT);
    CREATE TABLE statements(domain TEXT,scope TEXT,source TEXT,raw_label TEXT,source_kind TEXT,translated_label TEXT,research_entity TEXT);
    CREATE TABLE record_provenance(domain TEXT,scope TEXT,source TEXT,raw_label TEXT,line_no INTEGER,record_sha256 TEXT,document_label TEXT);
    CREATE TABLE lexical_display(source TEXT,raw_label TEXT,display_label TEXT,basis TEXT);`);
  for(const name of ['docs.fixture-dqi.com','known.fixture-dqi.com','old.fixture-dqi.com']){
    db.prepare('INSERT INTO statements VALUES(?,'+"'exact','v2fly','public','list',NULL,NULL)").run(name);
    db.prepare('INSERT INTO record_provenance VALUES(?,'+"'exact','v2fly','public',1,?,NULL)").run(name,'d'.repeat(64));
  }
  const hashes={'lexicon-r2.json':sha256(Buffer.from(lexicon)),'psl.dat':sha256(Buffer.from(psl))};
  const metadata={format:'dqi-knowledge-research-v1',flags:{candidate_only:true,approved:false,production_eligible:false,
    recognized:false,guardian_authorized:false,risk_scoring_authorized:false,blocking_authorized:false,h1_authorized:false,
    distribution_status:'review_required'}, input_hashes:{'psl.dat':hashes['psl.dat'],source:snapshotSha},
    r2:{format:'dqi-knowledge-research-r2',distribution_status:'review_required',upstream_authentication:'not_established',
      lexicon_sha256:hashes['lexicon-r2.json'],source_snapshot_sha256:snapshotSha,
      source_admission:{profile:'lite-candidate',policy_sha256:policySha,distribution_authorized:false,allow_sources:['v2fly']}}};
  for(const [key,value] of Object.entries(metadata))db.prepare('INSERT INTO metadata VALUES(?,?)').run(key,JSON.stringify(value));
  db.close();
  return {policySha,hashes:{...hashes,'knowledge-r2.sqlite':sha256(readFileSync(dbPath))}};
}

function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'dqi-publisher-knowledge-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const configPath=join(dir,'settings.sqlite'),root=join(dir,'dqi-publisher-v2'),release=join(root,'active');
  const bundle=join(release,'bundle'),lite=join(release,'knowledge-lite');
  for(const dir of [bundle,lite])mkdirSync(dir,{recursive:true,mode:0o700});
  const owner=generateKeyPairSync('ed25519'),publisher=generateKeyPairSync('ed25519');
  const keyId=publicKeyId(publisher.publicKey),rootId=publicKeyId(owner.publicKey);
  const now=Date.now(),at=offset=>new Date(now+offset).toISOString();
  const commissioning={format:'dqi-publisher-v2-commissioning-v1',enabled:true,repository:V2_POLICY.repository,channel:V2_POLICY.channel,
    root_public_key_pem:pem(owner),root_key_id:rootId,minimum_epoch:1,minimum_release_sequence:1};
  store(join(root,'commissioning.json'),commissioning);
  const statePath=join(root,'state.sqlite');
  const signedTrust=(epoch,keys,revoked=[])=>{
    const doc={format:'dqi-publisher-v2-trust-v1',repository:V2_POLICY.repository,channel:V2_POLICY.channel,root_key_id:rootId,
      epoch,minimum_sequence:1,issued_at:at(-1000),expires_at:at(3_600_000),keys,revoked};
    return {...doc,signature:sign(null,trustSigningBytes(doc),owner.privateKey).toString('base64')};
  };
  const trustFile=join(root,'dqi-publisher-v2-trust.json');
  const trust=signedTrust(1,[{id:keyId,public_key_pem:pem(publisher),from_sequence:1,through_sequence:20}]);
  store(trustFile,trust);
  const {manifest,manifestSha}=makeBundle(bundle),index=Buffer.from(JSON.stringify(indexFor(bundle,manifestSha)));
  const {index:unused,...v2}=V2_POLICY;
  assert.ok(unused);
  const envelope={...v2,key_id:keyId,sequence:2,issued_at:at(-500),expires_at:at(3_600_000),bundle_id:manifest.bundle_id,
    manifest_sha256:manifestSha,index_sha256:sha256(index)};
  envelope.signature=sign(null,signingBytes(envelope),publisher.privateKey).toString('base64');
  store(join(release,'dqi-publisher-v2-envelope.json'),envelope);writeFileSync(join(release,'dqi-display-v2-index.json'),index);
  const initialize=openCommissionedState(statePath,commissioning,{initialize:true});
  initialize.install({root:bundle,envelope,index,trust,validatePrepared:()=>true,now});initialize.close();
  const payload=makeKnowledge(lite);
  const authPath=join(release,'knowledge-authorization.json');
  const auth={format:'dqi-publisher-v2-knowledge-root-v1',repository:V2_POLICY.repository,channel:V2_POLICY.channel,
    root_key_id:rootId,profile:'lite-candidate',scope:'display',distribution_authorized:true,bundle_id:manifest.bundle_id,
    manifest_sha256:manifestSha,sequence:2,policy_sha256:payload.policySha,hashes:payload.hashes,
    issued_at:at(-500),expires_at:at(3_600_000)};
  const setAuth=(overrides={},signer=owner)=>{
    const doc={...auth,...overrides};
    return store(authPath,{...doc,signature:sign(null,knowledgeAuthorizationBytes(doc),signer.privateKey).toString('base64')});
  };
  const opts={configPath,authorizationSha256:setAuth(),legacyReady:()=>true,
    legacyStatus:name=>name==='old.fixture-dqi.com'?'matched':'unknown'};
  return {opts,root,lite,authPath,setAuth,statePath,commissioning,trustFile,signedTrust,keyId,at};
}

test('commissioned Lite starts read-only, yields only combined unknown, and honors durable revocation',t=>{
  const f=fixture(t),before=sha256(readFileSync(f.statePath));
  const research=preparePublisherKnowledge(f.opts);
  assert.ok(research);
  try {
    assert.equal(sha256(readFileSync(f.statePath)),before);
    assert.equal(research.available(),true);
    const hit=research.detail('DOCS.FIXTURE-DQI.COM.');
    assert.equal(hit.statements.length,1);
    assert.equal(hit.recognized,false);assert.equal(hit.research_only,true);
    assert.equal(research.detail('known.fixture-dqi.com'),null);
    assert.equal(research.detail('old.fixture-dqi.com'),null);
    const notReady=preparePublisherKnowledge({...f.opts,legacyReady:()=>false});
    try {assert.equal(notReady.available(),false);assert.equal(notReady.detail('docs.fixture-dqi.com'),null);}
    finally{notReady.close();}
    const installer=openCommissionedState(f.statePath,f.commissioning);
    try{installer.refresh(f.signedTrust(2,[],[f.keyId]));}
    finally{installer.close();}
    assert.equal(research.detail('docs.fixture-dqi.com'),null);
    assert.equal(research.available(),false);
    assert.equal(preparePublisherKnowledge(f.opts),null);
  } finally {research.close();}
});

test('publisher intake rejects standalone pins, delegate signatures, expiry, wrong generation and NC-SA rows',t=>{
  const f=fixture(t);
  assert.throws(()=>openPublisherKnowledge(f.lite,{hashes:{},sequence:2}),/DQI_KNOWLEDGE_AUTHORIZATION/);
  const stranger=generateKeyPairSync('ed25519');
  for(const permit of [
    f.setAuth({scope:'icons'}),
    f.setAuth({distribution_authorized:false}),
    f.setAuth({sequence:1}),
    f.setAuth({expires_at:f.at(-1)}),
    f.setAuth({},stranger)
  ]){
    assert.equal(preparePublisherKnowledge({...f.opts,authorizationSha256:permit}),null);
  }
  const dbPath=join(f.lite,'knowledge-r2.sqlite');
  const db=new DatabaseSync(dbPath);
  db.exec("UPDATE statements SET source='tracker_radar';");db.close();
  const valid=f.setAuth();
  assert.equal(preparePublisherKnowledge({...f.opts,authorizationSha256:valid}),null);
  const original=JSON.parse(readFileSync(f.authPath,'utf8'));
  const forgedProfile=f.setAuth({hashes:{...original.hashes,'knowledge-r2.sqlite':sha256(readFileSync(dbPath))}});
  assert.equal(preparePublisherKnowledge({...f.opts,authorizationSha256:forgedProfile}),null);
  renameSync(f.statePath,f.statePath+'.unavailable');
  assert.equal(preparePublisherKnowledge({...f.opts,authorizationSha256:valid}),null);
});

test('standard server entry remains dark by default and processes explicit Publisher opt-in',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'dqi-knowledge-server-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}));
  const reserve=createServer();
  reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
  const port=reserve.address().port;
  await new Promise(resolve=>reserve.close(resolve));
  for(const enabled of ['0','1']){
    const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,NODE_ENV:process.env.TEST_UI_PRODUCTION_BOOT==='1'?'production':'test',PORT:String(port),
      CONFIG_PATH:join(dir,'settings.sqlite'),LOG_DATABASE_PATH:join(dir,'hot.duckdb'),ARCHIVE_DIRECTORY:join(dir,'archive'),
      APP_USER:'test',APP_PASSWORD:'qa',INGEST_TOKEN:'qa-only',DQI_KNOWLEDGE_ENABLED:enabled,
      DQI_KNOWLEDGE_AUTHORIZATION_SHA256:'a'.repeat(64),DQI_GITHUB_EVIDENCE_PREVIEW:'0'},stdio:['ignore','pipe','pipe']});
    let message='';
    child.stdout.on('data',chunk=>message+=chunk);
    child.stderr.on('data',chunk=>message+=chunk);
    const exited=once(child,'exit');
    try{
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error(message)),15000);
        const check=()=>{if(message.includes('0.0.0.0:'+port)){clearTimeout(timer);resolve();}};
        child.stdout.on('data',check);check();
      });
      assert.equal(message.includes('Knowledge 授权或已验签代际不可用'),enabled==='1');
      const auth='Basic '+Buffer.from('test:qa').toString('base64');
      const base='http://127.0.0.1:'+port;
      const response=await fetch(base+'/api/knowledge-detail',{method:'POST',
        headers:{Authorization:auth,'Content-Type':'application/json'},body:'{}'});
      assert.equal(response.status,404);
    }finally{child.kill('SIGTERM');await exited;}
  }
});
