// Display-only promotion of ALREADY enriched, bounded DQI matches on Behavior samples.
// Strictly preserves scoring, Guardian verdicts, baseline/current counts, and dqiOverlay metadata.
import { DOMAIN_CATEGORY_LABELS, DOMAIN_ROLE_LABELS } from "./domain-intelligence/roles.mjs";

const SERVICE_ALIASES = Object.freeze([
  ["alipay", "支付宝", "alipay"],
  ["taobao", "淘宝 / 天猫", "taobao-tmall"],
  ["tmall", "淘宝 / 天猫", "taobao-tmall"],
  ["jd", "京东", "jd"],
  ["pinduoduo", "拼多多", "pinduoduo"],
  ["bilibili", "哔哩哔哩", "bilibili"],
  ["douyin", "抖音", "douyin"],
  ["kuaishou", "快手", "kuaishou"],
  ["youku", "优酷", "youku"],
  ["iqiyi", "爱奇艺", "iqiyi"],
  ["tencentvideo", "腾讯视频", "tencent-video"],
  ["wechat", "微信", "wechat"],
  ["weixin", "微信", "wechat"],
  ["qq", "QQ", "qq"],
  ["weibo", "微博", "weibo"],
  ["xiaohongshu", "小红书", "xiaohongshu"],
  ["baidu", "百度", "baidu"],
  ["zhihu", "知乎", "zhihu"],
  ["toutiao", "今日头条", "toutiao"],
  ["amap", "高德地图", "amap"],
  ["baidumaps", "百度地图", "baidu-maps"],
  ["tencentmaps", "腾讯地图", "tencent-maps"],
  ["dingtalk", "钉钉", "dingtalk"],
  ["cainiao", "菜鸟", "cainiao"],
  ["eleme", "饿了么", "eleme"],
  ["meituan", "美团", "meituan"],
  ["aliyundrive", "阿里云盘", "alipan"],
  ["alipan", "阿里云盘", "alipan"],
  ["alibabacloud", "阿里云", "aliyun"],
  ["aliyun", "阿里云", "aliyun"],
  ["tencentcloud", "腾讯云", "tencent-cloud"],
  ["huaweicloud", "华为云", "huawei-cloud"],
  ["baiducloud", "百度智能云", "baidu-cloud"],
  ["jdcloud", "京东云", "jd-cloud"],
  ["volcengine", "火山引擎", "volcengine"],
  ["tencentgames", "腾讯游戏", "tencent-games"],
  ["neteasegames", "网易游戏", "netease-games"],
  ["neteasemusic", "网易云音乐", "netease-music"],
  ["mihoyo", "米哈游", "mihoyo"],
  ["epicgames", "Epic Games", "epic-games"],
  ["cloudflare", "Cloudflare", "cloudflare"],
  ["google", "Google 相关基础设施", "google-infra"],
  ["apple", "Apple 设备服务", "apple-device"],
  ["microsoft", "Microsoft 服务", "microsoft"],
  ["microsoftazure", "Microsoft Azure", "azure"],
  ["azure", "Microsoft Azure", "azure"],
  ["aws", "Amazon Web Services", "aws"],
  ["amazon", "Amazon Web Services", "aws"],
  ["openai", "ChatGPT / OpenAI", "chatgpt"],
  ["chatgpt", "ChatGPT / OpenAI", "chatgpt"],
  ["github", "GitHub", "github"],
  ["youtube", "YouTube", "youtube"],
  ["netflix", "Netflix", "netflix"],
  ["steam", "Steam", "steam"],
  ["spotify", "Spotify", "spotify"],
  ["discord", "Discord", "discord"],
  ["telegram", "Telegram", "telegram"],
  ["instagram", "Instagram", "instagram"],
  ["tiktok", "TikTok", "tiktok"],
  ["playstation", "PlayStation", "playstation"],
  ["xbox", "Xbox", "xbox"],
  ["plex", "Plex", "plex"]
]);

const ALIAS_KEY = (value) => String(value || "").normalize("NFKC").trim().toLowerCase().replace(/[\s_/-]+/gu, "");
const SERVICE_BY_ALIAS = new Map(SERVICE_ALIASES.map(([alias, name, serviceId]) => [ALIAS_KEY(alias), { name, serviceId }]));
const SERVICE_ID_BY_KEY = new Map(SERVICE_ALIASES.map(([, name, serviceId]) => [ALIAS_KEY(name), { name, serviceId }]));

