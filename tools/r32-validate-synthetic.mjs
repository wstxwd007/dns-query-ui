// Frozen PUBLIC synthetic input only. Not a production accuracy/coverage claim.
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createAppServer,statisticsExclusionFilter} from '../server.mjs';
import {seedSynthetic} from './dqi-r32-synthetic-fixture.mjs';
import {exportAggregate} from '../dqi-coverage-export.mjs';
import {compareLocal} from './dqi-local-compare.mjs';
const destination=path.resolve(process.argv[2]);await mkdir(destination,{mode:0o700});
const tmp=await mkdtemp('/tmp/r32-public-validation-');
const app=createAppServer({configPath:path.join(tmp,'settings.sqlite'),logDatabasePath:path.join(tmp,'hot.duckdb'),archiveDirectory:path.join(tmp,'archive'),username:'',password:'',learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false});
try{
 await app.logs.ready;const frozen=await seedSynthetic(app,10000),now=frozen.frozen_epoch_ms;
 // Deliberately exercises new associations and negative boundaries. Not sampled household frequencies.
 const names=['alipay.com','taobao.com','wechat.com','servicewechat.com','kuaishou.com','10086.cn','adash-c.m.taobao.com','ad.weixin.qq.com','alipay.com.evil.example','map.qq.com','music.163.com'];
 const entries=Array.from({length:1100},(_,i)=>({eventHash:'r32-public-'+i,timestamp:new Date(now-(i%2?3600000:3*86400000)).toISOString(),clientIp:'192.0.2.20',protocol:'Udp',responseType:'Recursive',rcode:'NoError',responseRtt:20,qname:names[i%names.length],qtype:'A',qclass:'IN',answers:'',diagnosticClass:'normal',rawJson:'{}',createdAt:new Date(now).toISOString()}));await app.logs.ingest(entries);
 const aggregate=await exportAggregate({logs:app.logs,exclusionFilter:statisticsExclusionFilter(app.database),now:new Date(now+1000)});assert.equal(aggregate.totals.raw_7d,11100);assert.equal(aggregate.exclusions.activeRules,5);assert.ok(aggregate.totals.included_7d<11100);assert.ok((await app.logs.get('SELECT COUNT(*) n FROM all_logs WHERE archived')).n>0);
 const aggregatePath=path.join(destination,'public-synthetic-aggregate.json');await writeFile(aggregatePath,JSON.stringify(aggregate)+'\n',{mode:0o600,flag:'wx'});
 const bundles=Object.fromEntries([['old','dqi-v040'],['new','dqi-v041']].map(([version,fixture])=>[version,Object.fromEntries(['full','cn-priority'].map(p=>[p,new URL('../tests/fixtures/'+fixture+'/'+p,import.meta.url).pathname]))]));
 const report=await compareLocal({aggregatePath,bundles,output:path.join(destination,'comparison'),synthetic:true});
 await writeFile(path.join(destination,'fixture.json'),JSON.stringify({synthetic:true,frozen_baseline:frozen,appended_public_rows:1100,total_rows:11100,parquet_exercised:true,not_a_household_frequency_sample:true,real_qnap:'NOT TESTED',independent_human_accuracy:'NOT TESTED'},null,2)+'\n');
 console.log(JSON.stringify({ok:true,totals:aggregate.totals,profiles:Object.keys(report.reports),real_qnap:'NOT TESTED'}));
}finally{await app.closeStorage();await rm(tmp,{recursive:true,force:true});}
