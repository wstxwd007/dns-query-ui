import { DIAGNOSTIC_CLASS_SQL } from "./diagnostic-rules.mjs";

// One worker-local feed, shared by adjacent windows during handover.
// No HTTP payloads or persistent schema changes. Future rows still pass through
// each original query's time predicate (the incident endpoint is inclusive).
const MAX_ROWS = 2_000_000;
const MAX_RECENT = 8192;
// Only the recent-diagnostics list reads these columns. It never needs
// raw_json. Refuse the projection rather than silently dropping any answer.
const selectRecent = (source, withIncident = false) => `SELECT event_hash, timestamp, client_ip, protocol, response_type,
  response_rtt, rcode, qname, qtype, qclass, created_at, FALSE AS archived,
  ${withIncident ? "CASE WHEN rcode IN ('ServerFailure','Refused','FormatError','NotImplemented') THEN raw_json ELSE '' END AS raw_json," : ""}
  CASE WHEN length(answers) <= 4096 THEN answers END AS answers,
  ${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class FROM ${source}
  WHERE timestamp >= ? AND timestamp <= ? LIMIT ${MAX_RECENT + 1}`;
const HOUR = 3600000;
const interval = 300000;
const boundary = end => new Date(Math.floor((Date.parse(end) - 1) / interval) * interval).toISOString();
const addCounts = (a, b) => Object.fromEntries(["events", "critical", "warning", "info"]
  .map(key => [key, Number(a?.[key] ?? 0) + Number(b[key])]));
const fields = "timestamp, client_ip, qname, qtype, response_type, rcode, response_rtt, diagnostic_class, raw_json";
const selectFeed = (source, after = false) => `SELECT timestamp, client_ip, qname, qtype, response_type, rcode,
  response_rtt, ${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class,
  CASE WHEN rcode IN ('ServerFailure','Refused','FormatError','NotImplemented') THEN raw_json ELSE '' END AS raw_json
  FROM ${source} WHERE timestamp ${after ? ">" : ">="} ? AND timestamp <= ?`;

// Keep every candidate, not just the previous top ten. A tail update can
// promote any key. Bound worker memory and use the original SQL on overflow.
const MAX_KEYS = 60000;
const MAX_KEY_BYTES = 4 * 1024 * 1024;
const entitiesSql = (where, source, maxKeys) => `
  WITH source AS (
    SELECT client_ip, qname, response_type = 'Blocked' AS denied,
      CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500
        THEN substr(timestamp, 1, 16) END AS minute_key
    FROM ${source} WHERE timestamp >= ? AND timestamp < ? AND ${where}
  )
  SELECT CASE WHEN GROUPING(client_ip) = 0 THEN 'client'
              WHEN GROUPING(qname) = 0 THEN 'domain' ELSE 'minute' END AS kind,
    COALESCE(client_ip, qname, minute_key) AS value, COUNT(*) AS n,
    COUNT(*) FILTER (WHERE denied) AS blocked, COUNT(minute_key) AS slow
  FROM source GROUP BY GROUPING SETS ((client_ip), (qname), (minute_key))
  HAVING COALESCE(client_ip, qname, minute_key) <> ''
  LIMIT ${maxKeys + 1}`;

function addSummary(left, right) {
  // Distinct failure keys contain the timestamp and cannot straddle a cut.
  // Client and domain cardinalities are replaced from the entity maps below.
  if (!left) return {...right};
  const result = {};
  for (const [key, value] of Object.entries(right)) {
    const prior = left[key];
    if (key === "data_start") result[key] = !prior || (value && value < prior) ? value : prior;
    else if (key === "max_rtt" || key === "slow_max_rtt") {
      result[key] = prior == null ? value : value == null ? prior : Math.max(prior, value);
    } else result[key] = Number(prior) + Number(value);
  }
  result.average_rtt = result._rtt_count ? result._rtt_sum / result._rtt_count : null;
  result.slow_average_rtt = result._slow_rtt_count ? result._slow_rtt_sum / result._slow_rtt_count : null;
  return result;
}

// DuckDB uses binary UTF-8 ordering. Avoid allocating buffers for ASCII DNS keys.
function binaryOrder(a, b) {
  if (a === b) return 0;
  if (/[\uD800-\uDBFF]/.test(a) || /[\uD800-\uDBFF]/.test(b)) {
    return Buffer.compare(Buffer.from(a), Buffer.from(b));
  }
  return a < b ? -1 : 1;
}

