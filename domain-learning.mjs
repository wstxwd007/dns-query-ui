import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  CATALOG_FINGERPRINT,
  CATALOG_VERSION,
  describeBuiltinDomain,
  getServiceById,
  isRiskCategory,
  isSystemInfrastructureRole,
  isValidDnsHostname,
  registrableDomain,
  setLearnedEntries
} from "./domain-intelligence.mjs";

export const LEARNING_SCHEMA_VERSION = 1;
export const LEARNING_REFRESH_MILLISECONDS = 24 * 60 * 60 * 1000;
export const LEARNING_ROLLING_DAYS = 60;
export const LEARNING_CANDIDATE_LIMIT = 1500;
export const LEARNING_ENTRY_LIMIT = 1000;
export const LEARNING_QUERY_ROW_LIMIT = 200000;
const LEARNING_POPULAR_DOMAIN_LIMIT = 4000;
const LEARNING_BOOTSTRAP_DAYS = 7;
const LEARNING_BATCH_DAYS = 7;

function number(value) {
  const result = Number(value || 0);
  return Number.isFinite(result) && result > 0 ? result : 0;
}

function validIso(value) {
  const timestamp = new Date(String(value || "")).getTime();
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : "";
}

export function emptyLearningState(catalogFingerprint = CATALOG_FINGERPRINT) {
  return {
    schemaVersion: LEARNING_SCHEMA_VERSION,
    catalogVersion: CATALOG_VERSION,
    catalogFingerprint,
    updatedAt: "",
    processedThrough: "",
    observations: {},
    entries: []
  };
}

function normalizedDay(day) {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(day || "")) ? String(day) : "";
}

function normalizeObservation(input) {
  const days = {};
  for (const [day, raw] of Object.entries(input?.days || {}).slice(0, LEARNING_ROLLING_DAYS + 2)) {
    const date = normalizedDay(day);
    if (!date || !raw || typeof raw !== "object") continue;
    const associations = {};
    for (const [serviceId, count] of Object.entries(raw.associations || {}).slice(0, 64)) {
      if (getServiceById(serviceId) && number(count)) associations[serviceId] = number(count);
    }
    days[date] = {
      actual: number(raw.actual),
      buckets: number(raw.buckets),
      clients: [...new Set((Array.isArray(raw.clients) ? raw.clients : []).map(String).filter(Boolean))].slice(0, 64),
      associations
    };
  }
  return { days };
}

function normalizeLoadedState(raw, catalogFingerprint) {
  if (!raw || typeof raw !== "object") throw new Error("Learning cache 不是有效对象");
  if (raw.schemaVersion !== LEARNING_SCHEMA_VERSION) throw new Error("Learning cache schema 不兼容");
  if (raw.catalogFingerprint !== catalogFingerprint) throw new Error("Learning cache catalog fingerprint 不匹配");
  const observations = {};
  for (const [domain, input] of Object.entries(raw.observations || {}).slice(0, LEARNING_CANDIDATE_LIMIT)) {
    if (!isValidDnsHostname(domain)) continue;
    const root = registrableDomain(domain);
    if (!root || root !== domain || describeBuiltinDomain(root).known) continue;
    observations[root] = normalizeObservation(input);
  }
  return {
    schemaVersion: LEARNING_SCHEMA_VERSION,
    catalogVersion: String(raw.catalogVersion || CATALOG_VERSION),
    catalogFingerprint,
    updatedAt: validIso(raw.updatedAt),
    processedThrough: validIso(raw.processedThrough),
    observations,
    entries: Array.isArray(raw.entries) ? raw.entries.slice(0, LEARNING_ENTRY_LIMIT) : []
  };
}

export function loadLearningCacheSync(cachePath, catalogFingerprint = CATALOG_FINGERPRINT) {
  const empty = emptyLearningState(catalogFingerprint);
  if (!cachePath) return { state: empty, loaded: false, reason: "disabled", error: "" };
  if (!existsSync(cachePath)) return { state: empty, loaded: false, reason: "missing", error: "" };
  try {
    const state = normalizeLoadedState(JSON.parse(readFileSync(cachePath, "utf8")), catalogFingerprint);
    return { state, loaded: true, reason: "loaded", error: "" };
  } catch (error) {
    return {
      state: empty,
      loaded: false,
      reason: "invalid",
      error: String(error?.message || "Learning cache 读取失败")
    };
  }
}

function cutoffDay(now, rollingDays = LEARNING_ROLLING_DAYS) {
  return new Date(now.getTime() - rollingDays * 86400000).toISOString().slice(0, 10);
}

