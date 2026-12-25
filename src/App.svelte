<script lang="ts">
  import {refreshIconRevision} from "./lib/icon-revision";
  import { onMount } from "svelte";
  import {initialViewport, observeViewport} from "./lib/viewport";
  import { api, apiWithTimeout } from "./lib/api";
  import Dashboard from "./components/Dashboard.svelte";
  import Behavior from "./components/Behavior.svelte";
  import Logs from "./components/Logs.svelte";
  import Maintenance from "./components/Maintenance.svelte";
  import NavGlyph from "./components/NavGlyph.svelte";
  import Settings from "./components/Settings.svelte";
  import ThemeGlyph from "./components/ThemeGlyph.svelte";
  import { APP_VERSION, BUILD_REVISION, UI_REVISION } from "./lib/version";
  import { preloadMaintenance } from "./lib/maintenance-cache";
  import type { BehaviorViewState } from "./lib/behavior-state";
  import { normalizeSettingsTab, resolveSettingsDirtyReport, resolveSettingsTabChange, type SettingsTab } from "./lib/settings-navigation";
  import {
    defaultUiPreferences, normalizeUiPreferences, type UiPreferences
  } from "./lib/ui-preferences";
  import {
    consumeLayerHistory, initializeNavigation, pushLayerHistory, pushViewHistory, readNavigationState,
    replaceViewHistory, requestLayerBack, type AppView
  } from "./lib/navigation";

  let view = $state<AppView>("dashboard");
  let logFilters: Record<string, unknown> = $state({});
  let logRequestKey = $state(0);
  let logSource = $state<"" | "dashboard" | "behavior" | "maintenance">("");
  const initialDashboardRange = (() => {
    try {
      const saved = typeof localStorage !== "undefined" ? localStorage.getItem("dns-query-dashboard-range") : null;
      return saved && ["1h", "24h", "7d", "30d", "1y", "custom"].includes(saved) ? saved : "24h";
    } catch { return "24h"; }
  })();
  let dashboardRange = $state(initialDashboardRange);
  let dashboardRangePickerOpen = $state(false);
  let dashboardRefreshToken = $state(0);
  let behaviorRefreshToken = $state(0);
  let behaviorViewState = $state<BehaviorViewState>({ search: "", summaryFilter: "all", selectedWindow: "24h", scrollY: 0 });
  let logsRefreshToken = $state(0);
  let maintenanceRange = $state("24h");
  let maintenanceRangePickerOpen = $state(false);
  let maintenanceRefreshToken = $state(0);
  let maintenanceSection = $state("current");
  let settingsTab = $state<SettingsTab>("general");
  let openSubmenu = $state<"" | "maintenance" | "settings">("");
  let bottomSubmenu = $state<"" | "maintenance" | "settings">("");
  let drawerOpen = $state(false);
  let viewport = $state(initialViewport);
  let sidebarPreference = $state<boolean | null>(null);
  const sidebarCollapsed = $derived(viewport.stackedLogs ? true : (sidebarPreference ?? viewport.compactRail));
  let connection = $state("checking");
  let theme = $state<"system" | "light" | "dark">("system");
  let settingsDirty = $state(false);
  type RuntimeIdentity = {buildRevision?: string; uiRevision?: string; uiAssetSha256?: string};
  let updateAvailable = $state(false);
  let checkingUpdate = $state(false);
  const updateBlocked = $derived(view === "settings" || settingsDirty);
  let updateMessage = $state("");
  let logsComponent: {storeUpdateFilters: () => void} | undefined = $state();
  const updateAttemptKey = "dns-query-ui-update-attempt";
  let settingsDirtyTab: SettingsTab | null = $state(null);
  let bottomNavHidden = $state(false);
  let inputFocused = $state(false);
  let healthTimer: ReturnType<typeof setInterval> | null = null;
  let maintenancePreloadTimer: ReturnType<typeof setTimeout> | null = null;

  let historyReady = false;

  let uiPreferences = $state<UiPreferences>({ ...defaultUiPreferences });
  const privacy = $derived(uiPreferences.privacyMode);

  const nav: Array<{ id: AppView; label: string; description: string; icon: "dashboard" | "behavior" | "logs" | "maintenance" | "settings" }> = [
    { id: "dashboard", label: "信息概览", description: "查询、响应与健康趋势", icon: "dashboard" },
    { id: "behavior", label: "设备行为", description: "设备基线、网站服务与儿童守护", icon: "behavior" },
    { id: "logs", label: "日志查询", description: "搜索并查看 DNS 请求", icon: "logs" },
    { id: "maintenance", label: "系统维护", description: "健康、趋势与故障定位", icon: "maintenance" },
    { id: "settings", label: "设置", description: "显示、存储与统计规则", icon: "settings" }
  ];
  const dashboardRanges = [
    ["1h", "1 小时"], ["24h", "1 天"], ["7d", "1 周"],
    ["30d", "1 月"], ["1y", "1 年"], ["custom", "自定义"]
  ];
  const maintenanceRanges = [
    ["1h", "1 小时"], ["24h", "1 天"], ["7d", "1 周"], ["30d", "1 月"], ["1y", "1 年"]
  ];
  const settingsTabs: Array<[SettingsTab, string]> = [
    ["general", "常规设置"], ["collection", "采集与存储"], ["analysis", "分析与规则"],
    ["notifications", "通知设置"], ["system", "系统与维护"]
  ];
  const maintenanceSections = [
    ["current", "当前状态"], ["history", "历史分析"]
  ];
  const currentNav = $derived(nav.find((item) => item.id === view) || nav[0]);
  const themeLabel = $derived(theme === "system" ? "随系统" : theme === "light" ? "明亮" : "暗色");
  const bottomNavVisible = $derived(uiPreferences.bottomNav !== "off");
  const bottomNavShouldHide = $derived(
    uiPreferences.bottomNav === "auto" && !bottomSubmenu
      && (bottomNavHidden || drawerOpen || dashboardRangePickerOpen || maintenanceRangePickerOpen || inputFocused)
  );
  const dashboardRangeLabel = $derived(dashboardRanges.find((item) => item[0] === dashboardRange)?.[1] || "1 天");
  const maintenanceRangeLabel = $derived(maintenanceRanges.find((item) => item[0] === maintenanceRange)?.[1] || "1 天");
  const connectionLabel = $derived(connection === "connected" ? "已连接" : connection === "stale" ? "连接超时" : connection === "waiting" ? "等待日志" : connection === "checking" ? "检查连接" : "未连接");

  function syncHealthTimer() {
    if (healthTimer) clearInterval(healthTimer);
    healthTimer = uiPreferences.autoRefresh ? setInterval(checkHealth, 30000) : null;
  }
  function applyUiPreferences(next: Partial<UiPreferences>, persist = true) {
    uiPreferences = { ...uiPreferences, ...next };
    if (persist) localStorage.setItem("dns-query-ui-preferences", JSON.stringify(uiPreferences));
    document.documentElement.dataset.density = uiPreferences.density;
    document.documentElement.dataset.interaction = uiPreferences.interactionMode;

    if (historyReady) syncHealthTimer();
  }

  function applyTheme(value: typeof theme) {
    theme = value;
    localStorage.setItem("dns-query-theme", value);
    document.documentElement.dataset.theme = value;
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", value === "dark" || (value === "system" && prefersDark) ? "#091b2e" : "#f1f6fb");
  }
  function cycleTheme() {
    applyTheme(theme === "system" ? "light" : theme === "light" ? "dark" : "system");
  }
  function toggleSidebar() {
    sidebarPreference = !sidebarCollapsed;
    localStorage.setItem("dns-query-sidebar-collapsed", sidebarPreference ? "1" : "0");
  }
  function openDrawer() {
    if (drawerOpen) return;
    if (view === "maintenance" || view === "settings") openSubmenu = view;
    drawerOpen = true;
    if (historyReady) pushLayerHistory(view, "sidebar");
  }
  function finishDrawerClose() {
    drawerOpen = false;
  }
  function closeDrawer() {
    if (!requestLayerBack("sidebar")) finishDrawerClose();
  }
  function clearDrawerLayer() {
    if (!drawerOpen) return;
    consumeLayerHistory("sidebar");
    drawerOpen = false;
  }
  function openDashboardRangePicker() {
    if (dashboardRangePickerOpen) return;
    dashboardRangePickerOpen = true;
    if (historyReady) pushLayerHistory("dashboard", "dashboard-range");
  }
  function finishDashboardRangePickerClose() {
    dashboardRangePickerOpen = false;
  }
  function closeDashboardRangePicker() {
    if (!requestLayerBack("dashboard-range")) finishDashboardRangePickerClose();
  }
  function clearDashboardRangeLayer() {
    if (!dashboardRangePickerOpen) return;
    consumeLayerHistory("dashboard-range");
    dashboardRangePickerOpen = false;
  }
  function openMaintenanceRangePicker() {
    if (maintenanceRangePickerOpen) return;
    maintenanceRangePickerOpen = true;
    if (historyReady) pushLayerHistory("maintenance", "maintenance-range");
  }
  function finishMaintenanceRangePickerClose() {
    maintenanceRangePickerOpen = false;
  }
  function closeMaintenanceRangePicker() {
    if (!requestLayerBack("maintenance-range")) finishMaintenanceRangePickerClose();
  }
  function clearMaintenanceRangeLayer() {
    if (!maintenanceRangePickerOpen) return;
    consumeLayerHistory("maintenance-range");
    maintenanceRangePickerOpen = false;
  }
  function openBottomSubmenu(group: "maintenance" | "settings") {
    if (bottomSubmenu === group) return;
    bottomSubmenu = group;
    bottomNavHidden = false;
    if (historyReady) pushLayerHistory(view, "bottom-submenu");
  }
  function finishBottomSubmenuClose() {
    bottomSubmenu = "";
  }
  function closeBottomSubmenu() {
    if (!requestLayerBack("bottom-submenu")) finishBottomSubmenuClose();
  }
  function clearBottomSubmenuLayer() {
    if (!bottomSubmenu) return;
    consumeLayerHistory("bottom-submenu");
    bottomSubmenu = "";
  }
  function openLogs(filters: Record<string, unknown> = {}, source: typeof logSource = "") {
    const currentLayer = readNavigationState()?.layer;
    clearDrawerLayer();
    logFilters = { ...filters };
    logSource = source;
    logRequestKey += 1;
    view = "logs";
    if (historyReady) {
      if (currentLayer === "dashboard-ranking" || currentLayer === "dashboard-bucket" || currentLayer === "behavior-detail") {
        replaceViewHistory("logs");
      } else {
        pushViewHistory("logs");
      }
    }
    scrollTo({ top: 0, behavior: "smooth" });
  }
  function updateBehaviorViewState(next: Partial<BehaviorViewState>) {
    behaviorViewState = { ...behaviorViewState, ...next };
  }
  function navigate(next: AppView) {
    if (next === view) {
      clearBottomSubmenuLayer();
      clearDrawerLayer();
      return;
    }
    if (view === "settings" && next !== "settings" && settingsDirty && settingsDirtyTab === settingsTab) {
      if (!confirm("当前设置分类还有未保存内容，确定放弃修改并离开？")) return;
      settingsDirty = false;
      settingsDirtyTab = null;
    }
    const previousView = view;
    clearDashboardRangeLayer();
    clearMaintenanceRangeLayer();
    clearBottomSubmenuLayer();
    clearDrawerLayer();
    if (next === "logs" && view !== "logs") {
      logFilters = {};
      logSource = "";
      logRequestKey += 1;
    }
    if (next === "maintenance") warmMaintenance(true);
    view = next;
    bottomNavHidden = false;
    openSubmenu = next === "maintenance" || next === "settings" ? next : "";
    if (historyReady) pushViewHistory(next);
    if (previousView === "settings" && next !== "settings") void checkHealth();
    scrollTo({ top: 0, behavior: "smooth" });
  }
  function openSettings(tab?: string) {
    if (tab && !chooseSettingsTab(normalizeSettingsTab(tab), false)) return false;
    clearDrawerLayer();
    openSubmenu = "settings";
    if (view !== "settings") navigate("settings");
    return true;
  }
  function warmMaintenance(urgent = false) {
    if (maintenancePreloadTimer) clearTimeout(maintenancePreloadTimer);
    const run = () => {
      maintenancePreloadTimer = null;
      const includeHistory = ["1h", "24h", "7d"].includes(maintenanceRange);
      void preloadMaintenance(maintenanceRange, includeHistory);
    };
    if (urgent) run();
    else maintenancePreloadTimer = setTimeout(run, 1800);
  }
  function chooseMaintenanceSection(section: string) {
    maintenanceSection = maintenanceSections.some((item) => item[0] === section) ? section : "current";
    localStorage.setItem("dns-query-maintenance-section", maintenanceSection);
  }
  function openMaintenanceSection(section: string) {
    chooseMaintenanceSection(section);
    openSubmenu = "maintenance";
    warmMaintenance(true);
    if (view !== "maintenance") navigate("maintenance");
    else clearDrawerLayer();
  }
  function chooseDashboardRange(value: string) {
    if (value === dashboardRange) return;
    dashboardRange = value;
    localStorage.setItem("dns-query-dashboard-range", value);
  }
  function chooseDashboardRangeFromPicker(value: string) {
    chooseDashboardRange(value);
    closeDashboardRangePicker();
  }
  function chooseMaintenanceRange(value: string) {
    if (value === maintenanceRange) return;
    maintenanceRange = value;
    localStorage.setItem("dns-query-maintenance-range", value);
    if (view !== "maintenance") warmMaintenance(false);
  }
  function chooseMaintenanceRangeFromPicker(value: string) {
    chooseMaintenanceRange(value);
    closeMaintenanceRangePicker();
  }
  function toggleSubmenu(group: "maintenance" | "settings") {
    openSubmenu = openSubmenu === group ? "" : group;
  }
  function activateMainNav(target: AppView) {
    if (target !== "maintenance" && target !== "settings") {
      navigate(target);
      return;
    }
    if (sidebarCollapsed && !drawerOpen) {
      if (target === "maintenance") openMaintenanceSection("current");
      else openSettings();
      return;
    }
    toggleSubmenu(target);
  }
  function activateBottomNav(target: AppView) {
    if (bottomSubmenu) {
      if (bottomSubmenu === target) {
        closeBottomSubmenu();
        return;
      }
      clearBottomSubmenuLayer();
    }
    if (target === view && (target === "maintenance" || target === "settings")) {
      openBottomSubmenu(target);
      return;
    }
    if (target === "maintenance") openMaintenanceSection(maintenanceSection);
    else if (target === "settings") openSettings(settingsTab);
    else navigate(target);
  }
  function chooseBottomSubmenuItem(value: string) {
    const group = bottomSubmenu;
    if (group === "maintenance") {
      clearBottomSubmenuLayer();
      openMaintenanceSection(value);
    } else if (group === "settings") {
      if (!openSettings(value)) return;
      clearBottomSubmenuLayer();
    }
  }
  function chooseSettingsTab(value: string, scroll = true) {
    const requested = normalizeSettingsTab(value);
    if (requested === settingsTab) return true;
    const currentTabDirty = settingsDirty && settingsDirtyTab === settingsTab;
    const discardConfirmed = !currentTabDirty || confirm("当前设置分类还有未保存内容，确定放弃修改？");
    const transition = resolveSettingsTabChange({
      current: settingsTab,
      requested,
      dirty: currentTabDirty,
      discardConfirmed
    });
    if (!transition.accepted) return false;
    if (!transition.changed) return true;
    settingsDirty = false;
    settingsDirtyTab = null;
    settingsTab = transition.tab;
    localStorage.setItem("dns-query-settings-tab", transition.tab);
    if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });
    return true;
  }
  function updateSettingsDirty(dirty: boolean, tab: SettingsTab) {
    const report = resolveSettingsDirtyReport({ current: settingsTab, reportedTab: tab, dirty });
    if (!report) return;
    settingsDirty = report.dirty;
    settingsDirtyTab = report.tab;
  }
  function backFromLogs() {
    if (["maintenance", "behavior"].includes(logSource) && historyReady) history.back();
    else navigate(logSource === "behavior" ? "behavior" : "maintenance");
  }
  function restoreHistory(event: PopStateEvent) {
    const state = readNavigationState(event.state);
    if (!state) return;
    const previousView = view;
    drawerOpen = state.layer === "sidebar";
    dashboardRangePickerOpen = state.layer === "dashboard-range";
    maintenanceRangePickerOpen = state.layer === "maintenance-range";
    bottomSubmenu = state.layer === "bottom-submenu" && (state.view === "maintenance" || state.view === "settings") ? state.view : "";
    view = state.view;
    bottomNavHidden = false;
    openSubmenu = view === "maintenance" || view === "settings" ? view : "";
    if (previousView === "settings" && view !== "settings") void checkHealth();
  }
  async function checkVersion() {
    if (UI_REVISION === "unbuilt") return null;
    try {
      const remote = await apiWithTimeout<RuntimeIdentity>("/healthz", {cache: "no-store"}, 3000);
      if (!/^r\d+-[a-f0-9]{12}$/.test(remote.buildRevision || "") ||
          !/^[a-f0-9]{12}$/.test(remote.uiRevision || "")) return null;
      const htmlAssets = document.querySelector('meta[name="dns-ui-assets"]')?.getAttribute("content");
      updateAvailable = remote.buildRevision !== BUILD_REVISION ||
        remote.uiRevision !== UI_REVISION || (remote.uiAssetSha256 ?? null) !== htmlAssets;
      return updateAvailable ? remote : null;
    } catch {
      return null;
    }
  }

  async function reloadUpdatedUi() {
    if (checkingUpdate || updateBlocked) return;
    checkingUpdate = true;
    try {
      const next = await checkVersion();
      if (updateBlocked) return;
      if (!next) {
        updateMessage = "暂时无法确认新版本，请稍后重试。";
        return;
      }
      const attempt = [next.buildRevision, next.uiAssetSha256].join("/");
      if (sessionStorage.getItem(updateAttemptKey) === attempt) {
        updateMessage = "新版本仍在同步，请保留当前页面并稍后重试。";
        return;
      }
      sessionStorage.setItem(updateAttemptKey, attempt);
      logsComponent?.storeUpdateFilters();
      location.reload();
    } catch {
      updateMessage = "无法保留当前查询状态，请稍后重试。";
    } finally {
      checkingUpdate = false;
    }
  }

  let healthPending = false;
  let healthFailures = $state(0);
  let lastHealthError = $state("");
  async function checkHealth() {
    if (healthPending) return;
    healthPending = true;
    void checkVersion();
    void refreshIconRevision();
    try {
      const result = await api<any>("/api/status");
      connection = result.connection.state;
    } catch {
      healthFailures++;
      lastHealthError = new Date().toLocaleString();
      connection = "offline";
    } finally {
      healthPending = false;
    }
  }
  onMount(() => {
    const initialNavigation = initializeNavigation(view);
    historyReady = true;
    view = initialNavigation.view;
    openSubmenu = view === "maintenance" || view === "settings" ? view : "";
    window.addEventListener("popstate", restoreHistory);
    const checkOnFocus = () => { if (connection === "offline") void checkHealth(); else void checkVersion(); };
    window.addEventListener("focus", checkOnFocus);
    window.addEventListener("online", checkOnFocus);
    const stopViewport = observeViewport(next => {
      viewport = next;
      document.documentElement.dataset.pointer = next.pointer;
      document.documentElement.dataset.orientation = next.landscape ? "landscape" : "portrait";
      if (!next.narrow) bottomNavHidden = false;
    });
    const savedTheme = localStorage.getItem("dns-query-theme");
    applyTheme(savedTheme === "light" || savedTheme === "dark" ? savedTheme : "system");
    try {
      const savedPreferences = JSON.parse(localStorage.getItem("dns-query-ui-preferences") || "{}");
      applyUiPreferences(normalizeUiPreferences(savedPreferences), false);
    } catch {
      applyUiPreferences(defaultUiPreferences, false);
    }
    const savedSidebar = localStorage.getItem("dns-query-sidebar-collapsed");
    sidebarPreference = savedSidebar === null ? null : savedSidebar === "1";
    const savedDashboardRange = localStorage.getItem("dns-query-dashboard-range");
    const savedBehaviorWindow = localStorage.getItem("dns-query-behavior-window");
    if (["6h", "24h", "3d", "7d"].includes(savedBehaviorWindow || "")) behaviorViewState.selectedWindow = String(savedBehaviorWindow);
    const savedDashboardFrom = localStorage.getItem("dns-query-dashboard-custom-from");
    const savedDashboardTo = localStorage.getItem("dns-query-dashboard-custom-to");
    if (
      dashboardRanges.some((item) => item[0] === savedDashboardRange)
      && (savedDashboardRange !== "custom" || (savedDashboardFrom && savedDashboardTo))
    ) dashboardRange = savedDashboardRange!;
    else dashboardRange = uiPreferences.defaultRange;
    const savedMaintenanceRange = localStorage.getItem("dns-query-maintenance-range");
    if (["1h", "24h", "7d", "30d", "1y"].includes(savedMaintenanceRange || "")) {
      maintenanceRange = savedMaintenanceRange!;
    }
    const savedMaintenanceSection = localStorage.getItem("dns-query-maintenance-section");
    if (maintenanceSections.some((item) => item[0] === savedMaintenanceSection)) {
      maintenanceSection = savedMaintenanceSection!;
    }
    const savedSettingsTab = localStorage.getItem("dns-query-settings-tab");
    settingsTab = normalizeSettingsTab(savedSettingsTab || "general");
    if (view !== "maintenance") warmMaintenance(false);
    void checkHealth();
    syncHealthTimer();
    let lastScrollY = window.scrollY;
    let scrollDistance = 0;
    const handleScroll = () => {
      if (uiPreferences.bottomNav !== "auto" || !viewport.narrow) return;
      const nextY = Math.max(0, window.scrollY);
      const delta = nextY - lastScrollY;
      if (nextY <= 12) {
        bottomNavHidden = false;
        scrollDistance = 0;
      } else if (delta !== 0) {
        if ((delta > 0) !== (scrollDistance > 0)) scrollDistance = 0;
        scrollDistance += delta;
        if (scrollDistance > 28) {
          bottomNavHidden = true;
          scrollDistance = 0;
        } else if (scrollDistance < -24) {
          bottomNavHidden = false;
          scrollDistance = 0;
        }
      }
      lastScrollY = nextY;
    };
    const syncFocus = () => {
      const element = document.activeElement;
      inputFocused = Boolean(element?.matches?.("input, textarea, select, [contenteditable='true']"));
    };
    const handleFocusOut = () => setTimeout(syncFocus, 0);
    window.addEventListener("scroll", handleScroll, { passive: true });
    document.addEventListener("focusin", syncFocus);
    document.addEventListener("focusout", handleFocusOut);
    return () => {
      window.removeEventListener("popstate", restoreHistory);
      window.removeEventListener("focus", checkOnFocus);
      window.removeEventListener("online", checkOnFocus);
      stopViewport();
      window.removeEventListener("scroll", handleScroll);
      document.removeEventListener("focusin", syncFocus);
      document.removeEventListener("focusout", handleFocusOut);
      if (healthTimer) clearInterval(healthTimer);
      if (maintenancePreloadTimer) clearTimeout(maintenancePreloadTimer);
      document.body.classList.remove("drawer-open");
    };
  });
  $effect(() => {
    if (typeof document !== "undefined") document.body.classList.toggle("drawer-open", drawerOpen || dashboardRangePickerOpen || maintenanceRangePickerOpen || Boolean(bottomSubmenu));
  });
