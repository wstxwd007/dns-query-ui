import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statfsSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { AnnualWindow, LiveWindow } from "./live-window.mjs";
import { DuckDBInstance, StatementType } from "@duckdb/node-api";
import { ACTIONABLE_CLASS_SQL, DIAGNOSTIC_CLASS_SQL } from "./diagnostic-rules.mjs";
import { INCIDENT_SNAPSHOT_VERSION, normalizeSnapshotExclusionFilter, snapshotVersionForExclusions, slowPeakSnapshotVersionForExclusions, SNAPSHOT_VERSION, SLOW_PEAK_SNAPSHOT_VERSION, snapshotCut, snapshotPlanValid, snapshotTrendSql, snapshotResponseTypesSql } from "./dashboard-snapshot-query.mjs";

const LOG_COLUMNS = [
  "event_hash", "timestamp", "client_ip", "protocol", "response_type", "response_rtt",
  "rcode", "qname", "qtype", "qclass", "answers", "diagnostic_class", "raw_json", "created_at"
];
const LOG_COLUMN_SQL = LOG_COLUMNS.join(", ");
const ROLLUP_BUCKET_SQL = `(
  substr(timestamp, 1, 14)
  || lpad(CAST(FLOOR(CAST(substr(timestamp, 15, 2) AS INTEGER) / 5) * 5 AS INTEGER)::VARCHAR, 2, '0')
  || ':00.000Z'
)`;
const ROLLUP_COLUMNS = [
  "bucket_start", "total", "normal", "blocked", "latency_observe", "nxdomain",
  "upstream_failure", "upstream_resolution_failure", "cached_failure_response", "dns_service_failure",
  "refused", "protocol_error", "client_format_error", "warning_slow", "critical_slow",
  "recursive", "cached", "forwarded", "slow_recursive", "slow_cached", "average_rtt",
  "p50_rtt", "p95_rtt", "p99_rtt", "max_rtt", "updated_at"
];
const ROLLUP_COLUMN_SQL = ROLLUP_COLUMNS.join(", ");

function sqlString(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function plainValue(value) {
  if (typeof value === "bigint") {
    const number = Number(value);
    return Number.isSafeInteger(number) ? number : value.toString();
  }
  if (Array.isArray(value)) return value.map(plainValue);
  if (value && typeof value === "object") {
    if (value.constructor !== Object && typeof value.toString === "function") return value.toString();
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plainValue(item)]));
  }
  return value;
}

function directoryFiles(directory) {
  if (!directory || !existsSync(directory)) return [];
  const files = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (entry.isFile() && entry.name.endsWith(".parquet")) files.push(target);
    }
  };
  visit(directory);
  return files.sort();
}

function dayFromArchivePath(file) {
  const normalized = file.replaceAll("\\", "/");
  const match = normalized.match(/year=(\d{4})\/month=(\d{2})\/day=(\d{2})\/dns-logs\.parquet$/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : "";
}

const dayEnd = day => new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);

function containerMemoryLimit() {
  for (const file of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const bytes = Number(readFileSync(file, "utf8").trim());
      if (Number.isSafeInteger(bytes) && bytes >= 128 * 1048576) {
        return Math.min(2048, Math.floor(bytes / 2 / 1048576)) + "MB";
      }
    } catch { /* Fall back to DuckDB's host policy outside a bounded cgroup. */ }
  }
  return null;
}

function syncPath(file, mode = "r") {
  const fd = openSync(file, mode);
  try { fsyncSync(fd); }
  finally { closeSync(fd); }
}

export class DuckLogStore {
  constructor({ databasePath, archiveDirectory, temporaryDirectory } = {}) {
    this.databasePath = databasePath || "/data/dns-hot.duckdb";
    this.archiveDirectory = archiveDirectory || path.join(path.dirname(this.databasePath), "archive");
    this.temporaryDirectory = temporaryDirectory || path.join(path.dirname(this.databasePath), "tmp");
    this.persistent = this.databasePath !== ":memory:";
    this.instance = null;
    this.connection = null;
    this.archiveFiles = [];
    this.staleTemporaryFilesRemoved = 0;
    this.snapshotMetaByDay = new Map();
    this.snapshotExclusionMetaByDay = new Map();
    this.snapshotIncidentMetaByDay = new Map();
    this.snapshotSlowPeakMetaByDay = new Map();
    this.snapshotSlowPeakExclusionMetaByDay = new Map();
    this.snapshotFilesUsed = 0;
    this.behaviorPlans = new Map();
    this.behaviorPlanCounters = { prepared: 0, hits: 0, generation: 0 };
    this.readPool = [];
  }

  cleanupStaleTemporaryFiles(maxAgeMilliseconds = 24 * 60 * 60 * 1000) {
    if (!this.persistent || !existsSync(this.temporaryDirectory)) return 0;
    const now = Date.now();
    let removed = 0;
    for (const entry of readdirSync(this.temporaryDirectory, { withFileTypes: true })) {
      if (!entry.isFile() || !/^(archive|retention)-.*\.parquet$/.test(entry.name)) continue;
      const target = path.join(this.temporaryDirectory, entry.name);
      try {
        if (now - statSync(target).mtimeMs < maxAgeMilliseconds) continue;
        unlinkSync(target);
        removed += 1;
      } catch { /* 正在使用或已消失的临时文件留给下一轮 */ }
    }
    this.staleTemporaryFilesRemoved += removed;
    return removed;
  }

  ensureArchiveCapacity() {
    if (!this.persistent) return;
    try {
      const disk = statfsSync(path.dirname(this.databasePath));
      const free = Number(disk.bavail) * Number(disk.bsize);
      const total = Number(disk.blocks) * Number(disk.bsize);
      const minimum = Math.max(64 * 1024 * 1024, Number(process.env.MIN_ARCHIVE_FREE_BYTES || 512 * 1024 * 1024));
      if (free < minimum || (total > 0 && free / total < 0.01)) {
        throw new Error(`磁盘可用空间不足，已暂停归档（剩余 ${Math.round(free / 1048576)} MB）`);
      }
    } catch (error) {
      if (String(error?.message || "").includes("已暂停归档")) throw error;
      // 旧内核不支持 statfs 时继续，由实际写入错误保护现有文件。
    }
  }

  async init() {
    if (this.persistent) {
      mkdirSync(path.dirname(this.databasePath), { recursive: true });
      mkdirSync(this.archiveDirectory, { recursive: true });
      mkdirSync(this.temporaryDirectory, { recursive: true });
      this.cleanupStaleTemporaryFiles();
    }
    const configuration = {
      threads: String(Math.max(2, Math.min(8, Math.trunc(Number(process.env.DUCKDB_THREADS)) || 4))),
      preserve_insertion_order: "false"
    };
    const memoryLimit = containerMemoryLimit();
    if (memoryLimit) configuration.memory_limit = memoryLimit;
    if (this.persistent) configuration.temp_directory = this.temporaryDirectory;
    this.instance = await DuckDBInstance.create(this.databasePath, configuration);
    this.connection = await this.instance.connect();
    await this.connection.run(`
      CREATE TABLE IF NOT EXISTS dns_logs (
        event_hash VARCHAR PRIMARY KEY,
        timestamp VARCHAR NOT NULL,
        client_ip VARCHAR NOT NULL DEFAULT '',
        protocol VARCHAR NOT NULL DEFAULT '',
        response_type VARCHAR NOT NULL DEFAULT '',
        response_rtt DOUBLE,
        rcode VARCHAR NOT NULL DEFAULT '',
        qname VARCHAR NOT NULL DEFAULT '',
        qtype VARCHAR NOT NULL DEFAULT '',
        qclass VARCHAR NOT NULL DEFAULT '',
        answers VARCHAR NOT NULL DEFAULT '',
        diagnostic_class VARCHAR NOT NULL DEFAULT 'normal',
        raw_json VARCHAR NOT NULL,
        created_at VARCHAR NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_hot_timestamp ON dns_logs(timestamp);
      CREATE INDEX IF NOT EXISTS idx_hot_event_hash ON dns_logs(event_hash);

      CREATE TABLE IF NOT EXISTS archive_manifest (
        archive_day VARCHAR PRIMARY KEY,
        file_path VARCHAR NOT NULL,
        row_count BIGINT NOT NULL,
        min_timestamp VARCHAR NOT NULL,
        max_timestamp VARCHAR NOT NULL,
        file_bytes BIGINT NOT NULL,
        updated_at VARCHAR NOT NULL
      );

      CREATE TABLE IF NOT EXISTS diagnostic_rollups_5m (
        bucket_start VARCHAR PRIMARY KEY,
        total BIGINT NOT NULL,
        normal BIGINT NOT NULL,
        blocked BIGINT NOT NULL,
        latency_observe BIGINT NOT NULL,
        nxdomain BIGINT NOT NULL,
        upstream_failure BIGINT NOT NULL,
        upstream_resolution_failure BIGINT NOT NULL,
        cached_failure_response BIGINT NOT NULL,
        dns_service_failure BIGINT NOT NULL,
        refused BIGINT NOT NULL,
        protocol_error BIGINT NOT NULL,
        client_format_error BIGINT NOT NULL DEFAULT 0,
        warning_slow BIGINT NOT NULL,
        critical_slow BIGINT NOT NULL,
        recursive BIGINT NOT NULL,
        cached BIGINT NOT NULL,
        forwarded BIGINT NOT NULL,
        slow_recursive BIGINT NOT NULL,
        slow_cached BIGINT NOT NULL,
        average_rtt DOUBLE,
        p50_rtt DOUBLE,
        p95_rtt DOUBLE,
        p99_rtt DOUBLE,
        max_rtt DOUBLE,
        updated_at VARCHAR NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rollup_bucket ON diagnostic_rollups_5m(bucket_start);

      -- Immutable Parquet partition projections. Separate from the existing hot 5m Rollup.
      CREATE TABLE IF NOT EXISTS archive_stat_5m (
        archive_day VARCHAR NOT NULL,
        bucket_start VARCHAR NOT NULL,
        diagnostic_class VARCHAR NOT NULL,
        response_type VARCHAR NOT NULL,
        rcode VARCHAR NOT NULL,
        total BIGINT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_archive_stat_bucket ON archive_stat_5m(bucket_start);
      CREATE TABLE IF NOT EXISTS archive_stat_meta (
        archive_day VARCHAR PRIMARY KEY,
        file_path VARCHAR NOT NULL,
        file_bytes BIGINT NOT NULL,
        file_mtime_ms DOUBLE NOT NULL,
        manifest_updated_at VARCHAR NOT NULL,
        snapshot_version VARCHAR NOT NULL,
        updated_at VARCHAR NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_stat_excluded_5m (
        archive_day VARCHAR NOT NULL,
        bucket_start VARCHAR NOT NULL,
        diagnostic_class VARCHAR NOT NULL,
        response_type VARCHAR NOT NULL,
        rcode VARCHAR NOT NULL,
        total BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_stat_excluded_meta (
        archive_day VARCHAR PRIMARY KEY,
        file_path VARCHAR NOT NULL,
        file_bytes BIGINT NOT NULL,
        file_mtime_ms DOUBLE NOT NULL,
        manifest_updated_at VARCHAR NOT NULL,
        snapshot_version VARCHAR NOT NULL,
        updated_at VARCHAR NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_summary_5m (
        archive_day VARCHAR NOT NULL, bucket_start VARCHAR NOT NULL,
        total BIGINT NOT NULL, blocked BIGINT NOT NULL, no_error BIGINT NOT NULL,
        original_failure_queries BIGINT NOT NULL, cached_failure_responses BIGINT NOT NULL,
        dns_service_failures BIGINT NOT NULL, client_failure_responses BIGINT NOT NULL,
        recursive_queries BIGINT NOT NULL, cached_queries BIGINT NOT NULL, forwarded_queries BIGINT NOT NULL,
        refused BIGINT NOT NULL, ordinary_nxdomain BIGINT NOT NULL, ipv4_ptr_nxdomain BIGINT NOT NULL,
        ipv6_ptr_nxdomain BIGINT NOT NULL, protocol_error BIGINT NOT NULL, client_format_error BIGINT NOT NULL,
        slow BIGINT NOT NULL, latency_observe BIGINT NOT NULL, warning_slow BIGINT NOT NULL, critical_slow BIGINT NOT NULL,
        slow_recursive BIGINT NOT NULL, slow_cached BIGINT NOT NULL, slow_other BIGINT NOT NULL,
        rtt_sum DOUBLE NOT NULL, rtt_count BIGINT NOT NULL, max_rtt DOUBLE,
        slow_rtt_sum DOUBLE NOT NULL, slow_rtt_count BIGINT NOT NULL, slow_max_rtt DOUBLE,
        min_timestamp VARCHAR NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_summary_excluded_5m (
        archive_day VARCHAR NOT NULL, bucket_start VARCHAR NOT NULL,
        total BIGINT NOT NULL, blocked BIGINT NOT NULL, no_error BIGINT NOT NULL,
        original_failure_queries BIGINT NOT NULL, cached_failure_responses BIGINT NOT NULL,
        dns_service_failures BIGINT NOT NULL, client_failure_responses BIGINT NOT NULL,
        recursive_queries BIGINT NOT NULL, cached_queries BIGINT NOT NULL, forwarded_queries BIGINT NOT NULL,
        refused BIGINT NOT NULL, ordinary_nxdomain BIGINT NOT NULL, ipv4_ptr_nxdomain BIGINT NOT NULL,
        ipv6_ptr_nxdomain BIGINT NOT NULL, protocol_error BIGINT NOT NULL, client_format_error BIGINT NOT NULL,
        slow BIGINT NOT NULL, latency_observe BIGINT NOT NULL, warning_slow BIGINT NOT NULL, critical_slow BIGINT NOT NULL,
        slow_recursive BIGINT NOT NULL, slow_cached BIGINT NOT NULL, slow_other BIGINT NOT NULL,
        rtt_sum DOUBLE NOT NULL, rtt_count BIGINT NOT NULL, max_rtt DOUBLE,
        slow_rtt_sum DOUBLE NOT NULL, slow_rtt_count BIGINT NOT NULL, slow_max_rtt DOUBLE,
        included_min_timestamp VARCHAR, included_max_rtt DOUBLE, included_slow_max_rtt DOUBLE
      );
      CREATE TABLE IF NOT EXISTS archive_slow_peak_1m (
        archive_day VARCHAR NOT NULL, minute_start VARCHAR NOT NULL, count BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_slow_peak_excluded_1m (
        archive_day VARCHAR NOT NULL, minute_start VARCHAR NOT NULL, count BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_slow_peak_meta (
        archive_day VARCHAR PRIMARY KEY, file_path VARCHAR NOT NULL, file_bytes BIGINT NOT NULL,
        file_mtime_ms DOUBLE NOT NULL, manifest_updated_at VARCHAR NOT NULL,
        snapshot_version VARCHAR NOT NULL, updated_at VARCHAR NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_slow_peak_excluded_meta (
        archive_day VARCHAR PRIMARY KEY, file_path VARCHAR NOT NULL, file_bytes BIGINT NOT NULL,
        file_mtime_ms DOUBLE NOT NULL, manifest_updated_at VARCHAR NOT NULL,
        snapshot_version VARCHAR NOT NULL, updated_at VARCHAR NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_dashboard_entity_5m (
        archive_day VARCHAR NOT NULL, bucket_start VARCHAR NOT NULL,
        entity_type VARCHAR NOT NULL, value VARCHAR NOT NULL,
        total BIGINT NOT NULL, nonblocked BIGINT NOT NULL, blocked BIGINT NOT NULL, slow BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_dashboard_entity_excluded_5m (
        archive_day VARCHAR NOT NULL, bucket_start VARCHAR NOT NULL,
        entity_type VARCHAR NOT NULL, value VARCHAR NOT NULL,
        total BIGINT NOT NULL, nonblocked BIGINT NOT NULL, blocked BIGINT NOT NULL, slow BIGINT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_incident_candidates (
        archive_day VARCHAR NOT NULL, event_hash VARCHAR NOT NULL, timestamp VARCHAR NOT NULL,
        client_ip VARCHAR NOT NULL DEFAULT '', protocol VARCHAR NOT NULL DEFAULT '',
        response_type VARCHAR NOT NULL DEFAULT '', response_rtt DOUBLE,
        rcode VARCHAR NOT NULL DEFAULT '', qname VARCHAR NOT NULL DEFAULT '', qtype VARCHAR NOT NULL DEFAULT '',
        qclass VARCHAR NOT NULL DEFAULT '', answers VARCHAR NOT NULL DEFAULT '',
        diagnostic_class VARCHAR NOT NULL DEFAULT 'normal', raw_json VARCHAR NOT NULL, created_at VARCHAR NOT NULL
      );
      CREATE TABLE IF NOT EXISTS archive_incident_meta (
        archive_day VARCHAR PRIMARY KEY, file_path VARCHAR NOT NULL, file_bytes BIGINT NOT NULL,
        file_mtime_ms DOUBLE NOT NULL, manifest_updated_at VARCHAR NOT NULL,
        snapshot_version VARCHAR NOT NULL, updated_at VARCHAR NOT NULL
      );

      CREATE TABLE IF NOT EXISTS log_store_meta (
        key VARCHAR PRIMARY KEY,
        value VARCHAR NOT NULL
      );

      ALTER TABLE diagnostic_rollups_5m
        ADD COLUMN IF NOT EXISTS client_format_error BIGINT DEFAULT 0;
      ALTER TABLE diagnostic_rollups_5m
        ADD COLUMN IF NOT EXISTS upstream_resolution_failure BIGINT DEFAULT 0;
      ALTER TABLE diagnostic_rollups_5m
        ADD COLUMN IF NOT EXISTS cached_failure_response BIGINT DEFAULT 0;
      ALTER TABLE diagnostic_rollups_5m
        ADD COLUMN IF NOT EXISTS dns_service_failure BIGINT DEFAULT 0;
      ALTER TABLE diagnostic_rollups_5m
        ADD COLUMN IF NOT EXISTS forwarded BIGINT DEFAULT 0;
    `);
    const classificationVersion = await this.get(
      "SELECT value FROM log_store_meta WHERE key = 'classification_version'"
    );
    if (String(classificationVersion?.value || "") !== "3") {
      await this.connection.run(`
        UPDATE dns_logs SET diagnostic_class = ${DIAGNOSTIC_CLASS_SQL};
        DELETE FROM diagnostic_rollups_5m;
        INSERT INTO log_store_meta (key, value) VALUES ('classification_version', '3')
        ON CONFLICT (key) DO UPDATE SET value = excluded.value;
      `);
    }
    const rollupVersion = await this.get(
      "SELECT value FROM log_store_meta WHERE key = 'rollup_version'"
    );
    if (String(rollupVersion?.value || "") !== "2") {
      await this.connection.run(`
        DELETE FROM diagnostic_rollups_5m;
        INSERT INTO log_store_meta (key, value) VALUES ('rollup_version', '2')
        ON CONFLICT (key) DO UPDATE SET value = excluded.value;
      `);
    }
    await this.connection.run(`
      CREATE TABLE IF NOT EXISTS archive_cleanup_progress (
        slot INTEGER PRIMARY KEY CHECK(slot = 1), day VARCHAR NOT NULL
      )
    `);
    await this.discoverArchives();
    const interrupted = await this.get("SELECT day FROM archive_cleanup_progress WHERE slot = 1");
    if (interrupted) {
      const destination = this.archivePath(interrupted.day);
      if (!this.archiveFiles.includes(destination)) throw new Error("归档恢复文件缺失");
      await this.loadArchiveCleanup(interrupted.day, destination);
    }
    // Only archived UTC days with hot rows can require interrupted publication repair.
    const archivedDays = new Set(this.archiveFiles.map(dayFromArchivePath).filter(Boolean));
    if (archivedDays.size) {
      const last = [...archivedDays].sort().at(-1);
      const overlap = await this.rows("SELECT DISTINCT substr(timestamp, 1, 10) AS day FROM dns_logs WHERE timestamp < ?", [dayEnd(last)]);
      for (const { day } of overlap) {
        if (day !== this.archiveCleanup?.day && archivedDays.has(day)) await this.archiveDay(day);
      }
    }
    await this.backfillMissingRollups();
    const recentRollupBuckets = await this.rows(`
      SELECT DISTINCT ${ROLLUP_BUCKET_SQL} AS bucket_start
      FROM dns_logs
      WHERE timestamp >= ?
    `, [new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()]);
    await this.refreshRollupsForBuckets(recentRollupBuckets.map((row) => row.bucket_start));
    await this.refreshView();
    await this.loadSnapshotMeta();
    return this.status();
  }

