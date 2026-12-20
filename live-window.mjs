import { DIAGNOSTIC_CLASS_SQL } from "./diagnostic-rules.mjs";

// One worker-local window. No result payloads or persistent schema changes.
// A change of hour replaces the window. Rows beyond "end" still pass through
// each original query's time predicate (the incident endpoint is inclusive).
const MAX_ROWS = 2_000_000;
const MAX_RECENT = 8192;
// Only the recent-diagnostics list reads these columns. It never needs
// raw_json. Refuse the projection rather than silently dropping any answer.
const selectRecent = source => `SELECT event_hash, timestamp, client_ip, protocol, response_type,
  response_rtt, rcode, qname, qtype, qclass, created_at, FALSE AS archived,
  CASE WHEN length(answers) <= 4096 THEN answers END AS answers,
  ${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class FROM ${source}
  WHERE timestamp >= ? AND timestamp <= ? LIMIT ${MAX_RECENT + 1}`;
const HOUR = 3600000;
const interval = 300000;
const boundary = end => new Date(Math.floor((Date.parse(end) - 1) / interval) * interval).toISOString();
const addCounts = (a, b) => Object.fromEntries(["events", "critical", "warning", "info"]
  .map(key => [key, Number(a?.[key] ?? 0) + Number(b[key])]));
const fields = "timestamp, client_ip, qname, qtype, response_type, rcode, response_rtt, diagnostic_class, raw_json";
const selectFeed = source => `SELECT timestamp, client_ip, qname, qtype, response_type, rcode,
  response_rtt, ${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class,
  CASE WHEN rcode IN ('ServerFailure','Refused','FormatError','NotImplemented') THEN raw_json ELSE '' END AS raw_json
  FROM ${source} WHERE timestamp >= ? AND timestamp <= ?`;

export class LiveWindow {
  static async build(store, start) {
    const window = new LiveWindow();
    window.start = start;
    window.limit = new Date(Date.parse(start) + 24 * HOUR).toISOString();
    await store.connection.run(`CREATE OR REPLACE TEMP TABLE live_feed AS
      ${selectFeed("dns_logs")} LIMIT ${MAX_ROWS + 1}`, [start, window.limit]);
    window.size = Number((await store.get("SELECT COUNT(*) AS n FROM live_feed")).n);
    if (window.size > MAX_ROWS) {
      await store.connection.run("DROP TABLE live_feed");
      window.disabled = true;
    }
    return window;
  }

  // Only called after a successful commit, before the deduplicated batch
  // disappears. On failure the caller discards the projection, never the write.
  async append(store, accepted, buckets) {
    if (this.disabled || !accepted || !buckets.some(b => b.bucket_start >= this.start && b.bucket_start <= this.limit)) return;
    this.size += accepted;
    if (this.size > MAX_ROWS) {
      this.disabled = true;
      await store.connection.run("DROP TABLE IF EXISTS live_feed");
      return;
    }
    await store.connection.run(`INSERT INTO live_feed ${selectFeed("accepted_batch")}`, [this.start, this.limit]);
    if (this.recentStart) {
      await store.connection.run(`INSERT INTO live_recent ${selectRecent("accepted_batch")}`, [this.recentStart, this.limit]);
      if (!await this.recentFits(store)) this.recentStart = null;
    }
    if (this.prefix && buckets.some(b => b.bucket_start >= this.start && b.bucket_start < this.prefix.cut)) {
      this.prefix = null;
    }
    if (this.trend && buckets.some(b => b.bucket_start >= this.start && b.bucket_start < this.trend.cut)) {
      this.trend = null;
    }
  }

  async recentFits(store) {
    const row = await store.get("SELECT count(*) AS n, count(answers) AS valid FROM live_recent");
    return row.n <= MAX_RECENT && row.n === row.valid;
  }

