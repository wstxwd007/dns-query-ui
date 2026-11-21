export type AppView = "dashboard" | "behavior" | "logs" | "maintenance" | "settings";
export type AppLayer = "" | "sidebar" | "dashboard-range" | "maintenance-range" | "bottom-submenu" | "dashboard-ranking" | "dashboard-bucket" | "dashboard-methodology" | "behavior-detail" | "maintenance-help" | "settings-analysis-help" | "log-detail";

type NavigationState = {
  dnsQueryUi: true;
  view: AppView;
  layer: AppLayer;
};

const validViews = new Set<AppView>(["dashboard", "behavior", "logs", "maintenance", "settings"]);
const validLayers = new Set<AppLayer>([
  "", "sidebar", "dashboard-range", "maintenance-range", "bottom-submenu", "dashboard-ranking", "dashboard-bucket", "dashboard-methodology", "behavior-detail", "maintenance-help", "settings-analysis-help", "log-detail"
]);

export function readNavigationState(value: unknown = globalThis.history?.state): NavigationState | null {
  if (!value || typeof value !== "object") return null;
  const state = value as Partial<NavigationState>;
  if (state.dnsQueryUi !== true || !validViews.has(state.view as AppView) || !validLayers.has(state.layer as AppLayer)) {
    return null;
  }
  return state as NavigationState;
}

function stateFor(view: AppView, layer: AppLayer): NavigationState & Record<string, unknown> {
  const existing = globalThis.history?.state;
  return {
    ...(existing && typeof existing === "object" ? existing : {}),
    dnsQueryUi: true,
    view,
    layer
  };
}

export function initializeNavigation(fallback: AppView): NavigationState {
  const existing = readNavigationState();
  const normalized = stateFor(existing?.view || fallback, "");
  history.replaceState(normalized, "");
  history.scrollRestoration = "manual";
  return normalized;
}

export function pushViewHistory(view: AppView) {
  history.pushState(stateFor(view, ""), "");
}

export function replaceViewHistory(view: AppView) {
  history.replaceState(stateFor(view, ""), "");
}

export function pushLayerHistory(view: AppView, layer: Exclude<AppLayer, "">) {
  history.pushState(stateFor(view, layer), "");
}

export function consumeLayerHistory(layer: Exclude<AppLayer, "">) {
  const current = readNavigationState();
  if (current?.layer !== layer) return false;
  history.replaceState(stateFor(current.view, ""), "");
  return true;
}

export function requestLayerBack(layer: Exclude<AppLayer, "">) {
  const current = readNavigationState();
  if (current?.layer !== layer) return false;
  history.back();
  return true;
}
