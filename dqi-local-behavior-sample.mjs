import { createHmac, randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { isIP } from "node:net";
import { normalizeDqiDomain } from "./dqi-readonly-adapter.mjs";

export const MAX_BEHAVIOR_SAMPLE_EVENTS = 500_000;
const MAX_QUERY_COUNT = 1_000_000_000_000;

function readKey(filePath) {
  const stat = lstatSync(filePath);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("DQI_BEHAVIOR_KEY_FILE_INVALID");
  const key = readFileSync(filePath);
  if (key.length !== 32) throw new Error("DQI_BEHAVIOR_KEY_FILE_INVALID");
  return key;
}

export function loadOrCreateBehaviorKey(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) throw new Error("DQI_BEHAVIOR_KEY_PATH_REQUIRED");
  const target = path.resolve(filePath);
  if (existsSync(target)) return readKey(target);
  mkdirSync(path.dirname(target), { recursive: true });
  try {
    writeFileSync(target, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
  }
  const key = readKey(target);
  try { chmodSync(target, 0o600); } catch { /* best effort on non-POSIX filesystems */ }
  return key;
}

function parseUtc(value) {
  if (typeof value === "string" && !/(?:Z|[+-]\\d{2}:\\d{2})$/i.test(value.trim())) {
    throw new Error("DQI_BEHAVIOR_SAMPLE_TIMESTAMP_INVALID");
  }
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new Error("DQI_BEHAVIOR_SAMPLE_TIMESTAMP_INVALID");
  return date;
}

export function createLocalBehaviorSample(rows, { key, days = 7, asOf = new Date() } = {}) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("DQI_BEHAVIOR_KEY_INVALID");
  if (![7, 30].includes(days)) throw new Error("DQI_BEHAVIOR_WINDOW_INVALID");
  if (!Array.isArray(rows) || rows.length > MAX_BEHAVIOR_SAMPLE_EVENTS) {
    throw new Error("DQI_BEHAVIOR_SAMPLE_LIMIT");
  }
  const end = parseUtc(asOf);
  const start = new Date(end.getTime() - days * 86400000);
  const aggregates = new Map();
  let acceptedRows = 0;
  let excludedRows = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") throw new Error("DQI_BEHAVIOR_SAMPLE_ROW_INVALID");
    const stamp = parseUtc(row.bucket_start ?? row.bucketStart);
    if (stamp < start || stamp > end) { excludedRows++; continue; }
    const ip = String(row.client_ip ?? row.clientIp ?? "").trim();
    if (!ip || isIP(ip) === 0 || ip.includes("%")) throw new Error("DQI_BEHAVIOR_SAMPLE_CLIENT_INVALID");
    // URL's host parser canonicalizes equivalent IPv6 spellings before HMAC.
    const host = new URL(`http://${ip.includes(":") ? `[${ip}]` : ip}/`).hostname;
    const canonicalIp = host.startsWith("[") ? host.slice(1, -1) : host;
    const domain = normalizeDqiDomain(row.domain);
    if (!domain) throw new Error("DQI_BEHAVIOR_SAMPLE_DOMAIN_INVALID");
    const count = Number(row.query_count ?? row.queryCount);
    if (!Number.isSafeInteger(count) || count < 1 || count > MAX_QUERY_COUNT) {
      throw new Error("DQI_BEHAVIOR_SAMPLE_COUNT_INVALID");
    }
    const deviceKey = createHmac("sha256", key).update(canonicalIp).digest("hex").slice(0, 32);
    const bucket = new Date(stamp);
    bucket.setUTCMinutes(0, 0, 0);
    const bucketStart = bucket.toISOString().replace(".000Z", "Z");
    const aggregateKey = [deviceKey, bucketStart, domain].join("|");
    const total = (aggregates.get(aggregateKey) || 0) + count;
    if (total > MAX_QUERY_COUNT) throw new Error("DQI_BEHAVIOR_SAMPLE_COUNT_INVALID");
    aggregates.set(aggregateKey, total);
    acceptedRows++;
    if (aggregates.size > MAX_BEHAVIOR_SAMPLE_EVENTS) throw new Error("DQI_BEHAVIOR_SAMPLE_LIMIT");
  }
  const events = [...aggregates.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([keyValue, queryCount]) => {
    const [device_key, bucket_start, domain] = keyValue.split("|");
    return { device_key, bucket_start, domain, query_count: queryCount };
  });
  return {
    format: "dqi-local-behavior-sample-v1",
    generated_at: end.toISOString(),
    window: {
      days, start: start.toISOString(), end: end.toISOString(), timezone: "UTC",
      boundary: "inclusive"
    },
    privacy: {
      device_key: "HMAC-SHA256-128(local-secret, client-IP)",
      raw_client_ip_included: false,
      hmac_key_included: false,
      raw_dns_records_included: false
    },
    stats: { aggregate_rows_read: rows.length, accepted_rows: acceptedRows,
      excluded_outside_window: excludedRows, events: events.length },
    events
  };
}
