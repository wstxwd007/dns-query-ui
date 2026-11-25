/**
 * Local-only exporter from the UI's real all_logs view to the DQI behavior CSV contract.
 * Raw client IPs are used only in memory for HMAC pseudonymization and are never emitted.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { chmod, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { normalizeDqiDomain } from './dqi-readonly-adapter.mjs';

export const DQI_BEHAVIOR_HMAC_KEY = '/data/dqi-behavior-hmac.key';
export const DQI_BEHAVIOR_CSV_HEADER = 'device_key,bucket_start,normalized_domain,query_count,device_type,device_vendor';
export const DQI_BEHAVIOR_MAX_ROWS = 500_000;
const MAX_QUERY_COUNT = 1_000_000_000_000;
const KEY_BYTES = 32;
const DOMAIN_SEPARATOR = 'dqi-device-behavior-v1\0';
const IDENTITY_SEPARATOR = 'dqi-device-identity-v1\0';
const DEVICE_TYPES = new Set(['phone','tablet','pc','router','nas','game','tv','monitor','container','wearable','smart_home','iot','other']);
const DEVICE_VENDORS = new Set(['vivo','xiaomi','huawei','honor','oppo','oneplus','realme','zte','apple','samsung','motorola','google','unknown']);
const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(code) {
  throw Object.assign(new Error(code), { code });
}

export async function loadOrCreateBehaviorHmacKey(path = DQI_BEHAVIOR_HMAC_KEY) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  let key;
  try {
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink()) fail('DQI_BEHAVIOR_KEY_INVALID');
    key = await readFile(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const candidate = randomBytes(KEY_BYTES);
    try {
      await writeFile(path, candidate, { flag: 'wx', mode: 0o600 });
      key = candidate;
    } catch (writeError) {
      if (writeError.code !== 'EEXIST') throw writeError;
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink()) fail('DQI_BEHAVIOR_KEY_INVALID');
      key = await readFile(path);
    }
  }
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) fail('DQI_BEHAVIOR_KEY_INVALID');
  await chmod(path, 0o600);
  return Buffer.from(key);
}

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:00\.000Z$/.test(value)) {
    fail('DQI_BEHAVIOR_BUCKET_INVALID');
  }
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString() !== value) {
    fail('DQI_BEHAVIOR_BUCKET_INVALID');
  }
  return parsed;
}

function csvField(value) {
  const text = String(value);
  return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
}

function canonicalClientIp(clientIp) {
  const value = String(clientIp || '').trim().toLowerCase();
  const family = isIP(value);
  if (!value || family === 0 || value.includes('%')) fail('DQI_BEHAVIOR_DEVICE_INVALID');
  if (family === 4) return value;
  try {
    const hostname = new URL('http://[' + value + ']/').hostname;
    if (!hostname.startsWith('[') || !hostname.endsWith(']')) fail('DQI_BEHAVIOR_DEVICE_INVALID');
    return hostname.slice(1, -1).toLowerCase();
  } catch {
    fail('DQI_BEHAVIOR_DEVICE_INVALID');
  }
}

function pseudonym(clientIp, key, stableIdentity) {
  const canonical = canonicalClientIp(clientIp);
  if (typeof stableIdentity === 'string' && DEVICE_ID_RE.test(stableIdentity)) {
    return createHmac('sha256', key).update(IDENTITY_SEPARATOR, 'utf8').update(stableIdentity.toLowerCase(), 'utf8').digest('hex');
  }
  return createHmac('sha256', key).update(DOMAIN_SEPARATOR, 'utf8').update(canonical, 'utf8').digest('hex');
}

/**
 * Export 7/30 days of successful local DNS queries from the existing DuckDB all_logs view.
 * The caller supplies the exact statistics exclusion filter already used by Behavior.
 */
