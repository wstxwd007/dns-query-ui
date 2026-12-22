import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { performance } from "node:perf_hooks";
import { DuckLogStore } from "../duck-log-store.mjs";
if (!process.env.INGEST_TOKEN) throw new Error("请通过环境变量 INGEST_TOKEN 提供采集 Token");
const { createAppServer, statisticsExclusionFilter } = await import(process.env.DASHBOARD_BENCH_SERVER
  ? pathToFileURL(path.resolve(process.env.DASHBOARD_BENCH_SERVER)).href : "../server.mjs");

// Isolated fixture only. Never point this script at a live /data directory.
let advanceClock;
if (process.env.DASHBOARD_BENCH_NOW) {
  let fixed = Date.parse(process.env.DASHBOARD_BENCH_NOW);
  advanceClock = ms => { fixed = ms; };
  if (!Number.isFinite(fixed)) throw new Error("Invalid DASHBOARD_BENCH_NOW");
  const NativeDate = Date;
  const origin = NativeDate.now();
  globalThis.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [fixed])); }
    // Keep query bounds identical while the real 10s response cache expires.
    static now() { return ["repeat", "append"].includes(process.argv[3]) ? fixed + (NativeDate.now() - origin) : fixed; }
  };
}
const root = path.resolve(process.argv[2] || "./.dashboard-benchmark");
const databasePath = path.join(root, "hot.duckdb");
const archiveDirectory = path.join(root, "archive");
const mode = process.argv[3] || "measure";
if (mode === "seed" || mode === "seed-hot") {
  if (existsSync(databasePath)) throw new Error("Fixture already exists; choose a fresh directory");
  mkdirSync(root, { recursive: true });
  const store = new DuckLogStore({ databasePath, archiveDirectory });
  await store.init();
  const day = new Date();
  day.setUTCHours(0, 0, 0, 0);
  const rowsPerDay = Number(process.env.DASHBOARD_BENCH_ROWS_PER_DAY || 20000);
  if (!Number.isInteger(rowsPerDay) || rowsPerDay < 1 || rowsPerDay > 1000000) throw new Error("Invalid benchmark rows/day");
  const ages = process.env.DASHBOARD_BENCH_LARGE === "1"
    ? [350, 200, 29, 9, 8, 7, 5, 4, 2, 0]
    : [350, 200, 29, 7, 2, 0];
  for (const age of ages) {
    const start = new Date(day.getTime() - age * 86400000).toISOString().slice(0, 10);
    await store.connection.run(`
      INSERT INTO dns_logs
      SELECT md5(CAST(i AS VARCHAR) || '-' || ?),
        strftime(CAST(? AS TIMESTAMP) + (i % 86400) * INTERVAL 1 SECOND, '%Y-%m-%dT%H:%M:%S')
          || '.' || lpad(CAST(floor(i / 86400) AS INTEGER)::VARCHAR, 3, '0') || 'Z',
        '10.0.0.' || CAST(i % 80 AS VARCHAR), 'Udp',
        CASE WHEN i % 13 = 0 THEN 'Blocked' WHEN i % 3 = 0 THEN 'Cached' ELSE 'Recursive' END,
        CAST(i % 2500 AS DOUBLE), CASE WHEN i % 37 = 0 THEN 'ServerFailure' ELSE 'NoError' END,
        'host' || CAST(i % 3000 AS VARCHAR) || '.example.test', 'A', 'IN', '', 'normal', '{}',
        strftime(now(), '%Y-%m-%dT%H:%M:%S.000Z')
      FROM range(${rowsPerDay}) t(i)
    `, [start, start]);
    if (age >= 7 && mode === "seed") await store.archiveDay(start);
  }
  await store.close();
  console.log(JSON.stringify({ seeded: root, rows: rowsPerDay * ages.length, archives: mode === "seed" ? ages.filter(age => age >= 7).length : 0 }));
} else {
  await benchmark();
}