function observationTotals(observation, minimumDay = "") {
  const clients = new Set();
  const associations = new Map();
  let actual = 0;
  let buckets = 0;
  let activeDays = 0;
  for (const [day, item] of Object.entries(observation?.days || {})) {
    if (minimumDay && day < minimumDay) continue;
    if (number(item.actual) > 0) activeDays += 1;
    actual += number(item.actual);
    buckets += number(item.buckets);
    for (const client of item.clients || []) clients.add(String(client));
    for (const [serviceId, count] of Object.entries(item.associations || {})) {
      associations.set(serviceId, (associations.get(serviceId) || 0) + number(count));
    }
  }
  return { actual, buckets, activeDays, clients: clients.size, associations };
}

export function pruneLearningState(input, now = new Date(), { isExternallyCovered = null } = {}) {
  const state = structuredClone(input || emptyLearningState());
  const minimumDay = cutoffDay(now);
  const candidates = [];
  for (const [domain, observation] of Object.entries(state.observations || {})) {
    if (typeof isExternallyCovered === "function" && isExternallyCovered(domain)) {
      delete state.observations[domain];
      continue;
    }
    for (const day of Object.keys(observation.days || {})) {
      if (day < minimumDay) delete observation.days[day];
    }
    const totals = observationTotals(observation);
    if (!totals.activeDays || !totals.actual) {
      delete state.observations[domain];
      continue;
    }
    candidates.push({ domain, observation, ...totals });
  }
  candidates.sort((left, right) =>
    right.actual - left.actual
    || right.activeDays - left.activeDays
    || right.clients - left.clients
    || left.domain.localeCompare(right.domain)
  );
  state.observations = Object.fromEntries(
    candidates.slice(0, LEARNING_CANDIDATE_LIMIT).map((item) => [item.domain, item.observation])
  );
  return state;
}

function eligibleUnknownRoot(qname, isExternallyCovered = null) {
  if (!isValidDnsHostname(qname)) return "";
  const root = registrableDomain(qname);
  if (!root || !root.includes(".") || root.endsWith(".arpa")) return "";
  if (describeBuiltinDomain(qname).known) return "";
  if (typeof isExternallyCovered === "function" && (isExternallyCovered(qname) || isExternallyCovered(root))) return "";
  return root;
}

