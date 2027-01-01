import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { buildSqlFilters, createAppServer, parseIngestPayload } from "../server.mjs";
import { addressScope, extractAnswerHostnames, extractAnswerIps, normalizeIpInfoSettings } from "../ip-intelligence.mjs";
import { Ip2RegionDatabase, validateIp2RegionBuffer } from "../ip2region-xdb.mjs";
import { buildIp2RegionXdb } from "./ip2region-fixture.mjs";
import { collectNotificationEvents, notificationText } from "../telegram-notifier.mjs";
import { diagnosticReason } from "../diagnostic-rules.mjs";

const entry = (overrides = {}) => ({
  timestamp: new Date().toISOString(),
  clientIp: "10.0.0.12",
  protocol: "Udp",
  responseType: "Recursive",
  responseCode: "NoError",
  responseRtt: 18.5,
  question: { questionName: "example.test", questionType: "A", questionClass: "IN" },
  answers: [{ recordData: "192.0.2.1" }],
  ...overrides
});
const envelope = (value) => ({
  events: [{ Timestamp: value.timestamp, RenderedMessage: JSON.stringify(value), Properties: {} }]
});


test("ip2region parser validates indexes, accepts official empty vector sentinels and returns structured IPv4 locations", async () => {
  const buffer = buildIp2RegionXdb();
  // 官方查询器把任一向量指针为 0 都视为该桶无数据；部分数据库会保留单边 0 占位。
  const startIndexPtr = buffer.readUInt32LE(8);
  const emptyVectorOffset = 256 + (2 * 256) * 8;
  buffer.writeUInt32LE(0, emptyVectorOffset);
  buffer.writeUInt32LE(startIndexPtr, emptyVectorOffset + 4);
  const database = new Ip2RegionDatabase(buffer);
  assert.equal(validateIp2RegionBuffer(buffer).recordCount, 2);
  assert.equal((await database.lookup("1.1.1.1")).country, "澳大利亚");
  assert.equal((await database.lookup("1.1.1.1")).isp, "Cloudflare");
  assert.equal((await database.lookup("8.8.8.8")).countryCode, "US");
  assert.throws(() => new Ip2RegionDatabase(Buffer.from("<html>not a database")), /ip2region XDB/);
});

async function closeApp(app) {
  if (app.listening) await new Promise((resolve) => app.close(resolve));
  await app.closeStorage();
}


test("local DQI behavior export is feature-gated, authenticated and HMAC-pseudonymized", async (t) => {
  const previousFlag = process.env.DQI_BEHAVIOR_EXPORT;
  const previousKeyPath = process.env.DQI_BEHAVIOR_HMAC_KEY_PATH;
  const previousSnapshotEnabled = process.env.DASHBOARD_SNAPSHOT_ENABLED;
  const previousSnapshotBackfill = process.env.DASHBOARD_SNAPSHOT_BACKFILL;
  const root = await mkdtemp(path.join(tmpdir(), "dqi-behavior-export-"));
  const keyPath = path.join(root, "private", "device.key");
  process.env.DQI_BEHAVIOR_EXPORT = "0";
  process.env.DQI_BEHAVIOR_HMAC_KEY_PATH = keyPath;
  process.env.DASHBOARD_SNAPSHOT_ENABLED = "0";
  process.env.DASHBOARD_SNAPSHOT_BACKFILL = "0";
  const app = createAppServer({
    configPath: ":memory:",
    logDatabasePath: ":memory:",
    ingestToken: "behavior-export",
    username: "admin",
    password: "secret"
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(async () => {
    await closeApp(app);
    await rm(root, { recursive: true, force: true });
    if (previousFlag === undefined) delete process.env.DQI_BEHAVIOR_EXPORT;
    else process.env.DQI_BEHAVIOR_EXPORT = previousFlag;
    if (previousKeyPath === undefined) delete process.env.DQI_BEHAVIOR_HMAC_KEY_PATH;
    else process.env.DQI_BEHAVIOR_HMAC_KEY_PATH = previousKeyPath;
    if (previousSnapshotEnabled === undefined) delete process.env.DASHBOARD_SNAPSHOT_ENABLED;
    else process.env.DASHBOARD_SNAPSHOT_ENABLED = previousSnapshotEnabled;
    if (previousSnapshotBackfill === undefined) delete process.env.DASHBOARD_SNAPSHOT_BACKFILL;
    else process.env.DASHBOARD_SNAPSHOT_BACKFILL = previousSnapshotBackfill;
  });

  const base = "http://127.0.0.1:" + app.address().port;
  const auth = { authorization: "Basic " + Buffer.from("admin:secret").toString("base64") };
  const request = (init = {}) => fetch(base + "/api/behavior/dqi-export", init);
  const disabled = await request({
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ windowDays: 7, bucketMinutes: 5 })
  });
  assert.equal(disabled.status, 404);

  process.env.DQI_BEHAVIOR_EXPORT = "1";
  const unauthorized = await request({
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ windowDays: 7, bucketMinutes: 5 })
  });
  assert.equal(unauthorized.status, 401);

  const value = entry({
    timestamp: new Date(Date.now() - 60_000).toISOString(),
    clientIp: "10.0.0.12",
    question: { questionName: "api.alpha.com", questionType: "A", questionClass: "IN" }
  });
  const ingest = await fetch(base + "/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer behavior-export" },
    body: JSON.stringify(envelope(value))
  });
  assert.equal(ingest.status, 200);

  const behavior = await fetch(base + "/api/behavior", { headers: auth });
  assert.equal(behavior.status, 200);
  assert.equal((await behavior.json()).dqiExportAvailable, true);

  const response = await request({
    method: "POST",
    headers: { ...auth, "content-type": "application/json" },
    body: JSON.stringify({ windowDays: 7, bucketMinutes: 5 })
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/csv/);
  assert.match(response.headers.get("content-disposition"), /dqi-device-behavior-7d\.csv/);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const csv = await response.text();
  const lines = csv.trimEnd().split("\n");
  assert.equal(lines[0], "device_key,bucket_start,normalized_domain,query_count,device_type,device_vendor");
  assert.equal(lines.length, 2);
  assert.match(lines[1], /^[a-f0-9]{64},\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z,api\.alpha\.com,1,unknown,unknown$/);
  assert.doesNotMatch(csv, /10\.0\.0\.12/);
  assert.equal((await readFile(keyPath)).length, 32);
});

test("ingest parser unwraps Serilog and filters preserve diagnostic classes", () => {
  const [parsed] = parseIngestPayload(JSON.stringify(envelope(entry())));
  assert.equal(parsed.clientIp, "10.0.0.12");
  assert.equal(parsed.question.questionName, "example.test");
  const filters = buildSqlFilters({ domain: "*.test", clientIp: "10.0.0.12", diagnostic: "critical_slow", minRtt: 2000 });
  assert.match(filters.where, /qname LIKE \?/);
  assert.match(filters.where, /diagnostic_class = 'critical_slow'/);
  assert.ok(filters.params.includes("%.test"));
  assert.match(buildSqlFilters({ diagnostic: "severe" }).where, /critical_slow/);
  assert.match(buildSqlFilters({ diagnostic: "cached_failure_response" }).where, /cached_failure_response/);
  assert.match(buildSqlFilters({ diagnostic: "nxdomain_all" }).where, /ipv4_ptr_nxdomain/);
  assert.match(buildSqlFilters({ responseType: "NotBlocked" }).where, /response_type <> 'Blocked'/);
  const forwarded = buildSqlFilters({ responseType: "Forwarded" });
  assert.match(forwarded.where, /response_type = \?/);
  assert.deepEqual(forwarded.params, ["Forwarded"]);
  const quick = buildSqlFilters({ search: "example" });
  assert.match(quick.where, /LOWER\(qname\) LIKE/);
  assert.match(quick.where, /LOWER\(answers\) LIKE/);
  assert.equal(quick.params.length, 3);
});

test("guardian notifications describe actual and blocked requests without treating blocked-only traffic as usage", async () => {
  const source = await readFile(new URL("../server.mjs", import.meta.url), "utf8");
  assert.match(source, /client\.guardian\.outsideScheduleActual/);
  assert.match(source, /允许时段外实际解析/);
  assert.match(source, /次请求均已拦截/);
  assert.match(source, /const actualRiskSignals = riskSignals\.filter/);
  assert.match(source, /severity: actualRiskSignals\.length \? "error" : "warning"/);
  assert.doesNotMatch(source, /const schedule = client\.guardian\.outsideScheduleQueries/);
  assert.match(source, /statisticsExclusionFilter\(database\)/);
  assert.match(source, /responseType: String\(firstDefined\(entry\.responseType\)\)/);
  assert.doesNotMatch(source, /blockReason:|blockListName:|threatCategory:/);
});

test("shared diagnostic fallback preserves established classifications", () => {
  const cases = [
    [{ response_type: "Blocked", rcode: "NoError" }, "blocked"],
    [{ response_type: "Recursive", rcode: "ServerFailure" }, "upstream_resolution_failure"],
    [{ response_type: "Cached", rcode: "ServerFailure" }, "cached_failure_response"],
    [{ response_type: "Authoritative", rcode: "ServerFailure" }, "dns_service_failure"],
    [{ response_type: "Authoritative", rcode: "Refused" }, "refused"],
    [{ response_type: "Authoritative", rcode: "FormatError", qname: "bad path" }, "client_format_error"],
    [{ response_type: "Authoritative", rcode: "FormatError", qname: "bad..path" }, "protocol_error"],
    [{ response_type: "Authoritative", rcode: "NxDomain", qname: "missing.example" }, "nxdomain"],
    [{ response_type: "Recursive", rcode: "NoError", response_rtt: 600 }, "warning_slow"],
    [{ response_type: "Recursive", rcode: "NoError", response_rtt: 2000 }, "critical_slow"]
  ];
  for (const [row, expected] of cases) assert.equal(diagnosticReason(row), expected);
});

