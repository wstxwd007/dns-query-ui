import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppServer } from "../server.mjs";
import { LiveWindow } from "../live-window.mjs";
import { DuckLogStore } from "../duck-log-store.mjs";

const entry = (timestamp, domain, responseType = "Recursive", responseCode = "NoError") => ({
  timestamp, clientIp: "10.0.0.2", protocol: "Udp", responseType, responseCode,
  responseRtt: responseCode === "NoError" ? 20 : 2000,
  question: { questionName: domain, questionType: "A", questionClass: "IN" }, answers: []
});

async function fixture(t) {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "perf-test", learningEnabled: false });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(async () => { if (app.listening) await new Promise((resolve) => app.close(resolve)); await app.closeStorage(); });
  const base = `http://127.0.0.1:${app.address().port}`;
  // Startup maintenance invalidates analytics caches once; isolate the race below from that separate lifecycle.
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const state = await (await fetch(base + "/api/settings")).json();
    if (!["pending", "running"].includes(state.maintenance?.status)) break;
    if (attempt === 99) throw new Error("startup maintenance did not complete");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const ingest = async (items) => {
    const response = await fetch(base + "/api/ingest", { method: "POST", headers: {
      "content-type": "application/json", authorization: "Bearer perf-test"
    }, body: JSON.stringify({ events: items.map((item) => ({ Timestamp: item.timestamp, RenderedMessage: JSON.stringify(item), Properties: {} })) }) });
    assert.equal(response.status, 200);
  };
  return { app, base, ingest };
}

test("Dashboard count-only clustering matches the complete incident endpoint across severity levels and custom boundaries", async (t) => {
  const { base, ingest } = await fixture(t);
  const from = new Date(Date.now() - 3600000).toISOString();
  const to = new Date(Date.now() + 3600000).toISOString();
  const at = (minute) => new Date(Date.now() - 300000 + minute * 60000).toISOString();
  await ingest([
    entry(at(0), "a.test", "Recursive", "ServerFailure"),
    entry(at(1), "a.test", "Recursive", "ServerFailure"),
    entry(at(2), "a.test", "Recursive", "ServerFailure"),
    entry(at(3), "b.test", "Authoritative", "Refused"),
    entry(at(4), "slow.test", "Recursive", "NoError"),
    entry(at(5), "blocked.test", "Blocked")
  ]);
  const params = new URLSearchParams({ range: "custom", from, to });
  const dashboard = await (await fetch(`${base}/api/dashboard?${params}`)).json();
  const full = await (await fetch(base + "/api/incidents", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ diagnostic: "severe", from, to, page: 1, pageSize: 200 })
  })).json();
  assert.equal(dashboard.summary.severeEvents, full.stats.events);
  assert.equal(dashboard.summary.severeCriticalEvents, full.stats.critical);
  assert.equal(dashboard.summary.severeWarningEvents, full.stats.warning);
  assert.equal(dashboard.summary.severeInfoEvents, full.stats.info);
  assert.equal(dashboard.summary.actualQueries, dashboard.summary.total - dashboard.summary.blocked);
  assert.equal(dashboard.series.reduce((sum, item) => sum + item.total, 0), dashboard.summary.total);
});

