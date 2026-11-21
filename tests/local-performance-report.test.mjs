import test from 'node:test';import assert from 'node:assert/strict';
import {runLocalApiBenchmark} from '../tools/dqi-local-api-benchmark.mjs';
test('NAS local performance report separates cache HIT, MISS and unknown and never retains DNS/client payload',async()=>{
 let calls=0;const result=await runLocalApiBenchmark({port:4567,pid:99999999,user:'fixture',password:'PRIVATE_SECRET',samples:5,fetchImpl:async(url,options)=>{
  assert.match(url,/^http:\/\/127\.0\.0\.1:4567\/api\/behavior\?window=(6h|24h|3d|7d)/);assert.equal(options.redirect,'error');assert.equal(options.method,undefined);
  const i=calls++%10,refresh=i%2===0,cache=refresh?'MISS':i===1?'MISS':i===3?'unknown':'HIT';
  return Response.json({performance:{queryCount:3},clients:[{clientIp:'192.0.2.55',note:'PRIVATE_DEVICE',domain:'private.example.org'}],dqiOverlay:{status:'ok'}},{headers:cache==='unknown'?{}:{'x-dns-behavior-cache':cache}});
 }});assert.equal(calls,40);assert.equal(result.format,'dqi-local-api-performance-v2');
 for(const value of Object.values(result.results)){assert.equal(value.refresh_ms.samples,5);assert.equal(value.reuse_hit_ms.samples,3);assert.equal(value.reuse_miss_ms.samples,1);assert.equal(value.reuse_unknown_ms.samples,1);assert.equal(value.records.length,10);assert.equal(value.server_rss_peak_sampled,null);assert.equal(value.queryCount,3);}
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_SECRET|PRIVATE_DEVICE|192\.0\.2|private\.example/);
});
test('NAS local performance report validates configuration and rejects incomplete or changed query measurements',async()=>{
 for(const config of [{port:0},{port:65536},{pid:0},{samples:1},{samples:41}])await assert.rejects(runLocalApiBenchmark({user:'x',password:'y',...config}),/INVALID_LOCAL_CONFIG/);
 await assert.rejects(runLocalApiBenchmark(),/LOCAL_BASIC_AUTH_REQUIRED/);
 await assert.rejects(runLocalApiBenchmark({user:'x',password:'y',fetchImpl:async()=>new Response(null,{status:503})}),/LOCAL_HTTP_FAILED/);
 let count=0;await assert.rejects(runLocalApiBenchmark({user:'x',password:'y',fetchImpl:async()=>Response.json({performance:{queryCount:++count}})}),/LOCAL_QUERY_COUNT_CHANGED/);
});