function mergeStats(base, summary, rows, seal) {
  if (rows.length > base.maxKeys) return null;
  const totals = addSummary(base.summary, summary);
  let {bytes, keys} = base;
  let clients = base.client.size, domains = base.domain.size, slowClients = base.slowClients;
  const ranks = Object.fromEntries(Object.entries(base.ranks).map(([kind, list]) =>
    [kind, new Map(list.map(row => [row.value, row]))]));
  for (const row of rows) {
    const {kind, value} = row;
    // A sealed five-minute boundary never splits a minute. Only its
    // leading slow minute needs to survive into the next merge.
    if (kind === "minute") {
      ranks.slowPeak.set(value, {value, count:Number(row.n), blocked:0});
      continue;
    }
    const old = base[kind].get(value);
    if (!old) {
      bytes += Buffer.byteLength(value);
      if (++keys > base.maxKeys || bytes > base.maxBytes) return null;
      if (kind === "client") clients++;
      if (kind === "domain") domains++;
    }
    const count = Number(row.n) + (old?.count ?? 0);
    const blocked = Number(row.blocked) + (old?.blocked ?? 0);
    const slow = Number(row.slow) + (old?.slow ?? 0);
    if (seal) base[kind].set(value, {count, blocked, slow});
    if (kind === "client") {
      if (slow && !old?.slow) slowClients++;
      ranks.topClients.set(value, {value, count, blocked});
    } else if (kind === "domain") {
      if (blocked) ranks.topBlocked.set(value, {value, count:blocked, blocked});
      if (count > blocked) ranks.topDomains.set(value, {value, count:count - blocked, blocked:0});
    }
  }
  // Untouched keys cannot overtake an old leader: counts only increase.
  const leaders = {};
  for (const [kind, candidates] of Object.entries(ranks)) {
    const peak = kind === "slowPeak";
    leaders[kind] = [...candidates.values()].sort((a,b) => b.count - a.count ||
      (peak ? binaryOrder(b.value, a.value) : binaryOrder(a.value, b.value)))
      .slice(0, peak ? 1 : 10).map(row => ({...row, kind}));
  }
  Object.assign(totals, {clients, domains, slow_clients:slowClients});
  if (seal) Object.assign(base, {bytes, keys, slowClients, summary:totals, ranks:leaders});
  return {...totals, _liveRanks:Object.values(leaders).flat()};
}

export class LiveWindow {
  constructor(start, openTable = "live_open") {
    this.start = start;
    this.limit = new Date(Date.parse(start) + 24 * HOUR).toISOString();
    this.openTable = openTable;
    this.feedEnd = this.limit;
  }

  static async build(store, start) {
    const window = new LiveWindow(start);
    await store.connection.run(`CREATE OR REPLACE TEMP TABLE live_feed AS
      ${selectFeed("dns_logs")} LIMIT ${MAX_ROWS + 1}`, [start, window.feedEnd]);
    window.size = Number((await store.get("SELECT COUNT(*) AS n FROM live_feed")).n);
    if (window.size > MAX_ROWS) {
      await store.connection.run("DROP TABLE live_feed");
      window.disabled = true;
    }
    return window;
  }

  async prepareNext(store) {
    if (this.disabled || this.next) return this.next;
    const second = new LiveWindow(new Date(Date.parse(this.start) + HOUR).toISOString(),
      this.openTable === "live_open" ? "live_open_b" : "live_open");
    // Preserve the current prefix. Compact out the expired hour from the
    // previous handover and bind any future-dated rows exactly once.
    await store.connection.run(`CREATE OR REPLACE TEMP TABLE live_feed AS
      SELECT * FROM live_feed WHERE timestamp >= ?
      UNION ALL ${selectFeed("dns_logs", true)}
      LIMIT ${MAX_ROWS + 1}`, [this.start, this.feedEnd, second.limit]);
    this.size = Number((await store.get("SELECT COUNT(*) AS n FROM live_feed")).n);
    if (this.size > MAX_ROWS) {
      this.disabled = true;
      await store.connection.run("DROP TABLE live_feed");
      return null;
    }
    this.feedEnd = second.limit;
    this.next = second;
    // A recent slice prepared before extension cannot cover the new hour.
    this.recentStart = null;
    return second;
  }