test("incident SQL and full endpoint agree at service, upstream, slow, and 600-second boundaries", async (t) => {
  const { base, ingest } = await fixture(t);
  const anchor = Date.now() - 3 * 3600000;
  const at = (seconds) => new Date(anchor + seconds * 1000).toISOString();
  const events = [];
  const add = (kind, marker, count, options = {}) => {
    const offset = events.length * 3;
    for (let i = 0; i < count; i += 1) {
      const second = options.span !== undefined && i === count - 1 ? options.span : (options.spacing ?? 1) * i;
      const item = entry(at(offset + second), `${marker}${options.domains ? i % options.domains : ""}.test`,
        ["service", "refused", "protocol"].includes(kind) ? "Authoritative" : "Recursive",
        kind === "service" || kind === "upstream" ? "ServerFailure" : kind === "refused" ? "Refused" : kind === "protocol" ? "NotImplemented" : "NoError");
      item.clientIp = `10.0.0.${2 + i % (options.clients || 1)}`;
      if (["upstream", "service", "refused", "protocol"].includes(kind)) item.upstreamServer = `${marker}.upstream`;
      if (kind === "criticalSlow") item.responseRtt = 2000;
      if (kind === "warningSlow") item.responseRtt = 500;
      events.push(item);
    }
  };
  add("service", "service-info", 1);
  add("service", "service-warning", 2);
  add("service", "service-four", 4);
  add("service", "service-critical", 5, { domains: 3 });
  add("upstream", "upstream-warning", 3);
  add("upstream", "upstream-nineteen", 19, { clients: 3, domains: 3 });
  add("upstream", "upstream-critical", 20, { clients: 3, domains: 3 });
  add("criticalSlow", "slow-warning", 2);
  add("criticalSlow", "slow-nine", 9, { clients: 2 });
  add("criticalSlow", "slow-critical", 10, { clients: 2 });
  add("warningSlow", "span-299", 2, { spacing: 299 });
  add("warningSlow", "span-300", 2, { spacing: 300 });
  add("warningSlow", "gap-600", 3, { spacing: 600 });
  add("warningSlow", "gap-601", 2, { spacing: 601 });
  const boundaries = [
    ["service", "service-span-299", 5, { span: 299 }, "warning"],
    ["service", "service-span-300", 5, { span: 300 }, "critical"],
    ["service", "service-clients-two", 5, { clients: 2 }, "critical"],
    ["service", "service-domains-two", 5, { domains: 2 }, "warning"],
    ["upstream", "upstream-two", 2, {}, "info"],
    ["upstream", "upstream-two-clients", 2, { clients: 2 }, "warning"],
    ["upstream", "upstream-narrow-clients", 20, { clients: 2, domains: 3 }, "warning"],
    ["upstream", "upstream-narrow-domains", 20, { clients: 3, domains: 2 }, "warning"],
    ["protocol", "protocol-info", 1, {}, "info"],
    ["protocol", "protocol-warning", 2, {}, "warning"],
    ["protocol", "protocol-critical", 5, { clients: 2 }, "critical"],
    ["refused", "refused-info", 2, {}, "info"],
    ["refused", "refused-warning", 3, {}, "warning"],
    ["refused", "refused-critical", 20, { clients: 3, domains: 3 }, "critical"],
    ["criticalSlow", "slow-info", 1, {}, "info"],
    ["criticalSlow", "slow-span-299", 10, { span: 299 }, "warning"],
    ["criticalSlow", "slow-span-300", 10, { span: 300 }, "critical"],
    ["criticalSlow", "severe-gap-600", 2, { spacing: 600 }, "warning"],
    ["criticalSlow", "severe-gap-601", 2, { spacing: 601 }, "info"]
  ];
  for (const [kind, marker, count, options] of boundaries) add(kind, marker, count, options);
  await ingest(events);
  const from = new Date(anchor - 1000).toISOString();
  const to = new Date(anchor + 24 * 3600000).toISOString();
  const dashboard = await (await fetch(`${base}/api/dashboard?${new URLSearchParams({ range: "custom", from, to })}`)).json();
  const full = await (await fetch(`${base}/api/incidents`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ diagnostic: "severe", from, to, pageSize: 200 }) })).json();
  const warning = await (await fetch(`${base}/api/incidents`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ diagnostic: "warning_slow", from, to, pageSize: 200 }) })).json();
  assert.deepEqual([
    dashboard.summary.severeEvents, dashboard.summary.severeCriticalEvents,
    dashboard.summary.severeWarningEvents, dashboard.summary.severeInfoEvents
  ], [full.stats.events, full.stats.critical, full.stats.warning, full.stats.info]);
  const row = (marker) => [...full.rows, ...warning.rows].filter((item) => item.upstream === `${marker}.upstream`
    || item.domain === `${marker}.test`);
  for (const [marker, expected] of [
    ["service-info", "info"], ["service-warning", "warning"], ["service-four", "warning"],
    ["service-critical", "critical"], ["upstream-warning", "warning"],
    ["upstream-nineteen", "warning"], ["upstream-critical", "critical"],
    ["slow-warning", "warning"], ["slow-nine", "warning"], ["slow-critical", "critical"],
    ["span-299", "info"], ["span-300", "warning"]
  ]) assert.equal(row(marker)[0]?.severity, expected, marker);
  assert.deepEqual(row("gap-600").map((item) => item.count), [3]);
  assert.deepEqual(row("gap-601").map((item) => item.count).sort((a, b) => a - b), [1, 1]);
  for (const [, marker, , , severity] of boundaries) assert.ok(row(marker).length && row(marker).every((item) => item.severity === severity), marker);
  assert.deepEqual(row("severe-gap-600").map((item) => item.count), [2]);
  assert.deepEqual(row("severe-gap-601").map((item) => item.count), [1, 1]);
});

