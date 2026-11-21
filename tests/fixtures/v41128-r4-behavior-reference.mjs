// Frozen R8-R8 R4 baseline; only relative import path adjusted.
import {
  describeDomain,
  getDomainIntelligenceStatus,
  getIntelligenceMatchRules,
  isAdsTrackingRole,
  isRiskCategory
} from "../../domain-intelligence.mjs";

const DEFAULT_WATCHED_CATEGORIES = [
  "adult", "gambling", "fraud", "malware", "vpn_proxy", "doh", "game", "video", "social"
];

export const DEFAULT_BEHAVIOR_SETTINGS = Object.freeze({
  enabled: true,
  currentWindowHours: 24,
  baselineDays: 7,
  minimumQueries: 30,
  cacheSeconds: 300,
  guardian: {
    enabled: true,
    allowedStart: "06:30",
    allowedEnd: "22:00",
    minimumDomainQueries: 3,
    watchedCategories: DEFAULT_WATCHED_CATEGORIES,
    notifyEnabled: false,
    customRules: {}
  }
});

export const BEHAVIOR_WINDOW_PRESETS = Object.freeze({
  "6h": Object.freeze({
    key: "6h",
    label: "6 小时",
    currentHours: 6,
    baselineDays: 7,
    newDomainLookbackDays: 7,
    baselineMode: "same-local-period",
    comparisonLabel: "最近 6 小时，与过去 7 天相同时段的设备自身行为比较",
    interpretationMode: "短期变化"
  }),
  "24h": Object.freeze({
    key: "24h",
    label: "24 小时",
    currentHours: 24,
    baselineDays: 7,
    newDomainLookbackDays: 7,
    baselineMode: "full-days",
    comparisonLabel: "最近 24 小时，与此前 7 天设备自身行为比较",
    interpretationMode: "日常活动"
  }),
  "3d": Object.freeze({
    key: "3d",
    label: "3 天",
    currentHours: 72,
    baselineDays: 21,
    newDomainLookbackDays: 14,
    baselineMode: "full-days",
    comparisonLabel: "最近 3 天，与此前约 3 周设备自身行为比较",
    interpretationMode: "持续变化"
  }),
  "7d": Object.freeze({
    key: "7d",
    label: "7 天",
    currentHours: 168,
    baselineDays: 28,
    newDomainLookbackDays: 28,
    baselineMode: "full-days",
    comparisonLabel: "最近 7 天，与此前 28 天设备自身行为比较",
    interpretationMode: "一周习惯"
  })
});

export function isBehaviorWindow(value) {
  return Object.hasOwn(BEHAVIOR_WINDOW_PRESETS, String(value || ""));
}

export function resolveBehaviorWindow(settings, requestedWindow = "") {
  const preset = BEHAVIOR_WINDOW_PRESETS[String(requestedWindow || "")];
  if (preset) return preset;
  const currentHours = settings.currentWindowHours;
  const baselineDays = settings.baselineDays;
  return {
    key: "legacy",
    label: currentHours % 24 === 0 ? `${currentHours / 24} 天` : `${currentHours} 小时`,
    currentHours,
    baselineDays,
    newDomainLookbackDays: baselineDays,
    baselineMode: "legacy",
    comparisonLabel: `最近 ${currentHours} 小时，与此前 ${baselineDays} 天的设备自身行为比较`,
    interpretationMode: "兼容设置"
  };
}

function integer(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
}

function clock(value, fallback) {
  const match = String(value || "").match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59
    ? `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
    : fallback;
}

function normalizeCustomRules(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result = {};
  for (const [category, rules] of Object.entries(value)) {
    if (!DEFAULT_WATCHED_CATEGORIES.includes(category)) continue;
    const text = Array.isArray(rules) ? rules.join("\n") : String(rules || "");
    result[category] = text.slice(0, 5000);
  }
  return result;
}

export function normalizeBehaviorSettings(input = {}, fallback = DEFAULT_BEHAVIOR_SETTINGS) {
  const baseGuardian = fallback.guardian || DEFAULT_BEHAVIOR_SETTINGS.guardian;
  const guardian = input.guardian && typeof input.guardian === "object" ? input.guardian : {};
  const watched = Array.isArray(guardian.watchedCategories)
    ? [...new Set(guardian.watchedCategories.map(String).filter((item) => DEFAULT_WATCHED_CATEGORIES.includes(item)))]
    : [...baseGuardian.watchedCategories];
  return {
    enabled: input.enabled === undefined ? Boolean(fallback.enabled) : Boolean(input.enabled),
    currentWindowHours: integer(input.currentWindowHours, 1, 168, fallback.currentWindowHours),
    baselineDays: integer(input.baselineDays, 7, 30, fallback.baselineDays),
    minimumQueries: integer(input.minimumQueries, 10, 10000, fallback.minimumQueries),
    cacheSeconds: integer(input.cacheSeconds, 60, 1800, fallback.cacheSeconds),
    guardian: {
      enabled: guardian.enabled === undefined ? Boolean(baseGuardian.enabled) : Boolean(guardian.enabled),
      allowedStart: clock(guardian.allowedStart, baseGuardian.allowedStart),
      allowedEnd: clock(guardian.allowedEnd, baseGuardian.allowedEnd),
      minimumDomainQueries: integer(guardian.minimumDomainQueries, 1, 1000, baseGuardian.minimumDomainQueries),
      watchedCategories: watched,
      notifyEnabled: guardian.notifyEnabled === undefined ? Boolean(baseGuardian.notifyEnabled) : Boolean(guardian.notifyEnabled),
      customRules: normalizeCustomRules(guardian.customRules ?? baseGuardian.customRules)
    }
  };
}

function number(value) {
  const result = Number(value || 0);
  return Number.isFinite(result) ? result : 0;
}

function rate(part, total) {
  return total > 0 ? part / total : 0;
}

function volumeScore(ratio) {
  if (ratio >= 4 || ratio <= 0.2) return 25;
  if (ratio >= 2.5 || ratio <= 0.35) return 20;
  if (ratio >= 1.8 || ratio <= 0.5) return 12;
  if (ratio >= 1.4 || ratio <= 0.7) return 6;
  return 0;
}

function thresholdScore(value, levels) {
  for (const [threshold, score] of levels) if (value >= threshold) return score;
  return 0;
}

function statusFor(score) {
  if (score >= 70) return "high";
  if (score >= 50) return "anomalous";
  if (score >= 25) return "observe";
  return "stable";
}

const STATUS_LABELS = {
  stable: "稳定",
  observe: "需观察",
  anomalous: "异常",
  high: "高偏移",
  learning: "学习中"
};

function signedPercentPoints(value) {
  const rounded = Math.round(value * 1000) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded.toFixed(1)}pp`;
}

