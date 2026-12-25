import { createHash } from "node:crypto";
import { CATALOG_VERSION, SERVICE_CATALOG } from "./domain-intelligence/catalog.mjs";
import {
  ADS_TRACKING_ROLES,
  DOMAIN_CATEGORY_LABELS,
  DOMAIN_ROLE_LABELS,
  RISK_CATEGORIES,
  SYSTEM_INFRASTRUCTURE_ROLES
} from "./domain-intelligence/roles.mjs";

const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  "ac.cn", "com.cn", "edu.cn", "gov.cn", "mil.cn", "net.cn", "org.cn",
  "com.hk", "edu.hk", "gov.hk", "net.hk", "org.hk",
  "com.tw", "edu.tw", "gov.tw", "net.tw", "org.tw",
  "co.jp", "ne.jp", "or.jp", "co.kr", "or.kr",
  "co.uk", "org.uk", "me.uk", "com.au", "net.au", "org.au"
]);

const LEARNED_ENTRY_LIMIT = 1000;

function cleanHostname(value) {
  return String(value || "").trim().toLowerCase().replace(/^\.+|\.+$/g, "");
}

function isIpv4(value) {
  const parts = value.split(".");
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

function matchesSuffix(hostname, suffix) {
  return hostname === suffix || hostname.endsWith(`.${suffix}`);
}

export function isValidDnsHostname(value) {
  const hostname = cleanHostname(value);
  if (!hostname || hostname.length > 253 || isIpv4(hostname) || hostname.includes(":")) return false;
  return hostname.split(".").every((label) =>
    label.length > 0
    && label.length <= 63
    && /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/i.test(label)
  );
}

export function registrableDomain(value) {
  const hostname = cleanHostname(value);
  if (!hostname || isIpv4(hostname) || hostname.includes(":")) return hostname;
  if (matchesSuffix(hostname, "in-addr.arpa")) return "in-addr.arpa";
  if (matchesSuffix(hostname, "ip6.arpa")) return "ip6.arpa";
  const labels = hostname.split(".").filter(Boolean);
  if (labels.length <= 2) return hostname;
  const lastTwo = labels.slice(-2).join(".");
  return MULTI_LABEL_PUBLIC_SUFFIXES.has(lastTwo)
    ? labels.slice(-3).join(".")
    : lastTwo;
}

function normalizedService(service) {
  const id = String(service?.id || "").trim();
  const name = String(service?.name || "").trim();
  const role = DOMAIN_ROLE_LABELS[service?.role] ? String(service.role) : "general";
  const category = DOMAIN_CATEGORY_LABELS[service?.category] ? String(service.category) : "general";
  if (!id || !name) throw new Error("Domain Intelligence catalog 的 service id/name 不能为空");
  const domains = (Array.isArray(service.domains) ? service.domains : []).map((rule) => {
    const domain = cleanHostname(typeof rule === "string" ? rule : rule?.domain);
    const match = typeof rule === "object" && rule?.match === "exact" ? "exact" : "suffix";
    if (!domain || isIpv4(domain) || domain.includes(":")) throw new Error(`Domain Intelligence 规则无效：${domain || "<empty>"}`);
    return Object.freeze({ domain, match });
  });
  if (!domains.length) throw new Error(`Domain Intelligence service ${id} 没有域名规则`);
  return Object.freeze({
    id,
    name,
    vendor: String(service.vendor || "").trim(),
    role,
    category,
    infrastructure: Boolean(service.infrastructure),
    domains: Object.freeze(domains)
  });
}

export function compileServiceCatalog(catalog = SERVICE_CATALOG) {
  const exactIndex = new Map();
  const suffixIndex = new Map();
  const servicesById = new Map();
  const services = [];
  for (const raw of catalog) {
    const service = normalizedService(raw);
    if (servicesById.has(service.id)) throw new Error(`Domain Intelligence service id 重复：${service.id}`);
    servicesById.set(service.id, service);
    services.push(service);
    for (const rule of service.domains) {
      const index = rule.match === "exact" ? exactIndex : suffixIndex;
      const previous = index.get(rule.domain);
      if (previous && previous.id !== service.id) {
        throw new Error(`Domain Intelligence ${rule.match} 规则重复：${rule.domain}`);
      }
      index.set(rule.domain, service);
    }
  }
  return { exactIndex, suffixIndex, servicesById, services: Object.freeze(services) };
}

export function resolveCompiledCatalog(value, compiled) {
  const hostname = cleanHostname(value);
  if (!hostname || isIpv4(hostname) || hostname.includes(":")) return null;
  const exact = compiled.exactIndex.get(hostname);
  if (exact) return exact;
  const labels = hostname.split(".");
  for (let index = 0; index < labels.length; index += 1) {
    const service = compiled.suffixIndex.get(labels.slice(index).join("."));
    if (service) return service;
  }
  return null;
}

const BUILTIN = compileServiceCatalog(SERVICE_CATALOG);
const CATALOG_FINGERPRINT = createHash("sha256")
  .update(JSON.stringify(BUILTIN.services.map((service) => ({
    id: service.id,
    name: service.name,
    vendor: service.vendor,
    role: service.role,
    category: service.category,
    infrastructure: service.infrastructure,
    domains: service.domains
  }))))
  .digest("hex");
let learnedIndex = new Map();

function customCategory(hostname, customRules = {}) {
  for (const [category, values] of Object.entries(customRules || {})) {
    const rules = Array.isArray(values) ? values : String(values || "").split(/[\s,;]+/u);
    for (const value of rules) {
      const rule = cleanHostname(value).replace(/^\*\./, "");
      if (rule && matchesSuffix(hostname, rule)) return category;
    }
  }
  return "";
}

function baseResult(hostname, identity, source, confidence) {
  const root = registrableDomain(hostname);
  return {
    hostname,
    root,
    serviceId: identity?.id || "",
    associationServiceId: identity?.anchorServiceId || "",
    associationService: identity?.anchorName || "",
    service: identity?.name || root || hostname || "未知服务",
    vendor: identity?.vendor || "",
    role: identity?.role || "general",
    roleLabel: DOMAIN_ROLE_LABELS[identity?.role || "general"],
    category: identity?.category || "general",
    categoryLabel: DOMAIN_CATEGORY_LABELS[identity?.category || "general"],
    known: Boolean(identity),
    source,
    confidence,
    infrastructure: Boolean(identity && (identity.infrastructure || isSystemInfrastructureRole(identity.role))),
    categorySource: identity ? source : "unknown"
  };
}

export function describeBuiltinDomain(value) {
  const hostname = cleanHostname(value);
  const service = resolveCompiledCatalog(hostname, BUILTIN);
  return baseResult(hostname, service, service ? "builtin" : "unknown", service ? "confirmed" : "none");
}

function learnedFor(hostname) {
  if (!hostname) return null;
  return learnedIndex.get(hostname) || learnedIndex.get(registrableDomain(hostname)) || null;
}

export function setLearnedEntries(entries = []) {
  const next = new Map();
  for (const input of Array.isArray(entries) ? entries.slice(0, LEARNED_ENTRY_LIMIT) : []) {
    if (!isValidDnsHostname(input?.domain)) continue;
    const domain = registrableDomain(input?.domain);
    const anchor = BUILTIN.servicesById.get(String(input?.serviceId || ""));
    const confidence = input?.confidence === "high" ? "high" : input?.confidence === "medium" ? "medium" : "";
    if (!domain || !anchor || anchor.infrastructure || isSystemInfrastructureRole(anchor.role) || !confidence || isRiskCategory(anchor.category)) continue;
    if (resolveCompiledCatalog(domain, BUILTIN)) continue;
    const subject = anchor.vendor || anchor.name;
    next.set(domain, Object.freeze({
      domain,
      id: `learned:${domain}`,
      name: String(input?.label || (confidence === "high" ? `${subject} 相关服务` : `可能关联 ${subject}`)),
      vendor: anchor.vendor,
      role: anchor.role,
      category: "general",
      infrastructure: false,
      confidence,
      anchorServiceId: anchor.id,
      anchorName: anchor.name
    }));
  }
  learnedIndex = next;
  return learnedIndex.size;
}

export function extractCnameTargets(answers) {
  if (!answers) return [];
  let items = answers;
  if (typeof answers === "string") {
    const trimmed = answers.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
      try {
        const parsed = JSON.parse(trimmed);
        items = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        items = trimmed.split(/[;,\n]+/u);
      }
    } else {
      items = trimmed.split(/[;,\n]+/u);
    }
  }
  if (!Array.isArray(items)) return [];
  const targets = [];
  const seen = new Set();
  for (const item of items) {
    let candidate = "";
    if (typeof item === "string") {
      const m = item.trim().match(/^CNAME\s+([a-z0-9_.-]+)$/i);
      if (m) candidate = cleanHostname(m[1]);
    } else if (item && typeof item === "object") {
      const type = String(item.type || item.recordType || "").trim().toUpperCase();
      if (type === "CNAME") {
        candidate = cleanHostname(item.value || item.rdata || item.data || item.target || item.cname || "");
      }
    }
    if (candidate && isValidDnsHostname(candidate) && !seen.has(candidate)) {
      seen.add(candidate);
      targets.push(candidate);
    }
  }
  return targets;
}