test("Logs diagnostic facets count the canonical diagnostic classes", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "facet-sync" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const cases = [
    ["normal", { responseRtt: 20 }],
    ["blocked", { responseType: "Blocked", responseRtt: 1 }],
    ["upstream_resolution_failure", { responseCode: "ServerFailure", responseRtt: null }],
    ["cached_failure_response", { responseType: "Cached", responseCode: "ServerFailure", responseRtt: null }],
    ["dns_service_failure", { responseType: "Authoritative", responseCode: "ServerFailure", responseRtt: null }],
    ["refused", { responseType: "Authoritative", responseCode: "Refused", responseRtt: null }],
    ["protocol_error", { responseType: "Authoritative", responseCode: "NotImplemented", responseRtt: null }],
    ["client_format_error", { responseType: "Authoritative", responseCode: "FormatError", responseRtt: null, question: { questionName: "bad path", questionType: "A", questionClass: "IN" } }],
    ["nxdomain", { responseCode: "NxDomain", responseRtt: null }],
    ["ptr_nxdomain", { responseCode: "NxDomain", responseRtt: null, question: { questionName: "12.0.0.10.in-addr.arpa", questionType: "PTR", questionClass: "IN" } }],
    ["latency_observe", { responseRtt: 100 }],
    ["warning_slow", { responseRtt: 500 }],
    ["critical_slow", { responseRtt: 2000 }]
  ];
  const values = cases.map(([name, overrides], index) => entry({
    timestamp: new Date(Date.now() + index).toISOString(),
    question: { questionName: `${name}.facet.test`, questionType: "A", questionClass: "IN" },
    ...overrides
  }));
  const ingest = await fetch(base + "/api/ingest", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer facet-sync" },
    body: JSON.stringify({ events: values.map((value) => ({ Timestamp: value.timestamp, RenderedMessage: JSON.stringify(value), Properties: {} })) })
  });
  assert.equal(ingest.status, 200);
  const query = await (await fetch(base + "/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ includeExcluded: true, page: 1, pageSize: 50 })
  })).json();
  const items = query.stats.facets.diagnostics.items;
  for (const [name] of cases) assert.equal(items[name], 1, name);
});

test("diagnostic SQL view and five-minute rollup agree on FormatError edge cases", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "diagnostic-sync" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const value = entry({
    responseType: "Authoritative", responseCode: "FormatError", answers: [],
    question: { questionName: "bad..path", questionType: "A", questionClass: "IN" }
  });
  const ingest = await fetch(base + "/api/ingest", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer diagnostic-sync" },
    body: JSON.stringify(envelope(value))
  });
  assert.equal(ingest.status, 200);
  const query = await (await fetch(base + "/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ domain: "bad..path", includeExcluded: true, page: 1, pageSize: 50 })
  })).json();
  assert.equal(query.stats.total, 1);
  assert.equal(query.rows[0].diagnostic, "protocol_error");
  const rollup = await app.logs.get(`
    SELECT COALESCE(SUM(protocol_error), 0) AS protocol_error,
      COALESCE(SUM(client_format_error), 0) AS client_format_error
    FROM diagnostic_rollups_5m
  `);
  assert.equal(Number(rollup.protocol_error), 1);
  assert.equal(Number(rollup.client_format_error), 0);
});

test("actual queries use total minus blocked while path counts remain independent", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "actual" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const ingest = (value) => fetch(base + "/api/ingest", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer actual" }, body: JSON.stringify(envelope(value))
  });
  for (const responseType of ["Blocked", "Recursive", "Cached", "Forwarded", "Authoritative"]) {
    await ingest(entry({ responseType, question: { questionName: `${responseType}.actual.test`, questionType: "A", questionClass: "IN" } }));
  }
  const dashboard = await (await fetch(base + "/api/dashboard?range=24h")).json();
  const homepage = await (await fetch(base + "/api/homepage")).json();
  assert.equal(dashboard.summary.total, 5);
  assert.equal(dashboard.summary.actualQueries, 4);
  assert.equal(dashboard.summary.cacheEligibleQueries, 3);
  assert.equal(homepage.metrics.total, 5);
  assert.equal(homepage.metrics.actualQueries, 4);
  assert.equal(homepage.metrics.cacheEligibleQueries, 3);
  const rollup = await app.logs.get("SELECT SUM(forwarded) AS forwarded FROM diagnostic_rollups_5m");
  assert.equal(Number(rollup.forwarded), 1);
});

test("maintenance baseline computes the 15-minute P95 from raw eligible responses", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "baseline-p95" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const alignedEnd = new Date();
  alignedEnd.setUTCSeconds(0, 0);
  alignedEnd.setUTCMinutes(alignedEnd.getUTCMinutes() - (alignedEnd.getUTCMinutes() % 5));
  const windowStart = new Date(alignedEnd.getTime() - 24 * 60 * 60000 - 15 * 60000);
  const values = [];
  for (let index = 0; index < 100; index += 1) {
    values.push(entry({
      timestamp: new Date(windowStart.getTime() + 60000 + index).toISOString(),
      responseType: "Blocked", responseRtt: 1,
      question: { questionName: `blocked-${index}.baseline.test`, questionType: "A", questionClass: "IN" }
    }));
  }
  values.push(entry({
    timestamp: new Date(windowStart.getTime() + 60000).toISOString(), responseRtt: 10,
    question: { questionName: "fast.baseline.test", questionType: "A", questionClass: "IN" }
  }));
  for (let index = 0; index < 10; index += 1) {
    values.push(entry({
      timestamp: new Date(windowStart.getTime() + 6 * 60000 + index).toISOString(), responseRtt: 100,
      question: { questionName: `medium-${index}.baseline.test`, questionType: "A", questionClass: "IN" }
    }));
    values.push(entry({
      timestamp: new Date(windowStart.getTime() + 11 * 60000 + index).toISOString(), responseRtt: 1000,
      question: { questionName: `slow-${index}.baseline.test`, questionType: "A", questionClass: "IN" }
    }));
  }
  const ingest = await fetch(base + "/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer baseline-p95" },
    body: JSON.stringify({
      events: values.map((value) => ({ Timestamp: value.timestamp, RenderedMessage: JSON.stringify(value), Properties: {} }))
    })
  });
  assert.equal(ingest.status, 200);
  assert.equal((await ingest.json()).accepted, 121);
  const maintenance = await (await fetch(base + "/api/maintenance/current")).json();
  assert.equal(maintenance.baseline.sampleCount, 1);
  assert.equal(maintenance.baseline.p95Rtt, 1000);
  assert.equal(maintenance.baseline.source, "five-minute-rollup+raw-p95");
});