function buildReasons({ volumeRatio, newDomainRate, failureDelta, nxDomainDelta, slowDelta }, scores, window) {
  const reasons = [];
  const points = (score) => `（+${score} 分）`;
  const basis = window.key === "6h" ? "历史同时段" : "自身可比历史水平";
  if (scores.volume > 0 && volumeRatio >= 1.4) reasons.push(`实际解析量达到${basis}的 ${volumeRatio.toFixed(1)} 倍${points(scores.volume)}`);
  else if (scores.volume > 0 && volumeRatio <= 0.7) reasons.push(`实际解析量降至${basis}的 ${(volumeRatio * 100).toFixed(0)}%${points(scores.volume)}`);
  if (scores.newDomains > 0) reasons.push(`当前窗口有 ${(newDomainRate * 100).toFixed(1)}% 的实际解析域名此前未在该设备出现${points(scores.newDomains)}`);
  if (scores.failures > 0) reasons.push(`失败率较基线增加 ${signedPercentPoints(failureDelta)}${points(scores.failures)}`);
  if (scores.nxdomain > 0) reasons.push(`NXDOMAIN 较基线增加 ${signedPercentPoints(nxDomainDelta)}${points(scores.nxdomain)}`);
  if (scores.slow > 0) reasons.push(`慢查询比例较基线增加 ${signedPercentPoints(slowDelta)}${points(scores.slow)}`);
  return reasons.length ? reasons : ["未发现达到偏移评分阈值的明显变化"];
}

function timeToMinutes(value) {
  const [hour, minute] = String(value).split(":").map(Number);
  return hour * 60 + minute;
}

const LOCAL_TIME_OFFSET_HOURS = 8;
const LOCAL_TIMESTAMP_SQL = `CAST(timestamp AS TIMESTAMP) + INTERVAL '${LOCAL_TIME_OFFSET_HOURS} hours'`;

function outsideScheduleExpression(settings) {
  const start = timeToMinutes(settings.guardian.allowedStart);
  const end = timeToMinutes(settings.guardian.allowedEnd);
  const minute = `(EXTRACT(hour FROM ${LOCAL_TIMESTAMP_SQL}) * 60
    + EXTRACT(minute FROM ${LOCAL_TIMESTAMP_SQL}))`;
  return start <= end
    ? `(${minute} < ${start} OR ${minute} >= ${end})`
    : `(${minute} >= ${end} AND ${minute} < ${start})`;
}

