import { connect as netConnect, isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
import { domainToASCII } from "node:url";
import { Ip2RegionDatabase, validateIp2RegionBuffer, validateIp2RegionFile } from "./ip2region-xdb.mjs";

export const DEFAULT_IP2REGION_VERSION_URL = "https://api.github.com/repos/lionsoul2014/ip2region/releases/latest";
export const DEFAULT_IP2REGION_DATABASE_URL = "https://raw.githubusercontent.com/lionsoul2014/ip2region/{version}/data/ip2region_v4.xdb";
export const DEFAULT_IP2REGION_MIRROR_URL = "";
const DEFAULT_CHECK_INTERVAL_DAYS = 7;
const DEFAULT_RETRY_INTERVAL_HOURS = 6;
const MAX_DATABASE_BYTES = 64 * 1024 * 1024;
const MAX_VERSION_BYTES = 1024 * 1024;
const VERSION_TIMEOUT_MS = 30000;
const DATABASE_TIMEOUT_MS = 15 * 60 * 1000;

function ipv4Number(value) {
  return value.split(".").reduce((total, part) => (total * 256) + Number(part), 0) >>> 0;
}

function ipv4InRange(value, network, bits) {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4Number(value) & mask) === (ipv4Number(network) & mask);
}

export function addressScope(value) {
  const ip = String(value || "").trim().replace(/^\[|\]$/g, "");
  const family = isIP(ip);
  if (!family) return { ip, family: 0, scope: "invalid", public: false, label: "无效地址" };
  if (family === 4) {
    const ranges = [
      ["0.0.0.0", 8, "保留地址"], ["10.0.0.0", 8, "私有网络"],
      ["100.64.0.0", 10, "运营商共享地址"], ["127.0.0.0", 8, "本机回环"],
      ["169.254.0.0", 16, "链路本地"], ["172.16.0.0", 12, "私有网络"],
      ["192.0.0.0", 24, "保留地址"], ["192.0.2.0", 24, "文档示例地址"],
      ["192.168.0.0", 16, "私有网络"], ["198.18.0.0", 15, "测试网络"],
      ["198.51.100.0", 24, "文档示例地址"], ["203.0.113.0", 24, "文档示例地址"],
      ["224.0.0.0", 4, "组播地址"], ["240.0.0.0", 4, "保留地址"]
    ];
    const match = ranges.find(([network, bits]) => ipv4InRange(ip, network, bits));
    return match
      ? { ip, family, scope: "special", public: false, label: match[2] }
      : { ip, family, scope: "public", public: true, label: "公网 IPv4" };
  }
  const normalized = ip.toLowerCase();
  const special = normalized === "::" ? "未指定地址"
    : normalized === "::1" ? "本机回环"
      : normalized.startsWith("fe8") || normalized.startsWith("fe9") || normalized.startsWith("fea") || normalized.startsWith("feb") ? "链路本地"
        : normalized.startsWith("fc") || normalized.startsWith("fd") ? "唯一本地地址"
          : normalized.startsWith("ff") ? "组播地址"
            : normalized.startsWith("2001:db8") ? "文档示例地址"
              : "";
  return special
    ? { ip, family, scope: "special", public: false, label: special }
    : { ip, family, scope: "public", public: true, label: "公网 IPv6" };
}

export function extractAnswerIps(value, limit = 8) {
  const matches = String(value || "").match(/(?:\d{1,3}\.){3}\d{1,3}|(?:[a-f0-9]{0,4}:){2,7}[a-f0-9]{0,4}/gi) || [];
  const unique = [];
  for (const candidate of matches) {
    const ip = candidate.replace(/^\[|\]$/g, "");
    if (!isIP(ip) || unique.includes(ip)) continue;
    unique.push(ip);
    if (unique.length >= limit) break;
  }
  return unique;
}

export function extractAnswerHostnames(value, limit = 3) {
  const text = String(value || "").trim();
  if (!text) return [];
  const candidates = [];
  try {
    const parsed = new URL(text);
    if (parsed.hostname) candidates.push(parsed.hostname);
  } catch { /* 普通域名或应答列表由下方提取 */ }
  const matches = text.match(/(?:[a-z0-9\u0080-\uffff](?:[a-z0-9_\-\u0080-\uffff]{0,61}[a-z0-9\u0080-\uffff])?\.)+[a-z\u0080-\uffff](?:[a-z0-9\-\u0080-\uffff]{0,61}[a-z0-9\u0080-\uffff])?\.?/gi) || [];
  candidates.push(...matches);
  const unique = [];
  for (const candidate of candidates) {
    const ascii = domainToASCII(String(candidate).replace(/\.$/, "").toLowerCase());
    if (!ascii || ascii.length > 253 || ascii.split(".").some((label) => !label || label.length > 63)) continue;
    if (!unique.includes(ascii)) unique.push(ascii);
    if (unique.length >= limit) break;
  }
  return unique;
}