test("HTTP API batches, de-duplicates, classifies, annotates and clears DuckDB logs", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "token" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const request = (url, init) => fetch(base + url, init);
  const ingest = (value) => request("/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer token" },
    body: JSON.stringify(envelope(value))
  });

  assert.equal((await request("/api/ingest", { method: "POST" })).status, 401);
  const slow = entry({ responseRtt: 2450, question: { questionName: "slow.example.test", questionType: "A", questionClass: "IN" } });
  assert.deepEqual(await (await ingest(slow)).json(), { status: "ok", received: 1, accepted: 1, duplicates: 0 });
  assert.equal((await (await ingest(slow)).json()).duplicates, 1);
  await ingest(entry({
    clientIp: "10.0.0.13", responseType: "Cached", responseCode: "NxDomain", answers: [],
    question: { questionName: "13.0.0.10.in-addr.arpa", questionType: "PTR", questionClass: "IN" }
  }));
  await ingest(entry({
    clientIp: "10.0.0.14", responseCode: "ServerFailure",
    answers: [{
      dnssecStatus: "Disabled",
      name: "failure.example.test",
      recordClass: "IN",
      recordData: "failure.example.test.c.cdn.test.",
      recordTtl: 60,
      recordType: "CNAME"
    }],
    question: { questionName: "failure.example.test", questionType: "A", questionClass: "IN" }
  }));

  const note = await request("/api/client-notes", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientIp: "10.0.0.12", note: "客厅 AP", guardianEnabled: true })
  });
  assert.equal(note.status, 200);
  for (const [clientIp, noteText] of [["10.0.0.111", "小米 13"], ["10.0.0.2", "备用设备"]]) {
    const saved = await request("/api/client-notes", {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientIp, note: noteText })
    });
    assert.equal(saved.status, 200);
  }
  const orderedNotes = await (await request("/api/client-notes")).json();
  assert.deepEqual(orderedNotes.notes.map((item) => item.clientIp), ["10.0.0.2", "10.0.0.12", "10.0.0.111"]);
  assert.equal(orderedNotes.notes.find((item) => item.clientIp === "10.0.0.12")?.guardianEnabled, true);
  const behaviorSettings = await (await request("/api/behavior/settings")).json();
  assert.equal(behaviorSettings.baselineDays, 7);
  assert.equal(behaviorSettings.guardian.notifyEnabled, false);
  const savedBehaviorSettings = await (await request("/api/behavior/settings", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...behaviorSettings, baselineDays: 14, minimumQueries: 30 })
  })).json();
  assert.equal(savedBehaviorSettings.baselineDays, 14);
  const behaviorResponse = await request("/api/behavior");
  assert.equal(behaviorResponse.status, 200);
  assert.equal(behaviorResponse.headers.get("x-dns-behavior-cache"), "MISS");
  const behavior = await behaviorResponse.json();
  assert.equal(behavior.performance.queryCount, 3);
  assert.equal(behavior.exclusionRules, 0);
  assert.equal(behavior.clients.find((item) => item.clientIp === "10.0.0.12")?.guardianEnabled, true);
  assert.equal(behavior.clients.find((item) => item.clientIp === "10.0.0.12")?.status, "learning");
  assert.equal((await request("/api/behavior")).headers.get("x-dns-behavior-cache"), "HIT");
  assert.equal((await request("/api/behavior?refresh=1")).headers.get("x-dns-behavior-cache"), "MISS");
  assert.equal((await request("/api/behavior")).headers.get("x-dns-behavior-cache"), "HIT");

  const queryResponse = await request("/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ page: 1, pageSize: 50, sortBy: "responseRtt", order: "desc" })
  });
  assert.equal(queryResponse.status, 200);
  const query = await queryResponse.json();
  assert.equal(query.stats.total, 3);
  assert.equal(query.rows[0].diagnostic, "critical_slow");
  assert.equal(query.rows[0].clientNote, "客厅 AP");
  assert.equal(query.stats.facets.diagnostics.items.ptr_nxdomain, 1);
  assert.equal(query.stats.facets.diagnostics.items.upstream_resolution_failure, 1);
  const wildcard = await (await request("/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ domain: "*.example.test", page: 1, pageSize: 50 })
  })).json();
  assert.equal(wildcard.stats.total, 2);
  const noteSearch = await (await request("/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ search: "客厅", page: 1, pageSize: 50 })
  })).json();
  assert.equal(noteSearch.stats.total, 1);
  assert.equal(noteSearch.rows[0].clientIp, "10.0.0.12");
  const answerSearch = await (await request("/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ search: "192.0.2.1", page: 1, pageSize: 50 })
  })).json();
  assert.equal(answerSearch.stats.total, 1);

  const detail = await (await request(`/api/log-detail?id=${query.rows[0].id}&time=${encodeURIComponent(query.rows[0].time)}`)).json();
  assert.equal(detail.raw.question.questionName, "slow.example.test");
  assert.equal(detail.archived, false);

  const dashboardResponse = await request("/api/dashboard?range=24h");
  assert.match(dashboardResponse.headers.get("server-timing"), /^dashboard;dur=[0-9.]+$/);
  assert.equal(dashboardResponse.status, 200);
  const dashboard = await dashboardResponse.json();
  assert.equal(dashboard.summary.total, 3);
  assert.equal(dashboard.summary.actualQueries, 3);
  assert.equal(dashboard.summary.validQueries, 3);
  assert.equal(dashboard.summary.requestValidRate, 1);
  assert.equal(dashboard.summary.healthyCompleted, 2);
  assert.equal(dashboard.summary.healthyRate, 2 / 3);
  assert.equal(dashboard.summary.dnsHealthyCompleted, 2);
  assert.equal(dashboard.summary.dnsHealthyRate, 2 / 3);
  assert.equal(dashboard.summary.cacheHitRate, 1 / 3);
  assert.equal(dashboard.summary.cacheHitQueries, 1);
  assert.equal(dashboard.summary.cacheEligibleQueries, 3);
  assert.equal(dashboard.summary.severe, 2);
  assert.equal(dashboard.summary.severeEvents, 2);
  assert.equal(dashboard.summary.attention, 2);
  assert.equal(dashboard.diagnostics.counters.criticalSlow, 1);
  assert.equal(dashboard.diagnostics.counters.ptrNxDomain, 1);
  assert.equal(dashboard.diagnostics.statusScope, "selected_range");
  assert.equal(dashboard.series.length, 24);
  assert.equal(dashboard.series.reduce((sum, item) => sum + item.total, 0), 3);
  for (const item of dashboard.series) {
    assert.equal(
      item.normal + item.latencyObserve + item.clientFormat + item.blocked + item.nxdomain + item.warningSlow + item.severe,
      item.total
    );
  }
  const expectedBuckets = { "1h": 24, "7d": 28, "1y": 12 };
  for (const [range, count] of Object.entries(expectedBuckets)) {
    const ranged = await (await request(`/api/dashboard?range=${range}`)).json();
    assert.equal(ranged.series.length, count);
    if (range === "1h") {
      assert.equal(ranged.range.bucketUnit, "5minute");
      assert.ok(new Date(ranged.range.trendStart) < new Date(ranged.range.start));
    }
    if (range === "7d") {
      assert.equal(ranged.range.bucketUnit, "day");
      assert.ok(new Date(ranged.range.trendStart) < new Date(ranged.range.start));
    }
  }
  const monthly = await (await request("/api/dashboard?range=30d")).json();
  assert.equal(monthly.series.length, 26);
  assert.equal(monthly.range.bucketUnit, "week");
  assert.ok(new Date(monthly.range.trendStart) < new Date(monthly.range.start));
  const alignedEnd = new Date(Math.floor(Date.now() / 300000) * 300000);
  const alignedStart = new Date(alignedEnd.getTime() - 2 * 3600000);
  const custom = await (await request(`/api/dashboard?range=custom&from=${alignedStart.toISOString()}&to=${alignedEnd.toISOString()}`)).json();
  assert.equal(custom.series.length, 24);
  assert.equal(custom.range.bucketUnit, "5minute");

  const analysisParams = new URLSearchParams({
    diagnostic: "severe",
    from: dashboard.range.start,
    to: dashboard.range.end
  });
  const analysisResponse = await request(`/api/diagnostic-analysis?${analysisParams}`);
  assert.equal(analysisResponse.status, 200);
  assert.equal(analysisResponse.headers.get("x-dns-diagnostic-cache"), "MISS");
  const analysis = await analysisResponse.json();
  assert.equal(analysis.summary.total, 2);
  assert.equal(analysis.summary.clients, 2);
  assert.equal(analysis.summary.domains, 2);
  assert.deepEqual(
    Object.fromEntries(analysis.breakdown.map((item) => [item.value, item.count])),
    { critical_slow: 1, upstream_resolution_failure: 1 }
  );
  assert.equal(analysis.responseTypes[0].value, "Recursive");
  assert.equal(analysis.responseTypes[0].count, 2);
  assert.equal(analysis.topClients.length, 2);
  assert.equal(analysis.topDomains.length, 2);
  assert.ok(analysis.peakTimes.every((item) => new Date(item.end) > new Date(item.start)));
  assert.equal(analysis.performance.onDemand, true);
  const incidentsResponse = await request("/api/incidents", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ diagnostic: "severe", from: dashboard.range.start, to: dashboard.range.end, page: 1, pageSize: 50 })
  });
  assert.equal(incidentsResponse.status, 200);
  assert.equal(incidentsResponse.headers.get("x-dns-incident-cache"), "MISS");
  const incidents = await incidentsResponse.json();
  assert.equal(incidents.stats.records, 2);
  assert.equal(incidents.stats.events, 2);
  assert.equal(incidents.stats.critical, 0);
  assert.ok(incidents.rows.every((item) => item.rawFilter && item.contextAvailable === false));
  const cachedAnalysis = await request(`/api/diagnostic-analysis?${analysisParams}`);
  assert.equal(cachedAnalysis.headers.get("x-dns-diagnostic-cache"), "HIT");
  assert.equal((await request(`/api/diagnostic-analysis?diagnostic=unknown&from=${dashboard.range.start}&to=${dashboard.range.end}`)).status, 400);

  const maintenanceResponse = await request("/api/maintenance?range=24h");
  assert.equal(maintenanceResponse.status, 200);
  const maintenance = await maintenanceResponse.json();
  assert.equal(maintenance.current.current15.total, 3);
  assert.equal(maintenance.current.current15.actionable, 2);
  assert.equal(maintenance.health.status, "observe");
  assert.equal(maintenance.history.summary.total, 3);
  assert.equal(maintenance.history.summary.actionable, 2);
  assert.ok(maintenance.history.issues.some((item) => item.type === "upstream_resolution_failure"));
  assert.ok(maintenance.history.observations.some((item) => item.type === "ptr_nxdomain"));
  const cnameIncident = maintenance.history.incidents.find((item) => item.domain === "failure.example.test");
  assert.equal(cnameIncident.title, "CNAME 后续解析失败");
  assert.equal(cnameIncident.cnameTarget, "failure.example.test.c.cdn.test.");
  assert.ok(["", "confirmed", "quiet"].includes(cnameIncident.recoveryType));
  assert.ok(maintenance.history.trend.every((item) =>
    ["warningSlow", "criticalSlow", "errorCount"].every((key) => Number.isFinite(item[key]))
  ));
  assert.ok(maintenance.system.storage.rollupBuckets >= 1);
  assert.equal(maintenance.system.runtime.version, "v4.11.35");
  assert.ok(maintenance.system.runtime.uptimeSeconds >= 0);
  assert.equal(maintenance.performance.currentCacheSeconds, 60);
  const cachedMaintenance = await request("/api/maintenance?range=24h");
  assert.equal(cachedMaintenance.headers.get("x-dns-maintenance-cache"), "HIT");

  const maintenanceCurrentResponse = await request("/api/maintenance/current");
  assert.equal(maintenanceCurrentResponse.status, 200);
  const maintenanceCurrent = await maintenanceCurrentResponse.json();
  assert.equal(maintenanceCurrent.current.current15.total, 3);
  assert.equal(maintenanceCurrent.health.status, "observe");
  assert.equal(maintenanceCurrent.system.runtime.version, "v4.11.35");
  assert.ok(Array.isArray(maintenanceCurrent.incidents));
  assert.equal("history" in maintenanceCurrent, false);

  const maintenanceHistoryResponse = await request("/api/maintenance/history?range=24h");
  assert.equal(maintenanceHistoryResponse.status, 200);
  const maintenanceHistory = await maintenanceHistoryResponse.json();
  assert.equal(maintenanceHistory.history.summary.total, 3);
  assert.equal(maintenanceHistory.history.range.key, "24h");
  assert.ok("dataStart" in maintenanceHistory.history.range);
  assert.equal("current" in maintenanceHistory, false);
  const maintenanceWeek = await (await request("/api/maintenance/history?range=7d")).json();
  assert.equal(maintenanceWeek.history.trend.length, 28);
  assert.equal(maintenanceWeek.history.range.bucketUnit, "day");
  assert.ok(new Date(maintenanceWeek.history.range.trendStart) < new Date(maintenanceWeek.history.range.start));
  const maintenanceMonth = await (await request("/api/maintenance/history?range=30d")).json();
  assert.equal(maintenanceMonth.history.trend.length, 26);
  assert.equal(maintenanceMonth.history.range.bucketUnit, "week");

  const homepageResponse = await request("/api/homepage");
  assert.equal(homepageResponse.status, 200);
  assert.equal(homepageResponse.headers.get("x-dns-homepage-cache"), "MISS");
  const homepage = await homepageResponse.json();
  assert.equal(homepage.version, "v4.11.35");
  assert.equal(homepage.apiVersion, "1");
  assert.equal(homepage.schemaVersion, 4111);
  assert.equal(homepage.status, "observe");
  assert.equal(homepage.range.key, "24h");
  assert.equal(homepage.metrics.total, 3);
  assert.equal(homepage.metrics.originalFailureQueries, 1);
  assert.equal(homepage.metrics.clientFailureResponses, 1);
  assert.equal(homepage.metrics.performanceSlow, 0);
  assert.equal(homepage.metrics.cacheHitRate, 1 / 3);
  assert.ok(Math.abs(homepage.metrics.cacheHitPercent - (100 / 3)) < 1e-10);
  assert.equal(homepage.metrics.cacheHitQueries, 1);
  assert.equal(homepage.metrics.cacheEligibleQueries, 3);
  assert.equal(homepage.metrics.recursiveQueries, 2);
  assert.equal(homepage.metrics.forwardedQueries, 0);
  assert.equal(homepage.metrics.severeRecords, 2);
  assert.equal(homepage.metrics.severeEvents, 2);
  assert.equal(homepage.metrics.severeCriticalEvents, 0);
  assert.equal(homepage.metrics.severeInfoEvents, 2);
  assert.equal(homepage.completeness.ratio, 1);
  assert.ok(homepage.runtime.uptimeSeconds >= 0);
  const cachedHomepage = await request("/api/homepage");
  assert.equal(cachedHomepage.headers.get("x-dns-homepage-cache"), "HIT");

  const rankingParams = new URLSearchParams({
    type: "client", range: "custom", from: dashboard.range.start, to: dashboard.range.end,
    page: "1", pageSize: "10"
  });
  const clientRankingResponse = await request(`/api/rankings?${rankingParams}`);
  assert.equal(clientRankingResponse.status, 200);
  const clientRanking = await clientRankingResponse.json();
  assert.equal(clientRanking.pagination.total, 3);
  assert.equal(clientRanking.queryTotal, 3);
  assert.equal(clientRanking.items.length, 3);
  assert.equal(clientRanking.items.find((item) => item.value === "10.0.0.12")?.note, "客厅 AP");
  rankingParams.set("type", "domain");
  const domainRanking = await (await request(`/api/rankings?${rankingParams}`)).json();
  assert.equal(domainRanking.pagination.total, 3);
  assert.equal(domainRanking.items.length, 3);
  const updatedNote = await request("/api/client-notes", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ originalClientIp: "10.0.0.12", clientIp: "10.0.0.20", note: "主卧 AP" })
  });
  assert.equal(updatedNote.status, 200);
  const notesAfterUpdate = await (await request("/api/client-notes")).json();
  assert.equal(notesAfterUpdate.notes.find((item) => item.clientIp === "10.0.0.20")?.note, "主卧 AP");
  assert.equal(notesAfterUpdate.notes.find((item) => item.clientIp === "10.0.0.20")?.guardianEnabled, true);
  assert.equal(notesAfterUpdate.notes.some((item) => item.clientIp === "10.0.0.12"), false);
  const duplicateUpdate = await request("/api/client-notes", {
    method: "PUT", headers: { "content-type": "application/json" },
    body: JSON.stringify({ originalClientIp: "10.0.0.20", clientIp: "10.0.0.2", note: "重复 IP" })
  });
  assert.equal(duplicateUpdate.status, 409);
  const invalidRanking = await request("/api/rankings?type=unknown");
  assert.equal(invalidRanking.status, 400);

  const health = await (await request("/api/health")).json();
  assert.equal(health.version, "v4.11.35");
  assert.equal(health.apiVersion, "1");
  assert.equal(health.schemaVersion, 4111);
  assert.equal(health.storage, "duckdb-parquet");
  assert.equal(health.total, 3);
  const status = await (await request("/api/status")).json();
  assert.equal(status.version, "v4.11.35");
  assert.equal(status.apiVersion, "1");
  assert.equal(status.connection.state, "connected");
  assert.equal("ingestToken" in status, false);
  const runtime = await (await request("/api/runtime")).json();
  assert.equal(runtime.version, "v4.11.35");
  assert.equal(runtime.apiVersion, "1");
  assert.equal(status.connection.totalLogs, 3);
  assert.ok(status.connection.newestEventAt);
  assert.equal(status.connection.newestEventAt, runtime.connection.newestEventAt);
  assert.equal(runtime.connection.totalLogs, 3);
  assert.equal(runtime.storage.total, 3);
  assert.equal("ingestToken" in runtime, false);
  const settingsBootstrap = await (await request("/api/settings/bootstrap")).json();
  assert.equal(settingsBootstrap.retentionDays, 365);
  assert.equal(settingsBootstrap.storage.total, 0);
  assert.equal(settingsBootstrap.storage.hot, 0);
  assert.equal(settingsBootstrap.connection.state, "connected");
  assert.equal(settingsBootstrap.maintenance.status, "healthy");

  const integrity = await (await request("/api/integrity-check", { method: "POST" })).json();
  assert.equal(integrity.apiVersion, "1");
  assert.ok(["ok", "warning"].includes(integrity.status));
  assert.ok(integrity.checks.some((item) => item.key === "sqlite-settings"));

  const indexResponse = await request("/");
  assert.equal(indexResponse.status, 200);
  assert.equal(indexResponse.headers.get("cache-control"), "no-cache, must-revalidate");
  const indexEtag = indexResponse.headers.get("etag");
  assert.ok(indexEtag);
  const indexHtml = await indexResponse.text();
  const assetPath = indexHtml.match(/src="(\/assets\/[^"]+\.js\?rev=[a-f0-9]{12}&amp;sha=[a-f0-9]{64})"/)?.[1]?.replace("&amp;", "&");
  assert.ok(assetPath);
  const assetResponse = await request(assetPath, { headers: { "accept-encoding": "gzip" } });
  assert.equal(assetResponse.status, 200);
  assert.equal(assetResponse.headers.get("cache-control"), "public, max-age=31536000, immutable");
  assert.equal(assetResponse.headers.get("content-encoding"), "gzip");
  assert.equal(assetResponse.headers.get("vary"), "Accept-Encoding");
  const revalidated = await request("/", { headers: { "if-none-match": indexEtag } });
  assert.equal(revalidated.status, 304);

  const addRule = await request("/api/stat-exclusions", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "domain", value: "failure.example.test" })
  });
  assert.equal(addRule.status, 201);
  const excluded = await (await request("/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ page: 1, pageSize: 50 })
  })).json();
  assert.equal(excluded.stats.total, 2);
  assert.equal(excluded.stats.exclusion.excludedInScope, 1);

  const cleanup = await (await request("/api/logs", {
    method: "DELETE", headers: { "content-type": "application/json" },
    body: JSON.stringify({ scope: "all", confirmation: "清理日志" })
  })).json();
  assert.equal(cleanup.deleted, 3);
  assert.equal(cleanup.remaining, 0);
});

