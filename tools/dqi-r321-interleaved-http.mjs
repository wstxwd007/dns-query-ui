// Concurrent LOCAL source instances, SERIAL alternating HTTP pairs. Public synthetic only.
import{mkdtemp,rm,writeFile,readFile}from'node:fs/promises';import path from'node:path';import{pathToFileURL}from'node:url';import{once}from'node:events';import{createHash}from'node:crypto';import{seedPerformanceFixture}from'./dqi-r321-fixture.mjs';
const roots={baseline:path.resolve(process.argv[2]),candidate:path.resolve(process.argv[3])},output=path.resolve(process.argv[4]),trial=Number(process.argv[5]||1),iterations=10,asOf=process.argv[6]||new Date(Math.floor(Date.now()/60000)*60000).toISOString();const temp=await mkdtemp('/tmp/dqi-isolated-r321-interleaved-'),apps={},fixtures={};process.env.DQI_ISOLATED_TEST='1';
try{
 for(const variant of['baseline','candidate']){
  const{createAppServer}=await import(pathToFileURL(path.join(roots[variant],'server.mjs'))),home=path.join(temp,variant),sources=Object.fromEntries(['cn-priority','full'].map(p=>[p,path.join(roots[variant],'tests/fixtures/dqi-v041',p)]));
  const app=createAppServer({configPath:path.join(home,'settings.sqlite'),logDatabasePath:path.join(home,'hot.duckdb'),archiveDirectory:path.join(home,'archive'),learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false,username:'synthetic',password:'local-only',coverageProbe:{enabled:true,candidate:'isolated-v1',token:'t'.repeat(32)},dqi:{sources,storageRoot:path.join(home,'intelligence')}});apps[variant]=app;await app.logs.ready;fixtures[variant]=await seedPerformanceFixture(app,{count:10000,asOf});
  for(const[type,value]of[['domain','img.qpic.cn'],['raw_qname_exact','bad name'],['client','192.0.2.5'],['qtype','AAAA'],['diagnostic','blocked']])app.database.prepare('INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)').run(type,value,asOf);
  app.listen(0,'127.0.0.1');await once(app,'listening');
 }
 if(fixtures.baseline.input_sha256!==fixtures.candidate.input_sha256)throw Error('Fixture mismatch');
 const headers={authorization:'Basic '+Buffer.from('synthetic:local-only').toString('base64')},phases={};
 for(const[modeIndex,mode]of['off','cn-priority','full'].entries()){
  for(const app of Object.values(apps))await app.dqi.control(mode==='off'?'disable':'enable',mode==='off'?undefined:mode);phases[mode]={};
  for(const[windowIndex,window]of['6h','24h','3d','7d'].entries()){
   const warmup=[],samples=[];
   for(let i=-2;i<iterations;i++){
    const order=(i+trial+modeIndex+windowIndex)%2===0?['baseline','candidate']:['candidate','baseline'],pair={order};
    for(const variant of order){const app=apps[variant],measurements=[];
     for(const refresh of[true,false]){const start=performance.now(),response=await fetch('http://127.0.0.1:'+app.address().port+'/api/behavior?window='+window+(refresh?'&refresh=1':''),{headers,signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('HTTP failed');const body=await response.json();if(mode!=='off'&&body.dqiOverlay?.status!=='ok')throw Error('DQI unavailable');
      const clients=body.clients.map(c=>({ip:c.clientIp,current:c.current,baseline:c.baseline,score:c.score,guardian:c.guardian,services:c.services,newDomains:c.newDomains}));
      // Quantities and formal decisions are compared. DQI elapsed and range endpoints differ by request time.
      const stripDqi=x=>Array.isArray(x)?x.map(stripDqi):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).filter(([k])=>!['dqi','dqiOverlay'].includes(k)).map(([k,v])=>[k,stripDqi(v)])):x;
      const measurement={requested:refresh?'refresh':'reuse',cache:response.headers.get('x-dns-behavior-cache'),elapsed_ms:performance.now()-start,queryCount:body.performance?.queryCount,formal_sha256:createHash('sha256').update(JSON.stringify(stripDqi(clients))).digest('hex'),total:body.clients.reduce((n,c)=>n+c.current.total,0),actual:body.clients.reduce((n,c)=>n+c.current.actual,0),blocked:body.clients.reduce((n,c)=>n+c.current.blocked,0)};
      if(measurement.queryCount!==3||!body.clients.length||measurement.actual!==measurement.total-measurement.blocked)throw Error('Invalid statistics');measurements.push(measurement);
     }pair[variant]=measurements;
    }
    if(pair.baseline[0].formal_sha256!==pair.candidate[0].formal_sha256)throw Error('Interleaved HTTP formal decisions differ');(i<0?warmup:samples).push(pair);
   }phases[mode][window]={warmup,samples};
  }
 }
 const code=Object.fromEntries(await Promise.all(Object.entries(roots).map(async([v,root])=>[v,Object.fromEntries(await Promise.all(['server.mjs','behavior-analytics.mjs','duck-log-store.mjs','log-worker-client.mjs'].map(async file=>[file,createHash('sha256').update(await readFile(path.join(root,file))).digest('hex')])))])));
 await writeFile(output,JSON.stringify({format:'r321-interleaved-local-http-v1',trial,iterations,fixture:fixtures.baseline,code,phases,real_qnap:'NOT TESTED',limitations:'Two local services; serial AB/BA requests; no OS cache flush. Startup/warmup retained separately. Memory is shared and not a per-version comparison.'},null,2)+'\n');console.log(JSON.stringify({ok:true,trial,iterations,formal_decisions_equal:true}));
}finally{for(const app of Object.values(apps)){if(app.listening)await new Promise(r=>app.close(r));await app.closeStorage();}await rm(temp,{recursive:true,force:true});delete process.env.DQI_ISOLATED_TEST;}