export async function resolveLookupTargets(value, options = {}) {
  const limit = Math.min(8, Math.max(1, Number(options.limit || 8)));
  const directIps = extractAnswerIps(value, limit);
  if (directIps.length) return { ips: directIps, hostname: "", inputType: "ip", error: "" };
  const hostnames = extractAnswerHostnames(value, 3);
  if (!hostnames.length) return { ips: [], hostname: "", inputType: "invalid", error: "没有识别到有效 IP 或域名" };
  const resolver = options.resolver || dnsLookup;
  const resolved = [];
  let lastError = "";
  for (const hostname of hostnames) {
    try {
      const answers = await resolver(hostname, { all: true, verbatim: true });
      for (const answer of Array.isArray(answers) ? answers : [answers]) {
        const address = String(answer?.address || answer || "").trim();
        if (!isIP(address) || resolved.includes(address)) continue;
        resolved.push(address);
        if (resolved.length >= limit) break;
      }
    } catch (error) {
      lastError = String(error?.code === "ENOTFOUND" ? "域名不存在或当前 DNS 无法解析" : error?.message || "域名解析失败");
    }
    if (resolved.length >= limit) break;
  }
  return {
    ips: resolved,
    hostname: hostnames[0],
    inputType: "domain",
    error: resolved.length ? "" : `${hostnames[0]}：${lastError || "没有获得 A/AAAA 地址"}`
  };
}

export function normalizeIpInfoSettings(input = {}, current = {}) {
  const booleanValue = (value, fallback) => {
    if (value === undefined || value === null || value === "") return Boolean(fallback);
    if (typeof value === "boolean") return value;
    return ["1", "true", "yes", "on", "enabled"].includes(String(value).trim().toLowerCase());
  };
  const integerValue = (value, fallback, minimum, maximum) => {
    const parsed = Number.parseInt(String(value ?? fallback), 10);
    return Math.min(maximum, Math.max(minimum, Number.isFinite(parsed) ? parsed : fallback));
  };

  const enabled = booleanValue(input.enabled, current.enabled !== false);
  const scheduledCheck = booleanValue(input.scheduledCheck, current.scheduledCheck !== false);
  const autoUpdate = booleanValue(input.autoUpdate, current.autoUpdate !== false);
  const checkIntervalDays = integerValue(
    input.checkIntervalDays,
    Number(current.checkIntervalDays || DEFAULT_CHECK_INTERVAL_DAYS),
    1,
    90
  );
  const retryIntervalHours = integerValue(
    input.retryIntervalHours,
    Number(current.retryIntervalHours || DEFAULT_RETRY_INTERVAL_HOURS),
    1,
    72
  );
  const connectionMode = ["direct", "proxy"].includes(String(input.connectionMode || ""))
    ? String(input.connectionMode)
    : (["direct", "proxy"].includes(String(current.connectionMode || "")) ? String(current.connectionMode) : "direct");

  const normalizeResourceUrl = (value, fallback, label, allowVersionPlaceholder = false) => {
    const raw = String(value ?? fallback).trim().slice(0, 2048);
    if (!raw) throw Object.assign(new Error(`${label}不能为空`), { statusCode: 400 });
    const probe = allowVersionPlaceholder ? raw.replaceAll("{version}", "v0.0.0") : raw;
    let parsed;
    try { parsed = new URL(probe); } catch { /* 下方统一报错 */ }
    if (!parsed || !["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
      throw Object.assign(new Error(`${label}必须是 http:// 或 https:// 地址`), { statusCode: 400 });
    }
    if (parsed.username || parsed.password) {
      throw Object.assign(new Error(`${label}不能包含账号或密码`), { statusCode: 400 });
    }
    return raw;
  };

  const versionUrl = normalizeResourceUrl(
    input.versionUrl ?? current.versionUrl ?? DEFAULT_IP2REGION_VERSION_URL,
    DEFAULT_IP2REGION_VERSION_URL,
    "版本信息地址"
  );
  const databaseUrl = normalizeResourceUrl(
    input.databaseUrl ?? current.databaseUrl ?? DEFAULT_IP2REGION_DATABASE_URL,
    DEFAULT_IP2REGION_DATABASE_URL,
    "数据库下载地址",
    true
  );
  const mirrorInput = String(input.mirrorUrl ?? current.mirrorUrl ?? DEFAULT_IP2REGION_MIRROR_URL).trim();
  const mirrorUrl = mirrorInput
    ? normalizeResourceUrl(mirrorInput, DEFAULT_IP2REGION_MIRROR_URL, "下载镜像地址").replace(/\/+$/, "")
    : "";

  const proxyInput = String(input.proxyUrl ?? current.proxyUrl ?? "").trim();
  let proxyUrl = "";
  let proxyUsername = String(input.proxyUsername ?? current.proxyUsername ?? "").trim().slice(0, 128);
  let proxyPassword = String(input.proxyPassword ?? "");
  if (proxyPassword.startsWith("••••••")) proxyPassword = String(current.proxyPassword || "");
  if (proxyPassword.length > 256) throw Object.assign(new Error("代理密码过长"), { statusCode: 400 });
  if (proxyInput) {
    let parsed;
    try { parsed = new URL(proxyInput); } catch { /* 下方统一报错 */ }
    if (!parsed || !["http:", "https:", "socks5:", "socks5h:"].includes(parsed.protocol) || !parsed.hostname) {
      throw Object.assign(new Error("更新代理必须是 http://、https:// 或 socks5:// 地址"), { statusCode: 400 });
    }
    if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
      throw Object.assign(new Error("代理地址不能包含路径、查询参数或片段"), { statusCode: 400 });
    }
    if (!proxyUsername && parsed.username) proxyUsername = decodeURIComponent(parsed.username).slice(0, 128);
    if (!proxyPassword && parsed.password) proxyPassword = decodeURIComponent(parsed.password).slice(0, 256);
    parsed.username = "";
    parsed.password = "";
    proxyUrl = parsed.toString().replace(/\/$/, "");
  } else {
    proxyUsername = "";
    proxyPassword = "";
  }
  if (connectionMode === "proxy" && !proxyUrl) {
    throw Object.assign(new Error("选择使用代理时必须填写代理地址"), { statusCode: 400 });
  }
  return {
    enabled, scheduledCheck, autoUpdate, checkIntervalDays, retryIntervalHours,
    versionUrl, databaseUrl, mirrorUrl, connectionMode, proxyUrl, proxyUsername, proxyPassword
  };
}

