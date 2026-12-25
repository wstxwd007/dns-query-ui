<script lang="ts">
  import ServiceLabel from "./ui/ServiceLabel.svelte";
  import DeviceGlyph from "./DeviceGlyph.svelte";
  import { inferredDeviceType } from "../lib/device-type-display";
  import UiMetric from "./ui/UiMetric.svelte";
  import DashboardPulse from "./DashboardPulse.svelte";
  import PageHeading from "./ui/PageHeading.svelte";
  import UiState from "./ui/UiState.svelte";
  import { onMount, tick } from "svelte";
  import {whenNear} from "../lib/near-viewport";
  import { api, diagnosticLabels, latency, localTime, number } from "../lib/api";
  import {
    pushLayerHistory, readNavigationState, requestLayerBack
  } from "../lib/navigation";
  import { clientLabel, displayDomain } from "../lib/privacy";
  import { dashboardStatusTarget, deriveDashboardStatus } from "../lib/dashboard-status";
  import { beijingInputToIso, beijingRange } from "../lib/time";

  let { onOpenLogs, onOpenMaintenance, privacy = false, selectedRange = "24h", refreshToken = 0, narrow = false }: {
    onOpenLogs: (filters?: Record<string, unknown>) => void;
    onOpenMaintenance: (section?: "current" | "history") => void;
    privacy?: boolean;
    selectedRange?: string;
    refreshToken?: number;
    narrow?: boolean;
  } = $props();
  let range = $state("24h");
  let customFrom = $state("");
  let customTo = $state("");
  let data: any = $state(null);
  let loading = $state(true);
  let refreshing = $state(false);
  let error = $state("");
  let requestedLabel = $state("");
  let requestId = 0;
  let controller: AbortController | null = null;
  type RankingType = "domain" | "all_domain" | "blocked" | "client";
  let ranking: { type: RankingType; title: string; page: number } | null = $state(null);
  let rankingResult: any = $state(null);
  let rankingLoading = $state(false);
  let rankingError = $state("");
  let rankingRequestId = 0;
  let rankingController: AbortController | null = null;
  let selectedBucket: any = $state(null);
  let methodologyOpen = $state(false);
  let hiddenChartSegments = $state<string[]>([]);
  let bucketAnalysis: { diagnostic: "latency_observe" | "severe"; title: string } | null = $state(null);
  let bucketAnalysisData: any = $state(null);
  let bucketAnalysisLoading = $state(false);
  let bucketAnalysisError = $state("");
  let bucketAnalysisController: AbortController | null = null;
  type MobileRankingTab = "domain" | "blocked" | "client";
  let mobileRankingTab = $state<MobileRankingTab>("domain");
  let expandedHotspotTypes = $state<MobileRankingTab[]>([]);
  let mobileRankingMotion = $state<"forward" | "backward" | "settle" | "">("");
  let rankingSwipeOffset = $state(0);
  let rankingSwipeStartX = 0;
  let rankingSwipeStartY = 0;
  let rankingSwipeCurrentX = 0;
  let rankingSwipeCurrentY = 0;
  let rankingSwipeTracking = $state(false);
  let rankingMotionTimer: ReturnType<typeof setTimeout> | null = null;
  let runtime: any = $state(null);
  let mounted = $state(false);
  let appliedRange = "";
  let appliedRefreshToken = -1;
  let trendScroller: HTMLDivElement | null = $state(null);
  let trendVisible = $state(true);

  const ranges = [["1h", "1 小时"], ["24h", "1 天"], ["7d", "1 周"], ["30d", "1 月"], ["1y", "1 年"], ["custom", "自定义"]];
  const customFromStorageKey = "dns-query-dashboard-custom-from";
  const customToStorageKey = "dns-query-dashboard-custom-to";
  const mobileRankingOrder: MobileRankingTab[] = ["domain", "blocked", "client"];
  const chartSegments = [
    { key: "normal", label: "常规响应", className: "normal", filter: { diagnostic: "normal" } },
    { key: "latencyObserve", label: "延迟完成", className: "observe", filter: { diagnostic: "latency_observe" } },
    { key: "clientFormat", label: "客户端格式异常", className: "format", filter: { diagnostic: "client_format_error" } },
    { key: "cachedFailure", label: "失败缓存响应", className: "cached-failure", filter: { diagnostic: "cached_failure_response" } },
    { key: "blocked", label: "已拦截", className: "blocked", filter: { responseType: "Blocked" } },
    { key: "nxdomain", label: "NXDOMAIN", className: "nxdomain", filter: { diagnostic: "nxdomain_all" } },
    { key: "warningSlow", label: "性能偏慢", className: "warning", filter: { diagnostic: "warning_slow" } },
    { key: "severe", label: "严重异常", className: "severe", filter: { diagnostic: "severe" } }
  ];

  async function load() {
    if (range === "custom" && (!customFrom || !customTo)) return;
    const id = ++requestId;
    controller?.abort();
    controller = new AbortController();
    if (data) refreshing = true;
    else loading = true;
    error = "";
    const params = new URLSearchParams({ range });
    requestedLabel = ranges.find((item) => item[0] === range)?.[1] || "自定义时间";
    if (range === "custom") {
      params.set("from", beijingInputToIso(customFrom));
      params.set("to", beijingInputToIso(customTo));
    }
    try {
      const [next, settings] = await Promise.all([
        api<any>(`/api/dashboard?${params}`, undefined, controller.signal),
        api<any>("/api/runtime", undefined, controller.signal)
      ]);
      if (id === requestId) {
        data = next;
        runtime = settings;
        scrollTrendToLatest();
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

  let trendFrame = 0;
  async function scrollTrendToLatest() {
    await tick();
    if (!trendScroller || trendFrame) return;
    trendFrame = requestAnimationFrame(() => {
      trendFrame = 0;
      trendScroller?.scrollTo({ left: trendScroller.scrollWidth, behavior: "instant" });
    });
  }
  function switchMobileRanking(next: MobileRankingTab, direction?: "forward" | "backward") {
    if (next === mobileRankingTab) return;
    const currentIndex = mobileRankingOrder.indexOf(mobileRankingTab);
    const nextIndex = mobileRankingOrder.indexOf(next);
    mobileRankingMotion = direction || (nextIndex > currentIndex ? "forward" : "backward");
    mobileRankingTab = next;
    if (rankingMotionTimer) clearTimeout(rankingMotionTimer);
    rankingMotionTimer = setTimeout(() => mobileRankingMotion = "", 220);
  }
  function beginRankingSwipe(event: TouchEvent) {
    if (!narrow || event.touches.length !== 1) return;
    const touch = event.touches[0];
    if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) return;
    rankingSwipeStartX = rankingSwipeCurrentX = touch.clientX;
    rankingSwipeStartY = rankingSwipeCurrentY = touch.clientY;
    rankingSwipeOffset = 0;
    rankingSwipeTracking = true;
  }
  function trackRankingSwipe(event: TouchEvent) {
    if (!rankingSwipeTracking || event.touches.length !== 1) return;
    rankingSwipeCurrentX = event.touches[0].clientX;
    rankingSwipeCurrentY = event.touches[0].clientY;
    const deltaX = rankingSwipeCurrentX - rankingSwipeStartX;
    const deltaY = rankingSwipeCurrentY - rankingSwipeStartY;
    if (Math.abs(deltaY) > 12 && Math.abs(deltaY) > Math.abs(deltaX)) {
      rankingSwipeTracking = false;
      rankingSwipeOffset = 0;
      return;
    }
    if (Math.abs(deltaX) > 8 && Math.abs(deltaX) > Math.abs(deltaY) * 1.1) {
      rankingSwipeOffset = Math.max(-72, Math.min(72, deltaX));
      event.preventDefault();
    }
  }
  function settleRankingSwipe() {
    rankingSwipeTracking = false;
    mobileRankingMotion = "settle";
    if (rankingMotionTimer) clearTimeout(rankingMotionTimer);
    requestAnimationFrame(() => rankingSwipeOffset = 0);
    rankingMotionTimer = setTimeout(() => mobileRankingMotion = "", 190);
  }
  function finishRankingSwipe(event: TouchEvent) {
    if (!rankingSwipeTracking) return;
    rankingSwipeTracking = false;
    const deltaX = rankingSwipeCurrentX - rankingSwipeStartX;
    const deltaY = rankingSwipeCurrentY - rankingSwipeStartY;
    if (Math.abs(deltaX) < 50 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) {
      settleRankingSwipe();
      return;
    }
    const currentIndex = mobileRankingOrder.indexOf(mobileRankingTab);
    const nextIndex = Math.max(0, Math.min(mobileRankingOrder.length - 1, currentIndex + (deltaX < 0 ? 1 : -1)));
    if (nextIndex === currentIndex) {
      settleRankingSwipe();
      return;
    }
    event.preventDefault();
    rankingSwipeOffset = 0;
    switchMobileRanking(mobileRankingOrder[nextIndex], deltaX < 0 ? "forward" : "backward");
  }

  function toggleHotspotExpansion(type: MobileRankingTab) {
    expandedHotspotTypes = expandedHotspotTypes.includes(type)
      ? expandedHotspotTypes.filter((item) => item !== type)
      : [...expandedHotspotTypes, type];
  }

  function chooseRange(value: string) {
    range = value;
    if (value !== "custom") {
      clearBucket();
      clearRanking();
      void load();
    } else if (customFrom && customTo) {
      clearBucket();
      clearRanking();
      void load();
    }
  }
  function applyCustomRange() {
    if (!customFrom || !customTo) return;
    localStorage.setItem(customFromStorageKey, customFrom);
    localStorage.setItem(customToStorageKey, customTo);
    clearBucket();
    clearRanking();
    void load();
  }

  function logWindow(extra: Record<string, unknown> = {}) {
    onOpenLogs({ from: data?.range?.start, to: data?.range?.end, ...extra });
  }
  function openDashboardStatus() {
    const target = dashboardStatusTarget(dashboardStatus.level);
    if (target.view === "logs") {
      logWindow(target.filters);
      return;
    }
    onOpenMaintenance(target.section);
  }
  function openMethodology() {
    if (methodologyOpen) return;
    methodologyOpen = true;
    pushLayerHistory("dashboard", "dashboard-methodology");
  }
  function clearMethodology() {
    methodologyOpen = false;
  }
  function closeMethodology() {
    if (!requestLayerBack("dashboard-methodology")) clearMethodology();
  }
  function toggleChartSegment(key: string) {
    hiddenChartSegments = hiddenChartSegments.includes(key)
      ? hiddenChartSegments.filter((item) => item !== key)
      : [...hiddenChartSegments, key];
  }
  function visibleSeriesTotal(item: any) {
    return chartSegments.reduce((sum, segment) =>
      sum + (hiddenChartSegments.includes(segment.key) ? 0 : segmentCount(item, segment.key)), 0);
  }
  function openRanking(type: RankingType, title: string) {
    ranking = { type, title, page: 1 };
    rankingResult = null;
    pushLayerHistory("dashboard", "dashboard-ranking");
    void loadRanking(1);
  }
  async function loadRanking(page: number) {
    if (!ranking || !data) return;
    const context = { ...ranking, page };
    ranking = context;
    const id = ++rankingRequestId;
    rankingController?.abort();
    rankingController = new AbortController();
    rankingLoading = true;
    rankingError = "";
    const params = new URLSearchParams({
      type: context.type,
      range: "custom",
      from: data.range.start,
      to: data.range.end,
      page: String(page),
      pageSize: "50"
    });
    try {
      const result = await api<any>(`/api/rankings?${params}`, undefined, rankingController.signal);
      if (id === rankingRequestId) rankingResult = result;
    } catch (cause: any) {
      if (cause.name !== "AbortError" && id === rankingRequestId) rankingError = cause.message;
    } finally {
      if (id === rankingRequestId) rankingLoading = false;
    }
  }
  function clearRanking() {
    rankingController?.abort();
    rankingRequestId += 1;
    ranking = null;
    rankingResult = null;
    rankingError = "";
  }
  function closeRanking() {
    if (!requestLayerBack("dashboard-ranking")) clearRanking();
  }
  function selectRanking(item: any) {
    const type = ranking?.type;
    clearRanking();
    if (type === "client") logWindow({ clientIp: item.value });
    else if (type === "blocked") logWindow({ domain: item.value, responseType: "Blocked" });
    else if (type === "domain") logWindow({ domain: item.value, responseType: "NotBlocked" });
    else logWindow({ domain: item.value });
  }
  function segmentCount(item: any, key: string) {
    return Number(item?.[key] || 0);
  }
  function openBucket(extra: Record<string, unknown> = {}) {
    if (!selectedBucket) return;
    const bucket = selectedBucket;
    clearBucket();
    onOpenLogs({ from: bucket.start, to: bucket.end, ...extra });
  }
  function selectBucket(item: any) {
    bucketAnalysisController?.abort();
    bucketAnalysis = null;
    bucketAnalysisData = null;
    bucketAnalysisError = "";
    selectedBucket = item;
    pushLayerHistory("dashboard", "dashboard-bucket");
  }
  function clearBucket() {
    bucketAnalysisController?.abort();
    bucketAnalysis = null;
    bucketAnalysisData = null;
    bucketAnalysisError = "";
    selectedBucket = null;
  }
  function closeBucket() {
    if (!requestLayerBack("dashboard-bucket")) clearBucket();
  }
  function backToBucket() {
    bucketAnalysisController?.abort();
    bucketAnalysis = null;
    bucketAnalysisData = null;
    bucketAnalysisError = "";
    bucketAnalysisLoading = false;
  }
  async function analyzeBucket(diagnostic: "latency_observe" | "severe", title: string) {
    if (!selectedBucket) return;
    bucketAnalysis = { diagnostic, title };
    bucketAnalysisData = null;
    bucketAnalysisError = "";
    bucketAnalysisLoading = true;
    bucketAnalysisController?.abort();
    bucketAnalysisController = new AbortController();
    const params = new URLSearchParams({
      diagnostic,
      from: selectedBucket.start,
      to: selectedBucket.end
    });
    try {
      bucketAnalysisData = await api<any>(
        `/api/diagnostic-analysis?${params}`,
        undefined,
        bucketAnalysisController.signal
      );
    } catch (cause: any) {
      if (cause.name !== "AbortError") bucketAnalysisError = cause.message;
    } finally {
      bucketAnalysisLoading = false;
    }
  }
  function bucketActual(item: any) {
    return Math.max(0, Number(item?.total || 0) - Number(item?.blocked || 0));
  }
  function bucketValid(item: any) {
    return Number.isFinite(Number(item?.validQueries))
      ? Math.max(0, Number(item.validQueries))
      : Math.max(0, bucketActual(item) - Number(item?.clientFormat || 0));
  }
  function bucketHealthy(item: any) {
    return Math.max(0, bucketValid(item) - Number(item?.dnsFailure || 0));
  }
  function bucketAttention(item: any) {
    return Number(item?.clientFormat || 0) + Number(item?.cachedFailure || 0)
      + Number(item?.warningSlow || 0) + Number(item?.severe || 0);
  }
  function segmentShare(item: any, segment: any, count: number) {
    const denominator = segment.key === "blocked" ? Number(item?.total || 0) : bucketActual(item);
    return denominator ? count / denominator * 100 : 0;
  }
  const responseTypeLabels: Record<string, string> = {
    Cached: "缓存响应",
    Recursive: "递归解析",
    Authoritative: "本地权威",
    Blocked: "已拦截"
  };
  function rankingLabel(type: string, item: any) {
    return type === "client" ? clientLabel(item, privacy) : displayDomain(item.value, privacy);
  }
  function rankingDomainState(type: string | undefined, item: any) {
    if (type !== "all_domain") return "";
    const count = Number(item?.count || 0);
    const blocked = Math.min(count, Number(item?.blocked || 0));
    if (blocked <= 0) return "normal";
    if (blocked >= count) return "blocked";
    return "mixed";
  }
  function rankingDomainDetail(type: string | undefined, item: any) {
    if (type !== "all_domain") return "";
    const count = Number(item?.count || 0);
    const blocked = Math.min(count, Number(item?.blocked || 0));
    const normal = Math.max(0, count - blocked);
    if (!blocked) return "正常查询";
    if (!normal) return "已拦截";
    return `正常 ${number(normal)} · 拦截 ${number(blocked)}`;
  }
  function rankingShare(type: string, count: number) {
    const total = type === "blocked"
      ? Number(data?.summary?.blocked || 0)
      : type === "domain"
        ? Math.max(0, Number(data?.summary?.total || 0) - Number(data?.summary?.blocked || 0))
        : Number(data?.summary?.total || 0);
    return total ? Math.min(100, count / total * 100) : 0;
  }
  function showAxisLabel(index: number, count: number) {
    if (count <= 12) return true;
    if (count <= 24) return index % 3 === 0 || index === count - 1;
    return index % Math.ceil(count / 8) === 0 || index === count - 1;
  }
  function gapDuration(seconds: unknown) {
    const amount = Math.max(0, Number(seconds || 0));
    if (amount < 60) return `${Math.round(amount)} 秒`;
    if (amount < 3600) return `${Math.round(amount / 60)} 分钟`;
    return `${(amount / 3600).toFixed(amount < 36000 ? 1 : 0)} 小时`;
  }
  function isCurrentPartialBucket(item: any, index: number) {
    if (index !== (data?.series?.length || 0) - 1) return false;
    const end = new Date(item?.end || 0).getTime();
    return Number.isFinite(end) && Math.abs(Date.now() - end) < 5 * 60000;
  }

  const maxSeries = $derived(Math.max(1, ...(data?.series || []).map((item: any) => visibleSeriesTotal(item))));
  const hasCurrentPartialBucket = $derived(Boolean(
    data?.series?.length && isCurrentPartialBucket(data.series[data.series.length - 1], data.series.length - 1)
  ));
  const bucketDescription = $derived(data ? (({
    "5minute": "每柱 5 分钟",
    hour: "每柱 1 小时",
    day: "每柱 1 天",
    week: "按自然周分段",
    month: "按自然月分段"
  } as Record<string,string>)[data.range.bucketUnit] || "按时间分段") : "");
  const trendScopeDescription = $derived(data ? (({
    "1h": "图表最近 2 小时 · 指标最近 1 小时",
    "24h": "图表与指标均为最近 1 天",
    "7d": "图表最近 4 周 · 指标最近 1 周",
    "30d": "图表最近 26 周 · 指标最近 1 月",
    "1y": "图表与指标均为最近 1 年"
  } as Record<string,string>)[data.range.key] || "") : "");
  const rankingBlocks = $derived(data ? [
    { title: "热门查询域名", type: "domain" as const, items: data.topDomains, filters: { responseType: "NotBlocked" } },
    { title: "热门拦截域名", type: "blocked" as const, items: data.topBlocked, filters: { responseType: "Blocked" } },
    { title: "活跃客户端", type: "client" as const, items: data.topClients, filters: { client: true } }
  ] : []);
  const peakTrendBucket = $derived(Math.max(0, ...(data?.series || []).map((item: any) => Math.max(0, Number(item?.total || 0)))));
  const currentBucketRate = $derived.by(() => {
    const item = data?.series?.at(-1);
    if (!item) return 0;
    const bucketStart = new Date(item.start).getTime();
    const bucketEnd = new Date(item.end).getTime();
    const seconds = Math.max(1, (Math.min(Date.now(), bucketEnd) - bucketStart) / 1000);
    return Number(item.total || 0) / seconds;
  });
  const dashboardStatus = $derived(deriveDashboardStatus({
    severe: data?.summary?.severe,
    gapCount: data?.completeness?.gapCount,
    connectionState: runtime?.connection?.state
  }));
  onMount(() => {
    const restoreLayer = (event: PopStateEvent) => {
      const layer = readNavigationState(event.state)?.layer || "";
      if (layer !== "dashboard-ranking" && ranking) clearRanking();
      if (layer !== "dashboard-bucket" && selectedBucket) clearBucket();
      if (layer !== "dashboard-methodology" && methodologyOpen) clearMethodology();
    };
    window.addEventListener("popstate", restoreLayer);
    const savedFrom = localStorage.getItem(customFromStorageKey) || "";
    const savedTo = localStorage.getItem(customToStorageKey) || "";
    customFrom = savedFrom;
    customTo = savedTo;
    range = selectedRange;
    appliedRange = selectedRange;
    appliedRefreshToken = refreshToken;
    mounted = true;
    void load();
    return () => {
      window.removeEventListener("popstate", restoreLayer);
      controller?.abort();
      rankingController?.abort();
      bucketAnalysisController?.abort();
      if (trendFrame) cancelAnimationFrame(trendFrame);
      if (rankingMotionTimer) clearTimeout(rankingMotionTimer);
    };
  });
  $effect(() => {
    const nextRange = selectedRange;
    if (!mounted || nextRange === appliedRange) return;
    appliedRange = nextRange;
    chooseRange(nextRange);
  });
  $effect(() => {
    const nextToken = refreshToken;
    if (!mounted || nextToken === appliedRefreshToken) return;
    appliedRefreshToken = nextToken;
    void load();
  });
</script>

<section class="page dashboard-page">
  <PageHeading title="DNS 运行总览" eyebrow="OVERVIEW" description="指标、趋势与排行共享原统计窗口；点击查看对应 DNS 记录。"/>
  {#if range === "custom"}
    <div class="custom-range panel">
      <label>开始时间<input type="datetime-local" bind:value={customFrom} /></label>
      <label>结束时间<input type="datetime-local" bind:value={customTo} /></label>
      <button class="primary" onclick={applyCustomRange}>应用</button>
      <small>最长 366 天</small>
    </div>
  {/if}

  {#if error}<div class="notice error">{error}<button onclick={load}>重试</button></div>{/if}
  {#if refreshing && data}
    <div class="range-loading" role="status">正在更新 {requestedLabel}统计；当前显示上次成功的 {data.range.label}结果。</div>
  {:else if error && data}
    <div class="range-loading" role="status">当前显示上次成功的 {data.range.label}结果。</div>
  {/if}
  {#if loading}
    <div class="range-loading">正在读取 {ranges.find((item) => item[0] === range)?.[1] || "当前范围"}统计…</div>
    <div class="dashboard-status-overview skeleton" aria-hidden="true"></div>
    <div class="dashboard-support-metrics">{#each Array(4) as _}<div class="dashboard-support-metric skeleton"></div>{/each}</div>
  {:else if data}
    <section class="dashboard-unified-overview" aria-label="DNS 请求总览与结果分布">
    <section
      class:attention={dashboardStatus.level !== "healthy"}
      class:warning={dashboardStatus.level === "warning"}
      class:critical={dashboardStatus.level === "critical"}
      class="dashboard-status-overview"
      aria-label="DNS 运行状态"
    >
      <button
        class="dashboard-status-copy"
        onclick={openDashboardStatus}
        aria-label={dashboardStatus.level === "critical" ? "查看严重异常事件" : "查看当前系统维护状态"}
      >
        <span class="dashboard-status-kicker"><i></i>{dashboardStatus.label}</span>
        <h1>{dashboardStatus.title}</h1>
        <p>{data.range.label} · 健康完成 {number(data.summary.dnsHealthyCompleted)} 次{dashboardStatus.description ? ` · ${dashboardStatus.description}` : ""}</p>
        <small class="dashboard-status-action">{dashboardStatus.level === "critical" ? "查看严重异常事件" : "查看当前维护状态"} →</small>
      </button>
      <div class="dashboard-core-metrics">
        <UiMetric label="总查询" value={number(data.summary.total)} icon="stack" detail={data.range.label} onSelect={()=>logWindow()}/>
        <UiMetric label="实际解析" value={number(data.summary.actualQueries)} icon="resolver" detail="不含策略拦截" tone="blue" onSelect={()=>logWindow({responseType:'NotBlocked'})}/>
        <UiMetric label="策略拦截" value={number(data.summary.blocked)} icon="shield" detail={`${(data.summary.blockedRate*100).toFixed(2)}%`} tone="purple" onSelect={()=>logWindow({responseType:'Blocked'})}/>
        <UiMetric label="DNS 健康率" value={data.summary.dnsHealthyRate===null?'—':`${(data.summary.dnsHealthyRate*100).toFixed(2)}%`} icon="pulse" detail="查看维护状态" tone={Number(data.summary.dnsHealthyRate) === 1 ? 'teal' : 'neutral'} onSelect={onOpenMaintenance}/>

      </div>
    </section>

    <DashboardPulse
      total={data.summary.total}
      actual={data.summary.actualQueries}
      blocked={data.summary.blocked}
      windowLabel={data.range.label}
      onActual={() => logWindow({ responseType: 'NotBlocked' })}
      onBlocked={() => logWindow({ responseType: 'Blocked' })}
    />

    </section>

    <div class="dashboard-support-metrics" aria-label="DNS 概览指标">
      <button class="dashboard-support-metric" onclick={() => openRanking("client", "活跃客户端")}><span>活跃客户端</span><strong>{number(data.summary.clients)}</strong><small>查看客户端排行</small></button>
      <button class="dashboard-support-metric" onclick={() => openRanking("all_domain", "查询域名")}><span>查询域名数</span><strong>{number(data.summary.domains)}</strong><small>查看域名排行</small></button>
      <button class="dashboard-support-metric" onclick={() => logWindow({ responseType: "Cached" })}><span>缓存命中率</span><strong>{data.summary.cacheHitRate === null ? "—" : `${(data.summary.cacheHitRate * 100).toFixed(2)}%`}</strong><small>{number(data.summary.cacheHitQueries)} 次缓存响应</small></button>
      <button class="dashboard-support-metric" onclick={() => logWindow({ sortBy: "responseRtt", order: "desc" })}><span>平均响应时间</span><strong>{latency(data.summary.averageRtt)}</strong><small>查看最慢请求</small></button>
    </div>

    <div class="dashboard-diagnostics" aria-label="DNS 诊断入口">
      <button onclick={() => logWindow({ diagnostic: "upstream_resolution_failure" })}><span>解析器原始失败率</span><strong>{(data.summary.resolverFailureRate * 100).toFixed(3)}%</strong><small>{number(data.summary.originalFailureQueries)} 次原始递归失败</small></button>
      <button onclick={() => logWindow({ rcode: "ServerFailure" })}><span>客户端失败响应率</span><strong>{(data.summary.clientFailureResponseRate * 100).toFixed(3)}%</strong><small>{number(data.summary.clientFailureResponses)} 次失败响应</small></button>
      <button onclick={() => logWindow({ diagnostic: "warning_slow" })}><span>性能偏慢</span><strong>{number(data.summary.performanceSlow)}</strong><small>{data.summary.actualQueries ? (data.summary.performanceSlow / data.summary.actualQueries * 100).toFixed(2) : "0.00"}%</small></button>
      <button onclick={() => logWindow({ diagnostic: "client_format_error" })}><span>客户端请求规范率</span><strong>{data.summary.requestValidRate === null ? "—" : `${(data.summary.requestValidRate * 100).toFixed(2)}%`}</strong><small>{number(data.summary.clientFormatError)} 次未排除格式异常</small></button>
      <button class="danger" onclick={() => logWindow({ diagnostic: "severe", resultView: "events" })}><span>严重异常</span><strong>{number(data.summary.severe)}</strong><small>{number(data.summary.severeEvents)} 个聚合事件 · {data.summary.actualQueries ? (data.summary.severe / data.summary.actualQueries * 100).toFixed(2) : "0.00"}%</small></button>
    </div>
    <div class="metric-methodology-row"><button onclick={openMethodology}>统计口径说明</button></div>

    {#if data.completeness?.gapCount}
      <div class="notice data-gap-notice">
        <span><b>当前范围存在 {number(data.completeness.gapCount)} 个采集缺口</b>，合计 {gapDuration(data.completeness.gapSeconds)}；缺口期间不补日志，也不计入故障判断。</span>
        <button onclick={() => onOpenMaintenance()}>查看缺口</button>
      </div>
    {/if}

    {#if runtime}
      <button class="runtime-strip" onclick={() => onOpenMaintenance()}>
        <span class={`connection ${runtime.connection.state}`}><i></i>{runtime.connection.state === "connected" ? "采集正常" : runtime.connection.state === "stale" ? "采集超时" : "等待日志"}</span>
        <b>最近批次 {number(runtime.connection.lastReceived)} 条</b>
        <b>近期数据 {number(runtime.storage.hot)} 条</b>
        <b>{runtime.storage.archiveFiles ? `历史归档 ${number(runtime.storage.archived)} 条` : "历史归档尚未生成"}</b>
        <b>当前分桶 {currentBucketRate.toFixed(2)} 次/秒</b>
        <b>数据完整度 {(Number(data.completeness?.ratio ?? 1) * 100).toFixed(2)}%</b>
        <small>查看维护状态 →</small>
      </button>
    {/if}

    <section class="panel dashboard-hotspots-panel" aria-label="热点排行（查询域名、拦截域名和客户端）">
      <header class="dashboard-module-heading">
        <div><span class="dashboard-module-eyebrow">TOP OBJECTS</span><h2>热点排行</h2><p>三个排行共享 {data.range.label} 统计窗口。默认展示 Top 3，可展开 Top 10。</p></div>
        <span class="dashboard-module-window">{data.range.label}</span>
      </header>
      <div class="mobile-ranking-tabs" aria-label="排行榜切换">
        {#each rankingBlocks as block}
          <button class:active={mobileRankingTab === block.type} onclick={() => switchMobileRanking(block.type)}>{block.type === "domain" ? "查询域名" : block.type === "blocked" ? "拦截域名" : "活跃客户端"}</button>
        {/each}
      </div>
      <div
        class="ranking-grid dashboard-hotspot-grid"
        role="group"
        aria-label="热点排行榜"
        class:swipe-forward={mobileRankingMotion === "forward"}
        class:swipe-backward={mobileRankingMotion === "backward"}
        class:swipe-settle={mobileRankingMotion === "settle"}
        class:swipe-tracking={rankingSwipeTracking && Math.abs(rankingSwipeOffset) > 0}
        style={`--swipe-offset:${rankingSwipeOffset}px`}
        ontouchstart={beginRankingSwipe}
        ontouchmove={trackRankingSwipe}
        ontouchend={finishRankingSwipe}
        ontouchcancel={settleRankingSwipe}
      >
        {#each rankingBlocks as block}
          {@const expanded = expandedHotspotTypes.includes(block.type)}
          {@const categoryMax = Math.max(1, ...(block.items || []).map((item: any) => Number(item.count) || 0))}
          <article class="dashboard-hotspot-card ranking" class:mobile-active={mobileRankingTab === block.type}>
            <header class="hotspot-card-heading">
              <div><h3>{block.title}</h3><small>按 DNS 查询次数 · {expanded ? "Top 10" : "Top 3"} · 条形相对榜首</small></div>
              <button class="hotspot-viewall" onclick={() => openRanking(block.type, block.title)}>查看全部</button>
            </header>
            <div class="hotspot-list">
              {#each (block.items || []).slice(0, expanded ? 10 : 3) as item, index}
                <button
                  class="hotspot-item"
                  style={`--rank-share:${rankingShare(block.type, Number(item.count))}%`}
                  onclick={() => logWindow(block.filters.client ? { clientIp: item.value } : { domain: item.value, ...block.filters })}
                  title="查看对应 DNS 日志"
                >
                  <b class="hotspot-position">{index + 1}</b>
                  <span class="hotspot-item-label">
                    {#if block.type === "client"}
                      <span class="hotspot-client-device-icon" title={inferredDeviceType({ deviceType: item.deviceType, note: item.note })}><DeviceGlyph kind={inferredDeviceType({ deviceType: item.deviceType, note: item.note })} /></span>
                      <span class="hotspot-domain-text">{rankingLabel(block.type, item)}</span>
                    {:else}
                      <ServiceLabel descriptor={item.serviceDisplay} {privacy}/>
                      <span class="hotspot-domain-text">{rankingLabel(block.type, item)}</span>
                    {/if}
                  </span>
                  <strong>{number(item.count)}<small>{rankingShare(block.type, Number(item.count)).toFixed(1)}%</small></strong>
                  <i class="hotspot-bar" aria-hidden="true"><em style={`width:${Math.min(100, Math.max(0, Number(item.count) / categoryMax * 100))}%`}></em></i>
                </button>
              {:else}
                <div class="empty compact">暂无数据</div>
              {/each}
            </div>
            {#if (block.items || []).length > 3}
              <button
                class="hotspot-expand"
                aria-expanded={expanded}
                onclick={() => toggleHotspotExpansion(block.type)}
              >{expanded ? "收起至 Top 3" : `展开 Top ${Math.min(10, block.items.length)}`} <span aria-hidden="true">{expanded ? "⌃" : "⌄"}</span></button>
            {/if}
          </article>
        {/each}
      </div>
    </section>

    <article class="panel chart-panel dashboard-trend-unified" use:whenNear={() => { trendVisible = true; scrollTrendToLatest(); }}>
      <div class="panel-title">
        <div><div class="title-with-help"><h2>查询趋势</h2><button class="help-icon" onclick={openMethodology} aria-label="查看趋势说明" title="趋势说明">?</button></div><p>{bucketDescription}{trendScopeDescription ? ` · ${trendScopeDescription}` : data.range.dataStart ? ` · 数据始于 ${localTime(data.range.dataStart)}` : ""}</p></div>
        <div class="trend-panel-actions">
          <div class="panel-title-meta"><span>{number(data.summary.excluded)} 条已排除</span>{#if hasCurrentPartialBucket}<em>末柱截至当前时间</em>{/if}</div>
        </div>
      </div>
      <div class="dashboard-trend-glance" aria-label="本窗口与趋势摘要">
        <div><span>当前窗口查询</span><strong>{number(data.summary.total)}</strong></div>
        <div><span>其中策略拦截</span><strong>{number(data.summary.blocked)}</strong></div>
        <div><span>图表最高柱</span><strong>{number(peakTrendBucket)}</strong></div>
        <div><span>当前分桶速率</span><strong>{currentBucketRate.toFixed(2)} <small>次/秒</small></strong></div>
      </div>
      <div class="chart-legend" aria-label="趋势分类图例">
        {#each chartSegments as segment}<button class={segment.className} class:disabled={hiddenChartSegments.includes(segment.key)} aria-pressed={!hiddenChartSegments.includes(segment.key)} onclick={() => toggleChartSegment(segment.key)}><i></i>{segment.label}</button>{/each}
        <span class="gap"><i></i>停机缺口</span>
      </div>
      {#if !trendVisible}<div class="chart-viewport-placeholder" aria-hidden="true"></div>
      {:else if data.series.some((item: any) => visibleSeriesTotal(item) > 0 || Number(item.gapSeconds) > 0)}
        <div class="trend-scroll" bind:this={trendScroller}>
        <div class="bar-chart" style={`--bar-count:${data.series.length}`} aria-label="DNS 查询分类趋势">
          {#each data.series as item, index}
            <button
              class="bar-column"
              class:has-gap={Number(item.gapSeconds) > 0}
              class:partial={isCurrentPartialBucket(item, index)}
              class:selected={selectedBucket?.start === item.start}
              title={`${beijingRange(item.start, item.end)} · 共 ${number(item.total)} 次${item.gapSeconds ? ` · 缺口 ${gapDuration(item.gapSeconds)}` : ""}`}
              aria-label={`${beijingRange(item.start, item.end)}，共 ${number(item.total)} 次，查看分类详情`}
              onclick={() => selectBucket(item)}
            >
              <span
                class="bar-stack"
                style={`height:${Math.max(2, visibleSeriesTotal(item) / maxSeries * 100)}%`}
              >
                {#each chartSegments as segment}
                  {@const count = segmentCount(item, segment.key)}
                  {#if count > 0 && !hiddenChartSegments.includes(segment.key)}
                    <i
                      class={`bar-segment ${segment.className}`}
                      style={`flex-grow:${count}`}
                    ></i>
                  {/if}
                {/each}
              </span>
              <span
                class:visible={showAxisLabel(index, data.series.length)}
                class="bar-axis-label"
              >{item.label}</span>
            </button>
          {/each}
        </div>
        </div>
      {:else if data.series.some((item: any) => Number(item.total) > 0)}<div class="empty">当前选择的趋势分类没有可见查询，请检查上方分类图例。</div>{:else}<div class="empty">当前时段暂无查询</div>{/if}
    </article>

  {/if}
</section>

{#if methodologyOpen}
  <div class="modal-backdrop" role="presentation" onclick={(event) => event.target === event.currentTarget && closeMethodology()}>
    <div class="modal methodology-modal" role="dialog" aria-modal="true" aria-label="统计口径说明">
      <header><div><span class="eyebrow blue">统计口径</span><h2>指标如何计算</h2></div><button class="close" onclick={closeMethodology}>×</button></header>
      <div class="methodology-list">
        <div><strong>实际解析</strong><p>全部查询扣除策略拦截；格式异常单独统计。</p></div>
        <div><strong>DNS 解析健康率</strong><p>有效解析中，未向客户端返回失败的比例。</p></div>
        <div><strong>解析器原始失败率</strong><p>仅统计 Recursive + ServerFailure，以递归查询为分母。</p></div>
        <div><strong>客户端失败响应率</strong><p>统计全部 ServerFailure，以全部查询为分母。</p></div>
        <div><strong>异常分类</strong><p>分类可能重叠，不能直接相加。</p></div>
        <div><strong>统计排除</strong><p>仅影响统计，原始日志仍可查询。</p></div>
        <div><strong>趋势图</strong><p>横滑浏览时段，点击柱形查看详情；灰色斜纹表示停机缺口。</p></div>
      </div>
    </div>
  </div>
{/if}

{#if ranking}
  <div class="modal-backdrop" role="presentation" onclick={(event) => event.target === event.currentTarget && closeRanking()}>
    <div class="modal ranking-modal" role="dialog" aria-modal="true" aria-label={`${ranking.title}完整列表`}>
      <header>
        <div><span class="eyebrow blue">当前概览时段</span><h2>{ranking.title}</h2></div>
        <button class="close" onclick={closeRanking}>×</button>
      </header>
      {#if rankingError}
        <div class="notice error ranking-notice">{rankingError}<button onclick={() => loadRanking(ranking?.page || 1)}>重试</button></div>
      {:else if rankingLoading && !rankingResult}
        <div class="empty">正在读取完整列表…</div>
      {:else if rankingResult}
        <div class="ranking-summary">
          <span>共 {number(rankingResult.pagination.total)} 项</span>
          <span>{beijingRange(rankingResult.range.start, rankingResult.range.end)}</span>
        </div>
        <div class="ranking-list">
          {#each rankingResult.items as item, index}
            {@const share = rankingResult.queryTotal ? Number(item.count) / Number(rankingResult.queryTotal) * 100 : 0}
            {@const domainState = rankingDomainState(ranking?.type, item)}
            <button
              class:domain-normal={domainState === "normal"}
              class:domain-blocked={domainState === "blocked"}
              class:domain-mixed={domainState === "mixed"}
              style={`--rank-share:${Math.min(100, share)}%`}
              onclick={() => selectRanking(item)}
            >
              <i>{(rankingResult.pagination.page - 1) * rankingResult.pagination.pageSize + index + 1}</i>
              <span>
                <b>{ranking?.type === "client" ? clientLabel(item, privacy) : displayDomain(item.value, privacy)}</b>
                {#if ranking?.type === "all_domain"}
                  <small class={`domain-status ${domainState}`}><em></em>{rankingDomainDetail(ranking.type, item)}</small>
                {:else if item.note && !privacy}<small>{item.value}</small>{/if}
              </span>
              <strong>{number(item.count)} 次<small>{share.toFixed(1)}%</small></strong>
            </button>
          {:else}<div class="empty">当前时段暂无数据</div>{/each}
        </div>
        <div class="ranking-pagination">
          <button disabled={rankingResult.pagination.page <= 1 || rankingLoading} onclick={() => loadRanking(rankingResult.pagination.page - 1)}>上一页</button>
          <span>第 {rankingResult.pagination.page} / {Math.max(1, Math.ceil(rankingResult.pagination.total / rankingResult.pagination.pageSize))} 页</span>
          <button disabled={!rankingResult.pagination.hasNext || rankingLoading} onclick={() => loadRanking(rankingResult.pagination.page + 1)}>下一页</button>
        </div>
      {/if}
    </div>
  </div>
{/if}

{#if selectedBucket}
  <div class="modal-backdrop" role="presentation" onclick={(event) => event.target === event.currentTarget && closeBucket()}>
    <div class="modal bucket-modal" class:analysis-open={bucketAnalysis} role="dialog" aria-modal="true" aria-label="时间柱分类详情">
      <header>
        <div>
          <span class="eyebrow blue">{bucketAnalysis ? "按需诊断" : "趋势分桶"}</span>
          <h2>{bucketAnalysis?.title || beijingRange(selectedBucket.start, selectedBucket.end)}</h2>
          {#if bucketAnalysis}<small>{beijingRange(selectedBucket.start, selectedBucket.end)}</small>{/if}
        </div>
        <button class="close" onclick={closeBucket}>×</button>
      </header>
      {#if bucketAnalysis}
        <div class="analysis-toolbar">
          <button onclick={backToBucket}>← 返回分类</button>
          <button class="primary" onclick={() => openBucket({ diagnostic: bucketAnalysis?.diagnostic })}>查看完整日志</button>
        </div>
        {#if bucketAnalysisError}
          <div class="notice error analysis-notice">{bucketAnalysisError}<button onclick={() => analyzeBucket(bucketAnalysis?.diagnostic || "latency_observe", bucketAnalysis?.title || "按需诊断")}>重试</button></div>
        {:else if bucketAnalysisLoading || !bucketAnalysisData}
          <div class="empty">正在分析当前时间段…</div>
        {:else}
          <div class="analysis-body">
            <div class="analysis-summary-grid">
              <div><span>查询数量</span><strong>{number(bucketAnalysisData.summary.total)}</strong></div>
              <div><span>客户端</span><strong>{number(bucketAnalysisData.summary.clients)}</strong></div>
              <div><span>域名</span><strong>{number(bucketAnalysisData.summary.domains)}</strong></div>
              <div><span>平均耗时</span><strong>{latency(bucketAnalysisData.summary.averageRtt)}</strong></div>
              <div><span>中位耗时</span><strong>{latency(bucketAnalysisData.summary.p50Rtt)}</strong></div>
              <div><span>较慢边界</span><strong>{latency(bucketAnalysisData.summary.p95Rtt)}</strong></div>
              <div><span>最慢一次</span><strong>{latency(bucketAnalysisData.summary.maxRtt)}</strong></div>
            </div>

            {#if bucketAnalysis.diagnostic === "latency_observe"}
              <section class="analysis-section">
                <h3>响应时间区间</h3>
                <div class="analysis-bars">
                  {#each bucketAnalysisData.latencyBands as item}
                    <div style={`--analysis-share:${item.rate * 100}%`}><span>{item.label}</span><b>{number(item.count)}</b><small>{(item.rate * 100).toFixed(1)}%</small></div>
                  {/each}
                </div>
              </section>
            {:else}
              <section class="analysis-section">
                <h3>严重异常分类</h3>
                <div class="analysis-bars">
                  {#each bucketAnalysisData.breakdown as item}
                    <button style={`--analysis-share:${item.rate * 100}%`} onclick={() => openBucket({ diagnostic: item.value })}>
                      <span>{diagnosticLabels[item.value] || item.value}</span><b>{number(item.count)}</b><small>{(item.rate * 100).toFixed(1)}%</small>
                    </button>
                  {/each}
                </div>
              </section>
            {/if}

            <section class="analysis-section">
              <h3>响应方式</h3>
              <div class="analysis-bars">
                {#each bucketAnalysisData.responseTypes as item}
                  <div style={`--analysis-share:${item.rate * 100}%`}><span>{responseTypeLabels[item.value] || item.value}</span><b>{number(item.count)}</b><small>{(item.rate * 100).toFixed(1)}%</small></div>
                {/each}
              </div>
            </section>

            <div class="analysis-columns">
              <section class="analysis-section">
                <h3>主要客户端</h3>
                <div class="analysis-list">
                  {#each bucketAnalysisData.topClients as item}
                    <button onclick={() => openBucket({ diagnostic: bucketAnalysis?.diagnostic, clientIp: item.value })}>
                      <span><b>{clientLabel(item, privacy)}</b><small>较慢边界 {latency(item.p95Rtt)}</small></span>
                      <strong>{number(item.count)}<small>{(item.rate * 100).toFixed(1)}%</small></strong>
                    </button>
                  {:else}<div class="empty compact">暂无客户端数据</div>{/each}
                </div>
              </section>
              <section class="analysis-section">
                <h3>主要域名</h3>
                <div class="analysis-list">
                  {#each bucketAnalysisData.topDomains as item}
                    <button onclick={() => openBucket({ diagnostic: bucketAnalysis?.diagnostic, domain: item.value })}>
                      <span><b>{displayDomain(item.value, privacy)}</b><small>较慢边界 {latency(item.p95Rtt)}</small></span>
                      <strong>{number(item.count)}<small>{(item.rate * 100).toFixed(1)}%</small></strong>
                    </button>
                  {:else}<div class="empty compact">暂无域名数据</div>{/each}
                </div>
              </section>
            </div>

            <section class="analysis-section">
              <h3>主要发生时段</h3>
              <div class="analysis-peak-list">
                {#each bucketAnalysisData.peakTimes as item}
                  <button onclick={() => openBucket({ diagnostic: bucketAnalysis?.diagnostic, from: item.start, to: item.end })}>
                    <span>{localTime(item.start)}</span><b>{number(item.count)} 次</b><small>平均 {latency(item.averageRtt)}</small>
                  </button>
                {:else}<div class="empty compact">暂无时段数据</div>{/each}
              </div>
            </section>
          </div>
        {/if}
      {:else}
        <div class="bucket-health-summary">
          <div><span>全部查询</span><strong>{number(selectedBucket.total)}</strong><small>包含策略拦截</small></div>
          <div><span>实际解析</span><strong>{number(bucketActual(selectedBucket))}</strong><small>排除已拦截</small></div>
          <div class="good"><span>DNS 解析健康率</span><strong>{bucketValid(selectedBucket) ? `${(bucketHealthy(selectedBucket) / bucketValid(selectedBucket) * 100).toFixed(2)}%` : "—"}</strong><small>{number(bucketHealthy(selectedBucket))} / {number(bucketValid(selectedBucket))} 次有效请求</small></div>
          <div><span>需关注</span><strong>{number(bucketAttention(selectedBucket))}</strong><small>{bucketActual(selectedBucket) ? (bucketAttention(selectedBucket) / bucketActual(selectedBucket) * 100).toFixed(2) : "0.00"}%</small></div>
        </div>
        {#if selectedBucket.gapSeconds}
          <div class="bucket-gap-note">该时段包含 {gapDuration(selectedBucket.gapSeconds)} 查询台停机缺口，统计仅覆盖实际收到的数据。</div>
        {/if}
        <div class="bucket-summary">分类比例除“已拦截”外，均按实际解析量计算</div>
        <div class="bucket-list">
          <button onclick={() => openBucket()}><i class="all"></i><span><b>全部查询</b><small>当前时间段</small></span><strong>{number(selectedBucket.total)}<small>100%</small></strong></button>
          {#each chartSegments as segment}
            {@const count = segmentCount(selectedBucket, segment.key)}
            <button disabled={count <= 0} onclick={() => openBucket(segment.filter)}>
              <i class={segment.className}></i>
              <span><b>{segment.label}</b><small>{segment.key === "blocked" ? "占全部查询" : "占实际解析"}</small></span>
              <strong>{number(count)}<small>{segmentShare(selectedBucket, segment, count).toFixed(1)}%</small></strong>
            </button>
          {/each}
        </div>
        <div class="bucket-analysis-actions">
          <button disabled={!selectedBucket.latencyObserve} onclick={() => analyzeBucket("latency_observe", "延迟来源分析")}>分析延迟来源</button>
          <button disabled={!selectedBucket.severe} onclick={() => analyzeBucket("severe", "严重异常拆解")}>拆解严重异常</button>
        </div>
      {/if}
    </div>
  </div>
{/if}