  async rows(sql, params = []) {
    const reader = await this.connection.runAndReadAll(sql, params);
    return plainValue(reader.getRowObjects());
  }

  async all(sql, params = []) {
    return this.rows(sql, params);
  }

  // Plans only: every call binds fresh parameters and reads current rows.
  // The existing Worker serializes these calls with ingest and archive mutations.
  async behaviorAll(sql, params = []) {
    let statement = this.behaviorPlans.get(sql);
    if (statement) {
      this.behaviorPlans.delete(sql);
      this.behaviorPlanCounters.hits += 1;
    } else {
      statement = await this.connection.prepare(sql);
      if (statement.statementType !== StatementType.SELECT) {
        statement.destroySync();
        throw new Error("Behavior plan cache accepts SELECT only");
      }
      this.behaviorPlanCounters.prepared += 1;
    }
    this.behaviorPlans.set(sql, statement);
    while (this.behaviorPlans.size > 12) {
      const oldest = this.behaviorPlans.keys().next().value;
      this.behaviorPlans.get(oldest).destroySync();
      this.behaviorPlans.delete(oldest);
    }
    try {
      statement.clearBindings();
      statement.bind(params);
      const reader = await statement.runAndReadAll();
      return plainValue(reader.getRowObjects());
    } catch (error) {
      if (this.behaviorPlans.get(sql) === statement) this.behaviorPlans.delete(sql);
      statement.destroySync();
      throw error;
    }
  }

  clearBehaviorPlans() {
    for (const statement of this.behaviorPlans.values()) statement.destroySync();
    this.behaviorPlans.clear();
    this.behaviorPlanCounters.generation += 1;
  }

  behaviorPlanStatus() {
    return { entries: this.behaviorPlans.size, maxEntries: 12, ...this.behaviorPlanCounters };
  }


  async get(sql, params = []) {
    return (await this.rows(sql, params))[0] || null;
  }

  async loadSnapshotMeta() {
    this.snapshotMetaByDay = new Map((await this.rows("SELECT * FROM archive_stat_meta"))
      .map((row) => [String(row.archive_day), row]));
    this.snapshotExclusionMetaByDay = new Map((await this.rows("SELECT * FROM archive_stat_excluded_meta"))
      .map((row) => [String(row.archive_day), row]));
    this.snapshotIncidentMetaByDay = new Map((await this.rows("SELECT * FROM archive_incident_meta"))
      .map((row) => [String(row.archive_day), row]));
    this.snapshotSlowPeakMetaByDay = new Map((await this.rows("SELECT * FROM archive_slow_peak_meta"))
      .map((row) => [String(row.archive_day), row]));
    this.snapshotSlowPeakExclusionMetaByDay = new Map((await this.rows("SELECT * FROM archive_slow_peak_excluded_meta"))
      .map((row) => [String(row.archive_day), row]));
  }