function connectHttpTunnel(settings, targetHost, targetPort) {
  const proxy = new URL(settings.proxyUrl);
  return new Promise((resolve, reject) => {
    const transport = proxy.protocol === "https:" ? https : http;
    const headers = { Host: `${targetHost}:${targetPort}` };
    if (settings.proxyUsername || settings.proxyPassword) {
      headers["Proxy-Authorization"] = `Basic ${Buffer.from(`${settings.proxyUsername || ""}:${settings.proxyPassword || ""}`).toString("base64")}`;
    }
    let settled = false;
    const finish = (error, socket = null) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(socket);
    };
    const request = transport.request({
      hostname: proxy.hostname,
      port: Number(proxy.port || (proxy.protocol === "https:" ? 443 : 80)),
      method: "CONNECT",
      path: `${targetHost}:${targetPort}`,
      headers,
      timeout: 10000
    });
    request.once("connect", (response, socket, head) => {
      if (response.statusCode !== 200) {
        socket.destroy();
        finish(new Error(`更新代理返回 HTTP ${response.statusCode}`));
        return;
      }
      if (head?.length) socket.unshift(head);
      finish(null, socket);
    });
    request.once("timeout", () => request.destroy(new Error("更新代理连接超时")));
    request.once("error", (error) => finish(error));
    request.end();
  });
}

function readSocketBytes(socket, size) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const onError = (error) => { cleanup(); reject(error); };
    const onClose = () => { cleanup(); reject(new Error("SOCKS5 代理提前关闭连接")); };
    const onData = (chunk) => {
      chunks.push(chunk);
      total += chunk.length;
      if (total < size) return;
      cleanup();
      const payload = Buffer.concat(chunks, total);
      if (payload.length > size) socket.unshift(payload.subarray(size));
      resolve(payload.subarray(0, size));
    };
    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
  });
}

async function connectSocksTunnel(settings, targetHost, targetPort) {
  const proxy = new URL(settings.proxyUrl);
  const socket = netConnect({ host: proxy.hostname, port: Number(proxy.port || 1080) });
  socket.setTimeout(10000, () => socket.destroy(new Error("SOCKS5 代理连接超时")));
  await new Promise((resolve, reject) => {
    const onConnect = () => { socket.off("error", onError); resolve(); };
    const onError = (error) => { socket.off("connect", onConnect); reject(error); };
    socket.once("connect", onConnect);
    socket.once("error", onError);
  });
  try {
    const useAuth = Boolean(settings.proxyUsername || settings.proxyPassword);
    socket.write(Buffer.from(useAuth ? [0x05, 0x02, 0x00, 0x02] : [0x05, 0x01, 0x00]));
    const method = await readSocketBytes(socket, 2);
    if (method[0] !== 0x05 || method[1] === 0xff) throw new Error("SOCKS5 代理不接受当前认证方式");
    if (method[1] === 0x02) {
      const username = Buffer.from(settings.proxyUsername || "", "utf8");
      const password = Buffer.from(settings.proxyPassword || "", "utf8");
      if (username.length > 255 || password.length > 255) throw new Error("SOCKS5 用户名或密码过长");
      socket.write(Buffer.concat([Buffer.from([0x01, username.length]), username, Buffer.from([password.length]), password]));
      const auth = await readSocketBytes(socket, 2);
      if (auth[1] !== 0x00) throw new Error("SOCKS5 代理认证失败");
    } else if (method[1] !== 0x00) {
      throw new Error("SOCKS5 代理返回了不支持的认证方式");
    }
    const hostname = Buffer.from(targetHost, "utf8");
    if (!hostname.length || hostname.length > 255) throw new Error("SOCKS5 目标主机名无效");
    const port = Buffer.from([(targetPort >> 8) & 0xff, targetPort & 0xff]);
    socket.write(Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostname.length]), hostname, port]));
    const reply = await readSocketBytes(socket, 4);
    if (reply[0] !== 0x05 || reply[1] !== 0x00) throw new Error(`SOCKS5 代理连接失败（代码 ${reply[1]}）`);
    const addressSize = reply[3] === 0x01 ? 4 : reply[3] === 0x04 ? 16 : reply[3] === 0x03 ? (await readSocketBytes(socket, 1))[0] : -1;
    if (addressSize < 0) throw new Error("SOCKS5 代理返回了无效地址类型");
    await readSocketBytes(socket, addressSize + 2);
    socket.setTimeout(0);
    return socket;
  } catch (error) {
    socket.destroy();
    throw error;
  }
}

function connectProxyTunnel(settings, targetHost, targetPort) {
  const protocol = new URL(settings.proxyUrl).protocol;
  return protocol === "socks5:" || protocol === "socks5h:"
    ? connectSocksTunnel(settings, targetHost, targetPort)
    : connectHttpTunnel(settings, targetHost, targetPort);
}