test("concurrent Dashboard misses share one calculation; exclusion invalidation cannot cache an older pending result", async (t) => {
  const { app, base, ingest } = await fixture(t);
  await ingest([entry(new Date().toISOString(), "excluded.test")]);
  const original = app.logs.get.bind(app.logs);
  let queries = 0;
  let release;
  const pause = new Promise((resolve) => { release = resolve; });
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  app.logs.get = async (sql, params) => {
    if (sql.includes("COUNT(*) AS total,") && sql.includes("FROM all_logs")) {
      queries += 1;
      if (queries === 1) { entered(); await pause; }
    }
    return original(sql, params);
  };
  const first = fetch(base + "/api/dashboard?range=24h");
  await started;
  const second = fetch(base + "/api/dashboard?range=24h");
  await new Promise((resolve) => setTimeout(resolve, 25));
  const rule = await fetch(base + "/api/stat-exclusions", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "domain", value: "excluded.test" })
  });
  assert.equal(rule.status, 201);
  const updatedPromise = fetch(base + "/api/dashboard?range=24h");
  await new Promise((resolve) => setTimeout(resolve, 25));
  release();
  await Promise.all([first, second]);
  const updated = await updatedPromise;
  const result = await updated.json();
  assert.equal(result.summary.total, 0);
  assert.equal(updated.headers.get("x-dns-cache"), "MISS");
  assert.equal(queries, 2);
  const hit = await fetch(base + "/api/dashboard?range=24h");
  assert.equal(hit.headers.get("x-dns-cache"), "HIT");
});

test("Dashboard uses summary counts only for complete coverage and shares storage stats", async (t) => {
  const { app, base, ingest } = await fixture(t);
  const at = new Date(Date.now() - 60000).toISOString();
  await ingest([entry(at, "example.test")]);
  const plans = [];
  for (const method of ["get", "all"]) {
    const original = app.logs[method].bind(app.logs);
    app.logs[method] = (...args) => {
      plans.push(args[2]?.snapshotPlan?.type);
      return original(...args);
    };
  }
  const read = async path => {
    const response = await fetch(base + "/api/" + path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const [status, runtime] = await Promise.all([read("status"), read("runtime")]);
  assert.equal(status.connection.totalLogs, 1);
  assert.equal(status.connection.newestEventAt, runtime.connection.newestEventAt);
  const first = await read("dashboard?range=1h");
  assert.deepEqual(first.responseTypes, [{ value: "Recursive", count: 1 }]);
  assert.deepEqual(first.topBlocked, []);
  for (const plan of ["responseTypes", "slowPeak", "topBlocked"]) assert.ok(!plans.includes(plan), plan);
  assert.ok(plans.includes("liveRanks"), "1h should use consolidated liveRanks scan");
  await ingest([entry(at, "auth.test", "Authoritative"), entry(at, "blocked.test", "Blocked")]);
  const auth = await read("dashboard?range=24h");
  assert.ok(!plans.includes("responseTypes"), "Authoritative is covered by summary without extra GROUP BY");
  assert.ok(auth.responseTypes.some(row => row.value === "Authoritative" && row.count === 1));
  assert.equal(auth.topBlocked[0].value, "blocked.test");
  await ingest([entry(at, "other.test", "CustomType")]);
  const next = await read("dashboard?range=7d");
  assert.ok(plans.includes("responseTypes"), "unknown response types fall back to GROUP BY");
  assert.ok(next.responseTypes.some(row => row.value === "CustomType" && row.count === 1));
});

test("24h grouped rankings, exclusions and latest tied slow minute match independent reads", async t => {
  const { base, ingest } = await fixture(t);
  const minute = Math.floor(Date.now() / 60000) * 60000 - 120000;
  const rows = Array.from({ length: 35 }, (_, i) => ({
    ...entry(new Date(minute - (i % 2) * 60000 + i).toISOString(),
      `d${i % 14}.test`, i % 3 === 0 ? "Blocked" : "Recursive"),
    clientIp: `10.0.0.${1 + i % 12}`,
    responseRtt: i === 1 || i === 2 ? 500 : 20
  }));
  await ingest(rows);
  for (const excluded of [false, true]) {
    if (excluded) {
      const response = await fetch(base + "/api/stat-exclusions", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ type: "domain", value: "d2.test" })
      });
      assert.equal(response.status, 201);
    }
    const live = await (await fetch(base + "/api/dashboard?range=24h")).json();
    const bounds = new URLSearchParams({ range: "custom", from: live.range.start, to: live.range.end });
    const reference = await (await fetch(base + "/api/dashboard?" + bounds)).json();
    for (const field of ["topClients", "topDomains", "topBlocked"]) {
      assert.deepEqual(live[field], reference[field]);
    }
    assert.deepEqual(live.diagnostics.slowInsights, reference.diagnostics.slowInsights);
    assert.equal(live.diagnostics.slowInsights.peakCount, 1);
    assert.equal(Date.parse(live.diagnostics.slowInsights.peakMinute), minute - (excluded ? 60000 : 0));
  }
});