function localMinute(date) {
  const local = new Date(date.getTime() + LOCAL_TIME_OFFSET_HOURS * 3600000);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

function sameLocalPeriodExpression(start, end) {
  const startMinute = localMinute(start);
  const endMinute = localMinute(end);
  const minute = `(EXTRACT(hour FROM ${LOCAL_TIMESTAMP_SQL}) * 60
    + EXTRACT(minute FROM ${LOCAL_TIMESTAMP_SQL}))`;
  return startMinute < endMinute
    ? `AND ${minute} >= ${startMinute} AND ${minute} < ${endMinute}`
    : `AND (${minute} >= ${startMinute} OR ${minute} < ${endMinute})`;
}

function rulesCte(name, rules) {
  if (!rules.length) {
    return {
      sql: `${name}(rule, exact) AS (SELECT CAST(NULL AS VARCHAR), CAST(NULL AS BOOLEAN) WHERE FALSE)`,
      params: []
    };
  }
  return {
    // One bound JSON array avoids hundreds of native parameter binds per request.
    // Values remain parameters; exact/label-boundary matching below is unchanged.
    // Native VARCHAR binds replace lone UTF-16 surrogates during UTF-8 encoding.
    sql: `${name}(rule, exact) AS (
      SELECT value->>'domain', CAST(value->>'exact' AS BOOLEAN)
      FROM json_each(CAST(? AS JSON))
    )`,
    params: [JSON.stringify(rules.map((rule) => ({domain: rule.domain.toWellFormed(), exact: Boolean(rule.exact)})))]
  };
}

function coverageMatchSql(table, rulesName) {
  return `EXISTS (
    SELECT 1 FROM ${rulesName}
    WHERE ${table}.qname = ${rulesName}.rule
      OR (NOT ${rulesName}.exact AND ends_with(${table}.qname, '.' || ${rulesName}.rule))
  )`;
}

function metricRow(row) {
  const total = number(row?.total);
  const blocked = number(row?.blocked);
  const actual = Math.max(0, total - blocked);
  const activeDays = number(row?.active_days);
  const outsideScheduleQueries = number(row?.outside_schedule);
  const outsideScheduleBlocked = number(row?.outside_schedule_blocked);
  const cacheEligible = number(row?.cache_eligible);
  return {
    total,
    actual,
    blocked,
    uniqueDomains: number(row?.unique_domains),
    actualUniqueDomains: number(row?.actual_unique_domains),
    activeDays,
    actualActiveDays: number(row?.actual_active_days) || (actual > 0 ? activeDays : 0),
    failureRate: rate(number(row?.failures), actual),
    nxDomainRate: rate(number(row?.nxdomain), actual),
    slowRate: rate(number(row?.slow), actual),
    blockedRate: rate(number(row?.blocked), total),
    cacheHitRate: cacheEligible ? rate(number(row?.cached), cacheEligible) : null,
    outsideScheduleQueries,
    outsideScheduleBlocked,
    outsideScheduleActual: Math.max(0, outsideScheduleQueries - outsideScheduleBlocked),
    firstOutsideScheduleAt: String(row?.first_outside_schedule || ""),
    lastOutsideScheduleAt: String(row?.last_outside_schedule || ""),
    firstOutsideScheduleActualAt: String(row?.first_outside_schedule_actual || ""),
    lastOutsideScheduleActualAt: String(row?.last_outside_schedule_actual || "")
  };
}

function serviceOrder(left, right) {
  return Number(right.actual > 0) - Number(left.actual > 0)
    || right.actual - left.actual
    || right.count - left.count
    || left.service.localeCompare(right.service);
}

function serviceWithSamples(service, mode = "actual") {
  const sampleOrder = mode === "blocked"
    ? (left, right) => right.blocked - left.blocked || right.count - left.count || right.actual - left.actual || left.domain.localeCompare(right.domain)
    : (left, right) => Number(right.actual > 0) - Number(left.actual > 0) || right.actual - left.actual || right.count - left.count || left.domain.localeCompare(right.domain);
  return { ...service, samples: [...service.samples].sort(sampleOrder).slice(0, 5) };
}

function summarizeNewDomains(newDomains) {
  const actual = newDomains.filter((item) => item.actual > 0);
  const known = actual.filter((item) => item.known && !item.infrastructure && !isAdsTrackingRole(item.role));
  const infrastructure = actual.filter((item) => item.infrastructure && !isAdsTrackingRole(item.role));
  const adsTracking = actual.filter((item) => isAdsTrackingRole(item.role));
  const unknown = actual.filter((item) => !item.known);
  const serviceIds = new Set(known.map((item) => item.source === "learned"
    ? item.associationServiceId || item.serviceId || item.service
    : item.serviceId || item.service));
  return {
    displayed: newDomains.length,
    known: known.length,
    knownServiceCount: serviceIds.size,
    infrastructure: infrastructure.length,
    adsTracking: adsTracking.length,
    unknown: unknown.length,
    blockedOnly: newDomains.filter((item) => item.actual === 0 && item.blocked > 0).length
  };
}

function groupServices(domainRows, guardianDomainRows, settings, guardianEnabled) {
  const services = new Map();
  const newDomains = [];
  const guardianSignals = new Map();
  for (const row of domainRows) {
    const count = number(row.count);
    const blocked = number(row.blocked);
    const actual = Math.max(0, count - blocked);
    const descriptor = describeDomain(row.qname, settings.guardian.customRules);
    const identityKey = descriptor.source === "learned"
      ? descriptor.associationServiceId || descriptor.serviceId
      : descriptor.serviceId || descriptor.service;
    const key = `${identityKey}|${descriptor.category}`;
    const current = services.get(key) || {
      serviceId: descriptor.serviceId,
      associationServiceId: descriptor.associationServiceId,
      associationService: descriptor.associationService,
      service: descriptor.service,
      vendor: descriptor.vendor,
      role: descriptor.role,
      roleLabel: descriptor.roleLabel,
      category: descriptor.category,
      categoryLabel: descriptor.categoryLabel,
      known: descriptor.known,
      source: descriptor.source,
      confidence: descriptor.confidence,
      infrastructure: descriptor.infrastructure,
      count: 0,
      actual: 0,
      domains: 0,
      blocked: 0,
      newDomains: 0,
      samples: []
    };
    current.count += count;
    current.actual += actual;
    current.domains += 1;
    current.blocked += blocked;
    if (row.is_new) current.newDomains += 1;
    if (!current.samples.some((sample) => sample.domain === row.qname)) {
      current.samples.push({ domain: String(row.qname || ""), count, actual, blocked, isNew: Boolean(row.is_new) });
    }
    services.set(key, current);
    if (row.is_new) {
      newDomains.push({
        domain: String(row.qname || ""),
        count,
        actual,
        blocked,
        isActualNew: row.is_actual_new === undefined ? Boolean(row.is_new && actual > 0) : Boolean(row.is_actual_new),
        firstSeenAt: String(row.first_seen || ""),
        lastSeenAt: String(row.last_seen || ""),
        service: descriptor.service,
        serviceId: descriptor.serviceId,
        associationServiceId: descriptor.associationServiceId,
        associationService: descriptor.associationService,
        vendor: descriptor.vendor,
        role: descriptor.role,
        roleLabel: descriptor.roleLabel,
        category: descriptor.category,
        categoryLabel: descriptor.categoryLabel,
        root: descriptor.root,
        known: descriptor.known,
        source: descriptor.source,
        confidence: descriptor.confidence,
        infrastructure: descriptor.infrastructure
      });
    }
  }
  for (const row of guardianDomainRows) {
    const count = number(row.count);
    const blocked = number(row.blocked);
    const actual = Math.max(0, count - blocked);
    const descriptor = describeDomain(row.qname, settings.guardian.customRules);
    const risk = isRiskCategory(descriptor.category);
    if (
      guardianEnabled
      && settings.guardian.watchedCategories.includes(descriptor.category)
      && (risk ? count : actual) >= settings.guardian.minimumDomainQueries
    ) {
      const signal = guardianSignals.get(descriptor.category) || {
        category: descriptor.category,
        label: descriptor.categoryLabel,
        count: 0,
        actual: 0,
        blocked: 0,
        domains: 0,
        risk,
        samples: []
      };
      signal.count += count;
      signal.actual += actual;
      signal.blocked += blocked;
      signal.domains += 1;
      if (signal.samples.length < 5) {
        signal.samples.push({ domain: String(row.qname || ""), count, actual, blocked });
      }
      guardianSignals.set(descriptor.category, signal);
    }
  }
  const allServices = [...services.values()];
  const serviceGroups = {
    online: allServices
      .filter((service) => service.actual > 0 && service.known && !service.infrastructure && !isAdsTrackingRole(service.role))
      .map((service) => serviceWithSamples(service)).sort(serviceOrder).slice(0, 12),
    infrastructure: allServices
      .filter((service) => service.actual > 0 && service.infrastructure && !isAdsTrackingRole(service.role))
      .map((service) => serviceWithSamples(service)).sort(serviceOrder).slice(0, 10),
    adsTracking: allServices
      .filter((service) => service.actual > 0 && isAdsTrackingRole(service.role))
      .map((service) => serviceWithSamples(service)).sort(serviceOrder).slice(0, 10),
    policyBlocked: allServices
      .filter((service) => service.blocked > 0)
      .map((service) => serviceWithSamples(service, "blocked"))
      .sort((left, right) => right.blocked - left.blocked || right.count - left.count || left.service.localeCompare(right.service))
      .slice(0, 10),
    unknown: allServices
      .filter((service) => service.actual > 0 && !service.known)
      .map((service) => serviceWithSamples(service)).sort(serviceOrder).slice(0, 10)
  };
  const visibleNewDomains = newDomains.sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain)).slice(0, 20);
  return {
    services: allServices.map((service) => serviceWithSamples(service)).sort(serviceOrder).slice(0, 12),
    serviceGroups,
    newDomains: visibleNewDomains,
    newDomainSummary: summarizeNewDomains(visibleNewDomains),
    guardianSignals: [...guardianSignals.values()].sort((a, b) => Number(b.risk) - Number(a.risk) || b.actual - a.actual || b.count - a.count)
  };
}