function protocolFallbackIdentity(hostname) {
  if (!hostname) return null;
  if (matchesSuffix(hostname, "in-addr.arpa") || matchesSuffix(hostname, "ip6.arpa")) {
    return { id: "protocol:reverse_dns", name: "反向 DNS 解析", vendor: "", role: "reverse_dns", category: "network", infrastructure: true };
  }
  if (matchesSuffix(hostname, "local") || matchesSuffix(hostname, "lan") || matchesSuffix(hostname, "home.arpa")
      || hostname.startsWith("_dns-sd.") || hostname.includes("._dns-sd.")) {
    return { id: "protocol:local_discovery", name: "局域网服务发现", vendor: "", role: "local_discovery", category: "network", infrastructure: true };
  }
  if (/^(?:[a-z0-9-]+\.)*ntp\./i.test(hostname) || /^ntp[0-9-]*\./i.test(hostname) || /^time[0-9-]*\./i.test(hostname)) {
    return { id: "protocol:ntp", name: "网络时间同步 (NTP)", vendor: "", role: "ntp", category: "network", infrastructure: true };
  }
  if (/^(?:stun|turn)[0-9-]*\./i.test(hostname)) {
    return { id: "protocol:stun", name: "NAT 穿透 / 连通性探测", vendor: "", role: "connectivity", category: "network", infrastructure: true };
  }
  return null;
}