</script>

<div class:nav-collapsed={sidebarCollapsed} class:has-mobile-bottom-nav={bottomNavVisible} class="app-layout">
  <aside class="desktop-sidebar" aria-label="主导航">
    <button class="sidebar-brand" onclick={() => navigate("dashboard")} aria-label="返回概览">
      <span class="brand-mark"><img src="/dns-query.svg" alt="" aria-hidden="true" /></span>
      <span class="sidebar-label"><strong>DNS 查询台</strong><small>查询 · 统计 · 维护</small></span>
    </button>
    <nav class="sidebar-links">
      {#each nav as item}
        <div class="sidebar-nav-group">
          <button
            class="sidebar-main"
            class:active={view === item.id && (sidebarCollapsed || openSubmenu !== item.id)}
            class:current-group={view === item.id && !sidebarCollapsed && openSubmenu === item.id}
            onclick={() => activateMainNav(item.id)}
            title={sidebarCollapsed ? item.label : ""}
            aria-expanded={item.id === "maintenance" || item.id === "settings" ? openSubmenu === item.id : undefined}
          >
            <NavGlyph name={item.icon} /><span class="sidebar-label">{item.label}</span>
            {#if item.id === "maintenance" || item.id === "settings"}<i class:open={openSubmenu === item.id} class="submenu-chevron sidebar-label" aria-hidden="true"></i>{/if}
          </button>
          {#if item.id === "maintenance" && openSubmenu === "maintenance"}
            <div class="sidebar-submenu sidebar-label" aria-label="系统维护子菜单">
              {#each maintenanceSections as child}
                <button class:active={view === "maintenance" && maintenanceSection === child[0]} onclick={() => openMaintenanceSection(child[0])}><i></i>{child[1]}</button>
              {/each}
            </div>
          {:else if item.id === "settings" && openSubmenu === "settings"}
            <div class="sidebar-submenu sidebar-label" aria-label="设置子菜单">
              {#each settingsTabs as child}
                <button
                  type="button"
                  class:active={view === "settings" && settingsTab === child[0]}
                  aria-current={view === "settings" && settingsTab === child[0] ? "page" : undefined}
                  onclick={() => openSettings(child[0])}
                ><i></i>{child[1]}</button>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </nav>
    <div class="sidebar-footer">
      <span class="sidebar-label">DNS 查询台</span><b>{APP_VERSION}</b>
    </div>
    <button class="sidebar-collapse" onclick={toggleSidebar} title={sidebarCollapsed ? "展开菜单" : "收起菜单"} aria-label={sidebarCollapsed ? "展开菜单" : "收起菜单"}>
      <NavGlyph name="collapse" />
    </button>
  </aside>

  <div class="app-workspace">
    <header class="workspace-header">
      <button class="mobile-menu-button" onclick={openDrawer} aria-label="打开菜单"><NavGlyph name="menu" /></button>
      <div class="mobile-header-title"><strong>{currentNav.label}</strong><small>DNS 查询台</small></div>
      <div class="workspace-context">
        <strong>{currentNav.label}</strong><small>{currentNav.description}</small>
      </div>
      <div class="workspace-tools">
        {#if view === "dashboard"}
          <label class="desktop-range-select header-range-select" aria-label="选择概览时间范围">
            <select value={dashboardRange} onchange={(event) => chooseDashboardRange((event.currentTarget as HTMLSelectElement).value)}>
              {#each dashboardRanges as item}<option value={item[0]}>{item[1]}</option>{/each}
            </select>
          </label>
          <button class="mobile-range-trigger" onclick={openDashboardRangePicker} aria-haspopup="dialog" aria-expanded={dashboardRangePickerOpen}>
            <span>{dashboardRangeLabel}</span><i aria-hidden="true"></i>
          </button>
        {:else if view === "maintenance"}
          <label class="desktop-range-select header-range-select" aria-label="选择维护历史时间范围">
            <select value={maintenanceRange} onchange={(event) => chooseMaintenanceRange((event.currentTarget as HTMLSelectElement).value)}>
              {#each maintenanceRanges as item}<option value={item[0]}>{item[1]}</option>{/each}
            </select>
          </label>
          <button class="mobile-range-trigger" onclick={openMaintenanceRangePicker} aria-haspopup="dialog" aria-expanded={maintenanceRangePickerOpen}>
            <span>{maintenanceRangeLabel}</span><i aria-hidden="true"></i>
          </button>
        {/if}
        {#if view === "dashboard"}
          <button class={`context-refresh header-page-refresh header-range-refresh connection-${connection}`} onclick={() => dashboardRefreshToken += 1} aria-label={`刷新概览，${connectionLabel}`} title={`刷新概览 · ${connectionLabel}`}>↻</button>
        {:else if view === "behavior"}
          <button class={`context-refresh header-page-refresh connection-${connection}`} onclick={() => behaviorRefreshToken += 1} aria-label={`刷新设备行为，${connectionLabel}`} title={`刷新设备行为 · ${connectionLabel}`}>↻</button>
        {:else if view === "logs"}
          <button class={`context-refresh header-page-refresh connection-${connection}`} onclick={() => logsRefreshToken += 1} aria-label={`刷新日志，${connectionLabel}`} title={`刷新日志 · ${connectionLabel}`}>↻</button>
        {:else if view === "maintenance"}
          <button class={`context-refresh header-page-refresh header-range-refresh connection-${connection}`} onclick={() => maintenanceRefreshToken += 1} aria-label={`刷新维护数据，${connectionLabel}`} title={`刷新维护数据 · ${connectionLabel}`}>↻</button>
        {/if}
        <span class={`connection ${connection}`} title={healthFailures ? `本页状态检查失败 ${healthFailures} 次，最近一次 ${lastHealthError}` : connectionLabel}><i></i><span>{connectionLabel}</span></span>
        <button class="theme-button" onclick={cycleTheme} title={`主题：${themeLabel}`} aria-label={`切换主题，当前${themeLabel}`}><ThemeGlyph {theme} /></button>
      </div>
    </header>

    <main class="app-shell">
      {#if updateAvailable}
        <div class="panel" role="status">
          <p>{updateBlocked ? "界面已更新，请先保存当前设置并离开设置页。" : "新界面已就绪，可以保留查询筛选并重新加载。"}</p>
          <button type="button" disabled={updateBlocked || checkingUpdate} onclick={reloadUpdatedUi}>加载新界面</button>
          {#if updateMessage}<p>{updateMessage}</p>{/if}
        </div>
      {/if}
      {#if view === "dashboard"}<Dashboard
        {privacy}
        narrow={viewport.narrow}
        selectedRange={dashboardRange}
        refreshToken={dashboardRefreshToken}
        onOpenLogs={(filters) => openLogs(filters, "dashboard")}
        onOpenMaintenance={(section = "current") => openMaintenanceSection(section)}
      />
      {:else if view === "behavior"}<Behavior
        {privacy}
        refreshToken={behaviorRefreshToken}
        initialState={behaviorViewState}
        onStateChange={updateBehaviorViewState}
        onOpenLogs={(filters) => openLogs(filters, "behavior")}
        onOpenSettings={openSettings}
      />
      {:else if view === "logs"}{#key logRequestKey}<Logs bind:this={logsComponent} stacked={viewport.stackedLogs} {privacy} initialFilters={logFilters} source={logSource} onBack={backFromLogs} rememberFilters={uiPreferences.rememberFilters} refreshToken={logsRefreshToken} />{/key}
      {:else if view === "maintenance"}<Maintenance
        {privacy}
        onOpenLogs={(filters) => openLogs(filters, "maintenance")}
        onOpenSettings={openSettings}
        initialRange={maintenanceRange}
        initialSection={maintenanceSection}
        refreshToken={maintenanceRefreshToken}
        onRangeChange={chooseMaintenanceRange}
        onSectionChange={chooseMaintenanceSection}
        autoRefresh={uiPreferences.autoRefresh}
      />
      {:else}<Settings
        activeTab={settingsTab}
        preferences={uiPreferences}
        currentTheme={theme}
        onPreferencesChange={(next) => applyUiPreferences(next)}
        onThemeChange={(next) => applyTheme(next)}
        onDirtyChange={updateSettingsDirty}
        onTabChange={(next) => chooseSettingsTab(next, false)}
      />{/if}
    </main>

    <footer class="app-footer"><span>DNS 查询台 {APP_VERSION} · {BUILD_REVISION}</span><span>查询 · 统计 · 维护</span></footer>
  </div>
</div>

{#if bottomNavVisible}
  <nav class:hidden={bottomNavShouldHide} class="mobile-bottom-nav" aria-label="手机快捷导航">
    {#each nav as item}
      <button
        class:active={view === item.id}
        class:submenu-open={bottomSubmenu === item.id}
        onclick={() => activateBottomNav(item.id)}
        aria-current={view === item.id ? "page" : undefined}
        aria-expanded={item.id === "maintenance" || item.id === "settings" ? bottomSubmenu === item.id : undefined}
      >
        <NavGlyph name={item.icon} /><span>{item.label}</span>
      </button>
    {/each}
  </nav>
{/if}

{#if bottomSubmenu}
  <div class="bottom-submenu-layer" role="presentation">
    <button class="bottom-submenu-scrim" onclick={closeBottomSubmenu} aria-label="关闭快捷子菜单"></button>
    <div class="bottom-submenu-sheet" role="dialog" aria-label={bottomSubmenu === "maintenance" ? "系统维护快捷切换" : "设置快捷切换"}>
      <header>
        <div>
          <strong>{bottomSubmenu === "maintenance" ? "系统维护" : "设置"}</strong>
          <small>选择要打开的分类</small>
        </div>
        <button onclick={closeBottomSubmenu} aria-label="关闭">×</button>
      </header>
      <div class="bottom-submenu-options">
        {#if bottomSubmenu === "maintenance"}
          {#each maintenanceSections as item}
            <button class:active={maintenanceSection === item[0]} onclick={() => chooseBottomSubmenuItem(item[0])}>
              <span><strong>{item[1]}</strong><small>{item[0] === "current" ? "最近 15 分钟健康与故障" : "趋势、需处理与已恢复事件"}</small></span>
              <i aria-hidden="true"></i>
            </button>
          {/each}
        {:else}
          {#each settingsTabs as item}
            <button type="button" class:active={settingsTab === item[0]} aria-current={settingsTab === item[0] ? "page" : undefined} onclick={() => chooseBottomSubmenuItem(item[0])}>
              <span><strong>{item[1]}</strong><small>{item[0] === "general" ? "主题、刷新与导航" : item[0] === "collection" ? "接入、存储与归档" : item[0] === "analysis" ? "行为、守护、IP 与统计规则" : item[0] === "notifications" ? "Telegram 与事件阈值" : "运行信息、备份与清理"}</small></span>
              <i aria-hidden="true"></i>
            </button>
          {/each}
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if maintenanceRangePickerOpen}
  <div class="range-sheet-layer" role="presentation">
    <button class="range-sheet-scrim" onclick={closeMaintenanceRangePicker} aria-label="关闭维护历史时间范围选择"></button>
    <div class="range-sheet" role="dialog" aria-modal="true" aria-label="选择维护历史时间范围">
      <header><strong>历史时间范围</strong><button onclick={closeMaintenanceRangePicker} aria-label="关闭">×</button></header>
      <div class="range-sheet-options">
        {#each maintenanceRanges as item}
          <button class:active={maintenanceRange === item[0]} onclick={() => chooseMaintenanceRangeFromPicker(item[0])}>
            <span>{item[1]}</span><i aria-hidden="true"></i>
          </button>
        {/each}
      </div>
      <p class="range-sheet-note">仅切换下方历史分析；当前状态始终使用最近 15 分钟。</p>
    </div>
  </div>
{/if}

{#if drawerOpen}
  <div class="mobile-drawer-layer" role="presentation">
    <button class="drawer-scrim" onclick={closeDrawer} aria-label="关闭菜单"></button>
    <aside class="mobile-drawer" aria-label="手机菜单">
      <div class="drawer-brand">
        <div class="drawer-brand-info">
          <span class="brand-mark"><img src="/dns-query.svg" alt="" aria-hidden="true" /></span>
          <span><strong>DNS 查询台</strong><small>查询 · 统计 · 维护</small></span>
        </div>
        <button class="drawer-close" onclick={closeDrawer} aria-label="关闭菜单">×</button>
      </div>
      <nav>
        {#each nav as item}
          <div class="mobile-nav-group">
            <button
              class="mobile-nav-main"
              class:active={view === item.id && openSubmenu !== item.id}
              class:current-group={view === item.id && openSubmenu === item.id}
              onclick={() => activateMainNav(item.id)}
              aria-expanded={item.id === "maintenance" || item.id === "settings" ? openSubmenu === item.id : undefined}
            >
              <NavGlyph name={item.icon} /><span>{item.label}</span>
              {#if item.id === "maintenance" || item.id === "settings"}<i class:open={openSubmenu === item.id} class="submenu-chevron" aria-hidden="true"></i>{/if}
            </button>
            {#if item.id === "maintenance" && openSubmenu === "maintenance"}
              <div class="mobile-submenu" aria-label="系统维护子菜单">
                {#each maintenanceSections as child}
                  <button class:active={view === "maintenance" && maintenanceSection === child[0]} onclick={() => openMaintenanceSection(child[0])}><i></i>{child[1]}</button>
                {/each}
              </div>
            {:else if item.id === "settings" && openSubmenu === "settings"}
              <div class="mobile-submenu" aria-label="设置子菜单">
                {#each settingsTabs as child}
                  <button
                    type="button"
                    class:active={view === "settings" && settingsTab === child[0]}
                    aria-current={view === "settings" && settingsTab === child[0] ? "page" : undefined}
                    onclick={() => openSettings(child[0])}
                  ><i></i>{child[1]}</button>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      </nav>
      <div class="drawer-footer"><span>DNS 查询台</span><b>{APP_VERSION}</b></div>
    </aside>
  </div>
{/if}

{#if dashboardRangePickerOpen}
  <div class="range-sheet-layer" role="presentation">
    <button class="range-sheet-scrim" onclick={closeDashboardRangePicker} aria-label="关闭时间范围选择"></button>
    <div class="range-sheet" role="dialog" aria-modal="true" aria-label="选择概览时间范围">
      <header><strong>时间范围</strong><button onclick={closeDashboardRangePicker} aria-label="关闭">×</button></header>
      <div class="range-sheet-options">
        {#each dashboardRanges as item}
          <button class:active={dashboardRange === item[0]} onclick={() => chooseDashboardRangeFromPicker(item[0])}>
            <span>{item[1]}</span><i aria-hidden="true"></i>
          </button>
        {/each}
      </div>
    </div>
  </div>
{/if}