function activitySummary(serviceGroups) {
  const recognized = serviceGroups.online
    .filter((item) =>
      item.source !== "learned" || item.confidence === "high"
    )
    .slice(0, 3);
  if (recognized.length) return `主要活动服务：${recognized.map((item) => item.service).join("、")}`;
  if (serviceGroups.infrastructure.length) return "当前 DNS 活动主要为系统与网络基础设施查询，没有明显的网站访问特征";
  if (serviceGroups.adsTracking.length) return "当前实际解析主要为广告、统计或遥测后台活动";
  if (serviceGroups.unknown.length) return "当前实际解析主要为尚未识别的域名活动";
  if (serviceGroups.policyBlocked.length) return "当前主要检测到策略拦截请求，未观察到可归纳的实际解析服务";
  return "当前窗口没有可归纳的服务活动";
}

function newDomainAttentionMetrics(current, summary) {
  if (!current.newDomains) return [];
  return [
    ["新出现域名", current.newDomains],
    ["实际解析新域名", current.actualNewDomains],
    ["基础设施", current.infrastructureActualNewDomains],
    ["仅策略拦截", Math.max(0, current.newDomains - current.actualNewDomains)],
    ["展示项未识别", summary?.unknown || 0]
  ].map(([label, value]) => ({ label, value: number(value) }));
}

function newDomainAttention(current, summary) {
  if (!current.newDomains) return null;
  const total = number(current.newDomains);
  const actual = number(current.actualNewDomains);
  const blockedOnly = Math.max(0, total - actual);
  return {
    total,
    actual,
    blockedOnly,
    remainder: Math.max(0, total - actual - blockedOnly),
    infrastructureActual: number(current.infrastructureActualNewDomains),
    displayed: number(summary?.displayed),
    displayedUnknown: number(summary?.unknown)
  };
}

function buildInterpretation({ status, changes, current, serviceGroups, newDomains, newDomainSummary, window }) {
  const activity = [activitySummary(serviceGroups)];
  const perspective = {
    "6h": "本视角用于判断最近是否出现短期变化",
    "24h": "本视角用于了解今天主要发生了什么",
    "3d": "本视角用于判断变化是否持续",
    "7d": "本视角用于观察最近一周的服务构成和行为习惯",
    legacy: "本视角沿用已保存的行为分析设置"
  }[window.key];
  if (status === "learning") {
    return {
      headline: `历史样本不足；${activity[0]}`,
      activity,
      changes: [perspective, "目前先展示当前活动，暂不判断是否偏离平时"],
      attention: [
        ...(current.newDomains ? ["新域名已按服务、基础设施与未知来源分组；未知不等于风险"] : []),
        ...(current.blocked ? [`DNS 策略阻止 ${current.blocked} 次请求；策略拦截不代表域名属于广告、恶意或已被访问`] : [])
      ],
      attentionMetrics: newDomainAttentionMetrics(current, newDomainSummary),
      newDomainAttention: newDomainAttention(current, newDomainSummary),
      conclusion: "设备仍在学习自身历史基线，暂不生成异常结论"
    };
  }

  const changeLines = [perspective];
  const volumeBasis = window.key === "6h" ? "历史相同时段" : "自身可比历史水平";
  if (changes.volumeRatio >= 1.2) changeLines.push(`实际解析量约为${volumeBasis}的 ${changes.volumeRatio.toFixed(1)} 倍`);
  else if (changes.volumeRatio > 0 && changes.volumeRatio <= 0.8) changeLines.push(`实际解析量约为${volumeBasis}的 ${(changes.volumeRatio * 100).toFixed(0)}%`);
  else changeLines.push(`实际解析量与${volumeBasis}基本接近`);
  const rateChanges = [
    ["失败率", changes.failureDelta],
    ["NXDOMAIN", changes.nxDomainDelta],
    ["慢查询比例", changes.slowDelta]
  ].filter(([, delta]) => delta >= 0.01);
  if (rateChanges.length) {
    changeLines.push(...rateChanges.map(([label, delta]) => `${label}较历史增加 ${signedPercentPoints(delta)}`));
  } else {
    changeLines.push("失败、NXDOMAIN 与慢查询比例未见明显上升");
  }

  const attention = [];
  if (current.newDomains > 0) {
    attention.push("新域名已按服务、基础设施、拦截与未知来源分组；未知不等于风险");
  }
  if (current.blocked > 0) attention.push(`DNS 策略阻止 ${current.blocked} 次请求；策略拦截只说明请求被阻止，不自动等同于广告、恶意或已访问内容`);
  const conclusion = status === "stable"
    ? "暂未发现达到关注阈值的明显变化"
    : status === "observe"
      ? "存在值得留意的行为变化，可按需查看新域名或异常日志"
      : "当前行为与自身历史存在明显变化，建议查看新域名和异常日志";
  return {
    headline: `${status === "stable" ? "整体接近平时" : status === "observe" ? "行为出现一定变化" : "行为与平时存在明显偏移"}；${activity[0]}`,
    activity,
    changes: changeLines,
    attention,
    attentionMetrics: newDomainAttentionMetrics(current, newDomainSummary),
    newDomainAttention: newDomainAttention(current, newDomainSummary),
    conclusion
  };
}