export async function exportDqiBehaviorBuckets({
  logs,
  exclusionFilter,
  hmacKey,
  deviceIdentityByClientIp = {},
  deviceTypeByClientIp = {},
  deviceVendorByClientIp = {},
  windowDays = 7,
  bucketMinutes = 5,
  now = new Date()
} = {}) {
  if (!logs || typeof (logs.behaviorAll || logs.all) !== 'function') fail('DQI_BEHAVIOR_LOG_READER_REQUIRED');
  if (!Buffer.isBuffer(hmacKey) || hmacKey.length !== KEY_BYTES) fail('DQI_BEHAVIOR_KEY_INVALID');
  if (![7, 30].includes(windowDays) || ![5, 15, 60].includes(bucketMinutes)) fail('DQI_BEHAVIOR_RANGE_INVALID');

  const asOf = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (!Number.isFinite(asOf.getTime())) fail('DQI_BEHAVIOR_RANGE_INVALID');
  const end = asOf.toISOString();
  const start = new Date(asOf.getTime() - windowDays * 86_400_000).toISOString();
  const filter = typeof exclusionFilter?.where === 'string' && exclusionFilter.where.trim()
    ? exclusionFilter.where : '1 = 1';
  const filterParams = Array.isArray(exclusionFilter?.params) ? exclusionFilter.params : [];
  const bucketExpression = "strftime(" +
    "date_trunc('minute', CAST(timestamp AS TIMESTAMP)) " +
    "- (CAST(EXTRACT(minute FROM CAST(timestamp AS TIMESTAMP)) AS INTEGER) % " + bucketMinutes + ") * INTERVAL '1 minute', " +
    "'%Y-%m-%dT%H:%M:%S.000Z')";

  const read = (logs.behaviorAll || logs.all).bind(logs);
  const rows = await read(
    "SELECT client_ip, " + bucketExpression + " AS bucket_start, " +
    "lower(rtrim(qname, '.')) AS normalized_domain, COUNT(*) AS query_count " +
    "FROM all_logs " +
    "WHERE timestamp >= ? AND timestamp < ? " +
    "AND client_ip <> '' AND qname <> '' AND response_type <> 'Blocked' AND rcode = 'NoError' " +
    "AND " + filter + " " +
    "GROUP BY client_ip, bucket_start, normalized_domain " +
    "ORDER BY client_ip, bucket_start, normalized_domain LIMIT ?",
    [start, end, ...filterParams, DQI_BEHAVIOR_MAX_ROWS + 1]
  );

  if (!Array.isArray(rows) || rows.length > DQI_BEHAVIOR_MAX_ROWS) fail('DQI_BEHAVIOR_EXPORT_LIMIT');

  const output = [DQI_BEHAVIOR_CSV_HEADER];
  const aggregates = new Map();
  const seenSourceEvents = new Set();
  const devices = new Set();
  const domains = new Set();
  const deviceTypeCounts = Object.create(null);
  const deviceVendorCounts = Object.create(null);
  let excludedDomains = 0;
  for (const row of rows) {
    const deviceKey = pseudonym(row.client_ip, hmacKey, deviceIdentityByClientIp?.[row.client_ip]);
    const rawDeviceType = deviceTypeByClientIp?.[row.client_ip];
    const deviceType = DEVICE_TYPES.has(rawDeviceType) ? rawDeviceType : 'unknown';
    const rawDeviceVendor = deviceVendorByClientIp?.[row.client_ip];
    const deviceVendor = DEVICE_VENDORS.has(rawDeviceVendor) ? rawDeviceVendor : 'unknown';
    const bucket = String(row.bucket_start || '');
    const bucketDate = timestamp(bucket);
    if (bucketDate.getUTCMinutes() % bucketMinutes !== 0) fail('DQI_BEHAVIOR_BUCKET_INVALID');
    const domain = normalizeDqiDomain(String(row.normalized_domain || ''));
    if (!domain) {
      excludedDomains += 1;
      continue;
    }
    const queryCount = Number(row.query_count);
    if (!Number.isSafeInteger(queryCount) || queryCount < 1 || queryCount > MAX_QUERY_COUNT) {
      fail('DQI_BEHAVIOR_COUNT_INVALID');
    }
    const sourceEventKey = canonicalClientIp(row.client_ip) + '|' + bucket + '|' + domain;
    if (seenSourceEvents.has(sourceEventKey)) fail('DQI_BEHAVIOR_DUPLICATE_EVENT');
    seenSourceEvents.add(sourceEventKey);
    const eventKey = deviceKey + '|' + bucket + '|' + domain;
    const existing = aggregates.get(eventKey);
    if (existing) {
      existing.queryCount += queryCount;
      if (existing.deviceType !== deviceType) existing.deviceType = 'unknown';
      if (existing.deviceVendor !== deviceVendor) existing.deviceVendor = 'unknown';
      if (!Number.isSafeInteger(existing.queryCount) || existing.queryCount > MAX_QUERY_COUNT) fail('DQI_BEHAVIOR_COUNT_INVALID');
    } else {
      aggregates.set(eventKey, { deviceKey, bucket, domain, queryCount, deviceType, deviceVendor });
    }
    devices.add(deviceKey);
    domains.add(domain);
  }

  for (const item of [...aggregates.values()].sort((a, b) =>
    a.deviceKey.localeCompare(b.deviceKey) || a.bucket.localeCompare(b.bucket) || a.domain.localeCompare(b.domain)
  )) {
    output.push([item.deviceKey, item.bucket, item.domain, String(item.queryCount), item.deviceType, item.deviceVendor].map(csvField).join(','));
    deviceTypeCounts[item.deviceType] = (deviceTypeCounts[item.deviceType] || 0) + 1;
    deviceVendorCounts[item.deviceVendor] = (deviceVendorCounts[item.deviceVendor] || 0) + 1;
  }

  return {
    csv: output.join('\n') + '\n',
    summary: {
      deviceTypeCounts,
      deviceVendorCounts,
      windowDays,
      bucketMinutes,
      windowStart: start,
      windowEnd: end,
      rows: output.length - 1,
      devices: devices.size,
      distinctDomains: domains.size,
      excludedDomains
    }
  };
}