test("rolling 24h matches raw clustering across late bridges, exclusions, advancing cuts and hour rollover", async t => {
  const initial = Date.parse("2026-12-19T14:54:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: initial });
  const { app, base, ingest } = await fixture(t);
  const stages = [];
  const all = app.logs.all.bind(app.logs);
  app.logs.all = async (sql, params, scope) => {
    if (!scope?.live24h) return all(sql, params, scope);
    const result = await app.logs.queryTimed("all", sql, params, scope);
    stages.push([scope.snapshotPlan.type, result.timing.liveStage]);
    return result.result;
  };
  const slow = (at, domain) => ({ ...entry("2026-12-19T" + at + ".000Z", domain), responseRtt: 2300 });
  const a = slow("14:40:00", "equal.test");
  const b = slow("14:39:59", "over.test");
  await ingest([a, b, slow("14:10:00", "bridge.test"), slow("14:30:00", "bridge.test"),
    slow("14:50:00", "equal.test"), slow("14:50:00", "over.test"),
    { ...entry("2026-12-19T14:20:00.000Z", "a.test", "Recursive", "ServerFailure"), upstreamServer: "dns.test" }]);
  const compare = async (stage, total) => {
    stages.length = 0;
    const res = await fetch(base + "/api/dashboard?range=24h");
    assert.equal(res.headers.get("x-dns-cache"), "MISS");
    const live = await res.json();
    const params = new URLSearchParams({ range:"custom", from:live.range.start, to:live.range.end });
    const raw = await (await fetch(base + "/api/dashboard?" + params)).json();
    assert.equal(stages.find(([type]) => type === "incidents")?.[1], stage);
    assert.ok(stages.some(([type, path]) => type === "trend" && path === "trend"));
    assert.equal(live.summary.total, total);
    for (const key of ["total","severeEvents","severeCriticalEvents","severeWarningEvents","severeInfoEvents","blocked"]) {
      assert.equal(live.summary[key],raw.summary[key],key);
    }
    assert.deepEqual(live.topDomains,raw.topDomains);
    assert.equal(live.series.reduce((n,row)=>n+row.total,0), total);
    return live;
  };
  const first = await compare("seal", 7);
  assert.equal(first.summary.severeEvents, 6);
  await ingest([a, slow("14:54:01", "equal.test")]);
  t.mock.timers.tick(20000);
  await compare("incremental", 8);
  t.mock.timers.tick(60000);
  await compare("advance", 8);
  await ingest([slow("14:20:00", "bridge.test")]);
  t.mock.timers.tick(11000);
  const late = await compare("seal", 9);
  assert.equal(late.summary.severeEvents, 5);
  const exclusion = await fetch(base + "/api/stat-exclusions", { method:"POST",
    headers:{"content-type":"application/json"}, body:JSON.stringify({type:"domain",value:"equal.test"}) });
  assert.equal(exclusion.status, 201);
  t.mock.timers.tick(11000);
  await compare("seal", 6);
  t.mock.timers.tick(360000);
  await compare("seal", 6);
  await app.logs.clearAll();
  t.mock.timers.tick(11000);
  await compare("seal", 0);
});

test("recent projection follows committed batches and falls back without truncating large answers", async t => {
  const store = new DuckLogStore({databasePath: ":memory:"});
  await store.init();
  t.after(() => store.close());
  const start = "2026-12-18T15:00:00.000Z";
  const end = "2026-12-19T14:54:00.000Z";
  const lower = "2026-12-19T14:53:00.000Z";
  const scope = {live24h:true, start:lower, end, snapshotPlan:{type:"recent"}};
  const sample = (id, answers) => ({eventHash:id, timestamp:lower, clientIp:"10.0.0.1",
    responseType:"Recursive", responseRtt:2300, rcode:"NoError", qname:id + ".test",
    qtype:"A", answers, rawJson:"{}", createdAt:lower});
  const read = () => store.dashboardRead("all",
    "SELECT all_logs.* FROM all_logs WHERE timestamp >= ? AND timestamp < ? ORDER BY timestamp DESC LIMIT 30",
    [lower,end],scope);
  await store.dashboardRead("get","SELECT COUNT(*) AS total FROM all_logs",[],
    {...scope, start, snapshotPlan:{type:"summary"}});
  assert.deepEqual(await read(), []);
  assert.equal(store.liveStage, "recent");
  await store.ingest([sample("first","ok"),sample("first","ok")]);
  const rows = await read();
  assert.equal(store.liveStage, "recent");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].diagnostic_class, "critical_slow");
  await store.ingest([sample("second","a".repeat(4097))]);
  const full = await read();
  assert.equal(store.liveStage, "raw");
  assert.equal(full.find(row => row.event_hash === "second").answers.length, 4097);
});