export function describeDomainWithAnswers(value, answers, customRules = {}) {
  const direct = describeDomain(value, customRules);
  if (direct.known) return direct;
  const hostname = cleanHostname(value);
  const proto = protocolFallbackIdentity(hostname);
  if (proto) {
    return baseResult(hostname, proto, "protocol", "inferred");
  }
  for (const target of extractCnameTargets(answers)) {
    if (target === hostname) continue;
    const via = describeDomain(target, customRules);
    if (via.known) {
      return {
        ...direct,
        serviceId: via.serviceId,
        service: via.service,
        vendor: via.vendor,
        role: via.role,
        roleLabel: via.roleLabel,
        category: via.category,
        categoryLabel: via.categoryLabel,
        known: true,
        source: "cname",
        confidence: "inferred",
        infrastructure: via.infrastructure,
        categorySource: "cname",
        cnameTarget: target
      };
    }
  }
  return direct;
}

export function describeDomain(value, customRules = {}) {
  const hostname = cleanHostname(value);
  const builtin = resolveCompiledCatalog(hostname, BUILTIN);
  const learned = builtin ? null : learnedFor(hostname);
  const identity = builtin || learned;
  const identitySource = builtin ? "builtin" : learned ? "learned" : "unknown";
  const result = baseResult(
    hostname,
    identity,
    identitySource,
    builtin ? "confirmed" : learned?.confidence || "none"
  );
  if (builtin && ["reverse_dns", "local_discovery"].includes(builtin.role)) return result;
  const custom = customCategory(hostname, customRules);
  if (!custom) return result;
  return {
    ...result,
    category: custom,
    categoryLabel: DOMAIN_CATEGORY_LABELS[custom] || "自定义关注",
    known: true,
    source: identity ? identitySource : "custom",
    confidence: identity ? result.confidence : "confirmed",
    categorySource: "custom"
  };
}

function deduplicatedRules(rules) {
  const seen = new Set();
  return rules.filter((rule) => {
    const key = `${rule.domain}|${rule.exact ? 1 : 0}`;
    if (!rule.domain || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function getIntelligenceMatchRules(customRules = {}) {
  const confirmed = BUILTIN.services.flatMap((service) => service.domains.map((rule) => ({
    domain: rule.domain,
    exact: rule.match === "exact"
  })));
  for (const values of Object.values(customRules || {})) {
    const rules = Array.isArray(values) ? values : String(values || "").split(/[\s,;]+/u);
    for (const value of rules) {
      const domain = cleanHostname(value).replace(/^\*\./, "");
      if (domain) confirmed.push({ domain, exact: false });
    }
  }
  const learned = [...learnedIndex.values()].map((entry) => ({ domain: entry.domain, exact: false }));
  const infrastructure = BUILTIN.services
    .filter((service) => service.infrastructure || isSystemInfrastructureRole(service.role))
    .flatMap((service) => service.domains.map((rule) => ({
      domain: rule.domain,
      exact: rule.match === "exact"
    })));
  return {
    confirmed: deduplicatedRules(confirmed),
    learned: deduplicatedRules(learned),
    infrastructure: deduplicatedRules(infrastructure)
  };
}

export function getServiceById(id) {
  return BUILTIN.servicesById.get(String(id || "")) || null;
}

export function getDomainIntelligenceStatus() {
  return {
    catalogVersion: CATALOG_VERSION,
    catalogFingerprint: CATALOG_FINGERPRINT,
    builtinServices: BUILTIN.services.length,
    builtinRules: BUILTIN.exactIndex.size + BUILTIN.suffixIndex.size,
    learnedEntries: learnedIndex.size
  };
}

export { CATALOG_FINGERPRINT, CATALOG_VERSION, DOMAIN_CATEGORY_LABELS, DOMAIN_ROLE_LABELS, SERVICE_CATALOG };

export function isRiskCategory(category) {
  return RISK_CATEGORIES.includes(String(category || ""));
}

export function isAdsTrackingRole(role) {
  return ADS_TRACKING_ROLES.includes(String(role || ""));
}

export function isSystemInfrastructureRole(role) {
  return SYSTEM_INFRASTRUCTURE_ROLES.includes(String(role || ""));
}
