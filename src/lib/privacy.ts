export function maskIp(value: unknown) {
  const text = String(value || "");
  if (!text) return "—";
  if (text.includes(":")) {
    const groups = text.split(":").filter(Boolean);
    return `${groups.slice(0, 2).join(":") || "****"}:****`;
  }
  const parts = text.split(".");
  return parts.length === 4 ? `${parts.slice(0, 3).join(".")}.***` : "已隐藏";
}

export function maskDomain(value: unknown) {
  const text = String(value || "");
  if (!text) return "—";
  const reverseSuffix = [".in-addr.arpa", ".ip6.arpa"].find((suffix) => text.endsWith(suffix));
  if (reverseSuffix) return `***${reverseSuffix}`;
  const labels = text.split(".");
  if (labels.length === 1) return `${text.slice(0, 1)}***`;
  if (labels.length === 2) return `${labels[0].slice(0, 1)}***.${labels[1]}`;
  return `${labels[0]}.***.${labels.at(-1)}`;
}

export function clientLabel(item: any, privacy = false) {
  if (privacy) return `已隐藏 · ${maskIp(item?.clientIp ?? item?.value)}`;
  const ip = String(item?.clientIp ?? item?.value ?? "");
  return item?.clientNote || item?.note ? `${item.clientNote || item.note} · ${ip}` : ip;
}

export function displayDomain(value: unknown, privacy = false) {
  return privacy ? maskDomain(value) : String(value || "—");
}

export function displayAnswer(value: unknown, privacy = false) {
  if (!value) return "无应答记录";
  return privacy ? "已隐藏" : String(value);
}
