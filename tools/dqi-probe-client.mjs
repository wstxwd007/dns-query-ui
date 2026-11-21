// Local container client: private CSVs only, atomic publication, never /data.
import { chmodSync, realpathSync, writeFileSync, renameSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { validateAggregate } from '../dqi-coverage-export.mjs';
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const csvEscape = value => /[,\r\n"]/.test(value) ? '"' + value.replaceAll('"','""') + '"' : value;
const fail = () => { throw new Error('DQI_PRIVATE_EXPORT_FAILED'); };
export function publishPrivate(payload, output) {
  if (payload?.version !== 'v4.11.26' || payload.candidate !== 'dqi-coverage-r1-isolated-only' || payload?.format !== 'dqi-qnap-aggregate-v2' || payload.complete !== true || payload.cap !== 50000
      || !payload.resources?.isolated_only || !payload.window || !Object.values(payload.window).every(x=>ISO.test(x))) fail();
  const { rows, totals } = validateAggregate(payload.rows);
  if (JSON.stringify(totals) !== JSON.stringify(payload.totals)) fail();
  if (!Number.isSafeInteger(payload.exclusions?.activeRules) || payload.exclusions.activeRules < 0
      || !/^[a-f0-9]{64}$/.test(payload.exclusions.sql_sha256)) fail();
  const resourceKeys=['worker_pending_peak','worker_pending_peak_sampled','rss_before','rss_peak_sampled','timeout_ms'];
  if(resourceKeys.some(k=>!Number.isSafeInteger(payload.resources[k])||payload.resources[k]<0) || !Number.isSafeInteger(payload.elapsed_ms)||payload.elapsed_ms<0)fail();
  const resources={isolated_only:true,...Object.fromEntries(resourceKeys.map(k=>[k,payload.resources[k]]))};
  const times=payload.window;
  if (Date.parse(times.end)-Date.parse(times.start24)!==86400000 || Date.parse(times.end)-Date.parse(times.start7)!==604800000) fail();
  if (path.resolve(output)!==output || !/^\/tmp\/dqi-coverage-private-[A-Za-z0-9_-]+$/.test(output)
      || existsSync(output) || realpathSync('/tmp')!=='/tmp') fail();
  process.umask(0o077);
  const stage=mkdtempSync('/tmp/dqi-coverage-stage-');
  try {
    const csvFiles={}, hashes={};
    for(const period of ['24h','7d']) for(const scope of ['raw','included']) {
      const key=scope+'_'+period;
      let sum=0;const lines=['normalized_domain,query_count'];
      for(const row of rows) if(row[key]) {
        sum+=row[key];if(!Number.isSafeInteger(sum))fail();
        lines.push(csvEscape(row.normalized_domain)+','+row[key]);
      }
      if(sum!==totals[key])fail();
      const name=`domains-${period}-${scope}.csv`,text=lines.join('\n')+'\n';
      writeFileSync(path.join(stage,name),text,{mode:0o600,flag:'wx'});
      csvFiles[name]=Buffer.byteLength(text);hashes[name]=createHash('sha256').update(text).digest('hex');
    }
    const metadata={format:payload.format,version:'v4.11.26',candidate:'dqi-coverage-r1-isolated-only',
      complete:true,window:times,exclusions:{activeRules:payload.exclusions.activeRules,applied:true,sql_sha256:payload.exclusions.sql_sha256},
      distinct_domains:rows.length,totals,elapsed_ms:payload.elapsed_ms,
      resources,csv_bytes:csvFiles,csv_sha256:hashes,
      boundary:'UTC [start,end); normalized SQL group lower(trim(qname)); no sample/truncation; invalid names retained',
      note:'Private CSVs stay on QNAP; query counts are not actual=total-blocked.'};
    writeFileSync(path.join(stage,'scope-report.json'),JSON.stringify(metadata,null,2)+'\n',{mode:0o600,flag:'wx'});
    for (const name of [...Object.keys(csvFiles),'scope-report.json']) chmodSync(path.join(stage,name),0o400);
    // Rename a complete new directory; no partially completed dataset is exposed.
    renameSync(stage,output);
    return {complete:true,raw24h:totals.raw_24h,raw7d:totals.raw_7d,
      included24h:totals.included_24h,included7d:totals.included_7d,
      exclusionRules:metadata.exclusions.activeRules,private_csv_written:true};
  } catch { rmSync(stage,{recursive:true,force:true});fail(); }
}
export async function runClient(env=process.env) {
  if (env.DQI_COVERAGE_PROBE!=='1' || env.DQI_COVERAGE_CANDIDATE!=='isolated-v1'
      || !env.APP_USER || !env.APP_PASSWORD || !env.DQI_COVERAGE_TOKEN || env.DQI_COVERAGE_TOKEN.length<32) fail();
  const port=Number(env.PORT||80);if(!Number.isInteger(port)||port<1||port>65535)fail();
  const out=env.DQI_PROBE_OUT;
  if(!out)fail();
  const headers={authorization:'Basic '+Buffer.from(env.APP_USER+':'+env.APP_PASSWORD).toString('base64'),
    'x-dqi-probe-token':env.DQI_COVERAGE_TOKEN};
  const response=await fetch(`http://127.0.0.1:${port}/api/internal/dqi-coverage`,{method:'POST',headers,signal:AbortSignal.timeout(35000)});
  if(!response.ok)throw new Error('DQI_HTTP_'+response.status);
  const chunks=[];let bytes=0;
  for await(const chunk of response.body) { bytes+=chunk.length;if(bytes>80*1024*1024)fail();chunks.push(chunk); }
  return publishPrivate(JSON.parse(Buffer.concat(chunks).toString('utf8')),out);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await runClient())); }
  catch(error) { console.error(/^DQI_HTTP_\d{3}$/.test(error?.message||'')?error.message:'DQI_PRIVATE_EXPORT_FAILED');process.exitCode=1; }
}