  // Build global aggregates once and keep the active exclusion projection separate.
  // Rule changes therefore rebuild only the exclusion side; raw Parquet is never altered.
  async buildArchiveSnapshots({ maxFiles = 1, exclusionFilter = null } = {}) {
    if (!this.persistent) return { built: 0, remaining: 0 };
    const filter = normalizeSnapshotExclusionFilter(exclusionFilter);
    const exclusionVersion = snapshotVersionForExclusions(filter);
    const limit = Math.max(1, Math.min(2, Number(maxFiles) || 1));
    const pending = [];
    for (const file of this.archiveFiles) {
      const bounds = this.dashboardArchiveBounds?.get(file);
      const day = dayFromArchivePath(file);
      if (!bounds || !day) continue;
      const globalValid = this.snapshotGlobalMatches(file, bounds, day);
      const exclusionValid = this.snapshotExclusionMatches(file, bounds, day, filter);
      const incidentValid = this.snapshotIncidentMatches(file, bounds, day);
      const slowPeakValid = this.snapshotSlowPeakMatches(file, bounds, day);
      const slowPeakExclusionValid = this.snapshotSlowPeakExclusionMatches(file, bounds, day, filter);
      if (!globalValid || !exclusionValid || !incidentValid || !slowPeakValid || !slowPeakExclusionValid) {
        pending.push({ file, day, bounds, globalValid, exclusionValid, incidentValid, slowPeakValid, slowPeakExclusionValid });
      }
    }
    let built = 0, globalBuilt = 0, exclusionBuilt = 0, incidentBuilt = 0, slowPeakBuilt = 0, slowPeakExclusionBuilt = 0;
    for (const item of pending.slice(0, limit)) {
      const { file, day, bounds } = item;
      this.ensureArchiveCapacity();
      const stats = statSync(file);
      const sourceColumns = LOG_COLUMNS.map((column) => column === "diagnostic_class"
        ? `${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class` : column).join(", ");
      const source = `(SELECT ${sourceColumns} FROM read_parquet(${sqlString(file)}, union_by_name = true)) AS snapshot_source`;
      const excludedWhere = filter.ruleCount ? `NOT (${filter.where})` : "FALSE";
      await this.connection.run("BEGIN TRANSACTION");
      try {
        if (!item.globalValid) {
          await this.connection.run("DELETE FROM archive_stat_5m WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_stat_meta WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_summary_5m WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_dashboard_entity_5m WHERE archive_day = ?", [day]);
          await this.connection.run(`
            INSERT INTO archive_stat_5m
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start,
              diagnostic_class, response_type, rcode, COUNT(*) AS total
            FROM ${source}
            GROUP BY bucket_start, diagnostic_class, response_type, rcode
          `);
          await this.connection.run(`
            INSERT INTO archive_summary_5m
            WITH classified AS (
              SELECT timestamp, client_ip, response_type, response_rtt, rcode, qname, qtype, diagnostic_class
              FROM ${source}
            )
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start,
              COUNT(*) AS total,
              COUNT(*) FILTER (WHERE response_type = 'Blocked') AS blocked,
              COUNT(*) FILTER (WHERE rcode = 'NoError') AS no_error,
              COUNT(*) FILTER (WHERE response_type = 'Recursive' AND rcode = 'ServerFailure') AS original_failure_queries,
              COUNT(*) FILTER (WHERE response_type = 'Cached' AND rcode = 'ServerFailure') AS cached_failure_responses,
              COUNT(*) FILTER (WHERE response_type NOT IN ('Blocked', 'Recursive', 'Cached') AND rcode = 'ServerFailure') AS dns_service_failures,
              COUNT(*) FILTER (WHERE rcode = 'ServerFailure') AS client_failure_responses,
              COUNT(*) FILTER (WHERE response_type = 'Recursive') AS recursive_queries,
              COUNT(*) FILTER (WHERE response_type = 'Cached') AS cached_queries,
              COUNT(*) FILTER (WHERE response_type = 'Forwarded') AS forwarded_queries,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'Refused') AS refused,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NxDomain' AND qtype <> 'PTR' AND qname NOT LIKE '%.in-addr.arpa' AND qname NOT LIKE '%.ip6.arpa') AS ordinary_nxdomain,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NxDomain' AND (qname LIKE '%.in-addr.arpa' OR (qtype = 'PTR' AND qname NOT LIKE '%.ip6.arpa'))) AS ipv4_ptr_nxdomain,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NxDomain' AND qname LIKE '%.ip6.arpa') AS ipv6_ptr_nxdomain,
              COUNT(*) FILTER (WHERE diagnostic_class = 'protocol_error') AS protocol_error,
              COUNT(*) FILTER (WHERE diagnostic_class = 'client_format_error') AS client_format_error,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 100) AS slow,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 100 AND response_rtt < 500) AS latency_observe,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 AND response_rtt < 2000) AS warning_slow,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 2000) AS critical_slow,
              COUNT(*) FILTER (WHERE response_type = 'Recursive' AND rcode = 'NoError' AND response_rtt >= 500) AS slow_recursive,
              COUNT(*) FILTER (WHERE response_type = 'Cached' AND rcode = 'NoError' AND response_rtt >= 500) AS slow_cached,
              COUNT(*) FILTER (WHERE response_type NOT IN ('Blocked', 'Recursive', 'Cached') AND rcode = 'NoError' AND response_rtt >= 500) AS slow_other,
              COALESCE(SUM(response_rtt), 0) AS rtt_sum, COUNT(response_rtt) AS rtt_count,
              MAX(CASE WHEN response_type <> 'Blocked' THEN response_rtt END) AS max_rtt,
              COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END), 0) AS slow_rtt_sum,
              COUNT(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS slow_rtt_count,
              MAX(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS slow_max_rtt,
              MIN(timestamp) AS min_timestamp
            FROM classified GROUP BY bucket_start
          `);
          await this.connection.run(`
            INSERT INTO archive_dashboard_entity_5m
            WITH classified AS (
              SELECT timestamp, client_ip, qname, qtype, response_type, response_rtt, rcode
              FROM ${source}
            )
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start, 'client' AS entity_type,
              client_ip AS value, COUNT(*) AS total,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked') AS nonblocked,
              COUNT(*) FILTER (WHERE response_type = 'Blocked') AS blocked,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500) AS slow
            FROM classified WHERE client_ip <> '' GROUP BY bucket_start, client_ip
            UNION ALL
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start, 'domain' AS entity_type,
              qname AS value, COUNT(*) AS total,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked') AS nonblocked,
              COUNT(*) FILTER (WHERE response_type = 'Blocked') AS blocked,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500) AS slow
            FROM classified WHERE qname <> '' GROUP BY bucket_start, qname
            UNION ALL
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start, 'failure_incident' AS entity_type,
              lower(qname) || '|' || qtype || '|' || timestamp AS value, COUNT(*) AS total, 0 AS nonblocked, 0 AS blocked, 0 AS slow
            FROM classified WHERE response_type = 'Recursive' AND rcode = 'ServerFailure'
            GROUP BY bucket_start, value
          `);
          const totals = await this.get("SELECT COALESCE(SUM(total), 0) AS count FROM archive_stat_5m WHERE archive_day = ?", [day]);
          if (Number(totals?.count || 0) !== Number(bounds.row_count)) throw new Error(`全局归档快照行数不匹配：${day}`);
          await this.connection.run("INSERT INTO archive_stat_meta VALUES (?, ?, ?, ?, ?, ?, ?)",
            [day, file, Number(stats.size), Number(stats.mtimeMs), String(bounds.updated_at), SNAPSHOT_VERSION, new Date().toISOString()]);
          globalBuilt += 1;
        }

        if (!item.slowPeakValid) {
          await this.connection.run("DELETE FROM archive_slow_peak_1m WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_slow_peak_meta WHERE archive_day = ?", [day]);
          await this.connection.run(`
            INSERT INTO archive_slow_peak_1m
            SELECT ${sqlString(day)}, substr(timestamp, 1, 16) || ':00.000Z' AS minute_start, COUNT(*) AS count
            FROM ${source}
            WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500
            GROUP BY minute_start
          `);
          const expectedSlowPeak = await this.get(`SELECT COUNT(*) AS count FROM ${source}
            WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500`);
          const projectedSlowPeak = await this.get("SELECT COALESCE(SUM(count), 0) AS count FROM archive_slow_peak_1m WHERE archive_day = ?", [day]);
          if (Number(expectedSlowPeak?.count || 0) !== Number(projectedSlowPeak?.count || 0)) {
            throw new Error(`慢查询峰值快照行数不匹配：${day}`);
          }
          await this.connection.run("INSERT INTO archive_slow_peak_meta VALUES (?, ?, ?, ?, ?, ?, ?)",
            [day, file, Number(stats.size), Number(stats.mtimeMs), String(bounds.updated_at), SLOW_PEAK_SNAPSHOT_VERSION, new Date().toISOString()]);
          slowPeakBuilt += 1;
        }

        if (!item.exclusionValid) {
          await this.connection.run("DELETE FROM archive_stat_excluded_5m WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_stat_excluded_meta WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_summary_excluded_5m WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_dashboard_entity_excluded_5m WHERE archive_day = ?", [day]);
          await this.connection.run(`
            INSERT INTO archive_stat_excluded_5m
            WITH classified AS (
              SELECT ${ROLLUP_BUCKET_SQL} AS bucket_start, diagnostic_class, response_type, rcode
              FROM ${source} WHERE ${excludedWhere}
            )
            SELECT ${sqlString(day)}, bucket_start, diagnostic_class, response_type, rcode, COUNT(*) AS total
            FROM classified GROUP BY bucket_start, diagnostic_class, response_type, rcode
          `, filter.ruleCount ? filter.params : []);
          await this.connection.run(`
            INSERT INTO archive_summary_excluded_5m
            WITH classified AS (
              SELECT timestamp, client_ip, response_type, response_rtt, rcode, qname, qtype,
                diagnostic_class, (${filter.where}) AS included
              FROM ${source}
            )
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start,
              COUNT(*) FILTER (WHERE NOT included) AS total,
              COUNT(*) FILTER (WHERE NOT included AND response_type = 'Blocked') AS blocked,
              COUNT(*) FILTER (WHERE NOT included AND rcode = 'NoError') AS no_error,
              COUNT(*) FILTER (WHERE NOT included AND response_type = 'Recursive' AND rcode = 'ServerFailure') AS original_failure_queries,
              COUNT(*) FILTER (WHERE NOT included AND response_type = 'Cached' AND rcode = 'ServerFailure') AS cached_failure_responses,
              COUNT(*) FILTER (WHERE NOT included AND response_type NOT IN ('Blocked', 'Recursive', 'Cached') AND rcode = 'ServerFailure') AS dns_service_failures,
              COUNT(*) FILTER (WHERE NOT included AND rcode = 'ServerFailure') AS client_failure_responses,
              COUNT(*) FILTER (WHERE NOT included AND response_type = 'Recursive') AS recursive_queries,
              COUNT(*) FILTER (WHERE NOT included AND response_type = 'Cached') AS cached_queries,
              COUNT(*) FILTER (WHERE NOT included AND response_type = 'Forwarded') AS forwarded_queries,
              COUNT(*) FILTER (WHERE NOT included AND response_type <> 'Blocked' AND rcode = 'Refused') AS refused,
              COUNT(*) FILTER (WHERE NOT included AND response_type <> 'Blocked' AND rcode = 'NxDomain' AND qtype <> 'PTR' AND qname NOT LIKE '%.in-addr.arpa' AND qname NOT LIKE '%.ip6.arpa') AS ordinary_nxdomain,
              COUNT(*) FILTER (WHERE NOT included AND response_type <> 'Blocked' AND rcode = 'NxDomain' AND (qname LIKE '%.in-addr.arpa' OR (qtype = 'PTR' AND qname NOT LIKE '%.ip6.arpa'))) AS ipv4_ptr_nxdomain,
              COUNT(*) FILTER (WHERE NOT included AND response_type <> 'Blocked' AND rcode = 'NxDomain' AND qname LIKE '%.ip6.arpa') AS ipv6_ptr_nxdomain,
              COUNT(*) FILTER (WHERE NOT included AND diagnostic_class = 'protocol_error') AS protocol_error,
              COUNT(*) FILTER (WHERE NOT included AND diagnostic_class = 'client_format_error') AS client_format_error,
              COUNT(*) FILTER (WHERE NOT included AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 100) AS slow,
              COUNT(*) FILTER (WHERE NOT included AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 100 AND response_rtt < 500) AS latency_observe,
              COUNT(*) FILTER (WHERE NOT included AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 AND response_rtt < 2000) AS warning_slow,
              COUNT(*) FILTER (WHERE NOT included AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 2000) AS critical_slow,
              COUNT(*) FILTER (WHERE NOT included AND response_type = 'Recursive' AND rcode = 'NoError' AND response_rtt >= 500) AS slow_recursive,
              COUNT(*) FILTER (WHERE NOT included AND response_type = 'Cached' AND rcode = 'NoError' AND response_rtt >= 500) AS slow_cached,
              COUNT(*) FILTER (WHERE NOT included AND response_type NOT IN ('Blocked', 'Recursive', 'Cached') AND rcode = 'NoError' AND response_rtt >= 500) AS slow_other,
              COALESCE(SUM(response_rtt) FILTER (WHERE NOT included), 0) AS rtt_sum,
              COUNT(response_rtt) FILTER (WHERE NOT included) AS rtt_count,
              MAX(CASE WHEN NOT included AND response_type <> 'Blocked' THEN response_rtt END) AS max_rtt,
              COALESCE(SUM(CASE WHEN NOT included AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END), 0) AS slow_rtt_sum,
              COUNT(CASE WHEN NOT included AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS slow_rtt_count,
              MAX(CASE WHEN NOT included AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS slow_max_rtt,
              MIN(timestamp) FILTER (WHERE included) AS included_min_timestamp,
              MAX(CASE WHEN included AND response_type <> 'Blocked' THEN response_rtt END) AS included_max_rtt,
              MAX(CASE WHEN included AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS included_slow_max_rtt
            FROM classified GROUP BY bucket_start
          `, filter.params);
          await this.connection.run(`
            INSERT INTO archive_dashboard_entity_excluded_5m
            WITH classified AS (
              SELECT timestamp, client_ip, qname, qtype, response_type, response_rtt, rcode,
                (${filter.where}) AS included
              FROM ${source}
            )
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start, 'client' AS entity_type,
              client_ip AS value, COUNT(*) AS total,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked') AS nonblocked,
              COUNT(*) FILTER (WHERE response_type = 'Blocked') AS blocked,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500) AS slow
            FROM classified WHERE NOT included AND client_ip <> '' GROUP BY bucket_start, client_ip
            UNION ALL
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start, 'domain' AS entity_type,
              qname AS value, COUNT(*) AS total,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked') AS nonblocked,
              COUNT(*) FILTER (WHERE response_type = 'Blocked') AS blocked,
              COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500) AS slow
            FROM classified WHERE NOT included AND qname <> '' GROUP BY bucket_start, qname
            UNION ALL
            SELECT ${sqlString(day)}, ${ROLLUP_BUCKET_SQL} AS bucket_start, 'failure_incident' AS entity_type,
              lower(qname) || '|' || qtype || '|' || timestamp AS value, COUNT(*) AS total, 0 AS nonblocked, 0 AS blocked, 0 AS slow
            FROM classified WHERE NOT included AND response_type = 'Recursive' AND rcode = 'ServerFailure'
            GROUP BY bucket_start, value
          `, filter.params);
          const excludedTotals = await this.get("SELECT COALESCE(SUM(total), 0) AS count FROM archive_summary_excluded_5m WHERE archive_day = ?", [day]);
          const excludedTrendTotals = await this.get("SELECT COALESCE(SUM(total), 0) AS count FROM archive_stat_excluded_5m WHERE archive_day = ?", [day]);
          const expectedExcluded = filter.ruleCount
            ? Number((await this.get(`SELECT COUNT(*) AS count FROM ${source} WHERE ${excludedWhere}`, filter.params))?.count || 0)
            : 0;
          if (Number(excludedTotals?.count || 0) !== expectedExcluded
            || Number(excludedTrendTotals?.count || 0) !== expectedExcluded) {
            throw new Error(`排除快照行数不匹配：${day}`);
          }
          await this.connection.run("INSERT INTO archive_stat_excluded_meta VALUES (?, ?, ?, ?, ?, ?, ?)",
            [day, file, Number(stats.size), Number(stats.mtimeMs), String(bounds.updated_at), exclusionVersion, new Date().toISOString()]);
          exclusionBuilt += 1;
        }

        if (!item.slowPeakExclusionValid) {
          await this.connection.run("DELETE FROM archive_slow_peak_excluded_1m WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_slow_peak_excluded_meta WHERE archive_day = ?", [day]);
          await this.connection.run(`
            INSERT INTO archive_slow_peak_excluded_1m
            SELECT ${sqlString(day)}, substr(timestamp, 1, 16) || ':00.000Z' AS minute_start, COUNT(*) AS count
            FROM ${source} WHERE ${excludedWhere}
              AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500
            GROUP BY minute_start
          `, filter.ruleCount ? filter.params : []);
          const expectedExcludedSlowPeak = filter.ruleCount
            ? await this.get(`SELECT COUNT(*) AS count FROM ${source} WHERE ${excludedWhere}
                AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500`, filter.params)
            : { count: 0 };
          const projectedExcludedSlowPeak = await this.get("SELECT COALESCE(SUM(count), 0) AS count FROM archive_slow_peak_excluded_1m WHERE archive_day = ?", [day]);
          if (Number(expectedExcludedSlowPeak?.count || 0) !== Number(projectedExcludedSlowPeak?.count || 0)) {
            throw new Error(`排除慢查询峰值快照行数不匹配：${day}`);
          }
          await this.connection.run("INSERT INTO archive_slow_peak_excluded_meta VALUES (?, ?, ?, ?, ?, ?, ?)",
            [day, file, Number(stats.size), Number(stats.mtimeMs), String(bounds.updated_at), slowPeakSnapshotVersionForExclusions(filter), new Date().toISOString()]);
          slowPeakExclusionBuilt += 1;
        }

        if (!item.incidentValid) {
          await this.connection.run("DELETE FROM archive_incident_candidates WHERE archive_day = ?", [day]);
          await this.connection.run("DELETE FROM archive_incident_meta WHERE archive_day = ?", [day]);
          await this.connection.run(`
            INSERT INTO archive_incident_candidates
            SELECT ${sqlString(day)}, event_hash, timestamp, client_ip, protocol, response_type, response_rtt,
              rcode, qname, qtype, qclass, answers, diagnostic_class, raw_json, created_at
            FROM ${source} WHERE ${ACTIONABLE_CLASS_SQL}
          `);
          await this.connection.run("INSERT INTO archive_incident_meta VALUES (?, ?, ?, ?, ?, ?, ?)",
            [day, file, Number(stats.size), Number(stats.mtimeMs), String(bounds.updated_at), INCIDENT_SNAPSHOT_VERSION, new Date().toISOString()]);
          incidentBuilt += 1;
        }
        await this.connection.run("COMMIT");
        if (!item.globalValid) this.snapshotMetaByDay.set(day, { archive_day: day, file_path: file,
          file_bytes: Number(stats.size), file_mtime_ms: Number(stats.mtimeMs), manifest_updated_at: String(bounds.updated_at), snapshot_version: SNAPSHOT_VERSION });
        if (!item.exclusionValid) this.snapshotExclusionMetaByDay.set(day, { archive_day: day, file_path: file,
          file_bytes: Number(stats.size), file_mtime_ms: Number(stats.mtimeMs), manifest_updated_at: String(bounds.updated_at), snapshot_version: exclusionVersion });
        if (!item.incidentValid) this.snapshotIncidentMetaByDay.set(day, { archive_day: day, file_path: file,
          file_bytes: Number(stats.size), file_mtime_ms: Number(stats.mtimeMs), manifest_updated_at: String(bounds.updated_at), snapshot_version: INCIDENT_SNAPSHOT_VERSION });
        if (!item.slowPeakValid) this.snapshotSlowPeakMetaByDay.set(day, { archive_day: day, file_path: file,
          file_bytes: Number(stats.size), file_mtime_ms: Number(stats.mtimeMs), manifest_updated_at: String(bounds.updated_at), snapshot_version: SLOW_PEAK_SNAPSHOT_VERSION });
        if (!item.slowPeakExclusionValid) this.snapshotSlowPeakExclusionMetaByDay.set(day, { archive_day: day, file_path: file,
          file_bytes: Number(stats.size), file_mtime_ms: Number(stats.mtimeMs), manifest_updated_at: String(bounds.updated_at), snapshot_version: slowPeakSnapshotVersionForExclusions(filter) });
        built += 1;
      } catch (error) {
        await this.connection.run("ROLLBACK");
        if (!item.globalValid) this.snapshotMetaByDay.delete(day);
        if (!item.exclusionValid) this.snapshotExclusionMetaByDay.delete(day);
        if (!item.incidentValid) this.snapshotIncidentMetaByDay.delete(day);
        if (!item.slowPeakValid) this.snapshotSlowPeakMetaByDay.delete(day);
        if (!item.slowPeakExclusionValid) this.snapshotSlowPeakExclusionMetaByDay.delete(day);
        throw error;
      }
    }
    return { built, globalBuilt, exclusionBuilt, incidentBuilt, slowPeakBuilt, slowPeakExclusionBuilt,
      remaining: Math.max(0, pending.length - built), total: this.archiveFiles.length, exclusionRuleCount: filter.ruleCount };
  }

  snapshotIdentityMatches(meta, file, bounds, day, version) {
    if (!meta || meta.snapshot_version !== version || meta.file_path !== file
      || String(meta.manifest_updated_at) !== String(bounds.updated_at)) return false;
    try {
      const info = statSync(file);
      return Number(meta.file_bytes) === info.size
        && Math.abs(Number(meta.file_mtime_ms) - info.mtimeMs) < 0.001;
    } catch { return false; }
  }

  snapshotGlobalMatches(file, bounds, day) {
    return this.snapshotIdentityMatches(this.snapshotMetaByDay.get(day), file, bounds, day, SNAPSHOT_VERSION);
  }

  snapshotExclusionMatches(file, bounds, day, exclusionFilter = null) {
    return this.snapshotIdentityMatches(this.snapshotExclusionMetaByDay.get(day), file, bounds, day,
      snapshotVersionForExclusions(exclusionFilter));
  }

  snapshotIncidentMatches(file, bounds, day) {
    return this.snapshotIdentityMatches(this.snapshotIncidentMetaByDay.get(day), file, bounds, day, INCIDENT_SNAPSHOT_VERSION);
  }

  snapshotSlowPeakMatches(file, bounds, day) {
    return this.snapshotIdentityMatches(this.snapshotSlowPeakMetaByDay.get(day), file, bounds, day, SLOW_PEAK_SNAPSHOT_VERSION);
  }

  snapshotSlowPeakExclusionMatches(file, bounds, day, exclusionFilter = null) {
    return this.snapshotIdentityMatches(this.snapshotSlowPeakExclusionMetaByDay.get(day), file, bounds, day,
      slowPeakSnapshotVersionForExclusions(exclusionFilter));
  }

  snapshotMatches(file, bounds, day, exclusionFilter = null) {
    return this.snapshotGlobalMatches(file, bounds, day)
      && this.snapshotExclusionMatches(file, bounds, day, exclusionFilter);
  }

  async snapshotRecentRead(method, sql, params, scope, ctx = this) {
    if (method !== "all" || !/ORDER BY\s+timestamp\s+DESC/i.test(sql) || !/LIMIT\s+30\b/i.test(sql)) return null;
    const selected = this.archiveFiles.filter((file) => {
      const bounds = this.dashboardArchiveBounds?.get(file);
      return !bounds || bounds.max_timestamp >= scope.start && bounds.min_timestamp < scope.end;
    }).sort((left, right) => {
      const a = this.dashboardArchiveBounds?.get(left)?.max_timestamp || "9999-12-31T23:59:59.999Z";
      const b = this.dashboardArchiveBounds?.get(right)?.max_timestamp || "9999-12-31T23:59:59.999Z";
      return b.localeCompare(a) || right.localeCompare(left);
    });
    const columns = LOG_COLUMNS.map((column) => column === "diagnostic_class"
      ? `${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class` : column).join(", ");
    const queryFrom = (source) => sql.replace(/\bFROM\s+all_logs\b/i, `FROM (${source}) AS all_logs`);
    const hotSource = `SELECT ${columns}, FALSE AS archived FROM ${this.visibleHot(scope)}`;
    const hotRows = await ctx.all(queryFrom(hotSource), params);
    let rows = [...hotRows];
    let scanned = 0;
    for (const file of selected) {
      if (rows.length >= 30) {
        const cutoff = String(rows[29]?.timestamp || "");
        const bounds = this.dashboardArchiveBounds?.get(file);
        // Manifest bounds are conservative. Unknown bounds are always scanned before stopping.
        if (bounds?.max_timestamp && cutoff && bounds.max_timestamp < cutoff) break;
      }
      const source = `SELECT ${columns}, TRUE AS archived FROM read_parquet(${sqlString(file)}, union_by_name = true)`;
      rows.push(...await ctx.all(queryFrom(source), params));
      scanned += 1;
      rows.sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
      if (rows.length > 30) rows.length = 30;
    }
    rows.sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
    ctx.snapshotFilesUsed = 0;
    ctx.dashboardFilesBound = scanned;
    return rows.slice(0, 30);
  }