function buildGuardianSummary({
  enabled,
  signals,
  outsideScheduleQueries,
  outsideScheduleActual,
  outsideScheduleBlocked,
  firstOutsideScheduleActualAt,
  lastOutsideScheduleActualAt
}) {
  if (!enabled) return null;
  const watched = signals.filter((item) => !item.risk);
  const risks = signals.filter((item) => item.risk);
  const actualRisk = risks.reduce((sum, item) => sum + item.actual, 0);
  const blockedRisk = risks.reduce((sum, item) => sum + item.blocked, 0);
  const activity = watched.length
    ? [`关注类别实际解析：${watched.slice(0, 3).map((item) => `${item.label} ${item.actual} 次`).join("、")}`]
    : ["未检测到达到门槛的关注类别实际解析活动"];
  const attention = [];
  if (outsideScheduleActual > 0) {
    attention.push(`允许时段外检测到 ${outsideScheduleQueries} 次 DNS 请求，其中实际解析 ${outsideScheduleActual} 次、策略拦截 ${outsideScheduleBlocked} 次`);
  } else if (outsideScheduleBlocked > 0) {
    attention.push(`允许时段外仅检测到 ${outsideScheduleBlocked} 次被策略拦截的 DNS 请求，不据此判断设备正在被使用`);
  }
  if (watched.length) attention.push("关注类别用于辅助了解活动，不代表高风险");
  const risk = risks.length
    ? risks.map((item) => item.actual > 0
      ? `明确风险类别域名请求：${item.label} ${item.count} 次，其中实际解析 ${item.actual} 次、策略拦截 ${item.blocked} 次`
      : `明确风险类别域名请求：${item.label} ${item.blocked} 次，均已被策略拦截`)
    : ["未发现已配置的明确高风险类别"];
  return {
    headline: actualRisk > 0
      ? "存在成功解析的明确风险类别请求，需要进一步核查"
      : blockedRisk > 0
        ? "DNS 策略已阻止明确风险类别请求，未观察到成功解析"
        : outsideScheduleActual > 0 || watched.length ? "存在需要家长关注的网络活动" : "当前未见儿童守护关注项",
    activity,
    attention,
    risk,
    conclusion: actualRisk > 0
      ? "建议通过代表域名进入原始日志核查；成功解析仍不能证明实际浏览了对应内容"
      : blockedRisk > 0
        ? "风险类别请求均被 DNS 策略拦截；请求记录不代表成功访问或浏览了对应内容"
      : outsideScheduleActual > 0
        ? "允许时段外存在实际解析活动，但 DNS 日志不能证明用户正在操作设备"
        : outsideScheduleBlocked > 0
          ? "时段外请求均被策略拦截，不据此判断设备存在使用时段变化"
        : "当前关注类别与风险类别均未见需要进一步处理的信号",
    firstOutsideScheduleActualAt,
    lastOutsideScheduleActualAt,
    actualRisk,
    blockedRisk
  };
}

