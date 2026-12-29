<script lang="ts">
  import ServiceLabel from "./ui/ServiceLabel.svelte";
  import PageHeading from "./ui/PageHeading.svelte";
  import UiState from "./ui/UiState.svelte";
  import { onMount } from "svelte";
  import BehaviorVisual from "./BehaviorVisual.svelte";
  import ServiceIcon from "./ui/ServiceIcon.svelte";
  import RecognitionBasis from "./RecognitionBasis.svelte";
  import DqiAttribution from "./DqiAttribution.svelte";
  import DeviceGlyph from "./DeviceGlyph.svelte";
  import AppCandidateEvidence from "./AppCandidateEvidence.svelte";
  import {inferredDeviceType} from "../lib/device-type-display";

  import { api, localTime, number } from "../lib/api";
  import { clientLabel, displayDomain } from "../lib/privacy";
  import { filterBehaviorClients, nextBehaviorSummaryFilter, type BehaviorViewState } from "../lib/behavior-state";
  import { consumeLayerHistory, pushLayerHistory, readNavigationState, requestLayerBack } from "../lib/navigation";

  let {
    privacy = false,
    refreshToken = 0,
    onOpenLogs,
    onOpenSettings,
    initialState = { search: "", summaryFilter: "all", selectedWindow: "24h", scrollY: 0 },
    onStateChange = () => undefined
  }: {
    privacy?: boolean;
    refreshToken?: number;
    onOpenLogs: (filters?: Record<string, unknown>) => void;
    onOpenSettings: (tab?: string) => void;
    initialState?: BehaviorViewState;
    onStateChange?: (next: Partial<BehaviorViewState>) => void;
  } = $props();
  let data: any = $state(null);
  let loading = $state(true);
  let refreshing = $state(false);
  let exportingDqi = $state(false);
  let exportError = $state("");
  let error = $state("");
  let selected: any = $state(null);
  let summaryFilter = $state("all");
  let search = $state("");
  let selectedWindow = $state("24h");
  type DetailTab = "overview" | "services" | "domains" | "anomalies" | "guardian" | "dns";
  let detailTab: DetailTab = $state("overview");
  let expandedServiceSamples = $state<Record<string, boolean>>({});
  let expandedGuardianSignals = $state<Record<string, boolean>>({});
  let expandedNewDomainGroups = $state<Record<string, boolean>>({});
  let guardianEvidence: HTMLElement | undefined = $state();
  let detailModal: HTMLDivElement | undefined = $state();
  let detailScroll: HTMLDivElement | undefined = $state();
  let returnFocus: HTMLButtonElement | undefined;
  let pendingScrollRestore = 0;
  let controller: AbortController | null = null;
  let requestId = 0;
  let appliedRefreshToken = -1;
  const behaviorWindows = [
    ["6h", "6 小时"],
    ["24h", "24 小时"],
    ["3d", "3 天"],
    ["7d", "7 天"]
  ];
  const behaviorWindowKeys = new Set(behaviorWindows.map((item) => item[0]));
  const detailTabs: Array<[DetailTab, string]> = [
    ["overview", "概览"],
    ["services", "网站与服务"],
    ["domains", "新域名"],
    ["anomalies", "异常"],
    ["guardian", "儿童守护"],
    ["dns", "DNS 指标"]
  ];

  const statusMeta: Record<string, { label: string; tone: string }> = {
    stable: { label: "稳定", tone: "stable" },
    observe: { label: "需观察", tone: "observe" },
    anomalous: { label: "异常", tone: "anomalous" },
    high: { label: "高偏移", tone: "high" },
    learning: { label: "学习中", tone: "learning" }
  };
  const summaryGlyphs: Record<string,string> = {stable:"✓",observe:"⌕",anomalous:"!",high:"↑",learning:"◇"};
  const adsTrackingRoles = new Set(["advertising", "analytics", "telemetry"]);
  const summaryFilterLabel = $derived(summaryFilter === "all" ? "" : summaryFilter === "guardian" ? "儿童守护" : statusMeta[summaryFilter]?.label || "");
  const visibleClients = $derived(filterBehaviorClients(data?.clients || [], summaryFilter, search));
  const filtersActive = $derived(summaryFilter !== "all" || Boolean(search.trim()));

  const percent = (value: unknown, digits = 1) => `${(Number(value || 0) * 100).toFixed(digits)}%`;
  const points = (value: unknown) => {
    const raw = Number(value || 0) * 100;
    const amount = Math.abs(raw) < 0.05 ? 0 : raw;
    return `${amount > 0 ? "+" : ""}${amount.toFixed(1)}pp`;
  };
  const ratio = (value: unknown) => Number(value || 0) > 0 ? `${Number(value).toFixed(1)}×` : "—";
  const mainServices = (client: any) => (client.serviceGroups?.online || client.services || [])
    .filter((item: any) => item.actual > 0 && item.known && !item.infrastructure && (item.source !== "learned" || item.confidence === "high"))
    .slice(0, 2)
    .map((item: any) => item.service)
    .join(" · ");
  const newDomainGroups = (client: any) => ({
    recognized: (client.newDomains || []).filter((item: any) => item.actual > 0 && item.known && !item.infrastructure && !adsTrackingRoles.has(item.role)),
    infrastructure: (client.newDomains || []).filter((item: any) => item.actual > 0 && item.infrastructure && !adsTrackingRoles.has(item.role)),
    adsTracking: (client.newDomains || []).filter((item: any) => item.actual > 0 && adsTrackingRoles.has(item.role)),
    policyBlocked: (client.newDomains || []).filter((item: any) => item.actual === 0 && item.blocked > 0),
    unknown: (client.newDomains || []).filter((item: any) => item.actual > 0 && !item.known)
  });
  const semanticServiceSections = (client: any) => {
    const legacy = client.services || [];
    const groups = client.serviceGroups || {
      online: legacy.filter((item: any) => item.actual > 0 && item.known && !item.infrastructure && !adsTrackingRoles.has(item.role)),
      infrastructure: legacy.filter((item: any) => item.actual > 0 && item.infrastructure && !adsTrackingRoles.has(item.role)),
      adsTracking: legacy.filter((item: any) => item.actual > 0 && adsTrackingRoles.has(item.role)),
      policyBlocked: legacy.filter((item: any) => item.blocked > 0),
      unknown: legacy.filter((item: any) => item.actual > 0 && !item.known)
    };
    return [
      { key: "online", label: "网站与在线服务", description: "按实际解析量归纳用户可识别的应用与网站；代表域名可进入同一窗口的原始日志。", items: groups.online || [] },
      { key: "infrastructure", label: "系统与网络基础设施", description: "设备服务、更新、连接检测、NTP、局域网发现和反向 DNS 等后台活动，不作为主要网站或普通新域名偏移。", items: groups.infrastructure || [] },
      { key: "adsTracking", label: "广告与追踪", description: "广告、统计和遥测单独展示；分类用于解释后台请求，不自动表示恶意。", items: groups.adsTracking || [] },
      { key: "policyBlocked", label: "策略拦截", description: `当前窗口 TDNS / DNS 策略共阻止 ${number(client.current.blocked)} 次请求。下列仅为代表项；现有日志没有稳定的拦截原因字段，因此不猜测广告、恶意或规则名称。`, items: groups.policyBlocked || [] },
      { key: "unknown", label: "未识别域名", description: "这些域名存在实际解析，但暂时无法归属到稳定服务；未知不等于风险。", items: groups.unknown || [] }
    ].filter((group) => group.items.length || (group.key === "policyBlocked" && Number(client.current.blocked || 0) > 0));
  };
  const behaviorNewDomainRate = (client: any) => client.current.behaviorActualNewDomainRate ?? client.current.actualNewDomainRate;
  const behaviorNewDomains = (client: any) => client.current.behaviorActualNewDomains ?? client.current.actualNewDomains;
  const behaviorUniqueDomains = (client: any) => client.current.behaviorActualUniqueDomains ?? client.current.actualUniqueDomains;
  const behaviorNewDomainNumerator = (client: any) => client.current.behaviorNewDomainRateNumerator ?? behaviorNewDomains(client);
  const behaviorNewDomainDenominator = (client: any) => client.current.behaviorNewDomainRateDenominator ?? behaviorUniqueDomains(client);
  const outsideRange = (guardian: any) => {
    if (!guardian?.firstOutsideScheduleActualAt || !guardian?.lastOutsideScheduleActualAt) return "";
    const format = (value: string) => new Date(value).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
    return `${format(guardian.firstOutsideScheduleActualAt)}–${format(guardian.lastOutsideScheduleActualAt)}`;
  };
  const serviceKind = (service: any) => service.source === "learned"
    ? "本机学习 · 可能关联"
    : service.source === "dqi_candidate"
      ? "DQI 动态库自动识别"
      : service.infrastructure ? "基础设施" : service.known ? "已识别服务" : "未识别";
  const readableService = (service: any) => privacy ? "已隐藏服务" : service.source === "learned"
    ? `可能关联 ${service.associationService || service.vendor || String(service.service || "").replace(/ 相关服务$/, "")}`
    : service.service;
  const serviceMeta = (service: any) => [
    service.roleLabel || service.categoryLabel,
    privacy ? null : service.vendor,
    serviceKind(service)
  ].filter(Boolean).join(" · ");
  const serviceSampleKey = (group: string, service: any, index: number) => `${group}:${service.serviceId || service.service}:${index}`;
  const guardianSignalKey = (signal: any, index: number) => `${signal.category || signal.label}:${index}`;
  function resetDetailDisclosures() {
    detailTab = "overview";
    expandedServiceSamples = {};
    expandedGuardianSignals = {};
    expandedNewDomainGroups = {};
  }
  function showGuardianEvidence() {
    detailTab = "anomalies";
    requestAnimationFrame(() => guardianEvidence?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }
  function selectDetailTab(tab: DetailTab) {
    detailTab = tab;
    requestAnimationFrame(() => detailScroll?.scrollTo({ top: 0, behavior: "auto" }));
  }
  function toggleServiceSamples(key: string) {
    expandedServiceSamples = { ...expandedServiceSamples, [key]: !expandedServiceSamples[key] };
  }
  function toggleGuardianSignal(key: string) {
    expandedGuardianSignals = { ...expandedGuardianSignals, [key]: !expandedGuardianSignals[key] };
  }
  function toggleNewDomainGroup(key: string) {
    expandedNewDomainGroups = { ...expandedNewDomainGroups, [key]: !expandedNewDomainGroups[key] };
  }
  function toggleSummaryFilter(filter: string) {
    summaryFilter = nextBehaviorSummaryFilter(summaryFilter, filter);
    onStateChange({ summaryFilter });
  }
  function clearSummaryFilter() {
    summaryFilter = "all";
    onStateChange({ summaryFilter });
  }
  function updateSearch(value: string) {
    search = value;
    onStateChange({ search });
  }

  async function exportDqiBuckets() {
    if (exportingDqi) return;
    exportingDqi = true;
    exportError = "";
    try {
      const response = await fetch("/api/behavior/dqi-export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ windowDays: 7, bucketMinutes: 5 })
      });
      if (!response.ok) {
        let message = "";
        try {
          const detail = await response.json();
          message = detail.error || detail.code || "";
        } catch {}
        throw new Error(message || "本地行为数据导出失败");
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "dqi-device-behavior-7d.csv";
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (cause: any) {
      exportError = cause?.message || "本地行为数据导出失败";
    } finally {
      exportingDqi = false;
    }
  }


  async function load(force = false) {
    const id = ++requestId;
    controller?.abort();
    controller = new AbortController();
    if (data) refreshing = true;
    else loading = true;
    error = "";
    try {
      const params = new URLSearchParams({ window: selectedWindow });
      if (force) params.set("refresh", "1");
      const next = await api<any>(`/api/behavior?${params}`, undefined, controller.signal);
      if (id === requestId) {
        data = next;
        if (selected) {
          const nextSelected = next.clients?.find((item: any) => item.clientIp === selected.clientIp);
          if (nextSelected) selected = nextSelected;
          else {
            consumeLayerHistory("behavior-detail");
            finishDetailClose(false);
          }
        }
        if (pendingScrollRestore > 0) {
          const scrollY = pendingScrollRestore;
          pendingScrollRestore = 0;
          onStateChange({ scrollY: 0 });
          requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: "auto" }));
        }
      }
    } catch (cause: any) {
      if (cause.name !== "AbortError" && id === requestId) error = cause.message;
    } finally {
      if (id === requestId) {
        loading = false;
        refreshing = false;
      }
    }
  }

  function chooseWindow(value: string) {
    if (!behaviorWindowKeys.has(value) || value === selectedWindow) return;
    selectedWindow = value;
    localStorage.setItem("dns-query-behavior-window", value);
    onStateChange({ selectedWindow: value });
    void load();
  }

  function openDetail(client: any, trigger?: HTMLButtonElement) {
    resetDetailDisclosures();
    returnFocus = trigger;
    selected = client;
    pushLayerHistory("behavior", "behavior-detail");
    requestAnimationFrame(() => detailModal?.focus());
  }
  function finishDetailClose(restoreFocus = true) {
    selected = null;
    resetDetailDisclosures();
    const trigger = returnFocus;
    returnFocus = undefined;
    if (restoreFocus) requestAnimationFrame(() => trigger?.focus());
  }
  function closeDetail() {
    if (!requestLayerBack("behavior-detail")) finishDetailClose();
  }
  function openLogs(extra: Record<string, unknown> = {}) {
    if (!selected) return;
    const client = selected;
    onStateChange({ scrollY: window.scrollY });
    selected = null;
    returnFocus = undefined;
    resetDetailDisclosures();
    onOpenLogs({
      clientIp: client.clientIp,
      from: data?.range?.currentStart,
      to: data?.range?.currentEnd,
      ...extra
    });
  }
  function handlePopstate(event: PopStateEvent) {
    if (readNavigationState(event.state)?.layer !== "behavior-detail") finishDetailClose();
  }
  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Escape" && selected) {
      event.preventDefault();
      closeDetail();
    }
  }

  onMount(() => {
    summaryFilter = initialState.summaryFilter || "all";
    search = initialState.search || "";
    selectedWindow = initialState.selectedWindow || "24h";
    pendingScrollRestore = Math.max(0, Number(initialState.scrollY || 0));
    const savedWindow = localStorage.getItem("dns-query-behavior-window");
    if (savedWindow && behaviorWindowKeys.has(savedWindow)) selectedWindow = savedWindow;
    void load();
    window.addEventListener("popstate", handlePopstate);
    window.addEventListener("keydown", handleKeydown);
    return () => {
      controller?.abort();
      window.removeEventListener("popstate", handlePopstate);
      window.removeEventListener("keydown", handleKeydown);
    };
  });
  $effect(() => {
    if (refreshToken !== appliedRefreshToken) {
      const initial = appliedRefreshToken < 0;
      appliedRefreshToken = refreshToken;
      if (!initial) void load(true);
    }
  });
  $effect(() => {
    document.body.classList.toggle("behavior-detail-open", Boolean(selected));
    return () => document.body.classList.remove("behavior-detail-open");
  });