test("concurrent Behavior refreshes reuse the in-flight calculation instead of queuing duplicate scans", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "behavior-refresh" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const originalAll = app.logs.behaviorAll.bind(app.logs);
  let releaseDomain;
  let markDomainStarted;
  const domainGate = new Promise((resolve) => { releaseDomain = resolve; });
  const domainStarted = new Promise((resolve) => { markDomainStarted = resolve; });
  let domainScans = 0;
  app.logs.behaviorAll = async (sql, params = []) => {
    if (sql.includes("WITH current_domains")) {
      domainScans += 1;
      markDomainStarted();
      await domainGate;
    }
    return originalAll(sql, params);
  };

  const firstRequest = fetch(`${base}/api/behavior?refresh=1`);
  await domainStarted;
  const secondRequest = fetch(`${base}/api/behavior?refresh=1`);
  await new Promise((resolve) => setImmediate(resolve));
  releaseDomain();
  const [first, second] = await Promise.all([firstRequest, secondRequest]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(domainScans, 1);
  assert.deepEqual(
    [first.headers.get("x-dns-behavior-cache"), second.headers.get("x-dns-behavior-cache")].sort(),
    ["HIT", "MISS"]
  );
});

test("Behavior API isolates 6h, 24h, 3d and 7d caches, validates window and keeps client detail aligned", async (t) => {
  const app = createAppServer({
    configPath: ":memory:",
    logDatabasePath: ":memory:",
    ingestToken: "behavior-windows",
    notificationIntervalMs: 0
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  await app.logs.ready;
  await new Promise((resolve) => setTimeout(resolve, 100));
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const ingest = await fetch(base + "/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer behavior-windows" },
    body: JSON.stringify(envelope(entry({
      question: { questionName: "aps.amap.com", questionType: "A", questionClass: "IN" }
    })))
  });
  assert.equal(ingest.status, 200);

  for (const window of ["6h", "24h", "3d", "7d"]) {
    const response = await fetch(base + "/api/behavior?window=" + window);
    assert.equal(response.status, 200, window);
    assert.equal(response.headers.get("x-dns-behavior-cache"), "MISS", window);
    const payload = await response.json();
    assert.equal(payload.range.key, window);
    assert.equal(payload.performance.queryCount, 3);
  }
  assert.equal((await fetch(base + "/api/behavior?window=6h")).headers.get("x-dns-behavior-cache"), "HIT");
  assert.equal((await fetch(base + "/api/behavior?window=24h")).headers.get("x-dns-behavior-cache"), "HIT");
  assert.equal((await fetch(base + "/api/behavior?window=6h&refresh=1")).headers.get("x-dns-behavior-cache"), "MISS");
  assert.equal((await fetch(base + "/api/behavior?window=24h")).headers.get("x-dns-behavior-cache"), "HIT");

  const detail = await fetch(base + "/api/behavior/client/10.0.0.12?window=3d");
  assert.equal(detail.status, 200);
  const detailPayload = await detail.json();
  assert.equal(detailPayload.range.key, "3d");
  assert.equal(detailPayload.client.clientIp, "10.0.0.12");
  assert.equal(detailPayload.performance.queryCount, 3);

  const invalid = await fetch(base + "/api/behavior?window=30d");
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /6h、24h、3d、7d/);
  const intelligence = await (await fetch(base + "/api/domain-intelligence/status")).json();
  assert.equal(intelligence.status, "disabled");
});

