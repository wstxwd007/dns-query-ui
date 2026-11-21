export async function api<T>(url: string, init?: RequestInit, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    ...init,
    signal,
    headers: { "content-type": "application/json", ...(init?.headers || {}) }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `请求失败（${response.status}）`);
  return body as T;
}

export async function apiWithTimeout<T>(url: string, init?: RequestInit, timeoutMs = 10000): Promise<T> {
  const controller = new AbortController();
  const timeout = Math.max(1000, Number(timeoutMs) || 10000);
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await api<T>(url, init, controller.signal);
  } catch (error: any) {
    if (controller.signal.aborted) throw new Error(`请求超时（${Math.ceil(timeout / 1000)} 秒）`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export const number = (value: unknown) => new Intl.NumberFormat("zh-CN").format(Number(value || 0));
export const latency = (value: unknown) => {
  if (value === null || value === undefined || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return "—";
  return amount >= 1000 ? `${(amount / 1000).toFixed(2)} s` : `${amount.toFixed(amount < 10 ? 1 : 0)} ms`;
};
export const localTime = (value: unknown) => value
  ? new Date(String(value)).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false })
  : "—";

export const diagnosticLabels: Record<string, string> = {
  normal: "正常",
  blocked: "已拦截",
  abnormal: "需处理",
  severe: "严重异常",
  upstream_resolution_failure: "上游解析失败",
  cached_failure_response: "失败缓存响应",
  dns_service_failure: "DNS 服务异常",
  upstream_failure: "上游解析失败",
  refused: "请求被拒绝",
  protocol_error: "协议处理异常",
  client_format_error: "客户端格式异常",
  critical_slow: "严重慢查询",
  warning_slow: "慢查询",
  latency_observe: "延迟观察",
  nxdomain: "域名不存在",
  nxdomain_all: "全部 NXDOMAIN",
  ptr_nxdomain: "PTR 未命中"
};

export const diagnosticOrder = [
  "upstream_resolution_failure", "dns_service_failure", "refused", "protocol_error", "critical_slow", "warning_slow",
  "cached_failure_response", "client_format_error", "latency_observe", "nxdomain", "ptr_nxdomain", "blocked", "normal"
];
