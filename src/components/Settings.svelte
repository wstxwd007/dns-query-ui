<script lang="ts">
  import PageHeading from "./ui/PageHeading.svelte";
  import UiState from "./ui/UiState.svelte";
  import DqiSettings from "./DqiSettings.svelte";
  import DeviceGlyph from "./DeviceGlyph.svelte";
  import FieldHelp from "./ui/FieldHelp.svelte";
  import {deviceTypes as deviceTypeOptions, inferredDeviceType} from "../lib/device-type-display";
  import { onMount } from "svelte";
  import { api, apiWithTimeout, diagnosticLabels, diagnosticOrder, localTime, number } from "../lib/api";
  import { pushLayerHistory, readNavigationState, requestLayerBack } from "../lib/navigation";
  import { defaultUiPreferences, type UiPreferences } from "../lib/ui-preferences";
  import type { SettingsTab } from "../lib/settings-navigation";
  import { APP_VERSION } from "../lib/version";
  type Theme = "system" | "light" | "dark";

  let {
    activeTab = "general",
    preferences,
    currentTheme = "system",
    onPreferencesChange = () => {},
    onThemeChange = () => {},
    onDirtyChange = () => {},
    onTabChange = () => true
  }: {
    activeTab?: SettingsTab;
    preferences: UiPreferences;
    currentTheme?: Theme;
    onPreferencesChange?: (next: Partial<UiPreferences>) => void;
    onThemeChange?: (next: Theme) => void;
    onDirtyChange?: (dirty: boolean, tab: SettingsTab) => void;
    onTabChange?: (tab: SettingsTab) => boolean | void;
  } = $props();
  let settings: any = $state(null);
  let systemStatus: any = $state(null);
  let storageCompleteness: any = $state(null);
  let ipInfo: any = $state(null);
  let notifications: any = $state(null);
  let notificationsLoading = $state(false);
  let notificationsFailed = $state(false);
  let behavior: any = $state(null);
  let savedSettings: any = $state(null);
  let draftPreferences = $state<UiPreferences>({ ...defaultUiPreferences });
  let draftTheme = $state<Theme>("system");
  let savedGeneral = $state("");
  let generalBaselineReady = $state(false);
  let currentDirty = $state(false);
  let savedConfirmation = $state("");
  let savedConfirmationTimer: ReturnType<typeof setTimeout> | null = null;
  let analysisHelpOpen = $state(false);
  let exclusions: any[] = $state([]);
  let notes: any[] = $state([]);
  let exclusionsLoaded = $state(false);
  let exclusionsLoading = $state(false);
  let exclusionsError = $state("");
  let notesLoaded = $state(false);
  let notesLoading = $state(false);
  let notesError = $state("");
  let loading = $state(true);
  let loadingDetails = $state(false);
  let partialLoadWarning = $state("");
  let refreshingSystem = $state(false);
  let integrityRunning = $state(false);
  let integrityResult: any = $state(null);
  let saving = $state(false);
  let message = $state("");
  let error = $state("");
  let ruleType = $state("domain");
  let ruleValue = $state("");
  let noteIp = $state("");
  let noteText = $state("");
  let noteGuardian = $state(false);
  let noteDeviceType = $state("auto");
  let analysisPane = $state<"manage" | "sources">("manage");
  let editingNoteIp = $state("");
  let ruleSearch = $state("");
  let noteSearch = $state("");
  let rulePage = $state(1);
  let notePage = $state(1);
  let channelName = $state("Telegram");
  let channelToken = $state("");
  let channelChatId = $state("");
  let channelApiBaseUrl = $state("https://api.telegram.org");
  let channelEnabled = $state(true);
  let editingChannelId = $state(0);
  let testingChannelId = $state(0);
  let notificationRulesExpanded = $state(false);
  let behaviorSettingsExpanded = $state(false);
  let channelEditorOpen = $state(false);
  let ipTesting = $state(false);
  let ipUpdating = $state(false);
  let ipUploading = $state(false);
  let ipVersionChecking = $state(false);
  let ipDownloading = $state(false);
  let ipProxySaving = $state(false);
  let ipProxyEditing = $state(false);
  let ipProxyProtocol = $state("socks5://");
  let ipProxyEndpoint = $state("");
  let ipFileInput: HTMLInputElement | undefined = $state();
  let ipTestValue = $state("1.1.1.1");
  let ipTestResult: any = $state(null);
  let previousActiveTab: SettingsTab | null = null;

  const settingsTabs: Array<[SettingsTab, string]> = [
    ["general", "常规设置"], ["collection", "采集与存储"],
    ["analysis", "分析与规则"], ["notifications", "通知设置"], ["system", "系统与维护"]
  ];
  const managePageSize = 10;
  const guardianCategoryOptions = [
    ["adult", "成人内容"], ["gambling", "赌博"], ["fraud", "欺诈"],
    ["malware", "恶意软件"], ["vpn_proxy", "代理与隧道"], ["doh", "加密 DNS"],
    ["game", "游戏"], ["video", "视频"], ["social", "社交"]
  ];
  const filteredExclusions = $derived(exclusions.filter((rule) => {
    const search = ruleSearch.trim().toLowerCase();
    if (!search) return true;
    return `${rule.type || ""} ${rule.value || ""} ${diagnosticLabels[rule.value] || ""}`.toLowerCase().includes(search);
  }));
  const filteredNotes = $derived(notes.filter((note) => {
    const search = noteSearch.trim().toLowerCase();
    return !search || `${note.note || ""} ${note.clientIp || ""}`.toLowerCase().includes(search);
  }));
  const ruleTotalPages = $derived(Math.max(1, Math.ceil(filteredExclusions.length / managePageSize)));
  const noteTotalPages = $derived(Math.max(1, Math.ceil(filteredNotes.length / managePageSize)));
  const visibleExclusions = $derived(filteredExclusions.slice((rulePage - 1) * managePageSize, rulePage * managePageSize));
  const visibleNotes = $derived(filteredNotes.slice((notePage - 1) * managePageSize, notePage * managePageSize));
  const generalSnapshot = () => JSON.stringify({ ...draftPreferences, theme: draftTheme });
  const collectionSnapshot = (value: any) => JSON.stringify({
    tdnsUrl: value?.tdnsUrl || "", ingestEndpoint: value?.ingestEndpoint || "",
    ingestToken: value?.ingestToken || "", maxQueueSize: Number(value?.maxQueueSize || 0),
    retentionDays: Number(value?.retentionDays || 0), archiveAfterDays: Number(value?.archiveAfterDays || 0)
  });
  function restoreUnsaved(value: SettingsTab) {
    if (value === "general") {
      draftPreferences = { ...preferences };
      draftTheme = currentTheme;
      savedGeneral = generalSnapshot();
      generalBaselineReady = true;
    } else if (value === "collection" && savedSettings) {
      settings = { ...settings, ...savedSettings };
    }
  }
  const formatBytes = (value: unknown) => {
    const bytes = Number(value || 0);
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
    return `${(bytes / 1073741824).toFixed(2)} GB`;
  };
  const formatPercent = (value: unknown) => {
    if (value === null || value === undefined || value === "") return "—";
    const amount = Number(value);
    return Number.isFinite(amount) ? `${(amount * 100).toFixed(2)}%` : "—";
  };
  const age = (seconds: unknown) => {
    const amount = Number(seconds);
    if (!Number.isFinite(amount)) return "尚未接收";
    if (amount < 60) return "刚刚";
    if (amount < 3600) return `${Math.floor(amount / 60)} 分钟前`;
    if (amount < 86400) return `${Math.floor(amount / 3600)} 小时前`;
    return `${Math.floor(amount / 86400)} 天前`;
  };
  const duration = (seconds: unknown) => {
    const amount = Math.max(0, Number(seconds || 0));
    if (amount < 60) return `${Math.round(amount)} 秒`;
    if (amount < 3600) return `${Math.round(amount / 60)} 分钟`;
    if (amount < 86400) return `${(amount / 3600).toFixed(amount < 36000 ? 1 : 0)} 小时`;
    return `${(amount / 86400).toFixed(amount < 864000 ? 1 : 0)} 天`;
  };
  function feedback(text: string, failure = false) {
    if (failure) error = text;
    else message = text;
    setTimeout(() => { message = ""; error = ""; }, 3500);
  }
  function confirmSaved(section: "general" | "collection" | "analysis" | "behavior" | "notifications", text: string) {
    currentDirty = false;
    onDirtyChange(false, activeTab);
    savedConfirmation = section;
    if (savedConfirmationTimer) clearTimeout(savedConfirmationTimer);
    savedConfirmationTimer = setTimeout(() => savedConfirmation = "", 2400);
    feedback(text);
  }
  function openAnalysisHelp() {
    if (analysisHelpOpen) return;
    analysisHelpOpen = true;
    pushLayerHistory("settings", "settings-analysis-help");
  }
  function finishAnalysisHelpClose() {
    analysisHelpOpen = false;
  }
  function closeAnalysisHelp() {
    if (!requestLayerBack("settings-analysis-help")) finishAnalysisHelpClose();
  }
  function settingsScrollKey(value: SettingsTab) {
    return `dns-query-settings-scroll-${value}`;
  }
  function restoreSettingsScroll(value: SettingsTab) {
    const saved = Number(sessionStorage.getItem(settingsScrollKey(value)) || 0);
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: saved, behavior: "auto" })));
  }
  function revealSettingsTab(button?: HTMLButtonElement) {
    const container = button?.parentElement;
    if (!button || !container) return;
    const padding = 6;
    const left = button.offsetLeft;
    const right = left + button.offsetWidth;
    const visibleLeft = container.scrollLeft + padding;
    const visibleRight = container.scrollLeft + container.clientWidth - padding;
    if (left < visibleLeft) container.scrollTo({ left: Math.max(0, left - padding), behavior: "smooth" });
    else if (right > visibleRight) container.scrollTo({ left: right - container.clientWidth + padding, behavior: "smooth" });
  }
  function selectSettingsTab(next: SettingsTab, button: HTMLButtonElement) {
    if (next === activeTab) {
      revealSettingsTab(button);
      return;
    }
    const accepted = onTabChange(next);
    if (accepted === false) return;
    revealSettingsTab(button);
  }
  async function optionalSetting<T>(label: string, url: string, fallback: T, timeoutMs = 8000) {
    try {
      return { value: await apiWithTimeout<T>(url, undefined, timeoutMs), failed: false, label };
    } catch {
      return { value: fallback, failed: true, label };
    }
  }
  async function loadExclusions(timeoutMs = 8000) {
    exclusionsLoading = true;
    exclusionsError = "";
    try {
      const response = await apiWithTimeout<any>("/api/stat-exclusions", undefined, timeoutMs);
      if (!Array.isArray(response?.rules)) throw new Error("返回的数据格式不完整");
      exclusions = response.rules;
      exclusionsLoaded = true;
      return { failed: false, label: "排除规则" };
    } catch (cause: any) {
      exclusionsError = `读取失败：${cause?.message || "请稍后重试"}`;
      return { failed: true, label: "排除规则" };
    } finally {
      exclusionsLoading = false;
    }
  }
  async function loadNotes(timeoutMs = 8000) {
    notesLoading = true;
    notesError = "";
    try {
      const response = await apiWithTimeout<any>("/api/client-notes", undefined, timeoutMs);
      if (!Array.isArray(response?.notes)) throw new Error("返回的数据格式不完整");
      notes = response.notes;
      notesLoaded = true;
      return { failed: false, label: "客户端备注" };
    } catch (cause: any) {
      notesError = `读取失败：${cause?.message || "请稍后重试"}`;
      return { failed: true, label: "客户端备注" };
    } finally {
      notesLoading = false;
    }
  }
  async function loadNotifications() {
    if (notificationsLoading) return;
    notificationsLoading = true;
    notificationsFailed = false;
    try {
      const result = await apiWithTimeout<any>("/api/notifications");
      if (!result?.settings || !Array.isArray(result.channels)) throw new Error("通知设置不完整");
      notifications = result;
    } catch {
      notificationsFailed = true;
    } finally {
      notificationsLoading = false;
    }
  }
  async function load(silent = false) {
    if (silent) refreshingSystem = true;
    else loading = true;
    error = "";
    partialLoadWarning = "";
    try {
      if (!silent || !settings) {
        settings = await apiWithTimeout<any>("/api/settings/bootstrap", undefined, 10000);
        savedSettings = { ...settings };
        integrityResult = settings?.integrity?.status && settings.integrity.status !== "idle" ? settings.integrity : integrityResult;
        loading = false;
        restoreSettingsScroll(activeTab);
      }

      loadingDetails = true;
      const completenessEnd = new Date();
      const completenessStart = new Date(completenessEnd.getTime() - 24 * 60 * 60 * 1000);
      const gapFallback = { ratio: null, gapCount: 0, gapSeconds: 0, gaps: [], observations: [] };
      const [, results] = await Promise.all([
        Promise.all([loadExclusions(), loadNotes(), loadNotifications()]),
        Promise.all([
        optionalSetting<any>("运行状态", "/api/status", systemStatus),
        optionalSetting<any>("存储状态", "/api/runtime", null, 10000),
        optionalSetting<any>("数据完整度", `/api/collection-gaps?from=${encodeURIComponent(completenessStart.toISOString())}&to=${encodeURIComponent(completenessEnd.toISOString())}`, storageCompleteness || gapFallback),
        optionalSetting<any>("IPv4 归属地", "/api/ip-info/settings", ipInfo),
        optionalSetting<any>("行为设置", "/api/behavior/settings", behavior)
        ])
      ]);
      const [statusResult, runtimeResult, gapsResult, ipResult, behaviorResult] = results;
      systemStatus = statusResult.value || systemStatus;
      storageCompleteness = gapsResult.value || storageCompleteness || gapFallback;
      ipInfo = ipResult.value || ipInfo;
      behavior = behaviorResult.value || behavior;
      if (runtimeResult.value) {
        settings = {
          ...settings,
          connection: runtimeResult.value.connection || settings.connection,
          storage: runtimeResult.value.storage || settings.storage
        };
        if (!currentDirty) savedSettings = { ...settings };
      }
      syncProxyEditorFromUrl(ipInfo?.proxyUrl || "");
      ipProxyEditing = false;
      const failures = results.filter((item) => item.failed).map((item) => item.label);
      if (failures.length) partialLoadWarning = `${failures.join("、")}暂时未读取，可继续使用其他设置并稍后刷新。`;
    } catch (cause: any) {
      error = `设置读取失败：${cause.message}`;
    } finally {
      loadingDetails = false;
      if (silent) refreshingSystem = false;
      else {
        loading = false;
        restoreSettingsScroll(activeTab);
      }
    }
  }
  async function saveCollection() {
    saving = true;
    try {
      settings = await api<any>("/api/settings", {
        method: "PUT",
        body: JSON.stringify({
          tdnsUrl: settings.tdnsUrl, ingestEndpoint: settings.ingestEndpoint,
          ingestToken: settings.ingestToken, maxQueueSize: settings.maxQueueSize,
          retentionDays: settings.retentionDays, archiveAfterDays: settings.archiveAfterDays
        })
      });
      savedSettings = { ...settings };
      confirmSaved("collection", "采集与存储设置已保存");
    } catch (cause: any) {
      feedback(cause.message, true);
    } finally {
      saving = false;
    }
  }
  function saveGeneral() {
    onPreferencesChange({ ...draftPreferences });
    onThemeChange(draftTheme);
    savedGeneral = generalSnapshot();
    confirmSaved("general", "常规设置已保存");
  }
  function splitProxyUrl(value: string) {
    const raw = String(value || "").trim();
    if (!raw) return { protocol: "socks5://", endpoint: "" };
    try {
      const parsed = new URL(raw);
      return {
        protocol: ["http:", "https:", "socks5:", "socks5h:"].includes(parsed.protocol) ? `${parsed.protocol}//` : "socks5://",
        endpoint: `${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}`
      };
    } catch {
      return { protocol: "socks5://", endpoint: raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "") };
    }
  }
  function syncProxyEditorFromUrl(value: string) {
    const parsed = splitProxyUrl(value);
    ipProxyProtocol = parsed.protocol;
    ipProxyEndpoint = parsed.endpoint;
  }
  function combinedProxyUrl() {
    const endpoint = ipProxyEndpoint.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/$/, "");
    return endpoint ? `${ipProxyProtocol}${endpoint}` : "";
  }
  function proxyConnectionText(value: string) {
    return value === "proxy" ? "代理" : value === "direct" ? "直连" : value === "local" ? "本地恢复" : "尚未记录";
  }
  function proxySummary() {
    const parsed = splitProxyUrl(ipInfo?.proxyUrl || "");
    return parsed.endpoint ? `${parsed.protocol}${parsed.endpoint}` : "尚未配置";
  }
  function openProxyEditor() {
    syncProxyEditorFromUrl(ipInfo?.proxyUrl || "");
    ipProxyEditing = true;
  }
  function cancelProxyEditor() {
    syncProxyEditorFromUrl(ipInfo?.proxyUrl || "");
    ipProxyEditing = false;
  }
  function handleConnectionModeChange() {
    if (ipInfo.connectionMode === "proxy" && !ipInfo.proxyUrl) openProxyEditor();
    else ipProxyEditing = false;
  }
  function ipInfoDraft() {
    return {
      enabled: ipInfo.enabled, scheduledCheck: ipInfo.scheduledCheck, autoUpdate: ipInfo.autoUpdate,
      checkIntervalDays: Number(ipInfo.checkIntervalDays || 7), retryIntervalHours: Number(ipInfo.retryIntervalHours || 6),
      versionUrl: ipInfo.versionUrl, databaseUrl: ipInfo.databaseUrl, connectionMode: ipInfo.connectionMode,
      proxyUrl: ipProxyEditing ? combinedProxyUrl() : ipInfo.proxyUrl,
      proxyUsername: ipInfo.proxyUsername, proxyPassword: ipInfo.proxyPassword
    };
  }
  function resolvedIpDatabaseUrl() {
    const template = String(ipInfo?.databaseUrl || "").trim();
    const remote = String(ipInfo?.database?.remoteVersion || "").trim();
    if (!template) return "数据库下载地址不能为空";
    if (!template.includes("{version}")) return `实际下载：${template}（完整地址，不需要占位符）`;
    if (!remote) return "等待获取远程版本后替换 {version}";
    return `占位符已替换：{version} → ${remote} · 实际下载：${template.replaceAll("{version}", remote)}`;
  }
  function ipOperationBusy() {
    return ipTesting || ipUpdating || ipUploading || ipVersionChecking || ipDownloading || ipProxySaving;
  }
  async function persistIpInfo(showFeedback = true) {
    try {
      const response = await api<any>("/api/ip-info/settings", {
        method: "PUT", body: JSON.stringify(ipInfoDraft())
      });
      ipInfo = { ...ipInfo, ...response };
      syncProxyEditorFromUrl(ipInfo.proxyUrl || "");
      if (showFeedback) confirmSaved("analysis", "IP 归属信息设置已保存");
      return true;
    } catch (cause: any) {
      feedback(cause.message, true);
      return false;
    }
  }
  async function saveIpInfo() {
    await persistIpInfo(true);
  }
  async function saveProxySettings() {
    ipProxySaving = true;
    try {
      ipInfo.proxyUrl = combinedProxyUrl();
      if (!await persistIpInfo(false)) return;
      ipProxyEditing = false;
      confirmSaved("analysis", "代理设置已保存");
    } finally { ipProxySaving = false; }
  }
  async function deleteProxySettings() {
    if (!window.confirm("确定删除已保存的代理配置吗？")) return;
    ipProxySaving = true;
    try {
      const response = await api<any>("/api/ip-info/settings", {
        method: "PUT",
        body: JSON.stringify({
          ...ipInfoDraft(),
          connectionMode: "direct",
          proxyUrl: "",
          proxyUsername: "",
          proxyPassword: ""
        })
      });
      ipInfo = { ...ipInfo, ...response };
      syncProxyEditorFromUrl("");
      ipProxyEditing = false;
      confirmSaved("analysis", "代理配置已删除，更新连接已切回默认直连");
    } catch (cause: any) {
      feedback(cause.message, true);
    } finally { ipProxySaving = false; }
  }
  async function checkIpVersion() {
    ipVersionChecking = true;
    try {
      const response = await api<any>("/api/ip-info/version", { method: "POST", body: JSON.stringify(ipInfoDraft()) });
      ipInfo.database = response.database;
      feedback(`已获取远程版本 ${response.result.latest}（${proxyConnectionText(response.result.connection)}）`);
    } catch (cause: any) {
      feedback(cause.message, true);
    } finally { ipVersionChecking = false; }
  }
  async function downloadIpDatabase() {
    ipDownloading = true;
    try {
      const response = await api<any>("/api/ip-info/download", { method: "POST", body: JSON.stringify(ipInfoDraft()) });
      ipInfo = { ...ipInfo, ...response, database: response.database };
      feedback(`数据库已下载并安装：${response.result.latest}（${proxyConnectionText(response.result.connection)}）`);
    } catch (cause: any) {
      feedback(cause.message, true);
    } finally { ipDownloading = false; }
  }
  async function testIpInfo() {
    if (!ipTestValue.trim()) return;
    ipTesting = true;
    ipTestResult = null;
    try {
      if (!await persistIpInfo(false)) return;
      const response = await api<any>(`/api/ip-info?value=${encodeURIComponent(ipTestValue.trim())}&refresh=1`);
      ipTestResult = response.items?.[0] || { error: response.error || "没有识别到有效 IP 或域名" };
      if (ipTestResult.error) feedback(ipTestResult.error, true);
      else feedback("ip2region 离线查询成功");
    } catch (cause: any) {
      ipTestResult = { error: cause.message };
      feedback(cause.message, true);
    } finally { ipTesting = false; }
  }
  async function updateIpDatabase() {
    ipUpdating = true;
    try {
      if (!await persistIpInfo(false)) return;
      const response = await api<any>("/api/ip-info/update", { method: "POST" });
      ipInfo.database = response.database;
      feedback(response.result?.status === "current" ? "ip2region 已是最新版本" : "ip2region 数据库已更新");
    } catch (cause: any) {
      feedback(cause.message, true);
      await load(true);
    } finally { ipUpdating = false; }
  }
  async function uploadIpDatabase(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    ipUploading = true;
    try {
      const response = await fetch("/api/ip-info/database", {
        method: "PUT",
        headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(file.name) },
        body: file
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || `上传失败（${response.status}）`);
      ipInfo.database = payload.database;
      feedback("ip2region XDB 已上传并通过校验");
    } catch (cause: any) {
      feedback(cause.message, true);
    } finally {
      ipUploading = false;
      input.value = "";
    }
  }
  async function saveNotificationPreferences() {
    saving = true;
    try {
      const response = await api<any>("/api/notification-settings", {
        method: "PUT", body: JSON.stringify(notifications.settings)
      });
      notifications.settings = response.settings;
      confirmSaved("notifications", "通知规则已保存");
      notificationRulesExpanded = false;
    } catch (cause: any) { feedback(cause.message, true); }
    finally { saving = false; }
  }
  function resetChannelForm(close = true) {
    editingChannelId = 0;
    channelName = "Telegram";
    channelToken = "";
    channelChatId = "";
    channelApiBaseUrl = "https://api.telegram.org";
    channelEnabled = true;
    if (close) channelEditorOpen = false;
  }
  function beginAddChannel() {
    resetChannelForm(false);
    channelEditorOpen = true;
  }
  function editChannel(channel: any) {
    editingChannelId = channel.id;
    channelName = channel.name;
    channelToken = "";
    channelChatId = channel.chatId;
    channelApiBaseUrl = channel.apiBaseUrl;
    channelEnabled = channel.enabled;
    channelEditorOpen = true;
  }
  async function saveChannel() {
    try {
      const path = editingChannelId ? `/api/notification-channels?id=${editingChannelId}` : "/api/notification-channels";
      const response = await api<any>(path, {
        method: editingChannelId ? "PUT" : "POST",
        body: JSON.stringify({
          name: channelName, botToken: channelToken, chatId: channelChatId,
          apiBaseUrl: channelApiBaseUrl, enabled: channelEnabled
        })
      });
      notifications.channels = response.channels;
      feedback(editingChannelId ? "Telegram 渠道已更新" : "Telegram 渠道已添加");
      resetChannelForm();
    } catch (cause: any) { feedback(cause.message, true); }
  }
  async function testChannel(id: number) {
    testingChannelId = id;
    try {
      const response = await api<any>(`/api/notification-test?id=${id}`, { method: "POST" });
      notifications.channels = response.channels;
      feedback("测试消息已发送，请查看 Telegram");
    } catch (cause: any) { feedback(cause.message, true); }
    finally { testingChannelId = 0; }
  }
  async function toggleChannel(channel: any) {
    try {
      const response = await api<any>(`/api/notification-channels?id=${channel.id}`, {
        method: "PUT",
        body: JSON.stringify({
          name: channel.name, botToken: channel.botToken, chatId: channel.chatId,
          apiBaseUrl: channel.apiBaseUrl, enabled: !channel.enabled
        })
      });
      notifications.channels = response.channels;
      feedback(channel.enabled ? "Telegram 渠道已停用" : "Telegram 渠道已启用");
    } catch (cause: any) { feedback(cause.message, true); }
  }
  async function duplicateChannel(id: number) {
    try {
      const response = await api<any>(`/api/notification-channels/duplicate?id=${id}`, { method: "POST" });
      notifications.channels = response.channels;
      feedback("已复制渠道，新副本默认停用");
      resetChannelForm();
    } catch (cause: any) { feedback(cause.message, true); }
  }
  async function deleteChannel(id: number) {
    if (!confirm("确定删除这个 Telegram 通知渠道？")) return;
    try {
      const response = await api<any>(`/api/notification-channels?id=${id}`, { method: "DELETE" });
      notifications.channels = response.channels;
      if (editingChannelId === id) resetChannelForm();
      feedback("Telegram 渠道已删除");
    } catch (cause: any) { feedback(cause.message, true); }
  }
  async function copyExporter() {
    const config = {
      maxQueueSize: Number(settings.maxQueueSize), enableEdnsLogging: false,
      file: { path: "./dns_logs.json", enabled: false },
      http: {
        endpoint: settings.ingestEndpoint,
        headers: { Authorization: `Bearer ${settings.ingestToken}` },
        enabled: true
      },
      syslog: { address: "127.0.0.1", port: 514, protocol: "UDP", enabled: false }
    };
    const text = JSON.stringify(config, null, 2);
    const legacyCopy = () => {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.left = "-9999px";
      textarea.style.top = "0";
      textarea.setAttribute("readonly", "");
      document.body.append(textarea);
      textarea.focus();
      textarea.select();
      textarea.setSelectionRange(0, textarea.value.length);
      const copied = document.execCommand("copy");
      textarea.remove();
      return copied;
    };
    try {
      const copiedSynchronously = legacyCopy();
      const copyTask = copiedSynchronously
        ? Promise.resolve()
        : navigator.clipboard?.writeText(text);
      if (!copyTask) throw new Error("当前浏览器不允许复制，请手动复制配置");
      if (settings.tdnsUrl) window.open(settings.tdnsUrl, "_blank", "noopener,noreferrer");
      await copyTask;
      feedback("Log Exporter 配置已复制");
    } catch (cause: any) {
      feedback(cause?.message || "配置复制失败", true);
    }
  }
  async function addRule() {
    if (!ruleValue.trim()) return;
    try {
      const response = await api<any>("/api/stat-exclusions", { method: "POST", body: JSON.stringify({ type: ruleType, value: ruleValue }) });
      exclusions = response.rules;
      exclusionsLoaded = true;
      exclusionsError = "";
      ruleValue = "";
      rulePage = 1;
      feedback("排除规则已添加");
    } catch (cause: any) { feedback(cause.message, true); }
  }
  async function deleteRule(id: number) {
    try {
      const response = await api<any>(`/api/stat-exclusions?id=${id}`, { method: "DELETE" });
      exclusions = response.rules;
      exclusionsLoaded = true;
      exclusionsError = "";
      feedback("排除规则已删除");
    } catch (cause: any) {
      feedback(cause.message, true);
    }
  }
  async function saveNote() {
    try {
      await api("/api/client-notes", {
        method: "PUT",
        body: JSON.stringify({
          clientIp: noteIp,
          note: noteText,
          guardianEnabled: noteGuardian,
          deviceType: noteDeviceType,
          originalClientIp: editingNoteIp || undefined
        })
      });
      const refreshed = await loadNotes();
      if (refreshed.failed) throw new Error("备注已保存，但列表刷新失败；请点击重新读取");
      const wasEditing = Boolean(editingNoteIp);
      cancelNoteEdit();
      notePage = 1;
      feedback(wasEditing ? "客户端备注已修改" : "客户端备注已保存");
    } catch (cause: any) { feedback(cause.message, true); }
  }
  function editNote(note: any) {
    editingNoteIp = note.clientIp;
    noteIp = note.clientIp;
    noteText = note.note;
    noteGuardian = Boolean(note.guardianEnabled);
    noteDeviceType = note.deviceType || "auto";
  }
  function cancelNoteEdit() {
    editingNoteIp = "";
    noteIp = "";
    noteText = "";
    noteGuardian = false;
    noteDeviceType = "auto";
  }

  function categoryEnabled(category: string) {
    return behavior?.guardian?.watchedCategories?.includes(category) || false;
  }
  function toggleGuardianCategory(category: string, enabled: boolean) {
    const current = new Set<string>(behavior?.guardian?.watchedCategories || []);
    if (enabled) current.add(category);
    else current.delete(category);
    behavior.guardian.watchedCategories = [...current];
  }
  async function saveBehavior() {
    saving = true;
    try {
      behavior = await api<any>("/api/behavior/settings", {
        method: "PUT",
        body: JSON.stringify(behavior)
      });
      confirmSaved("behavior", "设备行为与儿童守护设置已保存");
    } catch (cause: any) {
      feedback(cause.message, true);
    } finally {
      saving = false;
    }
  }
  async function deleteNote(clientIp: string) {
    try {
      await api(`/api/client-notes?clientIp=${encodeURIComponent(clientIp)}`, { method: "DELETE" });
      notes = notes.filter((item) => item.clientIp !== clientIp);
      notesLoaded = true;
      notesError = "";
      if (editingNoteIp === clientIp) cancelNoteEdit();
      feedback("客户端备注已删除");
    } catch (cause: any) {
      feedback(cause.message, true);
    }
  }
  function changeManagePage(kind: "rule" | "note", delta: number) {
    if (kind === "rule") rulePage = Math.max(1, Math.min(ruleTotalPages, rulePage + delta));
    else notePage = Math.max(1, Math.min(noteTotalPages, notePage + delta));
  }
  async function cleanup(scope: string, days = 30) {
    const text = scope === "all" ? "确定清空全部 DNS 日志？此操作无法撤销。" : `确定清理 ${days} 天以前的 DNS 日志？`;
    if (!confirm(text)) return;
    try {
      const response = await api<any>("/api/logs", { method: "DELETE", body: JSON.stringify({ scope, days, confirmation: "清理日志" }) });
      feedback(`已清理 ${number(response.deleted)} 条，剩余 ${number(response.remaining)} 条`);
      await load();
    } catch (cause: any) { feedback(cause.message, true); }
  }
  async function runIntegrityCheck(full = false) {
    if (integrityRunning) return;
    integrityRunning = true;
    try {
      integrityResult = await api<any>(`/api/integrity-check${full ? "?full=1" : ""}`, { method: "POST" });
      feedback(integrityResult.status === "ok" ? "完整性检查通过" : "完整性检查完成，请查看结果", integrityResult.status === "error");
    } catch (cause: any) {
      feedback(cause.message || "完整性检查失败", true);
    } finally {
      integrityRunning = false;
    }
  }

  async function downloadBackup() {
    const backup = await api<any>("/api/settings-backup");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
    link.download = `dns-query-settings-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  async function restore(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      const result = await api<any>("/api/settings-backup", { method: "PUT", body: JSON.stringify(backup) });
      feedback(result.preRestoreSnapshot?.name ? "设置已还原，原配置快照已保留" : "设置、备注和排除规则已还原");
      await load();
    } catch (cause: any) { feedback(cause.message || "备份文件无效", true); }
    input.value = "";
  }
  const ruleLabel = (rule: any) => rule.type === "diagnostic" ? diagnosticLabels[rule.value] || rule.value : rule.value;
  const ruleTypeLabel = (type: string) => ({
    domain: "域名",
    raw_qname_exact: "原始查询名",
    client: "客户端",
    qtype: "记录类型",
    diagnostic: "维护分类"
  }[type] || type);
  const rulePlaceholder = () => ruleType === "domain"
    ? "*.example.com"
    : ruleType === "raw_qname_exact"
      ? "[::1]"
      : "192.0.2.12";
  onMount(() => {
    draftPreferences = { ...preferences };
    draftTheme = currentTheme;
    savedGeneral = generalSnapshot();
    generalBaselineReady = true;
    void load();
    restoreSettingsScroll(activeTab);
    const guardUnload = (event: BeforeUnloadEvent) => {
      if (!currentDirty) return;
      event.preventDefault();
      event.returnValue = "";
    };
    const restoreLayer = (event: PopStateEvent) => {
      if (readNavigationState(event.state)?.layer !== "settings-analysis-help") finishAnalysisHelpClose();
    };
    window.addEventListener("beforeunload", guardUnload);
    window.addEventListener("popstate", restoreLayer);
    return () => {
      window.removeEventListener("beforeunload", guardUnload);
      window.removeEventListener("popstate", restoreLayer);
      if (savedConfirmationTimer) clearTimeout(savedConfirmationTimer);
    };
  });
  $effect(() => {
    const currentTab = activeTab;
    savedConfirmation = "";
    if (previousActiveTab && currentTab !== previousActiveTab) {
      restoreUnsaved(previousActiveTab);
    }
    previousActiveTab = currentTab;
    restoreSettingsScroll(currentTab);
    return () => {
      sessionStorage.setItem(settingsScrollKey(currentTab), String(Math.max(0, window.scrollY)));
    };
  });
  $effect(() => {
    currentDirty = activeTab === "general"
      ? generalBaselineReady && generalSnapshot() !== savedGeneral
      : activeTab === "collection" && Boolean(settings) && Boolean(savedSettings)
        ? collectionSnapshot(settings) !== collectionSnapshot(savedSettings)
        : false;
    onDirtyChange(currentDirty, activeTab);
  });
  $effect(() => {
    if (rulePage > ruleTotalPages) rulePage = ruleTotalPages;
    if (notePage > noteTotalPages) notePage = noteTotalPages;
  });
</script>

<section class="page settings-page">
  <PageHeading title="系统设置" eyebrow="SETTINGS" description="按原五个设置分区管理，修改前后的反馈清晰可见。"/>
  {#if message}<div class="notice success">{message}</div>{/if}
  {#if error}<div class="notice error">{error}</div>{/if}
  {#if partialLoadWarning}<div class="notice warning"><span>{partialLoadWarning}</span><button onclick={() => load(true)}>重新读取</button></div>{/if}
  {#if loadingDetails && settings}<div class="settings-detail-loading" aria-live="polite">正在补充运行状态…</div>{/if}
  {#if loading}<UiState kind="loading" title="正在读取设置…" detail="等待本机配置；不会用空数据覆盖现有设置。"/>
  {:else if settings}
    <nav class="context-tabs page-category-tabs settings-category-tabs" aria-label="设置分类" data-active-tab={activeTab}>
      {#each settingsTabs as item}
        <button
          type="button"
          data-settings-tab={item[0]}
          class:active={activeTab === item[0]}
          aria-current={activeTab === item[0] ? "page" : undefined}
          onclick={(event) => selectSettingsTab(item[0], event.currentTarget)}
        >{item[1]}</button>
      {/each}
    </nav>
    <div
      class="settings-body"
      role="region"
      aria-label="设置分类内容"
      data-settings-content={activeTab}
    >
      {#key activeTab}
      {#if activeTab === "general"}
        <div class="settings-section">
          <div class="section-heading"><h3>常规设置</h3><p>管理当前浏览器的显示与操作偏好。</p></div>
          <div class="settings-card preference-card">
            <div class="form-grid preference-grid">
              <label>主题模式
                <select bind:value={draftTheme}><option value="system">跟随系统</option><option value="light">明亮</option><option value="dark">暗色</option></select>
              </label>
              <label>默认时间范围
                <select bind:value={draftPreferences.defaultRange}><option value="1h">1 小时</option><option value="24h">1 天</option><option value="7d">1 周</option><option value="30d">1 月</option><option value="1y">1 年</option></select>
              </label>
              <label>自动刷新
                <select bind:value={draftPreferences.autoRefresh}><option value={true}>开启</option><option value={false}>关闭</option></select>
              </label>
              <label>手机底部导航
                <select bind:value={draftPreferences.bottomNav}><option value="auto">自动隐藏</option><option value="show">始终显示</option><option value="off">完全关闭</option></select>
              </label>
              <label>页面密度
                <select bind:value={draftPreferences.density}><option value="comfortable">标准</option><option value="compact">紧凑</option></select>
              </label>
              <label>交互方式
                <select bind:value={draftPreferences.interactionMode}><option value="auto">自动识别</option><option value="mouse">鼠标优先</option><option value="touch">触控优先</option></select>
                <small>平板和折叠屏识别不准时可手动切换</small>
              </label>
              <label>记住日志筛选
                <select bind:value={draftPreferences.rememberFilters}><option value={true}>开启</option><option value={false}>关闭</option></select>
              </label>
              <label>隐私显示
                <select bind:value={draftPreferences.privacyMode}><option value={false}>关闭</option><option value={true}>开启</option></select>
                <small>仅隐藏页面和导出内容，不修改原始日志</small>
              </label>
            </div>
          </div>
          {#if currentDirty}<div class="settings-savebar"><span>有未保存的修改</span><button class="primary" onclick={saveGeneral}>保存常规设置</button></div>
          {:else if savedConfirmation === "general"}<div class="settings-savebar saved"><span>✓ 常规设置已保存</span></div>{/if}
        </div>
      {:else if activeTab === "collection"}
        <div class="settings-section">
          <div class="section-heading"><h3>采集与存储</h3><p>管理日志接收、归档和保留策略。</p></div>
          <details class="settings-card setup-disclosure">
            <summary><div><h4>日志接入配置</h4><p>首次部署或更换 Token 时使用</p></div><span class="disclosure-label"></span></summary>
            <div class="setup-disclosure-body">
              <div class="form-grid collection-connection-grid">
                <label>Technitium 地址<input placeholder="http://192.0.2.1:5380" bind:value={settings.tdnsUrl} /></label>
                <label>采集接口<input bind:value={settings.ingestEndpoint} /></label>
                <label>采集 Token<input bind:value={settings.ingestToken} /></label>
                <label>发送队列大小<input type="number" min="100" max="100000" bind:value={settings.maxQueueSize} /></label>
              </div>
              <button onclick={copyExporter}>复制配置并打开 TDNS</button>
            </div>
          </details>
          <div class="settings-card">
            <div class="subsection-heading"><h4>近期日志与历史归档</h4><p>较早日志按天压缩归档，查询时自动合并。</p></div>
            <div class="form-grid collection-retention-grid">
              <label>超过多少天自动归档<input type="number" min="7" max="365" bind:value={settings.archiveAfterDays} /><small>建议 14 天</small></label>
              <label>日志总保留天数<input type="number" min="0" max="3650" bind:value={settings.retentionDays} /><small>0 表示永久保留</small></label>
            </div>
            <div class="system-health-grid settings-storage-status">
              <div><span>日志接收</span><strong class={settings.connection.state}>{age(settings.connection.lastIngestAgeSeconds)}</strong><small>最近批次 {number(settings.connection.lastReceived)} 条</small></div>
              <div><span>数据完整度</span><strong class:quiet={storageCompleteness?.gapCount}>{formatPercent(storageCompleteness?.ratio)}</strong><small>{storageCompleteness?.gapCount ? `近 24 小时 ${number(storageCompleteness.gapCount)} 个缺口` : "近 24 小时无停机缺口"}</small></div>
              <div><span>运行与维护</span><strong class:error={settings.maintenance?.status === "error"}>{settings.maintenance?.status === "error" ? "失败" : settings.maintenance?.status === "running" ? "维护中" : "正常"}</strong><small>已运行 {duration(systemStatus?.runtime?.uptimeSeconds)} · {settings.maintenance?.lastSuccessAt ? `维护于 ${localTime(settings.maintenance.lastSuccessAt)}` : "等待首次维护"}</small></div>
              <div><span>等待整理</span><strong class:error={settings.maintenance?.status === "error"}>{number(settings.storage.pending)}</strong><small>{settings.maintenance?.status === "running" ? "后台正在处理" : `近期数据 ${number(settings.storage.hot)} 条`}</small></div>
              <div><span>日志占用</span><strong>{formatBytes(Number(settings.storage.mainBytes || 0) + Number(settings.storage.archiveBytes || 0))}</strong><small>{settings.storage.archiveFiles ? `${number(settings.storage.archiveFiles)} 个归档文件 · 最近归档 ${settings.storage.lastArchiveAt ? localTime(settings.storage.lastArchiveAt) : "—"}` : "历史归档尚未生成"}</small></div>
              <div><span>数据卷</span><strong>{settings.storage.diskUsedRate === null ? "—" : formatPercent(settings.storage.diskUsedRate)}</strong><small>{settings.storage.diskFreeBytes === null ? "容量不可用" : `可用 ${formatBytes(settings.storage.diskFreeBytes)}`}</small></div>
            </div>
            {#if settings.maintenance?.status === "error"}<div class="notice error"><span>后台整理失败：{settings.maintenance.lastError || "请查看容器日志"}</span></div>
            {:else if settings.storage.pending > 0 && settings.maintenance?.status !== "running"}<div class="notice warning"><span>仍有 {number(settings.storage.pending)} 条等待归档；连续两轮未归零时再查看容器日志。</span></div>{/if}
          </div>
          {#if currentDirty}<div class="settings-savebar"><span>有未保存的修改</span><button class="primary" disabled={saving} onclick={saveCollection}>{saving ? "保存中…" : "保存采集与存储"}</button></div>
          {:else if savedConfirmation === "collection"}<div class="settings-savebar saved"><span>✓ 采集与存储设置已保存</span></div>{/if}
        </div>
      {:else if activeTab === "analysis"}
        <div class="settings-section">
          <div class="section-heading"><div class="section-title-with-help"><h3>分析与规则</h3><button class="help-icon" onclick={openAnalysisHelp} aria-label="查看分析口径说明" title="分析口径说明">?</button></div><p>设备和规则保留原入口；联网数据源单独管理，不影响行为页面跳转。</p></div>
          <nav class="analysis-pane-nav" aria-label="分析设置内容">
            <button type="button" class:active={analysisPane === "manage"} aria-current={analysisPane === "manage" ? "page" : undefined} onclick={() => analysisPane = "manage"}>设备与规则</button>
            <button type="button" class:active={analysisPane === "sources"} aria-current={analysisPane === "sources" ? "page" : undefined} onclick={() => analysisPane = "sources"}>数据源管理</button>
          </nav>
          {#if analysisPane === "sources"}<DqiSettings />{/if}
          {#if analysisPane === "manage"}
          {#if behavior}
            <div class="settings-card compact-settings-card behavior-settings-card collapsible-settings-card">
              <div class="subsection-heading with-action">
                <div><h4>设备行为与儿童守护</h4><p>{behavior.enabled ? "行为分析已开启 · 页面支持 6 小时 / 24 小时 / 3 天 / 7 天" : "行为分析已关闭"} · 儿童守护{behavior.guardian.enabled ? "已开启" : "已关闭"}</p></div>
                <button type="button" class="secondary-action-btn" onclick={() => behaviorSettingsExpanded = !behaviorSettingsExpanded}>{behaviorSettingsExpanded ? "收起" : "编辑设置"}</button>
              </div>
              {#if behaviorSettingsExpanded}
              <div class="collapsible-settings-body behavior-settings-editor">
              <div class="form-grid behavior-settings-grid">
                <label><span class="settings-field-head">设备行为分析</span><select bind:value={behavior.enabled}><option value={true}>开启</option><option value={false}>关闭</option></select></label>
                <label><span class="settings-field-head">守护通知窗口<FieldHelp label="守护通知窗口" hint="兼容已有设置，也用于无 window 参数的旧 API" /></span><select bind:value={behavior.currentWindowHours} disabled={!behavior.enabled}><option value={12}>最近 12 小时</option><option value={24}>最近 24 小时</option><option value={48}>最近 48 小时</option></select></label>
                <label><span class="settings-field-head">守护通知基线<FieldHelp label="守护通知基线" hint="页面标准窗口会自动选择可比基线" /></span><select bind:value={behavior.baselineDays} disabled={!behavior.enabled}><option value={7}>之前 7 天</option><option value={14}>之前 14 天</option><option value={30}>之前 30 天</option></select></label>
                <label><span class="settings-field-head">最低查询量<FieldHelp label="最低查询量" hint="不足时显示“学习中”，不判异常" /></span><input type="number" min="10" max="10000" bind:value={behavior.minimumQueries} disabled={!behavior.enabled} /></label>
                <label><span class="settings-field-head">结果缓存<FieldHelp label="结果缓存" hint="仅打开行为页时按需计算" /></span><select bind:value={behavior.cacheSeconds} disabled={!behavior.enabled}><option value={60}>1 分钟</option><option value={300}>5 分钟</option><option value={600}>10 分钟</option><option value={1800}>30 分钟</option></select></label>
              </div>
              <details class="guardian-settings-details" open={behavior.guardian.enabled}>
                <summary><span><b>儿童守护规则</b><small>先在下方客户端备注中标记设备，再按时段和服务分类观察</small></span><i>{behavior.guardian.enabled ? "已开启" : "已关闭"}</i></summary>
                <div class="guardian-settings-body">
                  <div class="form-grid guardian-policy-grid">
                    <label><span class="settings-field-head">儿童守护总开关</span><select bind:value={behavior.guardian.enabled}><option value={true}>开启</option><option value={false}>关闭</option></select></label>
                    <label><span class="settings-field-head">允许开始</span><input type="time" bind:value={behavior.guardian.allowedStart} disabled={!behavior.guardian.enabled} /></label>
                    <label><span class="settings-field-head">允许结束</span><input type="time" bind:value={behavior.guardian.allowedEnd} disabled={!behavior.guardian.enabled} /></label>
                    <label><span class="settings-field-head">单域名关注门槛<FieldHelp label="单域名关注门槛" hint="单个域名在当前窗口内达到门槛：风险类按总请求，日常关注类按实际解析（总请求减拦截）" /></span><input type="number" min="1" max="1000" bind:value={behavior.guardian.minimumDomainQueries} disabled={!behavior.guardian.enabled} /></label>
                    <label><span class="settings-field-head">Telegram 通知<FieldHelp label="Telegram 通知" hint="复用通知设置中的已启用渠道" /></span><select bind:value={behavior.guardian.notifyEnabled} disabled={!behavior.guardian.enabled}><option value={false}>暂不发送</option><option value={true}>命中时发送</option></select></label>
                  </div>
                  <fieldset class="guardian-category-fieldset" disabled={!behavior.guardian.enabled}>
                    <legend>关注的网站与服务</legend>
                    <p><b>风险内容</b> · 已有风险分类规则</p>
                    <div class="guardian-category-options">
                      {#each guardianCategoryOptions.slice(0,4) as item}
                        <label class:risk={["adult", "gambling", "fraud", "malware"].includes(item[0])}>
                          <input type="checkbox" checked={categoryEnabled(item[0])} onchange={(event) => toggleGuardianCategory(item[0], event.currentTarget.checked)} />
                          <span>{item[1]}</span>
                        </label>
                      {/each}
                    </div>
                    <p><b>日常关注</b> · 服务类型本身不等于风险</p>
                    <div class="guardian-category-options">
                      {#each guardianCategoryOptions.slice(4) as item}
                        <label><input type="checkbox" checked={categoryEnabled(item[0])} onchange={(event) => toggleGuardianCategory(item[0], event.currentTarget.checked)} /><span>{item[1]}</span></label>
                      {/each}
                    </div>
                    <small>游戏、视频、社交、代理和加密 DNS 只是关注项；只有成人、赌博、欺诈、恶意软件等明确分类使用风险色。</small>
                  </fieldset>
                  <details class="guardian-custom-rules">
                    <summary>自定义网站分类（可选）</summary>
                    <p>每行填写一个域名或后缀，只影响本机可读分类；未知或新域名不会自动成为高危。</p>
                    <div class="custom-rule-grid">
                      {#each guardianCategoryOptions as item}
                        <label>{item[1]}<textarea rows="3" bind:value={behavior.guardian.customRules[item[0]]} placeholder="example.com&#10;*.example.net"></textarea></label>
                      {/each}
                    </div>
                  </details>
                </div>
              </details>
              <div class="settings-savebar inline"><span>DNS 日志只能说明设备查询过相关服务，不能证明实际浏览内容</span><button class="primary" disabled={saving} onclick={saveBehavior}>{saving ? "保存中…" : "保存行为设置"}</button></div>
              </div>
              {/if}
              {#if savedConfirmation === "behavior"}<div class="settings-savebar saved"><span>✓ 设备行为与儿童守护设置已保存</span></div>{/if}
            </div>
          {/if}
          {/if}
          {#if analysisPane === "sources"}
          {#if ipInfo}
            <div class="settings-card compact-settings-card ip-info-settings-card featured-settings-card">
              <div class="subsection-heading with-count"><div><h4>IPv4 归属地</h4><p>使用 ip2region IPv4 XDB 离线查询；IPv6、私网和保留地址不会查库，也不会调用公网 IP API。</p></div><span>{ipInfo.enabled ? "已开启" : "已关闭"} · {ipInfo.database?.available ? `版本 ${ipInfo.database.version || "本地"}` : "数据库未安装"}</span></div>
              <div class="ip-database-status-grid">
                <div><span>数据来源</span><strong>ip2region IPv4 XDB</strong><small>lionsoul2014/ip2region · 官方 JS {ipInfo.database?.bindingVersion || "3.1.8"}</small></div>
                <div><span>本地版本</span><strong>{ipInfo.database?.version || "—"}</strong><small>{ipInfo.database?.available ? `${number(ipInfo.database.recordCount)} 条索引 · ${formatBytes(ipInfo.database.size)}${ipInfo.database?.databaseConnection ? ` · ${ipInfo.database.databaseConnection === "local" ? "本地恢复" : `${proxyConnectionText(ipInfo.database.databaseConnection)}下载`}` : ""}` : "首次启动后自动下载"}</small></div>
                <div><span>远程版本</span><strong>{ipInfo.database?.remoteVersion || "—"}</strong><small>{ipInfo.database?.lastCheckedAt ? `${ipInfo.database?.versionConnection ? `${proxyConnectionText(ipInfo.database.versionConnection)}获取 · ` : ""}检查于 ${localTime(ipInfo.database.lastCheckedAt)}` : "尚未检查"}</small></div>
                <div><span>最近更新 / 下次检查</span><strong>{ipInfo.database?.lastUpdatedAt ? localTime(ipInfo.database.lastUpdatedAt) : "—"}</strong><small>{ipInfo.scheduledCheck === false ? "定时检查已关闭" : ipInfo.database?.nextCheckAt ? localTime(ipInfo.database.nextCheckAt) : "等待首次检查"}</small></div>
              </div>
              {#if ipInfo.database?.lastError}<div class:error={!ipInfo.database.available} class:warning={ipInfo.database.available} class="notice"><span>最近更新失败：{ipInfo.database.lastError}。{ipInfo.database.available ? "现有数据库继续使用。" : "当前没有可用数据库。"}</span></div>{/if}
              <div class="form-grid ip-info-main-grid">
                <label><span class="field-label-row"><span>IPv4 归属地</span></span><select bind:value={ipInfo.enabled}><option value={true}>开启</option><option value={false}>关闭</option></select></label>
                <div class="ip-connection-field">
                  <label><span class="field-label-row"><span>更新连接</span><small>{ipInfo.connectionMode === "proxy" ? "版本检查和数据库下载只走代理" : "版本检查和数据库下载只走直连"}</small></span><select bind:value={ipInfo.connectionMode} onchange={handleConnectionModeChange}><option value="direct">默认直连</option><option value="proxy">使用代理</option></select></label>
                </div>
                {#if ipInfo.connectionMode === "proxy"}
                  {#if !ipProxyEditing}
                    <div class="ip-proxy-summary wide-field">
                      <div><span>代理配置</span><strong>{proxySummary()}</strong><small>版本检查和数据库下载均只使用此代理</small></div>
                      <div class="proxy-summary-actions">
                        <button type="button" onclick={openProxyEditor}>修改</button>
                        <button type="button" class="danger-ghost" disabled={ipProxySaving} onclick={deleteProxySettings}>删除</button>
                      </div>
                    </div>
                  {:else}
                    <div class="ip-proxy-panel wide-field">
                      <div class="form-grid proxy-settings-grid">
                        <label class="wide-field">代理地址<div class="proxy-address-row"><select bind:value={ipProxyProtocol} aria-label="代理协议"><option value="socks5://">socks5://</option><option value="socks5h://">socks5h://</option><option value="http://">http://</option><option value="https://">https://</option></select><input bind:value={ipProxyEndpoint} placeholder="192.0.2.1:7890" /></div><small>协议与主机端口分开填写</small></label>
                        <label>代理用户名<input bind:value={ipInfo.proxyUsername} autocomplete="username" placeholder="可选" /></label>
                        <label>代理密码<input type="password" bind:value={ipInfo.proxyPassword} autocomplete="current-password" placeholder="可选" /></label>
                      </div>
                      <div class="proxy-editor-actions"><button type="button" disabled={ipProxySaving} onclick={cancelProxyEditor}>取消</button><button type="button" class="primary" disabled={ipProxySaving} onclick={saveProxySettings}>{ipProxySaving ? "保存中…" : "保存代理"}</button></div>
                    </div>
                  {/if}
                {/if}
                <div class="wide-field ip-update-policy-panel">
                  <div class="ip-update-policy-grid">
                    <label>定时检查<select bind:value={ipInfo.scheduledCheck}><option value={true}>开启</option><option value={false}>关闭</option></select></label>
                    <label>检查周期<select bind:value={ipInfo.checkIntervalDays} disabled={!ipInfo.scheduledCheck}><option value={1}>每天</option><option value={3}>每 3 天</option><option value={7}>每 7 天</option><option value={14}>每 14 天</option><option value={30}>每 30 天</option></select></label>
                    <label>新版本处理<select bind:value={ipInfo.autoUpdate} disabled={!ipInfo.scheduledCheck}><option value={true}>自动下载并安装</option><option value={false}>仅提醒，手动更新</option></select></label>
                    <label>失败重试<select bind:value={ipInfo.retryIntervalHours} disabled={!ipInfo.scheduledCheck}><option value={1}>1 小时后</option><option value={3}>3 小时后</option><option value={6}>6 小时后</option><option value={12}>12 小时后</option><option value={24}>24 小时后</option></select></label>
                  </div>
                  <small>{ipInfo.scheduledCheck ? `每 ${ipInfo.checkIntervalDays || 7} 天检查；${ipInfo.autoUpdate ? "发现新版本自动下载并安装" : "发现新版本仅提醒"}；失败后 ${ipInfo.retryIntervalHours || 6} 小时重试` : "定时检查已关闭；仍可手动检查、下载或上传数据库"}</small>
                </div>
                <div class="wide-field ip-resource-url">
                  <span class="field-label-row"><span>版本信息地址</span><small>远程版本：{ipInfo.database?.remoteVersion || "尚未获取"}{ipInfo.database?.versionConnection ? ` · ${proxyConnectionText(ipInfo.database.versionConnection)}获取` : ""}</small></span>
                  <div class="ip-resource-input-row"><input bind:value={ipInfo.versionUrl} placeholder="https://api.github.com/repos/lionsoul2014/ip2region/releases/latest" /><button disabled={ipOperationBusy()} onclick={checkIpVersion}>{ipVersionChecking ? "获取中…" : "检查"}</button></div>
                </div>
                <div class="wide-field ip-resource-url">
                  <span class="field-label-row"><span>数据库下载地址</span><small>支持 &#123;version&#125; 占位符</small></span>
                  <div class="ip-resource-input-row"><input bind:value={ipInfo.databaseUrl} placeholder={'https://raw.githubusercontent.com/lionsoul2014/ip2region/{version}/data/ip2region_v4.xdb'} /><button class="primary" disabled={ipOperationBusy()} onclick={downloadIpDatabase}>{ipDownloading ? "下载中…" : "下载"}</button></div>
                  <small class="ip-resolved-url">{resolvedIpDatabaseUrl()}</small>
                </div>
                <div class="wide-field ip-resource-url">
                  <span class="field-label-row"><span>下载镜像（可选）</span><small>先尝试镜像，失败自动回退原地址</small></span>
                  <input bind:value={ipInfo.mirrorUrl} placeholder="https://mirror.example.com" />
                  <small class="ip-resolved-url">镜像格式：镜像地址 / 原始资源域名 / 路径；留空即只使用官方地址。</small>
                </div>
              </div>
              <div class="ip-info-action-row">
                <div class="ip-test-row">
                  <label><span>IP 或域名测试</span><input bind:value={ipTestValue} oninput={() => ipTestResult = null} placeholder="1.1.1.1 或 example.com" /></label>
                  <button class="primary ip-test-button" disabled={ipTesting || !ipInfo.enabled || !ipInfo.database?.available} onclick={testIpInfo}>{ipTesting ? "测试中…" : "测试查询"}</button>
                  {#if ipTestResult}
                    <div class:error={Boolean(ipTestResult.error)} class="ip-test-result">
                      {#if ipTestResult.error}<strong>查询失败</strong><span>{ipTestResult.error}</span>
                      {:else}<strong>{ipTestResult.location || [ipTestResult.country, ipTestResult.province, ipTestResult.city, ipTestResult.isp].filter(Boolean).join(" ") || ipTestResult.label}</strong><span>{ipTestResult.resolvedFrom ? `${ipTestResult.resolvedFrom} → ` : ""}{ipTestResult.ip} · ip2region 离线查询</span>{/if}
                    </div>
                  {/if}
                </div>
                <div class="ip-database-actions">
                  <button class="primary" disabled={ipOperationBusy()} onclick={updateIpDatabase}>{ipUpdating ? "更新中…" : ipInfo.database?.updateAvailable && ipInfo.database?.remoteVersion ? `更新到 ${ipInfo.database.remoteVersion}` : "检查更新"}</button>
                  <button disabled={ipOperationBusy()} onclick={() => ipFileInput?.click()}>{ipUploading ? "上传校验中…" : "上传数据库"}</button>
                  <input class="visually-hidden" bind:this={ipFileInput} type="file" accept=".xdb,application/octet-stream" onchange={uploadIpDatabase} />
                  <button disabled={ipOperationBusy()} onclick={saveIpInfo}>保存设置</button>
                </div>
              </div>
              {#if savedConfirmation === "analysis"}<div class="settings-savebar saved"><span>✓ IP 归属信息设置已保存</span></div>{/if}
            </div>
          {/if}
          {/if}
          {#if analysisPane === "manage"}
          <div class="analysis-management-grid">
            <div class="settings-card management-card">
              <div class="subsection-heading with-count"><div><h4>统计排除规则</h4><p>同一组规则用于 Dashboard、Behavior、Guardian 与通知统计；原始日志仍保留。</p></div><span class="manage-count-badge" class:load-failed={Boolean(exclusionsError)}>{exclusionsLoading ? "读取中" : exclusionsLoaded ? `${number(exclusions.length)} 条` : "未读取"}</span></div>
              {#if exclusionsLoaded}
                {#if exclusionsError}<div class="management-load-notice"><span>刷新失败，当前仍显示上次成功读取的规则。</span><button onclick={() => loadExclusions()}>重试</button></div>{/if}
                <div class="inline-form management-form rule-form">
                  <select aria-label="统计排除类型" bind:value={ruleType}><option value="domain">域名 / 通配符</option><option value="raw_qname_exact">原始查询名（精确）</option><option value="client">客户端 IP</option><option value="qtype">记录类型</option><option value="diagnostic">维护分类</option></select>
                  {#if ruleType === "diagnostic"}<select aria-label="统计排除值" bind:value={ruleValue}><option value="">选择分类</option>{#each diagnosticOrder as value}<option {value}>{diagnosticLabels[value]}</option>{/each}</select>
                  {:else if ruleType === "qtype"}<select aria-label="统计排除值" bind:value={ruleValue}><option value="">选择类型</option>{#each ["A","AAAA","HTTPS","CNAME","TXT","MX","NS","PTR","SRV","SOA","CAA","ANY"] as value}<option>{value}</option>{/each}</select>
                  {:else}<input aria-label="统计排除值" placeholder={rulePlaceholder()} bind:value={ruleValue} />{/if}
                  <button class="primary" onclick={addRule}>添加</button>
                </div>
                <div class="manage-search"><input type="search" placeholder="搜索规则" bind:value={ruleSearch} oninput={() => rulePage = 1} /></div>
                <div class="manage-list">{#each visibleExclusions as rule}<div class="manage-row"><span class="manage-kind-badge">{ruleTypeLabel(rule.type)}</span><span class="manage-row-copy"><b>{ruleLabel(rule)}</b><small>创建于 {localTime(rule.createdAt)}</small></span><div class="manage-actions"><button onclick={() => deleteRule(rule.id)}>删除</button></div></div>{:else}<div class="empty compact">{ruleSearch ? "没有匹配规则" : "尚未配置统计排除规则"}</div>{/each}</div>
                {#if ruleTotalPages > 1}<div class="manage-pagination"><button disabled={rulePage <= 1} onclick={() => changeManagePage("rule", -1)}>上一页</button><span>{rulePage} / {ruleTotalPages}</span><button disabled={rulePage >= ruleTotalPages} onclick={() => changeManagePage("rule", 1)}>下一页</button></div>{/if}
              {:else}
                <div class="management-load-state"><strong>{exclusionsLoading ? "正在读取原有排除规则…" : "排除规则尚未读取"}</strong><span>{exclusionsError || "读取成功后才会显示数量和编辑入口，不会用空列表覆盖旧数据。"}</span>{#if !exclusionsLoading}<button onclick={() => loadExclusions()}>重新读取</button>{/if}</div>
              {/if}
            </div>
            <div class="settings-card management-card">
              <div class="subsection-heading with-count"><div><h4>客户端备注</h4><p>备注与儿童守护标记统一用于排行榜、日志、维护和 Behavior。</p></div><span class="manage-count-badge" class:load-failed={Boolean(notesError)}>{notesLoading ? "读取中" : notesLoaded ? `${number(notes.length)} 个` : "未读取"}</span></div>
              {#if notesLoaded}
                {#if notesError}<div class="management-load-notice"><span>刷新失败，当前仍显示上次成功读取的备注。</span><button onclick={() => loadNotes()}>重试</button></div>{/if}
                <div class="inline-form note-form management-form"><input aria-label="客户端 IP" placeholder="客户端 IP" bind:value={noteIp} /><input aria-label="备注名称" placeholder="备注名称" bind:value={noteText} onkeydown={(event) => event.key === "Enter" && saveNote()} /><select aria-label="设备类型" bind:value={noteDeviceType}>{#each deviceTypeOptions as [value, label]}<option {value}>{label}</option>{/each}</select><label class="guardian-note-toggle"><input type="checkbox" bind:checked={noteGuardian} /><span>儿童守护</span></label><div class="inline-form-actions"><button class="primary" onclick={saveNote}>{editingNoteIp ? "保存修改" : "保存"}</button>{#if editingNoteIp}<button onclick={cancelNoteEdit}>取消</button>{/if}</div></div>
                <div class="manage-search"><input type="search" placeholder="搜索名称或 IP" bind:value={noteSearch} oninput={() => notePage = 1} /></div>
                <div class="manage-list notes-list">{#each visibleNotes as note}<div class="manage-row" class:editing={editingNoteIp === note.clientIp}><span class:guardian={note.guardianEnabled} class="manage-kind-badge">{note.guardianEnabled ? "儿童守护" : "普通备注"}</span><span class="manage-row-copy"><span class="note-device-title"><DeviceGlyph kind={inferredDeviceType(note)} /><b>{note.note}</b></span><small>{note.clientIp} · {deviceTypeOptions.find(([kind]) => kind === note.deviceType)?.[1] || "自动图标"} · 更新于 {localTime(note.updatedAt)}</small></span><div class="manage-actions"><button class="edit-button" onclick={() => editNote(note)}>修改</button><button onclick={() => deleteNote(note.clientIp)}>删除</button></div></div>{:else}<div class="empty compact">{noteSearch ? "没有匹配备注" : "暂无客户端备注"}</div>{/each}</div>
                {#if noteTotalPages > 1}<div class="manage-pagination"><button disabled={notePage <= 1} onclick={() => changeManagePage("note", -1)}>上一页</button><span>{notePage} / {noteTotalPages}</span><button disabled={notePage >= noteTotalPages} onclick={() => changeManagePage("note", 1)}>下一页</button></div>{/if}
              {:else}
                <div class="management-load-state"><strong>{notesLoading ? "正在读取原有客户端备注…" : "客户端备注尚未读取"}</strong><span>{notesError || "读取成功后才会显示数量和编辑入口，不会用空列表覆盖旧数据。"}</span>{#if !notesLoading}<button onclick={() => loadNotes()}>重新读取</button>{/if}</div>
              {/if}
            </div>
          </div>
          {/if}
        </div>
      {:else if activeTab === "notifications"}
        <div class="settings-section notification-settings-page">
          <div class="section-heading"><h3>通知设置</h3><p>将持续异常、采集中断和恢复状态发送到 Telegram。</p></div>
          {#if notificationsFailed && !notificationsLoading}<UiState kind="error" title="暂时无法读取通知设置" onRetry={loadNotifications}/>
          {:else if !notifications || notificationsLoading}<UiState kind="loading" title="正在读取通知设置…"/>
          {:else}
          <div class="settings-card compact-settings-card collapsible-settings-card">
            <div class="subsection-heading with-action"><div><h4>通知规则</h4><p>{notifications.settings.enabled ? "自动通知已开启" : "自动通知已关闭"} · 恢复通知{notifications.settings.notifyRecovery ? "开启" : "关闭"} · 重复提醒 {notifications.settings.repeatMinutes || 0} 分钟</p></div><button onclick={() => notificationRulesExpanded = !notificationRulesExpanded}>{notificationRulesExpanded ? "收起" : "编辑规则"}</button></div>
            {#if notificationRulesExpanded}
              <div class="collapsible-settings-body">
                <div class="form-grid notification-rules-grid">
                  <label>自动通知<select bind:value={notifications.settings.enabled}><option value={true}>开启</option><option value={false}>关闭</option></select></label>
                  <label>恢复通知<select bind:value={notifications.settings.notifyRecovery}><option value={true}>发送</option><option value={false}>不发送</option></select></label>
                  <label>重复提醒间隔<input type="number" min="0" max="1440" bind:value={notifications.settings.repeatMinutes} /><small>分钟；0 表示不重复</small></label>
                  <label>采集静默阈值<input type="number" min="5" max="1440" bind:value={notifications.settings.collectionSilenceMinutes} /><small>连续多少分钟未收到日志</small></label>
                  <label>原始失败阈值<input type="number" min="1" max="10000" bind:value={notifications.settings.upstreamFailureThreshold} /><small>最近 15 分钟</small></label>
                  <label>严重慢查询阈值<input type="number" min="1" max="10000" bind:value={notifications.settings.criticalSlowThreshold} /><small>最近 15 分钟</small></label>
                  <label>慢查询阈值<input type="number" min="1" max="100000" bind:value={notifications.settings.warningSlowThreshold} /><small>最近 15 分钟</small></label>
                </div>
                <div class="settings-savebar inline"><span>渠道测试成功后再开启自动通知</span><button class="primary" disabled={saving} onclick={saveNotificationPreferences}>{saving ? "保存中…" : "保存通知规则"}</button></div>
              </div>
            {/if}
            {#if savedConfirmation === "notifications"}<div class="settings-savebar saved"><span>✓ 通知规则已保存并收起</span></div>{/if}
          </div>
          <div class="settings-card compact-settings-card">
            <div class="subsection-heading with-action"><div><h4>Telegram 渠道 <span class="count-badge">{number(notifications.channels?.length)}</span></h4><p>Token 只保存在本机 SQLite；未编辑时隐藏配置内容。</p></div><button class="primary" disabled={(notifications.channels?.length || 0) >= 5} onclick={beginAddChannel}>添加渠道</button></div>
            <div class="notification-channel-list">
              {#each notifications.channels || [] as channel}
                <div class:error={Boolean(channel.lastError)}>
                  <div><b>{channel.name}</b><span>{channel.enabled ? "已启用" : "已停用"} · {channel.chatId} · {channel.botToken}</span><small>{channel.lastError ? `最近错误：${channel.lastError}` : channel.lastTestedAt ? `最近发送 ${localTime(channel.lastTestedAt)}` : "尚未测试"}</small></div>
                  <div class="manage-actions channel-card-actions"><button class:enabled={channel.enabled} class="channel-toggle" onclick={() => toggleChannel(channel)}>{channel.enabled ? "已启用" : "已停用"}</button><button disabled={testingChannelId === channel.id} onclick={() => testChannel(channel.id)}>{testingChannelId === channel.id ? "发送中…" : "测试"}</button><button class="edit-button" onclick={() => editChannel(channel)}>编辑</button></div>
                </div>
              {:else}<div class="empty compact">尚未添加 Telegram 渠道</div>{/each}
            </div>
            {#if channelEditorOpen}
              <div class="channel-editor">
                <div class="subsection-heading"><h4>{editingChannelId ? "编辑 Telegram 渠道" : "添加 Telegram 渠道"}</h4><p>{editingChannelId ? "保存、复制或删除当前渠道。" : "填写后保存；建议先保持停用并发送测试消息。"}</p></div>
                <div class="form-grid telegram-channel-form">
                  <label>渠道名称<input bind:value={channelName} placeholder="家庭 DNS" /></label>
                  <label>Bot Token<input type="password" bind:value={channelToken} placeholder={editingChannelId ? "留空则保持不变" : "123456:ABC..."} /></label>
                  <label>Chat ID<input bind:value={channelChatId} placeholder="-1001234567890" /></label>
                  <label>Telegram API 地址<input bind:value={channelApiBaseUrl} /><small>默认官方地址；需要代理时可填写自建反向代理地址</small></label>
                  <label>渠道状态<select bind:value={channelEnabled}><option value={true}>启用</option><option value={false}>停用</option></select></label>
                </div>
                <div class="button-row channel-editor-actions"><button class="primary" onclick={saveChannel}>保存</button>{#if editingChannelId}<button onclick={() => duplicateChannel(editingChannelId)}>复制</button><button class="danger-button" onclick={() => deleteChannel(editingChannelId)}>删除</button>{/if}<button onclick={() => resetChannelForm()}>取消</button></div>
              </div>
            {/if}
          </div>
          {#if notifications.events?.length}
            <div class="settings-card compact-settings-card">
              <div class="subsection-heading"><h4>最近通知事件</h4><p>用于确认去重、持续和恢复状态。</p></div>
              <div class="notification-event-list">{#each notifications.events as event}<div><b>{event.title}</b><span class:good={event.status === "recovered"}>{event.status === "recovered" ? "已恢复" : "活动中"}</span><small>{event.lastSentAt ? `最近通知 ${localTime(event.lastSentAt)}` : `发现于 ${localTime(event.firstSeenAt)}`}</small></div>{/each}</div>
            </div>
          {/if}
          {/if}
        </div>
      {:else}
        <div class="settings-section system-maintenance-page">
          <div class="section-heading with-action"><div><h3>系统与维护</h3><p>查看运行状态、备份配置并管理日志。</p></div><button class="section-refresh" disabled={refreshingSystem} onclick={() => load(true)} aria-label="刷新系统信息" title="刷新系统信息"><span class:spinning={refreshingSystem}>↻</span></button></div>
          <div class="system-summary-grid system-overview-grid" aria-label="系统运行状态">
            <div><span>当前版本</span><strong>{APP_VERSION}</strong><small>DNS 查询台</small></div>
            <div><span>运行状态</span><strong class="good">{systemStatus?.status === "ok" ? "正常" : "检查中"}</strong><small>{systemStatus?.runtime?.uptimeSeconds ? `已运行 ${Math.floor(systemStatus.runtime.uptimeSeconds / 3600)} 小时` : "—"}</small></div>
            <div><span>日志接收</span><strong class:good={settings.connection.state === "connected"}>{settings.connection.state === "connected" ? "正常" : settings.connection.state === "stale" ? "超时" : "等待"}</strong><small>{localTime(settings.connection.lastIngestAt)}</small></div>
            <div><span>日志总量</span><strong>{number(settings.storage.total)}</strong><small>近期 {number(settings.storage.hot)} · 归档 {number(settings.storage.archived)}</small></div>
            <div><span>归档状态</span><strong class:good={!settings.storage.pending}>{settings.storage.pending ? `${number(settings.storage.pending)} 条等待` : "正常"}</strong><small>{settings.storage.lastArchiveAt ? localTime(settings.storage.lastArchiveAt) : "尚未归档"}</small></div>
            <div><span>后台维护</span><strong class:good={settings.maintenance?.status === "healthy"}>{settings.maintenance?.status === "error" ? "失败" : settings.maintenance?.status === "running" ? "进行中" : "正常"}</strong><small>{settings.maintenance?.lastSuccessAt ? localTime(settings.maintenance.lastSuccessAt) : "等待首次运行"}</small></div>
          </div>
          <div class="settings-card compact-settings-card integrity-section">
            <div class="subsection-heading with-action"><div><h4>数据完整性</h4><p>检查热库、归档、设置库、归属库、临时文件和数据卷空间。</p></div><button disabled={integrityRunning} onclick={() => runIntegrityCheck(false)}>{integrityRunning ? "检查中…" : "运行检查"}</button></div>
            {#if integrityResult?.checks?.length}
              <div class="integrity-check-list">
                {#each integrityResult.checks as item}
                  <div class:error={item.status === "error"} class:warning={item.status === "warning"}><span>{item.label}</span><strong>{item.status === "ok" ? "正常" : item.status === "warning" ? "注意" : "异常"}</strong><small>{item.summary}</small></div>
                {/each}
              </div>
              <div class="integrity-footer"><span>{integrityResult.full ? "完整检查" : "快速检查"} · {integrityResult.durationMs ?? 0} ms</span><button disabled={integrityRunning} onclick={() => runIntegrityCheck(true)}>完整抽查归档</button></div>
            {:else}
              <div class="architecture-note"><strong>尚未检查</strong><p>长期部署后建议首次运行一次，之后在异常关机、磁盘告警或大版本升级后复查。</p></div>
            {/if}
          </div>
          <div class="settings-card compact-settings-card backup-section">
            <div class="subsection-heading"><h4>备份与恢复</h4><p>包含设置、采集与通知 Token、备注和排除规则，不包含 DNS 日志；备份文件应妥善保存。</p></div>
            <div class="backup-grid"><button class="backup-card" onclick={downloadBackup}><b>导出备份</b><span>下载 JSON 配置</span></button><label class="backup-card"><b>恢复备份</b><span>导入 JSON 配置</span><input type="file" accept="application/json,.json" onchange={restore} /></label></div>
            <div class="architecture-note"><strong>数据卷</strong><p>日志与配置保存在 <code>/data</code>，重建容器后仍会保留。</p></div>
          </div>
          <div class="danger-zone compact-danger-zone">
            <h3>日志清理</h3><p>仅删除日志，不影响设置、备注和排除规则。</p>
            <div class="button-row"><button onclick={() => cleanup("older", 7)}>清理 7 天以前</button><button onclick={() => cleanup("older", 30)}>清理 30 天以前</button><button onclick={() => cleanup("older", 90)}>清理 90 天以前</button><button class="danger-button" onclick={() => cleanup("all")}>清空全部日志</button></div>
          </div>
        </div>
      {/if}
      {/key}
    </div>
  {:else}
    <div class="error-state settings-load-error">
      <strong>设置暂时无法读取</strong>
      <span>页面不会再无限等待；请确认容器健康后重试。</span>
      <button class="primary" onclick={() => load(false)}>重新读取</button>
    </div>
  {/if}
</section>

{#if analysisHelpOpen}
  <div class="modal-backdrop" role="presentation" onclick={(event) => event.target === event.currentTarget && closeAnalysisHelp()}>
    <div class="modal analysis-help-modal" role="dialog" aria-modal="true" aria-label="分析口径说明">
      <header><div><span class="eyebrow blue">分析与规则</span><h2>分析口径</h2></div><button class="close" onclick={closeAnalysisHelp}>×</button></header>
      <div class="analysis-help-body">
        <p>概览、维护和日志使用相同的响应时间与事件判断标准。</p>
        <div class="analysis-rule-grid">
          <div class="normal"><span>常规响应</span><strong>&lt; 100 ms</strong></div>
          <div class="observe"><span>延迟观察</span><strong>100–500 ms</strong></div>
          <div class="warning"><span>慢查询</span><strong>500–2000 ms</strong></div>
          <div class="critical"><span>严重慢查询</span><strong>≥ 2000 ms</strong></div>
          <div class="current"><span>当前判断</span><strong>滚动 15 分钟</strong></div>
          <div class="recovered"><span>事件结束</span><strong>成功响应确认恢复；10 分钟未再出现则标记停止出现</strong></div>
        </div>
      </div>
    </div>
  </div>
{/if}