test("prepared hours share writes, expire the old hour and cannot hit a previous-hour response", async t => {
  const now = Date.parse("2026-12-19T14:58:30Z");
  t.mock.timers.enable({apis:["Date"], now});
  const {app, base, ingest} = await fixture(t);
  const slow = (time, name) => ({...entry(time, name), responseRtt:2500});
  const stages = [];
  for (const method of ["all", "get"]) {
    const original = app.logs[method].bind(app.logs);
    app.logs[method] = async (sql, params, scope) => {
      if (!scope?.live24h) return original(sql, params, scope);
      const {result, timing} = await app.logs.queryTimed(method, sql, params, scope);
      stages.push([scope.snapshotPlan.type, timing.liveStage]);
      return result;
    };
  }
  async function check(count, summaryPath, incidentPath) {
    stages.length = 0;
    const response = await fetch(base + "/api/dashboard?range=24h");
    assert.equal(response.headers.get("x-dns-cache"), "MISS");
    const live = await response.json();
    assert.equal(stages.find(([key]) => key === "summary")?.[1], summaryPath);
    assert.equal(stages.find(([key]) => key === "incidents")?.[1], incidentPath);
    const bounds = new URLSearchParams({range:"custom", from:live.range.start, to:live.range.end});
    const raw = await (await fetch(base + "/api/dashboard?" + bounds)).json();
    assert.equal(live.summary.total, count);
    assert.equal(live.series.reduce((n, row) => n + row.total, 0), count);
    for (const field of ["total","severeEvents","severeCriticalEvents","severeWarningEvents","severeInfoEvents"]) {
      assert.equal(live.summary[field], raw.summary[field], field);
    }
    assert.deepEqual(live.topDomains, raw.topDomains);
  }
  await ingest([slow("2026-12-18T15:59:59.000Z","expires.test"),
    slow("2026-12-18T16:00:00.000Z","next.test"),
    slow("2026-12-19T14:50:00.000Z","bridge.test"),
    slow("2026-12-19T15:00:00.500Z","future.test")]);
  await check(3, "build", "seal");
  assert.equal(await app.prepareNextDashboard(), true);
  await ingest([slow("2026-12-19T14:59:50.000Z","bridge.test"),
    slow("2026-12-19T15:00:00.000Z","boundary.test")]);
  t.mock.timers.tick(88000);
  await check(4, "projection", "incremental");
  t.mock.timers.tick(3000);
  await check(5, "promote", "advance");
  t.mock.timers.tick(3510000);
  assert.equal(await app.prepareNextDashboard(), true);
  await ingest([slow("2026-12-19T14:53:00.000Z","late.test")]);
  t.mock.timers.tick(90000);
  await check(5, "promote", "seal");
});

test("startup rollup repair finds gaps even with intact first and last buckets", async t => {
  const store = new DuckLogStore({databasePath:":memory:"});
  await store.init();
  t.after(() => store.close());
  await store.ingest([0, 5, 10].map(minute => ({
    timestamp:new Date(Date.UTC(2026, 11, 19, 3, minute)).toISOString(),
    eventHash:String(minute), qname:"gap.test", rcode:"NoError", rawJson:"{}"
  })));
  const query = "SELECT bucket_start, total FROM diagnostic_rollups_5m ORDER BY bucket_start";
  const original = await store.all(query);
  assert.equal(original.length, 3);
  await store.exec("DELETE FROM diagnostic_rollups_5m WHERE bucket_start = ?", [original[1].bucket_start]);
  await store.backfillMissingRollups();
  assert.deepEqual(await store.all(query), original);
  await store.backfillMissingRollups();
  assert.deepEqual(await store.all(query), original);
});

test("live summary merges distinct keys and promotes leaders outside the sealed top ten", async t => {
  t.mock.timers.enable({apis:["Date"], now:Date.parse("2026-12-19T14:47:00Z")});
  const {app, base, ingest} = await fixture(t);
  const read = app.logs.get.bind(app.logs);
  let optimized = 0;
  app.logs.get = async (...args) => {
    const row = await read(...args);
    if (args[2]?.live24h && row?._liveRanks) optimized++;
    return row;
  };
  const item = (minute, i, key, type = "Recursive") => ({
    ...entry(`2026-12-19T14:${minute}:00.${String(i).padStart(3,"0")}Z`, `host${key}.test`, type),
    clientIp: `10.0.0.${key}`, responseRtt: i % 2 ? 550.5 : 80
  });
  const check = async () => {
    const response = await fetch(base + "/api/dashboard?range=24h");
    assert.equal(response.headers.get("x-dns-cache"), "MISS");
    const live = await response.json();
    const bounds = new URLSearchParams({range:"custom", from:live.range.start, to:live.range.end});
    const raw = await (await fetch(base + "/api/dashboard?" + bounds)).json();
    for (const key of ["topClients","topDomains","topBlocked","summary"]) assert.deepEqual(live[key],raw[key]);
    assert.deepEqual(live.diagnostics.slowInsights, raw.diagnostics.slowInsights);
    return live;
  };
  await ingest(Array.from({length:12}, (_,i) => item(40, i, i + 1)));
  assert.equal((await check()).topDomains.some(row => row.value === "host9.test"), false);
  await ingest([item(46,1,9), item(46,2,9), item(46,3,9,"Blocked"), item(46,4,13)]);
  t.mock.timers.tick(12000);
  assert.equal((await check()).topDomains[0].value, "host9.test");
  t.mock.timers.tick(300000);
  await check();
  await ingest([item(41,1,14),item(41,2,9,"Blocked")]);
  t.mock.timers.tick(12000);
  await check();
  assert.equal(optimized,4);
});