const ADS_TOKENS = new Set(["ad", "ads", "advertising", "ad-domain", "ad_domain", "analytics", "telemetry", "tracker", "tracking"]);
const INFRA_CATEGORY_TOKENS = new Set([
  "cloud", "cdn", "infrastructure", "dns", "network", "technology-provider",
  "device", "device-service", "device_service", "provider", "hosting", "ntp", "connectivity"
]);
const INFRA_PURPOSE_TOKENS = new Set([
  "cdn", "cloud", "push", "update", "system_update", "system-update",
  "dns", "ntp", "connectivity", "telemetry", "infrastructure", "reverse_dns", "local_discovery"
]);

function slugify(value) {
  return String(value || "").normalize("NFKC").trim().toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "service";
}

function num(value) {
  const n = Number(value || 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function serviceOrder(left, right) {
  return Number(num(right.actual) > 0) - Number(num(left.actual) > 0)
    || num(right.actual) - num(left.actual)
    || num(right.count) - num(left.count)
    || String(left.service || "").localeCompare(String(right.service || ""));
}

function normalizeMatchKey(item) {
  const raw = String(item?.serviceId || item?.service || "").replace(/^dqi:/, "").replace(/\s*相关服务$/, "");
  const key = ALIAS_KEY(raw);
  const mapped = SERVICE_BY_ALIAS.get(key) || SERVICE_ID_BY_KEY.get(key);
  return mapped ? ALIAS_KEY(mapped.serviceId) : key;
}

function isResolvedDqi(dqi) {
  return dqi?.status === "resolved" && typeof dqi.primaryService === "string" && dqi.primaryService.trim().length > 0;
}

/** @param {Record<string, any>} dqi */
export function describeDqiService(dqi) {
  const rawName = String(dqi?.primaryService || "").trim();
  const aliasKey = ALIAS_KEY(rawName);
  const mapped = SERVICE_BY_ALIAS.get(aliasKey) || SERVICE_ID_BY_KEY.get(aliasKey);
  const service = mapped?.name || rawName;
  const serviceId = mapped?.serviceId || `dqi:${slugify(rawName)}`;
  const rawCat = String(dqi?.primaryCategory || "").trim().toLowerCase();
  const rawPurpose = String(dqi?.purpose || "").trim().toLowerCase();
  const entityType = String(dqi?.entityType || "").trim().toLowerCase();

  let bucket = "online";
  let infrastructure = false;
  let role = "general";
  if (ADS_TOKENS.has(rawCat) || ADS_TOKENS.has(rawPurpose)) {
    bucket = "adsTracking";
    infrastructure = true;
    role = rawCat.includes("ad") || rawPurpose.includes("ad") ? "advertising"
      : rawCat === "telemetry" || rawPurpose === "telemetry" ? "telemetry" : "analytics";
  } else if (INFRA_CATEGORY_TOKENS.has(rawCat) || INFRA_PURPOSE_TOKENS.has(rawPurpose) || entityType === "provider") {
    bucket = "infrastructure";
    infrastructure = true;
    role = rawPurpose === "cdn" || rawCat === "cdn" ? "cdn"
      : rawPurpose === "push" ? "push"
        : rawPurpose.includes("update") ? "system_update"
          : rawPurpose === "connectivity" ? "connectivity"
            : rawCat === "device" || rawCat.includes("device") ? "device_service"
              : rawCat === "dns" || rawPurpose === "dns" ? "dns"
                : rawCat === "ntp" || rawPurpose === "ntp" ? "ntp"
                  : "cloud";
  } else if (rawCat.includes("video")) {
    role = "video";
  } else if (rawCat.includes("social") || rawCat.includes("messaging")) {
    role = "social";
  } else if (rawCat.includes("shop") || rawCat.includes("commerce")) {
    role = "shopping";
  } else if (rawCat.includes("game")) {
    role = "game";
  }

  const mappedCat = Object.hasOwn(DOMAIN_CATEGORY_LABELS, rawCat)
    ? rawCat
    : rawCat.includes("video") ? "video"
      : rawCat.includes("social") ? "social"
        : rawCat.includes("shop") || rawCat.includes("commerce") ? "shopping"
          : rawCat.includes("game") ? "game"
            : rawCat.includes("finance") || rawCat.includes("pay") ? "finance"
              : rawCat.includes("edu") ? "education"
                : rawCat.includes("device") ? "device"
                  : rawCat.includes("dns") || rawCat.includes("network") ? "network"
                    : infrastructure ? "cloud" : "general";

  return {
    bucket,
    service,
    serviceId,
    vendor: String(dqi?.provider || rawName).trim(),
    role,
    roleLabel: DOMAIN_ROLE_LABELS[role] || "常规服务",
    category: mappedCat,
    categoryLabel: DOMAIN_CATEGORY_LABELS[mappedCat] || "常规服务",
    infrastructure
  };
}

/** @param {Array<Record<string, any>>} newDomains */
function summarizeNewDomainsDisplay(newDomains) {
  const actual = newDomains.filter((item) => num(item.actual) > 0);
  const isAds = (role) => role === "advertising" || role === "analytics" || role === "telemetry";
  const known = actual.filter((item) => item.known && !item.infrastructure && !isAds(item.role));
  const infrastructure = actual.filter((item) => item.infrastructure && !isAds(item.role));
  const adsTracking = actual.filter((item) => isAds(item.role));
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
    blockedOnly: newDomains.filter((item) => num(item.actual) === 0 && num(item.blocked) > 0).length
  };
}

function mergeSample(target, sample) {
  const list = Array.isArray(target.samples) ? [...target.samples] : [];
  if (sample?.domain && !list.some((item) => item.domain === sample.domain)) {
    list.push({ ...sample });
  }
  list.sort((a, b) => num(b.actual) - num(a.actual) || num(b.count) - num(a.count) || String(a.domain || "").localeCompare(String(b.domain || "")));
  return list.slice(0, 10);
}

/**
 * Pure display-layer promotion for Behavior responses already enriched by overlayBehaviorEvidence.
 * Never alters score, Guardian, current, baseline, changes, summary, or dqiOverlay.
 * @param {Record<string, any>} payload
 */
export function promoteBehaviorDqiDisplay(payload) {
  if (!payload || !Array.isArray(payload.clients) || payload.dqiOverlay?.status !== "ok") return payload;

  let totalPromotedActual = 0;

  const clients = payload.clients.map((client) => {
    const srcGroups = client?.serviceGroups;
    if (!srcGroups || typeof srcGroups !== "object") return client;

    const nextGroups = {
      online: (Array.isArray(srcGroups.online) ? srcGroups.online : []).map((item) => ({ ...item, samples: Array.isArray(item.samples) ? [...item.samples] : [] })),
      infrastructure: (Array.isArray(srcGroups.infrastructure) ? srcGroups.infrastructure : []).map((item) => ({ ...item, samples: Array.isArray(item.samples) ? [...item.samples] : [] })),
      adsTracking: (Array.isArray(srcGroups.adsTracking) ? srcGroups.adsTracking : []).map((item) => ({ ...item, samples: Array.isArray(item.samples) ? [...item.samples] : [] })),
      policyBlocked: Array.isArray(srcGroups.policyBlocked) ? [...srcGroups.policyBlocked] : [],
      unknown: []
    };

    let clientChanged = false;
    let clientPromotedActual = 0;

    for (const entry of (Array.isArray(srcGroups.unknown) ? srcGroups.unknown : [])) {
      const samples = Array.isArray(entry.samples) ? entry.samples : [];
      const promotedSamples = [];
      const remainingSamples = [];
      for (const sample of samples) {
        if (isResolvedDqi(sample?.dqi) && num(sample.actual) > 0) promotedSamples.push(sample);
        else remainingSamples.push(sample);
      }
      if (!promotedSamples.length) {
        nextGroups.unknown.push({ ...entry, samples: [...samples] });
        continue;
      }

      clientChanged = true;
      let promotedActualSum = 0;
      let promotedCountSum = 0;
      let promotedBlockedSum = 0;
      let promotedNewSum = 0;

      for (const sample of promotedSamples) {
        const meta = describeDqiService(sample.dqi);
        const targetList = nextGroups[meta.bucket];
        const sampleActual = num(sample.actual);
        const sampleCount = num(sample.count);
        const sampleBlocked = num(sample.blocked);
        const sampleIsNew = Boolean(sample.isNew);

        promotedActualSum += sampleActual;
        promotedCountSum += sampleCount;
        promotedBlockedSum += sampleBlocked;
        if (sampleIsNew) promotedNewSum += 1;
        clientPromotedActual += sampleActual;

        const matchKey = normalizeMatchKey(meta);
        const existingIndex = targetList.findIndex((item) => normalizeMatchKey(item) === matchKey);
        if (existingIndex >= 0) {
          const prev = targetList[existingIndex];
          const updated = {
            ...prev,
            actual: num(prev.actual) + sampleActual,
            count: num(prev.count) + sampleCount,
            blocked: num(prev.blocked) + sampleBlocked,
            domains: num(prev.domains) + 1,
            newDomains: num(prev.newDomains) + (sampleIsNew ? 1 : 0),
            samples: mergeSample(prev, sample)
          };
          if (prev.source === "learned") {
            updated.service = meta.service;
            updated.associationService = meta.service;
          }
          targetList[existingIndex] = updated;
        } else {
          targetList.push({
            serviceId: meta.serviceId,
            service: meta.service,
            vendor: meta.vendor,
            role: meta.role,
            roleLabel: meta.roleLabel,
            category: meta.category,
            categoryLabel: meta.categoryLabel,
            known: true,
            source: "dqi_candidate",
            confidence: "candidate",
            candidateOnly: true,
            infrastructure: meta.infrastructure,
            count: sampleCount,
            actual: sampleActual,
            blocked: sampleBlocked,
            domains: 1,
            newDomains: sampleIsNew ? 1 : 0,
            samples: [{ ...sample }]
          });
        }
      }

      const remainingActual = Math.max(0, num(entry.actual) - promotedActualSum);
      if (remainingSamples.length > 0 || remainingActual > 0) {
        const remainingCount = Math.max(0, num(entry.count) - promotedCountSum);
        const remainingBlocked = Math.max(0, num(entry.blocked) - promotedBlockedSum);
        const remainingDomains = Math.max(remainingSamples.length, num(entry.domains) - promotedSamples.length);
        const remainingNew = Math.max(0, num(entry.newDomains) - promotedNewSum);
        if (remainingActual > 0) {
          nextGroups.unknown.push({
            ...entry,
            actual: remainingActual,
            count: Math.max(remainingActual, remainingCount),
            blocked: remainingBlocked,
            domains: remainingDomains,
            newDomains: remainingNew,
            samples: remainingSamples
          });
        }
      }
    }

    let nextNewDomains = client.newDomains;
    let nextNewDomainSummary = client.newDomainSummary;
    if (Array.isArray(client.newDomains)) {
      let newDomainChanged = false;
      const mapped = client.newDomains.map((item) => {
        if (item?.known || !isResolvedDqi(item?.dqi)) return item;
        newDomainChanged = true;
        const meta = describeDqiService(item.dqi);
        return {
          ...item,
          serviceId: meta.serviceId,
          service: meta.service,
          vendor: meta.vendor,
          role: meta.role,
          roleLabel: meta.roleLabel,
          category: meta.category,
          categoryLabel: meta.categoryLabel,
          known: true,
          source: "dqi_candidate",
          confidence: "candidate",
          candidateOnly: true,
          infrastructure: meta.infrastructure
        };
      });
      if (newDomainChanged) {
        nextNewDomains = mapped;
        if (client.newDomainSummary) nextNewDomainSummary = summarizeNewDomainsDisplay(mapped);
      }
    }

    if (!clientChanged && nextNewDomains === client.newDomains) return client;

    nextGroups.online = nextGroups.online.sort(serviceOrder).slice(0, 12);
    nextGroups.infrastructure = nextGroups.infrastructure.sort(serviceOrder).slice(0, 10);
    nextGroups.adsTracking = nextGroups.adsTracking.sort(serviceOrder).slice(0, 10);
    nextGroups.unknown = nextGroups.unknown.sort(serviceOrder).slice(0, 10);

    const seenServices = new Map();
    for (const list of [nextGroups.online, nextGroups.infrastructure, nextGroups.adsTracking, nextGroups.unknown, nextGroups.policyBlocked]) {
      for (const item of list) {
        const key = `${item.serviceId || item.service}|${item.category || ""}`;
        const prev = seenServices.get(key);
        if (!prev || num(item.actual) > num(prev.actual)) seenServices.set(key, item);
      }
    }
    const nextServices = [...seenServices.values()].sort(serviceOrder).slice(0, 12);
    totalPromotedActual += clientPromotedActual;

    return {
      ...client,
      services: nextServices,
      serviceGroups: nextGroups,
      ...(nextNewDomains !== client.newDomains ? { newDomains: nextNewDomains } : {}),
      ...(nextNewDomainSummary !== client.newDomainSummary ? { newDomainSummary: nextNewDomainSummary } : {})
    };
  });

  if (!totalPromotedActual && clients.every((item, index) => item === payload.clients[index])) return payload;

  const baseCoverage = payload.coverage;
  const nextCoverage = baseCoverage && typeof baseCoverage === "object"
    ? (() => {
        const actual = num(baseCoverage.actual);
        const confirmed = num(baseCoverage.confirmedActual);
        const learned = num(baseCoverage.learnedActual);
        const explainable = Math.min(actual || (confirmed + learned + totalPromotedActual), confirmed + learned + totalPromotedActual);
        return {
          ...baseCoverage,
          builtinActualCoverage: baseCoverage.actualCoverage,
          dqiCandidateActual: totalPromotedActual,
          dqiCandidateCoverage: actual > 0 ? Math.min(1, totalPromotedActual / actual) : 0,
          explainableActual: explainable,
          actualCoverage: actual > 0 ? Math.min(1, explainable / actual) : 0
        };
      })()
    : baseCoverage;

  return {
    ...payload,
    clients,
    ...(nextCoverage ? { coverage: nextCoverage } : {})
  };
}