</script>

<section class="page behavior-page">
  <PageHeading title="设备行为" eyebrow="BEHAVIOR" description="从服务、基础设施和历史变化理解设备，DNS 关联不等于访问内容。"/>
  {#if loading}
    <div class="loading-state">正在按设备建立行为画像…</div>
  {:else if error}
    <div class="error-state"><strong>行为分析加载失败</strong><span>{error}</span><button onclick={() => load(true)}>重试</button></div>
  {:else if data?.disabled}
    <div class="empty-state behavior-disabled"><strong>行为分析已关闭</strong><span>开启后才会按需计算设备自己的历史基线。</span><button class="primary" onclick={() => onOpenSettings("analysis")}>前往分析设置</button></div>
  {:else if data}
    <div class:refreshing class="behavior-content">
      <section class="behavior-summary-card">
        <div class="behavior-summary-heading">
          <div><h2>设备行为状态</h2><p>{data.range.comparisonLabel}</p></div>
          <div class="behavior-summary-actions">
            <div class="behavior-window-selector" role="group" aria-label="设备行为时间范围">
              {#each behaviorWindows as item}
                <button class:active={selectedWindow === item[0]} aria-pressed={selectedWindow === item[0]} onclick={() => chooseWindow(item[0])}>{item[1]}</button>
              {/each}
            </div>
            <button class="behavior-settings-link" onclick={() => onOpenSettings("analysis")}>行为设置</button>
            {#if data.dqiExportAvailable && !privacy}
              <button class="behavior-settings-link" onclick={exportDqiBuckets} disabled={exportingDqi} aria-label="导出本地 DQI 设备行为数据">{exportingDqi ? "正在导出…" : "导出 DQI 行为数据"}</button>
            {/if}
          </div>
        </div>
        {#if data.dqiExportAvailable && !privacy}<p class="behavior-export-note">仅本地导出：设备标识为 HMAC 伪名，不包含原始 IP/MAC；CSV 含时间桶、域名和查询量，请勿上传或分享。</p>{/if}
        {#if exportError}<p class="behavior-export-error" role="alert">{exportError}</p>{/if}
        <div class="behavior-summary-grid">
          {#each ["stable", "observe", "anomalous", "high", "learning"] as key}
            <button class:active={summaryFilter === key} class={statusMeta[key].tone} aria-pressed={summaryFilter === key} onclick={() => toggleSummaryFilter(key)} title={`筛选${statusMeta[key].label}设备，当前 ${number(data.summary[key])} 台`}>
              <span class="behavior-summary-name"><i class="behavior-summary-glyph" aria-hidden="true">{summaryGlyphs[key]}</i>{statusMeta[key].label}</span><strong>{number(data.summary[key])}</strong>
              <span class="behavior-filter-meter" aria-hidden="true"><i style={`width:${Math.min(100,Math.max(0,(Number(data.summary[key])||0)/Math.max(1,Number(data.clients.length))*100))}%`}></i></span>
              <small>占设备 {((Number(data.summary[key])||0)/Math.max(1,Number(data.clients.length))*100).toFixed(0)}%</small>
            </button>
          {/each}
          <button class:active={summaryFilter === "guardian"} class="guardian" aria-pressed={summaryFilter === "guardian"} onclick={() => toggleSummaryFilter("guardian")} title="筛选已启用儿童守护的设备">
            <span class="behavior-summary-name"><i class="behavior-summary-glyph" aria-hidden="true">♧</i>儿童守护</span><strong>{number(data.summary.guardianAttention)}<small> / {number(data.summary.guardianDevices)}</small></strong>
            <span class="behavior-filter-meter" aria-hidden="true"><i style={`width:${Math.min(100,Math.max(0,Number(data.summary.guardianAttention||0)/Math.max(1,Number(data.summary.guardianDevices))*100))}%`}></i></span>
            <small>需关注 / 已启用</small>
          </button>
        </div>
        <div class="behavior-coverage-note">
          <strong>实际解析可解释覆盖 {percent(data.coverage.actualCoverage)}</strong>
          {#if data.coverage.dqiCandidateActual > 0 && data.coverage.learnedActual > 0}
            <span>内置情报 + DQI 动态库贡献 {percent(data.coverage.dqiCandidateCoverage)} + 本机学习贡献 {percent(data.coverage.learnedActualCoverage)} · {number(data.intelligence.learnedEntries)} 条本机关联</span>
          {:else if data.coverage.dqiCandidateActual > 0}
            <span>内置情报 + DQI 动态库贡献 {percent(data.coverage.dqiCandidateCoverage)} · {number(data.intelligence.learnedEntries)} 条本机关联</span>
          {:else if data.coverage.learnedActual > 0}
            <span>内置情报 + 本机学习贡献 {percent(data.coverage.learnedActualCoverage)} · {number(data.intelligence.learnedEntries)} 条本机关联</span>
          {:else}
            <span>内置情报 + 本机学习 · {number(data.intelligence.learnedEntries)} 条本机关联</span>
          {/if}
        </div>
        <details class="behavior-evidence-note behavior-readmore"><summary>查看统计口径与判断限制</summary><p>DNS 日志只能证明设备查询过相关服务，不能证明已打开网页或浏览了具体内容。{data.notes.evidence}；{data.notes.risk}</p></details>
      </section>

      <section class="behavior-list-card">
        <header>
          <div><h3>客户端行为</h3><p>点击设备查看详情 · 数据按需计算并缓存 {data.performance.cacheSeconds} 秒</p><span class:active={filtersActive} class="behavior-result-count" role="status" aria-live="polite">{#if filtersActive}当前 {number(visibleClients.length)} / 总 {number(data.clients.length)} 台设备{:else}共 {number(data.clients.length)} 台设备{/if}</span>{#if summaryFilterLabel}<span class="behavior-filter-state">当前筛选：{summaryFilterLabel}<button onclick={clearSummaryFilter}>清除筛选</button></span>{/if}</div>
          <div class="behavior-list-search"><input type="search" value={search} oninput={(event) => updateSearch(event.currentTarget.value)} placeholder="搜索 IP、备注、服务或域名" aria-label="搜索客户端行为" />{#if search}<button onclick={() => updateSearch("")} aria-label="清空搜索" title="清空搜索">×</button>{/if}</div>
        </header>
        <div class="behavior-table" role="table" aria-label="客户端行为分析">
          <div class="behavior-table-head" role="row">
            <span>客户端</span><span>状态</span><span>实际活动变化</span><span>实际新域名</span><span>失败偏移</span><span>NXDOMAIN</span><span>缓存命中</span>
          </div>
          {#each visibleClients as item}
            <button class="behavior-row" class:guardian-attention={item.guardian.attention} class:selected={selected?.clientIp === item.clientIp} aria-selected={selected?.clientIp === item.clientIp} onclick={(event) => openDetail(item, event.currentTarget)} role="row">
              <span class="behavior-client"><span class="behavior-client-device-icon" title={inferredDeviceType(item)}><DeviceGlyph kind={inferredDeviceType(item)} /></span><span class="behavior-client-identity"><strong>{clientLabel(item, privacy)}</strong><small>{item.guardianEnabled ? item.guardian.attention ? "儿童守护 · 有关注项" : "儿童守护 · 未见关注项" : mainServices(item) ? privacy ? "主要服务：已隐藏" : `主要：${mainServices(item)}` : `${number(item.current.total)} 次查询`}</small></span></span>
              <span><i class={`behavior-status ${statusMeta[item.status].tone}`}>{statusMeta[item.status].label}</i><small>{item.score === null ? "样本不足" : `偏移 ${item.score}`}</small></span>
              <span><strong>{ratio(item.changes.volumeRatio)}</strong><small>历史可比日均 {number(Math.round(Number(item.baseline.dailyActualQueries || 0) * 10) / 10)}</small></span>
              <span><strong>{percent(behaviorNewDomainRate(item))}</strong><small>实际新 / 实际唯一 {number(behaviorNewDomainNumerator(item))} / {number(behaviorNewDomainDenominator(item))}</small></span>
              <span><strong class:attention={item.changes.failureDelta >= .01}>{points(item.changes.failureDelta)}</strong><small>当前 {percent(item.current.failureRate)}</small></span>
              <span><strong class:attention={item.changes.nxDomainDelta >= .03}>{points(item.changes.nxDomainDelta)}</strong><small>当前 {percent(item.current.nxDomainRate)}</small></span>
              <span><strong>{item.current.cacheHitRate === null ? "—" : percent(item.current.cacheHitRate)}</strong><small>画像指标</small></span>
            </button>
          {:else}
            <div class="empty compact">没有符合当前条件的设备</div>
          {/each}
        </div>
      </section>
    </div>
  {/if}
</section>

{#if selected}
  <div class="modal-backdrop behavior-detail-layer" role="presentation" onclick={(event) => event.target === event.currentTarget && closeDetail()}>
    <div bind:this={detailModal} class="modal behavior-detail-modal behavior-detail-inspector" role="dialog" aria-modal="true" aria-label="客户端行为详情" tabindex="-1">
      <header class="behavior-inspector-header">
        <div class="behavior-detail-identity">
          <span class="eyebrow">设备行为详情</span>
          <h2 title={privacy ? "已隐藏" : selected.note || selected.clientIp}><span class="behavior-detail-device-icon"><DeviceGlyph kind={inferredDeviceType(selected)} /></span>{privacy ? clientLabel(selected, true) : selected.note || selected.clientIp}</h2>
          <p><span>{clientLabel({ clientIp: selected.clientIp }, privacy)}</span><span>{selected.guardianEnabled ? "儿童守护已启用" : "未启用儿童守护"}</span><span>分析范围 {data.range.label}</span></p>
          <div class="behavior-inspector-status"><i class={`behavior-status ${statusMeta[selected.status].tone}`}>{statusMeta[selected.status].label}</i><span>{selected.score === null ? "基线数据不足" : `偏移分 ${selected.score}`}</span>{#if selected.score !== null}<span>稳定度 {selected.stability}</span>{/if}</div>
        </div>
        <button class="behavior-inspector-close" onclick={closeDetail} aria-label="关闭">×</button>
      </header>
      <div class="behavior-detail-tabs" role="tablist" aria-label="详情分类">
        {#each detailTabs as tab}
          <button id={`behavior-tab-${tab[0]}`} role="tab" aria-selected={detailTab === tab[0]} aria-controls="behavior-detail-panel" class:active={detailTab === tab[0]} onclick={() => selectDetailTab(tab[0])}>{tab[1]}</button>
        {/each}
      </div>
      <div bind:this={detailScroll} id="behavior-detail-panel" class="behavior-detail-scroll" role="tabpanel" aria-labelledby={`behavior-tab-${detailTab}`}>
        {#if detailTab === "overview"}
          {#key selected.clientIp+data.range.key+data.generatedAt}<BehaviorVisual client={selected} {privacy} windowLabel={data.range.label} comparisonLabel={data.range.comparisonLabel} onOpenLogs={(domain,extra={})=>openLogs({...extra,...(domain?{domain}:{})})} onServices={()=>selectDetailTab("services")} onAnomalies={()=>selectDetailTab("anomalies")} />{/key}
          {#if selected.appCandidateEvidence?.apps?.length}
            <section class="behavior-app-overview">
              <span><strong>App 候选关联：{number(selected.appCandidateEvidence.apps.length)} 个</strong><small>基于有界 DNS 代表样本，非 App 实际使用次数</small></span>
              <button onclick={()=>selectDetailTab("services")}>查看域名证据</button>
            </section>
          {/if}
          {#if selected.guardianEnabled}
            <section class:attention={selected.guardian.attention} class="guardian-detail guardian-overview">
              <header><div><h3>儿童守护摘要</h3><p>允许时段 {selected.guardian.allowedStart}–{selected.guardian.allowedEnd}</p></div><strong class:risk={selected.guardian.actualRiskRequests > 0} class:blocked-risk={selected.guardian.actualRiskRequests === 0 && selected.guardian.blockedRiskRequests > 0}>{selected.guardian.summary.headline}</strong></header>
              <div class="guardian-overview-kpis"><span><small>时段外实际活动</small><b>{number(selected.guardian.outsideScheduleActual)}</b></span><span class:risk={selected.guardian.actualRiskRequests > 0}><small>实际风险请求</small><b>{number(selected.guardian.actualRiskRequests)}</b></span><span class:blocked-risk={selected.guardian.blockedRiskRequests > 0}><small>已拦截风险请求</small><b>{number(selected.guardian.blockedRiskRequests)}</b></span></div>
              <p>{selected.guardian.summary.conclusion}</p>
              <button class="guardian-overview-link" onclick={showGuardianEvidence}>查看判断依据与完整证据</button>
            </section>
          {/if}
        {:else if detailTab === "services"}
          {#if selected.appCandidateEvidence}
            <AppCandidateEvidence evidence={selected.appCandidateEvidence} {privacy} onOpenLogs={(domain)=>openLogs({domain})}/>
          {/if}
          {#each semanticServiceSections(selected) as group}
            <section class={`behavior-service-section behavior-semantic-section ${group.key}`}>
              <h3>{group.label}</h3><p>{group.description}</p>
              <div class="behavior-service-list">
                {#each group.items as service, serviceIndex}
                  {@const sampleKey = serviceSampleKey(group.key, service, serviceIndex)}
                  {@const serviceSamples = service.samples || []}
                  <div class:blocked-only={service.actual === 0 && service.blocked > 0} class:learned={service.source === "learned"} class="behavior-service-entry">
                    <div class="behavior-service-summary"><ServiceIcon {service} {privacy}/><span><strong>{readableService(service)}{#if service.source === "learned"}<i class="behavior-learned-badge">本机学习</i>{:else if service.source === "dqi_candidate"}<i class="behavior-learned-badge behavior-dqi-badge">DQI</i>{/if}</strong><small>{serviceMeta(service)}{service.actual === 0 && service.blocked > 0 ? " · 仅拦截" : ""} · {number(service.domains)} 个域名{service.newDomains ? ` · ${number(service.newDomains)} 个新域名` : ""}</small></span><span class="behavior-service-counts"><b>{group.key === "policyBlocked" ? `策略拦截 ${number(service.blocked)} 次` : `实际解析 ${number(service.actual)} 次`}</b><small>请求 {number(service.count)} · 实际 {number(service.actual)} · 拦截 {number(service.blocked)}</small></span></div>
                    <RecognitionBasis samples={service.samples||[]} descriptor={service} {privacy} onOpenLogs={(domain)=>openLogs({domain})} />
                    {#if serviceSamples.length}<div class="behavior-service-samples"><small>代表域名</small>{#each serviceSamples.slice(0, expandedServiceSamples[sampleKey] ? serviceSamples.length : 3) as sample}<button onclick={() => openLogs({ domain: sample.domain })} title="查看该域名日志"><ServiceLabel descriptor={sample.serviceDisplay} {privacy}/>{displayDomain(sample.domain, privacy)} · {group.key === "policyBlocked" ? `拦截 ${number(sample.blocked)}` : `实际 ${number(sample.actual)}`} / 请求 {number(sample.count)}<DqiAttribution dqi={sample.dqi} descriptor={service} {privacy} /></button>{/each}{#if serviceSamples.length > 3}<button class="behavior-expand-button" onclick={() => toggleServiceSamples(sampleKey)} aria-expanded={Boolean(expandedServiceSamples[sampleKey])}>{expandedServiceSamples[sampleKey] ? "收起" : `展开 +${number(serviceSamples.length - 3)} 个`}</button>{/if}</div>{/if}
                  </div>
                {:else}<div class="empty compact">当前窗口没有可展示的代表项</div>{/each}
              </div>
            </section>
          {/each}
        {:else if detailTab === "domains"}
          <section class="behavior-service-section behavior-new-domains-tab">
            <h3>当前窗口新出现域名</h3>
            <p>当前窗口共 {number(selected.current.newDomains)} 个新域名{selected.newDomains.length < selected.current.newDomains ? `，正在展示查询量最高的 ${number(selected.newDomains.length)} 个` : ""}。用于偏移判断的是 {number(behaviorNewDomains(selected))} 个非基础设施实际新域名；基础设施、广告追踪、策略拦截与未识别项分开解释，未知不代表风险。</p>
            {#if selected.interpretation.newDomainAttention}<div class="behavior-attention-new-domains behavior-new-domain-attention"><div class="behavior-attention-total"><small>新出现域名总量</small><b>{number(selected.interpretation.newDomainAttention.total)}</b></div><div class="behavior-attention-breakdown"><small>访问结果（互斥）</small><span><b>实际解析 {number(selected.interpretation.newDomainAttention.actual)}</b><b>仅策略拦截 {number(selected.interpretation.newDomainAttention.blockedOnly)}</b>{#if selected.interpretation.newDomainAttention.remainder > 0}<b>其他 {number(selected.interpretation.newDomainAttention.remainder)}</b>{/if}</span></div><div class="behavior-attention-sources"><small>来源解释 · 补充维度（不与访问结果相加）</small><span>实际解析中基础设施 {number(selected.interpretation.newDomainAttention.infrastructureActual)} · 当前展示 {number(selected.interpretation.newDomainAttention.displayed)} 条 · 展示中未识别 {number(selected.interpretation.newDomainAttention.displayedUnknown)}</span></div></div>{:else if selected.interpretation.attentionMetrics?.length}<div class="behavior-attention-metrics">{#each selected.interpretation.attentionMetrics as metric}<span><small>{metric.label}</small><b>{number(metric.value)}</b></span>{/each}</div>{:else}<div class="empty compact">当前没有需要单独提示的项目</div>{/if}
            {#if selected.newDomains.length}
              {@const newDomainSummary = selected.newDomainSummary}
              {#if newDomainSummary?.displayed}<div class="behavior-new-domain-summary" aria-label="新域名来源摘要"><strong>来源摘要</strong><span>展示的 {number(newDomainSummary.displayed)} 条中：{number(newDomainSummary.known)} 条归属 {number(newDomainSummary.knownServiceCount)} 个已知服务 · {number(newDomainSummary.infrastructure)} 条基础设施 · {number(newDomainSummary.unknown)} 条未识别{newDomainSummary.blockedOnly ? ` · ${number(newDomainSummary.blockedOnly)} 条仅拦截` : ""}</span></div>{/if}
              {@const groups = newDomainGroups(selected)}
              {#each [{ key: "recognized", label: "已识别服务", items: groups.recognized }, { key: "infrastructure", label: "系统与网络基础设施", items: groups.infrastructure }, { key: "adsTracking", label: "广告与追踪", items: groups.adsTracking }, { key: "policyBlocked", label: "仅策略拦截", items: groups.policyBlocked }, { key: "unknown", label: "未识别域名", items: groups.unknown }] as group}
                {#if group.items.length}<div class={`behavior-domain-group ${group.key}`}><h4>{group.label}<span>{number(group.items.length)}</span></h4><div class="behavior-domain-list">{#each group.items.slice(0, expandedNewDomainGroups[group.key] ? group.items.length : 4) as domain}<button class:blocked-only={domain.actual === 0 && domain.blocked > 0} class:learned={domain.source === "learned"} onclick={() => openLogs({ domain: domain.domain })}><span><strong>{displayDomain(domain.domain, privacy)}</strong><small>{group.key === "unknown" ? "未识别 · 中性" : readableService(domain)}{domain.source === "learned" ? " · 本机学习" : ""}{domain.actual === 0 && domain.blocked > 0 ? " · 仅拦截" : ""} · {displayDomain(domain.root, privacy)} · 首次 {localTime(domain.firstSeenAt)}</small><DqiAttribution dqi={domain.dqi} descriptor={domain} {privacy} /></span><span class="behavior-domain-counts"><b>实际 {number(domain.actual)}</b><small>请求 {number(domain.count)} · 拦截 {number(domain.blocked)}</small></span></button>{/each}</div>{#if group.items.length > 4}<button class="behavior-domain-expand" onclick={() => toggleNewDomainGroup(group.key)} aria-expanded={Boolean(expandedNewDomainGroups[group.key])}>{expandedNewDomainGroups[group.key] ? "收起" : `展开 ${number(group.items.length - 4)} 条`}</button>{/if}</div>{/if}
              {/each}
            {:else}<div class="empty compact">当前时间范围内未发现新的非基础设施实际解析域名</div>{/if}
          </section>
        {:else if detailTab === "anomalies"}
          <section class="behavior-anomaly-section">
            <h3>判断依据与偏移分</h3><p>这里解释设备为何被判定为偏移或值得关注；分项沿用现有行为分析口径。</p>
            {#if selected.reasons.length}<ul class="behavior-reason-list">{#each selected.reasons as reason}<li>{reason}<RecognitionBasis samples={[]} descriptor={{service:'原行为偏移规则',source:'builtin',known:true}} {privacy}/></li>{/each}</ul>{:else}<div class="empty compact">当前没有形成偏移原因</div>{/if}
            {#if selected.scoreBreakdown}<div class="behavior-score-breakdown" aria-label="偏移分构成"><span><small>查询量</small><b>+{number(selected.scoreBreakdown.volume)}</b></span><span><small>新域名</small><b>+{number(selected.scoreBreakdown.newDomains)}</b></span><span><small>失败</small><b>+{number(selected.scoreBreakdown.failures)}</b></span><span><small>NXDOMAIN</small><b>+{number(selected.scoreBreakdown.nxdomain)}</b></span><span><small>慢查询</small><b>+{number(selected.scoreBreakdown.slow)}</b></span></div>{:else}<div class="behavior-baseline-note">基线数据不足，暂不计算偏移分。</div>{/if}
            <div class="behavior-delta-grid"><span><small>实际解析量</small><b>{ratio(selected.changes.volumeRatio)}</b></span><span><small>行为新域名率</small><b>{percent(behaviorNewDomainRate(selected))}</b></span><span><small>失败偏移</small><b>{points(selected.changes.failureDelta)}</b></span><span><small>NXDOMAIN 偏移</small><b>{points(selected.changes.nxDomainDelta)}</b></span><span><small>慢查询偏移</small><b>{points(selected.changes.slowDelta)}</b></span></div>
          </section>
          {#if selected.guardianEnabled}
            <section class:attention={selected.guardian.attention} class="guardian-detail guardian-anomaly-detail" bind:this={guardianEvidence}>
              <header><div><h3>儿童守护证据</h3><p>允许时段 {selected.guardian.allowedStart}–{selected.guardian.allowedEnd}</p></div><strong class:risk={selected.guardian.actualRiskRequests > 0} class:blocked-risk={selected.guardian.actualRiskRequests === 0 && selected.guardian.blockedRiskRequests > 0}>{selected.guardian.summary.headline}</strong></header>
              <div class="guardian-kpis" aria-label="儿童守护核心指标"><span><small>实际解析</small><b>{number(selected.current.actual)}</b></span><span><small>策略拦截</small><b>{number(selected.current.blocked)}</b></span><span class:attention={selected.guardian.outsideScheduleActual > 0}><small>时段外实际活动</small><b>{number(selected.guardian.outsideScheduleActual)}</b></span><span class:risk={selected.guardian.actualRiskRequests > 0}><small>实际风险请求</small><b>{number(selected.guardian.actualRiskRequests)}</b></span><span class:blocked-risk={selected.guardian.blockedRiskRequests > 0}><small>已拦截风险请求</small><b>{number(selected.guardian.blockedRiskRequests)}</b></span></div>
              <div class="guardian-summary-lines">{#each selected.guardian.summary.activity as line}<p><b>主要活动</b>{line}</p>{/each}{#each selected.guardian.summary.attention as line}<p><b>关注</b>{line}</p>{/each}{#each selected.guardian.summary.risk as line}<p class:risk={selected.guardian.actualRiskRequests > 0} class:blocked-risk={selected.guardian.actualRiskRequests === 0 && selected.guardian.blockedRiskRequests > 0}><b>风险</b>{line}</p>{/each}{#if !selected.guardian.summary.risk?.length}<p><b>风险</b>当前未识别到已知风险类别</p>{/if}</div>
              <div class="guardian-evidence-body">
                {#if selected.guardian.outsideScheduleQueries}<section class="guardian-evidence-section"><h4>时段异常</h4><p>{selected.guardian.outsideScheduleActual ? `允许时段外检测到设备网络活动 ${outsideRange(selected.guardian) || "时间待核对"}：DNS 请求 ${number(selected.guardian.outsideScheduleQueries)} 次，其中实际解析 ${number(selected.guardian.outsideScheduleActual)} 次、策略拦截 ${number(selected.guardian.outsideScheduleBlocked)} 次。` : `允许时段外仅检测到 ${number(selected.guardian.outsideScheduleBlocked)} 次被策略拦截的 DNS 请求，不据此判断设备正在被使用。`}</p><button class="guardian-evidence-logs" onclick={() => openLogs()}>查看该设备日志</button></section>{/if}
                <section class="guardian-evidence-section"><h4>守护结论</h4><p class="guardian-conclusion">{selected.guardian.summary.conclusion}</p></section>
                {#if selected.guardian.signals.length}<section class="guardian-evidence-section"><h4>风险与关注域名</h4><div class="guardian-signal-list">{#each selected.guardian.signals as signal, signalIndex}{@const signalKey = guardianSignalKey(signal, signalIndex)}{@const signalSamples = signal.samples || []}<div class="guardian-signal" class:risk={signal.risk && signal.actual > 0} class:blocked-risk={signal.risk && signal.actual === 0 && signal.blocked > 0}><span><b>{signal.label}</b><i>{signal.risk ? signal.actual > 0 ? "高风险实际解析" : "风险请求已拦截" : "关注"}</i>请求 {number(signal.count)} 次 · 实际解析 {number(signal.actual)} · 拦截 {number(signal.blocked)} · {number(signal.domains)} 个域名</span><div class="guardian-signal-domains">{#each signalSamples.slice(0, expandedGuardianSignals[signalKey] ? signalSamples.length : 3) as sample}<button onclick={() => openLogs({ domain: sample.domain })} title="查看该域名日志"><ServiceLabel descriptor={sample.serviceDisplay} {privacy}/>{displayDomain(sample.domain, privacy)} · 实际 {number(sample.actual)} / 请求 {number(sample.count)}</button>{/each}{#if signalSamples.length > 3}<button class="behavior-expand-button" onclick={() => toggleGuardianSignal(signalKey)} aria-expanded={Boolean(expandedGuardianSignals[signalKey])}>{expandedGuardianSignals[signalKey] ? "收起" : `展开 +${number(signalSamples.length - 3)} 个`}</button>{/if}</div><RecognitionBasis samples={signalSamples} descriptor={{service:signal.label,source:'builtin',known:true}} {privacy} onOpenLogs={(domain)=>openLogs({domain})}/></div>{/each}</div></section>{/if}
              </div>
            </section>
          {/if}
        {:else if detailTab === "guardian"}
          <section class:attention={selected.guardian?.attention} class="guardian-detail guardian-standalone">
            <header><div><h3>儿童守护证据</h3><p>守护状态与原始判断规则保持一致</p></div>
              <strong>{selected.guardianEnabled ? selected.guardian?.summary?.headline || "已启用" : "未启用"}</strong>
            </header>
            {#if selected.guardianEnabled}
              <p>允许时段 {selected.guardian.allowedStart}–{selected.guardian.allowedEnd}</p>
              <div class="guardian-kpis" aria-label="儿童守护统计">
                <span><small>实际解析</small><b>{number(selected.current.actual)}</b></span>
                <span><small>策略拦截</small><b>{number(selected.current.blocked)}</b></span>
                <span><small>时段外实际活动</small><b>{number(selected.guardian.outsideScheduleActual)}</b></span>
                <span><small>实际风险请求</small><b>{number(selected.guardian.actualRiskRequests)}</b></span>
                <span><small>已拦截风险请求</small><b>{number(selected.guardian.blockedRiskRequests)}</b></span>
              </div>
              <p class="guardian-conclusion">{selected.guardian.summary.conclusion}</p>
              <button class="guardian-overview-link" onclick={showGuardianEvidence}>查看完整判断依据和域名日志</button>
            {:else}<div class="empty compact">当前设备未启用儿童守护；可在客户端备注中开启。</div>{/if}
          </section>
        {:else}
          <section class="behavior-supplemental">
            <h3>DNS 指标</h3><p>当前窗口统计沿用项目统一分母；缓存命中仅作设备画像，不参与偏移评分。</p>
            <div class="behavior-detail-metrics"><div><span>当前实际解析</span><strong>{number(selected.current.actual)}</strong><small>请求 {number(selected.current.total)} · 拦截 {number(selected.current.blocked)}</small></div><div><span>行为新域名率</span><strong>{percent(behaviorNewDomainRate(selected))}</strong><small>{number(behaviorNewDomainNumerator(selected))} 个非基础设施实际新域名 / {number(behaviorNewDomainDenominator(selected))} 个非基础设施实际解析唯一域名</small></div><div><span>失败率</span><strong>{percent(selected.current.failureRate)}</strong><small>偏移 {points(selected.changes.failureDelta)}</small></div><div><span>NXDOMAIN</span><strong>{percent(selected.current.nxDomainRate)}</strong><small>偏移 {points(selected.changes.nxDomainDelta)}</small></div><div><span>慢查询</span><strong>{percent(selected.current.slowRate)}</strong><small>偏移 {points(selected.changes.slowDelta)}</small></div><div><span>缓存命中</span><strong>{selected.current.cacheHitRate === null ? "—" : percent(selected.current.cacheHitRate)}</strong><small>仅作画像，不参与评分</small></div></div>
          </section>
        {/if}
      </div>
      <div class="desktop-detail-actions" aria-label="桌面日志入口"><button onclick={()=>openLogs()}>设备日志</button><button onclick={()=>openLogs({rcode:'ServerFailure'})}>失败查询</button><button onclick={()=>openLogs({diagnostic:'nxdomain_all'})}>NXDOMAIN</button><button onclick={()=>openLogs({diagnostic:'warning_slow'})}>慢查询</button></div>
      <footer>
        <button onclick={() => openLogs()}>最近 {data.range.label}日志</button>
        <button onclick={() => openLogs({ rcode: "ServerFailure" })}>失败查询</button>
        <button onclick={() => openLogs({ diagnostic: "nxdomain_all" })}>NXDOMAIN</button>
        <button onclick={() => openLogs({ diagnostic: "warning_slow" })}>慢查询</button>
      </footer>
    </div>
  </div>
{/if}