test("client format errors stay observational until the 15-minute escalation threshold", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "token" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const ingest = async (value) => fetch(`${base}/api/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer token" },
    body: JSON.stringify(envelope(value))
  });

  for (const [index, name] of ["https://jmt17.google.com", "(null)", "_http._tcp.(null)", "bad/name.test", "bad name.test"].entries()) {
    await ingest(entry({
      timestamp: new Date(Date.now() + index).toISOString(),
      clientIp: "10.11.22.12",
      responseType: "Authoritative",
      responseCode: "FormatError",
      responseRtt: null,
      answers: [],
      question: { questionName: name, questionType: index === 2 ? "SRV" : "A", questionClass: "IN" }
    }));
  }
  await ingest(entry({
    clientIp: "10.11.22.13",
    responseType: "Authoritative",
    responseCode: "FormatError",
    responseRtt: null,
    answers: [],
    question: { questionName: "https://one-off.example", questionType: "A", questionClass: "IN" }
  }));
  await ingest(entry({
    clientIp: "10.11.22.13",
    responseType: "Authoritative",
    responseCode: "FormatError",
    responseRtt: null,
    answers: [],
    question: { questionName: "(null)", questionType: "A", questionClass: "IN" }
  }));
  await ingest(entry({
    clientIp: "10.11.22.14",
    responseType: "Recursive",
    responseCode: "FormatError",
    responseRtt: 20,
    answers: [],
    question: { questionName: "valid.example.test", questionType: "A", questionClass: "IN" }
  }));

  const query = await (await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ page: 1, pageSize: 50 })
  })).json();
  assert.equal(query.stats.facets.diagnostics.items.client_format_error, 7);
  assert.equal(query.stats.facets.diagnostics.items.protocol_error, 1);
  assert.equal(query.stats.actionable, 1);

  const dashboard = await (await fetch(`${base}/api/dashboard?range=24h`)).json();
  assert.equal(dashboard.summary.actualQueries, 8);
  assert.equal(dashboard.summary.validQueries, 1);
  assert.equal(dashboard.summary.requestValidRate, 1 / 8);
  assert.equal(dashboard.summary.healthyCompleted, 0);
  assert.equal(dashboard.summary.dnsHealthyRate, 0);
  assert.equal(dashboard.summary.clientFormatError, 7);
  assert.equal(dashboard.summary.severe, 1);

  const maintenance = await (await fetch(`${base}/api/maintenance?range=24h`)).json();
  assert.equal(maintenance.current.clientFormatAlert.active, true);
  assert.equal(maintenance.current.clientFormatAlert.count, 5);
  assert.equal(maintenance.current.clientFormatAlert.clients, 1);
  assert.equal(maintenance.current.current15.actionable, 1);
  assert.equal(maintenance.current.current15.attention, 6);
  assert.equal(maintenance.current.current15.clientFormatAttention, 5);
  assert.equal(maintenance.health.serviceStatus, "observe");
  assert.ok(maintenance.history.observations.some((item) =>
    item.type === "client_format_error" && item.count === 7
  ));
  assert.ok(maintenance.history.issues.some((item) =>
    item.type === "protocol_error" && item.count === 1
  ));
});

test("format-only attention keeps the DNS service healthy and names the cause", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "format-only" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  for (let index = 0; index < 5; index += 1) {
    const response = await fetch(`${base}/api/ingest`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer format-only" },
      body: JSON.stringify(envelope(entry({
        timestamp: new Date(Date.now() + index).toISOString(),
        clientIp: "10.20.30.40",
        responseType: "Authoritative",
        responseCode: "FormatError",
        responseRtt: null,
        answers: [],
        question: { questionName: `https://bad-${index}.example`, questionType: "A", questionClass: "IN" }
      })))
    });
    assert.equal(response.status, 200);
  }
  const maintenance = await (await fetch(`${base}/api/maintenance/current`)).json();
  assert.equal(maintenance.current.current15.actionable, 0);
  assert.equal(maintenance.current.current15.attention, 5);
  assert.equal(maintenance.health.status, "observe");
  assert.equal(maintenance.health.serviceStatus, "healthy");
  assert.equal(maintenance.health.formatOnly, true);
  assert.equal(maintenance.health.cause, "client_format_error");
  assert.match(maintenance.health.title, /客户端格式异常/);
  assert.match(maintenance.health.conclusion, /DNS 服务正常/);
});

test("raw query-name exclusions accept invalid names and apply to every statistics view", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "raw-qname" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const ingest = (value) => fetch(base + "/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer raw-qname" },
    body: JSON.stringify(envelope(value))
  });

  await ingest(entry({
    clientIp: "10.0.0.17",
    responseType: "Authoritative",
    responseCode: "FormatError",
    responseRtt: null,
    answers: [],
    question: { questionName: "[::1]", questionType: "A", questionClass: "IN" }
  }));
  await ingest(entry({
    clientIp: "10.0.0.17",
    question: { questionName: "dictionary.example.test", questionType: "A", questionClass: "IN" }
  }));

  const rejectedDomainRule = await fetch(base + "/api/stat-exclusions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "domain", value: "[::1]" })
  });
  assert.equal(rejectedDomainRule.status, 400);

  const addedRule = await fetch(base + "/api/stat-exclusions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "raw_qname_exact", value: "[::1]" })
  });
  assert.equal(addedRule.status, 201);
  const added = await addedRule.json();
  assert.equal(added.type, "raw_qname_exact");
  assert.equal(added.value, "[::1]");

  const query = await (await fetch(base + "/api/query", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ page: 1, pageSize: 50 })
  })).json();
  assert.equal(query.stats.total, 1);
  assert.equal(query.stats.exclusion.excludedInScope, 1);
  assert.equal(query.rows[0].domain, "dictionary.example.test");

  const allLogs = await (await fetch(base + "/api/query", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ includeExcluded: true, page: 1, pageSize: 50 })
  })).json();
  assert.equal(allLogs.stats.total, 2);
  assert.equal(allLogs.stats.exclusion.included, true);
  assert.ok(allLogs.rows.some((item) => item.domain === "[::1]"));

  const dashboard = await (await fetch(base + "/api/dashboard?range=24h")).json();
  assert.equal(dashboard.summary.total, 1);
  assert.deepEqual(dashboard.topDomains.map((item) => item.value), ["dictionary.example.test"]);

  const maintenance = await (await fetch(base + "/api/maintenance?range=24h")).json();
  assert.equal(maintenance.history.summary.total, 1);
  assert.equal(maintenance.history.summary.clientFormatError, 0);
});

test("ServerFailure separates original, cached and DNS service failures and links the 10-second incident", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "failure" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const ingest = async (value) => fetch(`${base}/api/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer failure" },
    body: JSON.stringify(envelope(value))
  });
  const originalTime = new Date(Date.now() - 8000);
  const cachedTime = new Date(originalTime.getTime() + 3000);
  await ingest(entry({
    timestamp: originalTime.toISOString(),
    clientIp: "10.0.0.21",
    responseType: "Recursive",
    responseCode: "ServerFailure",
    responseRtt: 150,
    answers: [{
      dnssecStatus: "Disabled",
      name: "dldir1v6.qq.com",
      recordClass: "IN",
      recordData: "sz-mrdl-all.gtm.s.csyrtcs.com.",
      recordTtl: 10,
      recordType: "CNAME"
    }],
    question: { questionName: "dldir1v6.qq.com", questionType: "A", questionClass: "IN" }
  }));
  await ingest(entry({
    timestamp: cachedTime.toISOString(),
    clientIp: "10.0.0.22",
    responseType: "Cached",
    responseCode: "ServerFailure",
    responseRtt: null,
    answers: [],
    question: { questionName: "dldir1v6.qq.com", questionType: "A", questionClass: "IN" }
  }));
  await ingest(entry({
    timestamp: new Date(originalTime.getTime() + 4000).toISOString(),
    clientIp: "10.0.0.23",
    responseType: "Cached",
    responseCode: "ServerFailure",
    responseRtt: null,
    answers: [],
    question: { questionName: "settings-win.data.microsoft.com", questionType: "A", questionClass: "IN" }
  }));
  await ingest(entry({
    timestamp: new Date(originalTime.getTime() + 5000).toISOString(),
    clientIp: "10.0.0.24",
    responseType: "Authoritative",
    responseCode: "ServerFailure",
    responseRtt: 12,
    answers: [],
    question: { questionName: "service.example.test", questionType: "A", questionClass: "IN" }
  }));

  const query = await (await fetch(`${base}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ page: 1, pageSize: 50, order: "asc" })
  })).json();
  assert.equal(query.stats.total, 4);
  assert.equal(query.stats.actionable, 2);
  assert.equal(query.stats.originalFailureQueries, 1);
  assert.equal(query.stats.cachedFailureResponses, 2);
  assert.equal(query.stats.dnsServiceFailures, 1);
  assert.equal(query.stats.clientFailureResponses, 4);
  assert.equal(query.stats.resolverFailureRate, 1);
  assert.equal(query.stats.clientFailureResponseRate, 1);
  assert.equal(query.stats.facets.diagnostics.items.upstream_resolution_failure, 1);
  assert.equal(query.stats.facets.diagnostics.items.cached_failure_response, 2);
  assert.equal(query.stats.facets.diagnostics.items.dns_service_failure, 1);
  const original = query.rows.find((item) => item.diagnostic === "upstream_resolution_failure");
  const linkedCached = query.rows.find((item) =>
    item.diagnostic === "cached_failure_response" && item.domain === "dldir1v6.qq.com"
  );
  const unlinkedCached = query.rows.find((item) =>
    item.diagnostic === "cached_failure_response" && item.domain === "settings-win.data.microsoft.com"
  );
  assert.equal(linkedCached.originalFailureTime, originalTime.toISOString());
  assert.equal(linkedCached.failureTimeGapMs, 3000);
  assert.equal(linkedCached.failureIncidentId, original.failureIncidentId);
  assert.equal(linkedCached.isNewFailure, false);
  assert.equal(unlinkedCached.failureLinkStatus, "not_found");
  assert.equal(unlinkedCached.failureIncidentId, "");

  const linkedContext = await (await fetch(
    `${base}/api/log-detail?id=${linkedCached.id}&time=${encodeURIComponent(linkedCached.time)}&context=1`
  )).json();
  assert.equal(linkedContext.failure.category, "cached_failure_response");
  assert.equal(linkedContext.failure.originalFailureFound, true);
  assert.equal(linkedContext.failure.originalFailureTime, originalTime.toISOString());
  assert.equal(linkedContext.failure.failureTimeGapMs, 3000);
  assert.equal(linkedContext.failure.cacheFailureTtlSeconds, 10);
  assert.equal(linkedContext.failure.isNewFailure, false);
  assert.equal(linkedContext.failure.failureIncidentId, original.failureIncidentId);

  const originalContext = await (await fetch(
    `${base}/api/log-detail?id=${original.id}&time=${encodeURIComponent(original.time)}&context=1`
  )).json();
  assert.equal(originalContext.failure.cachedReuseCount, 1);
  assert.equal(originalContext.failure.affectedClients, 2);
  assert.equal(originalContext.failure.finalResolutionLocation, "sz-mrdl-all.gtm.s.csyrtcs.com.");

  const unlinkedContext = await (await fetch(
    `${base}/api/log-detail?id=${unlinkedCached.id}&time=${encodeURIComponent(unlinkedCached.time)}&context=1`
  )).json();
  assert.equal(unlinkedContext.failure.originalFailureFound, false);
  assert.equal(unlinkedContext.failure.isNewFailure, false);

  const dashboard = await (await fetch(`${base}/api/dashboard?range=24h`)).json();
  assert.equal(dashboard.summary.originalFailureQueries, 1);
  assert.equal(dashboard.summary.cachedFailureResponses, 2);
  assert.equal(dashboard.summary.dnsServiceFailures, 1);
  assert.equal(dashboard.summary.failureIncidents, 1);
  assert.equal(dashboard.summary.severe, 2);
  assert.equal(dashboard.summary.healthyCompleted, 0);
  for (const item of dashboard.series) {
    assert.equal(
      item.normal + item.latencyObserve + item.clientFormat + item.cachedFailure
        + item.blocked + item.nxdomain + item.warningSlow + item.severe,
      item.total
    );
  }

  const maintenance = await (await fetch(`${base}/api/maintenance?range=24h`)).json();
  assert.equal(maintenance.current.current15.actionable, 2);
  assert.equal(maintenance.current.current15.originalFailureQueries, 1);
  assert.equal(maintenance.current.current15.cachedFailureResponses, 2);
  assert.equal(maintenance.current.current15.clientFailureResponses, 4);
  assert.equal(maintenance.history.summary.failureIncidents, 1);
  assert.equal(maintenance.history.summary.affectedClients, 2);
  assert.equal(maintenance.history.summary.affectedDomains, 2);
  assert.equal(
    maintenance.history.issues.find((item) => item.type === "upstream_resolution_failure")?.failureIncidents,
    1
  );
  assert.ok(maintenance.history.issues.some((item) => item.type === "upstream_resolution_failure"));
  assert.ok(maintenance.history.issues.some((item) => item.type === "dns_service_failure"));
  assert.ok(maintenance.history.observations.some((item) =>
    item.type === "cached_failure_response" && item.count === 2
  ));
});