test("oversized live rankings discard partial aggregates and use the SQL fallback", async () => {
  const start = "2026-12-18T15:00:00.000Z";
  const end = "2026-12-19T14:47:00.000Z";
  const window = new LiveWindow(start);
  const scope = {start, end, snapshotPlan:{exclusionFilter:{where:"1 = 1"}}};
  const store = {
    get: async () => ({total:60001}),
    all: async () => Array(60001).fill({kind:"domain",value:"a",n:1,blocked:0,slow:0})
  };
  assert.equal(await window.readSummary(store, "SELECT * FROM all_logs", [start,end], scope), null);
  assert.equal(window.stats, null);
  assert.equal(await window.readSummary({}, "SELECT * FROM all_logs", [start,end], scope), null);
});

test("annual dashboard keeps one commit boundary when ingest overlaps a five-minute handover", async t => {
  t.mock.timers.enable({apis:["Date"], now:Date.parse("2026-12-21T23:24:40Z")});
  const {app, base, ingest} = await fixture(t);
  const add = (time, name) => ingest([entry("2026-12-21T23:"+time+".000Z",name)]);
  const get = async () => {
    const response = await fetch(base + "/api/dashboard?range=1y");
    assert.equal(response.headers.get("x-dns-cache"),"MISS");
    const d = await response.json();
    return [d.summary.total,d.series.reduce((n,x)=>n+x.total,0),
      d.responseTypes.reduce((n,x)=>n+x.count,0),d.topClients[0].count];
  };
  await add("22:00","initial.test");
  assert.equal(await app.prepareAnnualDashboard(),true);
  assert.deepEqual(await get(),[1,1,1,1]);
  t.mock.timers.tick(21000);
  assert.equal(await app.prepareAnnualDashboard(),true);
  await add("24:59","late.test");
  t.mock.timers.tick(10000);
  const read = app.logs.get.bind(app.logs);
  let inject = true;
  app.logs.get = async (sql,args,scope) => {
    const result = await read(sql,args,scope);
    if (inject && scope?.annual && scope.snapshotPlan?.type === "summary") {
      inject = false;
      await add("25:04","during.test");
    }
    return result;
  };
  assert.deepEqual(await get(),[2,2,2,2]);
  assert.equal(inject,false);
  t.mock.timers.tick(12000);
  assert.deepEqual(await get(),[3,3,3,3]);
});

test("annual window retains exact counts across late writes, exclusions and the Shanghai month boundary", async t => {
  t.mock.timers.enable({apis:["Date"], now:Date.parse("2026-12-31T15:54:30Z")});
  const live = await fixture(t);
  const raw = await fixture(t);
  for (const method of ["get","all"]) {
    const read = raw.app.logs[method].bind(raw.app.logs);
    raw.app.logs[method] = (sql, params) => read(sql, params);
  }
  const stages = new Set();
  let repaired;
  for (const method of ["get","all"]) {
    const read = live.app.logs[method].bind(live.app.logs);
    live.app.logs[method] = async (sql, params, scope) => {
      if (!scope?.annual) return read(sql, params, scope);
      const timed = await live.app.logs.queryTimed(method, sql, params, scope);
      if (timed.timing.liveStage === "annual") stages.add(scope.snapshotPlan.type);
      if (scope.snapshotPlan.type === "summary") repaired = timed.timing.lateRepair;
      return timed.result;
    };
  }
  const ingest = rows => Promise.all([live.ingest(rows), raw.ingest(rows)]);
  const slow = (at,name) => ({...entry(at,name),responseRtt:2100});
  async function compare() {
    stages.clear();
    const [a,b] = await Promise.all([live,raw].map(async ({base}) => {
      const r = await fetch(base + "/api/dashboard?range=1y");
      assert.equal(r.status,200);
      assert.equal(r.headers.get("x-dns-cache"),"MISS");
      return r.json();
    }));
    for (const field of ["summary","series","topClients","topDomains","topBlocked","responseTypes"]) {
      assert.deepEqual(a[field],b[field],field);
    }
    assert.deepEqual(a.diagnostics.slowInsights,b.diagnostics.slowInsights);
    assert.deepEqual(a.diagnostics.recent,b.diagnostics.recent);
    for (const type of ["summary","trend","incidents","recent"]) assert.ok(stages.has(type),type);
    return a;
  }
  await ingest([entry("2026-01-01T00:00:00.000Z","expires.test","Blocked"),
    entry("2026-10-01T00:00:00.000Z","other.test","Authoritative"),
    slow("2026-12-31T15:35:00.000Z","bridge.test"),
    slow("2026-12-31T15:53:00.000Z","bridge.test")]);
  assert.equal(await live.app.prepareAnnualDashboard(),true);
  assert.equal((await compare()).summary.total,4);
  await ingest([slow("2026-12-31T15:44:00.000Z","bridge.test"),
    entry("2026-12-31T15:54:45.000Z","other.test","Blocked")]);
  t.mock.timers.tick(61000);
  assert.equal((await compare()).summary.total,6);
  assert.equal(repaired,true);
  for (const {base} of [live,raw]) {
    const res = await fetch(base + "/api/stat-exclusions",{method:"POST",headers:{"content-type":"application/json"},
      body:JSON.stringify({type:"domain",value:"other.test"})});
    assert.equal(res.status,201);
  }
  assert.equal((await compare()).summary.excluded,2);
  assert.ok(stages.has("rawTotal"));
  const failed = entry("2026-12-31T13:33:00.000Z","same.test","Recursive","ServerFailure");
  await ingest([failed,slow("2026-12-31T13:33:17.000Z","new.test")]);
  t.mock.timers.tick(12000);
  await compare();
  assert.equal(repaired,true);
  await ingest([failed,{...failed,clientIp:"192.0.2.1"},
    slow("2026-12-31T13:33:19.000Z","new.test"),
    entry("2026-12-31T13:33:23.000Z","other.test")]);
  t.mock.timers.tick(12000);
  assert.equal((await compare()).summary.excluded,3);
  assert.equal(repaired,true);
  await ingest([entry("2026-12-31T13:33:27.000Z","other.test")]);
  assert.equal(await live.app.prepareAnnualDashboard(),true);
  t.mock.timers.tick(12000);
  assert.equal((await compare()).summary.excluded,4);
  assert.equal(repaired,false);
  t.mock.timers.tick(231000);
  await compare();
  t.mock.timers.tick(3000);
  assert.equal((await compare()).summary.total,7);
});