function proxyConnection(settings, options, secure, callback) {
  const targetHost = String(options.servername || options.hostname || options.host || "");
  const targetPort = Number(options.port || (secure ? 443 : 80));
  connectProxyTunnel(settings, targetHost, targetPort).then((socket) => {
    if (!secure) {
      callback(null, socket);
      return;
    }
    const secureSocket = tls.connect({ socket, servername: targetHost, ALPNProtocols: ["http/1.1"] });
    const onSecureError = (error) => callback(error);
    secureSocket.once("error", onSecureError);
    secureSocket.once("secureConnect", () => {
      secureSocket.off("error", onSecureError);
      callback(null, secureSocket);
    });
  }, (error) => callback(error));
}

class ProxyHttpsAgent extends https.Agent {
  constructor(settings) { super({ keepAlive: false, maxSockets: 2 }); this.settings = settings; }
  createConnection(options, callback) { proxyConnection(this.settings, options, true, callback); }
}

class ProxyHttpAgent extends http.Agent {
  constructor(settings) { super({ keepAlive: false, maxSockets: 2 }); this.settings = settings; }
  createConnection(options, callback) { proxyConnection(this.settings, options, false, callback); }
}

function fetchBufferNative(url, maxBytes, timeoutMs, redirects = 5, family = 4) {
  return new Promise((resolve, reject) => {
    let target;
    try { target = new URL(url); } catch { reject(new Error("下载地址无效")); return; }
    const secure = target.protocol === "https:";
    if (!secure && target.protocol !== "http:") { reject(new Error("仅支持 HTTP 或 HTTPS 下载地址")); return; }
    const transport = secure ? https : http;
    let settled = false;
    const finish = (error, bytes = null) => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve(bytes);
    };
    const request = transport.get(target, {
      family: family || undefined,
      headers: {
        Accept: "application/octet-stream, application/json, text/plain",
        "User-Agent": "DNS-Query-UI/4.11.26"
      }
    }, (response) => {
      const status = Number(response.statusCode || 0);
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.resume();
        if (redirects <= 0) { finish(new Error("下载重定向次数过多")); return; }
        const next = new URL(response.headers.location, target).toString();
        fetchBufferNative(next, maxBytes, timeoutMs, redirects - 1, family).then(
          (bytes) => finish(null, bytes),
          (error) => finish(error)
        );
        return;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        finish(new Error(`HTTP ${status}`));
        return;
      }
      const declared = Number(response.headers["content-length"] || 0);
      if (declared > maxBytes) {
        response.resume();
        finish(new Error("下载内容超过允许大小"));
        return;
      }
      const chunks = [];
      let total = 0;
      response.on("data", (chunk) => {
        total += chunk.length;
        if (total > maxBytes) request.destroy(new Error("下载内容超过允许大小"));
        else chunks.push(chunk);
      });
      response.once("end", () => finish(null, Buffer.concat(chunks, total)));
      response.once("error", (error) => finish(error));
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error(`下载超时（${Math.round(timeoutMs / 1000)} 秒）`)));
    request.once("error", (error) => finish(error));
  });
}

async function fetchBufferDirect(url, maxBytes, timeoutMs) {
  const errors = [];
  for (const attempt of [{ name: "IPv4", family: 4 }, { name: "系统解析", family: 0 }]) {
    try {
      return await fetchBufferNative(url, maxBytes, timeoutMs, 5, attempt.family);
    } catch (error) {
      const message = String(error?.message || error);
      errors.push(`${attempt.name}: ${message}`);
      // IPv4 已经建立请求但长时间无数据时，系统解析通常仍会命中同一链路；
      // 不再重复等待一整轮超时，保证配置的超时是整次直连尝试的上限。
      if (/下载超时/.test(message)) break;
    }
  }
  throw new Error(errors.join("；"));
}

function fetchBufferViaProxy(url, settings, maxBytes, timeoutMs, redirects = 5) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const secure = target.protocol === "https:";
    const agent = secure ? new ProxyHttpsAgent(settings) : new ProxyHttpAgent(settings);
    const transport = secure ? https : http;
    const request = transport.get(target, {
      headers: { Accept: "application/octet-stream, application/json, text/plain", "User-Agent": "DNS-Query-UI/4.11.26" },
      agent
    }, (response) => {
      const status = Number(response.statusCode || 0);
      if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        response.resume();
        agent.destroy();
        if (redirects <= 0) {
          reject(new Error("下载重定向次数过多"));
          return;
        }
        const next = new URL(response.headers.location, target).toString();
        fetchBufferViaProxy(next, settings, maxBytes, timeoutMs, redirects - 1).then(resolve, reject);
        return;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        agent.destroy();
        reject(new Error(`HTTP ${status}`));
        return;
      }
      const declared = Number(response.headers["content-length"] || 0);
      if (declared > maxBytes) {
        response.resume();
        agent.destroy();
        reject(new Error("下载内容超过允许大小"));
        return;
      }
      const chunks = [];
      let total = 0;
      response.on("data", (chunk) => {
        total += chunk.length;
        if (total > maxBytes) request.destroy(new Error("下载内容超过允许大小"));
        else chunks.push(chunk);
      });
      response.once("end", () => {
        agent.destroy();
        resolve(Buffer.concat(chunks, total));
      });
    });
    request.setTimeout(timeoutMs, () => request.destroy(new Error("下载超时")));
    request.once("error", (error) => { agent.destroy(); reject(error); });
  });
}

function connectionAttempts(settings) {
  // 连接方式严格按用户选择执行：直连只走直连，代理只走代理。
  // 不再静默回退，避免版本检查与数据库下载实际通道不明确。
  if (settings.connectionMode === "proxy") {
    if (!settings.proxyUrl) throw new Error("使用代理时尚未配置代理地址");
    return [{ name: "proxy", proxy: true }];
  }
  return [{ name: "direct", proxy: false }];
}