  promote() {
    const next = this.next;
    next.size = this.size;
    next.disabled = this.disabled;
    next.recentStart = this.recentStart;
    next.recentEnd = this.recentEnd;
    return next;
  }

  // Only called after a successful commit, before the deduplicated batch
  // disappears. On failure the caller discards the projection, never the write.
  async append(store, accepted, buckets) {
    if (this.disabled || !accepted || !buckets.some(b => b.bucket_start >= this.start && b.bucket_start <= this.feedEnd)) return;
    this.size += accepted;
    if (this.size > MAX_ROWS) {
      this.disabled = true;
      await store.connection.run("DROP TABLE IF EXISTS live_feed");
      return;
    }
    await store.connection.run(`INSERT INTO live_feed ${selectFeed("accepted_batch")}`, [this.start, this.feedEnd]);
    if (this.recentStart) {
      await store.connection.run(`INSERT INTO live_recent ${selectRecent("accepted_batch")}`, [this.recentStart, this.recentEnd]);
      if (!await this.recentFits(store)) this.recentStart = null;
    }
    this.invalidateLate(buckets);
    this.next?.invalidateLate(buckets);
  }

  invalidateLate(buckets) {
    if (this.stats && buckets.some(b => b.bucket_start >= this.start && b.bucket_start < this.stats.cut)) {
      this.stats = null;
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
    if (!this.recentStart || scope.start < this.recentStart || scope.end > this.recentEnd) {
      if (this.skipRecentUntil && scope.end < this.skipRecentUntil) return null;
      this.recentEnd = new Date(Math.min(Date.parse(this.feedEnd), Date.parse(scope.end) + interval)).toISOString();
      await store.connection.run(`CREATE OR REPLACE TEMP TABLE live_recent AS ${selectRecent("dns_logs")}`,
        [scope.start, this.recentEnd]);
      if (!await this.recentFits(store)) {
        this.recentStart = null;
        this.skipRecentUntil = new Date(Date.parse(scope.end) + 60000).toISOString();
        return null;
      }
      this.recentStart = scope.start;
    }
    return store.all(sql.replace("FROM all_logs", "FROM live_recent AS all_logs"), params);
  }

  stageCut(scope) { return scope.prepareCut ?? boundary(scope.end); }

  source() { return "live_feed"; }

  async readSummary(store, sql, params, scope, prepareOnly = false) {
    // Re-read the open five minutes. Only completed buckets mutate the maps,
    // so repeated MISS requests never double count an unsealed write.
    const where = scope.snapshotPlan.exclusionFilter.where;
    const key = JSON.stringify([sql, params.slice(2)]);
    if (this.statsOverflow === key) return null;
    const cut = this.stageCut(scope, this.stats);
    const base = this.stats?.key === key && this.stats.cut <= cut ? this.stats : {
      key, cut:this.start, client:new Map(), domain:new Map(),
      maxKeys:this.maxKeys ?? MAX_KEYS, maxBytes:this.maxBytes ?? MAX_KEY_BYTES,
      keys:0, bytes:0, slowClients:0, ranks:{topClients:[], topDomains:[], topBlocked:[], slowPeak:[]}
    };
    const read = async (end, seal) => {
      const args = [base.cut, end, ...params.slice(2)];
      const source = this.source(store, base.cut, end);
      const totals = await store.get(sql.replace("FROM all_logs", "FROM " + source), args);
      const rows = Number(totals.total) ? await store.all(entitiesSql(where, source, base.maxKeys), args) : [];
      const result = mergeStats(base, totals, rows, seal);
      if (!result) {
        this.stats = null;
        this.statsOverflow = key;
      }
      return result;
    };
    if (!base.summary || base.cut < cut) {
      if (!await read(cut, true)) return null;
      base.cut = cut;
      this.stats = base;
    }
    return prepareOnly ? null : read(scope.end, false);
  }

  async readTrend(store, sql, params, scope) {
    // Bucket boundaries stay fixed throughout this hour except for the end
    // of the final bucket. The SQL still applies every exclusion predicate.
    const endIndex = scope.snapshotPlan.buckets.length;
    if (params[endIndex] !== scope.end) throw new Error("Unexpected trend parameter order");
    const key = JSON.stringify([sql, params.slice(0, endIndex), params.slice(endIndex + 1)]);
    const cut = this.stageCut(scope, this.trend);
    const read = (from, to) => {
      const args = [...params];
      args[endIndex - 1] = from;
      args[endIndex] = to;
      return store.all(sql.replace("FROM all_logs", "FROM " + this.source(store, from, to)), args);
    };
    const merge = (left, right) => right.map((row, i) => Object.fromEntries(
      Object.entries(row).map(([field, value]) => [field, field === "bucket" ? value :
        Number(value) + Number(left?.[i]?.[field] ?? 0)])));
    const previous = this.trend?.key === key && this.trend.cut <= cut ? this.trend : null;
    if (previous?.cut !== cut) {
      const rows = await read(previous?.cut ?? this.start, cut);
      this.trend = { key, cut, rows: merge(previous?.rows, rows) };
    }
    if (scope.prepareCut) return null;
    return merge(this.trend.rows, await read(cut, scope.end));
  }

  async incidents(store, sql, params, scope) {
    const { clusterLength, gapSeconds } = scope.snapshotPlan;
    const cluster = sql.slice(0, clusterLength);
    const counts = sql.slice(clusterLength);
    const signature = JSON.stringify([sql, params.slice(2)]);
    // Keep the latest five-minute bucket mutable. An earlier late arrival
    // invalidates the prefix, even if it joins two formerly separate clusters.
    const nextCut = this.stageCut(scope, this.prefix);
    const previous = this.prefix?.signature === signature && this.prefix.cut <= nextCut ? this.prefix : null;
    if (previous?.cut !== nextCut) {
      this.prefix = null;
      const cut = nextCut;
      const feed = this.source(store, previous?.cut ?? this.start, cut);
      const source = previous
        ? `SELECT * FROM ${this.openTable} UNION ALL SELECT ${fields} FROM ${feed} WHERE timestamp >= ? AND timestamp < ?`
        : `SELECT ${fields} FROM ${feed} WHERE timestamp < ?`;
      const before = cluster.replace("FROM all_logs", `FROM (${source}) AS all_logs`);
      const bounds = previous ? [previous.cut, cut] : [cut];
      try {
        await store.connection.run(`CREATE OR REPLACE TEMP TABLE live_clusters AS
          ${before} SELECT *, date_diff('second',
            CAST(MAX(timestamp) OVER (PARTITION BY fingerprint, cluster_id) AS TIMESTAMP),
            CAST(? AS TIMESTAMP)) > ${gapSeconds} AS sealed FROM clustered`, [...bounds, ...params, cut]);
        const closed = await store.get(`WITH clustered AS (SELECT * FROM live_clusters WHERE sealed) ${counts}`);
        await store.connection.run(`CREATE OR REPLACE TEMP TABLE ${this.openTable} AS
          SELECT ${fields} FROM live_clusters WHERE NOT sealed`);
        this.prefix = { cut, signature, closed: addCounts(previous?.closed, closed), advanced: !!previous };
      } finally {
        await store.connection.run("DROP TABLE IF EXISTS live_clusters");
      }
    }
    if (scope.prepareCut) return null;
    const { cut, closed } = this.prefix;
    const source = `(SELECT * FROM ${this.openTable} UNION ALL SELECT ${fields} FROM ${this.source(store, cut, scope.end)} WHERE timestamp >= ?) AS all_logs`;
    const pending = await store.get(sql.replace("FROM all_logs", "FROM " + source), [cut, ...params]);
    return [addCounts(closed, pending)];
  }
}

// One calendar window per worker. Unlike the 24h feed, never materialize
// a year of raw DNS rows. Only read the open interval on subsequent calls.
export class AnnualWindow extends LiveWindow {
  constructor(start) {
    super(start, "annual_open");
    this.maxKeys = 300000;
    this.maxBytes = 12 * 1024 * 1024;
  }

