// Global and exclusion projections are versioned independently. Snapshots use UTC five-minute buckets.
// Distinct values are merged by exact entity key; incident clustering keeps its authoritative SQL.
import { createHash } from 'node:crypto';
import { ACTIONABLE_CLASS_SQL, DIAGNOSTIC_CLASS_SQL } from './diagnostic-rules.mjs';
import { TREND_COUNTS } from './dashboard-trend-query.mjs';
export const SNAPSHOT_VERSION = `2:${createHash('sha256').update(DIAGNOSTIC_CLASS_SQL).digest('hex').slice(0, 16)}`;
export const SLOW_PEAK_SNAPSHOT_VERSION = '1:slow-peak-minute-noerror-500ms';
export const INCIDENT_SNAPSHOT_VERSION = `1:${createHash('sha256').update(`${DIAGNOSTIC_CLASS_SQL}\n${ACTIONABLE_CLASS_SQL}`).digest('hex').slice(0, 12)}`;
export const SNAPSHOT_COUNTS = TREND_COUNTS;

export function normalizeSnapshotExclusionFilter(filter = null) {
  if (!filter) return { where: "1 = 1", params: [], ruleCount: 0 };
  const ruleCount = Number(filter.ruleCount ?? 0);
  if (!Number.isInteger(ruleCount) || ruleCount < 0) throw new Error("Invalid snapshot exclusion rule count");
  if (ruleCount === 0) return { where: "1 = 1", params: [], ruleCount: 0 };
  if (typeof filter.where !== "string" || !filter.where.trim() || !Array.isArray(filter.params)) {
    throw new Error("Invalid snapshot exclusion filter");
  }
  return { where: filter.where, params: [...filter.params], ruleCount };
}

export function snapshotVersionForExclusions(filter = null) {
  const normalized = normalizeSnapshotExclusionFilter(filter);
  if (!normalized.ruleCount) return SNAPSHOT_VERSION;
  const fingerprint = createHash("sha256").update(JSON.stringify({
    where: normalized.where, params: normalized.params, ruleCount: normalized.ruleCount
  })).digest("hex").slice(0, 16);
  return `${SNAPSHOT_VERSION}:exclusions:${fingerprint}`;
}

export function slowPeakSnapshotVersionForExclusions(filter = null) {
  const normalized = normalizeSnapshotExclusionFilter(filter);
  if (!normalized.ruleCount) return SLOW_PEAK_SNAPSHOT_VERSION;
  const fingerprint = createHash("sha256").update(JSON.stringify({
    where: normalized.where, params: normalized.params, ruleCount: normalized.ruleCount
  })).digest("hex").slice(0, 16);
  return `${SLOW_PEAK_SNAPSHOT_VERSION}:exclusions:${fingerprint}`;
}
const STEP = 300000;
const isoMs = (iso) => {
  if (typeof iso !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(iso)) return NaN;
  return Date.parse(iso);
};
export function snapshotCut(start, end) {
  const startMs = isoMs(start), endMs = isoMs(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) return null;
  const fullStart = Math.ceil(startMs / STEP) * STEP;
  const fullEnd = Math.floor(endMs / STEP) * STEP;
  if (fullStart >= fullEnd) return null;
  return {
    start, end, fullStart: new Date(fullStart).toISOString(), fullEnd: new Date(fullEnd).toISOString(),
    firstEdge: fullStart > startMs ? [start, new Date(fullStart).toISOString()] : null,
    lastEdge: fullEnd < endMs ? [new Date(fullEnd).toISOString(), end] : null
  };
}
export function snapshotPlanValid(plan, scope) {
  if (!plan || !['trend', 'responseTypes', 'summary', 'rawTotal', 'topClients', 'topDomains', 'topBlocked', 'topRanks', 'incidents', 'slowPeak'].includes(plan.type)) return false;
  const cut = snapshotCut(scope.start, scope.end);
  if (!cut) return false;
  if (['responseTypes', 'summary', 'rawTotal', 'topClients', 'topDomains', 'topBlocked', 'topRanks', 'incidents', 'slowPeak'].includes(plan.type)) return true;
  const buckets = plan.buckets;
  if (!Array.isArray(buckets) || !buckets.length || buckets.length > 1000) return false;
  if (buckets[0].start !== scope.start || buckets.at(-1).end !== scope.end) return false;
  for (let i = 0; i < buckets.length; i += 1) {
    const start = isoMs(buckets[i].start), end = isoMs(buckets[i].end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || start % STEP !== 0) return false;
    if (i < buckets.length - 1 && end % STEP !== 0) return false;
    if (i > 0 && buckets[i - 1].end !== buckets[i].start) return false;
  }
  return true;
}

export function snapshotTrendSql(originalSql, days, buckets, cut, quote) {
  const values = buckets.map((bucket, index) => `(${index}, ${quote(bucket.start)}, ${quote(index === buckets.length - 1 ? cut.fullEnd : bucket.end)})`).join(',');
  const aggregate = Object.entries(SNAPSHOT_COUNTS)
    .map(([key, expr]) => `COALESCE(SUM(s.signed_total) FILTER (WHERE ${expr}), 0) AS ${key}`).join(', ');
  const addition = ['total', ...Object.keys(SNAPSHOT_COUNTS)]
    .map((field) => `raw.${field} + COALESCE(cached.${field}, 0) AS ${field}`).join(', ');
  return `WITH raw AS (${originalSql}), signed_snapshot AS (
    SELECT archive_day, bucket_start, diagnostic_class, response_type, rcode, total AS signed_total FROM archive_stat_5m
      WHERE archive_day IN (${days.map(quote).join(',')}) AND bucket_start >= ${quote(cut.fullStart)} AND bucket_start < ${quote(cut.fullEnd)}
    UNION ALL
    SELECT archive_day, bucket_start, diagnostic_class, response_type, rcode, -total AS signed_total FROM archive_stat_excluded_5m
      WHERE archive_day IN (${days.map(quote).join(',')}) AND bucket_start >= ${quote(cut.fullStart)} AND bucket_start < ${quote(cut.fullEnd)}
  ), cached AS (
    SELECT b.bucket, SUM(s.signed_total) AS total, ${aggregate}
    FROM (VALUES ${values}) b(bucket, bucket_start, bucket_end)
    JOIN signed_snapshot s ON s.bucket_start >= b.bucket_start AND s.bucket_start < b.bucket_end
    GROUP BY b.bucket
  ) SELECT raw.bucket, ${addition}
    FROM raw LEFT JOIN cached ON cached.bucket = raw.bucket ORDER BY raw.bucket`;
}

export function snapshotResponseTypesSql(days, quote, exclusionWhere = "1 = 1") {
  return `SELECT value, SUM(count) AS count FROM (
    SELECT response_type AS value, COUNT(*) AS count FROM dashboard_snapshot_raw
      WHERE timestamp >= ? AND timestamp < ? AND (${exclusionWhere}) AND response_type <> '' GROUP BY response_type
    UNION ALL
    SELECT response_type AS value, SUM(total) AS count FROM archive_stat_5m
      WHERE archive_day IN (${days.map(quote).join(',')}) AND bucket_start >= ? AND bucket_start < ?
        AND response_type <> '' GROUP BY response_type
    UNION ALL
    SELECT response_type AS value, -SUM(total) AS count FROM archive_stat_excluded_5m
      WHERE archive_day IN (${days.map(quote).join(',')}) AND bucket_start >= ? AND bucket_start < ?
        AND response_type <> '' GROUP BY response_type
  ) q GROUP BY value HAVING SUM(count) > 0 ORDER BY count DESC`;
}