test("maintenance and dashboard use the same unique upstream incident count", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "incidents" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const timestamp = new Date().toISOString();
  for (const clientIp of ["10.0.0.31", "10.0.0.32"]) {
    const response = await fetch(`${base}/api/ingest`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer incidents" },
      body: JSON.stringify(envelope(entry({
        timestamp,
        clientIp,
        responseType: "Recursive",
        responseCode: "ServerFailure",
        responseRtt: 120,
        answers: [],
        question: { questionName: "same-incident.example.test", questionType: "A", questionClass: "IN" }
      })))
    });
    assert.equal(response.status, 200);
  }
  const dashboard = await (await fetch(`${base}/api/dashboard?range=24h`)).json();
  const maintenance = await (await fetch(`${base}/api/maintenance?range=24h`)).json();
  assert.equal(dashboard.summary.originalFailureQueries, 2);
  assert.equal(dashboard.summary.failureIncidents, 1);
  assert.equal(maintenance.history.summary.originalFailureQueries, 2);
  assert.equal(maintenance.history.summary.failureIncidents, 1);
  assert.equal(maintenance.history.summary.affectedClients, 2);
  assert.equal(maintenance.history.summary.affectedDomains, 1);
});

test("maintenance distinguishes confirmed recovery from quiet expiry", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "recovery" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const now = Date.now();
  const events = [
    entry({
      timestamp: new Date(now - 22 * 60000).toISOString(), responseRtt: 700,
      question: { questionName: "quiet.example.test", questionType: "A", questionClass: "IN" }
    }),
    entry({
      timestamp: new Date(now - 21 * 60000).toISOString(), responseRtt: 720,
      question: { questionName: "confirmed.example.test", questionType: "A", questionClass: "IN" }
    }),
    entry({
      timestamp: new Date(now - 18 * 60000).toISOString(), responseRtt: 20,
      question: { questionName: "confirmed.example.test", questionType: "A", questionClass: "IN" }
    })
  ];
  const response = await fetch(`${base}/api/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer recovery" },
    body: JSON.stringify({ events: events.map((value) => ({
      Timestamp: value.timestamp, RenderedMessage: JSON.stringify(value), Properties: {}
    })) })
  });
  assert.equal(response.status, 200);
  const maintenance = await (await fetch(`${base}/api/maintenance?range=24h`)).json();
  const quiet = maintenance.history.incidents.find((item) => item.domain === "quiet.example.test");
  const confirmed = maintenance.history.incidents.find((item) => item.domain === "confirmed.example.test");
  assert.equal(quiet.status, "recovered");
  assert.equal(quiet.recoveryType, "quiet");
  assert.equal(quiet.recoveredAt, "");
  assert.equal(confirmed.status, "recovered");
  assert.equal(confirmed.recoveryType, "confirmed");
  assert.ok(confirmed.recoveredAt);
});

test("historical totals do not turn a low-rate recovered range into a current critical state", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "status" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const now = Date.now();
  const values = [];
  for (let index = 0; index < 500; index += 1) {
    values.push(entry({
      timestamp: new Date(now - index).toISOString(),
      question: { questionName: `normal-${index}.example.test`, questionType: "A", questionClass: "IN" }
    }));
  }
  for (let index = 0; index < 5; index += 1) {
    values.push(entry({
      timestamp: new Date(now - 1000 - index).toISOString(),
      clientIp: "10.0.0.41",
      responseType: "Recursive",
      responseCode: "ServerFailure",
      responseRtt: 100,
      answers: [],
      question: { questionName: "small-scope-failure.example.test", questionType: "A", questionClass: "IN" }
    }));
  }
  const response = await fetch(`${base}/api/ingest`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer status" },
    body: JSON.stringify({
      events: values.map((value) => ({
        Timestamp: value.timestamp,
        RenderedMessage: JSON.stringify(value),
        Properties: {}
      }))
    })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).accepted, 505);
  const dashboard = await (await fetch(`${base}/api/dashboard?range=24h`)).json();
  const maintenance = await (await fetch(`${base}/api/maintenance?range=24h`)).json();
  const homepage = await (await fetch(`${base}/api/homepage`)).json();
  assert.equal(dashboard.diagnostics.status, "warning");
  assert.equal(dashboard.diagnostics.statusScope, "selected_range");
  assert.equal(maintenance.health.status, "observe");
  assert.equal(homepage.status, "observe");
});

test("service restarts record confirmed gaps without treating ingest silence as lost data", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-query-gap-"));
  const configPath = path.join(directory, "settings.sqlite");
  const logDatabasePath = path.join(directory, "dns-hot.duckdb");
  const archiveDirectory = path.join(directory, "archive");
  const first = createAppServer({ configPath, logDatabasePath, archiveDirectory, ingestToken: "gap" });
  await first.logs.ready;
  await closeApp(first);

  const offlineStart = new Date(Date.now() - 5 * 60000).toISOString();
  const setup = new DatabaseSync(configPath);
  setup.prepare(`
    UPDATE app_settings SET setting_value = ?, updated_at = ?
    WHERE setting_key = 'service_heartbeat_at'
  `).run(offlineStart, offlineStart);
  setup.close();

  const app = createAppServer({ configPath, logDatabasePath, archiveDirectory, ingestToken: "gap" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(async () => {
    await closeApp(app);
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  const now = new Date();
  const from = new Date(now.getTime() - 60 * 60000);
  const params = new URLSearchParams({ from: from.toISOString(), to: now.toISOString() });

  const gaps = await (await fetch(`${base}/api/collection-gaps?${params}`)).json();
  assert.equal(gaps.gapCount, 1);
  assert.equal(gaps.gaps[0].type, "service_offline");
  assert.equal(gaps.gaps[0].confirmed, true);
  assert.ok(gaps.gapSeconds >= 295);
  assert.ok(gaps.ratio < 1);

  const silenceStart = new Date(Date.now() - 10 * 60000).toISOString();
  const updateSetting = app.database.prepare(`
    UPDATE app_settings SET setting_value = ?, updated_at = ?
    WHERE setting_key = ?
  `);
  updateSetting.run(silenceStart, silenceStart, "service_started_at");
  updateSetting.run(silenceStart, silenceStart, "last_ingest_at");
  const observed = await (await fetch(`${base}/api/collection-gaps?${params}`)).json();
  assert.equal(observed.gapCount, 1);
  assert.equal(observed.observations.length, 1);
  assert.equal(observed.observations[0].type, "ingest_silence_open");
  assert.equal(observed.observations[0].confirmed, false);
  assert.equal(observed.gapSeconds, gaps.gapSeconds);

  const dashboardParams = new URLSearchParams({
    range: "custom",
    from: from.toISOString(),
    to: now.toISOString()
  });
  const dashboard = await (await fetch(`${base}/api/dashboard?${dashboardParams}`)).json();
  assert.equal(dashboard.completeness.gapCount, 1);
  assert.ok(dashboard.series.some((item) => item.gapSeconds > 0));

  const baselineGapStart = new Date(Date.now() - 24 * 60 * 60000 - 10 * 60000).toISOString();
  const baselineGapEnd = new Date(Date.now() - 24 * 60 * 60000 - 5 * 60000).toISOString();
  app.database.prepare(`
    INSERT INTO collection_gaps (gap_start, gap_end, gap_type, created_at)
    VALUES (?, ?, 'service_offline', ?)
  `).run(baselineGapStart, baselineGapEnd, new Date().toISOString());
  const maintenance = await (await fetch(`${base}/api/maintenance?range=1h`)).json();
  assert.equal(maintenance.health.status, "incomplete");
  assert.equal(maintenance.health.trend, "incomplete");
  assert.equal(maintenance.health.comparable, false);
  assert.equal(maintenance.health.rateDelta, null);
  assert.equal(maintenance.health.baselineGapSamples, 1);
  assert.equal(maintenance.completeness.current.gapCount, 1);
  assert.equal(maintenance.history.completeness.gapCount, 1);
});

test("daily Parquet archive remains queryable and retention removes it", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-query-v4-"));
  const configPath = path.join(directory, "settings.sqlite");
  const logDatabasePath = path.join(directory, "dns-hot.duckdb");
  const archiveDirectory = path.join(directory, "archive");
  const app = createAppServer({ configPath, logDatabasePath, archiveDirectory, ingestToken: "archive" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(async () => {
    await closeApp(app);
    await rm(directory, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  const timestamp = new Date(Date.now() - 20 * 86400000).toISOString();
  const archivedEntry = entry({
    timestamp,
    question: { questionName: "archived.example.test", questionType: "AAAA", questionClass: "IN" }
  });
  const archivedForwarded = entry({
    timestamp: new Date(new Date(timestamp).getTime() + 1).toISOString(), responseType: "Forwarded",
    question: { questionName: "archived-forwarded.example.test", questionType: "A", questionClass: "IN" }
  });
  const ingest = await fetch(base + "/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer archive" },
    body: JSON.stringify(envelope(archivedEntry))
  });
  assert.equal(ingest.status, 200);
  assert.equal((await fetch(base + "/api/ingest", {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer archive" },
    body: JSON.stringify(envelope(archivedForwarded))
  })).status, 200);
  const maintained = await app.logs.maintain({ archiveAfterDays: 14, retentionDays: 365 });
  assert.ok([0, 1, 2].includes(maintained.moved));
  assert.equal(maintained.hot, 0);
  assert.equal(maintained.archived, 2);
  assert.ok(maintained.lastArchiveAt);
  const [year, month, day] = timestamp.slice(0, 10).split("-");
  assert.equal(maintained.lastArchiveDay, `${year}-${month}-${day}`);
  await access(path.join(archiveDirectory, `year=${year}`, `month=${month}`, `day=${day}`, "dns-logs.parquet"));

  const query = await (await fetch(base + "/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ domain: "archived.example.test", includeExcluded: true, page: 1, pageSize: 50 })
  })).json();
  assert.equal(query.stats.total, 1);
  assert.equal(query.rows[0].archived, true);
  const forwarded = await (await fetch(base + "/api/query", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ responseType: "Forwarded", includeExcluded: true, page: 1, pageSize: 50 })
  })).json();
  assert.equal(forwarded.stats.total, 1);
  assert.equal(forwarded.rows[0].domain, "archived-forwarded.example.test");
  const detail = await (await fetch(`${base}/api/log-detail?id=${query.rows[0].id}&time=${encodeURIComponent(timestamp)}`)).json();
  assert.equal(detail.archived, true);
  assert.equal(detail.raw.question.questionName, "archived.example.test");

  const retained = await app.logs.maintain({ archiveAfterDays: 14, retentionDays: 7 });
  assert.equal(retained.total, 0);
  assert.equal(retained.archiveFiles, 0);
});

test("popular query domains exclude blocked traffic while all-domain ranking remains complete", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "ranking" });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const ingest = (value) => fetch(base + "/api/ingest", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer ranking" },
    body: JSON.stringify(envelope(value))
  });
  await ingest(entry({ question: { questionName: "allowed.example.test", questionType: "A", questionClass: "IN" } }));
  await ingest(entry({
    responseType: "Blocked",
    responseRtt: 0,
    answers: [],
    question: { questionName: "blocked.example.test", questionType: "A", questionClass: "IN" }
  }));
  await ingest(entry({ question: { questionName: "mixed.example.test", questionType: "A", questionClass: "IN" } }));
  await ingest(entry({
    responseType: "Blocked",
    responseRtt: 0,
    answers: [],
    question: { questionName: "mixed.example.test", questionType: "A", questionClass: "IN" }
  }));

  const dashboard = await (await fetch(base + "/api/dashboard?range=24h")).json();
  assert.deepEqual(dashboard.topDomains.map((item) => item.value), ["allowed.example.test", "mixed.example.test"]);
  assert.deepEqual(dashboard.topBlocked.map((item) => item.value), ["blocked.example.test", "mixed.example.test"]);

  const range = new URLSearchParams({
    range: "custom",
    from: dashboard.range.start,
    to: dashboard.range.end,
    page: "1",
    pageSize: "10"
  });
  range.set("type", "domain");
  const popular = await (await fetch(`${base}/api/rankings?${range}`)).json();
  assert.deepEqual(popular.items.map((item) => item.value), ["allowed.example.test", "mixed.example.test"]);
  assert.equal(popular.queryTotal, 2);

  range.set("type", "all_domain");
  const allDomains = await (await fetch(`${base}/api/rankings?${range}`)).json();
  assert.equal(allDomains.pagination.total, 3);
  assert.equal(allDomains.queryTotal, 4);
  assert.equal(allDomains.items.find((item) => item.value === "allowed.example.test")?.blocked, 0);
  assert.equal(allDomains.items.find((item) => item.value === "blocked.example.test")?.blocked, 1);
  assert.equal(allDomains.items.find((item) => item.value === "mixed.example.test")?.count, 2);
  assert.equal(allDomains.items.find((item) => item.value === "mixed.example.test")?.blocked, 1);

  const notBlocked = await (await fetch(base + "/api/query", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ responseType: "NotBlocked", page: 1, pageSize: 50 })
  })).json();
  assert.equal(notBlocked.stats.total, 2);
  assert.deepEqual(
    new Set(notBlocked.rows.map((item) => item.domain)),
    new Set(["allowed.example.test", "mixed.example.test"])
  );
});

test("ingest endpoint rejects requests when no Token is configured", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "", notificationIntervalMs: 0 });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const response = await fetch(`http://127.0.0.1:${app.address().port}/api/ingest`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events: [] })
  });
  assert.equal(response.status, 401);
});