async function fetchCandidate(candidates, settings, maxBytes, timeoutMs, validator) {
  const errors = [];
  for (const candidate of candidates) {
    for (const connection of connectionAttempts(settings)) {
      try {
        const bytes = connection.proxy
          ? await fetchBufferViaProxy(candidate.url, settings, maxBytes, timeoutMs)
          : await fetchBufferDirect(candidate.url, maxBytes, timeoutMs);
        const validated = validator(bytes);
        return { bytes, validated, source: candidate.label, connection: connection.name, url: candidate.url };
      } catch (error) {
        errors.push(`${candidate.label}/${connection.name}: ${String(error?.message || error)}`);
      }
    }
  }
  throw new Error(errors.join("；").slice(0, 1800) || "所有下载地址均不可用");
}

function parseVersion(bytes) {
  const text = bytes.toString("utf8").replace(/^\uFEFF/, "").trim();
  if (/^</.test(text)) throw new Error("版本信息地址返回了网页");
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error("版本信息 JSON 格式无效"); }
  const latest = String(payload?.tag_name || payload?.latest || payload?.version || "").trim();
  if (!/^v?\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?$/.test(latest) && !/^\d{8}$/.test(latest)) {
    throw new Error("版本信息中缺少有效的 tag_name、latest 或 version");
  }
  return { latest };
}

function databaseVersionFromName(fileName) {
  const text = String(fileName || "");
  const matches = [...text.matchAll(/(?:^|[\/_-])(v?\d+(?:\.\d+){1,3}(?:[-+][0-9A-Za-z.-]+)?|\d{8})(?=$|[\/_.-])/gi)];
  return matches.at(-1)?.[1] || "";
}

function expandDatabaseUrl(template, version) {
  const raw = String(template || "").trim();
  if (!raw.includes("{version}")) return raw;
  if (!version) throw new Error("数据库下载地址包含 {version}，但未取得远程版本号");
  return raw.replaceAll("{version}", version);
}

