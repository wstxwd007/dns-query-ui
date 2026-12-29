import {validateReleaseAssets} from './release-assets.mjs';
import {describeDomain, describeDomainWithAnswers, DOMAIN_CATEGORY_LABELS} from './domain-intelligence.mjs';
import { readBuildInfo } from './build-fingerprint.mjs';
import { buildDashboardTrendQuery } from "./dashboard-trend-query.mjs";
import http from "node:http";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { LogWorkerClient } from "./log-worker-client.mjs";
import { createCoverageProbe, PROBE_PATH } from "./dqi-coverage-probe.mjs";
import { createLocalValidation, LOCAL_VALIDATION_PATH } from './dqi-local-validation.mjs';
import { inspectDqiGitHubOnline } from './dqi-github-source.mjs';
import { createUnifiedCandidateManager } from './dqi-unified-source.mjs';
import { promoteBehaviorDqiDisplay } from './dqi-behavior-display.mjs';
import { preparePublisherKnowledge } from './dqi-knowledge-production.mjs';
import { reconcileUnifiedRemoteStatus } from './dqi-remote-status.mjs';
import { allowManualUnifiedSync } from './dqi-manual-sync-access.mjs';
import { CLIENT_DEVICE_TYPES, readClientDeviceTypes, updateClientDeviceTypes, attachBehaviorDeviceTypes } from './client-note-types.mjs';
import { readClientDeviceIdentities, ensureClientDeviceIdentities, updateClientDeviceIdentities, inferClientDeviceVendor } from './client-device-identity.mjs';
import { createDqiManager, DQI_CONTROL_PATH, dqiOverrideVersion } from "./dqi-manager.mjs";
import {
  createIpIntelligence, DEFAULT_IP2REGION_DATABASE_URL, DEFAULT_IP2REGION_MIRROR_URL, DEFAULT_IP2REGION_VERSION_URL,
  extractAnswerIps, normalizeIpInfoSettings, resolveLookupTargets
} from "./ip-intelligence.mjs";
import {
  collectNotificationEvents, maskBotToken, normalizeNotificationSettings,
  normalizeTelegramChannel, notificationText, sendTelegramMessage
} from "./telegram-notifier.mjs";
import {
  DEFAULT_BEHAVIOR_SETTINGS,
  behaviorAnalysis,
  isBehaviorWindow,
  normalizeBehaviorSettings,
  resolveBehaviorWindow
} from "./behavior-analytics.mjs";
import { createDomainLearning, LEARNING_REFRESH_MILLISECONDS } from "./domain-learning.mjs";
import { loadOrCreateBehaviorHmacKey, exportDqiBehaviorBuckets } from './dqi-behavior-export.mjs';
import { ACTIONABLE_CLASS_SQL, DIAGNOSTIC_INDEX_CLAUSES, diagnosticReason } from "./diagnostic-rules.mjs";

const APP_VERSION = "v4.11.35";
const API_VERSION = "1";
const SETTINGS_BACKUP_VERSION = 4;
const SETTINGS_SNAPSHOT_LIMIT = 10;
const SQLITE_SCHEMA_VERSION = 4111;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const BUILD_INFO = readBuildInfo(ROOT);
const STATIC_FILE_CACHE = new Map();
const SERVICE_HEARTBEAT_INTERVAL_MS = 60 * 1000;
const SERVICE_GAP_THRESHOLD_MS = 2 * 60 * 1000;
const INGEST_SILENCE_THRESHOLD_MS = 5 * 60 * 1000;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

const ALLOWED = {
  protocol: ["Udp", "Tcp", "Tls", "Https", "Quic"],
  responseType: ["Blocked", "Recursive", "Cached", "Forwarded", "Authoritative"],
  rcode: ["NoError", "NxDomain", "ServerFailure", "Refused", "FormatError", "NotImplemented"],
  qtype: ["A", "AAAA", "HTTPS", "CNAME", "TXT", "MX", "NS", "PTR", "SRV", "SOA", "CAA", "ANY"],
  qclass: ["IN", "CH"]
};

function clampInteger(value, min, max, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function optionalInteger(value, min, max, fallback = 0) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return Math.min(max, Math.max(min, number));
}

function retentionInteger(value, fallback = 365) {
  const number = Number.parseInt(value, 10);
  if (number === 0) return 0;
  return Number.isFinite(number) ? Math.min(3650, Math.max(7, number)) : fallback;
}

function createTimedCache(ttlMilliseconds, maxEntries = 100) {
  const entries = new Map();
  const pending = new Map();
  const cache = {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= Date.now()) {
        entries.delete(key);
        return undefined;
      }
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      entries.delete(key);
      entries.set(key, { value, expiresAt: Date.now() + ttlMilliseconds });
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
      return value;
    },
    delete(key) {
      entries.delete(key);
      pending.delete(key);
    },
    clear() {
      entries.clear();
      pending.clear();
    },
    isPending(key) {
      return pending.has(key);
    },
    async getOrCreate(key, producer) {
      const cached = cache.get(key);
      if (cached !== undefined) return { value: await cached, hit: true };
      if (pending.has(key)) return { value: await pending.get(key), hit: true };
      const calculation = Promise.resolve().then(producer);
      pending.set(key, calculation);
      try {
        const value = await calculation;
        if (pending.get(key) === calculation) cache.set(key, value);
        return { value, hit: false };
      } finally {
        if (pending.get(key) === calculation) pending.delete(key);
      }
    }
  };
  return cache;
}

function cleanChoice(value, allowed) {
  return allowed.includes(value) ? value : "";
}

function normalizeTime(value, fallback) {
  if (!value) return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
}

function sqlLikeFromGlob(value) {
  return String(value)
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_")
    .replaceAll("*", "%");
}

function compareClientAddresses(left, right) {
  const parseIpv4 = (value) => {
    const parts = String(value).split(".");
    if (parts.length !== 4 || parts.some((part) => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return null;
    return parts.map(Number);
  };
  const leftIpv4 = parseIpv4(left);
  const rightIpv4 = parseIpv4(right);
  if (leftIpv4 && rightIpv4) {
    for (let index = 0; index < 4; index += 1) {
      if (leftIpv4[index] !== rightIpv4[index]) return leftIpv4[index] - rightIpv4[index];
    }
    return 0;
  }
  if (leftIpv4) return -1;
  if (rightIpv4) return 1;
  return String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
}

function clientDeviceTypes(database) {
  return readClientDeviceTypes(getSetting(database, "client_device_types_json", "{}"));
}
function saveClientDeviceTypes(database, types) {
  setSetting(database, "client_device_types_json", JSON.stringify(types));
}
function clientDeviceIdentities(database) {
  return readClientDeviceIdentities(getSetting(database, "client_device_identities_json", "{}"));
}
function saveClientDeviceIdentities(database, identities) {
  setSetting(database, "client_device_identities_json", JSON.stringify(identities));
}
function listClientNotes(database) {
  const types = clientDeviceTypes(database);
  return database.prepare(`
    SELECT client_ip AS clientIp, note,
      COALESCE(guardian_enabled, 0) AS guardianEnabled,
      updated_at AS updatedAt
    FROM client_notes
  `).all().map((row) => ({ ...row, guardianEnabled: Boolean(row.guardianEnabled), deviceType: types[row.clientIp] || "auto" }))
    .sort((left, right) => compareClientAddresses(left.clientIp, right.clientIp));
}

export function buildSqlFilters(input = {}, start, end) {
  const clauses = ["1 = 1"];
  const params = [];
  if (start) {
    clauses.push("timestamp >= ?");
    params.push(start);
  }
  if (end) {
    clauses.push("timestamp <= ?");
    params.push(end);
  }
  const exactFields = [
    ["client_ip", String(input.clientIp || "").trim()],
    ["protocol", cleanChoice(input.protocol, ALLOWED.protocol)],
    ["rcode", cleanChoice(input.rcode, ALLOWED.rcode)],
    ["qtype", cleanChoice(input.qtype, ALLOWED.qtype)],
    ["qclass", cleanChoice(input.qclass, ALLOWED.qclass)]
  ];

  for (const [column, value] of exactFields) {
    if (!value) continue;
    clauses.push(`${column} = ?`);
    params.push(value);
  }

  if (input.responseType === "NotBlocked") {
    clauses.push("response_type <> 'Blocked'");
  } else {
    const responseType = cleanChoice(input.responseType, ALLOWED.responseType);
    if (responseType) {
      clauses.push("response_type = ?");
      params.push(responseType);
    }
  }

  const incidentUpstream = String(input.incidentUpstream || "").trim();
  if (incidentUpstream) {
    clauses.push(`CASE WHEN json_valid(raw_json) THEN COALESCE(
      NULLIF(json_extract_string(raw_json, '$.upstreamServer'), ''),
      NULLIF(json_extract_string(raw_json, '$.upstream'), ''),
      NULLIF(json_extract_string(raw_json, '$.forwarder'), ''),
      NULLIF(json_extract_string(raw_json, '$.nameServer'), ''),
      NULLIF(json_extract_string(raw_json, '$.server'), '')
    ) ELSE NULL END = ?`);
    params.push(incidentUpstream);
  }

  const incidentRoute = String(input.incidentRoute || "").trim();
  if (incidentRoute) {
    clauses.push(`CASE WHEN json_valid(raw_json) THEN COALESCE(
      NULLIF(json_extract_string(raw_json, '$.smartForwardingGroup'), ''),
      NULLIF(json_extract_string(raw_json, '$.forwardingGroup'), ''),
      NULLIF(json_extract_string(raw_json, '$.route'), ''),
      NULLIF(json_extract_string(raw_json, '$.policy'), '')
    ) ELSE NULL END = ?`);
    params.push(incidentRoute);
  }

  const domain = String(input.domain || "").trim().toLowerCase();
  if (domain) {
    if (domain.includes("*")) {
      clauses.push("qname LIKE ? ESCAPE '\\' COLLATE NOCASE");
      params.push(sqlLikeFromGlob(domain));
    } else {
      clauses.push("qname = ? COLLATE NOCASE");
      params.push(domain);
    }
  }

  const search = String(input.search || "").trim().toLowerCase();
  if (search) {
    const pattern = `%${sqlLikeFromGlob(search)}%`;
    const searchClauses = [
      "LOWER(qname) LIKE ? ESCAPE '\\'",
      "LOWER(client_ip) LIKE ? ESCAPE '\\'",
      "LOWER(answers) LIKE ? ESCAPE '\\'"
    ];
    params.push(pattern, pattern, pattern);
    const searchClientIps = Array.isArray(input.searchClientIps)
      ? [...new Set(input.searchClientIps.map((value) => String(value || "").trim()).filter(Boolean))].slice(0, 100)
      : [];
    if (searchClientIps.length) {
      searchClauses.push(`client_ip IN (${searchClientIps.map(() => "?").join(", ")})`);
      params.push(...searchClientIps);
    }
    clauses.push(`(${searchClauses.join(" OR ")})`);
  }

  if (DIAGNOSTIC_INDEX_CLAUSES[input.diagnostic]) clauses.push(`(${DIAGNOSTIC_INDEX_CLAUSES[input.diagnostic]})`);

  const minRtt = Number(input.minRtt);
  if (input.minRtt !== "" && input.minRtt !== undefined && input.minRtt !== null && Number.isFinite(minRtt) && minRtt >= 0) {
    clauses.push("response_rtt >= ?");
    params.push(Math.min(minRtt, 600000));
  }

  return { where: clauses.join(" AND "), params };
}

const STAT_EXCLUSION_TYPES = ["domain", "raw_qname_exact", "client", "qtype", "diagnostic"];

function normalizeStatisticExclusion(input = {}) {
  const type = String(input.type || "").trim();
  let value = String(input.value || "").trim();
  if (!STAT_EXCLUSION_TYPES.includes(type)) {
    throw Object.assign(new Error("统计排除类型无效"), { statusCode: 400 });
  }
  if (type === "domain") {
    value = value.toLowerCase().replace(/\.+$/, "");
    if (!value || value.length > 253 || !/^[a-z0-9*._-]+$/i.test(value)) {
      throw Object.assign(new Error("域名规则格式无效"), { statusCode: 400 });
    }
  } else if (type === "raw_qname_exact") {
    value = value.toLowerCase();
    if (!value || value.length > 1024 || /[\u0000-\u001f\u007f]/u.test(value)) {
      throw Object.assign(new Error("原始查询名格式无效"), { statusCode: 400 });
    }
  } else if (type === "client") {
    if (!value || value.length > 128) throw Object.assign(new Error("客户端 IP 格式无效"), { statusCode: 400 });
  } else if (type === "qtype") {
    value = value.toUpperCase();
    if (!ALLOWED.qtype.includes(value)) throw Object.assign(new Error("记录类型无效"), { statusCode: 400 });
  } else if (!DIAGNOSTIC_INDEX_CLAUSES[value]) {
    throw Object.assign(new Error("维护分类无效"), { statusCode: 400 });
  }
  return { type, value };
}

function listStatisticExclusions(database) {
  return database.prepare(`
    SELECT id, rule_type AS type, rule_value AS value, created_at AS createdAt
    FROM statistic_exclusions ORDER BY id DESC
  `).all().map((rule) => ({ ...rule, id: Number(rule.id) }));
}

export function statisticsExclusionFilter(database) {
  const rules = listStatisticExclusions(database);
  if (!rules.length) return { where: "1 = 1", params: [], ruleCount: 0 };
  const clauses = [];
  const params = [];
  for (const rule of rules) {
    if (rule.type === "domain") {
      if (rule.value.includes("*")) {
        clauses.push("qname LIKE ? ESCAPE '\\' COLLATE NOCASE");
        params.push(sqlLikeFromGlob(rule.value));
      } else {
        clauses.push("qname = ? COLLATE NOCASE");
        params.push(rule.value);
      }
    } else if (rule.type === "raw_qname_exact") {
      clauses.push("qname = ?");
      params.push(rule.value);
    } else if (rule.type === "client") {
      clauses.push("client_ip = ?");
      params.push(rule.value);
    } else if (rule.type === "qtype") {
      clauses.push("qtype = ?");
      params.push(rule.value);
    } else if (rule.type === "diagnostic" && DIAGNOSTIC_INDEX_CLAUSES[rule.value]) {
      clauses.push(`(${DIAGNOSTIC_INDEX_CLAUSES[rule.value]})`);
    }
  }
  if (!clauses.length) return { where: "1 = 1", params: [], ruleCount: 0 };
  return { where: `NOT (${clauses.join(" OR ")})`, params, ruleCount: rules.length };
}

function combineSqlFilters(base, extra) {
  return {
    where: `(${base.where}) AND (${extra.where})`,
    params: [...base.params, ...extra.params]
  };
}

function createDatabase(databasePath) {
  if (databasePath !== ":memory:") mkdirSync(path.dirname(databasePath), { recursive: true });
  const database = new DatabaseSync(databasePath);
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -16384;
    PRAGMA mmap_size = 134217728;
    PRAGMA wal_autocheckpoint = 1000;
    PRAGMA journal_size_limit = 16777216;

    CREATE TABLE IF NOT EXISTS client_notes (
      client_ip TEXT PRIMARY KEY,
      note TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS statistic_exclusions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_type TEXT NOT NULL,
      rule_value TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(rule_type, rule_value)
    );

    CREATE TABLE IF NOT EXISTS collection_gaps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      gap_start TEXT NOT NULL,
      gap_end TEXT NOT NULL,
      gap_type TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(gap_start, gap_end, gap_type)
    );

    CREATE TABLE IF NOT EXISTS telegram_channels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      bot_token TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      api_base_url TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_tested_at TEXT NOT NULL DEFAULT '',
      last_error TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notification_event_state (
      event_key TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      last_sent_at TEXT NOT NULL DEFAULT '',
      recovered_at TEXT NOT NULL DEFAULT ''
    );

    CREATE INDEX IF NOT EXISTS idx_collection_gaps_range
      ON collection_gaps(gap_start, gap_end);

  `);
  const clientNoteColumns = database.prepare("PRAGMA table_info(client_notes)").all();
  if (!clientNoteColumns.some((column) => column.name === "guardian_enabled")) {
    database.exec("ALTER TABLE client_notes ADD COLUMN guardian_enabled INTEGER NOT NULL DEFAULT 0");
  }
  // v4.10 长期分支只保留 ip2region 离线数据库。旧在线供应商缓存和字段不再兼容。
  database.exec(`
    DROP TABLE IF EXISTS ip_intelligence_cache;
    DELETE FROM app_settings
      WHERE setting_key IN ('ip_info_provider', 'ip_info_cache_days', 'ip_info_url_accelerator');
    PRAGMA user_version = ${SQLITE_SCHEMA_VERSION};
    PRAGMA optimize;
  `);
  return database;
}

function getSetting(database, key, fallback = "") {
  return String(database.prepare("SELECT setting_value FROM app_settings WHERE setting_key = ?").get(key)?.setting_value ?? fallback);
}

function setSetting(database, key, value) {
  database.prepare(`
    INSERT INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at
  `).run(key, String(value), new Date().toISOString());
}

function settingBoolean(database, key, fallback = false) {
  const value = getSetting(database, key, fallback ? "1" : "0").trim().toLowerCase();
  return ["1", "true", "yes", "on"].includes(value);
}

function ipInfoSettings(database) {
  return normalizeIpInfoSettings({
    enabled: settingBoolean(database, "ip_info_enabled", true),
    scheduledCheck: settingBoolean(database, "ip_info_scheduled_check", true),
    autoUpdate: settingBoolean(database, "ip_info_auto_update", true),
    checkIntervalDays: getSetting(database, "ip_info_check_interval_days", "7"),
    retryIntervalHours: getSetting(database, "ip_info_retry_interval_hours", "6"),
    versionUrl: getSetting(database, "ip_info_version_url", DEFAULT_IP2REGION_VERSION_URL),
    databaseUrl: getSetting(database, "ip_info_database_url", DEFAULT_IP2REGION_DATABASE_URL),
    mirrorUrl: getSetting(database, "ip_info_mirror_url", DEFAULT_IP2REGION_MIRROR_URL),
    connectionMode: getSetting(database, "ip_info_connection_mode", "direct"),
    proxyUrl: getSetting(database, "ip_info_proxy_url", ""),
    proxyUsername: getSetting(database, "ip_info_proxy_username", ""),
    proxyPassword: getSetting(database, "ip_info_proxy_password", "")
  });
}

function publicIpInfoSettings(settings) {
  return {
    ...settings,
    proxyPassword: settings.proxyPassword ? `••••••${settings.proxyPassword.slice(-3)}` : "",
    proxyEnabled: Boolean(settings.proxyUrl)
  };
}

function saveIpInfoSettings(database, input) {
  const current = ipInfoSettings(database);
  const settings = normalizeIpInfoSettings(input, current);
  setSetting(database, "ip_info_enabled", settings.enabled ? "1" : "0");
  setSetting(database, "ip_info_scheduled_check", settings.scheduledCheck ? "1" : "0");
  setSetting(database, "ip_info_auto_update", settings.autoUpdate ? "1" : "0");
  setSetting(database, "ip_info_check_interval_days", settings.checkIntervalDays);
  setSetting(database, "ip_info_retry_interval_hours", settings.retryIntervalHours);
  setSetting(database, "ip_info_version_url", settings.versionUrl);
  setSetting(database, "ip_info_database_url", settings.databaseUrl);
  setSetting(database, "ip_info_mirror_url", settings.mirrorUrl);
  setSetting(database, "ip_info_connection_mode", settings.connectionMode);
  setSetting(database, "ip_info_proxy_url", settings.proxyUrl);
  setSetting(database, "ip_info_proxy_username", settings.proxyUsername);
  setSetting(database, "ip_info_proxy_password", settings.proxyPassword);

  const scheduleChanged = current.scheduledCheck !== settings.scheduledCheck
    || current.checkIntervalDays !== settings.checkIntervalDays;
  const enableAutoUpdateNow = settings.scheduledCheck && settings.autoUpdate && !current.autoUpdate;
  if (!settings.scheduledCheck) setSetting(database, "ip_info_next_check_at", "");
  else if (scheduleChanged || enableAutoUpdateNow) {
    const runNow = !current.scheduledCheck || enableAutoUpdateNow;
    const next = runNow
      ? new Date().toISOString()
      : new Date(Date.now() + settings.checkIntervalDays * 86400000).toISOString();
    setSetting(database, "ip_info_next_check_at", next);
  }
  return settings;
}

function notificationSettings(database) {
  return normalizeNotificationSettings({
    enabled: settingBoolean(database, "notification_enabled", false),
    notifyRecovery: settingBoolean(database, "notification_recovery", true),
    repeatMinutes: getSetting(database, "notification_repeat_minutes", "180"),
    collectionSilenceMinutes: getSetting(database, "notification_collection_silence_minutes", "10"),
    upstreamFailureThreshold: getSetting(database, "notification_upstream_threshold", "2"),
    criticalSlowThreshold: getSetting(database, "notification_critical_slow_threshold", "2"),
    warningSlowThreshold: getSetting(database, "notification_warning_slow_threshold", "20")
  });
}

function saveNotificationSettings(database, input) {
  const settings = normalizeNotificationSettings(input, notificationSettings(database));
  setSetting(database, "notification_enabled", settings.enabled ? "1" : "0");
  setSetting(database, "notification_recovery", settings.notifyRecovery ? "1" : "0");
  setSetting(database, "notification_repeat_minutes", settings.repeatMinutes);
  setSetting(database, "notification_collection_silence_minutes", settings.collectionSilenceMinutes);
  setSetting(database, "notification_upstream_threshold", settings.upstreamFailureThreshold);
  setSetting(database, "notification_critical_slow_threshold", settings.criticalSlowThreshold);
  setSetting(database, "notification_warning_slow_threshold", settings.warningSlowThreshold);
  return settings;
}

function behaviorSettings(database) {
  const raw = getSetting(database, "behavior_settings_json", "");
  if (!raw) return normalizeBehaviorSettings(DEFAULT_BEHAVIOR_SETTINGS);
  try {
    return normalizeBehaviorSettings(JSON.parse(raw), DEFAULT_BEHAVIOR_SETTINGS);
  } catch {
    return normalizeBehaviorSettings(DEFAULT_BEHAVIOR_SETTINGS);
  }
}

function saveBehaviorSettings(database, input) {
  const settings = normalizeBehaviorSettings(input, behaviorSettings(database));
  setSetting(database, "behavior_settings_json", JSON.stringify(settings));
  return settings;
}

function listTelegramChannels(database, includeSecrets = false) {
  return database.prepare(`
    SELECT id, name, bot_token, chat_id, api_base_url, enabled, last_tested_at, last_error, created_at, updated_at
    FROM telegram_channels ORDER BY id ASC
  `).all().map((row) => ({
    id: Number(row.id), name: String(row.name), chatId: String(row.chat_id),
    botToken: includeSecrets ? String(row.bot_token) : maskBotToken(row.bot_token),
    apiBaseUrl: String(row.api_base_url), enabled: Boolean(row.enabled),
    lastTestedAt: String(row.last_tested_at || ""), lastError: String(row.last_error || ""),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at)
  }));
}

function validIso(value) {
  const date = new Date(String(value || ""));
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function insertCollectionGap(database, startInput, endInput, type = "service_offline") {
  const start = validIso(startInput);
  const end = validIso(endInput);
  if (!start || !end || end <= start) return false;
  database.prepare(`
    INSERT OR IGNORE INTO collection_gaps (gap_start, gap_end, gap_type, created_at)
    VALUES (?, ?, ?, ?)
  `).run(start, end, type, new Date().toISOString());
  return true;
}

function mergeGapIntervals(gaps) {
  const merged = [];
  for (const gap of gaps) {
    const start = new Date(gap.start).getTime();
    const end = new Date(gap.end).getTime();
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const previous = merged.at(-1);
    if (previous && start <= previous.end) {
      previous.end = Math.max(previous.end, end);
    } else {
      merged.push({ start, end });
    }
  }
  return merged;
}

function gapSecondsInRange(intervals, startInput, endInput) {
  const start = new Date(startInput).getTime();
  const end = new Date(endInput).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round(intervals.reduce((total, interval) => {
    const overlap = Math.max(0, Math.min(end, interval.end) - Math.max(start, interval.start));
    return total + overlap;
  }, 0) / 1000);
}

function collectionGapSummary(database, startInput, endInput, options = {}) {
  const start = validIso(startInput);
  const end = validIso(endInput);
  if (!start || !end || end <= start) {
    throw Object.assign(new Error("数据完整性时间范围无效"), { statusCode: 400 });
  }
  const rows = database.prepare(`
    SELECT id, gap_start, gap_end, gap_type
    FROM collection_gaps
    WHERE gap_start < ? AND gap_end > ?
    ORDER BY gap_start ASC
  `).all(end, start);
  const startMs = new Date(start).getTime();
  const endMs = new Date(end).getTime();
  const gaps = rows.map((row) => {
    const clippedStart = new Date(Math.max(startMs, new Date(row.gap_start).getTime())).toISOString();
    const clippedEnd = new Date(Math.min(endMs, new Date(row.gap_end).getTime())).toISOString();
    return {
      id: Number(row.id),
      start: clippedStart,
      end: clippedEnd,
      type: String(row.gap_type),
      confirmed: true
    };
  }).filter((gap) => gap.end > gap.start);
  const intervals = mergeGapIntervals(gaps);
  const gapSeconds = gapSecondsInRange(intervals, start, end);
  const durationSeconds = Math.max(1, Math.round((endMs - startMs) / 1000));
  const observations = [];
  if (options.includeSilence !== false) {
    const nowMs = Math.min(Date.now(), endMs);
    const lastIngestAt = validIso(getSetting(database, "last_ingest_at"));
    const serviceStartedAt = validIso(getSetting(database, "service_started_at"));
    const silenceStartMs = Math.max(
      startMs,
      lastIngestAt ? new Date(lastIngestAt).getTime() : startMs,
      serviceStartedAt ? new Date(serviceStartedAt).getTime() : nowMs
    );
    if (nowMs - silenceStartMs >= INGEST_SILENCE_THRESHOLD_MS) {
      observations.push({
        id: 0,
        start: new Date(silenceStartMs).toISOString(),
        end: new Date(nowMs).toISOString(),
        type: "ingest_silence_open",
        confirmed: false
      });
    }
  }
  return {
    ratio: Math.max(0, Math.min(1, (durationSeconds - gapSeconds) / durationSeconds)),
    gapCount: gaps.length,
    gapSeconds,
    gaps,
    observations,
    intervals
  };
}

function publicGapSummary(summary) {
  return {
    ratio: summary.ratio,
    gapCount: summary.gapCount,
    gapSeconds: summary.gapSeconds,
    gaps: summary.gaps,
    observations: summary.observations
  };
}

function initializeCollectionTracking(database, now = new Date()) {
  const nowIso = now.toISOString();
  const lastHeartbeat = validIso(getSetting(database, "service_heartbeat_at"));
  let detectedGap = null;
  if (lastHeartbeat && now.getTime() - new Date(lastHeartbeat).getTime() >= SERVICE_GAP_THRESHOLD_MS) {
    if (insertCollectionGap(database, lastHeartbeat, nowIso, "service_offline")) {
      detectedGap = {
        start: lastHeartbeat,
        end: nowIso,
        seconds: Math.round((now.getTime() - new Date(lastHeartbeat).getTime()) / 1000)
      };
    }
  }
  setSetting(database, "service_started_at", nowIso);
  setSetting(database, "service_heartbeat_at", nowIso);
  return { startedAt: nowIso, detectedGap };
}

function seedSettings(database, ingestToken, retentionDays = 365, archiveAfterDays = 14) {
  const insert = database.prepare(`
    INSERT OR IGNORE INTO app_settings (setting_key, setting_value, updated_at) VALUES (?, ?, ?)
  `);
  const now = new Date().toISOString();
  insert.run("ingest_token", ingestToken, now);
  insert.run("tdns_url", "", now);
  insert.run("ingest_endpoint", "", now);
  insert.run("max_queue_size", "2000", now);
  insert.run("retention_days", String(retentionDays), now);
  insert.run("archive_after_days", String(archiveAfterDays), now);
  insert.run("ip_info_enabled", "1", now);
  insert.run("ip_info_scheduled_check", "1", now);
  insert.run("ip_info_auto_update", "1", now);
  insert.run("ip_info_check_interval_days", "7", now);
  insert.run("ip_info_retry_interval_hours", "6", now);
  insert.run("ip_info_version_url", DEFAULT_IP2REGION_VERSION_URL, now);
  insert.run("ip_info_database_url", DEFAULT_IP2REGION_DATABASE_URL, now);
  insert.run("ip_info_mirror_url", DEFAULT_IP2REGION_MIRROR_URL, now);
  insert.run("ip_info_connection_mode", "direct", now);
  insert.run("notification_enabled", "0", now);
  insert.run("notification_recovery", "1", now);
  insert.run("notification_repeat_minutes", "180", now);
  insert.run("notification_collection_silence_minutes", "10", now);
  insert.run("notification_upstream_threshold", "2", now);
  insert.run("notification_critical_slow_threshold", "2", now);
  insert.run("notification_warning_slow_threshold", "20", now);
  insert.run("behavior_settings_json", JSON.stringify(DEFAULT_BEHAVIOR_SETTINGS), now);
}

function requestOrigin(request) {
  const forwardedProtocol = String(request.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const protocol = forwardedProtocol === "https" ? "https" : (request.socket.encrypted ? "https" : "http");
  const host = String(request.headers["x-forwarded-host"] || request.headers.host || "localhost").split(",")[0].trim();
  return `${protocol}://${host}`;
}

function integrationSettings(database, request, storage = {}) {
  const retentionDays = retentionInteger(getSetting(database, "retention_days"), 365);
  const archiveAfterDays = clampInteger(getSetting(database, "archive_after_days"), 7, 365, 14);
  return {
    tdnsUrl: getSetting(database, "tdns_url"),
    ingestToken: getSetting(database, "ingest_token"),
    maxQueueSize: clampInteger(getSetting(database, "max_queue_size"), 100, 100000, 2000),
    retentionDays,
    archiveAfterDays,
    archiveEnabled: retentionDays === 0 || retentionDays > archiveAfterDays,
    ingestEndpoint: getSetting(database, "ingest_endpoint") || `${requestOrigin(request)}/api/ingest`,
    connection: connectionStatus(database, storage)
  };
}

function connectionStatus(database, storage = {}) {
  const lastIngestAt = getSetting(database, "last_ingest_at");
  const lastIngestDate = new Date(lastIngestAt);
  const lastIngestAgeSeconds = Number.isNaN(lastIngestDate.getTime())
    ? null
    : Math.max(0, Math.round((Date.now() - lastIngestDate.getTime()) / 1000));
  return {
    state: lastIngestAgeSeconds === null ? "waiting" : (lastIngestAgeSeconds <= 300 ? "connected" : "stale"),
    lastIngestAt,
    lastIngestAgeSeconds,
    lastReceived: clampInteger(getSetting(database, "last_ingest_count"), 0, 1000000, 0),
    totalLogs: Number(storage.total || 0),
    newestEventAt: String(storage.newest || "")
  };
}

function normalizeIntegrationInput(input, database, request) {
  const current = integrationSettings(database, request);
  const ingestToken = String(input.ingestToken ?? current.ingestToken).trim();
  const tdnsUrl = String(input.tdnsUrl ?? current.tdnsUrl).trim().replace(/\/+$/, "");
  const ingestEndpoint = String(input.ingestEndpoint ?? current.ingestEndpoint).trim();
  const maxQueueSize = Number.parseInt(input.maxQueueSize ?? current.maxQueueSize, 10);
  const retentionDays = retentionInteger(input.retentionDays ?? current.retentionDays, current.retentionDays);
  const archiveAfterDays = clampInteger(input.archiveAfterDays ?? current.archiveAfterDays, 7, 365, 14);
  if (!ingestToken || ingestToken.length > 256) {
    throw Object.assign(new Error("Token 不能为空且不能超过 256 个字符"), { statusCode: 400 });
  }
  for (const [value, label, optional] of [
    [tdnsUrl, "TDNS 管理地址", true],
    [ingestEndpoint, "日志接收地址", false]
  ]) {
    if (optional && !value) continue;
    let parsedUrl;
    try { parsedUrl = new URL(value); } catch { /* 由下面统一返回错误 */ }
    if (!parsedUrl || !["http:", "https:"].includes(parsedUrl.protocol)) {
      throw Object.assign(new Error(`${label}必须是 http:// 或 https:// 开头的完整地址`), { statusCode: 400 });
    }
  }
  if (!Number.isFinite(maxQueueSize) || maxQueueSize < 100 || maxQueueSize > 100000) {
    throw Object.assign(new Error("队列大小必须在 100 到 100000 之间"), { statusCode: 400 });
  }
  return { ingestToken, tdnsUrl, ingestEndpoint, maxQueueSize, retentionDays, archiveAfterDays };
}

function saveIntegrationSettings(database, settings) {
  setSetting(database, "ingest_token", settings.ingestToken);
  setSetting(database, "tdns_url", settings.tdnsUrl);
  setSetting(database, "ingest_endpoint", settings.ingestEndpoint);
  setSetting(database, "max_queue_size", settings.maxQueueSize);
  setSetting(database, "retention_days", settings.retentionDays);
  setSetting(database, "archive_after_days", settings.archiveAfterDays);
}

function settingsBackupPayload(database, request) {
  const settings = integrationSettings(database, request);
  const clientNotes = listClientNotes(database);
  return {
    format: "dns-query-ui-settings",
    version: SETTINGS_BACKUP_VERSION,
    appVersion: APP_VERSION,
    apiVersion: API_VERSION,
    exportedAt: new Date().toISOString(),
    settings: {
      tdnsUrl: settings.tdnsUrl,
      ingestEndpoint: settings.ingestEndpoint,
      ingestToken: settings.ingestToken,
      maxQueueSize: settings.maxQueueSize,
      retentionDays: settings.retentionDays,
      archiveAfterDays: settings.archiveAfterDays
    },
    ipInfo: ipInfoSettings(database),
    notifications: {
      settings: notificationSettings(database),
      channels: listTelegramChannels(database, true).map(({
        id: _id, createdAt: _createdAt, updatedAt: _updatedAt,
        lastTestedAt: _lastTestedAt, lastError: _lastError, ...channel
      }) => channel)
    },
    behavior: behaviorSettings(database),
    clientNotes,
    statisticExclusions: listStatisticExclusions(database).map(({ type, value }) => ({ type, value }))
  };
}

function settingsSnapshotDirectory(configPath) {
  return configPath === ":memory:" ? "" : path.join(path.dirname(configPath), "backups");
}

function listSettingsSnapshots(configPath) {
  const directory = settingsSnapshotDirectory(configPath);
  if (!directory || !existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /^settings-before-restore-.*\.json$/.test(entry.name))
    .map((entry) => {
      const target = path.join(directory, entry.name);
      const info = statSync(target);
      return {
        name: entry.name,
        path: target,
        createdAt: info.mtime.toISOString(),
        bytes: Number(info.size || 0)
      };
    })
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
}

function createPreRestoreSnapshot(database, request, configPath) {
  const directory = settingsSnapshotDirectory(configPath);
  if (!directory) return null;
  mkdirSync(directory, { recursive: true });
  const createdAt = new Date().toISOString();
  const stamp = createdAt.replaceAll(":", "-").replaceAll(".", "-");
  const name = `settings-before-restore-${stamp}.json`;
  const target = path.join(directory, name);
  const temporary = `${target}.tmp-${process.pid}`;
  const content = `${JSON.stringify(settingsBackupPayload(database, request), null, 2)}\n`;
  writeFileSync(temporary, content, { mode: 0o600 });
  renameSync(temporary, target);
  const snapshots = listSettingsSnapshots(configPath);
  for (const old of snapshots.slice(SETTINGS_SNAPSHOT_LIMIT)) {
    try { unlinkSync(old.path); } catch { /* 保留其他可用快照 */ }
  }
  return { name, path: target, createdAt, bytes: Buffer.byteLength(content) };
}

function publicSettingsSnapshot(snapshot) {
  if (!snapshot) return null;
  return {
    name: String(snapshot.name || ""),
    createdAt: String(snapshot.createdAt || ""),
    bytes: Number(snapshot.bytes || 0)
  };
}

function sqliteQuickCheck(database) {
  try {
    const rows = database.prepare("PRAGMA quick_check").all();
    const messages = rows.flatMap((row) => Object.values(row)).map((value) => String(value));
    const ok = messages.length === 1 && messages[0].toLowerCase() === "ok";
    return {
      key: "sqlite-settings",
      label: "SQLite 设置库",
      status: ok ? "ok" : "error",
      summary: ok ? "设置数据库完整" : `完整性检查返回：${messages.join("；") || "未知错误"}`,
      messages
    };
  } catch (error) {
    return {
      key: "sqlite-settings",
      label: "SQLite 设置库",
      status: "error",
      summary: error?.message || "设置数据库检查失败",
      messages: []
    };
  }
}

function parseJsonCandidate(value) {
  if (value && typeof value === "object") return value;
  if (typeof value !== "string") return null;
  let candidate = value.trim();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!candidate) return null;
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object") return parsed;
      if (typeof parsed === "string") {
        candidate = parsed.trim();
        continue;
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

function looksLikeDnsEntry(entry) {
  return Boolean(
    entry &&
    typeof entry === "object" &&
    (entry.question || entry.qName || entry.questionName) &&
    (entry.timestamp || entry.clientIp || entry.responseCode || entry.rCode)
  );
}

function unwrapSerilogEvent(event) {
  if (looksLikeDnsEntry(event)) return event;
  const candidates = [
    event?.RenderedMessage,
    event?.renderedMessage,
    event?.MessageTemplate,
    event?.messageTemplate,
    event?.Message,
    event?.message,
    event?.Properties?.dnsLog,
    event?.Properties?.log
  ];
  for (const candidate of candidates) {
    const parsed = parseJsonCandidate(candidate);
    if (looksLikeDnsEntry(parsed)) return parsed;
  }
  return null;
}

export function parseIngestPayload(text) {
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    payload = lines.map((line) => JSON.parse(line));
  }

  let events;
  if (Array.isArray(payload)) events = payload;
  else if (Array.isArray(payload?.events)) events = payload.events;
  else events = [payload];

  return events.map(unwrapSerilogEvent).filter(Boolean);
}

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== "") ?? "";
}