test("incident view clusters repeated anomalies, grades broad impact and exposes only recorded upstream context", async (t) => {
  const app = createAppServer({ configPath: ":memory:", logDatabasePath: ":memory:", ingestToken: "token", notificationIntervalMs: 0 });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const now = Date.now();
  const events = Array.from({ length: 6 }, (_, index) => entry({
    timestamp: new Date(now - (6 - index) * 1000).toISOString(),
    clientIp: `10.0.0.${20 + (index % 2)}`,
    responseType: "Authoritative", responseCode: "ServerFailure", responseRtt: 50,
    upstreamServer: "192.0.2.53",
    question: { questionName: `service-${index % 3}.example.test`, questionType: "A", questionClass: "IN" },
    answers: []
  }));
  const ingestResponse = await fetch(`${base}/api/ingest`, {
    method: "POST", headers: { "content-type": "application/json", authorization: "Bearer token" },
    body: JSON.stringify({ events: events.map((value) => envelope(value).events[0]) })
  });
  assert.equal(ingestResponse.status, 200);
  const response = await fetch(`${base}/api/incidents`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ diagnostic: "severe", page: 1, pageSize: 50 })
  });
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.equal(payload.stats.records, 6);
  assert.equal(payload.stats.events, 1);
  assert.equal(payload.stats.critical, 1);
  assert.equal(payload.rows[0].domains, 3);
  assert.equal(payload.rows[0].clients, 2);
  assert.equal(payload.rows[0].upstream, "192.0.2.53");
  assert.equal(payload.rows[0].contextAvailable, true);
  assert.equal(payload.rows[0].rawFilter.incidentUpstream, "192.0.2.53");
  const rawResponse = await fetch(`${base}/api/query`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...payload.rows[0].rawFilter, page: 1, pageSize: 50 })
  });
  assert.equal(rawResponse.status, 200);
  const rawPayload = await rawResponse.json();
  assert.equal(rawPayload.stats.total, 6);
  assert.deepEqual(new Set(rawPayload.rows.map((item) => item.domain)), new Set([
    "service-0.example.test", "service-1.example.test", "service-2.example.test"
  ]));
});