test("annual checkpoint restores sealed stages, rejects damaged and late data and clears retained rows", async t => {
  t.mock.timers.enable({apis:["Date"], now:Date.parse("2026-12-19T14:46:30Z")});
  const root = await mkdtemp(join(tmpdir(), "annual-window-"));
  const config = {databasePath:join(root,"test.duckdb")};
  let store;
  t.after(async () => {
    await store?.close();
    await rm(root, {recursive:true, force:true});
  });
  // Use the actual dashboard SQL, including the server's diagnostic rules.
  const {app, base} = await fixture(t);
  const plans = [];
  for (const method of ["get","all"]) {
    const read = app.logs[method].bind(app.logs);
    app.logs[method] = async (sql, params, scope) => {
      if (scope?.annual) plans.push([method,sql,params,scope]);
      return read(sql,params,scope);
    };
  }
  assert.equal((await fetch(base + "/api/dashboard?range=1y")).status,200);
  const reopen = async () => {
    await store?.close();
    store = new DuckLogStore(config);
    await store.init();
  };
  const run = async () => {
    const results = {};
    for (const plan of plans) results[plan[3].snapshotPlan.type] = await store.dashboardRead(...plan);
    return results;
  };
  const row = (id, second) => ({
    eventHash:String(id), timestamp:new Date(Date.parse("2026-12-19T14:44:25Z")+second*1000).toISOString(),
    qname:"recent.test", clientIp:"10.0.0.1", responseType:"Recursive", responseRtt:2200,
    rcode:"NoError", qtype:"A", answers:id===39 ? "x".repeat(4097) : "", rawJson:"{}"
  });
  await reopen();
  await store.ingest(Array.from({length:40},(_,i) => row(i,i)));
  const first = await run();
  assert.equal(first.recent.length,30);
  assert.equal(store.year.tail.complete,false);
  assert.equal(first.recent[0].answers.length,4097);
  assert.equal(first.summary.total,40);
  assert.equal(await store.saveAnnual(),true);
  await reopen();
  assert.equal(await store.restoreAnnual(plans[0][3].start, plans[0][3].end), true);
  assert.equal(store.year.restored, true);
  assert.deepEqual(await run(), first);
  assert.equal(store.year.restored, true);
  await store.ingest([row(41,43),row(41,43)]);
  assert.equal(store.year.tail.complete,false);
  assert.equal((await store.get("SELECT count(*) AS n FROM annual_tail")).n,41);
  const appended = await run();
  assert.equal(appended.summary.total,41);
  assert.equal(appended.recent[0].event_hash,"41");
  await store.ingest([{...row(42,34), timestamp:"2026-12-19T14:44:59.500Z"}]);
  // The previous complete interval is still mutable. A new event there
  // must not invalidate the sealed checkpoint.
  await reopen();
  const mutable = await run();
  assert.ok(store.year.restored);
  assert.equal(mutable.summary.total,42);
  assert.equal(mutable.recent[6].event_hash,"42");
  await store.ingest([row(43,-600)]);
  assert.ok(store.year.pending);
  // Simulate a restart before a replacement checkpoint can be written.
  await reopen();
  const afterLate = await run();
  assert.ok(!store.year.restored);
  assert.equal(afterLate.summary.total,43);
  assert.equal(afterLate.recent[6].event_hash,"42");
  assert.equal(await store.saveAnnual(),true);
  store.year = null;
  await store.connection.run("UPDATE log_store_meta SET value='truncated' WHERE key='annual_v1'");
  await reopen();
  assert.deepEqual(await run(),afterLate);
  assert.ok(!store.year.restored);
  await store.clearAll();
  assert.equal(await store.get("SELECT value FROM log_store_meta WHERE key='annual_v1'"),null);
  assert.equal((await run()).summary.total,0);
});

