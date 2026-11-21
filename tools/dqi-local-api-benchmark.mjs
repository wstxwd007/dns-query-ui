// NAS-container local, read-only. Output contains timings/counts only; never DNS/IP/device fields.
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const percentile=(x,p)=>x.length?[...x].sort((a,b)=>a-b)[Math.ceil(x.length*p)-1]:null;
const summary=x=>({samples:x.length,p50:percentile(x,.5),p95:percentile(x,.95)});
export async function runLocalApiBenchmark({port=80,pid=1,user,password,samples=10,fetchImpl=fetch}={}){
 if(!Number.isInteger(port)||port<1||port>65535||!Number.isSafeInteger(pid)||pid<1||!Number.isInteger(samples)||samples<5||samples>40)throw Error('INVALID_LOCAL_CONFIG');
 if(!user||!password)throw Error('LOCAL_BASIC_AUTH_REQUIRED');
 const auth='Basic '+Buffer.from(user+':'+password).toString('base64'),results={};
 const rss=async()=>{try{return Number((await readFile('/proc/'+pid+'/status','utf8')).match(/^VmRSS:\s+(\d+)/m)?.[1])*1024||null;}catch{return null;}};
 for(const window of['6h','24h','3d','7d']){
  const refresh=[],reuseHit=[],reuseMiss=[],reuseUnknown=[],memory=[],records=[];let queryCount=null,overlayStatus='off';
  for(let i=0;i<samples;i++)for(const bypass of[true,false]){
   const start=performance.now(),r=await fetchImpl('http://127.0.0.1:'+port+'/api/behavior?window='+window+(bypass?'&refresh=1':''),{headers:{authorization:auth},redirect:'error',signal:AbortSignal.timeout(30000)});
   if(!r.ok)throw Error('LOCAL_HTTP_FAILED');const body=await r.json(),elapsed=performance.now()-start;
   const count=body.performance?.queryCount??null,cache=r.headers.get('x-dns-behavior-cache')||'unknown',overlay=body.dqiOverlay?.status||'off';
   if(queryCount!==null&&count!==queryCount)throw Error('LOCAL_QUERY_COUNT_CHANGED');queryCount=count;overlayStatus=overlay;
   // A subsequent request is not automatically a cache HIT. Retain MISS/unknown separately.
   (bypass?refresh:cache==='HIT'?reuseHit:cache==='MISS'?reuseMiss:reuseUnknown).push(elapsed);
   records.push({requested:bypass?'refresh':'reuse',cache,elapsed_ms:elapsed,queryCount:count,overlayStatus:overlay});
   const sampled=await rss();if(sampled)memory.push(sampled);
  }
  results[window]={requests:records.length,queryCount,overlayStatus,refresh_ms:summary(refresh),reuse_hit_ms:summary(reuseHit),reuse_miss_ms:summary(reuseMiss),reuse_unknown_ms:summary(reuseUnknown),server_rss_peak_sampled:memory.length?Math.max(...memory):null,records};
 }
 return {format:'dqi-local-api-performance-v2',generated_at:new Date().toISOString(),node:process.version,results,real_qnap_status:'NOT TESTED until operator confirms NAS environment and signs comparison',limitations:'Refresh bypasses application cache only, not OS cache. HIT/MISS/unknown retained separately; no outlier removal. Sequential local requests, sampled RSS requires the correct server PID. No response domains/client/device fields retained or transmitted.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{console.log(JSON.stringify(await runLocalApiBenchmark({port:Number(process.env.PORT||80),pid:Number(process.env.DQI_SERVER_PID||1),user:process.env.APP_USER,password:process.env.APP_PASSWORD,samples:Number(process.env.DQI_PERFORMANCE_SAMPLES||10)}),null,2));}
 catch(error){console.error(/^LOCAL_[A-Z_]+$|^INVALID_LOCAL_CONFIG$/.test(error?.message||'')?error.message:'LOCAL_API_BENCHMARK_FAILED');process.exitCode=1;}
}