  async snapshotDashboardRead(method, sql, params, scope, ctx = this) {
    const plan = scope?.snapshotPlan;
    if (!plan) return null;
    if (plan.type === "recent") return this.snapshotRecentRead(method, sql, params, scope, ctx);
    if (!snapshotPlanValid(plan, scope)) return null;
    const exclusionFilter = normalizeSnapshotExclusionFilter(plan.exclusionFilter);
    const cut = snapshotCut(scope.start, scope.end);
    if (!cut) return null;
    const selected = this.archiveFiles.filter((file) => {
      const bounds = this.dashboardArchiveBounds?.get(file);
      return !bounds || (bounds.max_timestamp >= scope.start && bounds.min_timestamp <= scope.end);
    });
    const cached = [], uncached = [];
    for (const file of selected) {
      const day = dayFromArchivePath(file);
      const bounds = this.dashboardArchiveBounds?.get(file);
      const valid = plan.type === "incidents"
        ? day && bounds && this.snapshotGlobalMatches(file, bounds, day) && this.snapshotIncidentMatches(file, bounds, day)
        : plan.type === "rawTotal"
          ? day && bounds && this.snapshotGlobalMatches(file, bounds, day)
          : plan.type === "slowPeak"
            ? day && bounds && this.snapshotSlowPeakMatches(file, bounds, day)
              && this.snapshotSlowPeakExclusionMatches(file, bounds, day, exclusionFilter)
            : day && bounds && this.snapshotMatches(file, bounds, day, exclusionFilter);
      (valid ? cached : uncached).push(file);
    }
    if (!cached.length) return null;
    const dayNames = cached.map(dayFromArchivePath);
    const edges = [cut.firstEdge, cut.lastEdge].filter(Boolean);
    const edgeFiles = cached.filter((file) => {
      const bounds = this.dashboardArchiveBounds.get(file);
      return edges.some(([a, b]) => bounds.max_timestamp >= a && bounds.min_timestamp < b);
    });
    const columns = LOG_COLUMNS.map((column) => column === "diagnostic_class"
      ? `${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class` : column).join(", ");
    const hot = `SELECT ${columns}, FALSE AS archived FROM ${this.visibleHot()}`;
    const missing = uncached.length ? ` UNION ALL SELECT ${columns}, TRUE AS archived
      FROM read_parquet([${uncached.map(sqlString).join(",")}], union_by_name = true)` : "";
    const boundary = edgeFiles.length ? ` UNION ALL SELECT ${columns}, TRUE AS archived
      FROM read_parquet([${edgeFiles.map(sqlString).join(",")}], union_by_name = true)
      WHERE ${edges.map(([a, b]) => `(timestamp >= ${sqlString(a)} AND timestamp < ${sqlString(b)})`).join(" OR ")}` : "";
    const incidentCandidates = plan.type === "incidents" ? ` UNION ALL SELECT ${LOG_COLUMNS.join(", ")}, TRUE AS archived
      FROM archive_incident_candidates WHERE archive_day IN (${dayNames.map(sqlString).join(",")})
        AND timestamp >= ${sqlString(cut.fullStart)} AND timestamp < ${sqlString(cut.fullEnd)}` : "";
    await ctx.connection.run(`CREATE OR REPLACE TEMP VIEW dashboard_snapshot_raw AS ${hot}${missing}${boundary}${incidentCandidates}`);
    ctx.snapshotFilesUsed = cached.length;
    ctx.dashboardFilesBound = uncached.length + edgeFiles.length;

    if (plan.type === "trend") {
      const prepared = snapshotTrendSql(sql.replace(/\ball_logs\b/g, "dashboard_snapshot_raw"),
        dayNames, plan.buckets, cut, sqlString);
      return ctx.all(prepared, params);
    }
    if (plan.type === "responseTypes") {
      const prepared = snapshotResponseTypesSql(dayNames, sqlString, exclusionFilter.where);
      return ctx.all(prepared, [scope.start, scope.end, ...exclusionFilter.params,
        cut.fullStart, cut.fullEnd, cut.fullStart, cut.fullEnd]);
    }
    if (plan.type === "rawTotal") {
      const raw = await ctx.get(sql.replace(/\ball_logs\b/g, "dashboard_snapshot_raw"), params);
      const cachedTotal = await ctx.get(`SELECT COALESCE(SUM(total), 0) AS total FROM archive_summary_5m
        WHERE archive_day IN (${dayNames.map(sqlString).join(",")})
          AND bucket_start >= ? AND bucket_start < ?`, [cut.fullStart, cut.fullEnd]);
      return { total: Number(raw?.total || 0) + Number(cachedTotal?.total || 0) };
    }
    if (plan.type === "slowPeak") return this.snapshotSlowPeakRead(sql, params, dayNames, cut, ctx);
    if (plan.type === "summary") return this.snapshotSummaryRead(sql, params, scope, dayNames, cut, exclusionFilter, ctx);
    if (plan.type === "topRanks") return this.snapshotTopAllRead(params, scope, dayNames, cut, exclusionFilter, ctx);
    if (["topClients", "topDomains", "topBlocked"].includes(plan.type)) {
      return this.snapshotTopRead(sql, params, dayNames, cut, plan.type, ctx);
    }
    if (plan.type === "incidents") {
      return method === "get"
        ? ctx.get(sql.replace(/\ball_logs\b/g, "dashboard_snapshot_raw"), params)
        : ctx.all(sql.replace(/\ball_logs\b/g, "dashboard_snapshot_raw"), params);
    }
    return null;
  }

  async snapshotSlowPeakRead(sql, params, days, cut, ctx = this) {
    const rawSql = sql.replace(/\ball_logs\b/g, "dashboard_snapshot_raw")
      .replace(/\s+ORDER BY\s+count DESC,\s*minute DESC\s+LIMIT\s+1\s*$/i, "");
    const daySql = days.map(sqlString).join(",");
    return ctx.get(`SELECT minute, SUM(count) AS count FROM (
      ${rawSql}
      UNION ALL
      SELECT substr(g.minute_start, 1, 16) AS minute,
        SUM(g.count - COALESCE(e.count, 0)) AS count
      FROM archive_slow_peak_1m g LEFT JOIN archive_slow_peak_excluded_1m e
        ON e.archive_day = g.archive_day AND e.minute_start = g.minute_start
      WHERE g.archive_day IN (${daySql}) AND g.minute_start >= ? AND g.minute_start < ?
      GROUP BY g.minute_start
      HAVING SUM(g.count - COALESCE(e.count, 0)) > 0
    ) peak_minutes GROUP BY minute ORDER BY count DESC, minute DESC LIMIT 1`, [...params, cut.fullStart, cut.fullEnd]);
  }

  async snapshotSummaryRead(sql, params, scope, days, cut, exclusionFilter, ctx = this) {
    const raw = await ctx.get(sql.replace(/\ball_logs\b/g, "dashboard_snapshot_raw"), params) || {};
    const daySql = days.map(sqlString).join(",");
    const cached = await ctx.get(`SELECT
      ${["total", "blocked", "no_error", "original_failure_queries", "cached_failure_responses", "dns_service_failures", "client_failure_responses", "recursive_queries", "cached_queries", "forwarded_queries", "refused", "ordinary_nxdomain", "ipv4_ptr_nxdomain", "ipv6_ptr_nxdomain", "protocol_error", "client_format_error", "slow", "latency_observe", "warning_slow", "critical_slow", "slow_recursive", "slow_cached", "slow_other", "rtt_sum", "rtt_count", "slow_rtt_sum", "slow_rtt_count"].map((field) => `COALESCE(SUM(g.${field} - COALESCE(e.${field}, 0)), 0) AS ${field}`).join(",\n      ")},
      MIN(e.included_min_timestamp) AS data_start,
      MAX(e.included_max_rtt) AS max_rtt,
      MAX(e.included_slow_max_rtt) AS slow_max_rtt
      FROM archive_summary_5m g LEFT JOIN archive_summary_excluded_5m e
        ON e.archive_day = g.archive_day AND e.bucket_start = g.bucket_start
      WHERE g.archive_day IN (${daySql}) AND g.bucket_start >= ? AND g.bucket_start < ?`, [cut.fullStart, cut.fullEnd]) || {};

    const entityRows = await ctx.all(`WITH raw_filtered AS (
        SELECT client_ip, qname, qtype, timestamp, response_type, rcode, response_rtt
        FROM dashboard_snapshot_raw
        WHERE timestamp >= ? AND timestamp < ? AND (${exclusionFilter.where})
      ), raw_entities AS (
        SELECT 'client' AS kind, client_ip AS value FROM raw_filtered WHERE client_ip <> ''
        UNION ALL
        SELECT 'domain' AS kind, qname AS value FROM raw_filtered WHERE qname <> ''
        UNION ALL
        SELECT 'slow_client' AS kind, client_ip AS value FROM raw_filtered
          WHERE client_ip <> '' AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500
        UNION ALL
        SELECT 'failure_incident' AS kind, lower(qname) || '|' || qtype || '|' || timestamp AS value FROM raw_filtered
          WHERE response_type = 'Recursive' AND rcode = 'ServerFailure'
      ), cached_agg AS (
        SELECT g.entity_type, g.value,
          SUM(g.total - COALESCE(e.total, 0)) AS total_n,
          SUM(g.slow - COALESCE(e.slow, 0)) AS slow_n
        FROM archive_dashboard_entity_5m g LEFT JOIN archive_dashboard_entity_excluded_5m e
          ON e.archive_day = g.archive_day AND e.bucket_start = g.bucket_start
            AND e.entity_type = g.entity_type AND e.value = g.value
        WHERE g.archive_day IN (${daySql}) AND g.bucket_start >= ? AND g.bucket_start < ?
          AND g.entity_type IN ('client', 'domain', 'failure_incident')
        GROUP BY g.entity_type, g.value
        HAVING SUM(g.total - COALESCE(e.total, 0)) > 0 OR SUM(g.slow - COALESCE(e.slow, 0)) > 0
      ), cached_entities AS (
        SELECT entity_type AS kind, value FROM cached_agg WHERE total_n > 0
        UNION ALL
        SELECT 'slow_client' AS kind, value FROM cached_agg WHERE entity_type = 'client' AND slow_n > 0
      ), combined AS (
        SELECT kind, value FROM raw_entities
        UNION ALL
        SELECT kind, value FROM cached_entities
      )
      SELECT kind, COUNT(DISTINCT value) AS count FROM combined GROUP BY kind`,
      [scope.start, scope.end, ...exclusionFilter.params, cut.fullStart, cut.fullEnd]);
    const entityCounts = new Map(entityRows.map((row) => [row.kind, Number(row.count || 0)]));
    const clients = entityCounts.get("client") || 0;
    const domains = entityCounts.get("domain") || 0;
    const slowClients = entityCounts.get("slow_client") || 0;
    const failureIncidents = entityCounts.get("failure_incident") || 0;

    const merged = { ...raw };
    const additive = ["total", "blocked", "no_error", "original_failure_queries", "cached_failure_responses",
      "dns_service_failures", "client_failure_responses", "recursive_queries", "cached_queries", "forwarded_queries",
      "refused", "ordinary_nxdomain", "ipv4_ptr_nxdomain", "ipv6_ptr_nxdomain", "protocol_error", "client_format_error",
      "slow", "latency_observe", "warning_slow", "critical_slow", "slow_recursive", "slow_cached", "slow_other"];
    for (const field of additive) merged[field] = Number(raw[field] || 0) + Number(cached[field] || 0);
    const rawRttCount = Number(raw._rtt_count || 0);
    const cachedRttCount = Number(cached.rtt_count || 0);
    const rawRttSum = Number(raw._rtt_sum || 0);
    const allRttCount = rawRttCount + cachedRttCount;
    const allRttSum = rawRttSum + Number(cached.rtt_sum || 0);
    // Keep internal aggregate fields exact too: callers/tests may rely on them
    // when validating the merge, and future calculations must not see hot-only counts.
    merged._rtt_count = allRttCount;
    merged._rtt_sum = allRttSum;
    merged.average_rtt = allRttCount ? allRttSum / allRttCount : null;
    const rawSlowRttCount = Number(raw._slow_rtt_count || 0);
    const cachedSlowRttCount = Number(cached.slow_rtt_count || 0);
    const rawSlowRttSum = Number(raw._slow_rtt_sum || 0);
    const allSlowRttCount = rawSlowRttCount + cachedSlowRttCount;
    const allSlowRttSum = rawSlowRttSum + Number(cached.slow_rtt_sum || 0);
    merged._slow_rtt_count = allSlowRttCount;
    merged._slow_rtt_sum = allSlowRttSum;
    merged.slow_average_rtt = allSlowRttCount ? allSlowRttSum / allSlowRttCount : null;
    const maxValue = (a, b) => a === null || a === undefined ? (b ?? null)
      : b === null || b === undefined ? a : Math.max(Number(a), Number(b));
    merged.max_rtt = maxValue(raw.max_rtt, cached.max_rtt);
    merged.slow_max_rtt = maxValue(raw.slow_max_rtt, cached.slow_max_rtt);
    const rawStart = String(raw.data_start || "");
    const cachedStart = String(cached.data_start || "");
    merged.data_start = !rawStart ? cachedStart : !cachedStart ? rawStart : (rawStart < cachedStart ? rawStart : cachedStart);
    merged.clients = clients;
    merged.domains = domains;
    merged.slow_clients = slowClients;
    merged.failure_incidents = failureIncidents;
    return merged;
  }

  async snapshotTopAllRead(params, scope, days, cut, exclusionFilter, ctx = this) {
    const daySql = days.map(sqlString).join(",");
    return ctx.all(`WITH raw_source AS (
        SELECT client_ip, qname, response_type = 'Blocked' AS denied
        FROM dashboard_snapshot_raw
        WHERE timestamp >= ? AND timestamp < ? AND (${exclusionFilter.where})
      ), raw_ranks AS (
        SELECT CASE WHEN GROUPING(client_ip) = 0 THEN 'topClients'
                    WHEN denied THEN 'topBlocked' ELSE 'topDomains' END AS kind,
          COALESCE(client_ip, qname) AS value,
          COUNT(*) AS count,
          COUNT(*) FILTER (WHERE denied) AS blocked
        FROM raw_source
        GROUP BY GROUPING SETS ((client_ip), (qname, denied))
        HAVING COALESCE(client_ip, qname) <> ''
      ), cached_agg AS (
        SELECT g.entity_type, g.value,
          SUM(g.total - COALESCE(e.total, 0)) AS total_n,
          SUM(g.nonblocked - COALESCE(e.nonblocked, 0)) AS nonblocked_n,
          SUM(g.blocked - COALESCE(e.blocked, 0)) AS blocked_n
        FROM archive_dashboard_entity_5m g LEFT JOIN archive_dashboard_entity_excluded_5m e
          ON e.archive_day = g.archive_day AND e.bucket_start = g.bucket_start
            AND e.entity_type = g.entity_type AND e.value = g.value
        WHERE g.archive_day IN (${daySql}) AND g.bucket_start >= ? AND g.bucket_start < ?
          AND g.entity_type IN ('client', 'domain')
        GROUP BY g.entity_type, g.value
      ), cached_ranks AS (
        SELECT 'topClients' AS kind, value, total_n AS count, blocked_n AS blocked
        FROM cached_agg WHERE entity_type = 'client' AND total_n > 0
        UNION ALL
        SELECT 'topDomains' AS kind, value, nonblocked_n AS count, 0 AS blocked
        FROM cached_agg WHERE entity_type = 'domain' AND nonblocked_n > 0
        UNION ALL
        SELECT 'topBlocked' AS kind, value, blocked_n AS count, blocked_n AS blocked
        FROM cached_agg WHERE entity_type = 'domain' AND blocked_n > 0
      ), combined AS (
        SELECT kind, value, count, blocked FROM raw_ranks
        UNION ALL
        SELECT kind, value, count, blocked FROM cached_ranks
      ), summed AS (
        SELECT kind, value, SUM(count) AS count, SUM(blocked) AS blocked
        FROM combined
        GROUP BY kind, value
        HAVING SUM(count) > 0
      )
      SELECT kind, value, count, blocked FROM summed
      QUALIFY ROW_NUMBER() OVER (PARTITION BY kind ORDER BY count DESC, value ASC) <= 10
      ORDER BY kind, count DESC, value ASC`,
      [scope.start, scope.end, ...exclusionFilter.params, cut.fullStart, cut.fullEnd]);
  }