  // An annual query may arrive before the 24h feed is ready. Read at most
  // two buckets once for all stages. Discard this scratch slice on writes.
  async ensureTail(store, end) {
    const cut = boundary(end);
    const start = new Date(Date.parse(cut) - interval).toISOString();
    const limit = new Date(Date.parse(cut) + interval).toISOString();
    if (this.tail?.start === start || this.skipTail === start ||
        !store.liveEligible({start, end:limit})) return;
    const live = store.liveWindow;
    if (live && !live.disabled && start >= live.start && end <= live.feedEnd) return;
    this.tail = null;
    try {
      await store.connection.run(`CREATE OR REPLACE TEMP TABLE annual_tail AS ${selectRecent("dns_logs",true)}`,
        [start,limit]);
      const {n, valid} = await store.get("SELECT count(*) AS n, count(answers) AS valid FROM annual_tail");
      if (n <= MAX_RECENT) {
        this.tail = {start,limit,complete:n === valid};
        return;
      }
      await store.connection.run("DROP TABLE annual_tail");
    } catch {
      // All stages have an exact SQL fallback.
    }
    this.skipTail = start;
  }

  coversTail(start, end) {
    return this.tail && start >= this.tail.start && end <= this.tail.limit;
  }

  source(store, start, end) {
    // The hot path must recompute diagnostic_class just like all_logs.
    if (!store.liveEligible({start, end})) return "all_logs";
    if (this.coversTail(start, end)) return "annual_tail";
    const live = store.liveWindow;
    if (live && !live.disabled && start >= live.start && end <= live.feedEnd) return "live_feed";
    return `(SELECT * REPLACE (${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class) FROM dns_logs)`;
  }

