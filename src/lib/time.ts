const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

export function toBeijingInput(value: unknown) {
  if (!value) return "";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "";
  return new Date(date.getTime() + BEIJING_OFFSET_MS).toISOString().slice(0, 19);
}

export function beijingInputToIso(value: string) {
  if (!value) return "";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/);
  if (!match) return "";
  const [, year, month, day, hour, minute, second = "0"] = match;
  return new Date(Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  ) - BEIJING_OFFSET_MS).toISOString();
}

export function beijingDateTime(value: unknown) {
  if (!value) return "—";
  return new Date(String(value)).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false
  });
}

export function beijingRange(start: unknown, end: unknown) {
  return `${beijingDateTime(start)} – ${beijingDateTime(end)}`;
}
