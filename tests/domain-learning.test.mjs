import assert from "node:assert/strict";
import test from "node:test";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CATALOG_FINGERPRINT,
  compileServiceCatalog,
  describeDomain,
  isRiskCategory,
  resolveCompiledCatalog,
  setLearnedEntries
} from "../domain-intelligence.mjs";
import {
  LEARNING_SCHEMA_VERSION,
  createDomainLearning,
  emptyLearningState,
  evaluateLearningEntries,
  learningSql,
  loadLearningCacheSync,
  mergeLearningRows,
  saveLearningCacheAtomic
} from "../domain-learning.mjs";

function learningRows({
  domain = "unknown-learning.test",
  days = 3,
  clients = 2,
  count = 10,
  anchors = ["api.amemv.com"],
  startDay = 20
} = {}) {
  const rows = [];
  for (let dayIndex = 0; dayIndex < days; dayIndex += 1) {
    const day = "2026-08-" + String(startDay + dayIndex).padStart(2, "0");
    for (let client = 1; client <= clients; client += 1) {
      const bucket = 10000 + dayIndex * 100 + client;
      rows.push({ client_ip: "10.0.0." + client, qname: domain, day, time_bucket: bucket, count });
      for (const anchor of anchors) {
        rows.push({ client_ip: "10.0.0." + client, qname: anchor, day, time_bucket: bucket, count: 1 });
      }
    }
  }
  return rows;
}

test("Domain Intelligence v2 uses exact-before-suffix indexes and keeps identity separate from custom risk", () => {
  const amap = describeDomain("aps.amap.com");
  assert.equal(amap.service, "高德地图");
  assert.equal(amap.vendor, "阿里巴巴");
  assert.equal(amap.role, "maps_location");
  assert.equal(amap.roleLabel, "地图 / 定位");
  assert.equal(amap.source, "builtin");
  assert.equal(amap.confidence, "confirmed");
  assert.equal(describeDomain("notamap.com").known, false);

  const compiled = compileServiceCatalog([
    { id: "parent", name: "Parent", vendor: "", role: "general", category: "general", infrastructure: true, domains: ["example.com"] },
    { id: "exact", name: "Exact", vendor: "", role: "general", category: "general", infrastructure: false, domains: [{ domain: "api.example.com", match: "exact" }] }
  ]);
  assert.equal(resolveCompiledCatalog("api.example.com", compiled).id, "exact");
  assert.equal(resolveCompiledCatalog("sub.api.example.com", compiled).id, "parent");

  const infrastructure = describeDomain("storage.googleapis.com");
  assert.equal(infrastructure.service, "Google 相关基础设施");
  assert.equal(infrastructure.infrastructure, true);
  assert.notEqual(infrastructure.service, "Google 地图");

  const custom = describeDomain("aps.amap.com", { fraud: "*.amap.com" });
  assert.equal(custom.service, "高德地图");
  assert.equal(custom.source, "builtin");
  assert.equal(custom.categorySource, "custom");
  assert.equal(custom.category, "fraud");
});

test("Learning promotes stable unique association, rejects sparse/conflicting evidence and uses stricter single-client thresholds", () => {
  const now = new Date("2026-08-27T00:00:00.000Z");
  let stable = mergeLearningRows(emptyLearningState(), learningRows(), now);
  assert.deepEqual(evaluateLearningEntries(stable, now).map((entry) => [entry.domain, entry.serviceId, entry.confidence]), [
    ["unknown-learning.test", "douyin", "medium"]
  ]);

  const sparse = mergeLearningRows(
    emptyLearningState(),
    learningRows({ domain: "sparse.test", days: 1, clients: 1, count: 2 }),
    now
  );
  assert.equal(evaluateLearningEntries(sparse, now).length, 0);

  const conflicting = mergeLearningRows(
    emptyLearningState(),
    learningRows({ domain: "shared-infra.test", days: 7, clients: 2, count: 20, anchors: ["api.amemv.com", "www.bilibili.com"] }),
    now
  );
  assert.equal(evaluateLearningEntries(conflicting, now).length, 0);

  const shortSingle = mergeLearningRows(
    emptyLearningState(),
    learningRows({ domain: "single-client.test", days: 3, clients: 1, count: 40 }),
    now
  );
  assert.equal(evaluateLearningEntries(shortSingle, now).length, 0);
  const sustainedSingle = mergeLearningRows(
    emptyLearningState(),
    learningRows({ domain: "single-client.test", days: 7, clients: 1, count: 20 }),
    now
  );
  assert.equal(evaluateLearningEntries(sustainedSingle, now)[0].confidence, "medium");

  const protectedInfrastructure = mergeLearningRows(emptyLearningState(), [
    ...learningRows({ domain: "1.0.0.127.in-addr.arpa" }),
    ...learningRows({ domain: "b.a.ip6.arpa" }),
    ...learningRows({ domain: "printer.local" }),
    ...learningRows({ domain: "invalid" }),
    ...learningRows({ domain: "bad..path" }),
    ...learningRows({ domain: "-bad.test" })
  ], now);
  assert.deepEqual(protectedInfrastructure.observations, {});
});

