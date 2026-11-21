export type DashboardStatusLevel = "healthy" | "warning" | "critical";

export type DashboardStatus = {
  level: DashboardStatusLevel;
  label: string;
  title: string;
  description: string;
};

export type DashboardStatusTarget =
  | { view: "logs"; filters: { diagnostic: "severe"; resultView: "events" } }
  | { view: "maintenance"; section: "current" };

export function dashboardStatusTarget(level: DashboardStatusLevel): DashboardStatusTarget {
  return level === "critical"
    ? { view: "logs", filters: { diagnostic: "severe", resultView: "events" } }
    : { view: "maintenance", section: "current" };
}

const connectionLabels: Record<string, string> = {
  stale: "采集连接超时",
  waiting: "正在等待日志",
  offline: "采集连接离线"
};

export function deriveDashboardStatus({
  severe = 0,
  gapCount = 0,
  connectionState = ""
}: {
  severe?: unknown;
  gapCount?: unknown;
  connectionState?: unknown;
}): DashboardStatus {
  const severeCount = Math.max(0, Number(severe || 0));
  const gaps = Math.max(0, Number(gapCount || 0));
  const state = typeof connectionState === "string" ? connectionState : "";
  const connectionWarning = state && state !== "connected" ? (connectionLabels[state] || "采集连接状态异常") : "";
  const reasons = [
    gaps > 0 ? `存在 ${gaps} 个采集缺口` : "",
    connectionWarning
  ].filter(Boolean);

  if (severeCount > 0) {
    return {
      level: "critical",
      label: "需要关注",
      title: "检测到需要关注的 DNS 异常",
      description: reasons.join(" · ")
    };
  }
  if (reasons.length) {
    return {
      level: "warning",
      label: "需要关注",
      title: gaps > 0 && connectionWarning
        ? "采集完整性与链路需要关注"
        : gaps > 0
          ? "检测到采集完整性问题"
          : "采集链路需要关注",
      description: reasons.join(" · ")
    };
  }
  return {
    level: "healthy",
    label: "运行正常",
    title: "当前 DNS 运行概况稳定",
    description: ""
  };
}