  async snapshotTopRead(sql, params, days, cut, type, ctx = this) {
    const rawSql = sql.replace(/\ball_logs\b/g, "dashboard_snapshot_raw")
      .replace(/\s+ORDER BY\s+count DESC,\s*value ASC\s+LIMIT\s+10\s*$/i, "");
    const config = type === "topClients"
      ? { entityType: "client", measure: "total", blockedMeasure: "blocked" }
      : type === "topDomains"
        ? { entityType: "domain", measure: "nonblocked", blockedMeasure: null }
        : { entityType: "domain", measure: "blocked", blockedMeasure: "blocked" };
    const daySql = days.map(sqlString).join(",");
    const cachedSql = `SELECT g.value,
      SUM(g.${config.measure} - COALESCE(e.${config.measure}, 0)) AS count,
      ${config.blockedMeasure ? `SUM(g.${config.blockedMeasure} - COALESCE(e.${config.blockedMeasure}, 0))` : "0"} AS blocked
      FROM archive_dashboard_entity_5m g LEFT JOIN archive_dashboard_entity_excluded_5m e
        ON e.archive_day = g.archive_day AND e.bucket_start = g.bucket_start
          AND e.entity_type = g.entity_type AND e.value = g.value
      WHERE g.archive_day IN (${daySql}) AND g.bucket_start >= ? AND g.bucket_start < ?
        AND g.entity_type = ${sqlString(config.entityType)}
      GROUP BY g.value HAVING SUM(g.${config.measure} - COALESCE(e.${config.measure}, 0)) > 0`;
    return ctx.all(`WITH raw AS (${rawSql}), cached AS (${cachedSql}), combined AS (
        SELECT value, count, blocked FROM raw
        UNION ALL SELECT value, count, blocked FROM cached
      )
      SELECT value, SUM(count) AS count, SUM(blocked) AS blocked
      FROM combined GROUP BY value ORDER BY count DESC, value ASC LIMIT 10`, [...params, cut.fullStart, cut.fullEnd]);
  }

  preferLiveDuringCleanup(scope) {
    if (scope?.annual && this.year?.start === scope.start) return true;
    const window = this.liveWindow;
    if (!window || window.disabled || !this.liveEligible(scope)) return false;
    if (scope?.live1h) {
      return scope.snapshotPlan?.type !== "recent" && scope.start >= window.start && scope.end <= window.limit;
    }
    if (!scope?.live24h) return false;
    if (scope.snapshotPlan?.type === "recent") {
      return scope.start >= window.start && scope.end <= window.limit &&
        Date.parse(scope.end) - Date.parse(scope.start) === 60000;
    }
    return scope.start === window.start || scope.start === window.next?.start;
  }

  canReadHotDuringCleanup(scope) {
    if (!scope?.start || !scope.end || !scope.snapshotPlan || !this.archiveCleanup ||
        this.archivePublication || this.visibleHot(scope) !== "dns_logs") return false;
    return this.archiveFiles.every(file => {
      const bounds = this.dashboardArchiveBounds?.get(file);
      // Incident reads include the upper endpoint.
      return bounds && (bounds.max_timestamp < scope.start || bounds.min_timestamp > scope.end);
    });
  }

  async readHotDuringCleanup(method, sql, params, scope) {
    if (!["get", "all"].includes(method) || !this.canReadHotDuringCleanup(scope)) {
      throw new Error("Dashboard read requires the normal archive view");
    }
    // An independent DuckDB connection sees committed rows only. Never share
    // temporary views, transaction state or the main connection's interrupt.
    const connection = await this.instance.connect();
    try {
      const columns = LOG_COLUMNS.map(column => column === "diagnostic_class"
        ? `${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class` : column).join(", ");
      await connection.run(`CREATE TEMP VIEW all_logs AS SELECT ${columns}, FALSE AS archived FROM dns_logs`);
      const rows = plainValue((await connection.runAndReadAll(sql, params)).getRowObjects());
      return method === "get" ? rows[0] || null : rows;
    } finally {
      connection.closeSync();
    }
  }

  liveEligible(scope) {
    return process.env.DASHBOARD_INCREMENTAL !== "0" && this.visibleHot(scope) === "dns_logs"
      && this.archiveFiles.every(file => {
        const bounds = this.dashboardArchiveBounds?.get(file);
        return bounds && (bounds.max_timestamp < scope.start || bounds.min_timestamp > scope.end);
      });
  }

  // A checkpoint lives in the same private DuckDB as the logs. Its source
  // fingerprint ignores refresh timestamps (startup rebuilds recent rollups).
  // Ingestion updates bucket totals in the same transaction as accepted rows.
  async _annualSource(start, cut) {
    const rollup = await this.get(`SELECT SUM(total) AS n,
      CAST(bit_xor(hash(bucket_start, total, blocked, critical_slow, warning_slow,
        upstream_failure, refused, protocol_error)) AS VARCHAR) AS fingerprint
      FROM diagnostic_rollups_5m WHERE bucket_start >= ? AND bucket_start < ?`, [start, cut]);
    const archives = this.archiveFiles.map(file => {
      const info = statSync(file);
      return [file, info.size, info.mtimeMs];
    });
    return JSON.stringify([start, cut, rollup, archives, DIAGNOSTIC_CLASS_SQL]);
  }

  async _discardAnnual() {
    await this.connection.run("DELETE FROM log_store_meta WHERE key = 'annual_v1'; DROP TABLE IF EXISTS annual_saved_open; DROP TABLE IF EXISTS temp.annual_tail; DROP TABLE IF EXISTS temp.annual_delta");
  }

  async _annualOpen(table) {
    return this.get(`SELECT count(*) AS n, sum(strlen(raw_json) + strlen(qname) + strlen(client_ip)) AS bytes,
      CAST(bit_xor(hash(timestamp, client_ip, qname, qtype, response_type, rcode, response_rtt,
        diagnostic_class, raw_json)) AS VARCHAR) AS fingerprint FROM ${table}`);
  }

  async saveAnnual() {
    const year = this.year;
    if (!this.persistent || !year?.stats || year.pending || this.archivePublication || this.archiveCleanup ||
        process.env.DASHBOARD_ANNUAL_PERSIST === "0") return false;
    const {start, stats, prefix, trend, diagnostics, rawTotal, responseTypes} = year;
    const cut = stats.cut;
    if (![prefix, trend, diagnostics].every(stage => stage?.cut === cut)) return false;
    try {
      const open = await this._annualOpen("annual_open");
      if (open.n > 250000 || open.bytes > 32 * 1024 * 1024) return false;
      const payload = JSON.stringify({start, cut, stats:{...stats, client:[...stats.client], domain:[...stats.domain]},
        prefix, open, trend, diagnostics,
        rawTotal:rawTotal?.cut === cut ? {...rawTotal, counts:[...rawTotal.counts]} : null,
        responseTypes:responseTypes?.cut === cut ? {...responseTypes, counts:[...responseTypes.counts]} : null});
      if (Buffer.byteLength(payload) > 32 * 1024 * 1024) return false;
      const digest = createHash("sha256").update(await this._annualSource(start, cut)).update(payload).digest("hex");
      await this.connection.run("BEGIN TRANSACTION");
      try {
        await this.connection.run("CREATE OR REPLACE TABLE annual_saved_open AS SELECT * FROM annual_open");
        await this.connection.run(`INSERT INTO log_store_meta VALUES ('annual_v1', ?)
          ON CONFLICT (key) DO UPDATE SET value = excluded.value`, [digest + payload]);
        await this.connection.run("COMMIT");
      } catch (error) {
        await this.connection.run("ROLLBACK");
        throw error;
      }
      return true;
    } catch {
      if (process.env.DASHBOARD_PROFILE === "1") console.error("Annual checkpoint skipped");
      return false;
    }
  }

  async _loadAnnual(scope) {
    const {start, end} = scope;
    const empty = new AnnualWindow(start);
    if (!this.persistent || this.archiveCleanup || process.env.DASHBOARD_ANNUAL_PERSIST === "0") return empty;
    try {
      const row = await this.get("SELECT value FROM log_store_meta WHERE key = 'annual_v1'");
      if (!row) return empty;
      const payload = row.value.slice(64);
      const {start:savedStart, cut, stats, prefix, open, trend, diagnostics, rawTotal, responseTypes} = JSON.parse(payload);
      if (start !== savedStart || cut >= end || cut < start) return empty;
      const digest = createHash("sha256").update(await this._annualSource(start, cut)).update(payload).digest("hex");
      if (digest !== row.value.slice(0,64)) return empty;
      // Open clusters may contain thousands of rows. Keep them columnar
      // throughout save/restore rather than materialising JS objects.
      if (JSON.stringify(await this._annualOpen("annual_saved_open")) !== JSON.stringify(open)) return empty;
      await this.connection.run("CREATE OR REPLACE TEMP TABLE annual_open AS SELECT * FROM annual_saved_open");
      stats.client = new Map(stats.client);
      stats.domain = new Map(stats.domain);
      for (const item of [rawTotal, responseTypes]) if (item) item.counts = new Map(item.counts);
      return Object.assign(empty, {stats, prefix, trend, diagnostics, rawTotal, responseTypes, restored:true});
    } catch {
      return empty;
    }
  }

  // The storage worker serializes this job with all ingestion, retention,
  // preparation and archive changes. No network wait or lock spans requests.
  async _repairAnnual(stages, filter) {
    try {
      await this.year.repair(this, stages, filter);
      return true;
    } catch (error) {
      this.year = null;
      if (process.env.DASHBOARD_PROFILE === "1") console.error("Annual repair fallback",error.code || "QUERY_ERROR");
      return false;
    }
  }

  async annualDashboard(start, end, exclusionFilter, stages, ranks, queuedAt, raw = false) {
    const began = performance.now();
    const results = {};
    const repairing = this.year?.start === start && !!this.year.pending;
    const repaired = repairing && await this._repairAnnual(stages,exclusionFilter);
    const repairMs = repairing ? Math.round(performance.now() - began) : 0;
    for (const [plan, sql, params] of stages) {
      const type = plan.type;
      const started = performance.now();
      const method = type === "summary" || type === "rawTotal" ? "get" : "all";
      const scope = {start, end, annual:true, snapshotPlan:{...plan,exclusionFilter}};
      const result = raw ? await this[method](sql, params) : await this.dashboardRead(method, sql, params, scope);
      if (type === "summary" && !result._liveRanks) {
        // Overflow and disabled projections still use this same read point.
        result._liveRanks = Number(result.total) ? await this.all(ranks, params) : [];
      }
      results[type] = {result, timing:{
        executionMs:Math.round(performance.now()-started),
        queueMs:type === "summary" ? Math.round(began-queuedAt) : 0,
        repairMs:type === "summary" ? repairMs : 0, lateRepair:repaired, rawRetry:raw,
        liveStage:raw ? "raw" : this.liveStage, annualRestored:!!this.year?.restored, cut:this.year?.stats?.cut,
        archiveFilesBound:this.dashboardFilesBound, archiveFilesAvailable:this.archiveFiles.length,
        snapshotFilesUsed:this.snapshotFilesUsed || 0
      }};
    }
    const total = Number(results.summary.result.total);
    if (results.trend.result.reduce((n,row) => n + Number(row.total), 0) !== total ||
        (results.rawTotal && Number(results.rawTotal.result.total) < total)) {
      this.year = null;
      // Retry once against the source within this same serialized job.
      if (!raw) return this.annualDashboard(start,end,exclusionFilter,stages,ranks,queuedAt,true);
      throw new Error("Inconsistent annual statistics");
    }
    return results;
  }

  async restoreAnnual(start, end) {
    if (process.env.DASHBOARD_INCREMENTAL === "0" || process.env.DASHBOARD_ANNUAL === "0") return false;
    if (this.year?.start === start && this.year.stats) return true;
    const loaded = await this._loadAnnual({ start, end });
    if (loaded.restored) {
      this.year = loaded;
      return true;
    }
    return false;
  }

  async prepareAnnual(sql, params, scope) {
    if (this.year?.pending && this.year.start === scope.start) {
      // Use the current server plans even when no foreground reader arrived
      // after a late commit. Never persist an uncorrected checkpoint.
      if (!scope.repairStages) return false;
      await this._repairAnnual(scope.repairStages, scope.snapshotPlan.exclusionFilter);
    }
    // A foreground calculation may already have advanced this stage.
    const stage = scope.snapshotPlan.type;
    const field = {summary:"stats", incidents:"prefix", recent:"diagnostics"}[stage] ?? stage;
    if (stage === "summary" && this.year?.start !== scope.start) this.year = await this._loadAnnual(scope);
    if (this.year?.start === scope.start && this.year[field]?.cut > scope.prepareCut) return true;
    await this.annualRead(sql, params, scope, true);
    return this.year?.start === scope.start && !this.year.statsOverflow;
  }

  async annualRead(sql, params, scope, preparing = false) {
    const type = scope.snapshotPlan.type;
    if (process.env.DASHBOARD_INCREMENTAL === "0" || process.env.DASHBOARD_ANNUAL === "0") return null;
    if (type === "summary" && this.year?.start !== scope.start) this.year = await this._loadAnnual(scope);
    const year = this.year;
    if (!year || year.start !== scope.start) return null;
    if (year.pending) year.dropPending();
    try {
      if (type === "summary" && !preparing) await year.ensureTail(this, scope.end);
      if (type === "summary") return await year.readSummary(this, sql, params, scope, preparing);
      if (type === "recent") return await year.recent(this, sql, params, scope);
      if (type === "trend") return await year.readTrend(this, sql, params, scope);
      if (type === "incidents") return await year.incidents(this, sql, params, scope);
      if (type === "rawTotal" || type === "responseTypes") return await year.counts(this, sql, params, scope);
      return null;
    } catch (error) {
      this.year = null;
      if (process.env.DASHBOARD_PROFILE === "1") console.error("Annual fallback", type, error.code || "QUERY_ERROR");
      return null;
    }
  }

  async prepareLive(stage, currentStart, scope, sql, params) {
    // Each stage is a separate background job. A reset, a competing reader
    // or an archive publication may invalidate the window between jobs.
    if (!this.liveEligible({start:currentStart, end:scope.end})) return false;
    try {
      if (stage === "feed") {
        if (this.liveWindow && this.liveWindow.start > currentStart) return false;
        if (this.liveWindow?.start !== currentStart) {
          this.liveWindow = this.liveWindow?.next?.start === currentStart
            ? this.liveWindow.promote() : await LiveWindow.build(this, currentStart);
        }
        if (scope.start !== currentStart) await this.liveWindow.prepareNext(this);
      }
      const current = this.liveWindow;
      if (!current || current.disabled || current.start !== currentStart) return false;
      const target = scope.start === currentStart ? current : current.next;
      if (!target || target.start !== scope.start) return false;
      if (stage === "summary") await target.readSummary(this, sql, params, scope, true);
      if (stage === "trend") await target.readTrend(this, sql, params, scope);
      if (stage === "incidents") await target.incidents(this, sql, params, scope);
      if (stage === "recent" && current.size >= 100000) {
        await current.recent(this, "SELECT 1 FROM all_logs LIMIT 1", [], {
          start: new Date(Date.parse(scope.end) - 60000).toISOString(), end: scope.end
        });
      }
      return true;
    } catch (error) {
      this.liveWindow = null;
      throw error;
    }
  }