export async function behaviorAnalysis({
  logs,
  exclusionFilter,
  settings: inputSettings,
  notes = [],
  now = new Date(),
  window: requestedWindow = "",
  intelligence = null
}) {
  const read = (logs.behaviorAll || logs.all).bind(logs);
  const windowProfile = resolveBehaviorWindow(inputSettings, requestedWindow);
  const settings = {
    ...inputSettings,
    currentWindowHours: windowProfile.currentHours,
    baselineDays: windowProfile.baselineDays
  };
  const currentEndDate = new Date(now);
  const currentStartDate = new Date(now.getTime() - windowProfile.currentHours * 3600000);
  const currentEnd = currentEndDate.toISOString();
  const currentStart = currentStartDate.toISOString();
  const baselineStart = new Date(currentStartDate.getTime() - windowProfile.baselineDays * 86400000).toISOString();
  const newDomainLookbackStart = new Date(
    currentStartDate.getTime() - windowProfile.newDomainLookbackDays * 86400000
  ).toISOString();
  const filter = exclusionFilter?.where || "1 = 1";
  const filterParams = exclusionFilter?.params || [];
  const outsideSchedule = outsideScheduleExpression(settings);
  const baselinePeriodFilter = windowProfile.baselineMode === "same-local-period"
    ? sameLocalPeriodExpression(currentStartDate, currentEndDate)
    : "";
  const matchRules = getIntelligenceMatchRules(settings.guardian.customRules);
  const confirmedRules = rulesCte("confirmed_rules", matchRules.confirmed);
  const learnedRules = rulesCte("learned_rules", matchRules.learned);
  const infrastructureRules = rulesCte("infrastructure_rules", matchRules.infrastructure);
  const confirmedMatch = coverageMatchSql("enriched", "confirmed_rules");
  const learnedMatch = coverageMatchSql("enriched", "learned_rules");
  const infrastructureMatch = coverageMatchSql("enriched", "infrastructure_rules");
  const notesByIp = new Map(notes.map((item) => [String(item.clientIp), item]));
  const guardianIps = settings.guardian.enabled
    ? [...notesByIp.values()].filter((item) => item.guardianEnabled).map((item) => String(item.clientIp)).filter(Boolean)
    : [];
  const metricSql = (includeOutside = false, extraWhere = "") => `
    SELECT client_ip,
      COUNT(*) AS total,
      COUNT(DISTINCT lower(rtrim(qname, '.'))) AS unique_domains,
      COUNT(DISTINCT lower(rtrim(qname, '.'))) FILTER (WHERE response_type <> 'Blocked') AS actual_unique_domains,
      COUNT(DISTINCT CAST(${LOCAL_TIMESTAMP_SQL} AS DATE)) AS active_days,
      COUNT(DISTINCT CAST(${LOCAL_TIMESTAMP_SQL} AS DATE)) FILTER (WHERE response_type <> 'Blocked') AS actual_active_days,
      COUNT(*) FILTER (WHERE response_type = 'Blocked') AS blocked,
      COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'ServerFailure') AS failures,
      COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NxDomain') AS nxdomain,
      COUNT(*) FILTER (WHERE response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500) AS slow,
      COUNT(*) FILTER (WHERE response_type = 'Cached') AS cached,
      COUNT(*) FILTER (WHERE response_type IN ('Cached', 'Recursive', 'Forwarded')) AS cache_eligible
      ${includeOutside ? `,
        COUNT(*) FILTER (WHERE ${outsideSchedule}) AS outside_schedule,
        COUNT(*) FILTER (WHERE ${outsideSchedule} AND response_type = 'Blocked') AS outside_schedule_blocked,
        MIN(timestamp) FILTER (WHERE ${outsideSchedule}) AS first_outside_schedule,
        MAX(timestamp) FILTER (WHERE ${outsideSchedule}) AS last_outside_schedule,
        MIN(timestamp) FILTER (WHERE ${outsideSchedule} AND response_type <> 'Blocked') AS first_outside_schedule_actual,
        MAX(timestamp) FILTER (WHERE ${outsideSchedule} AND response_type <> 'Blocked') AS last_outside_schedule_actual`
        : ", 0 AS outside_schedule, 0 AS outside_schedule_blocked, NULL AS first_outside_schedule, NULL AS last_outside_schedule, NULL AS first_outside_schedule_actual, NULL AS last_outside_schedule_actual"}
    FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? ${extraWhere} AND client_ip <> '' AND ${filter}
    GROUP BY client_ip
  `;
  const guardianDomainClause = guardianIps.length
    ? ` OR (client_ip IN (${guardianIps.map(() => "?").join(", ")}) AND count >= ?)`
    : "";
  const [currentRows, baselineRows, domainRows] = await Promise.all([
    read(metricSql(true), [currentStart, currentEnd, ...filterParams]),
    read(metricSql(false, baselinePeriodFilter), [baselineStart, currentStart, ...filterParams]),
    read(`
      WITH current_domains AS (
        SELECT client_ip, lower(rtrim(qname, '.')) AS qname, COUNT(*) AS count,
          COUNT(*) FILTER (WHERE response_type = 'Blocked') AS blocked,
          MIN(timestamp) AS first_seen, MAX(timestamp) AS last_seen
        FROM all_logs
        WHERE timestamp >= ? AND timestamp < ? AND client_ip <> '' AND qname <> '' AND ${filter}
        GROUP BY client_ip, lower(rtrim(qname, '.'))
      ), baseline_domains AS (
        SELECT client_ip, lower(rtrim(qname, '.')) AS qname,
          bool_or(response_type <> 'Blocked') AS has_actual
        FROM all_logs
        WHERE timestamp >= ? AND timestamp < ? AND client_ip <> '' AND qname <> '' AND ${filter}
        GROUP BY client_ip, lower(rtrim(qname, '.'))
      ), baseline_actual_domains AS (
        SELECT client_ip, qname FROM baseline_domains WHERE has_actual
      ), ${confirmedRules.sql},
      ${learnedRules.sql},
      ${infrastructureRules.sql},
      enriched AS (
        SELECT current_domains.*, baseline_domains.qname IS NULL AS is_new,
          current_domains.count > current_domains.blocked AND baseline_actual_domains.qname IS NULL AS is_actual_new
        FROM current_domains
        LEFT JOIN baseline_domains USING (client_ip, qname)
        LEFT JOIN baseline_actual_domains USING (client_ip, qname)
      ), classified AS (
        SELECT enriched.*,
          ${confirmedMatch} AS is_confirmed,
          NOT (${confirmedMatch}) AND ${learnedMatch} AS is_learned,
          ${infrastructureMatch} AS is_infrastructure
        FROM enriched
      ), ranked AS (
        SELECT *,
          COUNT(*) OVER (PARTITION BY client_ip) AS unique_domains,
          COUNT(*) FILTER (WHERE is_new) OVER (PARTITION BY client_ip) AS new_domains,
          COUNT(*) FILTER (WHERE count > blocked) OVER (PARTITION BY client_ip) AS actual_unique_domains,
          COUNT(*) FILTER (WHERE is_actual_new) OVER (PARTITION BY client_ip) AS actual_new_domains,
          COUNT(*) FILTER (WHERE count > blocked AND NOT is_infrastructure) OVER (PARTITION BY client_ip) AS behavior_actual_unique_domains,
          COUNT(*) FILTER (WHERE is_actual_new AND NOT is_infrastructure) OVER (PARTITION BY client_ip) AS behavior_actual_new_domains,
          COUNT(*) FILTER (WHERE is_actual_new AND is_infrastructure) OVER (PARTITION BY client_ip) AS infrastructure_actual_new_domains,
          SUM(count - blocked) FILTER (WHERE count > blocked) OVER (PARTITION BY client_ip) AS current_actual_queries,
          SUM(count - blocked) FILTER (WHERE count > blocked AND is_confirmed) OVER (PARTITION BY client_ip) AS confirmed_actual,
          SUM(count - blocked) FILTER (WHERE count > blocked AND is_learned) OVER (PARTITION BY client_ip) AS learned_actual,
          ROW_NUMBER() OVER (
            PARTITION BY client_ip
            ORDER BY (count > blocked) DESC, (count - blocked) DESC, count DESC, qname ASC
          ) AS domain_rank,
          ROW_NUMBER() OVER (
            PARTITION BY client_ip
            ORDER BY is_new DESC, count DESC, qname ASC
          ) AS new_domain_rank,
          ROW_NUMBER() OVER (
            PARTITION BY client_ip
            ORDER BY (blocked > 0) DESC, blocked DESC, count DESC, qname ASC
          ) AS blocked_domain_rank
        FROM classified
      )
      SELECT * FROM ranked
      WHERE domain_rank <= 60 OR (is_new AND new_domain_rank <= 20) OR (blocked > 0 AND blocked_domain_rank <= 20)${guardianDomainClause}
      ORDER BY client_ip, domain_rank
    `, [
      currentStart, currentEnd, ...filterParams,
      newDomainLookbackStart, currentStart, ...filterParams,
      ...confirmedRules.params,
      ...learnedRules.params,
      ...infrastructureRules.params,
      ...guardianIps, ...(guardianIps.length ? [settings.guardian.minimumDomainQueries] : [])
    ])
  ]);

  const baselineByIp = new Map(baselineRows.map((row) => [String(row.client_ip), metricRow(row)]));
  const domainsByIp = new Map();
  const guardianDomainsByIp = new Map();
  const guardianIpSet = new Set(guardianIps);
  for (const row of domainRows) {
    const key = String(row.client_ip);
    if (
      number(row.domain_rank) <= 60
      || (row.is_new && "new_domain_rank" in row && number(row.new_domain_rank) <= 20)
      || (number(row.blocked) > 0 && "blocked_domain_rank" in row && number(row.blocked_domain_rank) <= 20)
    ) {
      if (!domainsByIp.has(key)) domainsByIp.set(key, []);
      domainsByIp.get(key).push(row);
    }
    if (guardianIpSet.has(key) && number(row.count) >= settings.guardian.minimumDomainQueries) {
      if (!guardianDomainsByIp.has(key)) guardianDomainsByIp.set(key, []);
      guardianDomainsByIp.get(key).push(row);
    }
  }
  const clients = currentRows.map((row) => {
    const clientIp = String(row.client_ip || "");
    const note = notesByIp.get(clientIp) || {};
    const current = metricRow(row);
    const baseline = baselineByIp.get(clientIp) || metricRow(null);
    const standardWindow = windowProfile.key !== "legacy";
    const baselineDailyQueries = standardWindow
      ? windowProfile.baselineMode === "same-local-period"
        ? baseline.total / windowProfile.baselineDays * 24 / windowProfile.currentHours
        : baseline.total / windowProfile.baselineDays
      : baseline.activeDays ? baseline.total / baseline.activeDays : 0;
    const baselineDailyActualQueries = standardWindow
      ? windowProfile.baselineMode === "same-local-period"
        ? baseline.actual / windowProfile.baselineDays * 24 / windowProfile.currentHours
        : baseline.actual / windowProfile.baselineDays
      : baseline.actualActiveDays ? baseline.actual / baseline.actualActiveDays : 0;
    const expectedQueries = standardWindow
      ? windowProfile.baselineMode === "same-local-period"
        ? baseline.total / windowProfile.baselineDays
        : baseline.total / windowProfile.baselineDays * windowProfile.currentHours / 24
      : baselineDailyQueries * windowProfile.currentHours / 24;
    const expectedActualQueries = standardWindow
      ? windowProfile.baselineMode === "same-local-period"
        ? baseline.actual / windowProfile.baselineDays
        : baseline.actual / windowProfile.baselineDays * windowProfile.currentHours / 24
      : baselineDailyActualQueries * windowProfile.currentHours / 24;
    const volumeRatio = expectedActualQueries > 0 ? current.actual / expectedActualQueries : 0;
    const totalVolumeRatio = expectedQueries > 0 ? current.total / expectedQueries : 0;
    const domainSample = domainsByIp.get(clientIp) || [];
    const exactUnique = number(domainSample[0]?.unique_domains) || current.uniqueDomains;
    const exactNew = number(domainSample[0]?.new_domains);
    const exactActualUnique = domainSample[0] && "actual_unique_domains" in domainSample[0]
      ? number(domainSample[0].actual_unique_domains)
      : domainSample.filter((item) => number(item.count) > number(item.blocked)).length;
    const exactActualNew = domainSample[0] && "actual_new_domains" in domainSample[0]
      ? number(domainSample[0].actual_new_domains)
      : domainSample.filter((item) => number(item.count) > number(item.blocked) && item.is_new).length;
    const exactBehaviorActualUnique = domainSample[0] && "behavior_actual_unique_domains" in domainSample[0]
      ? number(domainSample[0].behavior_actual_unique_domains)
      : domainSample.filter((item) => number(item.count) > number(item.blocked) && !describeDomain(item.qname, settings.guardian.customRules).infrastructure).length;
    const exactBehaviorActualNew = domainSample[0] && "behavior_actual_new_domains" in domainSample[0]
      ? number(domainSample[0].behavior_actual_new_domains)
      : domainSample.filter((item) => number(item.count) > number(item.blocked) && item.is_new && !describeDomain(item.qname, settings.guardian.customRules).infrastructure).length;
    const exactInfrastructureActualNew = domainSample[0] && "infrastructure_actual_new_domains" in domainSample[0]
      ? number(domainSample[0].infrastructure_actual_new_domains)
      : Math.max(0, exactActualNew - exactBehaviorActualNew);
    const confirmedActual = Math.min(current.actual, number(domainSample[0]?.confirmed_actual));
    const learnedActual = Math.min(
      Math.max(0, current.actual - confirmedActual),
      number(domainSample[0]?.learned_actual)
    );
    const explainableActual = confirmedActual + learnedActual;
    const newDomainRate = rate(exactBehaviorActualNew, exactBehaviorActualUnique);
    const failureDelta = current.failureRate - baseline.failureRate;
    const nxDomainDelta = current.nxDomainRate - baseline.nxDomainRate;
    const slowDelta = current.slowRate - baseline.slowRate;
    const learning = current.total < settings.minimumQueries
      || baseline.total < settings.minimumQueries
      || baseline.activeDays < 2;
    const componentScores = {
      volume: volumeScore(volumeRatio),
      newDomains: thresholdScore(newDomainRate, [[0.60, 25], [0.40, 18], [0.25, 12], [0.15, 6]]),
      failures: thresholdScore(Math.max(0, failureDelta), [[0.08, 25], [0.04, 18], [0.02, 10], [0.01, 5]]),
      nxdomain: thresholdScore(Math.max(0, nxDomainDelta), [[0.15, 15], [0.08, 11], [0.04, 7], [0.02, 3]]),
      slow: thresholdScore(Math.max(0, slowDelta), [[0.08, 10], [0.04, 7], [0.02, 4], [0.01, 2]])
    };
    const score = learning ? null : Math.min(100, Object.values(componentScores).reduce((sum, value) => sum + value, 0));
    const status = learning ? "learning" : statusFor(score);
    const guardianEnabled = settings.guardian.enabled && Boolean(note.guardianEnabled);
    const grouped = groupServices(domainSample, guardianDomainsByIp.get(clientIp) || [], settings, guardianEnabled);
    const outsideSchedule = guardianEnabled ? current.outsideScheduleQueries : 0;
    const outsideScheduleActual = guardianEnabled ? current.outsideScheduleActual : 0;
    const outsideScheduleBlocked = guardianEnabled ? current.outsideScheduleBlocked : 0;
    const guardianAttention = guardianEnabled && (
      outsideScheduleActual > 0
      || grouped.guardianSignals.some((signal) => signal.risk || signal.actual > 0)
    );
    const currentResult = {
      ...current,
      uniqueDomains: exactUnique,
      newDomains: exactNew,
      newDomainRate: rate(exactNew, exactUnique),
      actualUniqueDomains: exactActualUnique,
      actualNewDomains: exactActualNew,
      actualNewDomainRate: rate(exactActualNew, exactActualUnique),
      behaviorActualUniqueDomains: exactBehaviorActualUnique,
      behaviorActualNewDomains: exactBehaviorActualNew,
      behaviorActualNewDomainRate: newDomainRate,
      behaviorNewDomainRateNumerator: exactBehaviorActualNew,
      behaviorNewDomainRateDenominator: exactBehaviorActualUnique,
      infrastructureActualNewDomains: exactInfrastructureActualNew,
      confirmedActual,
      learnedActual,
      explainableActual,
      actualCoverage: rate(explainableActual, current.actual),
      confirmedActualCoverage: rate(confirmedActual, current.actual),
      learnedActualCoverage: rate(learnedActual, current.actual)
    };
    const interpretation = buildInterpretation({
      status,
      changes: { volumeRatio, failureDelta, nxDomainDelta, slowDelta },
      current: currentResult,
      serviceGroups: grouped.serviceGroups,
      newDomains: grouped.newDomains,
      newDomainSummary: grouped.newDomainSummary,
      window: windowProfile
    });
    const guardianSummary = buildGuardianSummary({
      enabled: guardianEnabled,
      signals: grouped.guardianSignals,
      outsideScheduleQueries: outsideSchedule,
      outsideScheduleActual,
      outsideScheduleBlocked,
      firstOutsideScheduleActualAt: current.firstOutsideScheduleActualAt,
      lastOutsideScheduleActualAt: current.lastOutsideScheduleActualAt
    });
    return {
      clientIp,
      note: String(note.note || ""),
      guardianEnabled,
      status,
      statusLabel: STATUS_LABELS[status],
      score,
      scoreBreakdown: learning ? null : componentScores,
      stability: score === null ? null : 100 - score,
      current: currentResult,
      baseline: {
        ...baseline,
        dailyQueries: baselineDailyQueries,
        dailyActualQueries: baselineDailyActualQueries,
        expectedQueries,
        expectedActualQueries
      },
      changes: { volumeRatio, totalVolumeRatio, failureDelta, nxDomainDelta, slowDelta },
      reasons: learning
        ? [`历史样本不足：至少需要 ${settings.minimumQueries} 条查询和 2 个活跃日`]
        : buildReasons(
          { volumeRatio, newDomainRate, failureDelta, nxDomainDelta, slowDelta },
          componentScores,
          windowProfile
        ),
      services: grouped.services,
      serviceGroups: grouped.serviceGroups,
      newDomains: grouped.newDomains,
      newDomainSummary: grouped.newDomainSummary,
      interpretation,
      guardian: {
        enabled: guardianEnabled,
        attention: guardianAttention,
        outsideScheduleQueries: outsideSchedule,
        outsideScheduleActual,
        outsideScheduleBlocked,
        firstOutsideScheduleAt: guardianEnabled ? current.firstOutsideScheduleAt : "",
        lastOutsideScheduleAt: guardianEnabled ? current.lastOutsideScheduleAt : "",
        firstOutsideScheduleActualAt: guardianEnabled ? current.firstOutsideScheduleActualAt : "",
        lastOutsideScheduleActualAt: guardianEnabled ? current.lastOutsideScheduleActualAt : "",
        signals: grouped.guardianSignals,
        summary: guardianSummary,
        actualRiskRequests: number(guardianSummary?.actualRisk),
        blockedRiskRequests: number(guardianSummary?.blockedRisk),
        allowedStart: settings.guardian.allowedStart,
        allowedEnd: settings.guardian.allowedEnd
      }
    };
  }).sort((left, right) => {
    const order = { high: 0, anomalous: 1, observe: 2, stable: 3, learning: 4 };
    return order[left.status] - order[right.status]
      || Number(right.guardian.attention) - Number(left.guardian.attention)
      || (right.score || 0) - (left.score || 0)
      || right.current.actual - left.current.actual
      || right.current.total - left.current.total;
  });
  const counts = Object.fromEntries(Object.keys(STATUS_LABELS).map((key) => [key, 0]));
  for (const client of clients) counts[client.status] += 1;
  const coverageActual = clients.reduce((sum, client) => sum + client.current.actual, 0);
  const coverageConfirmed = clients.reduce((sum, client) => sum + client.current.confirmedActual, 0);
  const coverageLearned = clients.reduce((sum, client) => sum + client.current.learnedActual, 0);
  const intelligenceStatus = { ...getDomainIntelligenceStatus(), ...(intelligence || {}) };
  return {
    generatedAt: now.toISOString(),
    range: {
      key: windowProfile.key,
      label: windowProfile.label,
      currentStart,
      currentEnd,
      baselineStart,
      baselineEnd: currentStart,
      newDomainLookbackStart,
      baselineMode: windowProfile.baselineMode,
      comparisonLabel: windowProfile.comparisonLabel
    },
    settings,
    summary: {
      totalClients: clients.length,
      ...counts,
      guardianDevices: clients.filter((item) => item.guardianEnabled).length,
      guardianAttention: clients.filter((item) => item.guardian.attention).length,
      explicitHighRisk: clients.filter((item) => item.guardian.signals.some((signal) => signal.risk)).length,
      explicitHighRiskActual: clients.filter((item) => item.guardian.actualRiskRequests > 0).length,
      explicitHighRiskBlocked: clients.filter((item) => item.guardian.blockedRiskRequests > 0).length
    },
    clients,
    coverage: {
      actual: coverageActual,
      confirmedActual: coverageConfirmed,
      learnedActual: coverageLearned,
      explainableActual: coverageConfirmed + coverageLearned,
      actualCoverage: rate(coverageConfirmed + coverageLearned, coverageActual),
      confirmedActualCoverage: rate(coverageConfirmed, coverageActual),
      learnedActualCoverage: rate(coverageLearned, coverageActual)
    },
    intelligence: intelligenceStatus,
    notes: {
      baseline: windowProfile.comparisonLabel,
      risk: "高风险仅来自明确配置的风险分类；未知、新域名或策略拦截不会自动判为恶意",
      evidence: "DNS 日志只能证明设备查询过相关服务，不能证明用户实际打开了网页或查看了内容",
      learning: "本机学习只增强服务身份可读性，不会自动学习或提高风险等级"
    },
    exclusionRules: Number(exclusionFilter?.ruleCount || 0),
    performance: { onDemand: true, cacheSeconds: settings.cacheSeconds, queryCount: 3 }
  };
}