test("v4.11.27 uses offline ip2region settings, mirror fallback, SOCKS5 updates and private secrets", async (t) => {
  let lookupCalls = 0;
  let databaseDownloads = 0;
  const downloadCandidateSets = [];
  const messages = [];
  const xdbDirectory = await mkdtemp(path.join(tmpdir(), "dns-query-ip2region-api-"));
  t.after(() => rm(xdbDirectory, { recursive: true, force: true }));
  const app = createAppServer({
    configPath: ":memory:", logDatabasePath: ":memory:", notificationIntervalMs: 0,
    xdbPath: path.join(xdbDirectory, "geoip", "ip2region_v4.xdb"),
    ipDownload: async ({ candidates, validator, settings }) => {
      downloadCandidateSets.push(candidates.map((candidate) => candidate.url));
      const versionRequest = candidates.some((candidate) => candidate.url.includes("releases/latest"));
      const bytes = versionRequest ? Buffer.from(JSON.stringify({ tag_name: "v3.17.0" })) : buildIp2RegionXdb();
      if (!versionRequest) databaseDownloads += 1;
      return { bytes, validated: validator(bytes), source: candidates[0].label, connection: settings.connectionMode === "proxy" ? "proxy" : "direct" };
    },
    ipLookup: async (ip, provider) => {
      lookupCalls += 1;
      return {
        ip, country: "United States", countryCode: "US", region: "", city: "",
        timezone: "", asn: "AS15169", organization: "Google LLC", isp: "Google LLC",
        network: "8.8.8.0/24", flags: {}, provider
      };
    },
    ipResolver: async (hostname, lookupOptions) => {
      assert.equal(hostname, "example.com");
      assert.equal(lookupOptions.all, true);
      return [{ address: "8.8.4.4", family: 4 }];
    },
    telegramSender: async (channel, text) => {
      messages.push({ channel: channel.name, text });
      return { ok: true };
    }
  });
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const request = (url, init = {}) => fetch(base + url, {
    headers: { "content-type": "application/json", ...(init.headers || {}) }, ...init
  });

  assert.equal(addressScope("10.0.0.1").public, false);
  assert.equal(addressScope("8.8.8.8").public, true);
  assert.deepEqual(extractAnswerIps("8.8.8.8, 2001:4860:4860::8888, 8.8.8.8"), ["8.8.8.8", "2001:4860:4860::8888"]);
  assert.deepEqual(extractAnswerHostnames("https://example.com/path, cname.example.net."), ["example.com", "cname.example.net"]);

  const initialIpSettings = await (await request("/api/ip-info/settings")).json();
  assert.equal(initialIpSettings.proxyUrl, "");
  assert.equal(initialIpSettings.proxyEnabled, false);
  assert.equal(initialIpSettings.provider, "ip2region IPv4 XDB");
  assert.match(initialIpSettings.versionUrl, /api\.github\.com/);
  assert.match(initialIpSettings.databaseUrl, /\{version\}/);
  assert.equal(initialIpSettings.mirrorUrl, "");
  assert.equal(initialIpSettings.database.available, false);
  assert.equal(initialIpSettings.updatePolicy.includes("每 7 天"), true);
  assert.equal(initialIpSettings.scheduledCheck, true);
  assert.equal(initialIpSettings.autoUpdate, true);
  assert.equal(initialIpSettings.checkIntervalDays, 7);
  assert.equal(initialIpSettings.retryIntervalHours, 6);
  assert.equal(normalizeIpInfoSettings({ connectionMode: "proxy", proxyUrl: "socks5://10.0.0.1:1080" }).proxyUrl, "socks5://10.0.0.1:1080");
  const savedIpSettings = await (await request("/api/ip-info/settings", {
    method: "PUT",
    body: JSON.stringify({
      enabled: true, scheduledCheck: true, autoUpdate: false, checkIntervalDays: 14, retryIntervalHours: 12,
      connectionMode: "direct", versionUrl: "https://example.test/releases/latest",
      databaseUrl: "https://example.test/{version}/ip2region_v4.xdb", mirrorUrl: "https://mirror.example.com",
      proxyUrl: "http://10.0.0.1:7890", proxyUsername: "dns", proxyPassword: "secret-value"
    })
  })).json();
  assert.equal(savedIpSettings.proxyEnabled, true);
  assert.equal(savedIpSettings.scheduledCheck, true);
  assert.equal(savedIpSettings.autoUpdate, false);
  assert.equal(savedIpSettings.checkIntervalDays, 14);
  assert.equal(savedIpSettings.retryIntervalHours, 12);
  assert.equal(savedIpSettings.mirrorUrl, "https://mirror.example.com");
  assert.match(savedIpSettings.proxyPassword, /^••••••/);
  assert.doesNotMatch(savedIpSettings.proxyPassword, /secret-value/);
  const socksSettings = await (await request("/api/ip-info/settings", {
    method: "PUT",
    body: JSON.stringify({
      enabled: true, connectionMode: "proxy", proxyUrl: "socks5://10.0.0.1:1080",
      proxyUsername: "dns", proxyPassword: savedIpSettings.proxyPassword
    })
  })).json();
  assert.equal(socksSettings.proxyUrl, "socks5://10.0.0.1:1080");
  assert.equal(socksSettings.proxyEnabled, true);

  const versionResponse = await request("/api/ip-info/version", {
    method: "POST",
    body: JSON.stringify({
      enabled: true, connectionMode: "proxy", proxyUrl: "socks5://10.0.0.1:1080",
      proxyUsername: "dns", proxyPassword: socksSettings.proxyPassword,
      versionUrl: "https://example.test/releases/latest",
      databaseUrl: "https://example.test/{version}/ip2region_v4.xdb"
    })
  });
  assert.equal(versionResponse.status, 200);
  const versionPayload = await versionResponse.json();
  assert.equal(versionPayload.result.latest, "v3.17.0");
  assert.equal(versionPayload.result.templateExpanded, true);
  assert.match(versionPayload.result.resolvedDatabaseUrl, /v3\.17\.0/);
  assert.equal(versionPayload.database.remoteVersion, "v3.17.0");
  assert.equal(versionPayload.result.connection, "proxy");
  assert.equal(versionPayload.database.versionConnection, "proxy");
  assert.equal(downloadCandidateSets.at(-1)[0], "https://mirror.example.com/https://example.test/releases/latest");
  assert.ok(downloadCandidateSets.at(-1).some((url) => url === "https://example.test/releases/latest"));

  const downloadResponse = await request("/api/ip-info/download", {
    method: "POST",
    body: JSON.stringify({
      enabled: true, connectionMode: "proxy", proxyUrl: "socks5://10.0.0.1:1080",
      proxyUsername: "dns", proxyPassword: socksSettings.proxyPassword,
      versionUrl: "https://example.test/releases/latest",
      databaseUrl: "https://example.test/{version}/ip2region_v4.xdb"
    })
  });
  assert.equal(downloadResponse.status, 200);
  const downloadedIpDatabase = await downloadResponse.json();
  assert.equal(downloadedIpDatabase.result.status, "downloaded");
  assert.equal(downloadedIpDatabase.database.available, true);
  assert.equal(downloadedIpDatabase.database.version, "v3.17.0");
  assert.equal(downloadedIpDatabase.result.connection, "proxy");
  assert.equal(downloadedIpDatabase.database.databaseConnection, "proxy");
  assert.equal(databaseDownloads, 1);
  assert.ok(downloadCandidateSets.some((set) => set.includes(
    "https://mirror.example.com/https://example.test/v3.17.0/ip2region_v4.xdb"
  )));

  const updateResponse = await request("/api/ip-info/update", { method: "POST" });
  assert.equal(updateResponse.status, 200);
  const updatedIpDatabase = await updateResponse.json();
  assert.equal(updatedIpDatabase.result.status, "current");
  assert.equal(updatedIpDatabase.database.available, true);
  assert.equal(databaseDownloads, 1);

  const malformedName = await request("/api/ip-info/database", {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", "x-file-name": "%E0%A4%A" },
    body: buildIp2RegionXdb()
  });
  assert.equal(malformedName.status, 400);
  assert.match((await malformedName.json()).error, /文件名编码无效/);
  const invalidUpload = await request("/api/ip-info/database", {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent("broken.xdb") },
    body: Buffer.from("<html>not xdb</html>")
  });
  assert.equal(invalidUpload.status, 400);
  assert.match((await invalidUpload.json()).error, /ip2region XDB/);
  assert.equal((await (await request("/api/ip-info/settings")).json()).database.available, true);

  const firstIpInfo = await (await request("/api/ip-info?value=10.0.0.1%2C%208.8.8.8")).json();
  assert.equal(firstIpInfo.items.length, 2);
  assert.equal(firstIpInfo.items[0].source, "local");
  assert.equal(firstIpInfo.items[1].asn, "AS15169");
  assert.equal(lookupCalls, 1);
  const cachedIpInfo = await (await request("/api/ip-info?value=8.8.8.8")).json();
  assert.equal(cachedIpInfo.items[0].cached, true);
  assert.equal(lookupCalls, 2);
  const domainIpInfo = await (await request("/api/ip-info?value=example.com&refresh=1")).json();
  assert.equal(domainIpInfo.inputType, "domain");
  assert.equal(domainIpInfo.resolvedFrom, "example.com");
  assert.equal(domainIpInfo.items[0].ip, "8.8.4.4");
  assert.equal(domainIpInfo.items[0].resolvedFrom, "example.com");
  assert.equal(lookupCalls, 3);
  const batchIpInfo = await (await request("/api/ip-info/batch", {
    method: "POST", body: JSON.stringify({ values: ["8.8.8.8", "8.8.8.8", "1.1.1.1", "cname.example.com"] })
  })).json();
  assert.equal(batchIpInfo.results.length, 2);
  assert.equal(batchIpInfo.results[0].items[0].ip, "8.8.8.8");
  assert.equal(batchIpInfo.results[1].items[0].ip, "1.1.1.1");
  assert.equal(lookupCalls, 5);

  const channelResponse = await request("/api/notification-channels", {
    method: "POST",
    body: JSON.stringify({
      name: "家庭 DNS", botToken: "123456:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef",
      chatId: "-1001234567890", apiBaseUrl: "https://api.telegram.org", enabled: true
    })
  });
  assert.equal(channelResponse.status, 201);
  const channelId = (await channelResponse.json()).id;
  const notifications = await (await request("/api/notifications")).json();
  assert.match(notifications.channels[0].botToken, /^••••••/);
  assert.doesNotMatch(notifications.channels[0].botToken, /ABCDEFGHIJKLMNOPQRSTUVWXYZ/);
  const testResponse = await request(`/api/notification-test?id=${channelId}`, { method: "POST" });
  assert.equal(testResponse.status, 200);
  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /通知测试成功/);
  const duplicateResponse = await request(`/api/notification-channels/duplicate?id=${channelId}`, { method: "POST" });
  assert.equal(duplicateResponse.status, 201);
  const duplicatedChannels = (await duplicateResponse.json()).channels;
  assert.equal(duplicatedChannels.length, 2);
  assert.equal(duplicatedChannels.find((channel) => channel.id !== channelId).enabled, false);
  assert.ok(duplicatedChannels.every((channel) => channel.botToken.startsWith("••••••")));

  const rulesResponse = await request("/api/notification-settings", {
    method: "PUT",
    body: JSON.stringify({ enabled: true, upstreamFailureThreshold: 3, notifyRecovery: true })
  });
  assert.equal(rulesResponse.status, 200);
  assert.equal((await rulesResponse.json()).settings.upstreamFailureThreshold, 3);
  const backup = await (await request("/api/settings-backup")).json();
  assert.equal(backup.version, 4);
  assert.equal(backup.behavior.baselineDays, 7);
  assert.equal(backup.notifications.channels.length, 2);
  assert.ok(backup.notifications.channels.every((channel) => channel.botToken.startsWith("123456:")));
  assert.equal(backup.ipInfo.proxyPassword, "secret-value");

  const events = collectNotificationEvents({
    current: { current15: { originalFailureQueries: 4, dnsServiceFailures: 0, refused: 0, criticalSlow: 0, warningSlow: 0 } },
    incidents: [], connection: { lastIngestAgeSeconds: 0 }, maintenance: { status: "healthy" },
    settings: { ...(await (await request("/api/notifications")).json()).settings }, now: new Date("2026-08-02T12:00:00Z")
  });
  assert.ok(events.some((event) => event.key === "aggregate:upstream"));
  assert.match(notificationText(events[0]), /DNS 查询台提醒/);
});

test("query pages remain stable for equal timestamps with and without range pruning", async (t) => {
  const app = createAppServer({configPath:":memory:",logDatabasePath:":memory:",ingestToken:"page-test"});
  app.listen(0,"127.0.0.1");
  await once(app,"listening");
  t.after(()=>closeApp(app));
  const base = `http://127.0.0.1:${app.address().port}`;
  const timestamp = "2026-11-26T20:00:00.000Z";
  const events = Array.from({length:20},(_,i)=>envelope(entry({timestamp,
    question:{questionName:`page-${i}.example.test`,questionType:"A",questionClass:"IN"}
  })).events[0]);
  const response = await fetch(base+"/api/ingest",{method:"POST",
    headers:{"Content-Type":"application/json",authorization:"Bearer page-test"},body:JSON.stringify({events})});
  assert.equal(response.status,200);
  assert.equal((await response.json()).accepted,20);
  const ids = async (page, range={}) => {
    const result = await fetch(base+"/api/query",{method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({page,pageSize:10,includeExcluded:true,...range})});
    assert.equal(result.status,200);
    return (await result.json()).rows.map(row=>row.id);
  };
  const range={from:"2026-11-26T19:00:00.000Z",to:"2026-11-26T21:00:00.000Z"};
  const first=await ids(1,range);
  const second=await ids(2,range);
  assert.deepEqual(await ids(1),first);
  assert.deepEqual(await ids(2),second);
  assert.equal(new Set([...first,...second]).size,20);
});