  // Only Dashboard supplies a range. Manifest bounds are conservative: files
  // without trusted bounds remain in the view, and every query keeps its filter.
  async dashboardRead(method, sql, params, scope) {
    this.liveStage = "raw";
    const plan = scope?.snapshotPlan;
    if (scope?.annual && plan) {
      const result = await this.annualRead(sql, params, scope);
      if (result !== null) {
        this.snapshotFilesUsed = 0;
        this.dashboardFilesBound = 0;
        this.liveStage = "annual";
        return result;
      }
    }
    if (scope?.live1h && plan && plan.type !== "recent" && this.liveEligible(scope)) {
      const window = this.liveWindow;
      if (window && !window.disabled && scope.start >= window.start && scope.end <= window.limit) {
        try {
          this.snapshotFilesUsed = this.dashboardFilesBound = 0;
          this.liveStage = "projection";
          return await this[method](sql.replace(/\ball_logs\b/g, "live_feed"), params);
        } catch (error) {
          this.liveWindow = null;
          this.liveStage = "fallback";
          if (process.env.DASHBOARD_PROFILE === "1") console.error("Dashboard 1h projection fallback", error.code || "QUERY_ERROR");
        }
      }
    }
    if ((scope?.live24h || (scope?.annual && plan?.type === "recent")) && plan && this.liveEligible(scope)) {
      try {
        if (plan.type === "summary" && this.liveWindow?.start !== scope.start) {
          const promote = this.liveWindow?.next?.start === scope.start;
          this.liveWindow = promote ? this.liveWindow.promote() : await LiveWindow.build(this, scope.start);
          this.liveStage = promote ? "promote" : "build";
        }
        const window = this.liveWindow;
        if (plan.type === "recent" && window && !window.disabled && scope.start >= window.start &&
            scope.end <= window.limit && Date.parse(scope.end) - Date.parse(scope.start) === 60000) {
          const rows = await window.recent(this, sql, params, scope);
          if (rows !== null) {
            this.liveStage = "recent";
            this.snapshotFilesUsed = this.dashboardFilesBound = 0;
            return rows;
          }
        }
        if (plan.type !== "recent" && window && !window.disabled && window.start === scope.start && scope.end <= window.limit) {
          this.snapshotFilesUsed = this.dashboardFilesBound = 0;
          if (plan.type === "incidents") {
            const previous = window.prefix;
            const rows = await window.incidents(this, sql, params, scope);
            this.liveStage = previous === window.prefix ? "incremental" : window.prefix.advanced ? "advance" : "seal";
            return rows;
          }
          if (plan.type === "trend") {
            this.liveStage = "trend";
            return await window.readTrend(this, sql, params, scope);
          }
          if (this.liveStage === "raw") this.liveStage = "projection";
          if (plan.type === "summary" && plan.incrementalRanks) {
            const result = await window.readSummary(this, sql, params, scope);
            if (result) return result;
          }
          return await this[method](sql.replace(/\ball_logs\b/g, "live_feed"), params);
        }
      } catch (error) {
        this.liveWindow = null;
        this.liveStage = "fallback";
        if (process.env.DASHBOARD_PROFILE === "1") console.error("Dashboard projection fallback", error.code || "QUERY_ERROR");
      }
    }
    if (!["all", "get"].includes(method) || !scope?.start || !scope?.end) throw new Error("Invalid Dashboard read");
    this.snapshotFilesUsed = 0;
    if (scope.snapshotPlan && this.visibleHot(scope) === "dns_logs" && process.env.DASHBOARD_SNAPSHOT_ENABLED !== "0") {
      try {
        const result = await this.snapshotDashboardRead(method, sql, params, scope);
        if (result !== null) return result;
      } catch (error) {
        // An optional, rebuildable projection must never turn an otherwise
        // valid Dashboard request into a failed API response.
        this.snapshotFilesUsed = 0;
        if (!this.lastSnapshotErrorAt || Date.now() - this.lastSnapshotErrorAt > 300000) {
          console.error(`[dashboard-snapshot] fallback to raw: ${error?.message || error}`);
          this.lastSnapshotErrorAt = Date.now();
        }
      }
    }
    const selected = this.archiveFiles.filter((file) => {
      const bounds = this.dashboardArchiveBounds?.get(file);
      return !bounds || bounds.max_timestamp >= scope.start && bounds.min_timestamp <= scope.end;
    });
    this.dashboardFilesBound = selected.length;
    const key = JSON.stringify([this.visibleHot(scope), selected]);
    if (key !== this.dashboardViewKey) {
      const columns = LOG_COLUMNS.map((column) => column === "diagnostic_class"
        ? `${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class` : column).join(", ");
      const hot = `SELECT ${columns}, FALSE AS archived FROM ${this.visibleHot(scope)}`;
      const cold = selected.length ? ` UNION ALL SELECT ${columns}, TRUE AS archived
        FROM read_parquet([${selected.map(sqlString).join(",")}], union_by_name = true)` : "";
      await this.connection.run(`CREATE OR REPLACE TEMP VIEW dashboard_logs AS ${hot}${cold}`);
      this.dashboardViewKey = key;
    }
    return this[method](sql.replace(/\ball_logs\b/g, "dashboard_logs"), params);
  }

  async exec(sql, params = []) {
    this.year = this.liveWindow = null;
    await this._discardAnnual();
    await this.connection.run(sql, params);
    return { status: "ok" };
  }

  rollupSelect(where = "", sources = "dns_logs") {
    return `
      WITH classified_logs AS (
        SELECT *, ${DIAGNOSTIC_CLASS_SQL} AS effective_diagnostic_class
        FROM ${sources}
        ${where}
      )
      SELECT
        ${ROLLUP_BUCKET_SQL} AS bucket_start,
        COUNT(*) AS total,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'normal') AS normal,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'blocked') AS blocked,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'latency_observe') AS latency_observe,
        COUNT(*) FILTER (WHERE effective_diagnostic_class IN ('nxdomain', 'ipv4_ptr_nxdomain', 'ipv6_ptr_nxdomain')) AS nxdomain,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'upstream_resolution_failure') AS upstream_failure,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'upstream_resolution_failure') AS upstream_resolution_failure,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'cached_failure_response') AS cached_failure_response,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'dns_service_failure') AS dns_service_failure,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'refused') AS refused,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'protocol_error') AS protocol_error,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'client_format_error') AS client_format_error,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'warning_slow') AS warning_slow,
        COUNT(*) FILTER (WHERE effective_diagnostic_class = 'critical_slow') AS critical_slow,
        COUNT(*) FILTER (WHERE response_type = 'Recursive') AS recursive,
        COUNT(*) FILTER (WHERE response_type = 'Cached') AS cached,
        COUNT(*) FILTER (WHERE response_type = 'Forwarded') AS forwarded,
        COUNT(*) FILTER (WHERE response_type = 'Recursive' AND rcode = 'NoError' AND response_rtt >= 500) AS slow_recursive,
        COUNT(*) FILTER (WHERE response_type = 'Cached' AND rcode = 'NoError' AND response_rtt >= 500) AS slow_cached,
        AVG(response_rtt) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError') AS average_rtt,
        approx_quantile(response_rtt, 0.50) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError') AS p50_rtt,
        approx_quantile(response_rtt, 0.95) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError') AS p95_rtt,
        approx_quantile(response_rtt, 0.99) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError') AS p99_rtt,
        MAX(response_rtt) FILTER (WHERE response_type <> 'Blocked') AS max_rtt,
        ${sqlString(new Date().toISOString())} AS updated_at
      FROM classified_logs
      GROUP BY bucket_start
    `;
  }

  async backfillMissingRollups() {
    // Skip percentile calculations and diagnostic classification for buckets
    // already materialized. Never infer coverage from min/max timestamps.
    const missing = await this.get(`SELECT 1 AS missing FROM (
      SELECT ${ROLLUP_BUCKET_SQL} AS bucket_start FROM ${this.visibleHot()}
      EXCEPT SELECT bucket_start FROM diagnostic_rollups_5m
    ) gaps LIMIT 1`);
    if (!missing) return;
    const where = `WHERE ${ROLLUP_BUCKET_SQL} NOT IN (SELECT bucket_start FROM diagnostic_rollups_5m)`;
    await this.connection.run(`INSERT INTO diagnostic_rollups_5m (${ROLLUP_COLUMN_SQL})
      ${this.rollupSelect(where, this.visibleHot())}`);
  }

  async refreshRollupsForBuckets(bucketStarts = []) {
    const buckets = [...new Set(bucketStarts.map(String).filter(Boolean))];
    if (!buckets.length) return;
    const placeholders = buckets.map(() => "?").join(", ");
    const ordered = [...buckets].sort();
    const end = new Date(Date.parse(ordered.at(-1)) + 300000).toISOString();
    const range = `timestamp >= ${sqlString(ordered[0])} AND timestamp < ${sqlString(end)}`;
    await this.connection.run(
      `DELETE FROM diagnostic_rollups_5m WHERE bucket_start IN (${placeholders})`,
      buckets
    );
    // A late arrival may target a day already stored in Parquet. Recompute
    // the affected bucket from BOTH hot and archived rows; otherwise the old
    // hot-only algorithm silently overwrites a complete historical Rollup.
    const bucketDays = new Set(buckets.map((bucket) => bucket.slice(0, 10)));
    const archived = this.archiveFiles.filter((file) => bucketDays.has(dayFromArchivePath(file)));
    const sources = archived.length
      ? `(SELECT ${LOG_COLUMN_SQL} FROM ${this.visibleHot()} UNION ALL SELECT ${LOG_COLUMN_SQL}
          FROM read_parquet([${archived.map(sqlString).join(", ")}], union_by_name = true))`
      : this.visibleHot();
    await this.connection.run(`
      INSERT INTO diagnostic_rollups_5m (${ROLLUP_COLUMN_SQL})
      ${this.rollupSelect(`WHERE ${range} AND ${ROLLUP_BUCKET_SQL} IN (${buckets.map(sqlString).join(", ")})`, sources)}
    `);
  }

  async discoverArchives() {
    if (!this.persistent) {
      this.archiveFiles = [];
      return;
    }
    this.archiveFiles = directoryFiles(this.archiveDirectory);
    const existing = new Set(this.archiveFiles);
    const manifestRows = await this.rows("SELECT archive_day, file_path FROM archive_manifest");
    const knownDays = new Set(manifestRows.filter(row => existing.has(row.file_path)).map(row => row.archive_day));
    for (const row of manifestRows) {
      if (!existing.has(row.file_path)) {
        await this.connection.run("DELETE FROM archive_manifest WHERE archive_day = ?", [row.archive_day]);
        for (const table of ["archive_stat_5m", "archive_stat_meta", "archive_stat_excluded_5m", "archive_stat_excluded_meta",
          "archive_summary_5m", "archive_summary_excluded_5m", "archive_dashboard_entity_5m", "archive_dashboard_entity_excluded_5m",
          "archive_incident_candidates", "archive_incident_meta", "archive_slow_peak_1m", "archive_slow_peak_excluded_1m",
          "archive_slow_peak_meta", "archive_slow_peak_excluded_meta"]) {
          await this.connection.run(`DELETE FROM ${table} WHERE archive_day = ?`, [row.archive_day]);
        }
        this.snapshotMetaByDay.delete(String(row.archive_day));
        this.snapshotExclusionMetaByDay.delete(String(row.archive_day));
        this.snapshotIncidentMetaByDay.delete(String(row.archive_day));
        this.snapshotSlowPeakMetaByDay.delete(String(row.archive_day));
        this.snapshotSlowPeakExclusionMetaByDay.delete(String(row.archive_day));
      }
    }
    for (const file of this.archiveFiles) {
      const day = dayFromArchivePath(file);
      if (!day) continue;
      if (!knownDays.has(day)) await this.updateManifest(day, file);
    }
  }

