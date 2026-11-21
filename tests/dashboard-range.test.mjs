import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DuckLogStore } from "../duck-log-store.mjs";
import { createAppServer } from "../server.mjs";
import { once } from "node:events";

test("Dashboard archive pruning is exact for hot/cold/mixed, Shanghai boundaries and missing metadata", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "dashboard-range-"));
  const store = new DuckLogStore({ databasePath: path.join(root, "hot.duckdb"), archiveDirectory: path.join(root, "archive") });
  await store.init();
  t.after(async () => { await store.close(); await rm(root, { recursive: true, force: true }); });
  const times = ["2026-01-31T15:59:59.999Z", "2026-01-31T16:00:00.000Z", "2026-02-01T00:00:00.000Z", "2026-02-02T12:00:00.000Z"];
  const item = (timestamp, index) => ({ eventHash: `event-${index}`, timestamp, clientIp: `10.0.0.${index + 2}`,
    responseType: index === 1 ? "Blocked" : "Recursive", responseRtt: 20, rcode: "NoError", qname: `${index}.test`,
    qtype: "A", qclass: "IN", protocol: "Udp", answers: "", rawJson: "{}", createdAt: timestamp });
  await store.ingest(times.map(item));
  await store.archiveDay("2026-01-31");
  await store.archiveDay("2026-02-01");
  // No Rollup fast path is assumed: archive rows and missing buckets stay exact.
  await store.exec("DELETE FROM diagnostic_rollups_5m");
  const sql = "SELECT * FROM all_logs WHERE timestamp >= ? AND timestamp < ? AND qname <> ? ORDER BY timestamp, event_hash";
  const compare = async (start, end, expectedFiles) => {
    const params = [start, end, "excluded.test"];
    const expected = await store.all(sql, params);
    const actual = await store.dashboardRead("all", sql, params, { start, end });
    assert.deepEqual(actual, expected);
    assert.equal(store.dashboardFilesBound, expectedFiles);
    return actual;
  };
  assert.equal((await compare("2026-02-02T00:00:00.000Z", "2026-02-03T00:00:00.000Z", 0)).length, 1);
  assert.equal((await compare(times[1], "2026-02-01T00:00:00.001Z", 2)).length, 2);
  assert.equal((await compare("2026-01-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z", 2)).length, 4);
  assert.equal((await compare("2027-01-01T00:00:00.000Z", "2027-01-02T00:00:00.000Z", 0)).length, 0);
  // Missing manifest or inconsistent file metadata must retain the file.
  await store.exec("DELETE FROM archive_manifest WHERE archive_day = '2026-01-31'");
  await store.refreshView();
  await compare("2026-02-02T00:00:00.000Z", "2026-02-03T00:00:00.000Z", 1);
  await store.exec("UPDATE archive_manifest SET file_bytes = 0");
  await store.refreshView();
  await compare("2026-02-02T00:00:00.000Z", "2026-02-03T00:00:00.000Z", 2);
  // Rebuilding the ordinary view invalidates the scoped view after archiving.
  await store.discoverArchives();
  await store.archiveDay("2026-02-02");
  assert.equal((await compare("2026-01-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z", 3)).length, 4);
});

