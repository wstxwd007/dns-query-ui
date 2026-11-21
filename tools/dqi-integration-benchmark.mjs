// Anonymous local HTTP timings. Response bodies are discarded after extracting counts.
import {pathToFileURL} from 'node:url';
export function percentile(values,p){const sorted=[...values].sort((a,b)=>a-b);return +sorted[Math.max(0,Math.ceil(sorted.length*p)-1)].toFixed(3);}
export async function benchmarkIntegration({base,headers,iterations=10,observe=()=>null}){
  const url=new URL(base);if(!['127.0.0.1','[::1]'].includes(url.hostname)||url.protocol!=='http:'||!Number.isInteger(iterations)||iterations<5||iterations>50)throw Error('DQI_BENCHMARK_REFUSED');
  async function request(endpoint,options={}){const r=await fetch(base+endpoint,{headers,signal:AbortSignal.timeout(35000),...options});if(!r.ok)throw Error('DQI_HTTP_'+r.status);return r;}
  async function control(action,profile){await(await request('/api/internal/dqi-intelligence',{method:'POST',body:JSON.stringify({action,...(profile?{profile}:{})})})).arrayBuffer();}
  const phases={};
  try{
    for(const profile of [null,'cn-priority','full']){
      if(profile)await control('enable',profile);else await control('disable');
      const results={};
      for(const window of ['6h','24h','3d','7d']){
        const cold=[],warm=[],overlay=[],resources=[],cache={MISS:0,HIT:0};let queryCount=0;
        for(let n=0;n<iterations;n++){
          for(const refresh of [true,false]){
            const started=performance.now();const r=await request('/api/behavior?window='+window+(refresh?'&refresh=1':''));const value=await r.json();
            (refresh?cold:warm).push(performance.now()-started);queryCount=value.performance?.queryCount;
            const hit=r.headers.get('x-dns-behavior-cache');cache[hit]=(cache[hit]||0)+1;
            if(profile&&value.dqiOverlay?.status!=='ok')throw Error('DQI_OVERLAY_UNAVAILABLE');
            if(refresh&&profile)overlay.push(value.dqiOverlay.elapsedMs);
            const resource=observe();if(resource)resources.push(resource);
          }
        }
        results[window]={requests:iterations*2,queryCount,cache,cold_http_ms:{p50:percentile(cold,.5),p95:percentile(cold,.95)},warm_http_ms:{p50:percentile(warm,.5),p95:percentile(warm,.95)},
          ...(overlay.length?{overlay_ms:{p50:percentile(overlay,.5),p95:percentile(overlay,.95)}}:{}),
          ...(resources.length?{rss_peak_sampled:Math.max(...resources.map(r=>r.rss)),worker_pending_peak_sampled:Math.max(...resources.map(r=>r.pending))}:{})};
      }
      phases[profile||'off']=results;
    }
    const html=await(await request('/')).text();const js=html.match(/src="(\/assets\/[^\"]+\.js[^\"]*)"/)?.[1];let asset=null;
    if(js){const start=performance.now();const data=await(await request(js)).arrayBuffer();asset={bytes:data.byteLength,elapsed_ms:+(performance.now()-start).toFixed(3)};}
    return {format:'dqi-integration-isolated-benchmark-v1',isolated_only:true,iterations,phases,frontend_asset_fetch:asset,
      limitations:'Same v4.11.27 off/on, sequential HTTP requests; cache/refresh separated. Not an unmodified-v4.11.26, browser-render or production performance acceptance.'};
  }finally{await control('disable');}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{
  if(process.env.DQI_COVERAGE_CANDIDATE!=='isolated-v1'||process.env.DQI_ISOLATED_TEST!=='1'||!process.env.APP_USER||!process.env.APP_PASSWORD)throw Error();
  console.log(JSON.stringify(await benchmarkIntegration({base:'http://127.0.0.1:'+(process.env.PORT||80),headers:{authorization:'Basic '+Buffer.from(process.env.APP_USER+':'+process.env.APP_PASSWORD).toString('base64'),'x-dqi-probe-token':process.env.DQI_COVERAGE_TOKEN,'content-type':'application/json'}}),null,2));
}catch{console.error('DQI_ISOLATED_BENCHMARK_FAILED');process.exitCode=1;}}