test("1h range reuses live_feed projection when liveWindow covers it and matches raw reads", async t => {
  const { app, base, ingest } = await fixture(t);
  const now = Date.now();
  const rows = [
    entry(new Date(now - 20 * 60000).toISOString(), "alpha.test", "Recursive"),
    entry(new Date(now - 10 * 60000).toISOString(), "beta.test", "Authoritative"),
    entry(new Date(now - 5 * 60000).toISOString(), "ads.test", "Blocked"),
    { ...entry(new Date(now - 2 * 60000).toISOString(), "slow.test", "Recursive"), responseRtt: 650 }
  ];
  await ingest(rows);
  // Warm 24h liveWindow so live_feed is populated.
  const res24 = await fetch(base + "/api/dashboard?range=24h");
  assert.equal(res24.status, 200);
  const res1h = await fetch(base + "/api/dashboard?range=1h");
  assert.equal(res1h.status, 200);
  const data1h = await res1h.json();
  assert.equal(data1h.summary.total, 4);
  assert.equal(data1h.summary.blocked, 1);
  assert.ok(data1h.responseTypes.some(r => r.value === "Authoritative" && r.count === 1));
  assert.equal(data1h.topBlocked[0].value, "ads.test");
  // Compare against raw path with DASHBOARD_INCREMENTAL=0.
  process.env.DASHBOARD_INCREMENTAL = "0";
  t.after(() => { delete process.env.DASHBOARD_INCREMENTAL; });
  const raw1h = await (await fetch(base + "/api/dashboard?range=1h&refresh=1")).json();
  assert.equal(raw1h.summary.total, data1h.summary.total);
  assert.deepEqual(raw1h.responseTypes, data1h.responseTypes);
  assert.deepEqual(raw1h.topClients, data1h.topClients);
  assert.deepEqual(raw1h.topDomains, data1h.topDomains);
  assert.deepEqual(raw1h.topBlocked, data1h.topBlocked);
  assert.deepEqual(raw1h.slowInsight, data1h.slowInsight);
});

test("7d/30d parallel topRanks and concurrent read pool stay consistent under overlapping reads and ingest", async t => {
  const { app, base, ingest } = await fixture(t);
  const now = Date.now();
  const rows = [];
  for (let i = 0; i < 40; i++) {
    const at = new Date(now - (i % 10) * 86400000 - (i + 1) * 60000).toISOString();
    rows.push({
      ...entry(at, `site-${i % 12}.test`, i % 4 === 0 ? "Blocked" : i % 3 === 0 ? "Authoritative" : "Recursive"),
      clientIp: `10.0.1.${1 + (i % 8)}`,
      responseRtt: i % 5 === 0 ? 600 : 25
    });
  }
  await ingest(rows);
  const plans = [];
  for (const method of ["get", "all"]) {
    const original = app.logs[method].bind(app.logs);
    app.logs[method] = (...args) => {
      plans.push(args[2]?.snapshotPlan?.type);
      return original(...args);
    };
  }
  // Fire overlapping 7d, 30d, and an ingest write simultaneously to exercise
  // the Readers-Writer barrier and concurrent read pool.
  const [res7d, res30d] = await Promise.all([
    fetch(base + "/api/dashboard?range=7d"),
    fetch(base + "/api/dashboard?range=30d"),
    ingest([entry(new Date(now - 30000).toISOString(), "fresh.test", "Recursive")])
  ]);
  assert.equal(res7d.status, 200);
  assert.equal(res30d.status, 200);
  const data7d = await res7d.json();
  const data30d = await res30d.json();
  assert.ok(plans.includes("topRanks"), "7d/30d should use consolidated topRanks scan");
  assert.ok(!plans.includes("topClients") && !plans.includes("topDomains") && !plans.includes("topBlocked"));
  assert.ok(data30d.summary.total >= 40);
  assert.ok(data7d.topClients.length > 0 && data7d.topDomains.length > 0 && data7d.topBlocked.length > 0);
  // Subsequent read after ingest (distinct range to bypass 10s HTTP cache) must see the newly committed row.
  const afterRes = await fetch(base + "/api/dashboard?range=1y");
  assert.equal(afterRes.status, 200);
  const after = await afterRes.json();
  assert.equal(after.summary.total, 41);
});
