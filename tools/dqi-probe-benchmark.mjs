// Run only against a local, isolated Candidate. Does not export DNS names.
import { performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
export async function benchmark(base, headers) {
  const u=new URL(base);if(!['127.0.0.1','[::1]'].includes(u.hostname))throw Error('Loopback required');
  async function timed(endpoint,options={}){
    const begin=performance.now();const r=await fetch(base+endpoint,{headers,signal:AbortSignal.timeout(35000),...options});
    // Body intentionally consumed then discarded: never log response contents.
    await r.arrayBuffer();return {status:r.status,elapsed_ms:+(performance.now()-begin).toFixed(2),cache:r.headers.get('x-dns-cache')};
  }
  const endpoints={'dashboard_24h':'/api/dashboard?range=24h','dashboard_7d':'/api/dashboard?range=7d','behavior_24h':'/api/behavior?window=24h'};
  const phase=async()=>{const results={};for(const [k,p]of Object.entries(endpoints))results[k]=await timed(p);return results;};
  const before=await phase();
  const probe=timed('/api/internal/dqi-coverage',{method:'POST'});
  // Cold-query impact is not implied when cache headers indicate HIT.
  const during=await phase();const aggregate=await probe;const after=await phase();
  return {format:'dqi-isolated-http-benchmark-v1',isolated_only:true,before,during,after,probe:aggregate,
    limitations:'Cache status is recorded. Warm cached responses are not a cold-query production performance proof. No production pass/fail claim.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.env.DQI_COVERAGE_CANDIDATE!=='isolated-v1'||!process.env.APP_USER||!process.env.APP_PASSWORD)throw Error();
    console.log(JSON.stringify(await benchmark('http://127.0.0.1:'+(process.env.PORT||80),{
      authorization:'Basic '+Buffer.from(process.env.APP_USER+':'+process.env.APP_PASSWORD).toString('base64'),
      'x-dqi-probe-token':process.env.DQI_COVERAGE_TOKEN||''}),null,2));
  }catch{console.error('DQI_ISOLATED_BENCHMARK_FAILED');process.exitCode=1;}
}