export function mergeLearningRows(input, rows, now = new Date(), { isExternallyCovered = null } = {}) {
  const state = pruneLearningState(input || emptyLearningState(), now, { isExternallyCovered });
  const buckets = new Map();
  for (const row of Array.isArray(rows) ? rows.slice(0, LEARNING_QUERY_ROW_LIMIT) : []) {
    const client = String(row.client_ip || row.clientIp || "").trim();
    const qname = String(row.qname || "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
    const day = normalizedDay(row.day || String(row.timestamp || "").slice(0, 10));
    const bucket = String(row.time_bucket ?? row.bucket ?? "");
    const count = number(row.count);
    if (!client || !qname || !day || !bucket || !count) continue;
    const key = `${client}|${bucket}`;
    const current = buckets.get(key) || { client, day, anchors: new Set(), unknown: new Map() };
    const builtin = describeBuiltinDomain(qname);
    if (builtin.known && !builtin.infrastructure && !isRiskCategory(builtin.category)) {
      current.anchors.add(builtin.serviceId);
    } else if (!builtin.known) {
      const root = eligibleUnknownRoot(qname, isExternallyCovered);
      if (root) current.unknown.set(root, (current.unknown.get(root) || 0) + count);
    }
    buckets.set(key, current);
  }

  for (const bucket of buckets.values()) {
    for (const [domain, actual] of bucket.unknown) {
      const observation = state.observations[domain] || { days: {} };
      const day = observation.days[bucket.day] || { actual: 0, buckets: 0, clients: [], associations: {} };
      day.actual += actual;
      day.buckets += 1;
      if (!day.clients.includes(bucket.client) && day.clients.length < 64) day.clients.push(bucket.client);
      for (const serviceId of bucket.anchors) {
        day.associations[serviceId] = number(day.associations[serviceId]) + 1;
      }
      observation.days[bucket.day] = day;
      state.observations[domain] = observation;
    }
  }
  return pruneLearningState(state, now, { isExternallyCovered });
}

function learnedConfidence({ actual, activeDays, clients, ratio, gap }) {
  if (clients <= 1) {
    if (actual >= 200 && activeDays >= 14 && ratio >= 0.95 && gap >= 0.35) return "high";
    if (actual >= 80 && activeDays >= 7 && ratio >= 0.90 && gap >= 0.30) return "medium";
    return "";
  }
  if (actual >= 100 && activeDays >= 7 && ratio >= 0.85 && gap >= 0.30) return "high";
  if (actual >= 20 && activeDays >= 3 && ratio >= 0.65 && gap >= 0.20) return "medium";
  return "";
}

export function evaluateLearningEntries(input, now = new Date(), { isExternallyCovered = null } = {}) {
  const state = pruneLearningState(input || emptyLearningState(), now, { isExternallyCovered });
  const entries = [];
  for (const [domain, observation] of Object.entries(state.observations)) {
    const totals = observationTotals(observation);
    if (!totals.buckets) continue;
    const ranked = [...totals.associations.entries()]
      .map(([serviceId, count]) => ({ serviceId, count }))
      .sort((left, right) => right.count - left.count || left.serviceId.localeCompare(right.serviceId));
    const best = ranked[0];
    if (!best) continue;
    const second = ranked[1]?.count || 0;
    const ratio = best.count / totals.buckets;
    const secondRatio = second / totals.buckets;
    const gap = ratio - secondRatio;
    const service = getServiceById(best.serviceId);
    if (!service || service.infrastructure || isSystemInfrastructureRole(service.role) || isRiskCategory(service.category)) continue;
    const confidence = learnedConfidence({ ...totals, ratio, gap });
    if (!confidence) continue;
    entries.push({
      domain,
      serviceId: service.id,
      confidence,
      evidence: {
        actual: totals.actual,
        activeDays: totals.activeDays,
        clients: totals.clients,
        buckets: totals.buckets,
        associatedBuckets: best.count,
        secondBuckets: second
      }
    });
  }
  return entries
    .sort((left, right) =>
      Number(right.confidence === "high") - Number(left.confidence === "high")
      || right.evidence.actual - left.evidence.actual
      || right.evidence.activeDays - left.evidence.activeDays
      || left.domain.localeCompare(right.domain)
    )
    .slice(0, LEARNING_ENTRY_LIMIT);
}

function cachePayload(state) {
  return {
    schemaVersion: LEARNING_SCHEMA_VERSION,
    catalogVersion: CATALOG_VERSION,
    catalogFingerprint: state.catalogFingerprint || CATALOG_FINGERPRINT,
    updatedAt: validIso(state.updatedAt),
    processedThrough: validIso(state.processedThrough),
    observations: state.observations || {},
    entries: Array.isArray(state.entries) ? state.entries.slice(0, LEARNING_ENTRY_LIMIT) : []
  };
}

export async function saveLearningCacheAtomic(cachePath, state, operations = {}) {
  if (!cachePath) throw new Error("Learning cache path 未配置");
  const fs = {
    mkdir: operations.mkdir || mkdir,
    readFile: operations.readFile || readFile,
    rename: operations.rename || rename,
    unlink: operations.unlink || unlink,
    writeFile: operations.writeFile || writeFile
  };
  const temporaryPath = `${cachePath}.tmp`;
  const payload = cachePayload(state);
  await fs.mkdir(path.dirname(cachePath), { recursive: true });
  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(payload)}\n`, { mode: 0o600 });
    const validation = JSON.parse(await fs.readFile(temporaryPath, "utf8"));
    normalizeLoadedState(validation, payload.catalogFingerprint);
    await fs.rename(temporaryPath, cachePath);
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw error;
  }
  return payload;
}

export function learningSql(exclusionWhere = "1 = 1") {
  return `
    WITH eligible AS (
      SELECT timestamp, client_ip, lower(rtrim(qname, '.')) AS qname
      FROM all_logs
      WHERE timestamp >= ? AND timestamp < ?
        AND response_type <> 'Blocked' AND client_ip <> '' AND qname <> ''
        AND ${exclusionWhere}
    ), popular_domains AS (
      SELECT qname
      FROM eligible
      GROUP BY qname
      ORDER BY COUNT(*) DESC, qname ASC
      LIMIT ${LEARNING_POPULAR_DOMAIN_LIMIT}
    )
    SELECT eligible.client_ip, eligible.qname,
      strftime(CAST(eligible.timestamp AS TIMESTAMP) + INTERVAL '8 hours', '%Y-%m-%d') AS day,
      FLOOR(epoch(CAST(eligible.timestamp AS TIMESTAMP)) / 600) AS time_bucket,
      COUNT(*) AS count
    FROM eligible
    INNER JOIN popular_domains USING (qname)
    GROUP BY eligible.client_ip, eligible.qname, day, time_bucket
    ORDER BY day, time_bucket, eligible.client_ip, eligible.qname
    LIMIT ${LEARNING_QUERY_ROW_LIMIT}
  `;
}

export function createDomainLearning(options = {}) {
  const cachePath = String(options.cachePath || "");
  const enabled = options.enabled === undefined ? Boolean(cachePath) : Boolean(options.enabled);
  const fingerprint = String(options.catalogFingerprint || CATALOG_FINGERPRINT);
  const applyEntries = options.applyEntries || setLearnedEntries;
  const isExternallyCovered = typeof options.isExternallyCovered === "function" ? options.isExternallyCovered : null;
  const now = options.now || (() => new Date());
  const loaded = enabled
    ? loadLearningCacheSync(cachePath, fingerprint)
    : { state: emptyLearningState(fingerprint), loaded: false, reason: "disabled", error: "" };
  let state = loaded.state;
  let running = null;
  let runtime = {
    status: enabled ? (loaded.error ? "fallback" : loaded.loaded ? "ready" : "idle") : "disabled",
    lastRunAt: "",
    lastSuccessAt: state.updatedAt,
    lastError: loaded.error,
    loadReason: loaded.reason,
    durationMs: null
  };
  applyEntries(state.entries);

  const status = () => ({
    enabled,
    status: runtime.status,
    lastRunAt: runtime.lastRunAt,
    lastSuccessAt: runtime.lastSuccessAt,
    lastError: runtime.lastError,
    durationMs: runtime.durationMs,
    processedThrough: state.processedThrough,
    learnedUpdatedAt: state.updatedAt,
    learnedEntries: state.entries.length,
    observedDomains: Object.keys(state.observations).length,
    rollingDays: LEARNING_ROLLING_DAYS,
    candidateLimit: LEARNING_CANDIDATE_LIMIT,
    entryLimit: LEARNING_ENTRY_LIMIT,
    refreshHours: 24,
    catalogVersion: CATALOG_VERSION,
    catalogFingerprint: fingerprint
  });

  const refresh = (force = false) => {
    if (!enabled || !options.logs) return Promise.resolve(status());
    if (running) return running;
    const current = now();
    const updatedAt = new Date(state.updatedAt).getTime();
    if (!force && Number.isFinite(updatedAt) && current.getTime() - updatedAt < LEARNING_REFRESH_MILLISECONDS) {
      return Promise.resolve(status());
    }
    running = (async () => {
      const startedAt = Date.now();
      runtime = { ...runtime, status: "running", lastRunAt: current.toISOString(), lastError: "" };
      try {
        const rollingStart = new Date(current.getTime() - LEARNING_ROLLING_DAYS * 86400000);
        const bootstrapStart = new Date(current.getTime() - LEARNING_BOOTSTRAP_DAYS * 86400000);
        const processed = new Date(state.processedThrough);
        const processedTime = processed.getTime();
        const start = Number.isFinite(processedTime) && processed > rollingStart && processed <= current
          ? processed
          : bootstrapStart;
        const end = new Date(Math.min(current.getTime(), start.getTime() + LEARNING_BATCH_DAYS * 86400000));
        const exclusion = options.getExclusionFilter?.() || { where: "1 = 1", params: [] };
        const rows = await options.logs.all(
          learningSql(exclusion.where || "1 = 1"),
          [start.toISOString(), end.toISOString(), ...(exclusion.params || [])]
        );
        let next = mergeLearningRows(state, rows, current, { isExternallyCovered });
        next.catalogVersion = CATALOG_VERSION;
        next.catalogFingerprint = fingerprint;
        next.updatedAt = current.toISOString();
        next.processedThrough = end.toISOString();
        next.entries = evaluateLearningEntries(next, current, { isExternallyCovered });
        await saveLearningCacheAtomic(cachePath, next, options.fileOperations);
        state = next;
        applyEntries(state.entries);
        runtime = {
          ...runtime,
          status: "ready",
          lastSuccessAt: current.toISOString(),
          lastError: "",
          durationMs: Date.now() - startedAt
        };
        options.operationalLog?.(`域名本机学习完成：观察 ${Object.keys(state.observations).length} 个域名，形成 ${state.entries.length} 条关联`);
      } catch (error) {
        runtime = {
          ...runtime,
          status: "error",
          lastError: String(error?.message || "域名本机学习失败"),
          durationMs: Date.now() - startedAt
        };
        options.operationalError?.("域名本机学习失败，继续使用当前内置情报", error);
      } finally {
        running = null;
      }
      return status();
    })();
    return running;
  };

  return { refresh, status };
}