  invalidateLate(buckets) {
    super.invalidateLate(buckets);
    if (this.tail && buckets.some(b => b.bucket_start >= this.tail.start && b.bucket_start <= this.tail.limit)) {
      this.tail = null;
    }
    for (const key of ["rawTotal", "responseTypes", "diagnostics"]) {
      if (this[key] && buckets.some(b => b.bucket_start >= this.start && b.bucket_start < this[key].cut)) {
        this[key] = null;
      }
    }
  }

  stageCut(scope, previous) {
    const cut = super.stageCut(scope);
    // During handover, read through the previous interval while background
    // jobs advance each prefix. Writes remain visible right up to scope.end.
    if (!scope.prepareCut && previous?.cut < cut &&
        Date.parse(scope.end) - Date.parse(previous.cut) <= 2 * interval) return previous.cut;
    return cut;
  }

  async recent(store, sql, params, scope) {
    const key = JSON.stringify([sql, params.slice(2)]);
    const cut = this.stageCut(scope, this.diagnostics);
    const prior = this.diagnostics;
    const base = prior?.key === key && prior.cut <= cut ? prior : {key, cut:this.start, rows:[]};
    const read = async (from, end) => {
      const args = [from, end, ...params.slice(2)];
      if (this.coversTail(from,end) && this.tail.complete && store.liveEligible({start:from,end})) {
        return store.all(sql.replace("FROM all_logs", "FROM annual_tail AS all_logs"),args);
      }
      const live = store.liveWindow;
      if (live && !live.disabled && from >= live.start && end <= live.feedEnd &&
          store.liveEligible({start:from, end})) {
        const rows = await live.recent(store, sql, args, {start:from, end});
        if (rows) return rows;
      }
      // Preserve full answers on overflow, but never retain the raw log body.
      return store.all(sql.replace("all_logs.*", "all_logs.* EXCLUDE(raw_json)"), args);
    };
    // Disjoint time slices are already ordered. A new slice can only evict
    // entries from the end of the previous top 30.
    if (base.cut < cut) {
      const rows = await read(base.cut, cut);
      base.rows = rows.concat(base.rows).slice(0, 30);
      base.cut = cut;
    }
    this.diagnostics = base;
    if (scope.prepareCut) return null;
    return (await read(cut, scope.end)).concat(base.rows).slice(0, 30);
  }

  async counts(store, sql, params, scope) {
    const type = scope.snapshotPlan.type;
    const raw = type === "rawTotal";
    const key = JSON.stringify([sql, params.slice(2)]);
    const cut = this.stageCut(scope, this[type]);
    const prev = this[type];
    const base = prev?.key === key && prev.cut <= cut ? prev : {key, cut:this.start, counts:new Map()};
    const read = async (end, counts) => {
      const source = this.source(store, base.cut, end);
      const rows = await store.all(sql.replace("FROM all_logs", "FROM " + source),
        [base.cut, end, ...params.slice(2)]);
      for (const row of rows) {
        const name = raw ? "total" : row.value;
        counts.set(name, (counts.get(name) ?? 0) + Number(raw ? row.total : row.count));
      }
    };
    if (base.cut < cut) {
      await read(cut, base.counts);
      base.cut = cut;
      this[type] = base;
    }
    if (scope.prepareCut) return null;
    const counts = new Map(base.counts);
    await read(scope.end, counts);
    if (raw) return {total:counts.get("total")};
    return Array.from(counts, ([value, count]) => ({value, count}));
  }
}