test("complete Dashboard contract matches unpruned reads across Shanghai month boundary and all storage cases", async (t) => {
  const NativeDate = Date;
  const now = NativeDate.parse("2026-02-01T00:05:00.000Z");
  globalThis.Date = class extends NativeDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  t.after(() => { globalThis.Date = NativeDate; });
  const stable = (value) => Array.isArray(value) ? value.map(stable) : value && typeof value === "object"
    ? Object.fromEntries(Object.entries(value).filter(([key]) => !["generatedAt", "updatedAt"].includes(key)).map(([key, item]) => [key, stable(item)])) : value;
  for (const scenario of ["hot", "cold", "mixed", "empty"]) await t.test(scenario, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "dashboard-contract-"));
    const apps = [];
    try {
      for (const pruned of [false, true]) {
        const folder = path.join(root, String(pruned));
        const app = createAppServer({ configPath: ":memory:", logDatabasePath: path.join(folder, "hot.duckdb"),
          archiveDirectory: path.join(folder, "archive"), ingestToken: "contract", learningEnabled: false });
        apps.push(app);
        if (!pruned) for (const method of ["get", "all"]) {
          const original = app.logs[method].bind(app.logs);
          app.logs[method] = (sql, params) => original(sql, params);
        }
        app.listen(0, "127.0.0.1"); await once(app, "listening");
        app.base = `http://127.0.0.1:${app.address().port}`;
        for (let attempt = 0; attempt < 1000; attempt += 1) {
          const state = await (await fetch(app.base + "/api/settings")).json();
          if (!["pending", "running"].includes(state.maintenance?.status)) break;
          if (attempt === 999) throw new Error("startup maintenance timeout");
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const events = scenario === "empty" ? [] : [
          "2026-01-31T15:59:59.999Z", "2026-01-31T16:00:00.000Z", "2026-02-01T00:00:00.000Z", "2026-02-01T00:01:00.000Z",
          "2026-01-12T00:00:00.000Z", "2025-11-13T00:00:00.000Z"
        ].map((timestamp, index) => ({ Timestamp: timestamp, Properties: {}, RenderedMessage: JSON.stringify({
          timestamp, clientIp: "10.0.0.2", protocol: "Udp", responseType: index === 1 ? "Blocked" : "Recursive",
          responseCode: "NoError", responseRtt: index === 2 ? 2000 : 20,
          question: { questionName: `boundary-${index}.test`, questionType: "A", questionClass: "IN" }, answers: []
        }) }));
        const response = await fetch(app.base + "/api/ingest", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer contract" }, body: JSON.stringify({ events }) });
        assert.equal(response.status, 200);
        if (["cold", "mixed"].includes(scenario)) await app.logs.call("archiveDay", "2026-01-31");
        if (["cold", "mixed"].includes(scenario)) for (const day of ["2026-01-12", "2025-11-13"]) await app.logs.call("archiveDay", day);
        if (scenario === "cold") await app.logs.call("archiveDay", "2026-02-01");
        await app.logs.call("exec", "DELETE FROM diagnostic_rollups_5m");
      }
      for (const excluded of [false, true]) {
        if (excluded) for (const app of apps) {
          const response = await fetch(app.base + "/api/stat-exclusions", { method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ type: "domain", value: "boundary-0.test" }) });
          assert.equal(response.status, 201);
        }
        // Different keys can interleave in the FIFO Worker; each scoped view
        // must remain bound until its own query completes.
        await Promise.all(["1h", "24h", "7d", "30d", "1y", "custom"].map(async (range) => {
          const params = new URLSearchParams({ range, ...(range === "custom" ? {
            from: "2026-01-31T15:59:59.998Z", to: "2026-02-01T00:05:00.000Z"
          } : {}) });
          const [baseline, candidate] = await Promise.all(apps.map(async (app) => {
            const response = await fetch(`${app.base}/api/dashboard?${params}`);
            assert.equal(response.status, 200); return stable(await response.json());
          }));
          assert.deepEqual(candidate, baseline, `${scenario}/${range}/excluded=${excluded}`);
          assert.equal(candidate.summary.actualQueries, candidate.summary.total - candidate.summary.blocked);
          if (scenario !== "empty" && ["7d", "30d"].includes(range)) {
            assert.ok(candidate.series.reduce((sum, bucket) => sum + bucket.total, 0) > candidate.summary.total,
              "expanded trend must retain archive days outside the summary range");
          }
        }));
      }
    } finally {
      for (const app of apps) { await new Promise((resolve) => app.close(resolve)); await app.closeStorage(); }
      await rm(root, { recursive: true, force: true });
    }
  });
});