  async refreshView(archivedEnd = null) {
    // Moving an older day cannot change either prepared window. The manifest
    // bounds are still checked on every read, including after a refresh.
    if (!archivedEnd) this.year = null;
    if (!archivedEnd || !this.liveWindow || archivedEnd > this.liveWindow.start) this.liveWindow = null;
    this.clearBehaviorPlans();
    this.archiveFiles = this.persistent ? directoryFiles(this.archiveDirectory) : [];
    this.dashboardViewKey = null;
    this.dashboardArchiveBounds = new Map((await this.rows(`
      SELECT file_path, min_timestamp, max_timestamp, file_bytes, row_count, updated_at FROM archive_manifest
    `)).filter((row) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.min_timestamp)
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(row.max_timestamp)
      && Number.isFinite(Date.parse(row.min_timestamp)) && Number.isFinite(Date.parse(row.max_timestamp))
      && row.min_timestamp <= row.max_timestamp
      && existsSync(row.file_path) && statSync(row.file_path).size === Number(row.file_bytes))
      .map((row) => [row.file_path, row]));
    const classifiedColumns = LOG_COLUMNS.map((column) => column === "diagnostic_class"
      ? `${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class`
      : column).join(", ");
    const hot = `SELECT ${classifiedColumns}, FALSE AS archived FROM ${this.visibleHot()}`;
    if (!this.archiveFiles.length) {
      await this.connection.run(`CREATE OR REPLACE TEMP VIEW all_logs AS ${hot}`);
      return;
    }
    const files = `[${this.archiveFiles.map(sqlString).join(",")}]`;
    await this.connection.run(`
      CREATE OR REPLACE TEMP VIEW all_logs AS
      ${hot}
      UNION ALL
      SELECT ${classifiedColumns}, TRUE AS archived
      FROM read_parquet(${files}, union_by_name = true)
    `);
  }

  async ingest(entries = []) {
    const usable = entries.filter((entry) => entry?.qname);
    if (!usable.length) return { accepted: 0, duplicates: entries.length };
    const days = new Set(usable.map(entry => entry.timestamp?.slice(0, 10)));
    const archives = this.archiveFiles.filter(file => days.has(dayFromArchivePath(file)));
    const archivedDuplicate = archives.length ? `
      AND NOT EXISTS (
        SELECT 1 FROM read_parquet([${archives.map(sqlString).join(",")}], union_by_name = true) archived
        WHERE archived.event_hash = ingest_batch.event_hash
      )` : "";
    await this.connection.run("DROP TABLE IF EXISTS ingest_batch");
    await this.connection.run("CREATE TEMP TABLE ingest_batch AS SELECT * FROM dns_logs WHERE FALSE");
    const appender = await this.connection.createAppender("ingest_batch");
    try {
      for (const entry of usable) {
        for (const value of [
          entry.eventHash, entry.timestamp, entry.clientIp, entry.protocol, entry.responseType
        ]) appender.appendVarchar(String(value || ""));
        if (entry.responseRtt === null || entry.responseRtt === undefined) appender.appendNull();
        else appender.appendDouble(Number(entry.responseRtt));
        for (const value of [
          entry.rcode, entry.qname, entry.qtype, entry.qclass, entry.answers,
          entry.diagnosticClass, entry.rawJson, entry.createdAt
        ]) appender.appendVarchar(String(value || ""));
        appender.endRow();
      }
      appender.closeSync();
    } catch (error) {
      try { appender.closeSync(); } catch { /* 继续清理暂存表 */ }
      throw error;
    }
    await this.connection.run("BEGIN TRANSACTION");
    try {
      await this.connection.run(`
        CREATE OR REPLACE TEMP TABLE accepted_batch AS
        SELECT ${LOG_COLUMN_SQL}
        FROM ingest_batch
        QUALIFY row_number() OVER (PARTITION BY event_hash ORDER BY timestamp DESC) = 1
          AND NOT EXISTS (
            SELECT 1 FROM dns_logs existing WHERE existing.event_hash = ingest_batch.event_hash
          )${archivedDuplicate}
      `);
      const acceptedRow = await this.get("SELECT COUNT(*) AS total FROM accepted_batch");
      const affectedBuckets = await this.rows(`
        SELECT DISTINCT ${ROLLUP_BUCKET_SQL} AS bucket_start FROM accepted_batch
      `);
      await this.connection.run(`INSERT INTO dns_logs BY NAME SELECT ${LOG_COLUMN_SQL} FROM accepted_batch`);
      await this.refreshRollupsForBuckets(affectedBuckets.map((row) => row.bucket_start));
      await this.connection.run("COMMIT");
      const accepted = Number(acceptedRow?.total || 0);
      try {
        await this.year?.committed(this,affectedBuckets,accepted);
      } catch {
        this.year = null;
      }
      try {
        await this.liveWindow?.append(this, accepted, affectedBuckets);
      } catch {
        this.liveWindow = null;
      }
      return { accepted, duplicates: Math.max(0, entries.length - accepted) };
    } catch (error) {
      await this.connection.run("ROLLBACK");
      throw error;
    } finally {
      await this.connection.run("DROP TABLE IF EXISTS accepted_batch");
      await this.connection.run("DROP TABLE IF EXISTS ingest_batch");
    }
  }

  archivePath(day) {
    const [year, month, date] = day.split("-");
    return path.join(this.archiveDirectory, `year=${year}`, `month=${month}`, `day=${date}`, "dns-logs.parquet");
  }

  async updateManifest(day, file) {
    const aggregate = await this.get(`
      SELECT COUNT(*) AS total, MIN(timestamp) AS oldest, MAX(timestamp) AS newest
      FROM read_parquet(${sqlString(file)})
    `);
    const bytes = existsSync(file) ? Number(statSync(file).size || 0) : 0;
    await this.connection.run(`
      INSERT INTO archive_manifest (
        archive_day, file_path, row_count, min_timestamp, max_timestamp, file_bytes, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (archive_day) DO UPDATE SET
        file_path = excluded.file_path,
        row_count = excluded.row_count,
        min_timestamp = excluded.min_timestamp,
        max_timestamp = excluded.max_timestamp,
        file_bytes = excluded.file_bytes,
        updated_at = excluded.updated_at
    `, [
      day,
      file,
      Number(aggregate?.total || 0),
      String(aggregate?.oldest || ""),
      String(aggregate?.newest || ""),
      bytes,
      new Date().toISOString()
    ]);
  }

  visibleHot(scope = null) {
    const progress = this.archiveCleanup;
    if (!progress || (scope && (scope.end < progress.day || scope.start >= progress.end))) return "dns_logs";
    // Only the pending day needs an anti-join. All unaffected partitions keep
    // their existing pruning and no foreground read rescans the Parquet file.
    const day = sqlString(progress.day);
    const end = sqlString(progress.end);
    return `(SELECT * FROM dns_logs WHERE timestamp < ${day} OR timestamp >= ${end}
      UNION ALL SELECT hot.* FROM dns_logs hot ANTI JOIN archive_cleanup_ids ids USING(event_hash)
      WHERE hot.timestamp >= ${day} AND hot.timestamp < ${end})`;
  }

  async loadArchiveCleanup(day, destination) {
    const end = dayEnd(day);
    await this.connection.run(`
      CREATE OR REPLACE TEMP TABLE archive_cleanup_ids AS
      SELECT hot.event_hash FROM dns_logs hot SEMI JOIN read_parquet(${sqlString(destination)}) archived USING(event_hash)
      WHERE hot.timestamp >= ? AND hot.timestamp < ?
    `, [day, end]);
    this.archiveCleanup = {day, end, batchSize:4096};
  }

  async cleanupArchivedBatch() {
    const cleanup = this.archiveCleanup;
    if (!cleanup) return 0;
    const started = performance.now();
    const {day, end, batchSize} = cleanup;
    await this.connection.run(`CREATE OR REPLACE TEMP TABLE archive_cleanup_batch AS
      SELECT event_hash FROM archive_cleanup_ids LIMIT ${batchSize}`);
    const {total} = await this.get("SELECT count(*) AS total FROM archive_cleanup_batch");
    const moved = Number(total);
    await this.connection.run("BEGIN TRANSACTION");
    let complete;
    try {
      await this.connection.run(`DELETE FROM dns_logs WHERE timestamp >= ? AND timestamp < ?
        AND event_hash IN (SELECT event_hash FROM archive_cleanup_batch)`, [day, end]);
      await this.connection.run("DELETE FROM archive_cleanup_ids WHERE event_hash IN (SELECT event_hash FROM archive_cleanup_batch)");
      complete = !await this.get("SELECT 1 AS pending FROM archive_cleanup_ids LIMIT 1");
      if (complete) await this.connection.run("DELETE FROM archive_cleanup_progress WHERE slot = 1");
      await this.connection.run("COMMIT");
    } catch (error) {
      await this.connection.run("ROLLBACK");
      throw error;
    }
    if (complete) {
      this.archiveCleanup = null;
      // Keep the temp table until all views are rebound; its empty contents
      // also make the previous view equivalent if rebinding ever fails.
      await this.refreshView(end);
    } else {
      // Bound the foreground wait when the worker owns a live projection.
      const targetMs = this.liveWindow && !this.liveWindow.disabled ? 100 : 700;
      const ratio = targetMs / Math.max(1, performance.now() - started);
      const next = Math.round(batchSize * Math.max(0.5, Math.min(1.25, ratio)));
      cleanup.batchSize = Math.max(512, Math.min(8192, next));
    }
    return moved;
  }

  async finishArchivePublication() {
    const pending = this.archivePublication;
    if (!pending) return;
    const {day, end, destination, buckets, batchCleanup} = pending;
    // Retry this durability barrier before deleting hot rows on every recovery.
    if (process.platform !== "win32") {
      const archiveRoot = path.resolve(this.archiveDirectory);
      let directory = path.dirname(path.resolve(destination));
      while (directory.startsWith(archiveRoot + path.sep)) {
        syncPath(directory);
        directory = path.dirname(directory);
      }
      syncPath(archiveRoot);
    }
    await this.connection.run("BEGIN TRANSACTION");
    try {
      if (batchCleanup) {
        await this.loadArchiveCleanup(day, destination);
        await this.connection.run("INSERT INTO archive_cleanup_progress VALUES (1, ?) ON CONFLICT (slot) DO UPDATE SET day=excluded.day", [day]);
      } else {
        await this.connection.run("DELETE FROM dns_logs WHERE timestamp >= ? AND timestamp < ?", [day, end]);
      }
      await this.updateManifest(day, destination);
      if (buckets.length) {
        // The file is already published. Include it even if the old view did not.
        this.archiveFiles = [...new Set([...this.archiveFiles, destination])];
        await this.refreshRollupsForBuckets(buckets);
      }
      await this.connection.run("COMMIT");
    } catch (error) {
      await this.connection.run("ROLLBACK");
      throw error;
    }
    this.snapshotMetaByDay.delete(day);
    this.snapshotExclusionMetaByDay.delete(day);
    this.snapshotIncidentMetaByDay.delete(day);
    this.snapshotSlowPeakMetaByDay.delete(day);
    this.snapshotSlowPeakExclusionMetaByDay.delete(day);
    if (buckets.length) this.year = null;
    else if (this.year?.diagnostics) this.year.diagnostics = null;
    await this.refreshView(end);
    this.archivePublication = null;
  }

  async archiveDay(day, {batchCleanup = false} = {}) {
    if (!this.persistent || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(Date.parse(day))) return 0;
    if (this.archivePublication) await this.finishArchivePublication();
    const end = dayEnd(day);
    const range = `timestamp >= ${sqlString(day)} AND timestamp < ${sqlString(end)}`;
    const where = `WHERE ${range}`;
    const hotCount = Number((await this.get(`SELECT count(*) AS total FROM dns_logs ${where}`))?.total || 0);
    if (!hotCount) return 0;
    this.ensureArchiveCapacity();
    const destination = this.archivePath(day);
    mkdirSync(path.dirname(destination), { recursive: true });
    const temporary = path.join(this.temporaryDirectory, `archive-${day}-${process.pid}.parquet`);
    if (existsSync(temporary)) unlinkSync(temporary);
    this.clearBehaviorPlans();
    const existing = existsSync(destination);
    const hot = `SELECT ${LOG_COLUMN_SQL} FROM dns_logs ${where}`;
    const archived = existing ? `read_parquet(${sqlString(destination)})` : null;
    // Moving distinct rows leaves the rollups unchanged. Only repair buckets
    // whose logical row set changes when a previously published row is deduplicated.
    const buckets = existing ? (await this.rows(`
      SELECT DISTINCT ${ROLLUP_BUCKET_SQL} AS bucket_start FROM dns_logs
      ${where} AND event_hash IN (SELECT event_hash FROM ${archived})
    `)).map(row => row.bucket_start) : [];
    const source = existing ? `
      SELECT ${LOG_COLUMN_SQL} FROM (
        SELECT ${LOG_COLUMN_SQL} FROM ${archived} UNION ALL ${hot}
      ) combined QUALIFY row_number() OVER (PARTITION BY event_hash ORDER BY created_at DESC) = 1
    ` : hot;
    try {
      await this.connection.run(`
        COPY (${source} ORDER BY timestamp) TO ${sqlString(temporary)}
        (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 122880)
      `);
      const staged = `read_parquet(${sqlString(temporary)})`;
      const input = existing ? `SELECT event_hash FROM ${archived} UNION ALL SELECT event_hash FROM dns_logs ${where}`
        : `SELECT event_hash FROM dns_logs ${where}`;
      const missing = await this.get(`
        SELECT 1 AS missing FROM (${input}) AS original
        ANTI JOIN ${staged} AS staged USING (event_hash) LIMIT 1
      `);
      if (missing) throw new Error(`归档校验失败：${day}`);
      syncPath(temporary, "r+");
      renameSync(temporary, destination);
      this.archivePublication = {day, end, destination, buckets, batchCleanup};
      await this.finishArchivePublication();
      if (batchCleanup) this.archiveVisibilityRepaired = buckets.length > 0;
      return batchCleanup ? await this.cleanupArchivedBatch() : hotCount;
    } finally {
      if (existsSync(temporary)) unlinkSync(temporary);
    }
  }

  async deleteArchiveFile(day, file) {
    this.clearBehaviorPlans();
    if (existsSync(file)) unlinkSync(file);
    await this.connection.run("DELETE FROM archive_manifest WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_stat_5m WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_stat_meta WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_stat_excluded_5m WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_stat_excluded_meta WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_summary_5m WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_summary_excluded_5m WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_dashboard_entity_5m WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_dashboard_entity_excluded_5m WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_slow_peak_1m WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_slow_peak_excluded_1m WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_slow_peak_meta WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_slow_peak_excluded_meta WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_incident_candidates WHERE archive_day = ?", [day]);
    await this.connection.run("DELETE FROM archive_incident_meta WHERE archive_day = ?", [day]);
    this.snapshotMetaByDay.delete(day);
    this.snapshotExclusionMetaByDay.delete(day);
    this.snapshotIncidentMetaByDay.delete(day);
    this.snapshotSlowPeakMetaByDay.delete(day);
    this.snapshotSlowPeakExclusionMetaByDay.delete(day);
  }

  async filterArchiveFile(day, file, cutoff) {
    this.clearBehaviorPlans();
    this.ensureArchiveCapacity();
    const temporary = path.join(this.temporaryDirectory, `retention-${day}-${process.pid}.parquet`);
    if (existsSync(temporary)) unlinkSync(temporary);
    await this.connection.run(`
      COPY (
        SELECT ${LOG_COLUMN_SQL}
        FROM read_parquet(${sqlString(file)})
        WHERE timestamp >= ${sqlString(cutoff)}
        ORDER BY timestamp
      ) TO ${sqlString(temporary)}
      (FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 122880)
    `);
    const remaining = Number((await this.get(`
      SELECT COUNT(*) AS total FROM read_parquet(${sqlString(temporary)})
    `))?.total || 0);
    if (!remaining) {
      unlinkSync(temporary);
      await this.deleteArchiveFile(day, file);
      return;
    }
    renameSync(temporary, file);
    await this.updateManifest(day, file);
    this.snapshotMetaByDay.delete(day);
    this.snapshotExclusionMetaByDay.delete(day);
    this.snapshotIncidentMetaByDay.delete(day);
    this.snapshotSlowPeakMetaByDay.delete(day);
    this.snapshotSlowPeakExclusionMetaByDay.delete(day);
  }

  async deleteBefore(cutoff) {
    this.year = this.liveWindow = null;
    await this._discardAnnual();
    if (this.persistent) while (this.archiveCleanup) await this.cleanupArchivedBatch();
    this.clearBehaviorPlans();
    const before = await this.status();
    await this.connection.run("DELETE FROM dns_logs WHERE timestamp < ?", [cutoff]);
    await this.connection.run("DELETE FROM diagnostic_rollups_5m WHERE bucket_start < ?", [cutoff]);
    const manifests = await this.rows(`
      SELECT archive_day, file_path, min_timestamp, max_timestamp FROM archive_manifest ORDER BY archive_day
    `);
    for (const item of manifests) {
      if (!existsSync(item.file_path)) {
        await this.connection.run("DELETE FROM archive_manifest WHERE archive_day = ?", [item.archive_day]);
      } else if (item.max_timestamp < cutoff) {
        await this.deleteArchiveFile(item.archive_day, item.file_path);
      } else if (item.min_timestamp < cutoff) {
        await this.filterArchiveFile(item.archive_day, item.file_path, cutoff);
      }
    }
    await this.refreshView();
    await this.connection.run("CHECKPOINT");
    const after = await this.status();
    return { deleted: Math.max(0, before.total - after.total), remaining: after.total };
  }

  async clearAll() {
    this.year = this.liveWindow = null;
    await this._discardAnnual();
    await this.connection.run("DROP TABLE IF EXISTS temp.annual_open; DROP TABLE IF EXISTS temp.live_open; DROP TABLE IF EXISTS temp.live_open_b; DROP TABLE IF EXISTS temp.live_feed; DROP TABLE IF EXISTS temp.live_recent");
    if (this.persistent) while (this.archiveCleanup) await this.cleanupArchivedBatch();
    this.clearBehaviorPlans();
    const before = await this.status();
    await this.connection.run("DELETE FROM dns_logs");
    await this.connection.run("DELETE FROM diagnostic_rollups_5m");
    for (const item of await this.rows("SELECT archive_day, file_path FROM archive_manifest")) {
      if (existsSync(item.file_path)) unlinkSync(item.file_path);
    }
    await this.connection.run("DELETE FROM archive_manifest");
    for (const table of ["archive_stat_5m", "archive_stat_meta", "archive_stat_excluded_5m", "archive_stat_excluded_meta",
      "archive_summary_5m", "archive_summary_excluded_5m", "archive_dashboard_entity_5m", "archive_dashboard_entity_excluded_5m",
      "archive_incident_candidates", "archive_incident_meta", "archive_slow_peak_1m", "archive_slow_peak_excluded_1m",
      "archive_slow_peak_meta", "archive_slow_peak_excluded_meta"]) {
      await this.connection.run(`DELETE FROM ${table}`);
    }
    this.snapshotMetaByDay.clear();
    this.snapshotExclusionMetaByDay.clear();
    this.snapshotIncidentMetaByDay.clear();
    this.snapshotSlowPeakMetaByDay.clear();
    this.snapshotSlowPeakExclusionMetaByDay.clear();
    await this.refreshView();
    await this.connection.run("CHECKPOINT");
    return { deleted: before.total, remaining: 0 };
  }

  async maintenanceSlice({ stage, archiveCutoff, retentionCutoff, changed }) {
    if (this.archivePublication) await this.finishArchivePublication();
    if (this.archiveCleanup) return {stage,moved:await this.cleanupArchivedBatch()};
    if (stage === "retention" && retentionCutoff) {
      const { oldest } = await this.get("SELECT MIN(timestamp) AS oldest FROM dns_logs WHERE timestamp < ?", [retentionCutoff]);
      if (oldest) {
        this.year = this.liveWindow = null;
        const day = oldest.slice(0, 10);
        const exclusive = dayEnd(day);
        const cutoff = retentionCutoff < exclusive ? retentionCutoff : exclusive;
        const args = [day, cutoff];
        const deleted = Number((await this.get("SELECT count(*) AS n FROM dns_logs WHERE timestamp >= ? AND timestamp < ?", args)).n);
        await this.connection.run("BEGIN TRANSACTION");
        try {
          await this._discardAnnual();
          await this.connection.run("DELETE FROM dns_logs WHERE timestamp >= ? AND timestamp < ?", args);
          await this.connection.run("DELETE FROM diagnostic_rollups_5m WHERE bucket_start >= ? AND bucket_start < ?", args);
          await this.connection.run("COMMIT");
        } catch (error) {
          await this.connection.run("ROLLBACK");
          throw error;
        }
        return { stage, deleted };
      }
      const file = await this.get(`
        SELECT archive_day, file_path, row_count, max_timestamp FROM archive_manifest
        WHERE min_timestamp < ? ORDER BY min_timestamp LIMIT 1
      `, [retentionCutoff]);
      if (file) {
        await this._discardAnnual();
        if (!existsSync(file.file_path) || file.max_timestamp < retentionCutoff) {
          await this.deleteArchiveFile(file.archive_day, file.file_path);
        } else {
          await this.filterArchiveFile(file.archive_day, file.file_path, retentionCutoff);
        }
        await this.refreshView();
        const current = await this.get("SELECT row_count FROM archive_manifest WHERE archive_day = ?", [file.archive_day]);
        return { stage, deleted: Number(file.row_count) - Number(current?.row_count ?? 0) };
      }
    }
    if (stage === "retention") return { stage: "archive" };
    if (stage === "archive" && this.persistent) {
      const rows = await this.rows(`
        SELECT substr(timestamp,1,10) AS day, count(*) AS total,
          min(created_at) AS first_arrival, max(created_at) AS last_arrival
        FROM dns_logs WHERE timestamp < ? GROUP BY 1 ORDER BY 1
      `, [archiveCutoff]);
      const archived = new Set(this.archiveFiles.map(dayFromArchivePath));
      const now = Date.now();
      // Coalesce late arrivals rather than repeatedly rewriting an already
      // sealed day for every small ingest. A maximum wait preserves progress.
      const ready = rows.find(row => !archived.has(row.day)) ?? rows.find(row =>
        Number(row.total) >= 4096 || now - Date.parse(row.last_arrival) >= 15000 ||
        now - Date.parse(row.first_arrival) >= 90000);
      if (ready) {
        const moved = await this.archiveDay(ready.day, {batchCleanup:true});
        const repaired = this.archiveVisibilityRepaired === true;
        this.archiveVisibilityRepaired = false;
        return repaired ? { stage, moved, repaired } : { stage, moved };
      }
      if (rows.length) {
        if (changed) await this.connection.run("CHECKPOINT");
        return { stage: "done", retryAfterMs:5000 };
      }
    }
    if (changed) await this.connection.run("CHECKPOINT");
    return { stage: "done" };
  }

  async maintain({ archiveAfterDays = 14, retentionDays = 365, phaseTimings = false } = {}) {
    while (this.archiveCleanup) await this.cleanupArchivedBatch();
    let deleted = 0;
    let moved = 0;
    const phases = {};
    const phase = async (stage, fn) => {
      if (!phaseTimings) return fn();
      const start = performance.now();
      try { return await fn(); }
      finally { phases[stage] = (phases[stage] ?? 0) + performance.now() - start; }
    };
    if (retentionDays > 0) {
      const cutoff = new Date(Date.now() - retentionDays * 86400000).toISOString();
      deleted = (await phase("retention", () => this.deleteBefore(cutoff))).deleted;
    }
    const archiveCutoff = new Date(Date.now() - archiveAfterDays * 86400000).toISOString();
    const days = await phase("archive-selection", () => this.rows(`
      SELECT DISTINCT substr(timestamp, 1, 10) AS day
      FROM dns_logs
      WHERE timestamp < ?
      ORDER BY day
      LIMIT 7
    `, [archiveCutoff]));
    for (const item of days) moved += await phase("archive-days", () => this.archiveDay(item.day));
    await phase("checkpoint", () => this.connection.run("CHECKPOINT"));
    const status = await phase("status", () => this.status(archiveCutoff));
    return { moved, deleted, ...status, ...(phaseTimings ? {phaseTimingsMs:phases} : {}) };
  }

  async integrityCheck({ full = false } = {}) {
    const startedAt = Date.now();
    const checks = [];
    const push = (key, label, status, summary, details = {}) => {
      checks.push({ key, label, status, summary, ...details });
    };

    try {
      const hot = await this.get(`
        SELECT COUNT(*) AS total,
          COUNT(*) FILTER (WHERE event_hash IS NULL OR event_hash = '') AS invalid_hashes,
          COUNT(*) FILTER (WHERE timestamp IS NULL OR timestamp = '') AS invalid_timestamps
        FROM dns_logs
      `);
      const invalidHashes = Number(hot?.invalid_hashes || 0);
      const invalidTimestamps = Number(hot?.invalid_timestamps || 0);
      push(
        "duckdb-hot",
        "DuckDB 热库",
        invalidHashes || invalidTimestamps ? "error" : "ok",
        invalidHashes || invalidTimestamps
          ? `发现 ${invalidHashes + invalidTimestamps} 条关键字段异常`
          : `${Number(hot?.total || 0).toLocaleString("zh-CN")} 条，关键字段正常`,
        { total: Number(hot?.total || 0), invalidHashes, invalidTimestamps }
      );
    } catch (error) {
      push("duckdb-hot", "DuckDB 热库", "error", error?.message || "热库检查失败");
    }

    try {
      await this.get("SELECT event_hash FROM all_logs LIMIT 1");
      push("duckdb-view", "统一查询视图", "ok", "热库与归档视图可读取");
    } catch (error) {
      push("duckdb-view", "统一查询视图", "error", error?.message || "统一查询视图不可读");
    }

    try {
      const manifest = await this.rows(`
        SELECT archive_day, file_path, row_count, file_bytes, min_timestamp, max_timestamp
        FROM archive_manifest ORDER BY archive_day DESC
      `);
      const actual = new Set(directoryFiles(this.archiveDirectory));
      const missing = [];
      const mismatched = [];
      const candidates = full ? manifest : manifest.slice(0, 3);
      for (const item of manifest) {
        if (!existsSync(item.file_path)) missing.push(item.archive_day);
        else {
          const bytes = Number(statSync(item.file_path).size || 0);
          if (bytes <= 0 || (Number(item.file_bytes || 0) > 0 && bytes !== Number(item.file_bytes))) {
            mismatched.push(item.archive_day);
          }
        }
      }
      for (const item of candidates) {
        if (!existsSync(item.file_path)) continue;
        const sample = await this.get(`
          SELECT COUNT(*) AS total, MIN(timestamp) AS oldest, MAX(timestamp) AS newest
          FROM read_parquet(${sqlString(item.file_path)})
        `);
        if (
          Number(sample?.total || 0) !== Number(item.row_count || 0)
          || String(sample?.oldest || "") !== String(item.min_timestamp || "")
          || String(sample?.newest || "") !== String(item.max_timestamp || "")
        ) mismatched.push(item.archive_day);
      }
      const untracked = [...actual].filter((file) => !manifest.some((item) => item.file_path === file));
      const problems = [...new Set([...missing, ...mismatched])];
      const status = problems.length ? "error" : untracked.length ? "warning" : "ok";
      push(
        "parquet-archive",
        "Parquet 归档",
        status,
        problems.length
          ? `${problems.length} 个归档文件或清单不一致`
          : untracked.length
            ? `${manifest.length} 个已登记，${untracked.length} 个文件待重新登记`
            : `${manifest.length} 个归档文件正常${full ? "，已全部抽查" : "，已抽查最近 3 个"}`,
        { files: manifest.length, missing, mismatched: [...new Set(mismatched)], untracked: untracked.length, full: Boolean(full) }
      );
    } catch (error) {
      push("parquet-archive", "Parquet 归档", "error", error?.message || "归档检查失败");
    }

    try {
      const stale = [];
      if (this.persistent && existsSync(this.temporaryDirectory)) {
        const now = Date.now();
        for (const entry of readdirSync(this.temporaryDirectory, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          const target = path.join(this.temporaryDirectory, entry.name);
          const age = now - statSync(target).mtimeMs;
          if (/^(archive|retention)-.*\.parquet$/.test(entry.name) && age >= 60 * 60 * 1000) stale.push(entry.name);
        }
      }
      push(
        "temporary-files",
        "临时文件",
        stale.length ? "warning" : "ok",
        stale.length ? `${stale.length} 个归档临时文件超过 1 小时` : "没有异常残留临时文件",
        { stale, removedAtStartup: this.staleTemporaryFilesRemoved }
      );
    } catch (error) {
      push("temporary-files", "临时文件", "warning", error?.message || "临时目录检查失败");
    }

    const status = checks.some((item) => item.status === "error")
      ? "error"
      : checks.some((item) => item.status === "warning") ? "warning" : "ok";
    return { status, checks, durationMs: Date.now() - startedAt };
  }

  async status(archiveCutoff = "") {
    const hot = await this.get(`
      SELECT COUNT(*) AS total, MIN(timestamp) AS oldest, MAX(timestamp) AS newest FROM ${this.visibleHot()}
    `);
    const archived = await this.get(`
      SELECT COALESCE(SUM(row_count), 0) AS total,
        MIN(min_timestamp) AS oldest, MAX(max_timestamp) AS newest,
        COALESCE(SUM(file_bytes), 0) AS bytes, COUNT(*) AS files,
        MAX(updated_at) AS last_archive_at,
        ARG_MAX(archive_day, updated_at) AS last_archive_day
      FROM archive_manifest
    `);
    const pending = archiveCutoff
      ? Number((await this.get("SELECT COUNT(*) AS total FROM dns_logs WHERE timestamp < ?", [archiveCutoff]))?.total || 0)
      : 0;
    let mainBytes = 0;
    let diskTotalBytes = null;
    let diskFreeBytes = null;
    if (this.persistent) {
      for (const file of [this.databasePath, `${this.databasePath}.wal`]) {
        if (existsSync(file)) mainBytes += Number(statSync(file).size || 0);
      }
      try {
        const disk = statfsSync(path.dirname(this.databasePath));
        diskTotalBytes = Number(disk.blocks) * Number(disk.bsize);
        diskFreeBytes = Number(disk.bavail) * Number(disk.bsize);
      } catch { /* 部分旧系统不提供文件系统容量 */ }
    }
    const rollups = await this.get(`
      SELECT COUNT(*) AS total, MIN(bucket_start) AS oldest, MAX(bucket_start) AS newest
      FROM diagnostic_rollups_5m
    `);
    const hotTotal = Number(hot?.total || 0);
    const archiveTotal = Number(archived?.total || 0);
    const oldest = [hot?.oldest, archived?.oldest].filter(Boolean).sort()[0] || "";
    const newest = [hot?.newest, archived?.newest].filter(Boolean).sort().at(-1) || "";
    return {
      mode: "duckdb-parquet",
      total: hotTotal + archiveTotal,
      hot: hotTotal,
      archived: archiveTotal,
      pending,
      oldest,
      newest,
      mainBytes,
      archiveBytes: Number(archived?.bytes || 0),
      archiveFiles: Number(archived?.files || 0),
      lastArchiveAt: String(archived?.last_archive_at || ""),
      lastArchiveDay: String(archived?.last_archive_day || ""),
      rollupBuckets: Number(rollups?.total || 0),
      rollupOldest: String(rollups?.oldest || ""),
      rollupNewest: String(rollups?.newest || ""),
      diskTotalBytes,
      diskFreeBytes,
      diskUsedRate: diskTotalBytes ? Math.max(0, Math.min(1, (diskTotalBytes - diskFreeBytes) / diskTotalBytes)) : null,
      staleTemporaryFilesRemoved: this.staleTemporaryFilesRemoved
    };
  }

  async detail(eventHash, timestamp = "") {
    const hot = await this.get(`SELECT raw_json FROM ${this.visibleHot()} WHERE event_hash = ?`, [eventHash]);
    if (hot) return { archived: false, rawJson: hot.raw_json };
    const day = /^\d{4}-\d{2}-\d{2}/.test(timestamp) ? timestamp.slice(0, 10) : "";
    const files = day ? this.archiveFiles.filter((file) => dayFromArchivePath(file) === day) : this.archiveFiles;
    if (!files.length) return null;
    const source = `[${files.map(sqlString).join(",")}]`;
    const row = await this.get(`
      SELECT raw_json FROM read_parquet(${source}, union_by_name = true)
      WHERE event_hash = ? LIMIT 1
    `, [eventHash]);
    return row ? { archived: true, rawJson: row.raw_json } : null;
  }

  canRunConcurrentRead(method, args = []) {
    if (method !== "dashboardRead" || !this.instance || this.archivePublication || this.archiveCleanup) return false;
    const [readMethod, , , scope] = args;
    if (!["all", "get"].includes(readMethod) || !scope?.start || !scope?.end) return false;
    if (scope.annual || scope.live24h) return false;
    if (scope.live1h && scope.snapshotPlan?.type !== "recent" && this.liveWindow && !this.liveWindow.disabled &&
        scope.start >= this.liveWindow.start && scope.end <= this.liveWindow.limit) return false;
    return this.visibleHot(scope) === "dns_logs";
  }

  async _acquireReadContext() {
    if (this.readPool.length) {
      const ctx = this.readPool.pop();
      ctx.snapshotFilesUsed = 0;
      ctx.dashboardFilesBound = 0;
      return ctx;
    }
    const connection = await this.instance.connect();
    const all = async (sql, params = []) => plainValue((await connection.runAndReadAll(sql, params)).getRowObjects());
    const get = async (sql, params = []) => (await all(sql, params))[0] || null;
    return { connection, all, get, snapshotFilesUsed: 0, dashboardFilesBound: 0, viewKey: "" };
  }

  _releaseReadContext(ctx, broken = false) {
    if (!ctx) return;
    if (broken || !this.instance || this.readPool.length >= 3) {
      try { ctx.connection.closeSync(); } catch {}
      return;
    }
    this.readPool.push(ctx);
  }

  async concurrentDashboardRead(method, sql, params, scope) {
    if (!["all", "get"].includes(method) || !scope?.start || !scope?.end) throw new Error("Invalid Dashboard read");
    const ctx = await this._acquireReadContext();
    let broken = false;
    try {
      if (scope.snapshotPlan && this.visibleHot(scope) === "dns_logs" && process.env.DASHBOARD_SNAPSHOT_ENABLED !== "0") {
        try {
          const result = await this.snapshotDashboardRead(method, sql, params, scope, ctx);
          if (result !== null) {
            return {
              result,
              timingStats: {
                liveStage: "raw",
                annualRestored: !!this.year?.restored,
                archiveFilesBound: ctx.dashboardFilesBound,
                archiveFilesAvailable: this.archiveFiles.length,
                snapshotFilesUsed: ctx.snapshotFilesUsed || 0
              }
            };
          }
        } catch (error) {
          ctx.snapshotFilesUsed = 0;
          if (!this.lastSnapshotErrorAt || Date.now() - this.lastSnapshotErrorAt > 300000) {
            console.error(`[dashboard-snapshot] fallback to raw: ${error?.message || error}`);
            this.lastSnapshotErrorAt = Date.now();
          }
        }
      }
      const selected = this.archiveFiles.filter((file) => {
        const bounds = this.dashboardArchiveBounds?.get(file);
        return !bounds || bounds.max_timestamp >= scope.start && bounds.min_timestamp <= scope.end;
      });
      ctx.dashboardFilesBound = selected.length;
      const key = JSON.stringify(["dns_logs", selected]);
      if (key !== ctx.viewKey) {
        const columns = LOG_COLUMNS.map((column) => column === "diagnostic_class"
          ? `${DIAGNOSTIC_CLASS_SQL} AS diagnostic_class` : column).join(", ");
        const hot = `SELECT ${columns}, FALSE AS archived FROM dns_logs`;
        const cold = selected.length
          ? ` UNION ALL SELECT ${columns}, TRUE AS archived FROM read_parquet([${selected.map(sqlString).join(",")}], union_by_name = true)`
          : "";
        await ctx.connection.run(`CREATE OR REPLACE TEMP VIEW all_logs AS ${hot}${cold}`);
        ctx.viewKey = key;
      }
      const result = await ctx[method](sql, params);
      return {
        result,
        timingStats: {
          liveStage: "raw",
          annualRestored: !!this.year?.restored,
          archiveFilesBound: ctx.dashboardFilesBound,
          archiveFilesAvailable: this.archiveFiles.length,
          snapshotFilesUsed: 0
        }
      };
    } catch (error) {
      broken = true;
      throw error;
    } finally {
      this._releaseReadContext(ctx, broken);
    }
  }

  async close() {
    if (!this.connection) return;
    while (this.readPool.length) {
      const ctx = this.readPool.pop();
      try { ctx.connection.closeSync(); } catch {}
    }
    await this.saveAnnual();
    this.clearBehaviorPlans();
    try {
      await this.connection.run("CHECKPOINT");
    } finally {
      this.connection.closeSync();
      this.connection = null;
      this.instance.closeSync();
      this.instance = null;
    }
  }
}