function normalizeDnsEntry(entry) {
  const question = Array.isArray(entry.question)
    ? entry.question[0] || {}
    : entry.question || entry.questions?.[0] || {};
  const rawTimestamp = firstDefined(entry.timestamp, entry.time, new Date().toISOString());
  const parsedTimestamp = new Date(rawTimestamp);
  const timestamp = Number.isNaN(parsedTimestamp.getTime())
    ? new Date().toISOString()
    : parsedTimestamp.toISOString();
  const answersArray = Array.isArray(entry.answers) ? entry.answers : [];
  const answerValues = answersArray
    .map((answer) => firstDefined(answer.recordData, answer.data, answer.rData, answer.value))
    .filter(Boolean);
  const answers = firstDefined(entry.answersSummary, answerValues.join(", "));
  const rawJson = JSON.stringify(entry);

  const rcode = String(firstDefined(entry.responseCode, entry.rCode, entry.rcode));
  const rawQname = String(firstDefined(question.questionName, question.name, entry.qName, entry.questionName)).trim();
  const qname = rawQname.toLowerCase() || (rcode === "FormatError" ? "(empty)" : "");

  return {
    eventHash: createHash("sha256").update(rawJson).digest("hex"),
    timestamp,
    clientIp: String(firstDefined(entry.clientIp, entry.clientAddress)),
    protocol: String(firstDefined(entry.protocol)),
    responseType: String(firstDefined(entry.responseType)),
    responseRtt: Number.isFinite(Number(entry.responseRtt)) ? Number(entry.responseRtt) : null,
    rcode,
    qname,
    qtype: String(firstDefined(question.questionType, question.type, entry.qType)),
    qclass: String(firstDefined(question.questionClass, question.class, entry.qClass)),
    answers: String(answers),
    rawJson,
    createdAt: new Date().toISOString()
  };
}

async function insertEntries(logs, entries) {
  const normalized = entries
    .map(normalizeDnsEntry)
    .filter((entry) => entry.qname)
    .map((entry) => ({
      ...entry,
      diagnosticClass: diagnosticReason({
        response_type: entry.responseType,
        rcode: entry.rcode,
        qname: entry.qname,
        qtype: entry.qtype,
        response_rtt: entry.responseRtt
      })
    }));
  if (!normalized.length) return { accepted: 0, duplicates: 0 };
  return logs.ingest(normalized);
}


async function readBinaryBody(request, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw Object.assign(new Error("请求内容过大"), { statusCode: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readBody(request, maxBytes) {
  return (await readBinaryBody(request, maxBytes)).toString("utf8");
}

async function readJsonBody(request) {
  const text = await readBody(request, 1024 * 1024);
  return text ? JSON.parse(text) : {};
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-DNS-API-Version": API_VERSION
  });
  response.end(body);
}

function applySecurityHeaders(response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "SAMEORIGIN");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'"
  );
}