export function createIpIntelligence(options = {}) {
  const getSettings = options.getSettings;
  const lookupOverride = options.lookup;
  const downloadOverride = options.download;
  const getMetadata = options.getMetadata || (() => "");
  const setMetadata = options.setMetadata || (() => {});
  const operationalLog = options.operationalLog || (() => {});
  const operationalError = options.operationalError || (() => {});
  const xdbPath = options.xdbPath || "/data/geoip/ip2region_v4.xdb";
  let xdb = null;
  let loadError = "";
  let updating = false;
  let updatePromise = null;
  let recoveryPromise = Promise.resolve(null);

  const intervalMilliseconds = (settings) => Math.max(1, Number(settings.checkIntervalDays || DEFAULT_CHECK_INTERVAL_DAYS)) * 86400000;
  const retryMilliseconds = (settings) => Math.max(1, Number(settings.retryIntervalHours || DEFAULT_RETRY_INTERVAL_HOURS)) * 3600000;
  const setNextCheck = (settings, mode = "normal") => {
    if (!settings.scheduledCheck) {
      setMetadata("ip_info_next_check_at", "");
      return "";
    }
    const delay = mode === "retry" ? retryMilliseconds(settings) : intervalMilliseconds(settings);
    const value = new Date(Date.now() + delay).toISOString();
    setMetadata("ip_info_next_check_at", value);
    return value;
  };
  const recordIssue = (kind, error) => {
    const message = String(error?.message || error || "ip2region 操作失败");
    setMetadata("ip_info_last_error", message);
    setMetadata("ip_info_last_error_kind", kind || "update");
    setMetadata("ip_info_last_error_at", new Date().toISOString());
    return message;
  };
  const clearIssue = (kind = "") => {
    const currentKind = String(getMetadata("ip_info_last_error_kind", "") || "");
    if (kind && currentKind && currentKind !== kind) return false;
    setMetadata("ip_info_last_error", "");
    setMetadata("ip_info_last_error_kind", "");
    setMetadata("ip_info_last_error_at", "");
    return true;
  };

  function loadExisting() {
    if (!existsSync(xdbPath)) {
      xdb = null;
      loadError = "ip2region IPv4 XDB 数据库尚未下载";
      return false;
    }
    try {
      xdb = new Ip2RegionDatabase(readFileSync(xdbPath));
      loadError = "";
      return true;
    } catch (error) {
      xdb = null;
      loadError = String(error?.message || "ip2region XDB 数据库读取失败");
      return false;
    }
  }

  loadExisting();

  function metadataStatus() {
    const now = Date.now();
    const settings = settingsFor();
    const storedFormat = String(getMetadata("ip_info_database_format", "") || "");
    const formatMatches = storedFormat === "ip2region-xdb-v4";
    const remoteFormatMatches = String(getMetadata("ip_info_remote_format", "") || "") === "ip2region-xdb-v4";
    const storedNextCheckAt = settings.scheduledCheck ? String(getMetadata("ip_info_next_check_at", "") || "") : "";
    const nextCheckAt = (formatMatches || remoteFormatMatches) ? storedNextCheckAt : "";
    const nextTime = new Date(nextCheckAt).getTime();
    let file = null;
    try { file = existsSync(xdbPath) ? statSync(xdbPath) : null; } catch { file = null; }
    const trustedMetadata = Boolean(xdb) && formatMatches;
    const version = trustedMetadata ? String(getMetadata("ip_info_database_version", "") || "") : "";
    const remoteVersion = (formatMatches || remoteFormatMatches) ? String(getMetadata("ip_info_remote_version", "") || "") : "";
    const lastError = (formatMatches || remoteFormatMatches)
      ? String(getMetadata("ip_info_last_error", "") || (file && !xdb ? loadError : ""))
      : (file && !xdb ? loadError : "");
    return {
      available: Boolean(xdb),
      format: "ip2region-xdb-v4",
      path: xdbPath,
      size: Number(file?.size || 0),
      recordCount: Number(xdb?.recordCount || 0),
      structureVersion: Number(xdb?.structureVersion || 0),
      builtAt: xdb?.createdAt ? new Date(xdb.createdAt * 1000).toISOString() : "",
      bindingVersion: String(xdb?.bindingVersion || ""),
      version,
      remoteVersion,
      updateAvailable: Boolean(remoteVersion && (!xdb || !version || remoteVersion !== version)),
      resolvedDatabaseUrl: (formatMatches || remoteFormatMatches) ? String(getMetadata("ip_info_resolved_database_url", "") || "") : "",
      versionConnection: (formatMatches || remoteFormatMatches) ? String(getMetadata("ip_info_version_connection", "") || "") : "",
      databaseConnection: formatMatches ? String(getMetadata("ip_info_database_connection", "") || "") : "",
      source: trustedMetadata ? String(getMetadata("ip_info_database_source", "") || "") : (xdb ? "本地文件" : ""),
      lastUpdatedAt: trustedMetadata ? String(getMetadata("ip_info_last_update_at", "") || "") : (file?.mtime ? file.mtime.toISOString() : ""),
      lastCheckedAt: (formatMatches || remoteFormatMatches) ? String(getMetadata("ip_info_last_check_at", "") || "") : "",
      nextCheckAt,
      checkDue: Boolean(settings.scheduledCheck && (!nextTime || nextTime <= now)),
      lastError,
      lastErrorKind: lastError ? String(getMetadata("ip_info_last_error_kind", "") || "update") : "",
      lastErrorAt: lastError ? String(getMetadata("ip_info_last_error_at", "") || "") : "",
      lastErrorSeverity: lastError ? (xdb ? "warning" : "error") : "",
      updating,
      scheduledCheck: settings.scheduledCheck,
      autoUpdate: settings.autoUpdate,
      checkIntervalDays: settings.checkIntervalDays,
      retryIntervalHours: settings.retryIntervalHours
    };
  }

  async function installBuffer(bytes, metadata = {}) {
    // 先做轻量内存检查，快速拒绝网页、空文件和明显不兼容的 XDB。
    validateIp2RegionBuffer(bytes);
    mkdirSync(path.dirname(xdbPath), { recursive: true });
    const temporary = `${xdbPath}.tmp-${process.pid}-${Date.now()}`;
    try {
      writeFileSync(temporary, bytes, { mode: 0o644 });
      // 使用官方 ip2region.js 的 verifyFromFile + newWithBuffer 实际查询验证。
      // 验证完成前绝不替换当前数据库。
      const { database } = await validateIp2RegionFile(temporary);
      renameSync(temporary, xdbPath);
      xdb = database;
    } catch (error) {
      try { if (existsSync(temporary)) unlinkSync(temporary); } catch { /* 忽略临时文件清理失败 */ }
      throw error;
    }
    loadError = "";
    const now = new Date().toISOString();
    setMetadata("ip_info_database_format", "ip2region-xdb-v4");
    setMetadata("ip_info_database_version", metadata.version || "manual");
    setMetadata("ip_info_database_source", metadata.source || "手动上传");
    setMetadata("ip_info_last_update_at", now);
    clearIssue();
    return metadataStatus();
  }

  async function recoverLocalCandidate() {
    if (xdb || existsSync(xdbPath)) return null;
    const candidates = [path.join(path.dirname(xdbPath), "ip2region-test.xdb")];
    for (const candidate of candidates) {
      if (!existsSync(candidate) || candidate === xdbPath) continue;
      try {
        const bytes = readFileSync(candidate);
        const version = String(getMetadata("ip_info_remote_version", "") || databaseVersionFromName(candidate) || "manual-local");
        const status = await installBuffer(bytes, {
          version,
          source: `本地已验证文件 ${path.basename(candidate)}`
        });
        setMetadata("ip_info_database_connection", "local");
        setNextCheck(settingsFor(), "normal");
        try { unlinkSync(candidate); } catch { /* 正式数据库已安装，测试文件清理失败不影响使用 */ }
        operationalLog(`ip2region IPv4 XDB 已从本地测试文件恢复，版本：${status.version || version}`);
        return status;
      } catch (error) {
        operationalError(`ip2region 本地测试文件 ${path.basename(candidate)} 校验失败，继续尝试网络更新`, error);
      }
    }
    return null;
  }

  if (!xdb) recoveryPromise = recoverLocalCandidate();

  async function fetchResource(url, label, settings, maxBytes, timeoutMs, validator) {
    const candidates = [];
    if (settings.mirrorUrl) {
      candidates.push({
        label: `${label}镜像`,
        url: `${settings.mirrorUrl}/${String(url)}`
      });
    }
    candidates.push({ label, url });
    if (downloadOverride) return downloadOverride({ candidates, settings, maxBytes, timeoutMs, validator });
    return fetchCandidate(candidates, settings, maxBytes, timeoutMs, validator);
  }

  function settingsFor(input) {
    const current = getSettings();
    return input ? normalizeIpInfoSettings(input, current) : current;
  }

  function rememberRemoteResolution(latest, resolvedDatabaseUrl, versionResult = null) {
    setMetadata("ip_info_remote_format", "ip2region-xdb-v4");
    if (latest) setMetadata("ip_info_remote_version", latest);
    if (resolvedDatabaseUrl) setMetadata("ip_info_resolved_database_url", resolvedDatabaseUrl);
    if (versionResult?.connection) setMetadata("ip_info_version_connection", versionResult.connection);
  }

  async function inspectRemote({ settings: input } = {}) {
    await recoveryPromise;
    const settings = settingsFor(input);
    setMetadata("ip_info_remote_format", "ip2region-xdb-v4");
    const checkedAt = new Date().toISOString();
    setMetadata("ip_info_last_check_at", checkedAt);
    try {
      const versionResult = await fetchResource(settings.versionUrl, "版本信息地址", settings, MAX_VERSION_BYTES, VERSION_TIMEOUT_MS, parseVersion);
      const latest = versionResult.validated.latest;
      const resolvedDatabaseUrl = expandDatabaseUrl(settings.databaseUrl, latest);
      rememberRemoteResolution(latest, resolvedDatabaseUrl, versionResult);
      clearIssue("version");
      setNextCheck(settings, "normal");
      return {
        status: "resolved",
        latest,
        versionSource: versionResult.source,
        connection: versionResult.connection,
        databaseUrl: settings.databaseUrl,
        resolvedDatabaseUrl,
        templateExpanded: settings.databaseUrl.includes("{version}"),
        updateAvailable: !xdb || String(getMetadata("ip_info_database_version", "") || "") !== latest,
        database: metadataStatus()
      };
    } catch (error) {
      recordIssue("version", error);
      setNextCheck(settings, "retry");
      throw error;
    }
  }

  async function downloadNow({ settings: input } = {}) {
    await recoveryPromise;
    if (updatePromise) return updatePromise;
    const settings = settingsFor(input);
    setMetadata("ip_info_remote_format", "ip2region-xdb-v4");
    updating = true;
    updatePromise = (async () => {
      const checkedAt = new Date().toISOString();
      setMetadata("ip_info_last_check_at", checkedAt);
      let latest = "";
      let versionResult = null;
      let versionError = null;
      const needsVersion = String(settings.databaseUrl).includes("{version}");
      if (needsVersion) {
        try {
          versionResult = await fetchResource(settings.versionUrl, "版本信息地址", settings, MAX_VERSION_BYTES, VERSION_TIMEOUT_MS, parseVersion);
          latest = versionResult.validated.latest;
        } catch (error) {
          versionError = error;
        }
      }
      try {
        if (versionError && needsVersion) throw versionError;
        const fallbackVersion = String(getMetadata("ip_info_remote_version", "") || getMetadata("ip_info_database_version", "") || "");
        const resolvedVersion = latest || fallbackVersion;
        const resolvedDatabaseUrl = expandDatabaseUrl(settings.databaseUrl, resolvedVersion);
        if (latest) rememberRemoteResolution(latest, resolvedDatabaseUrl, versionResult);
        else setMetadata("ip_info_resolved_database_url", resolvedDatabaseUrl);
        const databaseResult = await fetchResource(resolvedDatabaseUrl, "数据库下载地址", settings, MAX_DATABASE_BYTES, DATABASE_TIMEOUT_MS, validateIp2RegionBuffer);
        const installedVersion = latest || databaseVersionFromName(resolvedDatabaseUrl) || `manual-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`;
        const status = await installBuffer(databaseResult.bytes, {
          version: installedVersion,
          source: `${databaseResult.source}${databaseResult.connection === "proxy" ? "（网络代理）" : ""}`
        });
        setMetadata("ip_info_database_connection", databaseResult.connection || "direct");
        setNextCheck(settings, "normal");
        operationalLog(`ip2region IPv4 XDB 已手动下载到 ${installedVersion}，来源：${status.source}`);
        return {
          status: "downloaded",
          latest: installedVersion,
          resolvedDatabaseUrl,
          templateExpanded: settings.databaseUrl.includes("{version}"),
          versionSource: versionResult?.source || "",
          connection: databaseResult.connection,
          ...metadataStatus()
        };
      } catch (error) {
        recordIssue("download", error);
        setNextCheck(settings, "retry");
        operationalError("ip2region IPv4 XDB 手动下载失败，继续使用现有数据库", error);
        throw error;
      } finally {
        updating = false;
        updatePromise = null;
      }
    })();
    return updatePromise;
  }

  async function checkForUpdate({ force = false, install = null, settings: input } = {}) {
    await recoveryPromise;
    if (updatePromise) return updatePromise;
    const settings = settingsFor(input);
    const current = metadataStatus();
    setMetadata("ip_info_remote_format", "ip2region-xdb-v4");
    if (!force && settings.enabled === false) return { status: "disabled", ...current };
    if (!force && settings.scheduledCheck === false) return { status: "schedule-disabled", ...current };
    if (!force && !current.checkDue) return { status: "not-due", ...current };
    const shouldInstall = force ? install !== false : settings.autoUpdate;
    updating = true;
    updatePromise = (async () => {
      setMetadata("ip_info_last_check_at", new Date().toISOString());
      let latest = "";
      let versionResult = null;
      let versionError = null;
      const databaseNeedsVersion = String(settings.databaseUrl).includes("{version}");
      const shouldInspectVersion = databaseNeedsVersion || Boolean(xdb) || !shouldInstall;
      if (shouldInspectVersion) {
        try {
          versionResult = await fetchResource(settings.versionUrl, "版本信息地址", settings, MAX_VERSION_BYTES, VERSION_TIMEOUT_MS, parseVersion);
          latest = versionResult.validated.latest;
        } catch (error) {
          versionError = error;
        }
      }

      try {
        const existingVersion = xdb && String(getMetadata("ip_info_database_format", "") || "") === "ip2region-xdb-v4"
          ? String(getMetadata("ip_info_database_version", "") || "")
          : "";

        if (versionError) {
          const mayInstallCompleteUrl = shouldInstall && !databaseNeedsVersion && (!xdb || force);
          if (!mayInstallCompleteUrl) throw versionError;
        }

        const resolvedVersion = latest || existingVersion || "";
        const resolvedDatabaseUrl = expandDatabaseUrl(settings.databaseUrl, resolvedVersion);
        if (latest) rememberRemoteResolution(latest, resolvedDatabaseUrl, versionResult);
        else if (resolvedDatabaseUrl) setMetadata("ip_info_resolved_database_url", resolvedDatabaseUrl);

        if (latest && xdb && existingVersion === latest) {
          clearIssue();
          setNextCheck(settings, "normal");
          return { status: "current", latest, resolvedDatabaseUrl, versionSource: versionResult?.source || "版本信息地址", ...metadataStatus() };
        }

        if (latest && !shouldInstall) {
          clearIssue();
          setNextCheck(settings, "normal");
          operationalLog(`ip2region 发现新版本 ${latest}，当前策略为仅提醒`);
          return { status: "available", latest, current: existingVersion, resolvedDatabaseUrl, versionSource: versionResult?.source || "版本信息地址", ...metadataStatus() };
        }

        if (!shouldInstall) {
          if (versionError) throw versionError;
          clearIssue();
          setNextCheck(settings, "normal");
          return { status: "checked", latest, current: existingVersion, resolvedDatabaseUrl, ...metadataStatus() };
        }

        const databaseResult = await fetchResource(resolvedDatabaseUrl, "数据库下载地址", settings, MAX_DATABASE_BYTES, DATABASE_TIMEOUT_MS, validateIp2RegionBuffer);
        const installedVersion = latest || databaseVersionFromName(resolvedDatabaseUrl) || existingVersion || `manual-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`;
        const status = await installBuffer(databaseResult.bytes, {
          version: installedVersion,
          source: `${databaseResult.source}${databaseResult.connection === "proxy" ? "（网络代理）" : ""}`
        });
        setMetadata("ip_info_database_connection", databaseResult.connection || "direct");
        setNextCheck(settings, "normal");
        operationalLog(`ip2region IPv4 XDB 已更新到 ${installedVersion}，来源：${status.source}`);
        return { status: "updated", latest: installedVersion, resolvedDatabaseUrl, versionSource: versionResult?.source || "", ...metadataStatus() };
      } catch (error) {
        recordIssue("update", error);
        setNextCheck(settings, "retry");
        operationalError("ip2region IPv4 XDB 更新失败，继续使用现有数据库", error);
        throw error;
      } finally {
        updating = false;
        updatePromise = null;
      }
    })();
    return updatePromise;
  }

  async function upload(bytes, fileName = "") {
    await recoveryPromise;
    const version = databaseVersionFromName(fileName) || `manual-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`;
    let status;
    try {
      status = await installBuffer(bytes, { version, source: "手动上传" });
    } catch (error) {
      recordIssue("upload", error);
      if (/^ip2region|^请选择/.test(String(error?.message || ""))) error.statusCode = 400;
      throw error;
    }
    setMetadata("ip_info_last_check_at", new Date().toISOString());
    setNextCheck(settingsFor(), "normal");
    return status;
  }

  async function lookup(ipInput) {
    await recoveryPromise;
    const scope = addressScope(ipInput);
    if (!scope.public) return { ...scope, source: "local", cached: true, lookedUpAt: "", location: scope.label };
    const settings = getSettings();
    if (!settings.enabled) return { ...scope, source: "disabled", cached: true, lookedUpAt: "", location: "归属地查询已关闭" };
    if (scope.family !== 4) {
      return { ...scope, scope: "unsupported", public: false, source: "unsupported", cached: true, lookedUpAt: "", location: "IPv6 暂不查询", label: "IPv6 暂不查询" };
    }
    if (lookupOverride) {
      const result = await lookupOverride(scope.ip, "ip2region");
      return { ...result, family: 4, scope: "public", public: true, source: "ip2region", cached: true };
    }
    if (!xdb) throw new Error(loadError || "ip2region IPv4 XDB 数据库尚未就绪");
    const result = await xdb.lookup(scope.ip);
    return {
      ...scope,
      ...result,
      region: result.area,
      timezone: "",
      asn: "",
      organization: "",
      network: result.rangeStart && result.rangeEnd ? `${result.rangeStart}-${result.rangeEnd}` : "",
      flags: {},
      source: "ip2region",
      cached: true,
      lookedUpAt: String(getMetadata("ip_info_last_update_at", "") || "")
    };
  }

  return { lookup, status: metadataStatus, inspectRemote, downloadNow, checkForUpdate, upload, reload: loadExisting, xdbPath };
}
