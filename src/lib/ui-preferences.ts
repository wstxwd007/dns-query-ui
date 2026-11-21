export type BottomNavMode = "auto" | "show" | "off";
export type PageDensity = "comfortable" | "compact";
export type InteractionMode = "auto" | "mouse" | "touch";

export type UiPreferences = {
  defaultRange: string;
  autoRefresh: boolean;
  bottomNav: BottomNavMode;
  density: PageDensity;
  interactionMode: InteractionMode;
  rememberFilters: boolean;
  privacyMode: boolean;
};

export const defaultUiPreferences: UiPreferences = {
  defaultRange: "24h",
  autoRefresh: true,
  bottomNav: "auto",
  density: "comfortable",
  interactionMode: "auto",
  rememberFilters: true,
  privacyMode: false
};

export function normalizeUiPreferences(value: Partial<UiPreferences> = {}): UiPreferences {
  return {
    defaultRange: ["1h", "24h", "7d", "30d", "1y"].includes(String(value.defaultRange))
      ? String(value.defaultRange)
      : defaultUiPreferences.defaultRange,
    autoRefresh: value.autoRefresh !== false,
    bottomNav: ["auto", "show", "off"].includes(String(value.bottomNav))
      ? value.bottomNav as BottomNavMode
      : defaultUiPreferences.bottomNav,
    density: ["comfortable", "compact"].includes(String(value.density))
      ? value.density as PageDensity
      : defaultUiPreferences.density,
    interactionMode: ["auto", "mouse", "touch"].includes(String(value.interactionMode))
      ? value.interactionMode as InteractionMode
      : defaultUiPreferences.interactionMode,
    rememberFilters: value.rememberFilters !== false,
    privacyMode: value.privacyMode === true
  };
}