  async recent(store, sql, params, scope) {
    if (!this.recentStart || scope.start < this.recentStart) {
      if (this.skipRecentUntil && scope.end < this.skipRecentUntil) return null;
      await store.connection.run(`CREATE OR REPLACE TEMP TABLE live_recent AS ${selectRecent("dns_logs")}`,
        [scope.start, this.limit]);
      if (!await this.recentFits(store)) {
        this.recentStart = null;
        this.skipRecentUntil = new Date(Date.parse(scope.end) + 60000).toISOString();
        return null;
      }
      this.recentStart = scope.start;
    }
    return store.all(sql.replace("FROM all_logs", "FROM live_recent AS all_logs"), params);
  }

  async readTrend(store, sql, params, scope) {
    // Bucket boundaries stay fixed throughout this hour except for the end
    // of the final bucket. The SQL still applies every exclusion predicate.
    const endIndex = scope.snapshotPlan.buckets.length;
    if (params[endIndex] !== scope.end) throw new Error("Unexpected trend parameter order");
    const key = JSON.stringify([sql, params.slice(0, endIndex), params.slice(endIndex + 1)]);
    const cut = boundary(scope.end);
    const read = (from, to) => {
      const args = [...params];
      args[endIndex - 1] = from;
      args[endIndex] = to;
      return store.all(sql.replace("FROM all_logs", "FROM live_feed"), args);
    };
    const merge = (left, right) => right.map((row, i) => Object.fromEntries(
      Object.entries(row).map(([field, value]) => [field, field === "bucket" ? value :
        Number(value) + Number(left?.[i]?.[field] ?? 0)])));
    const previous = this.trend?.key === key && this.trend.cut <= cut ? this.trend : null;
    if (previous?.cut !== cut) {
      const rows = await read(previous?.cut ?? this.start, cut);
      this.trend = { key, cut, rows: merge(previous?.rows, rows) };
    }
    return merge(this.trend.rows, await read(cut, scope.end));
  }

  async incidents(store, sql, params, scope) {
    const { clusterLength, gapSeconds } = scope.snapshotPlan;
    const cluster = sql.slice(0, clusterLength);
    const counts = sql.slice(clusterLength);
    const signature = JSON.stringify([sql, params.slice(2)]);
    // Keep the latest five-minute bucket mutable. An earlier late arrival
    // invalidates the prefix, even if it joins two formerly separate clusters.
    const nextCut = boundary(scope.end);
    const previous = this.prefix?.signature === signature && this.prefix.cut <= nextCut ? this.prefix : null;
    if (previous?.cut !== nextCut) {
      this.prefix = null;
      const cut = nextCut;
      const source = previous
        ? "SELECT * FROM live_open UNION ALL SELECT * FROM live_feed WHERE timestamp >= ? AND timestamp < ?"
        : "SELECT * FROM live_feed WHERE timestamp < ?";
      const before = cluster.replace("FROM all_logs", `FROM (${source}) AS all_logs`);
      const bounds = previous ? [previous.cut, cut] : [cut];
      try {
        await store.connection.run(`CREATE OR REPLACE TEMP TABLE live_clusters AS
          ${before} SELECT *, date_diff('second',
            CAST(MAX(timestamp) OVER (PARTITION BY fingerprint, cluster_id) AS TIMESTAMP),
            CAST(? AS TIMESTAMP)) > ${gapSeconds} AS sealed FROM clustered`, [...bounds, ...params, cut]);
        const closed = await store.get(`WITH clustered AS (SELECT * FROM live_clusters WHERE sealed) ${counts}`);
        await store.connection.run(`CREATE OR REPLACE TEMP TABLE live_open AS
          SELECT ${fields} FROM live_clusters WHERE NOT sealed`);
        this.prefix = { cut, signature, closed: addCounts(previous?.closed, closed), advanced: !!previous };
      } finally {
        await store.connection.run("DROP TABLE IF EXISTS live_clusters");
      }
    }
    const { cut, closed } = this.prefix;
    const source = "(SELECT * FROM live_open UNION ALL SELECT * FROM live_feed WHERE timestamp >= ?) AS all_logs";
    const pending = await store.get(sql.replace("FROM all_logs", "FROM " + source), [cut, ...params]);
    return [addCounts(closed, pending)];
  }
}