async function benchmark() {
  const launch = performance.now();
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: databasePath, archiveDirectory, learningEnabled: false, annualPreparation:false });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const phases = [];
  let sqlIndex = 0;
  let activeRange = "";
  const explainRead = app.logs.all.bind(app.logs);
  const classify = (sql) => /WITH (?:buckets\(|events AS \()/.test(sql) ? "trend" : /WITH enriched/.test(sql) ? "incidents" : /GROUP BY value/.test(sql) ? /client_ip AS value/.test(sql) ? "topClients" : /AND response_type = 'Blocked'/.test(sql) ? "topBlocked" : "topDomains" : /GROUP BY response_type/.test(sql) ? "responseTypes" : /GROUP BY minute/.test(sql) ? "slowPeak" : /ORDER BY timestamp DESC/.test(sql) ? "recent" : /COUNT\(\*\) AS total/.test(sql) ? "summary" : "other";
  const explain = async (sql, params, scope, phase) => {
    if (mode !== "explain" || phase.stage === "other") return;
    const rows = await explainRead(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, params, scope);
    const plan = JSON.parse(rows[0].explain_value);
    const scans = [];
    const visit = (node) => {
      if (node.operator_type === "TABLE_SCAN") scans.push({ ...node.extra_info,
        reportedRowsScanned: node.operator_rows_scanned, outputRows: node.operator_cardinality });
      for (const child of node.children || []) visit(child);
    };
    visit(plan);
    phase.scan = { reportedRowsScanned: plan.cumulative_rows_scanned, scans };
    writeFileSync(path.join(root, `explain-${activeRange}-${phase.stage}.json`), JSON.stringify(plan, null, 2));
  };
  for (const method of ["get", "all"]) {
    const original = app.logs[method].bind(app.logs);
    app.logs[method] = async (sql, params, scope) => {
      const index = ++sqlIndex;
      const start = performance.now();
      try {
        const result = await original(sql, params, scope);
        phases.push({ index, ms: +(performance.now() - start).toFixed(1), rows: Array.isArray(result) ? result.length : result ? 1 : 0,
          stage: scope?.snapshotPlan?.type || classify(sql) });
        await explain(sql, params, scope, phases.at(-1));
        return result;
      } catch (error) { phases.push({ index, error: error.message }); throw error; }
    };
  }
  const originalTimed = app.logs.queryTimed.bind(app.logs);
  app.logs.queryTimed = async (method, sql, params, scope) => {
    const index = ++sqlIndex;
    const start = performance.now();
    const result = await originalTimed(method, sql, params, scope);
    const elapsed = scope?.batch
      ? result.timing.executionMs + result.timing.queueMs + result.timing.repairMs
      : +(performance.now() - start).toFixed(1);
    phases.push({ index, ms:elapsed, ...result.timing,
      rows: Array.isArray(result.result) ? result.result.length : result.result ? 1 : 0, stage: scope?.snapshotPlan?.type || classify(sql) });
    await explain(sql, params, scope, phases.at(-1));
    return result;
  };
  const base = `http://127.0.0.1:${app.address().port}`;
  const addExclusions = async () => {
    for (const [type, value] of [["domain", "host17.example.test"], ["raw_qname_exact", "host18.example.test"], ["client", "10.0.0.2"], ["qtype", "AAAA"], ["diagnostic", "blocked"]]) {
      const response = await fetch(`${base}/api/stat-exclusions`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ type, value }) });
      if (!response.ok) throw new Error(`Exclusion rejected: ${type} ${response.status}`);
    }
  };
  if (mode === "annual-stream") {
    process.env.DASHBOARD_PROFILE = "1";
    // Use a disposable seed-hot copy. Every read overlaps an HTTP ingest.
    // The known fixture counts and the worker enqueue order give an exact
    // reference, including writes accepted before versus during the read.
    if (!advanceClock || !process.env.DASHBOARD_BENCH_EXCLUSIONS) throw Error("Set clock and exclusions");
    try {
      await app.logs.ready;
      await app.startupPreparation;
      const initial = Date.now();
      const iso = value => new Date(value).toISOString();
      const first = Math.ceil((initial+15000)/300000)*300000;
      const times = Array.from({length:4},(_,i) => [-12,1,12,24,40,55,80,125,200,260]
        .map(s => first + i*300000 + s*1000)).flat();
      const from = iso(initial);
      const until = iso(times.at(-1)+60000);
      const size = await app.logs.get("SELECT count(*) AS n FROM all_logs");
      assert.equal(size.n,10000000,"Use a fresh synthetic ten-million-row fixture");
      await addExclusions();
      const filter = statisticsExclusionFilter(app.database);
      const before = await app.logs.get(`SELECT count(*) AS n, count(*) FILTER(WHERE ${filter.where}) AS included
        FROM all_logs WHERE timestamp < ?`,[...filter.params,from]);
      const existing = await app.logs.all(`SELECT substr(timestamp,1,19) AS second, count(*) AS n,
        count(*) FILTER(WHERE ${filter.where}) AS included FROM all_logs
        WHERE timestamp >= ? AND timestamp < ? GROUP BY second`,[...filter.params,from,until]);
      const rawAt = ms => existing.filter(r => r.second < iso(ms).slice(0,19))
        .reduce((v,r) => ({n:v.n+r.n,included:v.included+r.included}),before);
      const prep = performance.now();
      assert.equal(await app.prepareAnnualDashboard(),true);
      console.log(JSON.stringify({initialRows:size.n,prepMs:Math.round(performance.now()-prep)}));
      const results = [], writes = [];
      let inserted = 0;
      const write = async (ms, delay) => {
        const events = Array.from({length:16},(_,i)=>{
          const timestamp = iso(ms-delay+i);
          const log = {timestamp,clientIp:"192.0.2.34",protocol:"Udp",responseType:i%4?"Recursive":"Authoritative",
            responseCode:"NoError",responseRtt:i%3?55:2200,question:{questionName:"stream"+i+".example.test",questionType:"A",questionClass:"IN"},answers:[]};
          return {Timestamp:timestamp,RenderedMessage:JSON.stringify(log),Properties:{}};
        });
        const t = performance.now();
        const response = await fetch(base+"/api/ingest",{method:"POST",headers:{
          "content-type":"application/json",authorization:"Bearer "+process.env.INGEST_TOKEN
        },body:JSON.stringify({events:[...events,events[0]]})});
        const payload = await response.json();
        assert.equal(response.status,200);
        assert.equal(payload.accepted,events.length);
        assert.equal(payload.duplicates,1);
        writes.push(+(performance.now()-t).toFixed(1));
        inserted += payload.accepted;
      };
      const call = app.logs.call.bind(app.logs);
      let inFlight, lastArgs;
      app.logs.call = (method,...args) => {
        const read = call(method,...args);
        if (method === "annualDashboard") {
          lastArgs = args;
          inFlight = write(Date.now(),750).catch(e=>e);
        }
        return read;
      };
      for (const now of times) {
        advanceClock(now);
        const offset = (now%300000)/1000;
        // +12 and +24 deliver the previous bucket after its boundary.
        // Also exercise a one-hour delayed batch while the writer is live.
        const delay = offset === 12 || offset === 24 ? (offset+(offset===12?2:4))*1000 :
          offset === 125 ? 3605000 : 8500;
        await write(now,delay);
        const expected = rawAt(now);
        const committed = inserted;
        phases.length = 0;
        inFlight = null;
        const t = performance.now();
        const response = await fetch(base+"/api/dashboard?range=1y");
        const d = await response.json();
        const ms = +(performance.now()-t).toFixed(1);
        assert.equal(response.status,200);
        assert.equal(response.headers.get("x-dns-cache"),"MISS");
        assert.ok(inFlight);
        const error = await inFlight;
        if (error) throw error;
        assert.equal(d.summary.total,expected.included+committed);
        assert.equal(d.summary.total+d.summary.excluded,expected.n+committed);
        assert.equal(d.series.reduce((n,x)=>n+x.total,0),d.summary.total);
        assert.equal(d.responseTypes.reduce((n,x)=>n+x.count,0),d.summary.total);
        const summary = phases.find(p=>p.stage === "summary");
        assert.equal(summary.lateRepair, offset === 125);
        assert.ok(phases.every(p=>!p.rawRetry && p.liveStage === "annual"));
        const sample = {at:iso(now),offset,ms,cache:"MISS",delay,committed,total:d.summary.total,phases:[...phases]};
        console.log(JSON.stringify({offset,ms,delay,committed,total:d.summary.total}));
        results.push(sample);
        if (offset === 40) assert.equal(await app.prepareAnnualDashboard(),true);
      }
      assert.equal((await app.logs.get("SELECT count(*) AS n FROM all_logs")).n,size.n+inserted);
      // Compare the last fully committed state at the same time bounds.
      // The independent raw scan is intentionally outside the latency samples.
      const fast = await call("annualDashboard",...lastArgs);
      const raw = await call("annualDashboard",...lastArgs,true);
      for (const type of ["trend","incidents","rawTotal"]) assert.deepEqual(fast[type].result,raw[type].result,type);
      const byValue = rows => [...rows].sort((a,b)=>a.value.localeCompare(b.value));
      assert.deepEqual(byValue(fast.responseTypes.result),byValue(raw.responseTypes.result));
      const hashes = rows => rows.map(row=>row.event_hash);
      assert.deepEqual(hashes(fast.recent.result),hashes(raw.recent.result));
      const normalize = ({_liveRanks,...summary}) => ({
        summary, ranks:[..._liveRanks].sort((a,b)=>a.kind.localeCompare(b.kind)||a.value.localeCompare(b.value))
      });
      assert.deepEqual(normalize(fast.summary.result),normalize(raw.summary.result));
      const report = {inserted,duplicates:writes.length,writes,results,rawVerified:true};
      writeFileSync(path.join(root,"results-annual-stream.json"),JSON.stringify(report,null,2));
      console.log(JSON.stringify({inserted,duplicates:writes.length,reads:results.length,
        max:Math.max(...results.map(x=>x.ms)),under500:results.filter(x=>x.ms<=500).length}));
    } finally {
      await new Promise(resolve=>app.close(resolve));
      await app.closeStorage();
    }
    return;
  }
  if (mode === "annual") {
    const rolling = process.env.DASHBOARD_BENCH_ROLLING === "1";
    if (process.env.DASHBOARD_BENCH_RESTORE === "1") process.env.DASHBOARD_PROFILE = "1";
    if (!advanceClock) throw Error("Set DASHBOARD_BENCH_NOW to a fixed time");
    const results = [];
    try {
      await app.logs.ready;
      await app.startupPreparation;
      if (process.env.DASHBOARD_BENCH_EXCLUSIONS === "1") await addExclusions();
      const start = Date.now();
      const prep = performance.now();
      const restore = process.env.DASHBOARD_BENCH_RESTORE === "1";
      const prepared = !restore && (await app.prepareAnnualDashboard?.() ?? false);
      console.log(JSON.stringify({prepared, preparationMs:Math.round(performance.now()-prep)}));
      // Exercise both sides of four five-minute boundaries. Simulate the
      // background tick only after the first foreground read of each interval.
      const first = 301 - Math.floor(start / 1000) % 300;
      const steps = rolling ? [0, ...Array.from({length:4}, (_, i) =>
        [-16, 0, 16, 60, 120, 220].map(offset => first + i * 300 + offset)).flat()
        .filter(seconds => seconds > 10)] : [0, 16, 32, 61, 181];
      let previous = start;
      for (const seconds of steps) {
        advanceClock(start + seconds * 1000);
        phases.length = 0;
        const t = performance.now();
        const r = await fetch(base + "/api/dashboard?range=1y");
        const data = await r.json();
        const ms = +(performance.now()-t).toFixed(1);
        if (!r.ok || r.headers.get("x-dns-cache") !== "MISS") throw Error("Expected annual MISS");
        if (restore && !phases.some(p => p.stage === "summary" && p.annualRestored)) {
          throw Error("Expected a restored annual prefix");
        }
        assert.equal(data.series.reduce((sum,row) => sum + row.total,0),data.summary.total);
        assert.equal(data.responseTypes.reduce((sum,row) => sum + row.count,0),data.summary.total);
        results.push({ms, cache:r.headers.get("x-dns-cache"), phases:[...phases], data});
        if (rolling && Math.floor(Date.now()/300000) > Math.floor(previous/300000)) {
          const began = performance.now();
          if (!await app.prepareAnnualDashboard()) throw Error("Annual preparation failed");
          console.log(JSON.stringify({advanceMs:Math.round(performance.now()-began)}));
        }
        previous = Date.now();
        console.log(JSON.stringify({seconds, ms, total:data.summary.total,
          timing:phases.map(p=>[p.stage,p.ms,p.liveStage])}));
      }
      writeFileSync(path.join(root, "results-annual.json"), JSON.stringify(results));
    } finally {
      await new Promise(resolve => app.close(resolve));
      await app.closeStorage();
    }
    return;
  }
  if (mode === "handover" || mode === "immediate") {
    const results = {};
    const elapsed = () => +(performance.now() - launch).toFixed(1);
    const measure = async label => {
      phases.length = 0;
      const started = performance.now();
      const res = await fetch(base + "/api/dashboard?range=24h");
      const data = await res.json();
      if (!res.ok || res.headers.get("x-dns-cache") !== "MISS") throw Error("Expected an uncached dashboard");
      const ms = +(performance.now() - started).toFixed(1);
      results[label] = {ms, phases:[...phases], data};
      console.log(JSON.stringify({label, ms, sinceLaunch:elapsed(), phases}));
    };
    try {
      if (!advanceClock) throw Error("Set DASHBOARD_BENCH_NOW to a fixed time before minute 58");
      if (mode === "immediate") await measure("immediate");
      else {
        await app.logs.ready;
        const storageMs = elapsed();
        const prepared = await app.startupPreparation;
        console.log(JSON.stringify({storageMs, prepared, readyMs:elapsed()}));
        await measure("first");
        const boundary = (Math.floor(Date.now() / 3600000) + 1) * 3600000;
        advanceClock(boundary - 90000);
        const before = performance.now();
        const next = process.env.DASHBOARD_INCREMENTAL !== "0" && await app.prepareNextDashboard();
        console.log(JSON.stringify({next, preparationMs: +(performance.now() - before).toFixed(1)}));
        advanceClock(boundary - 2000);
        await measure("before");
        advanceClock(boundary + 1000);
        await measure("after");
      }
      writeFileSync(path.join(root, `results-${mode}.json`), JSON.stringify(results));
    } finally {
      await new Promise(resolve => app.close(resolve));
      await app.closeStorage();
    }
    return;
  }
  for (let attempt = 0; attempt < 3000; attempt += 1) {
    const state = await (await fetch(`${base}/api/settings`)).json();
    if (!["pending", "running"].includes(state.maintenance?.status)) break;
    if (attempt === 2999) throw new Error("Startup maintenance did not complete");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  if (mode === "fairness") {
    const beforeRows = Number((await app.logs.get("SELECT COUNT(*) AS total FROM all_logs")).total);
    const ingestTimings = [];
    app.logs.ingest = async (entries) => {
      await app.logs.ready;
      const id = app.logs.nextId++;
      const { result, timing } = await new Promise((resolve, reject) => {
        app.logs.pending.set(id, { resolve, reject, timed: true });
        app.logs.worker.postMessage({ id, method: "ingest", args: [entries], timed: true });
      });
      ingestTimings.push(timing);
      return result;
    };
    let peakRss = process.memoryUsage().rss;
    const sampleMemory = setInterval(() => { peakRss = Math.max(peakRss, process.memoryUsage().rss); }, 25);
    const cpuBefore = process.cpuUsage();
    const dashboard = fetch(`${base}/api/dashboard?range=1y`);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const healthzStart = performance.now();
    const healthzDuring = await (await fetch(`${base}/healthz`)).json();
    const healthzDuringMs = +(performance.now() - healthzStart).toFixed(1);
    const latencies = [];
    let accepted = 0;
    let duplicates = 0;
    let firstTimestamp = "";
    for (let index = 0; index < 21; index += 1) {
      const timestamp = new Date().toISOString();
      const value = { timestamp, clientIp: "10.0.0.8", protocol: "Udp", responseType: "Recursive",
        responseCode: "NoError", responseRtt: 18,
        question: { questionName: `fairness-${index === 20 ? 0 : index}.example.test`, questionType: "A", questionClass: "IN" }, answers: [] };
      if (index === 20) value.timestamp = firstTimestamp;
      if (index === 0) firstTimestamp = timestamp;
      const start = performance.now();
      const response = await fetch(`${base}/api/ingest`, { method: "POST", headers: {
        "content-type": "application/json", authorization: `Bearer ${process.env.INGEST_TOKEN || ""}`
      }, body: JSON.stringify({ events: [{ Timestamp: value.timestamp, RenderedMessage: JSON.stringify(value), Properties: {} }] }) });
      const body = await response.json();
      if (!response.ok) throw new Error(JSON.stringify(body));
      latencies.push(performance.now() - start);
      accepted += body.accepted;
      duplicates += body.duplicates;
    }
    const dashboardResponse = await dashboard;
    if (!dashboardResponse.ok) throw new Error(`Dashboard HTTP ${dashboardResponse.status}`);
    clearInterval(sampleMemory);
    const afterRows = Number((await app.logs.get("SELECT COUNT(*) AS total FROM all_logs")).total);
    if (afterRows - beforeRows !== accepted) throw new Error("Persisted ingest count mismatch");
    const healthResponse = await fetch(`${base}/api/health`);
    const health = await healthResponse.json();
    const healthz = await (await fetch(`${base}/healthz`)).json();
    const cpu = process.cpuUsage(cpuBefore);
    latencies.sort((a, b) => a - b);
    console.log(JSON.stringify({ kind: "fairness", ingestP95Ms: +latencies[Math.ceil(latencies.length * .95) - 1].toFixed(1),
      maxMs: +latencies.at(-1).toFixed(1), accepted, duplicates, dropped: 21 - accepted - duplicates,
      sent: 21, maxWorkerQueueMs: Math.max(...ingestTimings.map((item) => item.queueMs)),
      maxReadQueueMs: Math.max(0, ...phases.map((item) => item.queueMs || 0)), persistedIncrease: afterRows - beforeRows,
      maxWorkerExecutionMs: Math.max(...ingestTimings.map((item) => item.executionMs)),
      health: health.status, healthz: healthz.status, healthzDuring: healthzDuring.status, healthzDuringMs,
      archive: health.archive, dashboardStatus: dashboardResponse.status,
      cpuMs: Math.round((cpu.user + cpu.system) / 1000), peakRssBytes: peakRss }));
    await new Promise((resolve) => app.close(resolve));
    await app.closeStorage();
    process.exit(0);
  }
  const output = {};
  if (mode === "exclusion") await addExclusions();
  const ranges = process.env.DASHBOARD_BENCH_LARGE === "1" ? ["24h"] : ["1h", "24h", "7d", "30d", "1y", "custom"];
  const repeated = mode === "repeat" || mode === "append";
  let added = 0;
  const requests = repeated ? Array(5).fill("24h") : ranges.flatMap(range => [range, range]);
  for (const [iteration, range] of requests.entries()) {
    if (mode === "append" && iteration) {
      // Isolated synthetic fixtures only. Keep query bounds fixed and deliver
      // previously unseen events in order, including severe events.
      for (let batch = 0; batch < 4; batch++) {
        await new Promise(resolve => setTimeout(resolve, 2525));
        const events = Array.from({length: 32}, (_, i) => {
          const timestamp = new Date(new Date().getTime() - 20000 + added + i).toISOString();
          const log = {timestamp, clientIp:"10.0.0.12", protocol:"Udp", responseType:"Recursive",
            responseCode:"NoError", responseRtt:i % 2 ? 2100 : 12,
            question:{questionName:"incremental.example.test", questionType:"A", questionClass:"IN"}, answers:[]};
          return {Timestamp:timestamp, RenderedMessage:JSON.stringify(log), Properties:{}};
        });
        const r = await fetch(base + "/api/ingest", {method:"POST", headers:{
          "content-type":"application/json", authorization:`Bearer ${process.env.INGEST_TOKEN}`
        }, body: JSON.stringify({events})});
        if (!r.ok || (await r.json()).accepted !== events.length) throw new Error("Expected a fresh fixture and accepted batch");
        added += events.length;
      }
    } else if (repeated && iteration) await new Promise(resolve => setTimeout(resolve, 10100));
    activeRange = range;
    phases.length = 0;
    const cpuBefore = process.cpuUsage();
    let peakRssBytes = process.memoryUsage().rss;
    const sampleMemory = setInterval(() => { peakRssBytes = Math.max(peakRssBytes, process.memoryUsage().rss); }, 25);
    const start = performance.now();
    const query = range === "custom"
      ? "range=custom&from=2026-09-08T15%3A57%3A13.000Z&to=2026-10-13T02%3A47%3A41.000Z"
      : `range=${range}`;
    const response = await fetch(`${base}/api/dashboard?${query}`);
    const data = await response.json();
    clearInterval(sampleMemory);
    const cpu = process.cpuUsage(cpuBefore);
    if (!response.ok) throw new Error(JSON.stringify(data));
    const result = { ms: +(performance.now() - start).toFixed(1), cache: response.headers.get("x-dns-cache"), phases: [...phases],
      cpuMs: Math.round((cpu.user + cpu.system) / 1000), peakRssBytes, data };
    if (repeated && (result.cache !== "MISS" || !result.phases.length)) {
      throw new Error("Expected a fresh Dashboard calculation");
    }
    if (mode === "append" && iteration) {
      if (data.summary.total !== output[range].data.summary.total + added) throw new Error("Missing committed rows");
      const bounds = new URLSearchParams({range:"custom", from:data.range.start, to:data.range.end});
      const raw = await fetch(base + "/api/dashboard?" + bounds);
      if (!raw.ok || raw.headers.get("x-dns-cache") !== "MISS") throw new Error("Expected fresh raw reference");
      const reference = await raw.json();
      for (const field of ["summary", "topClients", "topDomains", "topBlocked"]) {
        assert.deepEqual(data[field], reference[field], "Raw comparison failed: " + field);
      }
      assert.deepEqual(data.diagnostics.slowInsights, reference.diagnostics.slowInsights);
    }
    output[repeated && iteration ? `${range}-miss-${iteration + 1}` : output[range] ? `${range}-warm` : range] = result;
    console.log(JSON.stringify({ range, ms: result.ms, cache: result.cache, phases: result.phases }));
  }
  writeFileSync(path.join(root, `results-${mode}.json`), JSON.stringify(output));
  await new Promise((resolve) => app.close(resolve));
  await app.closeStorage();
}
