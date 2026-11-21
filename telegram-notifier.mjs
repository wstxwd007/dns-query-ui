function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[character]));
}

export function maskBotToken(value) {
  const token = String(value || "");
  return token ? `••••••${token.slice(-6)}` : "";
}

export function normalizeNotificationSettings(input = {}, current = {}) {
  const integer = (value, fallback, min, max) => {
    const parsed = Number.parseInt(value ?? fallback, 10);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  };
  return {
    enabled: input.enabled === undefined ? Boolean(current.enabled) : Boolean(input.enabled),
    notifyRecovery: input.notifyRecovery === undefined ? current.notifyRecovery !== false : Boolean(input.notifyRecovery),
    repeatMinutes: integer(input.repeatMinutes, current.repeatMinutes || 180, 0, 1440),
    collectionSilenceMinutes: integer(input.collectionSilenceMinutes, current.collectionSilenceMinutes || 10, 5, 1440),
    upstreamFailureThreshold: integer(input.upstreamFailureThreshold, current.upstreamFailureThreshold || 2, 1, 10000),
    criticalSlowThreshold: integer(input.criticalSlowThreshold, current.criticalSlowThreshold || 2, 1, 10000),
    warningSlowThreshold: integer(input.warningSlowThreshold, current.warningSlowThreshold || 20, 1, 100000)
  };
}

export function normalizeTelegramChannel(input = {}, existing = {}) {
  const name = String(input.name ?? existing.name ?? "Telegram").trim().slice(0, 40);
  const chatId = String(input.chatId ?? existing.chatId ?? "").trim().slice(0, 128);
  const providedToken = String(input.botToken || "").trim();
  const botToken = providedToken.startsWith("••••••") ? String(existing.botToken || "") : (providedToken || String(existing.botToken || ""));
  const apiBaseUrl = String(input.apiBaseUrl ?? existing.apiBaseUrl ?? "https://api.telegram.org").trim().replace(/\/+$/, "");
  if (!name || !chatId || !botToken) throw Object.assign(new Error("名称、Bot Token 和 Chat ID 不能为空"), { statusCode: 400 });
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(botToken)) throw Object.assign(new Error("Bot Token 格式无效"), { statusCode: 400 });
  let parsed;
  try { parsed = new URL(apiBaseUrl); } catch { /* 下方统一报错 */ }
  if (!parsed || parsed.protocol !== "https:") throw Object.assign(new Error("Telegram API 地址必须使用 https://"), { statusCode: 400 });
  return { name, chatId, botToken, apiBaseUrl, enabled: input.enabled === undefined ? existing.enabled !== false : Boolean(input.enabled) };
}

export async function sendTelegramMessage(channel, text, options = {}) {
  if (options.sender) return options.sender(channel, text);
  const endpoint = `${channel.apiBaseUrl}/bot${channel.botToken}/sendMessage`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ chat_id: channel.chatId, text, parse_mode: "HTML", disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false) throw new Error(payload?.description || `Telegram 返回 HTTP ${response.status}`);
  return payload;
}

export function notificationText(event, status = "active") {
  const recovered = status === "recovered";
  const icon = recovered ? "✅" : event.severity === "critical" ? "🛑" : event.severity === "error" ? "❌" : "⚠️";
  const heading = recovered ? "DNS 事件已恢复" : "DNS 查询台提醒";
  const lines = [
    `${icon} <b>${heading}</b>`,
    `<b>${escapeHtml(event.title)}</b>`,
    event.detail ? escapeHtml(event.detail) : "",
    event.domain ? `域名：<code>${escapeHtml(event.domain)}</code>` : "",
    `时间：${escapeHtml(event.at || new Date().toISOString())}`
  ].filter(Boolean);
  return lines.join("\n");
}

export function collectNotificationEvents({ current, incidents = [], connection, maintenance, settings, now = new Date() }) {
  const events = [];
  const at = now.toISOString();
  const metric = current?.current15 || {};
  const add = (key, title, detail, severity = "warning", extra = {}) => events.push({ key, title, detail, severity, at, ...extra });
  const eligibleIncidents = incidents.filter((incident) =>
    incident.status !== "recovered" && (incident.status === "recurring" || incident.severity === "critical")
  );
  const incidentTypes = new Set(eligibleIncidents.map((incident) => incident.type));
  const originalFailures = Number(metric.originalFailureQueries || 0);
  if (originalFailures >= settings.upstreamFailureThreshold && !incidentTypes.has("upstream_resolution_failure")) {
    add("aggregate:upstream", "上游解析失败增多", `最近 15 分钟 ${originalFailures} 次原始递归失败`, "error");
  }
  const dnsFailures = Number(metric.dnsServiceFailures || 0);
  if (dnsFailures > 0 && !incidentTypes.has("dns_service_failure")) add("aggregate:dns-service", "DNS 服务异常", `最近 15 分钟 ${dnsFailures} 次非普通递归 ServerFailure`, "critical");
  const refused = Number(metric.refused || 0);
  if (refused > 0 && !incidentTypes.has("refused")) add("aggregate:refused", "DNS 请求被拒绝", `最近 15 分钟 ${refused} 次 Refused`, "error");
  const criticalSlow = Number(metric.criticalSlow || 0);
  if (criticalSlow >= settings.criticalSlowThreshold && !incidentTypes.has("critical_slow")) add("aggregate:critical-slow", "严重慢查询增多", `最近 15 分钟 ${criticalSlow} 次响应耗时不低于 2 秒`, "critical");
  const warningSlow = Number(metric.warningSlow || 0);
  if (warningSlow >= settings.warningSlowThreshold && !incidentTypes.has("warning_slow")) add("aggregate:warning-slow", "慢查询增多", `最近 15 分钟 ${warningSlow} 次响应耗时 500–2000 ms`);
  if (connection?.lastIngestAgeSeconds !== null && Number(connection.lastIngestAgeSeconds) >= settings.collectionSilenceMinutes * 60) {
    add("system:collection", "日志采集长时间未更新", `已 ${Math.floor(Number(connection.lastIngestAgeSeconds) / 60)} 分钟未收到日志`, "error");
  }
  if (maintenance?.status === "error") add("system:maintenance", "后台日志维护失败", maintenance.lastError || "请查看容器日志", "critical");
  for (const incident of eligibleIncidents) {
    add(`incident:${incident.id}`, incident.title || "持续 DNS 异常", `${incident.count || 0} 次 · ${incident.clients || 0} 个客户端`, incident.severity || "warning", { domain: incident.domain || "" });
  }
  return events;
}