function constantTimeEquals(actual, expected) {
  const actualBuffer = Buffer.from(String(actual));
  const expectedBuffer = Buffer.from(String(expected));
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

function isIngestAuthorized(request, token) {
  if (!token) return false;
  const header = request.headers.authorization || "";
  return header.startsWith("Bearer ") && constantTimeEquals(header.slice(7), token);
}

function isUiAuthorized(request, username, password) {
  if (!username || !password) return true;
  const header = request.headers.authorization || "";
  if (!header.startsWith("Basic ")) return false;
  try {
    return constantTimeEquals(Buffer.from(header.slice(6), "base64").toString("utf8"), `${username}:${password}`);
  } catch {
    return false;
  }
}

async function serveStatic(request, requestUrl, response) {
  const requestPath = requestUrl.pathname;
  const normalized = requestPath === "/" ? "/index.html" : requestPath;
  const decoded = decodeURIComponent(normalized);
  const filePath = path.resolve(PUBLIC_DIR, `.${decoded}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    sendJson(response, 403, { error: "禁止访问" });
    return;
  }
  try {
    let asset = STATIC_FILE_CACHE.get(filePath);
    if (!asset) {
      const fileStat = await stat(filePath);
      if (!fileStat.isFile()) throw new Error("not-file");
      const content = await readFile(filePath);
      const extension = path.extname(filePath);
      const compressible = [".html", ".css", ".js", ".json", ".svg"].includes(extension);
      asset = {
        content,
        extension,
        sha256: createHash("sha256").update(content).digest("hex"),
        gzip: compressible && content.length >= 1024 ? gzipSync(content, { level: 6 }) : null,
        etag: `"${createHash("sha256").update(content).digest("base64url").slice(0, 22)}"`
      };
      STATIC_FILE_CACHE.set(filePath, asset);
    }
    const entrypoint = /^\/assets\/app-v\d+(?:\.\d+){2}\.(?:css|js)$/.test(decoded);
    const {searchParams} = requestUrl;
    const hasKey = searchParams.has('rev') || searchParams.has('sha');
    const signedEntry = entrypoint && hasKey;
    const publishedHash = BUILD_INFO.assets?.[decoded.slice(1)];
    if (entrypoint && (!publishedHash || asset.sha256 !== publishedHash ||
        (hasKey && (searchParams.size !== 2 || searchParams.get('rev') !== BUILD_INFO.uiRevision ||
          searchParams.get('sha') !== publishedHash)))) {
      sendJson(response, 404, {error: '界面资源版本已更换，请重新加载页面'});
      return;
    }
    const immutable = signedEntry || (publishedHash === asset.sha256 &&
      /^\/assets\/[^/]+-[A-Za-z0-9_-]{8,}\.(?:css|js)$/.test(decoded) && !entrypoint);
    const cacheControl = immutable
      ? "public, max-age=31536000, immutable"
      : decoded === "/build.json" || entrypoint
        ? "no-store"
        : "no-cache, must-revalidate";
    const baseHeaders = {
      "Content-Type": MIME_TYPES[asset.extension] || "application/octet-stream",
      "Cache-Control": cacheControl,
      "ETag": asset.etag,
      "Vary": "Accept-Encoding"
    };
    if (request.headers["if-none-match"] === asset.etag) {
      response.writeHead(304, baseHeaders);
      response.end();
      return;
    }
    const acceptsGzip = /\bgzip\b/i.test(String(request.headers["accept-encoding"] || ""));
    const content = acceptsGzip && asset.gzip ? asset.gzip : asset.content;
    response.writeHead(200, {
      ...baseHeaders,
      "Content-Length": content.length,
      ...(content === asset.gzip ? { "Content-Encoding": "gzip" } : {})
    });
    response.end(request.method === "HEAD" ? undefined : content);
  } catch {
    sendJson(response, 404, { error: "页面不存在" });
  }
}

function createFailureIncidentId(qname, qtype, originalFailureTime) {
  if (!originalFailureTime) return "";
  return createHash("sha256")
    .update(`${String(qname || "").toLowerCase()}|${String(qtype || "")}|${String(originalFailureTime)}`)
    .digest("hex")
    .slice(0, 16);
}

function rowToResult(row) {
  const diagnostic = diagnosticReason(row);
  const originalFailureTime = diagnostic === "upstream_resolution_failure"
    ? String(row.timestamp || "")
    : diagnostic === "cached_failure_response"
      ? String(row.original_failure_time || "")
      : "";
  const incidentTime = ["upstream_resolution_failure", "cached_failure_response", "dns_service_failure"].includes(diagnostic)
    ? originalFailureTime || (diagnostic === "dns_service_failure" ? String(row.timestamp || "") : "")
    : "";
  const failureIncidentId = createFailureIncidentId(row.qname, row.qtype, incidentTime);
  const failureTimeGapMs = diagnostic === "cached_failure_response" && originalFailureTime
    ? Math.max(0, new Date(String(row.timestamp || "")).getTime() - new Date(originalFailureTime).getTime())
    : null;
  return {
    id: row.event_hash,
    time: row.timestamp,
    ingestTime: row.created_at,
    clientIp: row.client_ip,
    clientNote: row.client_note || "",
    protocol: row.protocol,
    responseType: row.response_type,
    responseRtt: row.response_rtt ?? "",
    rcode: row.rcode,
    domain: row.qname,
    qtype: row.qtype,
    qclass: row.qclass,
    answer: row.answers,
    diagnostic,
    failureIncidentId,
    originalFailureTime,
    failureTimeGapMs,
    isNewFailure: diagnostic === "cached_failure_response" ? false : row.rcode === "ServerFailure",
    failureLinkStatus: diagnostic === "cached_failure_response"
      ? originalFailureTime ? "linked" : "not_found"
      : "",
    archived: Boolean(row.archived)
  };
}

async function logContextData(logs, eventHash) {
  const row = await logs.get(`
    SELECT * FROM all_logs WHERE event_hash = ? LIMIT 1
  `, [eventHash]);
  if (!row) return null;
  const diagnostic = diagnosticReason(row);
  if (!["upstream_resolution_failure", "cached_failure_response", "dns_service_failure"].includes(diagnostic)) {
    return { archived: Boolean(row.archived), failure: null };
  }

  let original = diagnostic === "upstream_resolution_failure" ? row : null;
  if (diagnostic === "cached_failure_response") {
    original = await logs.get(`
      SELECT *
      FROM all_logs
      WHERE diagnostic_class = 'upstream_resolution_failure'
        AND lower(qname) = lower(?)
        AND qtype = ?
        AND CAST(timestamp AS TIMESTAMP) BETWEEN
          CAST(? AS TIMESTAMP) - INTERVAL '10 seconds'
          AND CAST(? AS TIMESTAMP)
      ORDER BY timestamp DESC
      LIMIT 1
    `, [row.qname, row.qtype, row.timestamp, row.timestamp]);
  }

  const originalFailureTime = String(original?.timestamp || "");
  const failureIncidentId = createFailureIncidentId(row.qname, row.qtype,
    originalFailureTime || (diagnostic === "dns_service_failure" ? row.timestamp : ""));
  let cachedReuseCount = 0;
  let affectedClients = row.client_ip ? 1 : 0;
  if (original) {
    const linked = await logs.all(`
      WITH cached_candidates AS (
        SELECT cached.client_ip, cached.timestamp,
          (
            SELECT MAX(candidate.timestamp)
            FROM all_logs candidate
            WHERE candidate.diagnostic_class = 'upstream_resolution_failure'
              AND lower(candidate.qname) = lower(cached.qname)
              AND candidate.qtype = cached.qtype
              AND CAST(candidate.timestamp AS TIMESTAMP) BETWEEN
                CAST(cached.timestamp AS TIMESTAMP) - INTERVAL '10 seconds'
                AND CAST(cached.timestamp AS TIMESTAMP)
          ) AS original_failure_time
        FROM all_logs cached
        WHERE cached.diagnostic_class = 'cached_failure_response'
          AND lower(cached.qname) = lower(?)
          AND cached.qtype = ?
          AND CAST(cached.timestamp AS TIMESTAMP) BETWEEN
            CAST(? AS TIMESTAMP)
            AND CAST(? AS TIMESTAMP) + INTERVAL '10 seconds'
      )
      SELECT client_ip, timestamp
      FROM cached_candidates
      WHERE original_failure_time = ?
    `, [row.qname, row.qtype, originalFailureTime, originalFailureTime, originalFailureTime]);
    cachedReuseCount = linked.length;
    affectedClients = new Set(
      [String(original.client_ip || ""), ...linked.map((item) => String(item.client_ip || ""))].filter(Boolean)
    ).size;
  }

  const signal = parseIncidentSignal(original?.raw_json || row.raw_json, original || row);
  return {
    archived: Boolean(row.archived),
    failure: {
      category: diagnostic,
      cacheFailureTtlSeconds: 10,
      isNewFailure: diagnostic !== "cached_failure_response",
      originalFailureFound: Boolean(original),
      originalFailureTime,
      failureIncidentId,
      failureTimeGapMs: diagnostic === "cached_failure_response" && originalFailureTime
        ? Math.max(0, new Date(row.timestamp).getTime() - new Date(originalFailureTime).getTime())
        : null,
      cachedReuseCount,
      affectedClients,
      finalResolutionLocation: String(signal.cnameTarget || "")
    }
  };
}

const DASHBOARD_RANGES = {
  "1h": { label: "最近 1 小时" },
  "24h": { label: "最近 1 天" },
  "7d": { label: "最近 1 周" },
  "30d": { label: "最近 1 月" },
  "1y": { label: "最近 1 年" }
};
const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

function shanghaiParts(date) {
  const shifted = new Date(date.getTime() + SHANGHAI_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth(),
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes()
  };
}

function shanghaiDate(year, month, day, hour = 0, minute = 0) {
  return new Date(Date.UTC(year, month, day, hour, minute) - SHANGHAI_OFFSET_MS);
}

function floorShanghai(date, unit) {
  const parts = shanghaiParts(date);
  if (unit === "5minute") {
    return shanghaiDate(parts.year, parts.month, parts.day, parts.hour, parts.minute - (parts.minute % 5));
  }
  if (unit === "hour") return shanghaiDate(parts.year, parts.month, parts.day, parts.hour);
  if (unit === "day") return shanghaiDate(parts.year, parts.month, parts.day);
  if (unit === "week") {
    const mondayOffset = (parts.weekday + 6) % 7;
    return shanghaiDate(parts.year, parts.month, parts.day - mondayOffset);
  }
  return shanghaiDate(parts.year, parts.month, 1);
}

function addShanghai(date, unit, amount) {
  const parts = shanghaiParts(date);
  if (unit === "5minute") return shanghaiDate(parts.year, parts.month, parts.day, parts.hour, parts.minute + amount * 5);
  if (unit === "hour") return shanghaiDate(parts.year, parts.month, parts.day, parts.hour + amount);
  if (unit === "day") return shanghaiDate(parts.year, parts.month, parts.day + amount);
  if (unit === "week") return shanghaiDate(parts.year, parts.month, parts.day + amount * 7);
  return shanghaiDate(parts.year, parts.month + amount, 1);
}

const shanghaiMonthDay = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", month: "numeric", day: "numeric" });
const shanghaiWeekday = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", weekday: "short" });
const shanghaiHourMinute = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", hour12: false
});

function bucketLabel(start, end, unit) {
  if (unit === "month") return `${shanghaiParts(start).month + 1}月`;
  if (unit === "week") {
    const inclusiveEnd = new Date(Math.max(start.getTime(), end.getTime() - 1));
    return `${shanghaiMonthDay.format(start)}–${shanghaiMonthDay.format(inclusiveEnd)}`;
  }
  if (unit === "day") return `${shanghaiWeekday.format(start)} ${shanghaiMonthDay.format(start)}`;
  return shanghaiHourMinute.format(start);
}

function fixedRecentBuckets(endDate, unit, count) {
  const currentStart = floorShanghai(new Date(endDate.getTime() - 1), unit);
  const firstStart = addShanghai(currentStart, unit, -(count - 1));
  return Array.from({ length: count }, (_, index) => {
    const start = addShanghai(firstStart, unit, index);
    const naturalEnd = addShanghai(start, unit, 1);
    const end = naturalEnd > endDate ? endDate : naturalEnd;
    return { start, end, label: bucketLabel(start, end, unit) };
  });
}

function rangedCalendarBuckets(startDate, endDate, unit) {
  const boundaries = [startDate];
  let cursor = addShanghai(floorShanghai(startDate, unit), unit, 1);
  while (cursor < endDate) {
    boundaries.push(cursor);
    cursor = addShanghai(cursor, unit, 1);
  }
  boundaries.push(endDate);
  return boundaries.slice(0, -1).map((start, index) => {
    const end = boundaries[index + 1];
    return { start, end, label: bucketLabel(start, end, unit) };
  });
}

function dashboardWindow(rangeKey, customStart, customEnd) {
  if (rangeKey !== "custom") {
    const key = Object.hasOwn(DASHBOARD_RANGES, rangeKey) ? rangeKey : "24h";
    const config = DASHBOARD_RANGES[key];
    const endDate = new Date();
    let buckets;
    let bucketUnit;
    if (key === "1h") {
      bucketUnit = "5minute";
      buckets = fixedRecentBuckets(endDate, bucketUnit, 12);
    } else if (key === "24h") {
      bucketUnit = "hour";
      buckets = fixedRecentBuckets(endDate, bucketUnit, 24);
    } else if (key === "7d") {
      bucketUnit = "day";
      buckets = fixedRecentBuckets(endDate, bucketUnit, 7);
    } else if (key === "30d") {
      bucketUnit = "week";
      buckets = rangedCalendarBuckets(new Date(endDate.getTime() - 30 * 86400000), endDate, bucketUnit);
    } else {
      bucketUnit = "month";
      const currentMonth = floorShanghai(new Date(endDate.getTime() - 1), bucketUnit);
      const startDate = addShanghai(currentMonth, bucketUnit, -11);
      buckets = rangedCalendarBuckets(startDate, endDate, bucketUnit);
    }
    const trendBuckets = key === "1h"
      ? fixedRecentBuckets(endDate, "5minute", 24)
      : key === "7d"
        ? fixedRecentBuckets(endDate, "day", 28)
        : key === "30d"
          ? fixedRecentBuckets(endDate, "week", 26)
          : buckets;
    return {
      key,
      label: config.label,
      bucketUnit,
      startDate: buckets[0].start,
      endDate,
      buckets,
      trendBuckets
    };
  }

  const startDate = new Date(customStart || "");
  const endDate = new Date(customEnd || "");
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw Object.assign(new Error("自定义时间格式无效"), { statusCode: 400 });
  }
  const durationHours = (endDate.getTime() - startDate.getTime()) / (60 * 60 * 1000);
  if (durationHours <= 0) {
    throw Object.assign(new Error("开始时间不能晚于结束时间"), { statusCode: 400 });
  }
  if (durationHours > 24 * 366) {
    throw Object.assign(new Error("自定义统计范围不能超过 366 天"), { statusCode: 400 });
  }
  const bucketUnit = durationHours <= 2 ? "5minute"
    : durationHours <= 48 ? "hour"
      : durationHours <= 24 * 14 ? "day"
        : durationHours <= 24 * 90 ? "week"
          : "month";
  const buckets = rangedCalendarBuckets(startDate, endDate, bucketUnit);
  return { key: "custom", label: "自定义时间", bucketUnit, startDate, endDate, buckets, trendBuckets: buckets };
}

const responseTypesSql = exclusionFilter => `
    SELECT response_type AS value, COUNT(*) AS count
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where} AND response_type <> ''
    GROUP BY response_type
    ORDER BY count DESC
  `;
const rawTotalSql = "SELECT COUNT(*) AS total FROM all_logs WHERE timestamp >= ? AND timestamp < ?";

const recentDashboardSql = exclusionFilter => `
    SELECT all_logs.*,
      diagnostic_class AS diagnostic_reason
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
      AND ${ACTIONABLE_CLASS_SQL}
    ORDER BY timestamp DESC, event_hash DESC
    LIMIT 30
  `;

function summarySql(exclusionFilter) {
  return `
    SELECT
      COUNT(*) AS total,
      MIN(timestamp) AS data_start,
      COALESCE(SUM(CASE WHEN response_type = 'Blocked' THEN 1 ELSE 0 END), 0) AS blocked,
      COUNT(DISTINCT CASE WHEN client_ip <> '' THEN client_ip END) AS clients,
      COUNT(DISTINCT CASE WHEN qname <> '' THEN qname END) AS domains,
      AVG(response_rtt) AS average_rtt,
      COUNT(response_rtt) AS _rtt_count,
      COALESCE(SUM(response_rtt), 0) AS _rtt_sum,
      COALESCE(SUM(CASE WHEN rcode = 'NoError' THEN 1 ELSE 0 END), 0) AS no_error,
      COALESCE(SUM(CASE WHEN response_type = 'Recursive' AND rcode = 'ServerFailure' THEN 1 ELSE 0 END), 0) AS original_failure_queries,
      COALESCE(SUM(CASE WHEN response_type = 'Cached' AND rcode = 'ServerFailure' THEN 1 ELSE 0 END), 0) AS cached_failure_responses,
      COALESCE(SUM(CASE WHEN response_type NOT IN ('Blocked', 'Recursive', 'Cached') AND rcode = 'ServerFailure' THEN 1 ELSE 0 END), 0) AS dns_service_failures,
      COALESCE(SUM(CASE WHEN rcode = 'ServerFailure' THEN 1 ELSE 0 END), 0) AS client_failure_responses,
      COALESCE(SUM(CASE WHEN response_type = 'Recursive' THEN 1 ELSE 0 END), 0) AS recursive_queries,
      COALESCE(SUM(CASE WHEN response_type = 'Cached' THEN 1 ELSE 0 END), 0) AS cached_queries,
      COALESCE(SUM(CASE WHEN response_type = 'Forwarded' THEN 1 ELSE 0 END), 0) AS forwarded_queries,
      COALESCE(SUM(CASE WHEN response_type = 'Authoritative' THEN 1 ELSE 0 END), 0) AS authoritative_queries,
      COUNT(DISTINCT CASE
        WHEN response_type = 'Recursive' AND rcode = 'ServerFailure'
        THEN lower(qname) || '|' || qtype || '|' || timestamp
      END) AS failure_incidents,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'Refused' THEN 1 ELSE 0 END), 0) AS refused,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NxDomain' AND qtype <> 'PTR' AND qname NOT LIKE '%.in-addr.arpa' AND qname NOT LIKE '%.ip6.arpa' THEN 1 ELSE 0 END), 0) AS ordinary_nxdomain,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NxDomain' AND (qname LIKE '%.in-addr.arpa' OR (qtype = 'PTR' AND qname NOT LIKE '%.ip6.arpa')) THEN 1 ELSE 0 END), 0) AS ipv4_ptr_nxdomain,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NxDomain' AND qname LIKE '%.ip6.arpa' THEN 1 ELSE 0 END), 0) AS ipv6_ptr_nxdomain,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'protocol_error' THEN 1 ELSE 0 END), 0) AS protocol_error,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'client_format_error' THEN 1 ELSE 0 END), 0) AS client_format_error,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 100 THEN 1 ELSE 0 END), 0) AS slow,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 100 AND response_rtt < 500 THEN 1 ELSE 0 END), 0) AS latency_observe,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 AND response_rtt < 2000 THEN 1 ELSE 0 END), 0) AS warning_slow,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 2000 THEN 1 ELSE 0 END), 0) AS critical_slow,
      MAX(CASE WHEN response_type <> 'Blocked' THEN response_rtt END) AS max_rtt,
      COALESCE(SUM(CASE WHEN response_type = 'Recursive' AND rcode = 'NoError' AND response_rtt >= 500 THEN 1 ELSE 0 END), 0) AS slow_recursive,
      COALESCE(SUM(CASE WHEN response_type = 'Cached' AND rcode = 'NoError' AND response_rtt >= 500 THEN 1 ELSE 0 END), 0) AS slow_cached,
      COALESCE(SUM(CASE WHEN response_type NOT IN ('Blocked', 'Recursive', 'Cached') AND rcode = 'NoError' AND response_rtt >= 500 THEN 1 ELSE 0 END), 0) AS slow_other,
      COUNT(DISTINCT CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 AND client_ip <> '' THEN client_ip END) AS slow_clients,
      AVG(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS slow_average_rtt,
      COUNT(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS _slow_rtt_count,
      COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END), 0) AS _slow_rtt_sum,
      MAX(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS slow_max_rtt
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
  `;
}

const liveRanksSql = exclusionFilter => `
    WITH source_rows AS (
      SELECT client_ip, qname, response_type = 'Blocked' AS denied,
        CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500
          THEN substr(timestamp, 1, 16) END AS slow_minute
      FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
    ), counts AS (
      SELECT CASE WHEN GROUPING(client_ip) = 0 THEN 'topClients'
                  WHEN GROUPING(slow_minute) = 0 THEN 'slowPeak'
                  WHEN denied THEN 'topBlocked' ELSE 'topDomains' END AS kind,
        COALESCE(client_ip, qname, slow_minute) AS value,
        COUNT(*) AS count, COUNT(*) FILTER (WHERE denied) AS blocked
      FROM source_rows GROUP BY GROUPING SETS ((client_ip), (qname, denied), (slow_minute))
    )
    SELECT * FROM counts WHERE value <> ''
    QUALIFY ROW_NUMBER() OVER (PARTITION BY kind ORDER BY count DESC,
      CASE WHEN kind = 'slowPeak' THEN value END DESC, value ASC)
      <= CASE WHEN kind = 'slowPeak' THEN 1 ELSE 10 END
    ORDER BY kind, count DESC, value ASC
  `;

const topRanksSql = exclusionFilter => `
    WITH source_rows AS (
      SELECT client_ip, qname, response_type = 'Blocked' AS denied
      FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
    ), counts AS (
      SELECT CASE WHEN GROUPING(client_ip) = 0 THEN 'topClients'
                  WHEN denied THEN 'topBlocked' ELSE 'topDomains' END AS kind,
        COALESCE(client_ip, qname) AS value,
        COUNT(*) AS count, COUNT(*) FILTER (WHERE denied) AS blocked
      FROM source_rows GROUP BY GROUPING SETS ((client_ip), (qname, denied))
    )
    SELECT * FROM counts WHERE value <> ''
    QUALIFY ROW_NUMBER() OVER (PARTITION BY kind ORDER BY count DESC, value ASC) <= 10
    ORDER BY kind, count DESC, value ASC
  `;

// Construct all annual reads before yielding to another request, so even
// a concurrent settings change cannot split the exclusion rules.
function annualStages(database, start, end, buckets, exclusionFilter) {
  const args = [start, end, ...exclusionFilter.params];
  const trend = buildDashboardTrendQuery(buckets, start, end, exclusionFilter);
  const events = incidentQuery(database, {diagnostic:"severe", dashboardSummary:true}, start, end);
  return [
    [{type:"summary", incrementalRanks:true}, summarySql(exclusionFilter), args],
    ...(exclusionFilter.ruleCount ? [[{type:"rawTotal"}, rawTotalSql, [start,end]]] : []),
    [{type:"trend", buckets}, trend.sql, trend.params],
    [{type:"responseTypes"}, responseTypesSql(exclusionFilter), args],
    [{type:"recent"}, recentDashboardSql(exclusionFilter), args],
    [events.plan, events.sql, events.params]
  ];
}

async function dashboardData(database, logs, rangeKey, customStart, customEnd) {
  const window = dashboardWindow(rangeKey, customStart, customEnd);
  const { key, label, bucketUnit, startDate, endDate, trendBuckets: buckets } = window;
  const start = startDate.toISOString();
  const end = endDate.toISOString();
  const gapSummary = collectionGapSummary(database, start, end);
  const trendStart = buckets[0].start.toISOString();
  const trendGapSummary = trendStart === start ? gapSummary : collectionGapSummary(database, trendStart, end);
  const params = [start, end];
  const exclusionFilter = statisticsExclusionFilter(database);
  const statisticalParams = [...params, ...exclusionFilter.params];
  const batch = key === "1y" ? {
    stages:annualStages(database, start, end, buckets, exclusionFilter), ranks:liveRanksSql(exclusionFilter)
  } : null;
  const profile = process.env.DASHBOARD_PROFILE === "1";
  const timedRead = async (method, sql, values, scopeStart = start, snapshotPlan = null) => {
    const scope = { start: scopeStart, end, live1h: key === "1h", live24h: key === "24h", annual: key === "1y", batch,
      ...(snapshotPlan ? { snapshotPlan: { ...snapshotPlan, exclusionFilter: {
        where: exclusionFilter.where, params: [...exclusionFilter.params], ruleCount: exclusionFilter.ruleCount
      } } } : {}) };
    if (!profile) return logs[method](sql, values, scope);
    const stage = snapshotPlan?.type || "other";
    const started = performance.now();
    try {
      const { result, timing } = await logs.queryTimed(method, sql, values, scope);
      console.error(JSON.stringify({ kind: "dashboard_stage", range: key, stage, start, end,
        durationMs: batch ? timing.queueMs + timing.executionMs + timing.repairMs : Math.round(performance.now() - started),
        workerQueueMs: timing.queueMs, ...(batch ? {repairMs:timing.repairMs, lateRepair:timing.lateRepair, rawRetry:timing.rawRetry, annualRestored: timing.annualRestored, cut: timing.cut, liveStage:timing.liveStage} : {}),
        workerExecutionMs: timing.executionMs, archiveFilesBound: timing.archiveFilesBound,
        archiveFilesAvailable: timing.archiveFilesAvailable, snapshotFilesUsed: timing.snapshotFilesUsed,
        rows: Array.isArray(result) ? result.length : result ? 1 : 0 }));
      return result;
    } catch (error) {
      console.error(JSON.stringify({ kind: "dashboard_stage", range: key, stage, start, end,
        durationMs: Math.round(performance.now() - started), errorCode: String(error?.code || "QUERY_ERROR") }));
      throw error;
    }
  };
  const read = { get: (sql, values, scopeStart, snapshotPlan) => timedRead("get", sql, values, scopeStart, snapshotPlan),
    all: (sql, values, scopeStart, snapshotPlan) => timedRead("all", sql, values, scopeStart, snapshotPlan) };

  const trendQuery = buildDashboardTrendQuery(buckets, trendStart, end, exclusionFilter);
  const trendPlan = {
    type: "trend", buckets: buckets.map((bucket) => ({ start: bucket.start.toISOString(), end: bucket.end.toISOString() }))
  };
  const canParallel = !batch && key !== "1h" && key !== "24h";
  let summary, rawTotal, grouped, severeEventsPromise = null;
  if (canParallel) {
    const [summaryRow, rawTotalRow, groupedRows, incidentsRes] = await Promise.all([
      read.get(summarySql(exclusionFilter), statisticalParams, start, { type: "summary", incrementalRanks: false }),
      exclusionFilter.ruleCount ? read.get(rawTotalSql, params, start, { type: "rawTotal" }) : Promise.resolve(null),
      read.all(trendQuery.sql, trendQuery.params, trendStart, trendPlan),
      incidentData(database, read, { diagnostic: "severe", dashboardSummary: true, page: 1, pageSize: 10 }, start, end)
    ]);
    summary = summaryRow;
    rawTotal = exclusionFilter.ruleCount ? Number(rawTotalRow?.total || 0) : Number(summary.total || 0);
    grouped = groupedRows;
    severeEventsPromise = Promise.resolve(incidentsRes);
  } else {
    summary = await read.get(summarySql(exclusionFilter), statisticalParams, start,
      { type: "summary", incrementalRanks: key === "24h" || key === "1y" });
    rawTotal = exclusionFilter.ruleCount
      ? Number((await read.get(rawTotalSql, params, start, { type: "rawTotal" }))?.total || 0)
      : Number(summary.total || 0);
    grouped = await read.all(trendQuery.sql, trendQuery.params, trendStart, trendPlan);
  }
  const groupedByBucket = new Map(grouped.map((row) => [Number(row.bucket), row]));
  const series = buckets.map((bucket, index) => {
    const row = groupedByBucket.get(index);
    return {
      start: bucket.start.toISOString(),
      end: bucket.end.toISOString(),
      label: bucket.label,
      total: Number(row?.total || 0),
      normal: Number(row?.normal || 0),
      latencyObserve: Number(row?.latency_observe || 0),
      clientFormat: Number(row?.client_format_error || 0),
      cachedFailure: Number(row?.cached_failure_response || 0),
      blocked: Number(row?.blocked || 0),
      nxdomain: Number(row?.nxdomain || 0),
      warningSlow: Number(row?.warning_slow || 0),
      severe: Number(row?.severe || 0),
      validQueries: Math.max(
        0,
        Number(row?.total || 0) - Number(row?.blocked || 0) - Number(row?.client_format_error || 0)
      ),
      dnsFailure: Number(row?.dns_failure || 0),
      gapSeconds: gapSecondsInRange(trendGapSummary.intervals, bucket.start, bucket.end)
    };
  });

  // Only skip GROUP BY when the disjoint summary counts cover every row.
  const knownTypes = [
    ["Blocked", summary.blocked], ["Cached", summary.cached_queries],
    ["Forwarded", summary.forwarded_queries], ["Recursive", summary.recursive_queries],
    ["Authoritative", summary.authoritative_queries]
  ].map(([value, count]) => ({ value, count: Number(count || 0) }));
  const complete = knownTypes.reduce((sum, row) => sum + row.count, 0) === Number(summary.total);
  const noSlow = Number(summary._slow_rtt_count) === 0;
  const recentFrom = lowerBound => read.all(recentDashboardSql(exclusionFilter), [lowerBound, end, ...exclusionFilter.params], lowerBound, { type: "recent" });
  // A full suffix already contains the global top 30. Sparse or quiet
  // intervals still use the complete range, including live exclusions.
  const recentStart = key === "24h" && Number(summary.total) >= 100000
    ? new Date(endDate.getTime() - 60000).toISOString() : start;

  let liveRanks, responseTypes, slowPeakRow, recentDiagnosticRows;
  if (canParallel) {
    const [topRanksRows, rawResponseTypes, slowPeak, recentRows] = await Promise.all([
      Number(summary.total) > 0
        ? read.all(topRanksSql(exclusionFilter), statisticalParams, start, { type: "topRanks" })
        : Promise.resolve([]),
      complete
        ? Promise.resolve(null)
        : read.all(responseTypesSql(exclusionFilter), statisticalParams, start, { type: "responseTypes" }),
      noSlow
        ? Promise.resolve(null)
        : read.get(`
          SELECT substr(timestamp, 1, 16) AS minute, COUNT(*) AS count
          FROM all_logs
          WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
            AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500
          GROUP BY minute
          ORDER BY count DESC, minute DESC
          LIMIT 1
        `, statisticalParams, start, { type: "slowPeak" }),
      recentFrom(recentStart)
    ]);
    liveRanks = topRanksRows;
    responseTypes = complete
      ? knownTypes.filter(row => row.count > 0)
        .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
      : rawResponseTypes
        .map(row => ({ value: row.value, count: Number(row.count || 0) }))
        .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
    slowPeakRow = slowPeak;
    recentDiagnosticRows = recentRows;
  } else {
    // For live 1h/24h windows scan the same filtered rows once.
    liveRanks = summary._liveRanks ?? ((key === "1h" || key === "24h") && Number(summary.total) > 0
      ? await read.all(liveRanksSql(exclusionFilter), statisticalParams, start, { type: "liveRanks" }) : null);
    responseTypes = complete
      ? knownTypes.filter(row => row.count > 0)
        .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0))
      : (await read.all(responseTypesSql(exclusionFilter), statisticalParams, start, { type: "responseTypes" }))
        .map(row => ({ value: row.value, count: Number(row.count || 0) }))
        // DuckDB's parallel GROUP BY can return tied types in either order.
        .sort((a,b) => b.count - a.count || (a.value < b.value ? -1 : a.value > b.value ? 1 : 0));
    const peak = liveRanks?.find(row => row.kind === "slowPeak");
    slowPeakRow = noSlow ? null : liveRanks ? { minute: peak?.value, count: peak?.count } : await read.get(`
      SELECT substr(timestamp, 1, 16) AS minute, COUNT(*) AS count
      FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
        AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500
      GROUP BY minute
      ORDER BY count DESC, minute DESC
      LIMIT 1
    `, statisticalParams, start, { type: "slowPeak" });
    recentDiagnosticRows = await recentFrom(recentStart);
  }
  const ranked = async (select, where = "", snapshotPlan = null) => (liveRanks
    ? liveRanks.filter(row => row.kind === snapshotPlan.type) : await read.all(`
    SELECT ${select} AS value,
      COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN response_type = 'Blocked' THEN 1 ELSE 0 END), 0) AS blocked
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where} ${where}
    GROUP BY value
    ORDER BY count DESC, value ASC
    LIMIT 10
  `, statisticalParams, start, snapshotPlan)).map((row) => ({
    value: String(row.value || ""),
    count: Number(row.count || 0),
    blocked: Number(row.blocked || 0)
  }));

  const diagnosticRow = summary;
  const slowInsightRow = {
    recursive: summary.slow_recursive,
    cached: summary.slow_cached,
    other: summary.slow_other,
    clients: summary.slow_clients,
    average_rtt: summary.slow_average_rtt,
    max_rtt: summary.slow_max_rtt
  };

  if (recentStart !== start && recentDiagnosticRows.length < 30) {
    recentDiagnosticRows = await recentFrom(start);
  }
  const noteForClient = database.prepare("SELECT note FROM client_notes WHERE client_ip = ?");
  const recentDiagnostics = recentDiagnosticRows.map((row) => ({
    ...rowToResult(row),
    clientNote: String(noteForClient.get(row.client_ip)?.note || ""),
    reason: row.diagnostic_reason
  }));

  const total = Number(summary.total || 0);
  const blocked = Number(summary.blocked || 0);
  const originalFailureQueries = Number(diagnosticRow.original_failure_queries || 0);
  const cachedFailureResponses = Number(diagnosticRow.cached_failure_responses || 0);
  const dnsServiceFailures = Number(diagnosticRow.dns_service_failures || 0);
  const clientFailureResponses = Number(diagnosticRow.client_failure_responses || 0);
  const recursiveQueries = Number(diagnosticRow.recursive_queries || 0);
  const cachedQueries = Number(diagnosticRow.cached_queries || 0);
  const forwardedQueries = Number(diagnosticRow.forwarded_queries || 0);
  const cacheEligibleQueries = recursiveQueries + cachedQueries + forwardedQueries;
  const failureIncidents = Number(diagnosticRow.failure_incidents || 0);
  const refused = Number(diagnosticRow.refused || 0);
  const ordinaryNxDomain = Number(diagnosticRow.ordinary_nxdomain || 0);
  const ipv4PtrNxDomain = Number(diagnosticRow.ipv4_ptr_nxdomain || 0);
  const ipv6PtrNxDomain = Number(diagnosticRow.ipv6_ptr_nxdomain || 0);
  const ptrNxDomain = ipv4PtrNxDomain + ipv6PtrNxDomain;
  const nxdomain = ordinaryNxDomain + ptrNxDomain;
  const protocolError = Number(diagnosticRow.protocol_error || 0);
  const clientFormatError = Number(diagnosticRow.client_format_error || 0);
  const slow = Number(diagnosticRow.slow || 0);
  const latencyObserve = Number(diagnosticRow.latency_observe || 0);
  const warningSlow = Number(diagnosticRow.warning_slow || 0);
  const criticalSlow = Number(diagnosticRow.critical_slow || 0);
  const actionable = originalFailureQueries + dnsServiceFailures + refused + protocolError + warningSlow + criticalSlow;
  const actionableRate = total ? actionable / total : 0;
  const actualQueries = Math.max(0, total - blocked);
  const severeCount = originalFailureQueries + dnsServiceFailures + refused + protocolError + criticalSlow;
  const severeEvents = severeEventsPromise
    ? await severeEventsPromise
    : await incidentData(database, read, {
      diagnostic: "severe", dashboardSummary: true, page: 1, pageSize: 10
    }, start, end);
  const validQueries = Math.max(0, actualQueries - clientFormatError);
  const failedValidQueries = Math.min(
    validQueries,
    clientFailureResponses + refused + protocolError
  );
  const healthyCompleted = Math.max(0, validQueries - failedValidQueries);
  const attentionCount = clientFormatError + cachedFailureResponses + warningSlow + severeCount;
  const slowRate = total ? slow / total : 0;
  const resolverFailureRate = recursiveQueries ? originalFailureQueries / recursiveQueries : 0;
  let diagnosticStatus = "healthy";
  if (
    dnsServiceFailures >= 3
    || (protocolError >= 5 && actionableRate >= 0.01)
    || (originalFailureQueries >= 5 && resolverFailureRate >= 0.01)
    || (actionable >= 20 && actionableRate >= 0.05)
  ) diagnosticStatus = "critical";
  else if (originalFailureQueries > 0 || dnsServiceFailures > 0 || refused > 0 || protocolError > 0 || (criticalSlow >= 50 && slowRate >= 0.01) || (warningSlow >= 100 && slowRate >= 0.02)) diagnosticStatus = "warning";

  const issues = [];
  if (originalFailureQueries > 0) issues.push({
    type: "upstream_resolution_failure", severity: originalFailureQueries >= 5 && resolverFailureRate >= 0.01 ? "critical" : "warning", count: originalFailureQueries,
    title: "上游解析失败", hint: "原始递归失败；失败缓存响应不会重复计算为新故障"
  });
  if (dnsServiceFailures > 0) issues.push({
    type: "dns_service_failure", severity: "critical", count: dnsServiceFailures,
    title: "DNS 服务异常", hint: "非普通递归或缓存路径返回 ServerFailure，需要单独检查"
  });
  if (protocolError > 0) issues.push({
    type: "protocol_error", severity: "critical", count: protocolError,
    title: "DNS 协议错误", hint: "检查异常报文、转发器兼容性和 DNSSEC 设置"
  });
  if (clientFormatError > 0) issues.push({
    type: "client_format_error", severity: "info", count: clientFormatError,
    title: "客户端格式异常", hint: "无效域名、URL 化查询或空名称，默认不计入 DNS 故障率"
  });
  if (cachedFailureResponses > 0) issues.push({
    type: "cached_failure_response", severity: "info", count: cachedFailureResponses,
    title: "失败缓存响应", hint: "复用了近期递归失败结果，不计作新的上游故障"
  });
  if (refused > 0) issues.push({
    type: "refused", severity: "warning", count: refused,
    title: "请求被拒绝", hint: "检查 Technitium 访问控制、上游策略和递归权限"
  });
  if (criticalSlow > 0) issues.push({
    type: "critical_slow", severity: "critical", count: criticalSlow,
    title: "严重慢查询（≥ 2000 ms）", hint: "重点检查上游超时重试、UDP 丢包、sing-box 分流和代理线路切换"
  });
  if (warningSlow > 0) issues.push({
    type: "warning_slow", severity: "warning", count: warningSlow,
    title: "慢查询（500–2000 ms）", hint: "检查上游延迟、网络拥塞、代理链路和缓存命中率"
  });
  if (latencyObserve > 0) issues.push({
    type: "latency_observe", severity: "info", count: latencyObserve,
    title: "延迟观察（100–500 ms）", hint: "仅作趋势统计；少量出现时通常无需处理"
  });
  if (ordinaryNxDomain > 0) issues.push({
    type: "nxdomain", severity: "info", count: ordinaryNxDomain,
    title: "普通域名不存在", hint: "属于观察数据，可检查拼写错误、设备探测或已经失效的域名"
  });
  if (ptrNxDomain > 0) issues.push({
    type: "ptr_nxdomain", severity: "info", count: ptrNxDomain,
    title: "PTR 反向解析未命中", hint: "内网 IP 没有 PTR 记录时很常见，通常不需要拦截或处理"
  });
  const deviceTypes = clientDeviceTypes(database);
  const topClients = (await ranked("client_ip", "AND client_ip <> ''", { type: "topClients" })).map((item) => ({
    ...item,
    note: String(noteForClient.get(item.value)?.note || ""),
    deviceType: deviceTypes[item.value] || "auto"
  }));
  return {
    range: {
      key,
      label,
      start,
      end,
      trendStart,
      dataStart: String(summary.data_start || ""),
      bucketUnit,
      bucketCount: buckets.length
    },
    summary: {
      total,
      blocked,
      blockedRate: total ? blocked / total : 0,
      actualQueries,
      validQueries,
      requestValidRate: actualQueries ? validQueries / actualQueries : null,
      healthyCompleted,
      healthyRate: validQueries ? healthyCompleted / validQueries : null,
      dnsHealthyCompleted: healthyCompleted,
      dnsHealthyRate: validQueries ? healthyCompleted / validQueries : null,
      performanceSlow: warningSlow,
      clientFormatError,
      originalFailureQueries,
      cachedFailureResponses,
      dnsServiceFailures,
      clientFailureResponses,
      failureIncidents,
      resolverFailureRate,
      clientFailureResponseRate: total ? clientFailureResponses / total : 0,
      cacheHitRate: cacheEligibleQueries ? cachedQueries / cacheEligibleQueries : null,
      cacheHitQueries: cachedQueries,
      cacheEligibleQueries,
      severe: severeCount,
      severeEvents: severeEvents.stats.events,
      severeCriticalEvents: severeEvents.stats.critical,
      severeWarningEvents: severeEvents.stats.warning,
      severeInfoEvents: severeEvents.stats.info,
      attention: attentionCount,
      attentionRate: actualQueries ? attentionCount / actualQueries : 0,
      clients: Number(summary.clients || 0),
      domains: Number(summary.domains || 0),
      averageRtt: summary.average_rtt === null ? null : Number(summary.average_rtt),
      noErrorRate: total ? Number(summary.no_error || 0) / total : 0,
      excluded: Math.max(0, rawTotal - total),
      exclusionRules: exclusionFilter.ruleCount
    },
    series,
    topClients,
    topDomains: await ranked("qname", "AND response_type <> 'Blocked' AND qname <> ''", { type: "topDomains" }),
    topBlocked: Number(summary.blocked) === 0 ? [] : await ranked("qname", "AND response_type = 'Blocked' AND qname <> ''", { type: "topBlocked" }),
    responseTypes,
    completeness: publicGapSummary(gapSummary),
    diagnostics: {
      status: diagnosticStatus,
      statusScope: "selected_range",
      actionable,
      actionableRate,
      abnormal: actionable,
      abnormalRate: actionableRate,
      counters: {
        serverFailure: originalFailureQueries,
        originalFailureQueries,
        cachedFailureResponses,
        dnsServiceFailures,
        clientFailureResponses,
        failureIncidents,
        recursiveQueries,
        resolverFailureRate: recursiveQueries ? originalFailureQueries / recursiveQueries : 0,
        clientFailureResponseRate: total ? clientFailureResponses / total : 0,
        refused,
        nxdomain,
        ordinaryNxDomain,
        ptrNxDomain,
        ipv4PtrNxDomain,
        ipv6PtrNxDomain,
        protocolError,
        clientFormatError,
        slow,
        latencyObserve,
        warningSlow,
        criticalSlow,
        maxRtt: diagnosticRow.max_rtt === null ? null : Number(diagnosticRow.max_rtt)
      },
      slowInsights: {
        recursive: Number(slowInsightRow.recursive || 0),
        cached: Number(slowInsightRow.cached || 0),
        other: Number(slowInsightRow.other || 0),
        clients: Number(slowInsightRow.clients || 0),
        averageRtt: slowInsightRow.average_rtt === null ? null : Number(slowInsightRow.average_rtt),
        maxRtt: slowInsightRow.max_rtt === null ? null : Number(slowInsightRow.max_rtt),
        peakMinute: slowPeakRow?.minute ? `${slowPeakRow.minute}:00Z` : "",
        peakCount: Number(slowPeakRow?.count || 0)
      },
      issues,
      recent: recentDiagnostics
    }
  };
}

const INCIDENT_LIMITS = Object.freeze({
  clusterGapSeconds: 600, sustainedSeconds: 300,
  serviceCriticalCount: 5, serviceCriticalClients: 2, serviceCriticalDomains: 3, serviceWarningCount: 2,
  upstreamCriticalCount: 20, upstreamCriticalClients: 3, upstreamCriticalDomains: 3,
  upstreamWarningCount: 3, upstreamWarningClients: 2,
  slowCriticalCount: 10, slowCriticalClients: 2, slowWarningCount: 2,
  otherWarningCount: 3
});

function incidentSeverity(row) {
  const limit = INCIDENT_LIMITS;
  const type = String(row.diagnostic_class || "");
  const count = Number(row.count || 0);
  const clients = Number(row.clients || 0);
  const domains = Number(row.domains || 0);
  const spanSeconds = Number(row.span_seconds || 0);
  if (["dns_service_failure", "protocol_error"].includes(type)) {
    if (count >= limit.serviceCriticalCount && (clients >= limit.serviceCriticalClients || domains >= limit.serviceCriticalDomains || spanSeconds >= limit.sustainedSeconds)) return "critical";
    return count >= limit.serviceWarningCount || clients >= limit.serviceCriticalClients ? "warning" : "info";
  }
  if (["upstream_resolution_failure", "refused"].includes(type)) {
    if (count >= limit.upstreamCriticalCount && clients >= limit.upstreamCriticalClients && domains >= limit.upstreamCriticalDomains) return "critical";
    return count >= limit.upstreamWarningCount || clients >= limit.upstreamWarningClients ? "warning" : "info";
  }
  if (type === "critical_slow") {
    if (count >= limit.slowCriticalCount && (clients >= limit.slowCriticalClients || spanSeconds >= limit.sustainedSeconds)) return "critical";
    return count >= limit.slowWarningCount ? "warning" : "info";
  }
  return count >= limit.otherWarningCount || spanSeconds >= limit.sustainedSeconds ? "warning" : "info";
}

function incidentTitle(type) {
  return ({
    upstream_resolution_failure: "上游解析失败",
    dns_service_failure: "DNS 服务异常",
    refused: "请求被拒绝",
    protocol_error: "协议处理异常",
    warning_slow: "查询偏慢",
    critical_slow: "严重慢查询"
  })[type] || "DNS 异常事件";
}

function incidentCause(row) {
  const type = String(row.diagnostic_class || "");
  const upstream = String(row.upstreams || "");
  const route = String(row.forwarding_routes || "");
  if (upstream) return `日志记录的上游：${upstream}`;
  if (route) return `日志记录的分流：${route}`;
  if (type === "upstream_resolution_failure") return "递归解析未取得有效最终记录；需结合域名权威 DNS 和公网出口判断";
  if (type === "dns_service_failure") return "非普通递归或缓存路径返回 ServerFailure";
  if (type === "refused") return "检查访问控制、递归权限与转发策略";
  if (type === "protocol_error") return "检查异常报文、EDNS、DNSSEC 或转发兼容性";
  return Number(row.slow_recursive || 0) >= Number(row.slow_cached || 0)
    ? "以递归请求为主，更偏向上游、分流或公网线路"
    : "缓存路径也有延迟，建议同时检查 DNS 主机负载";
}

function incidentQuery(database, input, start, end) {
  const rawFilters = buildSqlFilters(input, start, end);
  const exclusionFilter = statisticsExclusionFilter(database);
  const includeExcluded = ["1", "true", "on", "yes"].includes(String(input.includeExcluded || "").toLowerCase());
  const filters = includeExcluded || !exclusionFilter.ruleCount
    ? rawFilters
    : combineSqlFilters(rawFilters, exclusionFilter);
  // Dashboard only needs exact counts by severity. Keep clustering and its 600-second
  // fingerprint unchanged, but aggregate in DuckDB instead of transferring every event.
  const dashboardSummary = input.dashboardSummary === true;
  const clusterSql = `
    WITH enriched AS (
      SELECT all_logs.*,
        CASE WHEN ${dashboardSummary ? "diagnostic_class IN ('dns_service_failure', 'protocol_error', 'refused', 'upstream_resolution_failure') AND " : ""}json_valid(raw_json) THEN COALESCE(
          NULLIF(json_extract_string(raw_json, '$.upstreamServer'), ''),
          NULLIF(json_extract_string(raw_json, '$.upstream'), ''),
          NULLIF(json_extract_string(raw_json, '$.forwarder'), ''),
          NULLIF(json_extract_string(raw_json, '$.nameServer'), ''),
          NULLIF(json_extract_string(raw_json, '$.server'), '')
        ) ELSE NULL END AS upstream,
        CASE WHEN ${dashboardSummary ? "diagnostic_class IN ('dns_service_failure', 'protocol_error', 'refused', 'upstream_resolution_failure') AND " : ""}json_valid(raw_json) THEN COALESCE(
          NULLIF(json_extract_string(raw_json, '$.smartForwardingGroup'), ''),
          NULLIF(json_extract_string(raw_json, '$.forwardingGroup'), ''),
          NULLIF(json_extract_string(raw_json, '$.route'), ''),
          NULLIF(json_extract_string(raw_json, '$.policy'), '')
        ) ELSE NULL END AS forwarding_route
      FROM all_logs
      WHERE ${filters.where} ${dashboardSummary && input.diagnostic === "severe" ? "" : "AND " + ACTIONABLE_CLASS_SQL}
    ), fingerprinted AS (
      SELECT *, CASE
        WHEN diagnostic_class IN ('dns_service_failure', 'protocol_error', 'refused')
          THEN diagnostic_class || '|' || rcode || '|' || response_type || '|' || COALESCE(upstream, '') || '|' || COALESCE(forwarding_route, '')
        WHEN diagnostic_class = 'upstream_resolution_failure' AND upstream IS NOT NULL
          THEN diagnostic_class || '|' || upstream || '|' || COALESCE(forwarding_route, '')
        ELSE diagnostic_class || '|' || lower(qname) || '|' || qtype || '|' || response_type
      END AS fingerprint
      FROM enriched
    ), sequenced AS (
      SELECT *, LAG(timestamp) OVER (PARTITION BY fingerprint ORDER BY timestamp) AS previous_at
      FROM fingerprinted
    ), clustered AS (
      SELECT *, SUM(CASE
        WHEN previous_at IS NULL OR date_diff('second', CAST(previous_at AS TIMESTAMP), CAST(timestamp AS TIMESTAMP)) > ${INCIDENT_LIMITS.clusterGapSeconds} THEN 1
        ELSE 0 END
      ) OVER (PARTITION BY fingerprint ORDER BY timestamp RANGE UNBOUNDED PRECEDING) AS cluster_id
      FROM sequenced
    )
    `;
  const countsSql = dashboardSummary ? `, incident_counts AS (
      SELECT diagnostic_class, COUNT(*) AS count,
        COUNT(DISTINCT CASE WHEN client_ip <> '' THEN client_ip END) AS clients,
        COUNT(DISTINCT CASE WHEN diagnostic_class <> 'critical_slow' AND qname <> '' THEN lower(qname) END) AS domains,
        date_diff('second', CAST(MIN(timestamp) AS TIMESTAMP), CAST(MAX(timestamp) AS TIMESTAMP)) AS span_seconds
      FROM clustered GROUP BY fingerprint, cluster_id, diagnostic_class
    ), severities AS (
      SELECT CASE
        WHEN diagnostic_class IN ('dns_service_failure', 'protocol_error') AND count >= ${INCIDENT_LIMITS.serviceCriticalCount} AND (clients >= ${INCIDENT_LIMITS.serviceCriticalClients} OR domains >= ${INCIDENT_LIMITS.serviceCriticalDomains} OR span_seconds >= ${INCIDENT_LIMITS.sustainedSeconds}) THEN 'critical'
        WHEN diagnostic_class IN ('upstream_resolution_failure', 'refused') AND count >= ${INCIDENT_LIMITS.upstreamCriticalCount} AND clients >= ${INCIDENT_LIMITS.upstreamCriticalClients} AND domains >= ${INCIDENT_LIMITS.upstreamCriticalDomains} THEN 'critical'
        WHEN diagnostic_class = 'critical_slow' AND count >= ${INCIDENT_LIMITS.slowCriticalCount} AND (clients >= ${INCIDENT_LIMITS.slowCriticalClients} OR span_seconds >= ${INCIDENT_LIMITS.sustainedSeconds}) THEN 'critical'
        WHEN diagnostic_class IN ('dns_service_failure', 'protocol_error') AND (count >= ${INCIDENT_LIMITS.serviceWarningCount} OR clients >= ${INCIDENT_LIMITS.serviceCriticalClients}) THEN 'warning'
        WHEN diagnostic_class IN ('upstream_resolution_failure', 'refused') AND (count >= ${INCIDENT_LIMITS.upstreamWarningCount} OR clients >= ${INCIDENT_LIMITS.upstreamWarningClients}) THEN 'warning'
        WHEN diagnostic_class = 'critical_slow' AND count >= ${INCIDENT_LIMITS.slowWarningCount} THEN 'warning'
        WHEN count >= ${INCIDENT_LIMITS.otherWarningCount} OR span_seconds >= ${INCIDENT_LIMITS.sustainedSeconds} THEN 'warning'
        ELSE 'info' END AS severity
      FROM incident_counts
    )
    SELECT COUNT(*) AS events,
      COUNT(*) FILTER (WHERE severity = 'critical') AS critical,
      COUNT(*) FILTER (WHERE severity = 'warning') AS warning,
      COUNT(*) FILTER (WHERE severity = 'info') AS info
    FROM severities` : `SELECT
      fingerprint, cluster_id, diagnostic_class,
      COUNT(*) AS count,
      COUNT(DISTINCT CASE WHEN client_ip <> '' THEN client_ip END) AS clients,
      COUNT(DISTINCT CASE WHEN qname <> '' THEN lower(qname) END) AS domains,
      MIN(timestamp) AS first_at,
      MAX(timestamp) AS last_at,
      date_diff('second', CAST(MIN(timestamp) AS TIMESTAMP), CAST(MAX(timestamp) AS TIMESTAMP)) AS span_seconds,
      AVG(response_rtt) AS average_rtt,
      MAX(response_rtt) AS max_rtt,
      COUNT(*) FILTER (WHERE response_type = 'Recursive') AS slow_recursive,
      COUNT(*) FILTER (WHERE response_type = 'Cached') AS slow_cached,
      arg_max(qname, timestamp) AS sample_domain,
      arg_max(qtype, timestamp) AS sample_qtype,
      arg_max(client_ip, timestamp) AS sample_client,
      arg_max(response_type, timestamp) AS sample_response_type,
      arg_max(rcode, timestamp) AS sample_rcode,
      string_agg(DISTINCT upstream, ' · ') FILTER (WHERE upstream IS NOT NULL) AS upstreams,
      COUNT(DISTINCT upstream) FILTER (WHERE upstream IS NOT NULL) AS upstream_count,
      string_agg(DISTINCT forwarding_route, ' · ') FILTER (WHERE forwarding_route IS NOT NULL) AS forwarding_routes,
      COUNT(DISTINCT forwarding_route) FILTER (WHERE forwarding_route IS NOT NULL) AS forwarding_route_count
    FROM clustered
    GROUP BY fingerprint, cluster_id, diagnostic_class
    ORDER BY last_at DESC, count DESC`;
  return { sql: clusterSql + countsSql, params: filters.params,
    plan: dashboardSummary ? { type: "incidents", clusterLength: clusterSql.length, gapSeconds: INCIDENT_LIMITS.clusterGapSeconds } : undefined };
}

async function incidentData(database, logs, input = {}, start = "", end = "") {
  const page = clampInteger(input.page, 1, 100000, 1);
  const pageSize = clampInteger(input.pageSize, 10, 200, 50);
  const { sql, params, plan } = incidentQuery(database, input, start, end);
  const dashboardSummary = !!plan;
  const rows = await logs.all(sql, params, dashboardSummary ? start : undefined, plan);
  if (dashboardSummary) {
    const row = rows[0] || {};
    return { stats: Object.fromEntries(["events", "critical", "warning", "info"].map((field) => [field, Number(row[field] || 0)])) };
  }
  const now = Date.now();
  const notes = database.prepare("SELECT note FROM client_notes WHERE client_ip = ?");
  const incidents = rows.map((row) => {
    const severity = incidentSeverity(row);
    const firstAt = String(row.first_at || "");
    const lastAt = String(row.last_at || "");
    const count = Number(row.count || 0);
    const type = String(row.diagnostic_class || "");
    const domain = String(row.sample_domain || "");
    const clients = Number(row.clients || 0);
    const domains = Number(row.domains || 0);
    const active = lastAt && now - new Date(lastAt).getTime() < 10 * 60000;
    const upstream = String(row.upstreams || "");
    const forwardingRoute = String(row.forwarding_routes || "");
    const rawFilter = {
      from: firstAt, to: lastAt, diagnostic: type,
      ...(domains === 1 && domain ? { domain } : {}),
      ...(Number(row.upstream_count || 0) === 1 && upstream ? { incidentUpstream: upstream } : {}),
      ...(Number(row.forwarding_route_count || 0) === 1 && forwardingRoute ? { incidentRoute: forwardingRoute } : {})
    };
    return {
      id: createHash("sha256").update(`${row.fingerprint}|${row.cluster_id}|${firstAt}`).digest("hex").slice(0, 16),
      type, severity, title: incidentTitle(type), cause: incidentCause(row),
      count, clients, domains, firstAt, lastAt,
      spanSeconds: Number(row.span_seconds || 0),
      status: active ? (count >= 3 ? "recurring" : "ongoing") : "stopped",
      domain, qtype: String(row.sample_qtype || ""),
      sampleClient: String(row.sample_client || ""),
      clientNote: String(notes.get(row.sample_client)?.note || ""),
      responseType: String(row.sample_response_type || ""), rcode: String(row.sample_rcode || ""),
      averageRtt: row.average_rtt === null ? null : Number(row.average_rtt),
      maxRtt: row.max_rtt === null ? null : Number(row.max_rtt),
      upstream, forwardingRoute,
      contextAvailable: Boolean(upstream || forwardingRoute), rawFilter
    };
  });
  const severityOrder = { critical: 0, warning: 1, info: 2 };
  incidents.sort((left, right) => (severityOrder[left.severity] - severityOrder[right.severity])
    || String(right.lastAt).localeCompare(String(left.lastAt)) || right.count - left.count);
  const total = incidents.length;
  const offset = (page - 1) * pageSize;
  return {
    rows: incidents.slice(offset, offset + pageSize),
    stats: {
      events: total,
      records: incidents.reduce((sum, item) => sum + item.count, 0),
      critical: incidents.filter((item) => item.severity === "critical").length,
      warning: incidents.filter((item) => item.severity === "warning").length,
      info: incidents.filter((item) => item.severity === "info").length,
      clients: new Set(incidents.map((item) => item.sampleClient).filter(Boolean)).size,
      contextEvents: incidents.filter((item) => item.contextAvailable).length
    },
    pagination: { page, pageSize, hasNext: page * pageSize < total },
    windowSeconds: 600
  };
}
const MAINTENANCE_CATEGORY_INFO = {
  upstream_resolution_failure: {
    title: "上游解析失败",
    severity: "warning",
    hint: "递归解析没有取得完整有效的最终记录"
  },
  cached_failure_response: {
    title: "失败缓存响应",
    severity: "info",
    hint: "复用了近期递归失败结果，不是新的上游故障"
  },
  dns_service_failure: {
    title: "DNS 服务异常",
    severity: "critical",
    hint: "非普通递归路径返回 ServerFailure，需要单独检查"
  },
  refused: {
    title: "请求被拒绝",
    severity: "warning",
    hint: "检查 Technitium 访问控制、递归权限和上游策略"
  },
  protocol_error: {
    title: "协议处理异常",
    severity: "critical",
    hint: "正常查询未被正确处理，检查上游响应、EDNS、DNSSEC 或转发兼容性"
  },
  client_format_error: {
    title: "客户端格式异常",
    severity: "info",
    hint: "客户端提交了无效名称，默认不计入 DNS 故障率"
  },
  critical_slow: {
    title: "严重慢查询",
    severity: "critical",
    hint: "检查上游超时重试、UDP 丢包、代理线路和出口切换"
  },
  warning_slow: {
    title: "慢查询",
    severity: "warning",
    hint: "检查上游延迟、网络拥塞、代理链路和缓存命中率"
  },
  latency_observe: {
    title: "延迟观察",
    severity: "info",
    hint: "少量出现通常无需处理，重点观察占比是否持续升高"
  },
  nxdomain: {
    title: "普通 NXDOMAIN",
    severity: "info",
    hint: "检查拼写错误、设备探测和已经失效的域名"
  },
  ptr_nxdomain: {
    title: "PTR 未命中",
    severity: "info",
    hint: "内网没有反向记录时很常见，默认不计入故障率"
  }
};

function finiteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function maintenanceMetric(row = {}) {
  const total = Number(row.total || 0);
  const originalFailureQueries = Number(row.upstream_resolution_failure ?? row.upstream_failure ?? 0);
  const cachedFailureResponses = Number(row.cached_failure_response || 0);
  const dnsServiceFailures = Number(row.dns_service_failure || 0);
  const clientFailureResponses = Number(
    row.client_failure_responses
      ?? (originalFailureQueries + cachedFailureResponses + dnsServiceFailures)
  );
  const failureIncidents = Number(row.failure_incidents ?? originalFailureQueries);
  const refused = Number(row.refused || 0);
  const protocolError = Number(row.protocol_error || 0);
  const clientFormatError = Number(row.client_format_error || 0);
  const warningSlow = Number(row.warning_slow || 0);
  const criticalSlow = Number(row.critical_slow || 0);
  const actionable = originalFailureQueries + dnsServiceFailures + refused + protocolError + warningSlow + criticalSlow;
  return {
    total,
    normal: Number(row.normal || 0),
    blocked: Number(row.blocked || 0),
    latencyObserve: Number(row.latency_observe || 0),
    nxdomain: Number(row.nxdomain || 0),
    serverFailure: originalFailureQueries,
    originalFailureQueries,
    cachedFailureResponses,
    dnsServiceFailures,
    clientFailureResponses,
    failureIncidents,
    refused,
    protocolError,
    clientFormatError,
    warningSlow,
    criticalSlow,
    actionable,
    actionableRate: total ? actionable / total : 0,
    affectedClients: Number(row.affected_clients || 0),
    affectedDomains: Number(row.affected_domains || 0),
    recursive: Number(row.recursive || 0),
    cached: Number(row.cached || 0),
    forwarded: Number(row.forwarded || 0),
    cacheHitRate: Number(row.recursive || 0) + Number(row.cached || 0) + Number(row.forwarded || 0)
      ? Number(row.cached || 0) / (Number(row.recursive || 0) + Number(row.cached || 0) + Number(row.forwarded || 0))
      : null,
    resolverFailureRate: Number(row.recursive || 0)
      ? originalFailureQueries / Number(row.recursive || 0)
      : 0,
    clientFailureResponseRate: total ? clientFailureResponses / total : 0,
    slowRecursive: Number(row.slow_recursive || 0),
    slowCached: Number(row.slow_cached || 0),
    averageRtt: finiteNumber(row.average_rtt),
    p50Rtt: finiteNumber(row.p50_rtt),
    p95Rtt: finiteNumber(row.p95_rtt),
    p99Rtt: finiteNumber(row.p99_rtt),
    recursiveP95Rtt: finiteNumber(row.recursive_p95_rtt),
    cachedP95Rtt: finiteNumber(row.cached_p95_rtt),
    maxRtt: finiteNumber(row.max_rtt),
    lastActionableAt: String(row.last_actionable_at || "")
  };
}

async function maintenanceWindowMetrics(database, logs, windows) {
  if (!windows.length) return {};
  const exclusionFilter = statisticsExclusionFilter(database);
  const values = windows.map(() => "(?, ?, ?)").join(", ");
  const windowParams = windows.flatMap((window) => [window.key, window.start.toISOString(), window.end.toISOString()]);
  const overallStart = windows.map((window) => window.start).sort((left, right) => left - right)[0].toISOString();
  const overallEnd = windows.map((window) => window.end).sort((left, right) => right - left)[0].toISOString();
  const rows = await logs.all(`
    WITH windows(window_key, window_start, window_end) AS (
      VALUES ${values}
    ),
    events AS (
      SELECT * FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
    )
    SELECT
      windows.window_key,
      COUNT(events.event_hash) AS total,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'normal') AS normal,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'blocked') AS blocked,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'latency_observe') AS latency_observe,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class IN ('nxdomain', 'ipv4_ptr_nxdomain', 'ipv6_ptr_nxdomain')) AS nxdomain,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'upstream_resolution_failure') AS upstream_resolution_failure,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'cached_failure_response') AS cached_failure_response,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'dns_service_failure') AS dns_service_failure,
      COUNT(events.event_hash) FILTER (WHERE events.rcode = 'ServerFailure') AS client_failure_responses,
      COUNT(DISTINCT CASE
        WHEN events.diagnostic_class = 'upstream_resolution_failure'
        THEN lower(events.qname) || '|' || events.qtype || '|' || events.timestamp
      END) AS failure_incidents,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'refused') AS refused,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'protocol_error') AS protocol_error,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'client_format_error') AS client_format_error,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'warning_slow') AS warning_slow,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'critical_slow') AS critical_slow,
      COUNT(DISTINCT CASE WHEN ${ACTIONABLE_CLASS_SQL} AND events.client_ip <> '' THEN events.client_ip END) AS affected_clients,
      COUNT(DISTINCT CASE WHEN ${ACTIONABLE_CLASS_SQL} AND events.qname <> '' THEN events.qname END) AS affected_domains,
      COUNT(events.event_hash) FILTER (WHERE events.response_type = 'Recursive') AS recursive,
      COUNT(events.event_hash) FILTER (WHERE events.response_type = 'Cached') AS cached,
      COUNT(events.event_hash) FILTER (WHERE events.response_type = 'Forwarded') AS forwarded,
      COUNT(events.event_hash) FILTER (WHERE events.response_type = 'Recursive' AND events.rcode = 'NoError' AND events.response_rtt >= 500) AS slow_recursive,
      COUNT(events.event_hash) FILTER (WHERE events.response_type = 'Cached' AND events.rcode = 'NoError' AND events.response_rtt >= 500) AS slow_cached,
      AVG(events.response_rtt) FILTER (WHERE events.response_type <> 'Blocked' AND events.rcode = 'NoError') AS average_rtt,
      approx_quantile(events.response_rtt, 0.50) FILTER (WHERE events.response_type <> 'Blocked' AND events.rcode = 'NoError') AS p50_rtt,
      approx_quantile(events.response_rtt, 0.95) FILTER (WHERE events.response_type <> 'Blocked' AND events.rcode = 'NoError') AS p95_rtt,
      approx_quantile(events.response_rtt, 0.99) FILTER (WHERE events.response_type <> 'Blocked' AND events.rcode = 'NoError') AS p99_rtt,
      approx_quantile(events.response_rtt, 0.95) FILTER (WHERE events.response_type = 'Recursive' AND events.rcode = 'NoError') AS recursive_p95_rtt,
      approx_quantile(events.response_rtt, 0.95) FILTER (WHERE events.response_type = 'Cached' AND events.rcode = 'NoError') AS cached_p95_rtt,
      MAX(events.response_rtt) FILTER (WHERE events.response_type <> 'Blocked') AS max_rtt,
      MAX(events.timestamp) FILTER (WHERE ${ACTIONABLE_CLASS_SQL}) AS last_actionable_at
    FROM windows
    LEFT JOIN events
      ON events.timestamp >= windows.window_start AND events.timestamp < windows.window_end
    GROUP BY windows.window_key
    ORDER BY windows.window_key
  `, [...windowParams, overallStart, overallEnd, ...exclusionFilter.params]);
  return Object.fromEntries(rows.map((row) => [String(row.window_key), maintenanceMetric(row)]));
}

function alignedFiveMinute(date) {
  const aligned = new Date(date);
  aligned.setUTCSeconds(0, 0);
  aligned.setUTCMinutes(aligned.getUTCMinutes() - (aligned.getUTCMinutes() % 5));
  return aligned;
}

function median(values) {
  const usable = values.map(Number).filter(Number.isFinite).sort((left, right) => left - right);
  if (!usable.length) return null;
  const middle = Math.floor(usable.length / 2);
  return usable.length % 2 ? usable[middle] : (usable[middle - 1] + usable[middle]) / 2;
}

async function maintenanceBaselineP95Rows(logs, windows) {
  if (!windows.length) return [];
  const selects = windows.map(() => `
    SELECT ? AS window_key,
      approx_quantile(response_rtt, 0.95) AS p95_rtt
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ?
      AND response_type <> 'Blocked' AND rcode = 'NoError'
  `).join(" UNION ALL ");
  const params = windows.flatMap((window) => [window.key, window.start.toISOString(), window.end.toISOString()]);
  return logs.all(selects, params);
}

async function maintenanceBaselineData(database, logs, now = new Date()) {
  const alignedEnd = alignedFiveMinute(now);
  const windows = Array.from({ length: 7 }, (_, index) => {
    const end = new Date(alignedEnd.getTime() - (index + 1) * 86400000);
    return { key: `day-${index + 1}`, start: new Date(end.getTime() - 15 * 60000), end };
  });
  const baselineGaps = collectionGapSummary(
    database,
    windows.at(-1).start,
    windows[0].end,
    { includeSilence: false }
  );
  const exclusionFilter = statisticsExclusionFilter(database);
  let metrics;
  if (!exclusionFilter.ruleCount) {
    const values = windows.map(() => "(?, ?, ?)").join(", ");
    const params = windows.flatMap((window) => [window.key, window.start.toISOString(), window.end.toISOString()]);
    const [rows, p95Rows] = await Promise.all([logs.all(`
      WITH windows(window_key, window_start, window_end) AS (
        VALUES ${values}
      )
      SELECT
        windows.window_key,
        COALESCE(SUM(rollups.total), 0) AS total,
        COALESCE(SUM(rollups.normal), 0) AS normal,
        COALESCE(SUM(rollups.blocked), 0) AS blocked,
        COALESCE(SUM(rollups.latency_observe), 0) AS latency_observe,
        COALESCE(SUM(rollups.nxdomain), 0) AS nxdomain,
        COALESCE(SUM(rollups.upstream_resolution_failure), 0) AS upstream_resolution_failure,
        COALESCE(SUM(rollups.cached_failure_response), 0) AS cached_failure_response,
        COALESCE(SUM(rollups.dns_service_failure), 0) AS dns_service_failure,
        COALESCE(SUM(rollups.upstream_resolution_failure + rollups.cached_failure_response + rollups.dns_service_failure), 0) AS client_failure_responses,
        COALESCE(SUM(rollups.upstream_resolution_failure), 0) AS failure_incidents,
        COALESCE(SUM(rollups.refused), 0) AS refused,
        COALESCE(SUM(rollups.protocol_error), 0) AS protocol_error,
        COALESCE(SUM(rollups.client_format_error), 0) AS client_format_error,
        COALESCE(SUM(rollups.warning_slow), 0) AS warning_slow,
        COALESCE(SUM(rollups.critical_slow), 0) AS critical_slow,
        COALESCE(SUM(rollups.recursive), 0) AS recursive,
        COALESCE(SUM(rollups.cached), 0) AS cached,
        COALESCE(SUM(rollups.forwarded), 0) AS forwarded,
        COALESCE(SUM(rollups.slow_recursive), 0) AS slow_recursive,
        COALESCE(SUM(rollups.slow_cached), 0) AS slow_cached,
        MAX(rollups.max_rtt) AS max_rtt
      FROM windows
      LEFT JOIN diagnostic_rollups_5m rollups
        ON rollups.bucket_start >= windows.window_start AND rollups.bucket_start < windows.window_end
      GROUP BY windows.window_key
      ORDER BY windows.window_key
    `, params), maintenanceBaselineP95Rows(logs, windows)]);
    const p95ByWindow = new Map(p95Rows.map((row) => [String(row.window_key), row.p95_rtt]));
    metrics = Object.fromEntries(rows.map((row) => [
      String(row.window_key),
      maintenanceMetric({ ...row, p95_rtt: p95ByWindow.get(String(row.window_key)) ?? null })
    ]));
  } else {
    metrics = await maintenanceWindowMetrics(database, logs, windows);
  }
  const completeWindows = windows.filter((window) =>
    gapSecondsInRange(baselineGaps.intervals, window.start, window.end) === 0
  );
  const samples = completeWindows.map((window) => metrics[window.key] || maintenanceMetric());
  return {
    sampleCount: samples.filter((item) => item.total > 0).length,
    gapSamplesSkipped: windows.length - completeWindows.length,
    actionableRate: median(samples.filter((item) => item.total > 0).map((item) => item.actionableRate)),
    p95Rtt: median(samples.map((item) => item.p95Rtt).filter((value) => value !== null)),
    total: median(samples.filter((item) => item.total > 0).map((item) => item.total)),
    source: exclusionFilter.ruleCount ? "raw-filtered" : "five-minute-rollup+raw-p95"
  };
}

async function clientFormatAssessment(database, logs, now = new Date()) {
  const start15 = new Date(now.getTime() - 15 * 60000).toISOString();
  const start5 = new Date(now.getTime() - 5 * 60000).toISOString();
  const end = now.toISOString();
  const exclusionFilter = statisticsExclusionFilter(database);
  const rows = await logs.all(`
    WITH scoped AS (
      SELECT * FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
    )
    SELECT
      client_ip,
      COUNT(*) AS client_total,
      COUNT(*) FILTER (WHERE diagnostic_class = 'client_format_error') AS format_count,
      COUNT(*) FILTER (
        WHERE diagnostic_class = 'client_format_error' AND timestamp >= ?
      ) AS recent5_count,
      COUNT(DISTINCT CASE
        WHEN diagnostic_class = 'client_format_error' THEN
          substr(timestamp, 1, 14)
          || lpad(CAST(FLOOR(CAST(substr(timestamp, 15, 2) AS INTEGER) / 5) * 5 AS INTEGER)::VARCHAR, 2, '0')
      END) AS active_buckets,
      COUNT(DISTINCT CASE
        WHEN diagnostic_class = 'client_format_error' AND qname <> '' THEN qname
      END) AS domains,
      MAX(timestamp) FILTER (WHERE diagnostic_class = 'client_format_error') AS last_at
    FROM scoped
    WHERE client_ip <> ''
    GROUP BY client_ip
    HAVING COUNT(*) FILTER (WHERE diagnostic_class = 'client_format_error') > 0
  `, [start15, end, ...exclusionFilter.params, start5]);
  const evaluated = rows.map((row) => {
    const count = Number(row.format_count || 0);
    const total = Number(row.client_total || 0);
    const rate = total ? count / total : 0;
    const activeBuckets = Number(row.active_buckets || 0);
    const highCount = count >= 20;
    const highRate = count >= 5 && rate >= 0.01;
    const continuous = count >= 3 && activeBuckets >= 3;
    return {
      clientIp: String(row.client_ip || ""),
      count,
      total,
      rate,
      recent5Count: Number(row.recent5_count || 0),
      activeBuckets,
      domains: Number(row.domains || 0),
      lastAt: String(row.last_at || ""),
      triggered: highCount || highRate || continuous,
      reason: highCount ? "count" : highRate ? "rate" : continuous ? "continuous" : ""
    };
  });
  const clients = evaluated.filter((item) => item.triggered);
  return {
    active: clients.length > 0,
    count: clients.reduce((sum, item) => sum + item.count, 0),
    recent5Count: clients.reduce((sum, item) => sum + item.recent5Count, 0),
    clients: clients.length,
    domains: clients.reduce((sum, item) => sum + item.domains, 0),
    lastAt: clients.map((item) => item.lastAt).sort().at(-1) || "",
    samples: evaluated.reduce((sum, item) => sum + item.count, 0),
    affected: clients.slice(0, 10)
  };
}

async function maintenanceCurrentData(database, logs, now = new Date()) {
  const windows = [
    { key: "current5", start: new Date(now.getTime() - 5 * 60000), end: now },
    { key: "current15", start: new Date(now.getTime() - 15 * 60000), end: now },
    { key: "previous15", start: new Date(now.getTime() - 30 * 60000), end: new Date(now.getTime() - 15 * 60000) },
    { key: "current1h", start: new Date(now.getTime() - 60 * 60000), end: now }
  ];
  const metrics = await maintenanceWindowMetrics(database, logs, windows);
  const clientFormatAlert = await clientFormatAssessment(database, logs, now);
  for (const key of ["current5", "current15", "previous15", "current1h"]) {
    const metric = metrics[key];
    if (!metric) continue;
    const formatCount = clientFormatAlert.active
      ? key === "current5"
        ? clientFormatAlert.recent5Count
        : key === "current15" || key === "current1h"
          ? clientFormatAlert.count
          : 0
      : 0;
    metric.clientFormatAttention = formatCount;
    metric.attention = metric.actionable + formatCount;
    metric.attentionRate = metric.total ? metric.attention / metric.total : 0;
    metric.attentionAffectedClients = formatCount
      ? Math.max(metric.affectedClients, clientFormatAlert.clients)
      : metric.affectedClients;
    metric.attentionAffectedDomains = formatCount
      ? Math.max(metric.affectedDomains, clientFormatAlert.domains)
      : metric.affectedDomains;
    metric.lastAttentionAt = formatCount && clientFormatAlert.lastAt > metric.lastActionableAt
      ? clientFormatAlert.lastAt
      : metric.lastActionableAt;
  }
  return {
    generatedAt: now.toISOString(),
    current5: metrics.current5 || maintenanceMetric(),
    current15: metrics.current15 || maintenanceMetric(),
    previous15: metrics.previous15 || maintenanceMetric(),
    current1h: metrics.current1h || maintenanceMetric(),
    clientFormatAlert
  };
}

function parseIncidentSignal(rawJson, row) {
  let raw;
  try {
    raw = JSON.parse(String(rawJson || "{}"));
  } catch {
    raw = {};
  }
  const answers = Array.isArray(raw.answers) ? raw.answers : [];
  const cname = answers.find((answer) =>
    String(firstDefined(answer.recordType, answer.type)).toUpperCase() === "CNAME"
  );
  const cnameTarget = String(firstDefined(cname?.recordData, cname?.data, cname?.rData, cname?.value));
  const finalTypes = new Set(
    answers.map((answer) => String(firstDefined(answer.recordType, answer.type)).toUpperCase())
  );
  const requestedType = String(row.qtype || "").toUpperCase();
  const cnameFailure = row.diagnostic_class === "upstream_resolution_failure"
    && ["A", "AAAA"].includes(requestedType)
    && cnameTarget
    && !finalTypes.has(requestedType);
  return { cnameFailure, cnameTarget };
}

function incidentPresentation(row, now) {
  const signal = parseIncidentSignal(row.raw_json, row);
  const firstAt = String(row.first_at || "");
  const lastAt = String(row.last_at || "");
  const recoveredAt = String(row.recovered_at || "");
  const lastAge = lastAt ? Math.max(0, now.getTime() - new Date(lastAt).getTime()) : Infinity;
  const span = firstAt && lastAt ? Math.max(0, new Date(lastAt).getTime() - new Date(firstAt).getTime()) : 0;
  const recovered = Boolean(recoveredAt) || lastAge >= 10 * 60000;
  const recoveryType = recoveredAt ? "confirmed" : recovered ? "quiet" : "";
  const recurring = Number(row.count || 0) >= 3 && span >= 15 * 60000;
  const info = MAINTENANCE_CATEGORY_INFO[row.diagnostic_class] || {
    title: "DNS 异常", severity: "warning", hint: "查看关联日志确认影响范围"
  };
  let title = info.title;
  let cause = info.hint;
  if (signal.cnameFailure) {
    title = "CNAME 后续解析失败";
    cause = `已取得 CNAME，但未取得 ${signal.cnameTarget} 的最终 ${row.qtype || "地址"} 记录`;
  } else if (row.diagnostic_class === "upstream_resolution_failure" && Number(row.clients || 0) >= 3) {
    cause = "多个客户端同时受影响，更偏向域名权威 DNS、上游 DNS 或公共出口";
  } else if (row.diagnostic_class === "warning_slow" || row.diagnostic_class === "critical_slow") {
    cause = Number(row.slow_recursive || 0) > Number(row.slow_cached || 0)
      ? "慢查询以递归请求为主，更偏向上游 DNS、分流或公网线路"
      : "缓存查询也出现延迟，建议同时检查 Technitium 主机负载";
  }
  return {
    id: createHash("sha256").update(`${row.diagnostic_class}|${row.qname}|${row.qtype}|${firstAt}`).digest("hex").slice(0, 16),
    type: String(row.diagnostic_class || ""),
    severity: info.severity,
    title,
    cause,
    domain: String(row.qname || ""),
    cnameTarget: signal.cnameTarget,
    count: Number(row.count || 0),
    clients: Number(row.clients || 0),
    firstAt,
    lastAt,
    recoveredAt,
    recoveryType,
    status: recovered ? "recovered" : recurring ? "recurring" : "ongoing",
    maxRtt: finiteNumber(row.max_rtt),
    averageRtt: finiteNumber(row.average_rtt),
    sampleClient: String(row.sample_client || ""),
    from: firstAt,
    to: recoveredAt || lastAt
  };
}

async function maintenanceHistoryData(database, logs, rangeKey, customStart, customEnd, now = new Date()) {
  const window = dashboardWindow(rangeKey, customStart, customEnd);
  const start = window.startDate.toISOString();
  const end = window.endDate.toISOString();
  const gapSummary = collectionGapSummary(database, start, end);
  const trendBuckets = window.trendBuckets;
  const trendStart = trendBuckets[0].start.toISOString();
  const trendGapSummary = trendStart === start ? gapSummary : collectionGapSummary(database, trendStart, end);
  const exclusionFilter = statisticsExclusionFilter(database);
  const params = [start, end, ...exclusionFilter.params];
  const groupedRows = await logs.all(`
    SELECT
      diagnostic_class,
      COUNT(*) AS total,
      COUNT(DISTINCT CASE WHEN client_ip <> '' THEN client_ip END) AS clients,
      COUNT(DISTINCT CASE WHEN qname <> '' THEN qname END) AS domains,
      COUNT(DISTINCT CASE
        WHEN diagnostic_class = 'upstream_resolution_failure'
        THEN lower(qname) || '|' || qtype || '|' || timestamp
      END) AS failure_incidents,
      COUNT(DISTINCT CASE
        WHEN ${ACTIONABLE_CLASS_SQL} AND client_ip <> '' THEN client_ip
      END) AS affected_clients,
      COUNT(DISTINCT CASE
        WHEN ${ACTIONABLE_CLASS_SQL} AND qname <> '' THEN qname
      END) AS affected_domains,
      MAX(timestamp) AS last_at,
      COUNT(*) FILTER (WHERE response_type = 'Recursive') AS recursive,
      COUNT(*) FILTER (WHERE response_type = 'Cached') AS cached,
      COUNT(*) FILTER (WHERE response_type = 'Forwarded') AS forwarded,
      MIN(timestamp) AS first_at,
      AVG(response_rtt) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError') AS average_rtt,
      approx_quantile(response_rtt, 0.50) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError') AS p50_rtt,
      approx_quantile(response_rtt, 0.95) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError') AS p95_rtt,
      approx_quantile(response_rtt, 0.99) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError') AS p99_rtt,
      approx_quantile(response_rtt, 0.95) FILTER (WHERE response_type = 'Recursive' AND rcode = 'NoError') AS recursive_p95_rtt,
      approx_quantile(response_rtt, 0.95) FILTER (WHERE response_type = 'Cached' AND rcode = 'NoError') AS cached_p95_rtt,
      MAX(response_rtt) FILTER (WHERE response_type <> 'Blocked') AS max_rtt
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
    GROUP BY GROUPING SETS ((diagnostic_class), ())
  `, params);
  const overallRow = groupedRows.find((row) => row.diagnostic_class === null) || {};
  const categoryRows = new Map(groupedRows
    .filter((row) => row.diagnostic_class !== null)
    .map((row) => [String(row.diagnostic_class), row]));
  const category = (type) => categoryRows.get(type) || {};
  const categoryItem = (type, countOverride = null, clientsOverride = null, domainsOverride = null) => {
    const row = category(type);
    const count = countOverride === null ? Number(row.total || 0) : countOverride;
    return {
      type,
      ...MAINTENANCE_CATEGORY_INFO[type],
      count,
      rate: Number(overallRow.total || 0) ? count / Number(overallRow.total) : 0,
      clients: clientsOverride === null ? Number(row.clients || 0) : clientsOverride,
      domains: domainsOverride === null ? Number(row.domains || 0) : domainsOverride,
      lastAt: String(row.last_at || "")
    };
  };
  const ptrRows = [category("ipv4_ptr_nxdomain"), category("ipv6_ptr_nxdomain")];
  const issues = ["upstream_resolution_failure", "dns_service_failure", "refused", "protocol_error", "critical_slow", "warning_slow"]
    .map((type) => categoryItem(type))
    .filter((item) => item.count > 0);
  const upstreamIssue = issues.find((item) => item.type === "upstream_resolution_failure");
  if (upstreamIssue) {
    upstreamIssue.originalFailureQueries = upstreamIssue.count;
    upstreamIssue.failureIncidents = Number(category("upstream_resolution_failure").failure_incidents || 0);
    upstreamIssue.cachedFailureResponses = Number(category("cached_failure_response").total || 0);
    upstreamIssue.clientFailureResponses = upstreamIssue.count
      + upstreamIssue.cachedFailureResponses
      + Number(category("dns_service_failure").total || 0);
  }
  const observations = [
    categoryItem("cached_failure_response"),
    categoryItem("client_format_error"),
    categoryItem("latency_observe"),
    categoryItem("nxdomain"),
    categoryItem(
      "ptr_nxdomain",
      ptrRows.reduce((sum, row) => sum + Number(row.total || 0), 0),
      Math.max(...ptrRows.map((row) => Number(row.clients || 0)), 0),
      Math.max(...ptrRows.map((row) => Number(row.domains || 0)), 0)
    )
  ].filter((item) => item.count > 0);

  const bucketValues = trendBuckets.map(() => "(?, ?, ?)").join(", ");
  const bucketParams = trendBuckets.flatMap((bucket, index) => [index, bucket.start.toISOString(), bucket.end.toISOString()]);
  const trendRows = await logs.all(`
    WITH buckets(bucket, bucket_start, bucket_end) AS (
      VALUES ${bucketValues}
    ),
    events AS (
      SELECT * FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
    )
    SELECT
      buckets.bucket,
      COUNT(events.event_hash) AS total,
      COUNT(events.event_hash) FILTER (WHERE ${ACTIONABLE_CLASS_SQL}) AS actionable,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'upstream_resolution_failure') AS upstream_resolution_failure,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'cached_failure_response') AS cached_failure_response,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'warning_slow') AS warning_slow,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class = 'critical_slow') AS critical_slow,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class IN (
        'upstream_resolution_failure', 'dns_service_failure', 'refused', 'protocol_error'
      )) AS error_count,
      COUNT(events.event_hash) FILTER (WHERE events.diagnostic_class IN ('warning_slow', 'critical_slow')) AS slow
    FROM buckets
    LEFT JOIN events
      ON events.timestamp >= buckets.bucket_start AND events.timestamp < buckets.bucket_end
    GROUP BY buckets.bucket
    ORDER BY buckets.bucket
  `, [...bucketParams, trendStart, end, ...exclusionFilter.params]);
  const trendMap = new Map(trendRows.map((row) => [Number(row.bucket), row]));
  const trend = trendBuckets.map((bucket, index) => {
    const row = trendMap.get(index) || {};
    const total = Number(row.total || 0);
    const actionable = Number(row.actionable || 0);
    return {
      start: bucket.start.toISOString(),
      end: bucket.end.toISOString(),
      label: bucket.label,
      total,
      actionable,
      actionableRate: total ? actionable / total : 0,
      serverFailure: Number(row.upstream_resolution_failure || 0),
      originalFailureQueries: Number(row.upstream_resolution_failure || 0),
      cachedFailureResponses: Number(row.cached_failure_response || 0),
      warningSlow: Number(row.warning_slow || 0),
      criticalSlow: Number(row.critical_slow || 0),
      errorCount: Number(row.error_count || 0),
      slow: Number(row.slow || 0),
      gapSeconds: gapSecondsInRange(trendGapSummary.intervals, bucket.start, bucket.end)
    };
  });

  const incidentStart = new Date(Math.max(window.startDate.getTime(), now.getTime() - 24 * 60 * 60000)).toISOString();
  const incidentRows = await logs.all(`
    WITH scoped AS (
      SELECT * FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
    ),
    incidents AS (
      SELECT
        diagnostic_class,
        qname,
        qtype,
        COUNT(*) AS count,
        COUNT(DISTINCT CASE WHEN client_ip <> '' THEN client_ip END) AS clients,
        MIN(timestamp) AS first_at,
        MAX(timestamp) AS last_at,
        AVG(response_rtt) AS average_rtt,
        MAX(response_rtt) AS max_rtt,
        COUNT(*) FILTER (WHERE response_type = 'Recursive') AS slow_recursive,
        COUNT(*) FILTER (WHERE response_type = 'Cached') AS slow_cached,
        arg_max(client_ip, timestamp) AS sample_client,
        arg_max(raw_json, timestamp) AS raw_json
      FROM scoped
      WHERE ${ACTIONABLE_CLASS_SQL}
      GROUP BY diagnostic_class, qname, qtype
      ORDER BY last_at DESC, count DESC
      LIMIT 20
    )
    SELECT incidents.*,
      (
        SELECT MAX(success.timestamp)
        FROM scoped success
        WHERE success.qname = incidents.qname
          AND success.timestamp > incidents.last_at
          AND success.rcode = 'NoError'
          AND success.response_type <> 'Blocked'
      ) AS recovered_at
    FROM incidents
    ORDER BY last_at DESC, count DESC
  `, [incidentStart, end, ...exclusionFilter.params]);
  const noteForClient = database.prepare("SELECT note FROM client_notes WHERE client_ip = ?");
  const incidents = incidentRows.map((row) => ({
    ...incidentPresentation(row, now),
    clientNote: String(noteForClient.get(row.sample_client)?.note || "")
  }));

  const summaryMetric = maintenanceMetric({
    ...overallRow,
    normal: Number(category("normal").total || 0),
    blocked: Number(category("blocked").total || 0),
    upstream_resolution_failure: Number(category("upstream_resolution_failure").total || 0),
    cached_failure_response: Number(category("cached_failure_response").total || 0),
    dns_service_failure: Number(category("dns_service_failure").total || 0),
    client_failure_responses: Number(category("upstream_resolution_failure").total || 0)
      + Number(category("cached_failure_response").total || 0)
      + Number(category("dns_service_failure").total || 0),
    failure_incidents: Number(overallRow.failure_incidents || 0),
    refused: Number(category("refused").total || 0),
    protocol_error: Number(category("protocol_error").total || 0),
    client_format_error: Number(category("client_format_error").total || 0),
    warning_slow: Number(category("warning_slow").total || 0),
    critical_slow: Number(category("critical_slow").total || 0),
    latency_observe: Number(category("latency_observe").total || 0),
    nxdomain: Number(category("nxdomain").total || 0)
      + ptrRows.reduce((sum, row) => sum + Number(row.total || 0), 0),
    affected_clients: Number(overallRow.affected_clients || 0),
    affected_domains: Number(overallRow.affected_domains || 0)
  });
  return {
    range: {
      key: window.key,
      label: window.label,
      start,
      end,
      trendStart,
      dataStart: String(overallRow.first_at || ""),
      bucketUnit: window.bucketUnit
    },
    summary: summaryMetric,
    issues,
    observations,
    trend,
    incidents,
    incidentRange: { start: incidentStart, end },
    exclusionRules: exclusionFilter.ruleCount,
    completeness: publicGapSummary(gapSummary)
  };
}

function buildCurrentHealth(current, baseline, completeness = {}) {
  const current15 = current.current15;
  const current5 = current.current5;
  const previous15 = current.previous15;
  const comparisonIncomplete = Number(completeness.current?.gapCount || 0) > 0
    || Number(completeness.previous?.gapCount || 0) > 0;
  const reference = current15.total >= 100 ? current15 : current.current1h;
  const sampleWindow = current15.total >= 100 ? "15m" : "1h";
  const formatOnly = Boolean(
    current.clientFormatAlert?.active
    && current15.actionable === 0
    && Number(current15.clientFormatAttention || 0) > 0
  );
  const broadImpact = Number(current15.attentionAffectedClients ?? current15.affectedClients) >= 3
    && Number(current15.attentionAffectedDomains ?? current15.affectedDomains) >= 5;
  const serviceBroadImpact = current15.affectedClients >= 3 && current15.affectedDomains >= 5;
  let serviceStatus = "healthy";
  if (
    reference.actionable >= 20
    && reference.actionableRate >= 0.05
    && serviceBroadImpact
  ) serviceStatus = "critical";
  else if (
    reference.actionable >= 5
    && (reference.actionableRate >= 0.01 || current15.affectedDomains >= 3)
  ) serviceStatus = "warning";
  else if (reference.actionable > 0) serviceStatus = "observe";
  let status = serviceStatus;
  if (status === "healthy" && Number(current15.clientFormatAttention || 0) > 0) status = "observe";
  const rateDelta = current15.actionableRate - previous15.actionableRate;
  const comparisonThreshold = Math.max(0.001, previous15.actionableRate * 0.25);
  const trend = Number(current5.attention || current5.actionable) === 0
    && Number(current15.attention || current15.actionable) > 0
    ? "recovered"
    : rateDelta > comparisonThreshold
      ? "rising"
      : rateDelta < -comparisonThreshold
        ? "falling"
        : "stable";
  let title = "当前未发现明显故障";
  let conclusion = "最近 15 分钟没有持续的需处理请求";
  if (formatOnly) {
    title = trend === "recovered"
      ? "检测到客户端格式异常，当前已停止"
      : "检测到客户端格式异常";
    conclusion = `DNS 服务正常；异常请求集中在 ${current.clientFormatAlert.clients} 个客户端、${current.clientFormatAlert.domains} 个域名`;
  } else if (status === "observe") {
    title = trend === "recovered" ? "发现偶发异常，当前已停止" : "发现少量需要观察的请求";
    conclusion = broadImpact
      ? "异常影响多个客户端和域名，建议继续观察最近 5 分钟变化"
      : current15.affectedDomains <= 1
        ? "影响主要集中在单个域名，暂不视为 DNS 整体故障"
        : current15.affectedClients <= 1
          ? "影响主要集中在单个客户端，优先检查对应设备"
          : "影响范围有限，尚未达到持续故障条件";
  } else if (status === "warning") {
    title = "DNS 异常正在持续";
    conclusion = broadImpact
      ? "多个客户端和域名同时受影响，优先检查上游 DNS、分流和公网出口"
      : "异常重复出现，建议查看当前事件和关联日志";
  } else if (status === "critical") {
    title = "DNS 出现广泛异常";
    conclusion = "异常率、数量和影响范围同时达到严重条件，请立即检查上游 DNS 与网络出口";
  }
  if (comparisonIncomplete) {
    status = "incomplete";
    serviceStatus = "incomplete";
    title = "当前对比数据不完整";
    conclusion = "最近对比时段包含查询台停机缺口，暂不生成升降或故障结论";
  }
  return {
    status,
    serviceStatus,
    cause: formatOnly ? "client_format_error" : status,
    formatOnly,
    title,
    conclusion,
    sampleWindow,
    sampleSufficient: current15.total >= 100,
    trend: comparisonIncomplete ? "incomplete" : trend,
    comparable: !comparisonIncomplete,
    rateDelta: comparisonIncomplete ? null : rateDelta,
    p95Delta: !comparisonIncomplete && current15.p95Rtt !== null && previous15.p95Rtt !== null
      ? current15.p95Rtt - previous15.p95Rtt
      : null,
    baselineRate: baseline.actionableRate,
    baselineP95Rtt: baseline.p95Rtt,
    baselineSamples: baseline.sampleCount,
    baselineGapSamples: baseline.gapSamplesSkipped,
    windowMinutes: 15
  };
}

async function homepageMetricsData(database, logs, now = new Date()) {
  const end = now.toISOString();
  const start = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const exclusionFilter = statisticsExclusionFilter(database);
  const row = await logs.get(`
    SELECT
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'blocked' THEN 1 ELSE 0 END), 0) AS blocked,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'upstream_resolution_failure' THEN 1 ELSE 0 END), 0) AS original_failure_queries,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'cached_failure_response' THEN 1 ELSE 0 END), 0) AS cached_failure_responses,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'dns_service_failure' THEN 1 ELSE 0 END), 0) AS dns_service_failures,
      COALESCE(SUM(CASE WHEN rcode = 'ServerFailure' THEN 1 ELSE 0 END), 0) AS client_failure_responses,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'refused' THEN 1 ELSE 0 END), 0) AS refused,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'protocol_error' THEN 1 ELSE 0 END), 0) AS protocol_error,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'client_format_error' THEN 1 ELSE 0 END), 0) AS client_format_error,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'warning_slow' THEN 1 ELSE 0 END), 0) AS performance_slow,
      COALESCE(SUM(CASE WHEN diagnostic_class = 'critical_slow' THEN 1 ELSE 0 END), 0) AS critical_slow,
      COALESCE(SUM(CASE WHEN response_type = 'Recursive' THEN 1 ELSE 0 END), 0) AS recursive_queries,
      COALESCE(SUM(CASE WHEN response_type = 'Cached' THEN 1 ELSE 0 END), 0) AS cached_queries,
      COALESCE(SUM(CASE WHEN response_type = 'Forwarded' THEN 1 ELSE 0 END), 0) AS forwarded_queries,
      COALESCE(SUM(CASE WHEN response_type = 'Authoritative' THEN 1 ELSE 0 END), 0) AS authoritative_queries,
      AVG(response_rtt) AS average_rtt
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
  `, [start, end, ...exclusionFilter.params]);
  const total = Number(row?.total || 0);
  const blocked = Number(row?.blocked || 0);
  const actualQueries = Math.max(0, total - blocked);
  const originalFailureQueries = Number(row?.original_failure_queries || 0);
  const cachedFailureResponses = Number(row?.cached_failure_responses || 0);
  const dnsServiceFailures = Number(row?.dns_service_failures || 0);
  const clientFailureResponses = Number(row?.client_failure_responses || 0);
  const performanceSlow = Number(row?.performance_slow || 0);
  const clientFormatError = Number(row?.client_format_error || 0);
  const recursiveQueries = Number(row?.recursive_queries || 0);
  const cachedQueries = Number(row?.cached_queries || 0);
  const forwardedQueries = Number(row?.forwarded_queries || 0);
  const cacheEligibleQueries = recursiveQueries + cachedQueries + forwardedQueries;
  const cacheHitRate = cacheEligibleQueries ? cachedQueries / cacheEligibleQueries : null;
  const severe = originalFailureQueries
    + dnsServiceFailures
    + Number(row?.refused || 0)
    + Number(row?.protocol_error || 0)
    + Number(row?.critical_slow || 0);
  const validQueries = Math.max(0, actualQueries - clientFormatError);
  const failedValidQueries = Math.min(
    validQueries,
    clientFailureResponses + Number(row?.refused || 0) + Number(row?.protocol_error || 0)
  );
  const healthyCompleted = Math.max(0, validQueries - failedValidQueries);
  return {
    range: { key: "24h", start, end },
    metrics: {
      total,
      blocked,
      actualQueries,
      validQueries,
      requestValidRate: actualQueries ? validQueries / actualQueries : null,
      healthyCompleted,
      healthyRate: validQueries ? healthyCompleted / validQueries : null,
      dnsHealthyCompleted: healthyCompleted,
      dnsHealthyRate: validQueries ? healthyCompleted / validQueries : null,
      originalFailureQueries,
      cachedFailureResponses,
      dnsServiceFailures,
      clientFailureResponses,
      performanceSlow,
      cacheHitRate,
      cacheHitPercent: cacheHitRate === null ? null : cacheHitRate * 100,
      cacheHitQueries: cachedQueries,
      cacheEligibleQueries,
      recursiveQueries,
      forwardedQueries,
      averageRtt: row?.average_rtt === null ? null : Number(row.average_rtt)
    },
    completeness: publicGapSummary(collectionGapSummary(database, start, end))
  };
}

async function diagnosticAnalysisData(database, logs, diagnostic, startInput, endInput) {
  if (!["latency_observe", "severe"].includes(diagnostic)) {
    throw Object.assign(new Error("不支持的分析分类"), { statusCode: 400 });
  }
  const startDate = new Date(String(startInput || ""));
  const endDate = new Date(String(endInput || ""));
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
    throw Object.assign(new Error("分析时间范围无效"), { statusCode: 400 });
  }
  const durationHours = (endDate.getTime() - startDate.getTime()) / 3600000;
  if (durationHours > 24 * 32) {
    throw Object.assign(new Error("单次分析范围不能超过 32 天"), { statusCode: 400 });
  }
  const start = startDate.toISOString();
  const end = endDate.toISOString();
  const exclusionFilter = statisticsExclusionFilter(database);
  const diagnosticClause = DIAGNOSTIC_INDEX_CLAUSES[diagnostic];
  const where = `timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where} AND (${diagnosticClause})`;
  const params = [start, end, ...exclusionFilter.params];
  const bucketExpression = durationHours <= 2
    ? `substr(timestamp, 1, 14)
       || lpad(CAST(FLOOR(CAST(substr(timestamp, 15, 2) AS INTEGER) / 5) * 5 AS INTEGER)::VARCHAR, 2, '0')
       || ':00.000Z'`
    : durationHours <= 48
      ? `substr(timestamp, 1, 13) || ':00:00.000Z'`
      : `substr(timestamp, 1, 10) || 'T00:00:00.000Z'`;
  const peakBucketMilliseconds = durationHours <= 2
    ? 5 * 60 * 1000
    : durationHours <= 48
      ? 60 * 60 * 1000
      : 24 * 60 * 60 * 1000;
  const [summary, breakdownRows, responseTypeRows, topClientRows, topDomainRows, peakRows] = await Promise.all([
    logs.get(`
      SELECT
        COUNT(*) AS total,
        COUNT(DISTINCT CASE WHEN client_ip <> '' THEN client_ip END) AS clients,
        COUNT(DISTINCT CASE WHEN qname <> '' THEN qname END) AS domains,
        AVG(response_rtt) AS average_rtt,
        approx_quantile(response_rtt, 0.50) AS p50_rtt,
        approx_quantile(response_rtt, 0.95) AS p95_rtt,
        MAX(response_rtt) AS max_rtt,
        COUNT(*) FILTER (WHERE response_rtt >= 100 AND response_rtt < 200) AS ms_100_200,
        COUNT(*) FILTER (WHERE response_rtt >= 200 AND response_rtt < 300) AS ms_200_300,
        COUNT(*) FILTER (WHERE response_rtt >= 300 AND response_rtt < 400) AS ms_300_400,
        COUNT(*) FILTER (WHERE response_rtt >= 400 AND response_rtt < 500) AS ms_400_500
      FROM all_logs WHERE ${where}
    `, params),
    logs.all(`
      SELECT diagnostic_class AS value, COUNT(*) AS count
      FROM all_logs WHERE ${where}
      GROUP BY diagnostic_class
      ORDER BY count DESC, value ASC
    `, params),
    logs.all(`
      SELECT response_type AS value, COUNT(*) AS count
      FROM all_logs WHERE ${where} AND response_type <> ''
      GROUP BY response_type
      ORDER BY count DESC, value ASC
    `, params),
    logs.all(`
      SELECT client_ip AS value, COUNT(*) AS count, AVG(response_rtt) AS average_rtt,
        approx_quantile(response_rtt, 0.95) AS p95_rtt
      FROM all_logs WHERE ${where} AND client_ip <> ''
      GROUP BY client_ip
      ORDER BY count DESC, value ASC
      LIMIT 10
    `, params),
    logs.all(`
      SELECT qname AS value, COUNT(*) AS count, AVG(response_rtt) AS average_rtt,
        approx_quantile(response_rtt, 0.95) AS p95_rtt
      FROM all_logs WHERE ${where} AND qname <> ''
      GROUP BY qname
      ORDER BY count DESC, value ASC
      LIMIT 10
    `, params),
    logs.all(`
      SELECT ${bucketExpression} AS bucket, COUNT(*) AS count,
        AVG(response_rtt) AS average_rtt, MAX(response_rtt) AS max_rtt
      FROM all_logs WHERE ${where}
      GROUP BY bucket
      ORDER BY count DESC, bucket DESC
      LIMIT 10
    `, params)
  ]);
  const noteForClient = database.prepare("SELECT note FROM client_notes WHERE client_ip = ?");
  const total = Number(summary?.total || 0);
  const toItems = (rows) => rows.map((row) => ({
    value: String(row.value || ""),
    count: Number(row.count || 0),
    rate: total ? Number(row.count || 0) / total : 0
  }));
  return {
    diagnostic,
    range: { start, end },
    summary: {
      total,
      clients: Number(summary?.clients || 0),
      domains: Number(summary?.domains || 0),
      averageRtt: finiteNumber(summary?.average_rtt),
      p50Rtt: finiteNumber(summary?.p50_rtt),
      p95Rtt: finiteNumber(summary?.p95_rtt),
      maxRtt: finiteNumber(summary?.max_rtt)
    },
    latencyBands: [
      { label: "100～200 ms", count: Number(summary?.ms_100_200 || 0) },
      { label: "200～300 ms", count: Number(summary?.ms_200_300 || 0) },
      { label: "300～400 ms", count: Number(summary?.ms_300_400 || 0) },
      { label: "400～500 ms", count: Number(summary?.ms_400_500 || 0) }
    ].map((item) => ({ ...item, rate: total ? item.count / total : 0 })),
    breakdown: toItems(breakdownRows),
    responseTypes: toItems(responseTypeRows),
    topClients: topClientRows.map((row) => ({
      value: String(row.value || ""),
      note: String(noteForClient.get(row.value)?.note || ""),
      deviceType: clientDeviceTypes(database)[row.value] || "auto",
      count: Number(row.count || 0),
      rate: total ? Number(row.count || 0) / total : 0,
      averageRtt: finiteNumber(row.average_rtt),
      p95Rtt: finiteNumber(row.p95_rtt)
    })),
    topDomains: topDomainRows.map((row) => ({
      value: String(row.value || ""),
      count: Number(row.count || 0),
      rate: total ? Number(row.count || 0) / total : 0,
      averageRtt: finiteNumber(row.average_rtt),
      p95Rtt: finiteNumber(row.p95_rtt)
    })),
    peakTimes: peakRows.map((row) => ({
      start: String(row.bucket || ""),
      end: new Date(new Date(String(row.bucket || "")).getTime() + peakBucketMilliseconds).toISOString(),
      count: Number(row.count || 0),
      rate: total ? Number(row.count || 0) / total : 0,
      averageRtt: finiteNumber(row.average_rtt),
      maxRtt: finiteNumber(row.max_rtt)
    })),
    performance: { cachedSeconds: 60, onDemand: true }
  };
}

async function rankingData(database, logs, type, rangeKey, customStart, customEnd, pageInput, pageSizeInput) {
  const window = dashboardWindow(rangeKey, customStart, customEnd);
  const page = clampInteger(pageInput, 1, 100000, 1);
  const pageSize = clampInteger(pageSizeInput, 10, 100, 50);
  const offset = (page - 1) * pageSize;
  const configs = {
    domain: { column: "qname", where: "response_type <> 'Blocked' AND qname <> ''" },
    all_domain: { column: "qname", where: "qname <> ''" },
    blocked: { column: "qname", where: "response_type = 'Blocked' AND qname <> ''" },
    client: { column: "client_ip", where: "client_ip <> ''" }
  };
  const config = configs[type];
  if (!config) throw Object.assign(new Error("排行类型无效"), { statusCode: 400 });
  const start = window.startDate.toISOString();
  const end = window.endDate.toISOString();
  const exclusionFilter = statisticsExclusionFilter(database);
  const statisticParams = [start, end, ...exclusionFilter.params];
  const totals = await logs.get(`
    SELECT COUNT(DISTINCT ${config.column}) AS total, COUNT(*) AS query_total
    FROM all_logs WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where} AND ${config.where}
  `, statisticParams);
  const total = Number(totals?.total || 0);
  const queryTotal = Number(totals?.query_total || 0);
  const rows = await logs.all(`
    SELECT ${config.column} AS value, COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN response_type = 'Blocked' THEN 1 ELSE 0 END), 0) AS blocked
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where} AND ${config.where}
    GROUP BY value
    ORDER BY count DESC, value ASC
    LIMIT ? OFFSET ?
  `, [...statisticParams, pageSize, offset]);
  const noteForClient = type === "client" ? database.prepare("SELECT note FROM client_notes WHERE client_ip = ?") : null;
  const items = rows.map((row) => ({
    value: String(row.value || ""),
    count: Number(row.count || 0),
    blocked: Number(row.blocked || 0),
    ...(noteForClient ? { note: String(noteForClient.get(row.value)?.note || "") } : {})
  }));
  return {
    type,
    range: { key: window.key, label: window.label, start, end },
    items,
    pagination: { page, pageSize, total, hasNext: page * pageSize < total },
    queryTotal,
    exclusionRules: exclusionFilter.ruleCount
  };
}

export function createAppServer(options = {}) {
  const configPath = options.configPath || options.databasePath || process.env.CONFIG_PATH || "/data/settings.sqlite";
  const logDatabasePath = options.logDatabasePath
    || process.env.LOG_DATABASE_PATH
    || (configPath === ":memory:" ? ":memory:" : "/data/dns-hot.duckdb");
  const archiveDirectory = options.archiveDirectory
    || process.env.ARCHIVE_DIRECTORY
    || (logDatabasePath === ":memory:" ? "" : "/data/archive");
  const ingestToken = options.ingestToken ?? process.env.INGEST_TOKEN ?? "";
  const username = options.username ?? process.env.APP_USER ?? "";
  const password = options.password ?? process.env.APP_PASSWORD ?? "";
  const retentionDays = retentionInteger(options.retentionDays ?? process.env.RETENTION_DAYS, 365);
  const archiveAfterDays = clampInteger(options.archiveAfterDays ?? process.env.ARCHIVE_AFTER_DAYS, 7, 365, 14);
  const maxIngestBytes = optionalInteger(
    options.maxIngestBytes ?? process.env.MAX_INGEST_BYTES,
    1024 * 1024,
    100 * 1024 * 1024,
    20 * 1024 * 1024
  );
  const operationalLogging = options.operationalLogging ?? process.env.NODE_ENV === "production";
  const operationalLog = (message) => {
    if (operationalLogging) console.log(`[DNS 查询台 ${APP_VERSION}] ${message}`);
  };
  const operationalError = (message, error) => {
    if (operationalLogging) console.error(`[DNS 查询台 ${APP_VERSION}] ${message}：`, error);
  };
  const database = createDatabase(configPath);
  seedSettings(database, ingestToken, retentionDays, archiveAfterDays);
  const xdbPath = options.xdbPath
    || process.env.IP2REGION_XDB_PATH
    || (configPath === ":memory:" ? path.join(ROOT, ".ip2region-test.xdb") : "/data/geoip/ip2region_v4.xdb");
  const ipIntelligence = createIpIntelligence({
    xdbPath,
    getSettings: () => ipInfoSettings(database),
    getMetadata: (key, fallback = "") => getSetting(database, key, fallback),
    setMetadata: (key, value) => setSetting(database, key, value),
    lookup: options.ipLookup,
    download: options.ipDownload,
    operationalLog,
    operationalError
  });
  const collectionTracking = initializeCollectionTracking(database);
  const serviceStartedAt = collectionTracking.startedAt;
  if (collectionTracking.detectedGap) {
    operationalLog(
      `记录停机缺口：${collectionTracking.detectedGap.start} 至 ${collectionTracking.detectedGap.end}`
    );
  }
  const logs = new LogWorkerClient({ databasePath: logDatabasePath, archiveDirectory });
  const learningCachePath = options.learningCachePath
    ?? process.env.DOMAIN_LEARNING_CACHE_PATH
    ?? (configPath === ":memory:" ? "" : "/data/cache/domain-intelligence-learned.json");
  let isDqiCovered = () => false;
  const domainLearning = createDomainLearning({
    logs,
    cachePath: learningCachePath,
    enabled: options.learningEnabled ?? configPath !== ":memory:",
    getExclusionFilter: () => statisticsExclusionFilter(database),
    isExternallyCovered: (domain) => isDqiCovered(domain),
    operationalLog,
    operationalError
  });
  const currentIngestToken = () => getSetting(database, "ingest_token", ingestToken);
  const storagePolicy = () => ({
    archiveAfterDays: clampInteger(getSetting(database, "archive_after_days"), 7, 365, 14),
    retentionDays: retentionInteger(getSetting(database, "retention_days"), 365)
  });
  const storageStatus = () => {
    const cutoff = new Date(Date.now() - storagePolicy().archiveAfterDays * 86400000).toISOString();
    return logs.status(cutoff);
  };
  const dashboardCache = createTimedCache(10000, 24);
  const rankingCache = createTimedCache(15000, 100);
  const diagnosticAnalysisCache = createTimedCache(60000, 48);
  const queryAggregateCache = createTimedCache(15000, 100);
  const incidentCache = createTimedCache(60000, 48);
  const behaviorCache = createTimedCache(30 * 60000, 12);
  const currentHealthCache = createTimedCache(60000, 2);
  const homepageCache = createTimedCache(60000, 2);
  const maintenanceBaselineCache = createTimedCache(5 * 60000, 2);
  const maintenanceHistoryCache = createTimedCache(60000, 12);
  const storageStatusCache = createTimedCache(60000, 2);
  const clearAnalyticsCaches = () => {
    dashboardCache.clear();
    rankingCache.clear();
    diagnosticAnalysisCache.clear();
    queryAggregateCache.clear();
    incidentCache.clear();
    behaviorCache.clear();
    currentHealthCache.clear();
    homepageCache.clear();
    maintenanceBaselineCache.clear();
    maintenanceHistoryCache.clear();
    storageStatusCache.clear();
  };
  const maintenanceState = {
    status: "pending",
    lastRunAt: "",
    lastSuccessAt: "",
    lastError: "",
    moved: 0,
    deleted: 0,
    durationMs: null
  };
  const integrityState = {
    status: "idle",
    lastRunAt: "",
    lastSuccessAt: "",
    lastError: "",
    durationMs: null,
    full: false,
    checks: []
  };
  let integrityPromise = null;
  const runIntegrityCheck = async (full = false) => {
    if (integrityPromise) return integrityPromise;
    integrityPromise = (async () => {
      const startedAt = Date.now();
      integrityState.status = "running";
      integrityState.lastRunAt = new Date().toISOString();
      integrityState.lastError = "";
      integrityState.full = Boolean(full);
      try {
        const [logResult, storage] = await Promise.all([
          logs.integrityCheck({ full: Boolean(full) }),
          storageStatus()
        ]);
        const checks = [...(Array.isArray(logResult?.checks) ? logResult.checks : [])];
        checks.push(sqliteQuickCheck(database));

        const geoSettings = ipInfoSettings(database);
        const geo = ipIntelligence.status();
        checks.push({
          key: "ip2region",
          label: "IPv4 归属库",
          status: !geoSettings.enabled || geo.available ? "ok" : "warning",
          summary: !geoSettings.enabled
            ? "归属地查询已关闭"
            : geo.available
              ? `${geo.version || "本地版本"} · ${Number(geo.recordCount || 0).toLocaleString("zh-CN")} 条索引`
              : (geo.lastError || "尚未安装可用数据库"),
          available: Boolean(geo.available),
          version: String(geo.version || ""),
          size: Number(geo.size || 0)
        });

        const diskFree = Number(storage?.diskFreeBytes || 0);
        const diskTotal = Number(storage?.diskTotalBytes || 0);
        const diskRate = diskTotal > 0 ? diskFree / diskTotal : null;
        const diskStatus = diskTotal > 0 && (diskFree < 512 * 1024 * 1024 || diskRate < 0.01)
          ? "error"
          : diskTotal > 0 && (diskFree < 2 * 1024 * 1024 * 1024 || diskRate < 0.05)
            ? "warning"
            : "ok";
        checks.push({
          key: "data-volume",
          label: "数据卷空间",
          status: diskStatus,
          summary: diskTotal > 0
            ? `剩余 ${(diskFree / 1073741824).toFixed(2)} GB（${(Math.max(0, diskRate) * 100).toFixed(1)}%）`
            : "当前环境无法读取文件系统容量",
          freeBytes: diskFree,
          totalBytes: diskTotal
        });

        const status = checks.some((item) => item.status === "error")
          ? "error"
          : checks.some((item) => item.status === "warning") ? "warning" : "ok";
        Object.assign(integrityState, {
          status,
          lastSuccessAt: status === "error" ? integrityState.lastSuccessAt : new Date().toISOString(),
          lastError: status === "error" ? "完整性检查发现需要处理的项目" : "",
          durationMs: Date.now() - startedAt,
          full: Boolean(full),
          checks
        });
        return {
          apiVersion: API_VERSION,
          appVersion: APP_VERSION,
          schemaVersion: SQLITE_SCHEMA_VERSION,
          generatedAt: new Date().toISOString(),
          ...integrityState
        };
      } catch (error) {
        Object.assign(integrityState, {
          status: "error",
          lastError: error?.message || "完整性检查失败",
          durationMs: Date.now() - startedAt,
          full: Boolean(full),
          checks: []
        });
        throw error;
      } finally {
        integrityPromise = null;
      }
    })();
    return integrityPromise;
  };
  let maintenancePromise;
  let dashboardReaders = 0;
  let maintenanceTimer;
  let maintenanceRequested = false;
  let stoppingStorage = false;
  const scheduleMaintenance = (delay) => {
    if (stoppingStorage) return;
    if (maintenanceTimer) clearTimeout(maintenanceTimer);
    maintenanceTimer = setTimeout(() => {
      maintenanceTimer = undefined;
      void runMaintenance();
    }, delay);
    maintenanceTimer.unref();
  };
  const runMaintenance = () => {
    if (stoppingStorage) return;
    if (maintenancePromise) {
      maintenanceRequested = true;
      return maintenancePromise;
    }
    maintenancePromise = (async () => {
      const startedAt = Date.now();
      const policy = storagePolicy();
      const cut = days => new Date(startedAt - days * 86400000).toISOString();
      const archiveCutoff = cut(policy.archiveAfterDays);
      const retentionCutoff = policy.retentionDays > 0 ? cut(policy.retentionDays) : null;
      maintenanceState.status = "running";
      maintenanceState.lastRunAt = new Date(startedAt).toISOString();
      let stage = "retention";
      let moved = 0;
      let deleted = 0;
      let retryAfterMs = 0;
      try {
        if (logDatabasePath === ":memory:") {
          const result = await logs.maintain(policy);
          moved = result.moved;
          deleted = result.deleted;
          stage = "done";
          clearAnalyticsCaches();
        } else {
          for (let i = 0; i < 32 && stage !== "done" && !stoppingStorage; i++) {
            // Defer the next slice, never interrupt an active archive transaction.
            // Bound the deferral even when requests arrive continuously.
            const deferUntil = performance.now() + 3000;
            while (!stoppingStorage && dashboardReaders && performance.now() < deferUntil) {
              await new Promise(resolve => setTimeout(resolve, 25));
            }
            if (stoppingStorage) break;
            const result = await logs.call("maintenanceSlice", {stage, archiveCutoff, retentionCutoff, changed: moved + deleted > 0});
            stage = result.stage;
            moved += result.moved ?? 0;
            deleted += result.deleted ?? 0;
            retryAfterMs = result.retryAfterMs ?? 0;
            if (result.deleted || result.repaired) clearAnalyticsCaches();
            else if (result.moved) storageStatusCache.clear();
            if (stage !== "done" && !stoppingStorage) {
              const wait = result.moved && logs.pending.size === 0 ? 25 : 125;
              await new Promise(resolve => setTimeout(resolve, wait));
            }
          }
        }
        if (stoppingStorage) return;
        if (retentionCutoff) database.prepare("DELETE FROM collection_gaps WHERE gap_end < ?").run(retentionCutoff);
        maintenanceState.status = stage === "done" ? "healthy" : "scheduled";
        maintenanceState.lastSuccessAt = new Date().toISOString();
        maintenanceState.lastError = "";
        maintenanceState.moved = moved;
        maintenanceState.deleted = deleted;
        if (stage !== "done") scheduleMaintenance(1000);
        else if (retryAfterMs) scheduleMaintenance(retryAfterMs);
        if (moved || deleted) operationalLog(`日志整理完成：归档 ${moved} 条，清理 ${deleted} 条`);
      } catch (error) {
        maintenanceState.status = "error";
        maintenanceState.lastError = error?.message || "日志维护失败";
        operationalError("后台维护失败", error);
        scheduleMaintenance(15000);
      } finally {
        maintenanceState.durationMs = Date.now() - startedAt;
        maintenancePromise = undefined;
        if (maintenanceRequested) {
          maintenanceRequested = false;
          scheduleMaintenance(125);
        }
      }
    })();
    return maintenancePromise;
  };

  async function deliverNotification(event, status = "active") {
    const channels = listTelegramChannels(database, true).filter((channel) => channel.enabled);
    if (!channels.length) return 0;
    const text = notificationText(event, status);
    let delivered = 0;
    for (const channel of channels) {
      try {
        await sendTelegramMessage(channel, text, { sender: options.telegramSender });
        database.prepare(`UPDATE telegram_channels SET last_tested_at = ?, last_error = '' WHERE id = ?`)
          .run(new Date().toISOString(), channel.id);
        delivered += 1;
      } catch (error) {
        database.prepare(`UPDATE telegram_channels SET last_tested_at = ?, last_error = ? WHERE id = ?`)
          .run(new Date().toISOString(), String(error?.message || "发送失败").slice(0, 300), channel.id);
        operationalError(`Telegram 通知发送失败（${channel.name}）`, error);
      }
    }
    return delivered;
  }

  let notificationRunning = false;
  async function runNotificationCheck() {
    if (notificationRunning) return;
    const settings = notificationSettings(database);
    if (!settings.enabled || !listTelegramChannels(database, true).some((channel) => channel.enabled)) return;
    notificationRunning = true;
    try {
      const now = new Date();
      const [currentResult, historyResult] = await Promise.all([
        currentHealthCache.getOrCreate("current", () => maintenanceCurrentData(database, logs, now)),
        maintenanceHistoryCache.getOrCreate("range=24h", () => maintenanceHistoryData(database, logs, "24h", null, null, now))
      ]);
      const connection = connectionStatus(database);
      const events = collectNotificationEvents({
        current: currentResult.value, incidents: historyResult.value.incidents,
        connection, maintenance: maintenanceState, settings, now
      });
      const behaviorConfig = behaviorSettings(database);
      if (
        behaviorConfig.enabled
        && behaviorConfig.guardian.enabled
        && behaviorConfig.guardian.notifyEnabled
      ) {
        const behaviorBucket = Math.floor(Date.now() / (behaviorConfig.cacheSeconds * 1000));
        const behaviorProfile = resolveBehaviorWindow(behaviorConfig);
        const behaviorKey = [
          behaviorProfile.key,
          behaviorProfile.currentHours,
          behaviorProfile.baselineDays,
          behaviorProfile.baselineMode,
          behaviorConfig.minimumQueries,
          behaviorBucket
        ].join(":");
        const behaviorResult = await behaviorCache.getOrCreate(behaviorKey, () => behaviorAnalysis({
          logs,
          exclusionFilter: statisticsExclusionFilter(database),
          settings: behaviorConfig,
          notes: listClientNotes(database),
          now,
          intelligence: domainLearning.status()
        }));
        for (const client of behaviorResult.value.clients.filter((item) => item.guardian.attention)) {
          const riskSignals = client.guardian.signals.filter((item) => item.risk);
          const actualRiskSignals = riskSignals.filter((item) => item.actual > 0);
          const labels = client.guardian.signals.map((item) => item.actual > 0
            ? `${item.label} 请求 ${item.count} 次（实际解析 ${item.actual}、拦截 ${item.blocked}）`
            : `${item.label} ${item.blocked} 次请求均已拦截`).join("、");
          const schedule = client.guardian.outsideScheduleActual
            ? `允许时段外实际解析 ${client.guardian.outsideScheduleActual} 次、拦截 ${client.guardian.outsideScheduleBlocked} 次`
            : "";
          events.push({
            key: `guardian:${client.clientIp}`,
            title: `${actualRiskSignals.length ? "儿童守护风险" : riskSignals.length ? "儿童守护拦截" : "儿童守护关注"}：${client.note || client.clientIp}`,
            detail: [schedule, labels].filter(Boolean).join("；"),
            severity: actualRiskSignals.length ? "error" : "warning",
            at: now.toISOString()
          });
        }
      }
      const activeKeys = new Set(events.map((event) => event.key));
      const selectState = database.prepare("SELECT * FROM notification_event_state WHERE event_key = ?");
      const upsertState = database.prepare(`
        INSERT INTO notification_event_state (
          event_key, title, payload_json, status, first_seen_at, last_seen_at, last_sent_at, recovered_at
        ) VALUES (?, ?, ?, 'active', ?, ?, ?, '')
        ON CONFLICT(event_key) DO UPDATE SET
          title = excluded.title, payload_json = excluded.payload_json, status = 'active',
          last_seen_at = excluded.last_seen_at, last_sent_at = excluded.last_sent_at, recovered_at = ''
      `);
      for (const event of events) {
        const state = selectState.get(event.key);
        const lastSentAt = String(state?.last_sent_at || "");
        const repeatDue = settings.repeatMinutes > 0 && lastSentAt
          && now.getTime() - new Date(lastSentAt).getTime() >= settings.repeatMinutes * 60000;
        const shouldSend = !state || state.status !== "active" || repeatDue;
        let sentAt = lastSentAt;
        if (shouldSend && await deliverNotification(event, "active") > 0) sentAt = now.toISOString();
        upsertState.run(
          event.key, event.title, JSON.stringify(event), state?.first_seen_at || now.toISOString(),
          now.toISOString(), sentAt
        );
      }
      const activeStates = database.prepare("SELECT * FROM notification_event_state WHERE status = 'active'").all();
      for (const state of activeStates) {
        if (activeKeys.has(String(state.event_key))) continue;
        const lastSeenAt = new Date(String(state.last_seen_at || "")).getTime();
        if (!Number.isFinite(lastSeenAt) || now.getTime() - lastSeenAt < 10 * 60000) continue;
        let event;
        try { event = JSON.parse(String(state.payload_json || "{}")); } catch { event = { title: state.title }; }
        if (settings.notifyRecovery) await deliverNotification({ ...event, at: now.toISOString() }, "recovered");
        database.prepare(`UPDATE notification_event_state SET status = 'recovered', recovered_at = ? WHERE event_key = ?`)
          .run(now.toISOString(), state.event_key);
      }
      database.prepare("DELETE FROM notification_event_state WHERE status = 'recovered' AND recovered_at < ?")
        .run(new Date(now.getTime() - 30 * 86400000).toISOString());
    } catch (error) {
      operationalError("通知状态检查失败", error);
    } finally {
      notificationRunning = false;
    }
  }
  const runDomainLearning = async () => {
    const previousSuccess = domainLearning.status().lastSuccessAt;
    const next = await domainLearning.refresh();
    if (next.lastSuccessAt && next.lastSuccessAt !== previousSuccess) behaviorCache.clear();
  };
  let learningStartupTimer = null;
  const hourMs = 3600000;
  const prepareOffset = hourMs - 90000;
  let preparationTimer;
  let preparing;
  const prepareDashboard = (next = false) => {
    if (preparing) return preparing;
    preparing = (async () => {
      const now = new Date();
      const current = fixedRecentBuckets(now, "hour", 24);
      const currentStart = current[0].start.toISOString();
      // Use the upcoming bucket boundaries, but never seal future data.
      const anchor = next ? new Date(now.getTime() + hourMs) : now;
      const buckets = next ? fixedRecentBuckets(anchor, "hour", 24) : current;
      const start = buckets[0].start.toISOString();
      const end = now.toISOString();
      const exclusionFilter = statisticsExclusionFilter(database);
      const trend = buildDashboardTrendQuery(buckets, start, anchor.toISOString(), exclusionFilter);
      trend.params[buckets.length] = end;
      const events = incidentQuery(database, { diagnostic:"severe", dashboardSummary:true }, start, end);
      const stages = [
        ["feed"], ["summary", {exclusionFilter}, summarySql(exclusionFilter), [start, end, ...exclusionFilter.params]],
        ["trend", {buckets}, trend.sql, trend.params],
        ["incidents", events.plan, events.sql, events.params], ["recent"]
      ];
      for (const [stage, snapshotPlan, sql, params] of stages) {
        if (stoppingStorage || !await logs.call("prepareLive", stage, currentStart,
          {start, end, snapshotPlan}, sql, params)) return false;
      }
      return true;
    })().catch(error => {
      operationalError("概览预计算失败，将按需重建", error);
      return false;
    }).finally(() => { preparing = undefined; });
    return preparing;
  };
  const schedulePreparation = () => {
    if (stoppingStorage) return;
    const ms = new Date().getTime();
    const target = Math.floor(ms / hourMs) * hourMs + prepareOffset;
    preparationTimer = setTimeout(() => {
      void prepareDashboard(true).finally(schedulePreparation);
    }, target > ms ? target - ms : target + hourMs - ms);
    preparationTimer.unref();
  };
  let annualTimer;
  async function prepareAnnualDashboard() {
    if (stoppingStorage || process.env.DASHBOARD_INCREMENTAL === "0" ||
        process.env.DASHBOARD_ANNUAL === "0") return false;
    const {startDate, endDate, trendBuckets:buckets} = dashboardWindow("1y");
    const start = startDate.toISOString(), end = endDate.toISOString();
    const exclusionFilter = statisticsExclusionFilter(database);
    const stages = annualStages(database, start, end, buckets, exclusionFilter);
    // Keep the previous complete five minutes mutable too. The collection
    // agent commonly delivers the last seconds after the wall-clock cut.
    const cut = Math.max(startDate.getTime(), Math.floor((endDate.getTime() - 1) / 300000) * 300000 - 300000);
    const cuts = buckets.map(bucket => Math.min(bucket.end.getTime(), cut));
    for (const next of new Set(cuts)) {
      const prepareCut = new Date(next).toISOString();
      for (const [plan, sql, args] of stages) {
        if (stoppingStorage || !await logs.call("prepareAnnual", sql, args,
          {start, end, annual:true, prepareCut, snapshotPlan:{...plan, exclusionFilter},
            repairStages:next === cuts[0] && plan.type === "summary" ? stages : undefined})) return false;
      }
    }
    if (!stoppingStorage) await logs.call("saveAnnual");
    return true;
  }
  const startupPreparation = logs.ready.then(async storage => {
    if (stoppingStorage || process.env.DASHBOARD_INCREMENTAL === "0" ||
        process.env.DASHBOARD_PREPARE === "0" || !(options.dashboardPreparation ??
          (logDatabasePath !== ":memory:" && storage.hot >= 100000))) return false;
    const prepared = await prepareDashboard();
    if (!stoppingStorage && new Date().getTime() % hourMs >= prepareOffset) await prepareDashboard(true);
    schedulePreparation();
    return prepared;
  }).catch(() => false);
  void logs.ready.then(async storage => {
    if (storage.total >= 1000000 && options.annualPreparation !== false &&
        options.dashboardPreparation !== false && logDatabasePath !== ":memory:" &&
        process.env.DASHBOARD_PREPARE !== "0") {
      // Immediately attempt lightweight checkpoint restoration on startup so
      // restarts serve the first annual read without waiting for the timer.
      const { startDate, endDate } = dashboardWindow("1y");
      void logs.call("restoreAnnual", startDate.toISOString(), endDate.toISOString()).catch(() => false);
      const scheduleYear = () => {
        if (stoppingStorage) return;
        if (maintenanceState.status === "running" || maintenanceState.status === "scheduled" || dashboardReaders) {
          annualTimer = setTimeout(scheduleYear, 5000);
          annualTimer.unref();
          return;
        }
        // Keep the previous prefix readable across the boundary. Yield to
        // foreground jobs between stages, and never overlap two refreshes.
        void prepareAnnualDashboard().catch(() => false).finally(() => {
          if (stoppingStorage) return;
          annualTimer = setTimeout(scheduleYear, 300000 - (Date.now() - 45000) % 300000);
          annualTimer.unref();
        });
      };
      annualTimer = setTimeout(scheduleYear, 3000);
      annualTimer.unref();
    }
    operationalLog(`存储已就绪：${Number(storage.total || 0)} 条日志`);
    if (logDatabasePath === ":memory:") await runMaintenance();
    else scheduleMaintenance(12000);
    if (domainLearning.status().enabled) {
      learningStartupTimer = setTimeout(() => void runDomainLearning(), 5000);
      learningStartupTimer.unref?.();
    }
  }).catch((error) => {
    operationalError("存储初始化失败", error);
  });
  // Build historical projections one immutable Parquet partition at a time.
  // Deliberately independent of ingestion and startup maintenance.
  let snapshotBuildActive = false;
  const buildOneSnapshot = async () => {
    if (snapshotBuildActive || maintenanceState.status === "running"
      || process.env.DASHBOARD_SNAPSHOT_ENABLED === "0" || process.env.DASHBOARD_SNAPSHOT_BACKFILL === "0"
      || logs.pending.size > 1) return;
    snapshotBuildActive = true;
    try {
      const result = await logs.buildArchiveSnapshots({
        maxFiles: 1,
        exclusionFilter: statisticsExclusionFilter(database)
      });
      if (result.built) operationalLog(`历史统计快照：完成 1 个分区，剩余 ${result.remaining}（全局 ${result.globalBuilt || 0}、排除 ${result.exclusionBuilt || 0}、异常候选 ${result.incidentBuilt || 0}、慢查询峰值 ${result.slowPeakBuilt || 0}/${result.slowPeakExclusionBuilt || 0}；排除规则 ${result.exclusionRuleCount || 0} 条）`);
    } catch (error) { operationalError("历史快照构建失败（继续使用原始查询）", error); }
    finally { snapshotBuildActive = false; }
  };
  const snapshotTimer = configPath === ":memory:" ? null : setInterval(() => void buildOneSnapshot(), 60 * 1000);
  snapshotTimer?.unref?.();
  const cleanupTimer = setInterval(runMaintenance, 60 * 60 * 1000);
  cleanupTimer.unref();
  const learningTimer = domainLearning.status().enabled
    ? setInterval(() => void runDomainLearning(), LEARNING_REFRESH_MILLISECONDS)
    : null;
  learningTimer?.unref?.();
  const heartbeatTimer = setInterval(() => {
    setSetting(database, "service_heartbeat_at", new Date().toISOString());
  }, SERVICE_HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref();
  const notificationIntervalMs = options.notificationIntervalMs === 0 ? 0 : (options.notificationIntervalMs ?? 60 * 1000);
  const notificationTimer = notificationIntervalMs ? setInterval(runNotificationCheck, notificationIntervalMs) : null;
  notificationTimer?.unref();
  const notificationStartupTimer = notificationIntervalMs ? setTimeout(runNotificationCheck, 15000) : null;
  notificationStartupTimer?.unref?.();
  const geoAutoUpdate = options.geoAutoUpdate ?? configPath !== ":memory:";
  const runGeoUpdate = () => ipIntelligence.checkForUpdate().catch(() => {});
  const geoStartupTimer = geoAutoUpdate ? setTimeout(runGeoUpdate, 5000) : null;
  geoStartupTimer?.unref?.();
  const geoUpdateTimer = geoAutoUpdate ? setInterval(runGeoUpdate, 60 * 60 * 1000) : null;
  geoUpdateTimer?.unref?.();
  let firstIngestLogged = false;

  const coverageOptions = options.coverageProbe || {};
  const coverageProbe = createCoverageProbe({
    ...coverageOptions,
    logs, paths: [configPath, logDatabasePath, archiveDirectory], username, password,
    getExclusionFilter: () => statisticsExclusionFilter(database),
    getBusy: () => maintenanceState.status === "running" || snapshotBuildActive,
    enabled: coverageOptions.enabled ?? (process.env.DQI_COVERAGE_PROBE === "1"),
    candidate: coverageOptions.candidate ?? (process.env.DQI_COVERAGE_CANDIDATE || ""),
    token: coverageOptions.token ?? (process.env.DQI_COVERAGE_TOKEN || "")
  });
  const dqiOptions = options.dqi || {};
  const githubDataVersion=process.env.DQI_GITHUB_DATA_VERSION||'0.3.3';
  const githubRoot=githubDataVersion==='0.4.1'?'/data/dqi-github/v041':githubDataVersion==='0.4.0'?'/data/dqi-github/v040':'/data/dqi-github';
  const dqiManager = createDqiManager({
    paths: [configPath,logDatabasePath,archiveDirectory],
    storageRoot: dqiOptions.storageRoot ?? (process.env.DQI_GITHUB_EVIDENCE_PREVIEW==='1'?githubRoot+'/managed':process.env.DQI_STORAGE_ROOT),
    sources: dqiOptions.sources ?? {
      "cn-priority": process.env.DQI_GITHUB_EVIDENCE_PREVIEW==='1'?githubRoot+'/cn-priority':process.env.DQI_CANDIDATE_CN_ROOT,
      full: process.env.DQI_GITHUB_EVIDENCE_PREVIEW==='1'?githubRoot+'/full':process.env.DQI_CANDIDATE_FULL_ROOT
    },
    eligible: (coverageOptions.enabled ?? (process.env.DQI_COVERAGE_PROBE === "1"))
      && (coverageOptions.candidate ?? process.env.DQI_COVERAGE_CANDIDATE) === "isolated-v1"
      && Boolean(username && password) && String(coverageOptions.token ?? process.env.DQI_COVERAGE_TOKEN ?? "").length >= 32,
    githubPreview:dqiOptions.githubPreview??(process.env.DQI_GITHUB_EVIDENCE_PREVIEW==='1'),
    githubRoot,githubDataVersion,githubTokenFile:'/data/dqi-github.token',
    githubProfile:'full',
    requestTimeoutMs: dqiOptions.requestTimeoutMs,loadTimeoutMs:dqiOptions.loadTimeoutMs
  });
  const unifiedCandidate = createUnifiedCandidateManager();
  isDqiCovered = (domain) => unifiedCandidate.coversDomain(domain);
  const publisherKnowledge = username && password && options.knowledgePublisher
    ? preparePublisherKnowledge({
        configPath, authorizationSha256: options.knowledgePublisher.authorizationSha256,
        legacyReady: unifiedCandidate.knowledgeReady,
        legacyStatus(domain) {
          const local = describeDomain(domain, behaviorSettings(database).guardian.customRules);
          return local.known ? "matched" : unifiedCandidate.knowledgeStatus(domain);
        },
        onUnavailable: () => operationalLog("Knowledge 授权或已验签代际不可用，详情保持关闭")
      }) : null;
  const isolatedKnowledge = username && password && typeof options.knowledgeResearch?.detail === "function"
    ? options.knowledgeResearch : null;
  const knowledgeResearch = options.knowledgePublisher ? publisherKnowledge : isolatedKnowledge;
  const knowledgeAvailable = () => knowledgeResearch && (knowledgeResearch.available?.() ?? true);
  let unifiedRemoteCheckedAt=0, unifiedRemote=null, unifiedRemotePending=null, unifiedManualSyncAt=0;
  function localGitHubTokenReady() {
    try {
      const file = lstatSync('/data/dqi-github.token');
      return file.isFile() && !file.isSymbolicLink() && file.size <= 512 && (file.mode & 0o077) === 0;
    } catch { return false; }
  }
  function unifiedManualPermission(request, requireOrigin=false) {
    return allowManualUnifiedSync(request, {
      configured: unifiedCandidate.status().configured,
      managementLogin: Boolean(username && password),
      tokenReady: localGitHubTokenReady(),
      lanModeEnabled: process.env.DQI_UNIFIED_LAN_MANUAL_SYNC !== '0',
      requireOrigin
    });
  }
  const localValidation=createLocalValidation({enabled:process.env.DQI_LOCAL_VALIDATION==='1',username,password,logs,getExclusionFilter:()=>statisticsExclusionFilter(database),getBusy:()=>maintenanceState.status==='running'||snapshotBuildActive});
  let behaviorExportAt = 0;
  let dqiEvidenceWindow = 0, dqiEvidenceRequests = 0;
  let dqiRemoteCheckedAt = 0, dqiRemoteResult = null, dqiRemotePending = null, dqiManualSyncAt = 0;
  const server = http.createServer(async (request, response) => {
    applySecurityHeaders(response);
    const requestUrl = new URL(request.url || "/", "http://localhost");

    if (requestUrl.pathname === "/healthz") {
      sendJson(response, 200, { status: "ok", version: APP_VERSION, apiVersion: API_VERSION, schemaVersion: SQLITE_SCHEMA_VERSION, buildRevision: BUILD_INFO.buildRevision, uiRevision: BUILD_INFO.uiRevision, uiAssetSha256: BUILD_INFO.uiAssetSha256, candidate: BUILD_INFO.candidate });
      return;
    }

    try {
      if (requestUrl.pathname === "/api/ingest") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "只允许 POST" });
          return;
        }
        if (!isIngestAuthorized(request, currentIngestToken())) {
          sendJson(response, 401, { error: "采集令牌无效" });
          return;
        }
        const body = await readBody(request, maxIngestBytes);
        const entries = parseIngestPayload(body);
        const result = await insertEntries(logs, entries);
        setSetting(database, "last_ingest_at", new Date().toISOString());
        setSetting(database, "last_ingest_count", entries.length);
        if (!firstIngestLogged && entries.length > 0) {
          firstIngestLogged = true;
          operationalLog(`日志接收正常：首批 ${entries.length} 条`);
        }
        sendJson(response, 200, { status: "ok", received: entries.length, ...result });
        return;
      }

      if ([PROBE_PATH,DQI_CONTROL_PATH].includes(requestUrl.pathname) && coverageProbe.preflight(request) === 404) {
        sendJson(response, 404, { error: "接口不存在" });
        return;
      }
      if(requestUrl.pathname===LOCAL_VALIDATION_PATH&&!localValidation.preflight(request)){sendJson(response,404,{error:'接口不存在'});return;}
      if (!isUiAuthorized(request, username, password)) {
        response.setHeader("WWW-Authenticate", 'Basic realm="DNS Query UI", charset="UTF-8"');
        sendJson(response, 401, { error: "需要登录" });
        return;
      }

      if (requestUrl.pathname === '/api/behavior/dqi-export') {
        if (process.env.DQI_BEHAVIOR_EXPORT !== '1') {
          sendJson(response, 404, { error: '本地行为导出未启用' }); return;
        }
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: '只允许 POST' }); return;
        }
        if (!username || !password) {
          sendJson(response, 403, { error: '请先配置管理端登录认证' }); return;
        }
        if (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin') {
          sendJson(response, 403, { error: '仅允许同源操作' }); return;
        }
        if (String(request.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
          sendJson(response, 415, { error: '请使用 JSON 请求' }); return;
        }
        if (Date.now() - behaviorExportAt < 60000) {
          sendJson(response, 429, { error: '请等待至少一分钟再导出' }); return;
        }
        try {
          const body = await readJsonBody(request);
          if (!body || Array.isArray(body) || Object.keys(body).some(key => !['windowDays', 'bucketMinutes'].includes(key))) {
            throw Object.assign(new Error('DQI_BEHAVIOR_EXPORT_REQUEST_INVALID'), { code: 'DQI_BEHAVIOR_EXPORT_REQUEST_INVALID' });
          }
          const windowDays = body.windowDays ?? 7;
          const bucketMinutes = body.bucketMinutes ?? 5;
          if (![7, 30].includes(windowDays) || ![5, 15, 60].includes(bucketMinutes)) {
            throw Object.assign(new Error('DQI_BEHAVIOR_EXPORT_REQUEST_INVALID'), { code: 'DQI_BEHAVIOR_EXPORT_REQUEST_INVALID' });
          }
          behaviorExportAt = Date.now();
          const hmacKey = await loadOrCreateBehaviorHmacKey(process.env.DQI_BEHAVIOR_HMAC_KEY_PATH || undefined);
          const notes = listClientNotes(database);
          const identities = ensureClientDeviceIdentities(
            clientDeviceIdentities(database), notes.map(item => item.clientIp), randomUUID
          );
          saveClientDeviceIdentities(database, identities);
          const deviceTypeByClientIp = Object.fromEntries(notes.map(item => [item.clientIp, item.deviceType || "auto"]));
          const deviceVendorByClientIp = Object.fromEntries(notes.map(item => [item.clientIp, inferClientDeviceVendor(item.note)]));
          const exported = await exportDqiBehaviorBuckets({
            logs,
            exclusionFilter: statisticsExclusionFilter(database),
            hmacKey,
            deviceIdentityByClientIp: identities,
            deviceTypeByClientIp,
            deviceVendorByClientIp,
            windowDays,
            bucketMinutes,
            now: new Date()
          });
          const filename = 'dqi-device-behavior-' + windowDays + 'd.csv';
          const bytes = Buffer.byteLength(exported.csv);
          response.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="' + filename + '"',
            'Cache-Control': 'private, no-store',
            'Content-Length': bytes,
            'X-Content-Type-Options': 'nosniff',
            'X-DQI-Export-Rows': String(exported.summary.rows),
            'X-DQI-Export-Window-Days': String(windowDays),
            'X-DQI-Export-Bucket-Minutes': String(bucketMinutes)
          });
          response.end(exported.csv);
        } catch (error) {
          const code = /^DQI_BEHAVIOR_[A-Z_]+$/.test(error?.code || '')
            ? error.code : 'DQI_BEHAVIOR_EXPORT_FAILED';
          sendJson(response, code === 'DQI_BEHAVIOR_EXPORT_LIMIT' ? 413 : 500, {
            error: '本地行为数据导出未完成', code
          });
        }
        return;
      }

      if(requestUrl.pathname===LOCAL_VALIDATION_PATH){
        try{const result=await localValidation.run(request,response);if(!response.destroyed)sendJson(response,200,{...result,buildRevision:BUILD_INFO.buildRevision,uiRevision:BUILD_INFO.uiRevision});}
        catch(error){if(!response.destroyed)sendJson(response,error.statusCode||500,{error:'本地聚合未完成',code:error.code||'DQI_LOCAL_EXPORT_FAILED'});}return;
      }
      if (request.method === "GET" && requestUrl.pathname === "/api/dqi/unified/icons") {
        sendJson(response,200,{format:'dqi-icon-pack-v1',keys:unifiedCandidate.listIcons(),revision:unifiedCandidate.status().current?.unifiedId??null,candidateOnly:true});return;
      }
      if (request.method === "GET" && requestUrl.pathname.startsWith("/api/dqi/unified/icon/")) {
        const slug=requestUrl.pathname.slice("/api/dqi/unified/icon/".length);
        if(!/^[a-z][a-z0-9-]{0,47}\.png$/.test(slug)){sendJson(response,404,{error:'图标不存在'});return;}
        const requestedRevision = requestUrl.searchParams.get('v');
        const current = unifiedCandidate.status().current;
        if (requestedRevision !== null && requestedRevision !== current?.unifiedId) {
          sendJson(response, 404, {error:'图标不存在'});
          return;
        }
        const image=await unifiedCandidate.getIcon(slug.slice(0,-4),{displayOnly:true});
        if(!image || current?.unifiedId !== unifiedCandidate.status().current?.unifiedId){sendJson(response,404,{error:'图标不存在'});return;}
        response.writeHead(200,{'Content-Type':'image/png','Content-Length':image.length,
          'Cache-Control':'private, no-cache, must-revalidate','ETag':`\"${unifiedCandidate.status().current?.iconHashes?.[slug.slice(0,-4)]||''}\"`,'X-Content-Type-Options':'nosniff',
          'Content-Security-Policy':"default-src 'none'"});
        response.end(image);return;
      }
      if (requestUrl.pathname === "/api/dqi/unified/status" && request.method === "GET") {
        sendJson(response,200,{...unifiedCandidate.status(),manualSyncAvailable:unifiedManualPermission(request),manualSyncMode:username&&password?'authenticated':'lan-only'});return;
      }
      if (requestUrl.pathname === "/api/dqi/unified/apps" && request.method === "GET") {
        const limit=Number(requestUrl.searchParams.get('limit')||100);
        if(!Number.isSafeInteger(limit)||limit<1||limit>500){sendJson(response,400,{error:'无效的数量上限'});return;}
        sendJson(response,200,{apps:unifiedCandidate.listApps(limit),catalog:unifiedCandidate.status().current?.appCatalog??null});return;
      }
      if (requestUrl.pathname === "/api/dqi/unified/match" && request.method === "GET") {
        const domain=requestUrl.searchParams.get('domain')||'';
        if(domain.length>253||!domain){sendJson(response,400,{error:'域名无效'});return;}
        // Explicit candidate preview. Never feeds this answer into scoring or Guardian.
        sendJson(response,200,{...unifiedCandidate.lookup(domain,true),core:unifiedCandidate.lookupCore(domain),candidateOnly:true,notUsageEvidence:true});return;
      }
      if (requestUrl.pathname === "/api/dqi/unified/remote-check" && request.method === "GET") {
        if(!unifiedCandidate.status().configured){sendJson(response,409,{error:'统一候选数据源未启用'});return;}
        try{
          if(!unifiedRemote || Date.now()-unifiedRemoteCheckedAt>60000){
            if(!unifiedRemotePending)unifiedRemotePending=unifiedCandidate.inspect();
            try{unifiedRemote=await unifiedRemotePending;unifiedRemoteCheckedAt=Date.now();}finally{unifiedRemotePending=null;}
          }
          const localStatus=unifiedCandidate.status();
          sendJson(response,200,{...reconcileUnifiedRemoteStatus(unifiedRemote,localStatus),checkedAt:new Date().toISOString()});
        }catch(e){sendJson(response,502,{error:'统一候选库在线检查失败',code:/^DQI_[A-Z_]+$/.test(e?.code||'')?e.code:'DQI_UNIFIED_SYNC_FAILED'});}
        return;
      }
      if (requestUrl.pathname === "/api/dqi/unified/sync" && request.method === "POST") {
        if(request.headers['sec-fetch-site']&&request.headers['sec-fetch-site']!=='same-origin'){
          sendJson(response,403,{error:'仅允许同源操作'});return;
        }
        if(String(request.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json'){
          sendJson(response,415,{error:'请使用 JSON 请求'});return;
        }
        if(!unifiedManualPermission(request,true)){
          sendJson(response,403,{error:'仅允许已认证管理员或从局域网地址打开的同源页面操作；不会暴露 GitHub Token'});return;
        }
        if(Date.now()-unifiedManualSyncAt<60000){sendJson(response,429,{error:'请等待至少一分钟再重试'});return;}
        unifiedManualSyncAt=Date.now();
        try{
          const state=await unifiedCandidate.sync();
          unifiedRemote=null;unifiedRemoteCheckedAt=0;
          sendJson(response,200,{status:'ok',unified:state});
        }catch(e){sendJson(response,502,{error:'同步未完成，原缓存保持可用',code:/^DQI_[A-Z_]+$/.test(e?.code||'')?e.code:'DQI_UNIFIED_SYNC_FAILED'});}
        return;
      }
      if (requestUrl.pathname === "/api/dqi/status" && request.method === "GET") {
        sendJson(response,200,{...dqiManager.status(),uiSyncAvailable:Boolean(username&&password&&dqiManager.status().github.configured)});return;
      }
      if (requestUrl.pathname === "/api/dqi/remote-check" && request.method === "GET") {
        if(!dqiManager.status().github.configured){sendJson(response,409,{error:"GitHub 候选数据未启用"});return;}
        try {
          if(!dqiRemoteResult || Date.now()-dqiRemoteCheckedAt>60000){
            if(!dqiRemotePending)dqiRemotePending=inspectDqiGitHubOnline({tokenFile:'/data/dqi-github.token',profile:'full',dataVersion:githubDataVersion});
            try{dqiRemoteResult=await dqiRemotePending;dqiRemoteCheckedAt=Date.now();}finally{dqiRemotePending=null;}
          }
          const remote=dqiRemoteResult;
          const last=dqiManager.status().github?.lastOnlineSuccess;
          sendJson(response,200,{...remote,downloaded:remote.artifactId===last?.artifactId,checkedAt:new Date().toISOString()});
        }catch(e){sendJson(response,502,{error:"在线版本检查失败",code:/^DQI_[A-Z_]+$/.test(e?.code||'')?e.code:'DQI_GITHUB_SYNC_FAILED'});}
        return;
      }
      if (requestUrl.pathname === "/api/dqi/sync" && request.method === "POST") {
        // Disallow cross-site/simple form requests and unauthenticated downloads.
        if(request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin'){
          sendJson(response,403,{error:"仅允许同源页面触发手动同步"});return;
        }
        if(String(request.headers['content-type']||'').split(';')[0].trim().toLowerCase()!=='application/json'){
          sendJson(response,415,{error:"请使用 JSON 请求"});return;
        }
        if(!username||!password){sendJson(response,403,{error:"请先配置管理端登录认证，再启用页面同步"});return;}
        if(!dqiManager.status().github.configured){sendJson(response,409,{error:"候选数据源未启用"});return;}
        if(Date.now()-dqiManualSyncAt<60000){sendJson(response,429,{error:"请等待至少一分钟后重新下载"});return;}
        dqiManualSyncAt=Date.now();
        try{const state=await dqiManager.githubSync();sendJson(response,200,{status:'ok',github:state.github});}
        catch(e){sendJson(response,e?.code==='DQI_BUSY'?409:502,{error:'同步失败，本地旧库继续可用',code:/^DQI_[A-Z_]+$/.test(e?.code||'')?e.code:'DQI_GITHUB_SYNC_FAILED'});}
        return;
      }
      if (requestUrl.pathname === DQI_CONTROL_PATH) {
        if (coverageProbe.authorize(request) !== 200) {sendJson(response,403,{error:"外部证据操作未授权"});return;}
        try {
          const body=await readJsonBody(request);
          if (!body || Object.keys(body).some(k=>!["action","profile"].includes(k))) throw new Error("DQI_OPERATION_REJECTED");
          sendJson(response,200,await dqiManager.control(body.action,body.profile));
        } catch(error) {sendJson(response,error?.code==="DQI_BUSY"?409:400,{error:"外部证据操作未完成",code:/^DQI_[A-Z_]+$/.test(error?.code||error?.message||"")?(error.code||error.message):"DQI_OPERATION_FAILED"});}
        return;
      }
      if (requestUrl.pathname === "/api/dqi/evidence" && request.method === "POST") {
        if (!dqiManager.status().enabled) {sendJson(response,404,{error:"外部证据未启用"});return;}
        const minute=Math.floor(Date.now()/60000);if(minute!==dqiEvidenceWindow){dqiEvidenceWindow=minute;dqiEvidenceRequests=0;}
        if(++dqiEvidenceRequests>60){sendJson(response,429,{error:"证据查询过于频繁"});return;}
        try {
          const body=await readJsonBody(request);
          if(!body||Object.keys(body).length!==1||typeof body.domain!=="string"||body.domain.length>1024)throw new Error("DQI_INVALID_DOMAIN");
          sendJson(response,200,await dqiManager.evidence(body.domain));
        }catch(error){sendJson(response,error?.code==="DQI_BUSY"?409:400,{error:"证据查询未完成",code:/^DQI_[A-Z_]+$/.test(error?.code||"")?error.code:"DQI_INVALID_DOMAIN"});}
        return;
      }
      if (requestUrl.pathname === PROBE_PATH) {
        try {
          const result = await coverageProbe.run(request, response);
          if (!response.destroyed) sendJson(response, 200, result);
        } catch (error) {
          if (!response.destroyed) sendJson(response, error?.statusCode || 500,
            { error: "覆盖率验证未完成", code: error?.code?.startsWith("DQI_") ? error.code : "DQI_EXPORT_FAILED" });
        }
        return;
      }

      if (requestUrl.pathname === "/api/health" && request.method === "GET") {
        const storage = await storageStatus();
        sendJson(response, 200, {
          status: "connected",
          version: APP_VERSION,
          apiVersion: API_VERSION,
          schemaVersion: SQLITE_SCHEMA_VERSION,
          buildRevision: BUILD_INFO.buildRevision, uiRevision: BUILD_INFO.uiRevision, candidate: BUILD_INFO.candidate,
          startedAt: serviceStartedAt,
          uptimeSeconds: Math.max(0, Math.round((Date.now() - new Date(serviceStartedAt).getTime()) / 1000)),
          storage: "duckdb-parquet",
          total: storage.total,
          oldest: storage.oldest,
          newest: storage.newest,
          databaseBytes: storage.mainBytes + storage.archiveBytes,
          retentionDays: storagePolicy().retentionDays,
          archive: storage,
          ingestProtected: Boolean(currentIngestToken())
        });
        return;
      }

      if (requestUrl.pathname === "/api/status" && request.method === "GET") {
        const storageResult = await storageStatusCache.getOrCreate("storage", storageStatus);
        response.setHeader("X-DNS-Cache", storageResult.hit ? "HIT" : "MISS");
        sendJson(response, 200, {
          status: "ok",
          version: APP_VERSION,
          apiVersion: API_VERSION,
          schemaVersion: SQLITE_SCHEMA_VERSION,
          connection: connectionStatus(database, storageResult.value),
          runtime: {
            startedAt: serviceStartedAt,
            uptimeSeconds: Math.max(0, Math.round((Date.now() - new Date(serviceStartedAt).getTime()) / 1000))
          }
        });
        return;
      }

      if (requestUrl.pathname === "/api/runtime" && request.method === "GET") {
        const storageResult = await storageStatusCache.getOrCreate("storage", storageStatus);
        sendJson(response, 200, {
          version: APP_VERSION,
          apiVersion: API_VERSION,
          schemaVersion: SQLITE_SCHEMA_VERSION,
          connection: connectionStatus(database, storageResult.value),
          storage: { ...storageResult.value, ...storagePolicy() },
          cacheSeconds: 60
        });
        return;
      }

      if (requestUrl.pathname === "/api/integrity-check" && ["GET", "POST"].includes(request.method)) {
        const full = requestUrl.searchParams.get("full") === "1";
        const result = await runIntegrityCheck(full);
        sendJson(response, 200, result);
        return;
      }

      if (requestUrl.pathname === "/api/collection-gaps" && request.method === "GET") {
        const end = validIso(requestUrl.searchParams.get("to")) || new Date().toISOString();
        const start = validIso(requestUrl.searchParams.get("from"))
          || new Date(new Date(end).getTime() - 24 * 60 * 60 * 1000).toISOString();
        const summary = collectionGapSummary(database, start, end);
        sendJson(response, 200, {
          range: { start, end },
          ...publicGapSummary(summary)
        });
        return;
      }

      if (requestUrl.pathname === "/api/settings/bootstrap" && request.method === "GET") {
        const storage = {
          total: 0, hot: 0, archived: 0, pending: 0,
          mainBytes: 0, archiveBytes: 0, archiveFiles: 0,
          oldest: "", newest: "", lastArchiveAt: "",
          diskUsedRate: null, diskFreeBytes: null
        };
        sendJson(response, 200, {
          ...integrationSettings(database, request, storage),
          storage: { ...storage, ...storagePolicy() },
          maintenance: { ...maintenanceState },
          integrity: { ...integrityState }
        });
        return;
      }

      if (requestUrl.pathname === "/api/settings" && request.method === "GET") {
        const storage = await storageStatus();
        sendJson(response, 200, {
          ...integrationSettings(database, request, storage),
          storage: { ...storage, ...storagePolicy() },
          maintenance: { ...maintenanceState },
          integrity: { ...integrityState }
        });
        return;
      }

      if (requestUrl.pathname === "/api/settings" && request.method === "PUT") {
        const input = await readJsonBody(request);
        const settings = normalizeIntegrationInput(input, database, request);
        const connectionChanged = settings.ingestToken !== currentIngestToken()
          || settings.ingestEndpoint !== integrationSettings(database, request).ingestEndpoint;
        database.exec("BEGIN IMMEDIATE");
        try {
          saveIntegrationSettings(database, settings);
          if (connectionChanged) setSetting(database, "last_ingest_at", "");
          database.exec("COMMIT");
        } catch (error) {
          database.exec("ROLLBACK");
          throw error;
        }
        const storage = await storageStatus();
        sendJson(response, 200, {
          status: "ok",
          ...integrationSettings(database, request, storage),
          storage: { ...storage, ...storagePolicy() },
          maintenance: { ...maintenanceState }
        });
        scheduleMaintenance(0);
        return;
      }

      if (requestUrl.pathname === "/api/ip-info/settings" && request.method === "GET") {
        const settings = ipInfoSettings(database);
        sendJson(response, 200, {
          ...publicIpInfoSettings(settings),
          provider: "ip2region IPv4 XDB",
          database: ipIntelligence.status(),
          updatePolicy: settings.scheduledCheck
            ? `每 ${settings.checkIntervalDays} 天检查；${settings.autoUpdate ? "发现新版本自动更新" : "发现新版本仅提醒"}；失败后 ${settings.retryIntervalHours} 小时重试`
            : "定时检查已关闭"
        });
        return;
      }

      if (requestUrl.pathname === "/api/ip-info/settings" && request.method === "PUT") {
        const settings = saveIpInfoSettings(database, await readJsonBody(request));
        sendJson(response, 200, {
          status: "ok", ...publicIpInfoSettings(settings), provider: "ip2region IPv4 XDB",
          database: ipIntelligence.status()
        });
        if (geoAutoUpdate && settings.scheduledCheck && ipIntelligence.status().checkDue) setTimeout(runGeoUpdate, 0);
        return;
      }

      if (requestUrl.pathname === "/api/ip-info/version" && request.method === "POST") {
        const input = await readJsonBody(request);
        const result = await ipIntelligence.inspectRemote({ settings: input });
        sendJson(response, 200, { status: "ok", result, database: ipIntelligence.status() });
        return;
      }

      if (requestUrl.pathname === "/api/ip-info/download" && request.method === "POST") {
        const input = await readJsonBody(request);
        const settings = normalizeIpInfoSettings(input, ipInfoSettings(database));
        const result = await ipIntelligence.downloadNow({ settings });
        const saved = saveIpInfoSettings(database, settings);
        sendJson(response, 200, {
          status: "ok",
          result,
          ...publicIpInfoSettings(saved),
          database: ipIntelligence.status()
        });
        return;
      }

      if (requestUrl.pathname === "/api/ip-info/update" && request.method === "POST") {
        const result = await ipIntelligence.checkForUpdate({ force: true, install: true });
        sendJson(response, 200, { status: "ok", result, database: ipIntelligence.status() });
        return;
      }

      if (requestUrl.pathname === "/api/ip-info/database" && request.method === "PUT") {
        const bytes = await readBinaryBody(request, 64 * 1024 * 1024);
        if (!bytes.length) throw Object.assign(new Error("请选择 ip2region_v4.xdb 数据库文件"), { statusCode: 400 });
        let fileName = "ip2region_v4.xdb";
        try {
          fileName = decodeURIComponent(String(request.headers["x-file-name"] || "ip2region_v4.xdb")).slice(0, 200);
        } catch {
          throw Object.assign(new Error("数据库文件名编码无效"), { statusCode: 400 });
        }
        const databaseStatus = await ipIntelligence.upload(bytes, fileName);
        sendJson(response, 200, { status: "ok", database: databaseStatus });
        return;
      }

      if (requestUrl.pathname === "/api/ip-info" && request.method === "GET") {
        const value = String(requestUrl.searchParams.get("value") || requestUrl.searchParams.get("ip") || "").trim();
        const resolved = await resolveLookupTargets(value, { resolver: options.ipResolver });
        if (!resolved.ips.length) {
          const settings = ipInfoSettings(database);
          sendJson(response, 200, {
            enabled: settings.enabled, provider: "ip2region", database: ipIntelligence.status(),
            inputType: resolved.inputType, resolvedFrom: resolved.hostname, error: resolved.error, items: []
          });
          return;
        }
        const force = requestUrl.searchParams.get("refresh") === "1";
        const items = await Promise.all(resolved.ips.map(async (ip) => {
          try { return { ...await ipIntelligence.lookup(ip, force), resolvedFrom: resolved.hostname }; }
          catch (error) { return { ip, resolvedFrom: resolved.hostname, public: true, source: "ip2region", error: String(error?.message || "查询失败") }; }
        }));
        const settings = ipInfoSettings(database);
        sendJson(response, 200, {
          enabled: settings.enabled, provider: "ip2region", database: ipIntelligence.status(), inputType: resolved.inputType,
          resolvedFrom: resolved.hostname, error: "", items
        });
        return;
      }

      if (requestUrl.pathname === "/api/ip-info/batch" && request.method === "POST") {
        const settings = ipInfoSettings(database);
        const body = await readJsonBody(request);
        const values = Array.isArray(body?.values) ? body.values.slice(0, 24) : [];
        const uniqueIps = [];
        const resultValues = [];
        const seenValues = new Set();
        for (const original of values) {
          const value = String(original || "").trim().slice(0, 2048);
          if (!value || seenValues.has(value)) continue;
          seenValues.add(value);
          const ips = extractAnswerIps(value, 2);
          if (!ips.length) continue;
          resultValues.push({ value, ips });
          for (const ip of ips) {
            if (!uniqueIps.includes(ip)) uniqueIps.push(ip);
            if (uniqueIps.length >= 8) break;
          }
          if (uniqueIps.length >= 8) break;
        }
        const ipResults = new Map();
        await Promise.all(uniqueIps.map(async (ip) => {
          try { ipResults.set(ip, await ipIntelligence.lookup(ip, false)); }
          catch (error) { ipResults.set(ip, { ip, public: true, source: "ip2region", error: String(error?.message || "查询失败") }); }
        }));
        sendJson(response, 200, {
          enabled: settings.enabled,
          provider: "ip2region",
          database: ipIntelligence.status(),
          results: resultValues.map((entry) => ({
            value: entry.value,
            items: entry.ips.map((ip) => ipResults.get(ip)).filter(Boolean)
          }))
        });
        return;
      }

      if (requestUrl.pathname === "/api/notifications" && request.method === "GET") {
        const states = database.prepare(`
          SELECT event_key, title, status, first_seen_at, last_seen_at, last_sent_at, recovered_at
          FROM notification_event_state ORDER BY last_seen_at DESC LIMIT 20
        `).all().map((row) => ({
          key: String(row.event_key), title: String(row.title), status: String(row.status),
          firstSeenAt: String(row.first_seen_at), lastSeenAt: String(row.last_seen_at),
          lastSentAt: String(row.last_sent_at), recoveredAt: String(row.recovered_at)
        }));
        sendJson(response, 200, { settings: notificationSettings(database), channels: listTelegramChannels(database), events: states });
        return;
      }

      if (requestUrl.pathname === "/api/notification-settings" && request.method === "PUT") {
        const settings = saveNotificationSettings(database, await readJsonBody(request));
        sendJson(response, 200, { status: "ok", settings });
        setTimeout(runNotificationCheck, 0);
        return;
      }

      if (requestUrl.pathname === "/api/notification-channels" && request.method === "POST") {
        if (listTelegramChannels(database, true).length >= 5) {
          sendJson(response, 400, { error: "Telegram 通知渠道最多保存 5 个" });
          return;
        }
        const channel = normalizeTelegramChannel(await readJsonBody(request));
        const now = new Date().toISOString();
        const result = database.prepare(`
          INSERT INTO telegram_channels (name, bot_token, chat_id, api_base_url, enabled, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(channel.name, channel.botToken, channel.chatId, channel.apiBaseUrl, channel.enabled ? 1 : 0, now, now);
        sendJson(response, 201, { status: "ok", id: Number(result.lastInsertRowid), channels: listTelegramChannels(database) });
        return;
      }

      if (requestUrl.pathname === "/api/notification-channels/duplicate" && request.method === "POST") {
        const channels = listTelegramChannels(database, true);
        if (channels.length >= 5) {
          sendJson(response, 400, { error: "Telegram 通知渠道最多保存 5 个" });
          return;
        }
        const id = clampInteger(requestUrl.searchParams.get("id"), 1, Number.MAX_SAFE_INTEGER, 0);
        const source = channels.find((item) => item.id === id);
        if (!source) {
          sendJson(response, 404, { error: "通知渠道不存在" });
          return;
        }
        const now = new Date().toISOString();
        const name = `${source.name} 副本`.slice(0, 40);
        const result = database.prepare(`
          INSERT INTO telegram_channels (name, bot_token, chat_id, api_base_url, enabled, created_at, updated_at)
          VALUES (?, ?, ?, ?, 0, ?, ?)
        `).run(name, source.botToken, source.chatId, source.apiBaseUrl, now, now);
        sendJson(response, 201, { status: "ok", id: Number(result.lastInsertRowid), channels: listTelegramChannels(database) });
        return;
      }

      if (requestUrl.pathname === "/api/notification-channels" && request.method === "PUT") {
        const id = clampInteger(requestUrl.searchParams.get("id"), 1, Number.MAX_SAFE_INTEGER, 0);
        const existingRow = id ? database.prepare("SELECT * FROM telegram_channels WHERE id = ?").get(id) : null;
        if (!existingRow) {
          sendJson(response, 404, { error: "通知渠道不存在" });
          return;
        }
        const existing = {
          name: existingRow.name, botToken: existingRow.bot_token, chatId: existingRow.chat_id,
          apiBaseUrl: existingRow.api_base_url, enabled: Boolean(existingRow.enabled)
        };
        const channel = normalizeTelegramChannel(await readJsonBody(request), existing);
        database.prepare(`
          UPDATE telegram_channels SET name = ?, bot_token = ?, chat_id = ?, api_base_url = ?, enabled = ?, updated_at = ?
          WHERE id = ?
        `).run(channel.name, channel.botToken, channel.chatId, channel.apiBaseUrl, channel.enabled ? 1 : 0, new Date().toISOString(), id);
        sendJson(response, 200, { status: "ok", channels: listTelegramChannels(database) });
        return;
      }

      if (requestUrl.pathname === "/api/notification-channels" && request.method === "DELETE") {
        const id = clampInteger(requestUrl.searchParams.get("id"), 1, Number.MAX_SAFE_INTEGER, 0);
        const result = id ? database.prepare("DELETE FROM telegram_channels WHERE id = ?").run(id) : { changes: 0 };
        sendJson(response, 200, { status: "ok", deleted: Number(result.changes || 0), channels: listTelegramChannels(database) });
        return;
      }

      if (requestUrl.pathname === "/api/notification-test" && request.method === "POST") {
        const id = clampInteger(requestUrl.searchParams.get("id"), 1, Number.MAX_SAFE_INTEGER, 0);
        const channel = listTelegramChannels(database, true).find((item) => item.id === id);
        if (!channel) {
          sendJson(response, 404, { error: "通知渠道不存在" });
          return;
        }
        try {
          await sendTelegramMessage(channel, notificationText({
            title: "Telegram 通知测试成功", detail: "DNS 查询台已能向此会话发送消息。",
            severity: "info", at: new Date().toISOString()
          }), { sender: options.telegramSender });
          database.prepare("UPDATE telegram_channels SET last_tested_at = ?, last_error = '' WHERE id = ?")
            .run(new Date().toISOString(), id);
          sendJson(response, 200, { status: "ok", message: "测试消息已发送", channels: listTelegramChannels(database) });
        } catch (error) {
          database.prepare("UPDATE telegram_channels SET last_tested_at = ?, last_error = ? WHERE id = ?")
            .run(new Date().toISOString(), String(error?.message || "发送失败").slice(0, 300), id);
          throw Object.assign(new Error(error?.message || "测试发送失败"), { statusCode: 502 });
        }
        return;
      }

      if (requestUrl.pathname === "/api/stat-exclusions" && request.method === "GET") {
        sendJson(response, 200, { rules: listStatisticExclusions(database) });
        return;
      }

      if (requestUrl.pathname === "/api/behavior/settings" && request.method === "GET") {
        sendJson(response, 200, behaviorSettings(database));
        return;
      }

      if (requestUrl.pathname === "/api/domain-intelligence/status" && request.method === "GET") {
        sendJson(response, 200, domainLearning.status());
        return;
      }

      if (requestUrl.pathname === "/api/behavior/settings" && request.method === "PUT") {
        const settings = saveBehaviorSettings(database, await readJsonBody(request));
        behaviorCache.clear();
        sendJson(response, 200, settings);
        return;
      }

      if (requestUrl.pathname === "/api/stat-exclusions" && request.method === "POST") {
        const rule = normalizeStatisticExclusion(await readJsonBody(request));
        const existingCount = Number(database.prepare("SELECT COUNT(*) AS total FROM statistic_exclusions").get()?.total || 0);
        if (existingCount >= 200) {
          sendJson(response, 400, { error: "统计排除规则最多保存 200 条" });
          return;
        }
        const duplicate = database.prepare("SELECT id FROM statistic_exclusions WHERE rule_type = ? AND rule_value = ?").get(rule.type, rule.value);
        if (duplicate) {
          sendJson(response, 409, { error: "相同的统计排除规则已经存在" });
          return;
        }
        const result = database.prepare(`
          INSERT INTO statistic_exclusions (rule_type, rule_value, created_at) VALUES (?, ?, ?)
        `).run(rule.type, rule.value, new Date().toISOString());
        clearAnalyticsCaches();
        sendJson(response, 201, { status: "ok", id: Number(result.lastInsertRowid), ...rule, rules: listStatisticExclusions(database) });
        return;
      }

      if (requestUrl.pathname === "/api/stat-exclusions" && request.method === "DELETE") {
        const id = clampInteger(requestUrl.searchParams.get("id"), 1, Number.MAX_SAFE_INTEGER, 0);
        if (!id) {
          sendJson(response, 400, { error: "缺少统计排除规则 ID" });
          return;
        }
        const result = database.prepare("DELETE FROM statistic_exclusions WHERE id = ?").run(id);
        if (result.changes) clearAnalyticsCaches();
        sendJson(response, 200, { status: "ok", deleted: Number(result.changes || 0), rules: listStatisticExclusions(database) });
        return;
      }

      if (requestUrl.pathname === "/api/settings-backup" && request.method === "GET") {
        sendJson(response, 200, settingsBackupPayload(database, request));
        return;
      }

      if (requestUrl.pathname === "/api/settings-snapshots" && request.method === "GET") {
        sendJson(response, 200, {
          apiVersion: API_VERSION,
          appVersion: APP_VERSION,
          snapshots: listSettingsSnapshots(configPath).map(publicSettingsSnapshot)
        });
        return;
      }

      if (requestUrl.pathname.startsWith("/api/settings-snapshots/") && request.method === "GET") {
        const name = decodeURIComponent(requestUrl.pathname.slice("/api/settings-snapshots/".length));
        if (!/^settings-before-restore-[A-Za-z0-9._-]+\.json$/.test(name)) {
          sendJson(response, 400, { error: "快照名称无效" });
          return;
        }
        const directory = settingsSnapshotDirectory(configPath);
        const target = directory ? path.join(directory, name) : "";
        if (!target || !existsSync(target)) {
          sendJson(response, 404, { error: "设置快照不存在" });
          return;
        }
        const payload = JSON.parse(await readFile(target, "utf8"));
        sendJson(response, 200, payload);
        return;
      }

      if (requestUrl.pathname === "/api/settings-backup" && request.method === "PUT") {
        const backup = await readJsonBody(request);
        if (backup.format !== "dns-query-ui-settings" || ![2, 3, 4].includes(Number(backup.version))) {
          sendJson(response, 400, { error: "仅支持 v2/v3/v4 DNS 查询台设置备份；更早格式请先通过 4.9.x 转换" });
          return;
        }
        const settings = normalizeIntegrationInput(backup.settings || {}, database, request);
        if (!Array.isArray(backup.clientNotes) || backup.clientNotes.length > 10000) {
          sendJson(response, 400, { error: "客户端备注格式无效或数量过多" });
          return;
        }
        const statisticExclusions = Array.isArray(backup.statisticExclusions)
          ? backup.statisticExclusions.map(normalizeStatisticExclusion)
          : [];
        if (statisticExclusions.length > 200) {
          sendJson(response, 400, { error: "备份中的统计排除规则超过 200 条" });
          return;
        }
        const notes = new Map();
        for (const item of backup.clientNotes) {
          const clientIp = String(item?.clientIp || "").trim();
          const note = String(item?.note || "").trim();
          if (!clientIp || clientIp.length > 128 || !note || note.length > 80) {
            sendJson(response, 400, { error: "备份中包含无效的客户端备注" });
            return;
          }
          const deviceType = item?.deviceType ?? "auto";
          if (!CLIENT_DEVICE_TYPES.has(deviceType)) {
            sendJson(response, 400, { error: "备份包含无效的设备类型" });
            return;
          }
          notes.set(clientIp, { note, guardianEnabled: Boolean(item?.guardianEnabled), deviceType });
        }
        const restoredIpInfo = normalizeIpInfoSettings(backup.ipInfo || {}, ipInfoSettings(database));
        const restoredNotificationSettings = normalizeNotificationSettings(
          backup.notifications?.settings || {}, notificationSettings(database)
        );
        const restoredBehaviorSettings = normalizeBehaviorSettings(
          backup.behavior || {}, behaviorSettings(database)
        );
        const restoredChannels = Array.isArray(backup.notifications?.channels)
          ? backup.notifications.channels.map((channel) => normalizeTelegramChannel(channel))
          : null;
        if (restoredChannels && restoredChannels.length > 5) {
          sendJson(response, 400, { error: "备份中的 Telegram 渠道超过 5 个" });
          return;
        }
        const insertNote = database.prepare(`
          INSERT INTO client_notes (client_ip, note, guardian_enabled, updated_at) VALUES (?, ?, ?, ?)
        `);
        const insertExclusion = database.prepare(`
          INSERT OR IGNORE INTO statistic_exclusions (rule_type, rule_value, created_at) VALUES (?, ?, ?)
        `);
        const snapshot = createPreRestoreSnapshot(database, request, configPath);
        database.exec("BEGIN IMMEDIATE");
        try {
          saveIntegrationSettings(database, settings);
          database.exec("DELETE FROM client_notes");
          database.exec("DELETE FROM statistic_exclusions");
          if (restoredChannels) database.exec("DELETE FROM telegram_channels");
          const updatedAt = new Date().toISOString();
          for (const [clientIp, item] of notes) insertNote.run(clientIp, item.note, item.guardianEnabled ? 1 : 0, updatedAt);
          saveClientDeviceTypes(database, Object.fromEntries([...notes].filter(([, item]) => item.deviceType !== "auto").map(([ip, item]) => [ip, item.deviceType])));
          for (const rule of statisticExclusions) insertExclusion.run(rule.type, rule.value, updatedAt);
          saveIpInfoSettings(database, restoredIpInfo);
          saveNotificationSettings(database, restoredNotificationSettings);
          saveBehaviorSettings(database, restoredBehaviorSettings);
          if (restoredChannels) {
            const insertChannel = database.prepare(`
              INSERT INTO telegram_channels (name, bot_token, chat_id, api_base_url, enabled, created_at, updated_at)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `);
            for (const channel of restoredChannels) {
              insertChannel.run(channel.name, channel.botToken, channel.chatId, channel.apiBaseUrl, channel.enabled ? 1 : 0, updatedAt, updatedAt);
            }
          }
          database.exec("COMMIT");
        } catch (error) {
          database.exec("ROLLBACK");
          throw error;
        }
        clearAnalyticsCaches();
        sendJson(response, 200, {
          status: "ok",
          restoredNotes: notes.size,
          restoredExclusions: statisticExclusions.length,
          restoredNotificationChannels: restoredChannels?.length || 0,
          preRestoreSnapshot: publicSettingsSnapshot(snapshot)
        });
        return;
      }

      if (requestUrl.pathname === "/api/logs" && request.method === "DELETE") {
        const input = await readJsonBody(request);
        const scope = input.scope === "all" ? "all" : "older";
        if (String(input.confirmation || "") !== "清理日志") {
          sendJson(response, 400, { error: "缺少日志清理确认" });
          return;
        }
        let deleted;
        if (scope === "all") {
          deleted = (await logs.clearAll()).deleted;
        } else {
          const days = clampInteger(input.days, 1, 3650, 30);
          const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
          deleted = (await logs.deleteBefore(cutoff)).deleted;
        }
        clearAnalyticsCaches();
        const remaining = Number((await logs.status()).total || 0);
        sendJson(response, 200, { status: "ok", deleted, remaining });
        return;
      }

      if (requestUrl.pathname === "/api/homepage" && request.method === "GET") {
        const homepageResult = await homepageCache.getOrCreate("24h", async () => {
          const generatedAt = new Date();
          const homepageStart = new Date(generatedAt.getTime() - 24 * 60 * 60 * 1000).toISOString();
          const homepageEnd = generatedAt.toISOString();
          const [metrics, current, severeEvents] = await Promise.all([
            homepageMetricsData(database, logs, generatedAt),
            currentHealthCache.getOrCreate(
              "current",
              () => maintenanceCurrentData(database, logs, generatedAt)
            ).then((result) => result.value),
            incidentData(database, logs, { diagnostic: "severe", page: 1, pageSize: 10 }, homepageStart, homepageEnd)
          ]);
          metrics.metrics.severeRecords = severeEvents.stats.records;
          metrics.metrics.severeEvents = severeEvents.stats.events;
          metrics.metrics.severeCriticalEvents = severeEvents.stats.critical;
          metrics.metrics.severeWarningEvents = severeEvents.stats.warning;
          metrics.metrics.severeInfoEvents = severeEvents.stats.info;
          const currentCompleteness = collectionGapSummary(
            database,
            new Date(generatedAt.getTime() - 15 * 60000),
            generatedAt
          );
          const previousCompleteness = collectionGapSummary(
            database,
            new Date(generatedAt.getTime() - 30 * 60000),
            new Date(generatedAt.getTime() - 15 * 60000),
            { includeSilence: false }
          );
          const health = buildCurrentHealth(
            current,
            { actionableRate: null, p95Rtt: null, sampleCount: 0, gapSamplesSkipped: 0 },
            {
              current: publicGapSummary(currentCompleteness),
              previous: publicGapSummary(previousCompleteness)
            }
          );
          const lastIngestAt = getSetting(database, "last_ingest_at", "");
          const ingestAgeSeconds = lastIngestAt
            ? Math.max(0, Math.round((generatedAt.getTime() - new Date(lastIngestAt).getTime()) / 1000))
            : null;
          const ingestState = ingestAgeSeconds === null
            ? "unknown"
            : ingestAgeSeconds <= 300
              ? "fresh"
              : ingestAgeSeconds <= 1800
                ? "quiet"
                : "stale";
          const statusLabels = {
            healthy: "正常",
            observe: "观察",
            warning: "警告",
            critical: "严重",
            incomplete: "数据不完整"
          };
          return {
            version: APP_VERSION,
            apiVersion: API_VERSION,
            schemaVersion: SQLITE_SCHEMA_VERSION,
            generatedAt: generatedAt.toISOString(),
            status: health.status,
            statusLabel: statusLabels[health.status] || "未知",
            statusTitle: health.title,
            range: metrics.range,
            metrics: metrics.metrics,
            completeness: metrics.completeness,
            ingest: {
              state: ingestState,
              lastAt: lastIngestAt,
              ageSeconds: ingestAgeSeconds
            },
            runtime: {
              startedAt: serviceStartedAt,
              uptimeSeconds: Math.max(
                0,
                Math.round((generatedAt.getTime() - new Date(serviceStartedAt).getTime()) / 1000)
              )
            },
            cacheSeconds: 60
          };
        });
        response.setHeader("X-DNS-Homepage-Cache", homepageResult.hit ? "HIT" : "MISS");
        sendJson(response, 200, homepageResult.value);
        return;
      }

      if (requestUrl.pathname === "/api/dashboard" && request.method === "GET") {
        const rangeKey = requestUrl.searchParams.get("range") || "24h";
        const from = requestUrl.searchParams.get("from");
        const to = requestUrl.searchParams.get("to");
        const cacheKey = JSON.stringify([rangeKey, rangeKey === "custom" ? from : null, rangeKey === "custom" ? to : null,
          rangeKey === "24h" ? Math.floor((new Date().getTime() - 1) / hourMs) :
            rangeKey === "1y" ? dashboardWindow("1y").startDate.toISOString() : null]);
        const started = performance.now();
        const dashboardResult = await dashboardCache.getOrCreate(cacheKey, async () => {
          dashboardReaders++;
          try {
            return await dashboardData(database, logs, rangeKey, from, to);
          } finally {
            dashboardReaders--;
          }
        });
        response.setHeader("X-DNS-Cache", dashboardResult.hit ? "HIT" : "MISS");
        response.setHeader("Server-Timing", "dashboard;dur=" + (performance.now() - started).toFixed(1));
        if (process.env.DASHBOARD_PROFILE === "1") console.error(JSON.stringify({
          kind: "dashboard_request", range: rangeKey, cache: dashboardResult.hit ? "HIT" : "MISS",
          durationMs: Math.round(performance.now() - started)
        }));
        const displayRules=behaviorSettings(database).guardian.customRules;
        const decorateRaw=items=>(items||[]).map(item=>({...item,serviceDisplay:describeDomain(item.value,displayRules)}));
        const topDomainsDecorated=decorateRaw(dashboardResult.value.topDomains);
        const topBlockedDecorated=decorateRaw(dashboardResult.value.topBlocked);
        const unknownTop=[...topDomainsDecorated,...topBlockedDecorated]
          .filter(item=>!item.serviceDisplay?.known && item.value)
          .map(item=>item.value);
        if (unknownTop.length && (unifiedCandidate.status().loaded || dqiManager.status().enabled)) {
          const dqiHits=new Map();
          if (unifiedCandidate.status().loaded) {
            for (const [domain, hit] of unifiedCandidate.lookupCoreBatch(unknownTop)) {
              if (hit?.status === "resolved" && hit?.primary_service) dqiHits.set(domain, hit);
            }
          }
          const remainingTop=unknownTop.filter(name=>!dqiHits.has(String(name||"").trim().toLowerCase().replace(/^\.+|\.+$/g,"")));
          if (remainingTop.length && dqiManager.status().enabled) {
            const legacyHits=await dqiManager.lookupDomains(remainingTop);
            for (const [domain, hit] of legacyHits) {
              if (!dqiHits.has(domain) && hit?.primary_service) dqiHits.set(domain, hit);
            }
          }
          if (dqiHits.size) {
            const applyDqi=items=>items.map(item=>{
              if (item.serviceDisplay?.known) return item;
              const hit=dqiHits.get(String(item.value||"").trim().toLowerCase().replace(/^\.+|\.+$/g,""));
              if (!hit?.primary_service) return item;
              const rawCat=String(hit.primary_category||"").trim().toLowerCase();
              const cat=Object.hasOwn(DOMAIN_CATEGORY_LABELS, rawCat) ? rawCat : "general";
              return {
                ...item,
                serviceDisplay:{
                  ...item.serviceDisplay,
                  serviceId:`dqi:${hit.primary_service}`,
                  service:hit.primary_service,
                  vendor:hit.primary_provider||hit.provider||hit.primary_service,
                  category:cat,
                  categoryLabel:DOMAIN_CATEGORY_LABELS[cat]||"常规服务",
                  known:true,
                  source:"dqi",
                  confidence:"inferred",
                  categorySource:"dqi"
                }
              };
            });
            sendJson(response, 200, {...dashboardResult.value,topDomains:applyDqi(topDomainsDecorated),topBlocked:applyDqi(topBlockedDecorated)});
            return;
          }
        }
        sendJson(response, 200, {...dashboardResult.value,topDomains:topDomainsDecorated,topBlocked:topBlockedDecorated});
        return;
      }

      if ((requestUrl.pathname === "/api/behavior" || requestUrl.pathname.startsWith("/api/behavior/client/")) && request.method === "GET") {
        const settings = behaviorSettings(database);
        const requestedWindow = requestUrl.searchParams.get("window") || "";
        if (requestedWindow && !isBehaviorWindow(requestedWindow)) {
          sendJson(response, 400, { error: "行为时间窗口无效；仅支持 6h、24h、3d、7d" });
          return;
        }
        const behaviorProfile = resolveBehaviorWindow(settings, requestedWindow);
        if (!settings.enabled) {
          sendJson(response, 200, {
            generatedAt: new Date().toISOString(), disabled: true, settings,
            summary: { totalClients: 0, stable: 0, observe: 0, anomalous: 0, high: 0, learning: 0, guardianDevices: 0, guardianAttention: 0, explicitHighRisk: 0, explicitHighRiskActual: 0, explicitHighRiskBlocked: 0 },
            clients: [],
            intelligence: domainLearning.status(),
            range: { key: behaviorProfile.key, label: behaviorProfile.label, comparisonLabel: behaviorProfile.comparisonLabel },
            performance: { onDemand: true, cacheSeconds: settings.cacheSeconds, queryCount: 0 },
            dqiExportAvailable: process.env.DQI_BEHAVIOR_EXPORT === '1' && Boolean(username && password)
          });
          return;
        }
        const cacheBucket = Math.floor(Date.now() / (settings.cacheSeconds * 1000));
        const cacheKey = [
          behaviorProfile.key,
          behaviorProfile.currentHours,
          behaviorProfile.baselineDays,
          behaviorProfile.baselineMode,
          settings.minimumQueries,
          cacheBucket
        ].join(":");
        if (requestUrl.searchParams.get("refresh") === "1" && !behaviorCache.isPending(cacheKey)) {
          behaviorCache.delete(cacheKey);
        }
        const behaviorResult = await behaviorCache.getOrCreate(cacheKey, () => behaviorAnalysis({
          logs,
          exclusionFilter: statisticsExclusionFilter(database),
          settings,
          notes: listClientNotes(database),
          now: new Date(),
          window: requestedWindow,
          intelligence: domainLearning.status()
        }));
        const evidenceController = new AbortController();
        const stopEvidence = () => evidenceController.abort();
        response.once("close", stopEvidence);
        if (response.destroyed) stopEvidence();
        const fallbackEvidence = () => evidenceController.signal.aborted ? behaviorResult.value :
          dqiManager.enrich(behaviorResult.value, dqiOverrideVersion(settings,domainLearning.status()));
        const unifiedLoaded = unifiedCandidate.status().loaded;
        const behaviorWithEvidence = await (unifiedLoaded
          ? unifiedCandidate.enrich(behaviorResult.value, {signal:evidenceController.signal}).catch(error =>
              ["DQI_UNIFIED_QUEUE_FULL", "DQI_UNIFIED_BATCH_INVALID", "DQI_UNIFIED_READER_TIMEOUT",
                "DQI_UNIFIED_READER_CHANGED", "DQI_UNIFIED_READER_CANCELLED"].includes(error?.code)
                ? behaviorResult.value : fallbackEvidence())
          : fallbackEvidence()).finally(() => response.removeListener("close", stopEvidence));
        if (response.destroyed) return;
        const behaviorWithAutoGroup = (unifiedLoaded && process.env.DQI_BEHAVIOR_AUTO_GROUP !== "0")
          ? promoteBehaviorDqiDisplay(behaviorWithEvidence)
          : behaviorWithEvidence;
        // Optional device glyph preferences live in existing SQLite settings. Read after
        // behavior cache lookup so editing a note does not wait for the 300s cache TTL.
        const withGuardianLabels={...behaviorWithAutoGroup,clients:behaviorWithAutoGroup.clients.map(client=>({...client,
          guardian:client.guardian?{...client.guardian,signals:(client.guardian.signals||[]).map(signal=>({...signal,
            samples:(signal.samples||[]).map(sample=>({...sample,serviceDisplay:describeDomain(sample.domain,settings.guardian.customRules)}))}))}:client.guardian}))};
        const behaviorWithDeviceTypes = attachBehaviorDeviceTypes(withGuardianLabels, clientDeviceTypes(database));
        response.setHeader("X-DNS-Behavior-Cache", behaviorResult.hit ? "HIT" : "MISS");
        if (requestUrl.pathname.startsWith("/api/behavior/client/")) {
          const clientIp = decodeURIComponent(requestUrl.pathname.slice("/api/behavior/client/".length)).trim();
          const client = behaviorWithDeviceTypes.clients.find((item) => item.clientIp === clientIp);
          if (!client) {
            sendJson(response, 404, { error: "当前行为窗口没有该客户端的数据" });
            return;
          }
          sendJson(response, 200, {
            generatedAt: behaviorResult.value.generatedAt,
            range: behaviorResult.value.range,
            settings: behaviorResult.value.settings,
            coverage: behaviorWithAutoGroup.coverage,
            intelligence: behaviorResult.value.intelligence,
            notes: behaviorResult.value.notes,
            performance: behaviorResult.value.performance,
            client,
            ...(behaviorWithDeviceTypes.dqiOverlay ? {dqiOverlay:behaviorWithDeviceTypes.dqiOverlay} : {}),
            ...(behaviorWithDeviceTypes.appCandidateOverlay ? {appCandidateOverlay:behaviorWithDeviceTypes.appCandidateOverlay} : {})
          });
          return;
        }
        sendJson(response, 200, {
          ...behaviorWithDeviceTypes,
          dqiExportAvailable: process.env.DQI_BEHAVIOR_EXPORT === '1' && Boolean(username && password)
        });
        return;
      }

      if (requestUrl.pathname === "/api/maintenance/current" && request.method === "GET") {
        const generatedAt = new Date();
        const currentResult = await currentHealthCache.getOrCreate(
          "current",
          () => maintenanceCurrentData(database, logs, generatedAt)
        );
        const baselineResult = await maintenanceBaselineCache.getOrCreate(
          "same-time-seven-day",
          () => maintenanceBaselineData(database, logs, generatedAt)
        );
        const incidentResult = await maintenanceHistoryCache.getOrCreate(
          "range=24h",
          () => maintenanceHistoryData(database, logs, "24h", null, null, generatedAt)
        );
        const storageResult = await storageStatusCache.getOrCreate("storage", storageStatus);
        const currentCompleteness = collectionGapSummary(
          database,
          new Date(generatedAt.getTime() - 15 * 60000),
          generatedAt
        );
        const previousCompleteness = collectionGapSummary(
          database,
          new Date(generatedAt.getTime() - 30 * 60000),
          new Date(generatedAt.getTime() - 15 * 60000),
          { includeSilence: false }
        );
        const completeness = {
          current: publicGapSummary(currentCompleteness),
          previous: publicGapSummary(previousCompleteness)
        };
        const lastIngestAt = getSetting(database, "last_ingest_at", "");
        const ingestAgeSeconds = lastIngestAt
          ? Math.max(0, Math.round((Date.now() - new Date(lastIngestAt).getTime()) / 1000))
          : null;
        const ingestState = ingestAgeSeconds === null
          ? "unknown"
          : ingestAgeSeconds <= 300
            ? "fresh"
            : ingestAgeSeconds <= 1800
              ? "quiet"
              : "stale";
        response.setHeader(
          "X-DNS-Maintenance-Current-Cache",
          [currentResult.hit, baselineResult.hit, incidentResult.hit, storageResult.hit].every(Boolean) ? "HIT" : "MISS"
        );
        sendJson(response, 200, {
          generatedAt: generatedAt.toISOString(),
          current: currentResult.value,
          health: buildCurrentHealth(currentResult.value, baselineResult.value, completeness),
          baseline: baselineResult.value,
          incidents: incidentResult.value.incidents,
          completeness,
          system: {
            ingest: {
              state: ingestState,
              lastAt: lastIngestAt,
              ageSeconds: ingestAgeSeconds,
              lastCount: Number(getSetting(database, "last_ingest_count", 0) || 0)
            },
            storage: {
              ...storageResult.value,
              ...storagePolicy()
            },
            maintenance: { ...maintenanceState },
            runtime: {
              version: APP_VERSION,
              startedAt: serviceStartedAt,
              uptimeSeconds: Math.max(
                0,
                Math.round((generatedAt.getTime() - new Date(serviceStartedAt).getTime()) / 1000)
              )
            }
          },
          performance: {
            currentCacheSeconds: 60,
            baselineCacheSeconds: 300,
            incidentCacheSeconds: 60,
            baselineSource: baselineResult.value.source
          }
        });
        return;
      }

      if (requestUrl.pathname === "/api/maintenance/history" && request.method === "GET") {
        const generatedAt = new Date();
        const rangeKey = requestUrl.searchParams.get("range") || "24h";
        const customStart = requestUrl.searchParams.get("from");
        const customEnd = requestUrl.searchParams.get("to");
        const historyKey = requestUrl.searchParams.toString();
        const historyResult = await maintenanceHistoryCache.getOrCreate(
          historyKey,
          () => maintenanceHistoryData(database, logs, rangeKey, customStart, customEnd, generatedAt)
        );
        response.setHeader("X-DNS-Maintenance-History-Cache", historyResult.hit ? "HIT" : "MISS");
        sendJson(response, 200, {
          generatedAt: generatedAt.toISOString(),
          history: historyResult.value,
          performance: { historyCacheSeconds: 60 }
        });
        return;
      }

      if (requestUrl.pathname === "/api/maintenance" && request.method === "GET") {
        const generatedAt = new Date();
        const rangeKey = requestUrl.searchParams.get("range") || "24h";
        const customStart = requestUrl.searchParams.get("from");
        const customEnd = requestUrl.searchParams.get("to");
        const historyKey = requestUrl.searchParams.toString();
        const currentResult = await currentHealthCache.getOrCreate(
          "current",
          () => maintenanceCurrentData(database, logs, generatedAt)
        );
        const baselineResult = await maintenanceBaselineCache.getOrCreate(
          "same-time-seven-day",
          () => maintenanceBaselineData(database, logs, generatedAt)
        );
        const historyResult = await maintenanceHistoryCache.getOrCreate(
          historyKey,
          () => maintenanceHistoryData(database, logs, rangeKey, customStart, customEnd, generatedAt)
        );
        const storageResult = await storageStatusCache.getOrCreate("storage", storageStatus);
        const currentCompleteness = collectionGapSummary(
          database,
          new Date(generatedAt.getTime() - 15 * 60000),
          generatedAt
        );
        const previousCompleteness = collectionGapSummary(
          database,
          new Date(generatedAt.getTime() - 30 * 60000),
          new Date(generatedAt.getTime() - 15 * 60000),
          { includeSilence: false }
        );
        const completeness = {
          current: publicGapSummary(currentCompleteness),
          previous: publicGapSummary(previousCompleteness),
          history: historyResult.value.completeness
        };
        const lastIngestAt = getSetting(database, "last_ingest_at", "");
        const ingestAgeSeconds = lastIngestAt
          ? Math.max(0, Math.round((Date.now() - new Date(lastIngestAt).getTime()) / 1000))
          : null;
        const ingestState = ingestAgeSeconds === null
          ? "unknown"
          : ingestAgeSeconds <= 300
            ? "fresh"
            : ingestAgeSeconds <= 1800
              ? "quiet"
              : "stale";
        response.setHeader(
          "X-DNS-Maintenance-Cache",
          [currentResult.hit, baselineResult.hit, historyResult.hit, storageResult.hit].every(Boolean) ? "HIT" : "MISS"
        );
        sendJson(response, 200, {
          generatedAt: generatedAt.toISOString(),
          current: currentResult.value,
          health: buildCurrentHealth(currentResult.value, baselineResult.value, completeness),
          baseline: baselineResult.value,
          history: historyResult.value,
          completeness,
          system: {
            worker: "healthy",
            ingest: {
              state: ingestState,
              lastAt: lastIngestAt,
              ageSeconds: ingestAgeSeconds,
              lastCount: Number(getSetting(database, "last_ingest_count", 0) || 0)
            },
            storage: {
              ...storageResult.value,
              ...storagePolicy()
            },
            maintenance: { ...maintenanceState },
            runtime: {
              version: APP_VERSION,
              startedAt: serviceStartedAt,
              uptimeSeconds: Math.max(
                0,
                Math.round((generatedAt.getTime() - new Date(serviceStartedAt).getTime()) / 1000)
              )
            }
          },
          performance: {
            currentCacheSeconds: 60,
            baselineCacheSeconds: 300,
            historyCacheSeconds: 60,
            baselineSource: baselineResult.value.source
          }
        });
        return;
      }

      if (requestUrl.pathname === "/api/diagnostic-analysis" && request.method === "GET") {
        const cacheKey = requestUrl.searchParams.toString();
        const result = await diagnosticAnalysisCache.getOrCreate(
          cacheKey,
          () => diagnosticAnalysisData(
            database,
            logs,
            requestUrl.searchParams.get("diagnostic") || "",
            requestUrl.searchParams.get("from"),
            requestUrl.searchParams.get("to")
          )
        );
        response.setHeader("X-DNS-Diagnostic-Cache", result.hit ? "HIT" : "MISS");
        sendJson(response, 200, result.value);
        return;
      }

      if (requestUrl.pathname === "/api/rankings" && request.method === "GET") {
        const cacheKey = requestUrl.searchParams.toString();
        let data = rankingCache.get(cacheKey);
        response.setHeader("X-DNS-Cache", data === undefined ? "MISS" : "HIT");
        if (data === undefined) {
          data = await rankingData(
            database,
            logs,
            requestUrl.searchParams.get("type") || "",
            requestUrl.searchParams.get("range") || "24h",
            requestUrl.searchParams.get("from"),
            requestUrl.searchParams.get("to"),
            requestUrl.searchParams.get("page"),
            requestUrl.searchParams.get("pageSize")
          );
          rankingCache.set(cacheKey, data);
        }
        sendJson(response, 200, data);
        return;
      }

      if (requestUrl.pathname === "/api/client-notes" && request.method === "GET") {
        sendJson(response, 200, { notes: listClientNotes(database) });
        return;
      }

      if (requestUrl.pathname === "/api/client-notes" && request.method === "PUT") {
        const input = await readJsonBody(request);
        const clientIp = String(input.clientIp || "").trim();
        const originalClientIp = String(input.originalClientIp || "").trim();
        const note = String(input.note || "").trim();
        const previousNote = database.prepare("SELECT guardian_enabled FROM client_notes WHERE client_ip = ?")
          .get(originalClientIp || clientIp);
        const guardianEnabled = input.guardianEnabled === undefined
          ? Boolean(previousNote?.guardian_enabled)
          : Boolean(input.guardianEnabled);
        const existingDeviceTypes = clientDeviceTypes(database);
        const existingDeviceIdentities = clientDeviceIdentities(database);
        const deviceType = input.deviceType === undefined
          ? (existingDeviceTypes[originalClientIp || clientIp] || "auto") : input.deviceType;
        if (!CLIENT_DEVICE_TYPES.has(deviceType)) {
          sendJson(response, 400, { error: "不支持的设备类型" });
          return;
        }
        if (!clientIp || clientIp.length > 128) {
          sendJson(response, 400, { error: "客户端地址无效" });
          return;
        }
        if (!note || note.length > 80) {
          sendJson(response, 400, { error: "备注不能为空且不能超过 80 个字符" });
          return;
        }
        const updatedAt = new Date().toISOString();
        if (originalClientIp && originalClientIp !== clientIp) {
          const original = database.prepare("SELECT client_ip FROM client_notes WHERE client_ip = ?").get(originalClientIp);
          if (!original) {
            sendJson(response, 404, { error: "原客户端备注不存在，请刷新后重试" });
            return;
          }
          const duplicate = database.prepare("SELECT client_ip FROM client_notes WHERE client_ip = ?").get(clientIp);
          if (duplicate) {
            sendJson(response, 409, { error: "新客户端 IP 已经存在备注" });
            return;
          }
          database.prepare(`
            UPDATE client_notes SET client_ip = ?, note = ?, guardian_enabled = ?, updated_at = ? WHERE client_ip = ?
          `).run(clientIp, note, guardianEnabled ? 1 : 0, updatedAt, originalClientIp);
        } else {
          database.prepare(`
            INSERT INTO client_notes (client_ip, note, guardian_enabled, updated_at) VALUES (?, ?, ?, ?)
            ON CONFLICT(client_ip) DO UPDATE SET
              note = excluded.note,
              guardian_enabled = excluded.guardian_enabled,
              updated_at = excluded.updated_at
          `).run(clientIp, note, guardianEnabled ? 1 : 0, updatedAt);
        }
        saveClientDeviceTypes(database, updateClientDeviceTypes(existingDeviceTypes, { clientIp, originalClientIp, deviceType }));
        const nextIdentities = updateClientDeviceIdentities(existingDeviceIdentities, { clientIp, originalClientIp });
        saveClientDeviceIdentities(database, ensureClientDeviceIdentities(nextIdentities, [clientIp], randomUUID));
        clearAnalyticsCaches();
        sendJson(response, 200, { status: "ok", clientIp, note, guardianEnabled, deviceType, updatedAt, originalClientIp: originalClientIp || clientIp });
        return;
      }

      if (requestUrl.pathname === "/api/client-notes" && request.method === "DELETE") {
        const clientIp = String(requestUrl.searchParams.get("clientIp") || "").trim();
        if (!clientIp) {
          sendJson(response, 400, { error: "缺少客户端地址" });
          return;
        }
        const result = database.prepare("DELETE FROM client_notes WHERE client_ip = ?").run(clientIp);
        if (result.changes) {
          const types = clientDeviceTypes(database); delete types[clientIp]; saveClientDeviceTypes(database, types);
          const identities = clientDeviceIdentities(database); delete identities[clientIp]; saveClientDeviceIdentities(database, identities);
        }
        if (result.changes) clearAnalyticsCaches();
        sendJson(response, 200, { status: "ok", deleted: Number(result.changes || 0) });
        return;
      }

      if (requestUrl.pathname === "/api/knowledge-detail" && request.method === "POST") {
        if (!knowledgeAvailable() || (request.headers["sec-fetch-site"] && request.headers["sec-fetch-site"] !== "same-origin")) {
          sendJson(response, 404, { error: "接口不存在" });
          return;
        }
        response.setHeader("Cache-Control", "private, no-store");
        const input = await readJsonBody(request);
        if (!input || !/^[a-f0-9]{64}$/.test(input.id || "") ||
          Object.keys(input).some(key => key !== "id" && key !== "time") ||
          (input.time && !normalizeTime(input.time, ""))) {
          sendJson(response, 400, { error: "日志标识无效" });
          return;
        }
        const row = await logs.detail(input.id, input.time ? normalizeTime(input.time, "") : "");
        if (!row) {
          sendJson(response, 404, { error: "日志不存在或已被清理" });
          return;
        }
        let view = null;
        try {
          // Authority and the queried hostname are derived on the server.
          // The research adapter can only return a display-only detail panel.
          const domain = normalizeDnsEntry(JSON.parse(row.rawJson))?.qname;
          if (domain) view = await knowledgeResearch.detail(domain);
        } catch { /* Optional research fails closed. */ }
        sendJson(response, 200, { knowledge: view });
        return;
      }

      if (requestUrl.pathname === "/api/log-detail" && request.method === "GET") {
        const eventHash = String(requestUrl.searchParams.get("id") || "").trim().toLowerCase();
        if (!/^[a-f0-9]{64}$/.test(eventHash)) {
          sendJson(response, 400, { error: "日志标识无效" });
          return;
        }
        if (requestUrl.searchParams.get("context") === "1") {
          const context = await logContextData(logs, eventHash);
          if (!context) {
            sendJson(response, 404, { error: "日志不存在或已被清理" });
            return;
          }
          sendJson(response, 200, { id: eventHash, ...context });
          return;
        }
        const detail = await logs.detail(eventHash, requestUrl.searchParams.get("time") || "");
        if (!detail) {
          sendJson(response, 404, { error: "日志不存在或已被清理" });
          return;
        }
        let raw;
        try {
          raw = JSON.parse(detail.rawJson);
        } catch {
          raw = detail.rawJson;
        }
        sendJson(response, 200, { id: eventHash, archived: Boolean(detail.archived), raw });
        return;
      }

      if (requestUrl.pathname === "/api/incidents" && request.method === "POST") {
        const input = await readJsonBody(request);
        const start = input.from ? normalizeTime(input.from, "") : "";
        const end = input.to ? normalizeTime(input.to, "") : "";
        if (input.from && !start) throw Object.assign(new Error("开始时间格式无效"), { statusCode: 400 });
        if (input.to && !end) throw Object.assign(new Error("结束时间格式无效"), { statusCode: 400 });
        if (start && end && new Date(start) > new Date(end)) {
          throw Object.assign(new Error("开始时间不能晚于结束时间"), { statusCode: 400 });
        }
        const search = String(input.search || "").trim().toLowerCase();
        let filterInput = input;
        if (search) {
          const searchClientIps = database.prepare(`
            SELECT client_ip FROM client_notes WHERE LOWER(note) LIKE ? LIMIT 100
          `).all(`%${search}%`).map((row) => String(row.client_ip || ""));
          filterInput = { ...input, searchClientIps };
        }
        const cacheKey = JSON.stringify({ input: filterInput, start, end, exclusions: listStatisticExclusions(database) });
        const result = await incidentCache.getOrCreate(cacheKey, () => incidentData(database, logs, filterInput, start, end));
        response.setHeader("X-DNS-Incident-Cache", result.hit ? "HIT" : "MISS");
        sendJson(response, 200, result.value);
        return;
      }

      if (requestUrl.pathname === "/api/query/display" && request.method === "POST") {
        const requestSite = request.headers["sec-fetch-site"];
        if (requestSite && requestSite !== "same-origin") {
          sendJson(response, 403, {error:"仅允许同源操作"});
          return;
        }
        const input = JSON.parse((await readBody(request, 4096)) || "{}");
        if (typeof input?.ticket !== "string" || !/^[a-f0-9-]{36}$/.test(input.ticket) ||
            !Array.isArray(input.visible) || input.visible.length > 64) {
          sendJson(response, 400, {error:"展示补全请求无效"});
          return;
        }
        if (response.destroyed) return;
        const stop = unifiedCandidate.watchDisplayPage(input.ticket, input.visible, update => {
          if (response.destroyed) return stop();
          // At most two bounded row batches plus the lease frame can be buffered.
          response.write(JSON.stringify(update) + "\n");
        }, () => { if (!response.destroyed) response.end(); });
        if (!stop) {
          sendJson(response, 404, {error:"展示请求已失效"});
          return;
        }
        response.once("close", stop);
        response.writeHead(200, {
          "Content-Type":"application/x-ndjson; charset=utf-8",
          "Cache-Control":"no-store",
          "X-Accel-Buffering":"no"
        });
        response.flushHeaders();
        return;
      }
      if (requestUrl.pathname === "/api/query" && request.method === "POST") {
        const input = await readJsonBody(request);
        const start = input.from ? normalizeTime(input.from, "") : "";
        const end = input.to ? normalizeTime(input.to, "") : "";
        if (input.from && !start) {
          sendJson(response, 400, { error: "开始时间格式无效" });
          return;
        }
        if (input.to && !end) {
          sendJson(response, 400, { error: "结束时间格式无效" });
          return;
        }
        if (start && end && new Date(start) > new Date(end)) {
          sendJson(response, 400, { error: "开始时间不能晚于结束时间" });
          return;
        }

        const search = String(input.search || "").trim().toLowerCase();
        let filterInput = input;
        if (search) {
          const notePattern = `%${search}%`;
          const searchClientIps = database.prepare(`
            SELECT client_ip FROM client_notes
            WHERE LOWER(note) LIKE ?
            LIMIT 100
          `).all(notePattern).map((row) => String(row.client_ip || ""));
          filterInput = { ...input, searchClientIps };
        }
        const page = clampInteger(input.page, 1, 100000, 1);
        const pageSize = clampInteger(input.pageSize, 10, 500, 100);
        const offset = (page - 1) * pageSize;
        const order = input.order === "asc" ? "ASC" : "DESC";
        const sortBy = input.sortBy === "responseRtt" ? "responseRtt" : "timestamp";
        const orderBy = sortBy === "responseRtt"
          ? `response_rtt IS NULL ASC, response_rtt ${order}, timestamp DESC, event_hash ASC`
          : `timestamp ${order}, event_hash ASC`;
        const rawFilters = buildSqlFilters(filterInput, start, end);
        const exclusionFilter = statisticsExclusionFilter(database);
        const includeExcluded = ["1", "true", "on", "yes"].includes(String(input.includeExcluded || "").toLowerCase());
        const withStatisticsExclusions = (base) => includeExcluded || !exclusionFilter.ruleCount
          ? base
          : combineSqlFilters(base, exclusionFilter);
        const filters = withStatisticsExclusions(rawFilters);
        const categoryScope = Object.hasOwn(input, "diagnosticScope")
          ? String(input.diagnosticScope || "")
          : String(input.diagnostic || "");
        const diagnosticFacetFilters = withStatisticsExclusions(buildSqlFilters({ ...filterInput, diagnostic: categoryScope }, start, end));
        const recordTypeFacetFilters = withStatisticsExclusions(buildSqlFilters({ ...filterInput, qtype: "" }, start, end));
        const responseTypeFacetFilters = withStatisticsExclusions(buildSqlFilters({ ...filterInput, responseType: "" }, start, end));
        const aggregateCacheKey = JSON.stringify({
          filters: [filters.where, filters.params],
          diagnostics: [diagnosticFacetFilters.where, diagnosticFacetFilters.params],
          recordTypes: [recordTypeFacetFilters.where, recordTypeFacetFilters.params],
          responseTypes: [responseTypeFacetFilters.where, responseTypeFacetFilters.params],
          raw: [rawFilters.where, rawFilters.params],
          exclusionRules: exclusionFilter.ruleCount,
          includeExcluded
        });
        const queryScope = start && end ? { start, end } : null;
        const get = (sql, params) => logs.get(sql, params, queryScope);
        const all = (sql, params) => logs.all(sql, params, queryScope);
        const cached = queryAggregateCache.get(aggregateCacheKey);
        response.setHeader("X-DNS-Aggregate-Cache", cached === undefined ? "MISS" : "HIT");
        const aggregate = cached ?? (await queryAggregateCache.getOrCreate(aggregateCacheKey, async () => {
          const stats = await get(`
            SELECT
              COUNT(*) AS total,
              COUNT(DISTINCT client_ip) AS clients,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'blocked' THEN 1 ELSE 0 END), 0) AS blocked,
              COALESCE(SUM(CASE WHEN ${ACTIONABLE_CLASS_SQL} THEN 1 ELSE 0 END), 0) AS actionable,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'upstream_resolution_failure' THEN 1 ELSE 0 END), 0) AS original_failure_queries,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'cached_failure_response' THEN 1 ELSE 0 END), 0) AS cached_failure_responses,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'dns_service_failure' THEN 1 ELSE 0 END), 0) AS dns_service_failures,
              COALESCE(SUM(CASE WHEN rcode = 'ServerFailure' THEN 1 ELSE 0 END), 0) AS client_failure_responses,
              COALESCE(SUM(CASE WHEN response_type = 'Recursive' THEN 1 ELSE 0 END), 0) AS recursive_queries,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'critical_slow' THEN 1 ELSE 0 END), 0) AS critical_slow,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'nxdomain' THEN 1 ELSE 0 END), 0) AS ordinary_nxdomain,
              COALESCE(SUM(CASE WHEN diagnostic_class IN ('ipv4_ptr_nxdomain', 'ipv6_ptr_nxdomain') THEN 1 ELSE 0 END), 0) AS ptr_nxdomain,
              AVG(response_rtt) AS average_rtt,
              MAX(response_rtt) AS max_rtt
            FROM all_logs WHERE ${filters.where}
          `, filters.params);
          const diagnosticFacet = await get(`
            SELECT
              COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'blocked' THEN 1 ELSE 0 END), 0) AS blocked,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'normal' THEN 1 ELSE 0 END), 0) AS normal,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'upstream_resolution_failure' THEN 1 ELSE 0 END), 0) AS upstream_resolution_failure,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'cached_failure_response' THEN 1 ELSE 0 END), 0) AS cached_failure_response,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'dns_service_failure' THEN 1 ELSE 0 END), 0) AS dns_service_failure,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'refused' THEN 1 ELSE 0 END), 0) AS refused,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'protocol_error' THEN 1 ELSE 0 END), 0) AS protocol_error,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'client_format_error' THEN 1 ELSE 0 END), 0) AS client_format_error,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'nxdomain' THEN 1 ELSE 0 END), 0) AS nxdomain,
              COALESCE(SUM(CASE WHEN diagnostic_class IN ('ipv4_ptr_nxdomain', 'ipv6_ptr_nxdomain') THEN 1 ELSE 0 END), 0) AS ptr_nxdomain,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'latency_observe' THEN 1 ELSE 0 END), 0) AS latency_observe,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'warning_slow' THEN 1 ELSE 0 END), 0) AS warning_slow,
              COALESCE(SUM(CASE WHEN diagnostic_class = 'critical_slow' THEN 1 ELSE 0 END), 0) AS critical_slow
            FROM all_logs WHERE ${diagnosticFacetFilters.where}
          `, diagnosticFacetFilters.params);
          const recordTypeFacetRows = await all(`
            SELECT qtype AS value, COUNT(*) AS count
            FROM all_logs
            WHERE ${recordTypeFacetFilters.where} AND qtype <> ''
            GROUP BY qtype
            ORDER BY count DESC, qtype ASC
          `, recordTypeFacetFilters.params);
          const responseTypeFacetRows = await all(`
            SELECT response_type AS value, COUNT(*) AS count
            FROM all_logs
            WHERE ${responseTypeFacetFilters.where} AND response_type <> ''
            GROUP BY response_type
            ORDER BY count DESC, response_type ASC
          `, responseTypeFacetFilters.params);
          let excludedInScope = 0;
          if (exclusionFilter.ruleCount) {
            const rawTotal = Number((await get(`
              SELECT COUNT(*) AS total FROM all_logs WHERE ${rawFilters.where}
            `, rawFilters.params))?.total || 0);
            const includedFilters = combineSqlFilters(rawFilters, exclusionFilter);
            const includedTotal = Number((await get(`
              SELECT COUNT(*) AS total FROM all_logs WHERE ${includedFilters.where}
            `, includedFilters.params))?.total || 0);
            excludedInScope = Math.max(0, rawTotal - includedTotal);
          }
          return { stats, diagnosticFacet, recordTypeFacetRows, responseTypeFacetRows, excludedInScope };
        })).value;
        const { stats, diagnosticFacet, recordTypeFacetRows, responseTypeFacetRows, excludedInScope } = aggregate;
        const resultRows = await all(`
          WITH page_rows AS (
            SELECT all_logs.*
            FROM all_logs
            WHERE ${filters.where}
            ORDER BY ${orderBy}
            LIMIT ? OFFSET ?
          )
          SELECT page_rows.*,
            CASE
              WHEN page_rows.diagnostic_class = 'upstream_resolution_failure'
                THEN page_rows.timestamp
              WHEN page_rows.diagnostic_class = 'cached_failure_response'
                THEN (
                  SELECT MAX(original.timestamp)
                  FROM all_logs original
                  WHERE original.diagnostic_class = 'upstream_resolution_failure'
                    AND lower(original.qname) = lower(page_rows.qname)
                    AND original.qtype = page_rows.qtype
                    AND CAST(original.timestamp AS TIMESTAMP) BETWEEN
                      CAST(page_rows.timestamp AS TIMESTAMP) - INTERVAL '10 seconds'
                      AND CAST(page_rows.timestamp AS TIMESTAMP)
                )
              ELSE NULL
            END AS original_failure_time
          FROM page_rows
          ORDER BY ${orderBy}
        `, [...filters.params, pageSize, offset]);
        const noteForClient = database.prepare("SELECT note FROM client_notes WHERE client_ip = ?");
        const rows = resultRows.map((row) => ({
          ...rowToResult(row),
          clientNote: String(noteForClient.get(row.client_ip)?.note || "")
        }));
        const total = Number(stats.total || 0);
        const diagnosticItems = {
          upstream_resolution_failure: Number(diagnosticFacet.upstream_resolution_failure || 0),
          cached_failure_response: Number(diagnosticFacet.cached_failure_response || 0),
          dns_service_failure: Number(diagnosticFacet.dns_service_failure || 0),
          refused: Number(diagnosticFacet.refused || 0),
          protocol_error: Number(diagnosticFacet.protocol_error || 0),
          client_format_error: Number(diagnosticFacet.client_format_error || 0),
          critical_slow: Number(diagnosticFacet.critical_slow || 0),
          warning_slow: Number(diagnosticFacet.warning_slow || 0),
          latency_observe: Number(diagnosticFacet.latency_observe || 0),
          nxdomain: Number(diagnosticFacet.nxdomain || 0),
          ptr_nxdomain: Number(diagnosticFacet.ptr_nxdomain || 0),
          normal: Number(diagnosticFacet.normal || 0),
          blocked: Number(diagnosticFacet.blocked || 0)
        };
        const categorizedTotal = Object.values(diagnosticItems).reduce((sum, value) => sum + value, 0);
        const diagnosticTotal = Number(diagnosticFacet.total || 0);
        const mapFacetRows = (items) => items.map((item) => ({ value: String(item.value || ""), count: Number(item.count || 0) }));
        const recordTypeItems = mapFacetRows(recordTypeFacetRows);
        const responseTypeItems = mapFacetRows(responseTypeFacetRows);

        const displayRules=behaviorSettings(database).guardian.customRules;
        const logDeviceTypes=clientDeviceTypes(database);
        const displayRows=rows.map(row=>({...row,clientDeviceType:logDeviceTypes[row.clientIp]||"auto",serviceDisplay:describeDomainWithAnswers(row.domain,row.answers,displayRules)}));
        if (unifiedCandidate.status().loaded) {
          const unknownLogDomains=displayRows.filter(row=>!row.serviceDisplay?.known && row.domain).map(row=>row.domain);
          if (unknownLogDomains.length) {
            const logDqiHits=unifiedCandidate.lookupCoreBatch(unknownLogDomains);
            for (const row of displayRows) {
              if (row.serviceDisplay?.known || !row.domain) continue;
              const hit=logDqiHits.get(String(row.domain||"").trim().toLowerCase().replace(/^\.+|\.+$/g,""));
              if (hit?.status !== "resolved" || !hit?.primary_service) continue;
              const rawCat=String(hit.primary_category||"").trim().toLowerCase();
              const cat=Object.hasOwn(DOMAIN_CATEGORY_LABELS, rawCat) ? rawCat : "general";
              row.serviceDisplay={
                ...row.serviceDisplay,
                serviceId:`dqi:${hit.primary_service}`,
                service:hit.primary_service,
                vendor:hit.primary_provider||hit.provider||hit.primary_service,
                category:cat,
                categoryLabel:DOMAIN_CATEGORY_LABELS[cat]||"常规服务",
                known:true,
                source:"dqi",
                confidence:"inferred",
                categorySource:"dqi"
              };
            }
          }
        }
        const dqiPage=input.dqiProgressive===true?unifiedCandidate.issueDisplayPage(displayRows):undefined;
        sendJson(response, 200, {
          ...(knowledgeAvailable() ? { knowledgeAvailable: true } : {}),
          rows: unifiedCandidate.decorateLogRows(displayRows),
          ...(dqiPage?{dqiPage:dqiPage.ticket,dqiInitialLeaseMs:dqiPage.expiresInMs}:{}),
          stats: {
            total,
            clients: Number(stats.clients || 0),
            blocked: Number(stats.blocked || 0),
            actionable: Number(stats.actionable || 0),
            abnormal: Number(stats.actionable || 0),
            originalFailureQueries: Number(stats.original_failure_queries || 0),
            cachedFailureResponses: Number(stats.cached_failure_responses || 0),
            dnsServiceFailures: Number(stats.dns_service_failures || 0),
            clientFailureResponses: Number(stats.client_failure_responses || 0),
            resolverFailureRate: Number(stats.recursive_queries || 0)
              ? Number(stats.original_failure_queries || 0) / Number(stats.recursive_queries)
              : 0,
            clientFailureResponseRate: total
              ? Number(stats.client_failure_responses || 0) / total
              : 0,
            criticalSlow: Number(stats.critical_slow || 0),
            ordinaryNxDomain: Number(stats.ordinary_nxdomain || 0),
            ptrNxDomain: Number(stats.ptr_nxdomain || 0),
            averageRtt: stats.average_rtt === null ? null : Number(stats.average_rtt),
            maxRtt: stats.max_rtt === null ? null : Number(stats.max_rtt),
            facets: {
              diagnostics: {
                scope: categoryScope,
                total: diagnosticTotal,
                items: diagnosticItems,
                other: Math.max(0, diagnosticTotal - categorizedTotal)
              },
              recordTypes: {
                total: recordTypeItems.reduce((sum, item) => sum + item.count, 0),
                items: recordTypeItems
              },
              responseTypes: {
                total: responseTypeItems.reduce((sum, item) => sum + item.count, 0),
                items: responseTypeItems
              }
            },
            exclusion: {
              activeRules: exclusionFilter.ruleCount,
              excludedInScope,
              included: includeExcluded
            }
          },
          pagination: { page, pageSize, hasNext: page * pageSize < total },
          sort: { by: sortBy, order: order.toLowerCase() },
          range: { start: start || null, end: end || null }
        });
        return;
      }

      if (requestUrl.pathname.startsWith("/api/")) {
        sendJson(response, 404, { error: "接口不存在" });
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        sendJson(response, 405, { error: "请求方法不支持" });
        return;
      }
      await serveStatic(request, requestUrl, response);
    } catch (error) {
      sendJson(response, error?.statusCode || 500, { error: error?.message || "服务处理失败" });
    }
  });

  server.database = database;
  server.logs = logs;
  server.startupPreparation = startupPreparation;
  server.prepareAnnualDashboard = prepareAnnualDashboard;
  server.prepareNextDashboard = () => prepareDashboard(true);
  server.dqi = dqiManager;
  let storageClosePromise;
  server.closeStorage = () => {
    storageClosePromise ||= (async () => {
      stoppingStorage = true;
      clearTimeout(preparationTimer);
      clearTimeout(annualTimer);
      await preparing;
      clearInterval(cleanupTimer);
      if (maintenanceTimer) clearTimeout(maintenanceTimer);
      await maintenancePromise;
      if (snapshotTimer) clearInterval(snapshotTimer);
      if (learningTimer) clearInterval(learningTimer);
      if (learningStartupTimer) clearTimeout(learningStartupTimer);
      clearInterval(heartbeatTimer);
      if (notificationTimer) clearInterval(notificationTimer);
      if (notificationStartupTimer) clearTimeout(notificationStartupTimer);
      if (geoUpdateTimer) clearInterval(geoUpdateTimer);
      if (geoStartupTimer) clearTimeout(geoStartupTimer);
      setSetting(database, "service_heartbeat_at", new Date().toISOString());
      try { publisherKnowledge?.close(); }
      catch { operationalLog("Knowledge 临时只读文件清理失败"); }
      unifiedCandidate.close();
      await dqiManager.close();
      try {
        await logs.close({strict: options.strictShutdown === true});
        if (options.strictShutdown) {
          const checkpoint = database.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
          if (checkpoint.busy) throw Error("SQLite WAL checkpoint busy");
        }
      } finally {
        database.close();
      }
    })();
    return storageClosePromise;
  };
  server.on("close", () => {
    void server.closeStorage().catch(() => {});
  });
  return server;
}

const directRun = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (directRun) {
  if (process.env.NODE_ENV === "production") validateReleaseAssets(ROOT);
  const port = clampInteger(process.env.PORT, 1, 65535, 80);
  const knowledgePublisher = process.env.DQI_KNOWLEDGE_ENABLED === "1"
    ? { authorizationSha256: process.env.DQI_KNOWLEDGE_AUTHORIZATION_SHA256 } : null;
  const app = createAppServer({ operationalLogging: true, strictShutdown: true, knowledgePublisher });
  app.listen(port, "0.0.0.0", () => {
    console.log(`[DNS 查询台 ${APP_VERSION}] 服务已启动：http://0.0.0.0:${port}`);
  });
  let stopping = false;
  const shutdown = (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`[DNS 查询台 ${APP_VERSION}] 收到 ${signal}，正在安全停止`);
    app.close(async () => {
      try {
        await app.closeStorage();
      } catch {
        console.error("[DNS 查询台] 存储关闭未通过，禁止认定为冷备份状态");
        process.exit(1);
      }
      console.log(`[DNS 查询台 ${APP_VERSION}] 已安全停止`);
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  };
  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}