test("Learning evidence naturally decays and learned identity never creates a risk category", () => {
  const observedAt = new Date("2026-08-27T00:00:00.000Z");
  const state = mergeLearningRows(emptyLearningState(), learningRows(), observedAt);
  assert.equal(evaluateLearningEntries(state, observedAt).length, 1);
  assert.equal(evaluateLearningEntries(state, new Date("2026-11-01T00:00:00.000Z")).length, 0);

  setLearnedEntries([{ domain: "unknown-learning.test", serviceId: "douyin", confidence: "high" }]);
  const learned = describeDomain("api.unknown-learning.test");
  assert.equal(learned.source, "learned");
  assert.equal(learned.service, "字节跳动 相关服务");
  assert.equal(learned.associationService, "抖音");
  assert.equal(learned.category, "general");
  assert.equal(isRiskCategory(learned.category), false);
  setLearnedEntries([{ domain: "www.youtube.com", serviceId: "douyin", confidence: "high" }]);
  const builtin = describeDomain("www.youtube.com");
  assert.equal(builtin.source, "builtin");
  assert.equal(builtin.service, "YouTube");
  assert.equal(builtin.associationService, "");
  setLearnedEntries([{ domain: "sdk.open.talk.getui.net", serviceId: "douyin", confidence: "high" }]);
  const getui = describeDomain("sdk.open.talk.getui.net");
  assert.equal(getui.source, "builtin");
  assert.equal(getui.service, "个推消息推送");
  assert.equal(getui.category, "device");
  assert.equal(isRiskCategory(getui.category), false);
  setLearnedEntries([{ domain: "1.0.0.127.in-addr.arpa", serviceId: "douyin", confidence: "high" }]);
  assert.equal(describeDomain("1.0.0.127.in-addr.arpa").source, "builtin");
  assert.equal(describeDomain("1.0.0.127.in-addr.arpa").category, "network");
  setLearnedEntries([{ domain: "bad..path", serviceId: "douyin", confidence: "high" }]);
  assert.equal(describeDomain("bad..path").source, "unknown");
  setLearnedEntries([]);
});

test("Learning cache handles missing, valid, corrupt and incompatible files without losing the last valid file", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-domain-learning-"));
  const cachePath = path.join(directory, "domain-intelligence-learned.json");
  t.after(() => rm(directory, { recursive: true, force: true }));

  assert.equal(loadLearningCacheSync(cachePath).reason, "missing");
  const state = emptyLearningState();
  state.updatedAt = "2026-08-27T00:00:00.000Z";
  state.processedThrough = state.updatedAt;
  await saveLearningCacheAtomic(cachePath, state);
  assert.equal(loadLearningCacheSync(cachePath).loaded, true);
  const validBytes = await readFile(cachePath, "utf8");

  await assert.rejects(
    saveLearningCacheAtomic(cachePath, { ...state, updatedAt: "2026-08-28T00:00:00.000Z" }, {
      rename: async () => { throw new Error("simulated rename failure"); }
    }),
    /simulated rename failure/
  );
  assert.equal(await readFile(cachePath, "utf8"), validBytes);
  await assert.rejects(access(cachePath + ".tmp"));

  await writeFile(cachePath, "{broken");
  assert.equal(loadLearningCacheSync(cachePath).reason, "invalid");
  await writeFile(cachePath, JSON.stringify({ ...state, schemaVersion: LEARNING_SCHEMA_VERSION + 1 }));
  assert.match(loadLearningCacheSync(cachePath).error, /schema/);
  await writeFile(cachePath, JSON.stringify({ ...state, catalogFingerprint: "different" }));
  assert.match(loadLearningCacheSync(cachePath, CATALOG_FINGERPRINT).error, /fingerprint/);
});

test("Learning manager is bounded, applies exclusions, ignores blocked input in SQL and fails back without throwing", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-domain-learning-manager-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let sql = "";
  let params = [];
  const manager = createDomainLearning({
    cachePath: path.join(directory, "learned.json"),
    enabled: true,
    now: () => new Date("2026-08-27T00:00:00.000Z"),
    getExclusionFilter: () => ({ where: "qname <> ?", params: ["excluded.test"] }),
    logs: {
      async all(value, input) {
        sql = value;
        params = input;
        return learningRows();
      }
    }
  });
  const status = await manager.refresh(true);
  assert.equal(status.status, "ready");
  assert.match(sql, /response_type <> 'Blocked'/);
  assert.match(sql, /qname <> \?/);
  assert.equal(params.at(-1), "excluded.test");
  assert.ok(status.observedDomains <= 1500);
  assert.ok(status.learnedEntries <= 1000);

  const failing = createDomainLearning({
    cachePath: path.join(directory, "failure.json"),
    enabled: true,
    logs: { async all() { throw new Error("simulated DuckDB failure"); } }
  });
  const fallback = await failing.refresh(true);
  assert.equal(fallback.status, "error");
  assert.match(fallback.lastError, /DuckDB failure/);
  assert.match(learningSql("1 = 1"), /LIMIT 200000/);
  setLearnedEntries([]);
});
