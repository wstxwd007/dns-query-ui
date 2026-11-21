export const SETTINGS_TAB_ORDER = ["general", "collection", "analysis", "notifications", "system"] as const;

export type SettingsTab = typeof SETTINGS_TAB_ORDER[number];

export function normalizeSettingsTab(value?: string): SettingsTab {
  return SETTINGS_TAB_ORDER.includes(value as SettingsTab) ? value as SettingsTab : "general";
}

export function resolveSettingsTabChange({
  current,
  requested,
  dirty = false,
  discardConfirmed = false
}: {
  current: string;
  requested: string;
  dirty?: boolean;
  discardConfirmed?: boolean;
}) {
  const currentTab = normalizeSettingsTab(current);
  const nextTab = normalizeSettingsTab(requested);
  if (nextTab === currentTab) return { accepted: true, changed: false, tab: currentTab } as const;
  if (dirty && !discardConfirmed) return { accepted: false, changed: false, tab: currentTab } as const;
  return { accepted: true, changed: true, tab: nextTab } as const;
}

export function resolveSettingsDirtyReport({
  current,
  reportedTab,
  dirty
}: {
  current: string;
  reportedTab: string;
  dirty: boolean;
}) {
  const currentTab = normalizeSettingsTab(current);
  if (normalizeSettingsTab(reportedTab) !== currentTab) return null;
  return { dirty, tab: dirty ? currentTab : null } as const;
}
