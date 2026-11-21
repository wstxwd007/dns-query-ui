<script lang="ts">
  import PageHeading from "./ui/PageHeading.svelte";
  import UiState from "./ui/UiState.svelte";
  import { onMount } from "svelte";
  import { diagnosticLabels, latency, localTime, number } from "../lib/api";
  import {
    fetchMaintenanceCurrent, fetchMaintenanceHistory, maintenanceSnapshot
  } from "../lib/maintenance-cache";
  import { pushLayerHistory, readNavigationState, requestLayerBack } from "../lib/navigation";
  import { displayDomain } from "../lib/privacy";

  let { onOpenLogs, onOpenSettings, initialRange = "24h", initialSection = "current", refreshToken = 0, onRangeChange = () => {}, onSectionChange = () => {}, privacy = false, autoRefresh = true }: {
    onOpenLogs: (filters?: Record<string, unknown>) => void;
    onOpenSettings: (tab?: string) => void;
    initialRange?: string;
    initialSection?: string;
    refreshToken?: number;
    onRangeChange?: (value: string) => void;
    onSectionChange?: (value: string) => void;
    privacy?: boolean;
    autoRefresh?: boolean;
  } = $props();

  let range = $state("24h");
  let data: any = $state(null);
  let initialLoading = $state(true);
  let currentLoading = $state(false);
  let historyLoading = $state(false);
  let currentError = $state("");
  let historyError = $state("");
  let currentRequestId = 0;
  let historyRequestId = 0;
  let currentController: AbortController | null = null;
  let historyController: AbortController | null = null;
  let refreshTimer: ReturnType<typeof setInterval> | null = null;
  let hiddenTrendSegments = $state<string[]>([]);
  let mounted = $state(false);
  let appliedRange = "";
  let appliedRefreshToken = -1;
  let trendScroller: HTMLDivElement | null = $state(null);
  let activeSection = $state("current");
  let sectionTransition = $state<"forward" | "backward" | "">("");
  let sectionTransitionTimer: ReturnType<typeof setTimeout> | null = null;
  let maintenanceHelpOpen = $state(false);
  const ranges = [["1h", "1 小时"], ["24h", "1 天"], ["7d", "1 周"], ["30d", "1 月"], ["1y", "1 年"]];
  const maintenanceSectionOrder = ["current", "history"];
  const maintenanceSections = [["current", "当前状态"], ["history", "历史分析"]];
  const trendSegments = [
    { key: "warningSlow", label: "注意", className: "attention", diagnostic: "warning_slow" },
    { key: "errorCount", label: "错误", className: "error", diagnostic: "abnormal" },
    { key: "criticalSlow", label: "严重", className: "critical", diagnostic: "critical_slow" }
  ];

  const percent = (value: unknown) => {
    if (value === null || value === undefined || value === "") return "—";
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "—";
    const digits = amount > 0 && amount < 0.001 ? 3 : 2;
    return `${(amount * 100).toFixed(digits)}%`;
  };
  const signedPercentPoint = (value: unknown) => {
    if (value === null || value === undefined || value === "") return "—";
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "—";
    const sign = amount > 0 ? "+" : "";
    return `${sign}${(amount * 100).toFixed(2)} 个百分点`;
  };
  const signedLatency = (value: unknown) => {
    if (value === null || value === undefined || value === "") return "—";
    const amount = Number(value);
    if (!Number.isFinite(amount)) return "—";
    const sign = amount > 0 ? "+" : "";
    return `${sign}${amount.toFixed(0)} ms`;
  };
  const duration = (seconds: unknown) => {
    const amount = Math.max(0, Number(seconds || 0));
    if (amount < 60) return `${Math.round(amount)} 秒`;
    if (amount < 3600) return `${Math.round(amount / 60)} 分钟`;
    if (amount < 86400) return `${(amount / 3600).toFixed(amount < 36000 ? 1 : 0)} 小时`;
    return `${(amount / 86400).toFixed(amount < 864000 ? 1 : 0)} 天`;
  };
  const statusLabels: Record<string, string> = {
    healthy: "正常",
    observe: "观察",
    warning: "警告",
    critical: "严重",
    incomplete: "数据不完整"
  };
  const trendLabels: Record<string, string> = {
    rising: "正在升高",
    falling: "正在下降",
    stable: "基本稳定",
    recovered: "当前已停止",
    incomplete: "暂停对比"
  };
  const trendLabel = (health: any) => health?.status === "observe" && health?.trend === "rising"
    ? "较前时段增加"
    : trendLabels[health?.trend] || "基本稳定";
  const eventLabels: Record<string, string> = {
    ongoing: "进行中",
    recurring: "反复出现",
    recovered: "已恢复"
  };
  const historyConclusion = $derived.by(() => {
    const history = data?.history;
    if (!history) return null;
    const actionable = Number(history.summary?.actionable || 0);
    const gapCount = Number(history.completeness?.gapCount || 0);
    const issueCount = Number(history.issues?.length || 0);
    if (actionable > 0 || issueCount > 0) return {
      level: "warning",
      title: `选定范围有 ${number(actionable)} 次请求需要处理`,
      description: `${number(issueCount)} 类问题需要检查；下方趋势和项目列表保留完整证据。`
    };
    if (gapCount > 0) return {
      level: "incomplete",
      title: `选定范围存在 ${number(gapCount)} 个数据缺口`,
      description: "DNS 事件未显示明确异常，但缺口期间的数据无法补齐。"
    };
    return {
      level: "healthy",
      title: "选定范围未发现需处理的 DNS 事件",
      description: history.observations?.length ? `另有 ${number(history.observations.length)} 类观察项，不计入 DNS 故障率。` : "趋势与响应时间分布保持可供核查。"
    };
  });

  async function loadInitial() {
    const snapshot = maintenanceSnapshot(range);
    if (snapshot.current || snapshot.history) {
      data = { ...(snapshot.current || {}), history: snapshot.history?.history };
      initialLoading = false;
      if (snapshot.history) scrollTrendToLatest();
    } else {
      initialLoading = true;
    }
    currentError = "";
    historyError = "";
    const requests: Promise<void>[] = [];
    if (!snapshot.currentFresh) requests.push(loadCurrent(Boolean(snapshot.current)));
    if (!snapshot.historyFresh) requests.push(loadHistory(Boolean(snapshot.history)));
    await Promise.allSettled(requests);
    initialLoading = false;
    restoreSectionScroll(activeSection);
  }
  async function loadCurrent(silent = false, force = false) {
    const id = ++currentRequestId;
    if (force) {
      currentController?.abort();
      currentController = new AbortController();
    }
    if (!silent) currentLoading = true;
    currentError = "";
    try {
      const response = await fetchMaintenanceCurrent({ force, signal: force ? currentController?.signal : undefined });
      if (id === currentRequestId) data = { ...data, ...response, history: data?.history };
    } catch (cause: any) {
      if (cause.name !== "AbortError" && id === currentRequestId) currentError = cause.message;
    } finally {
      if (id === currentRequestId) currentLoading = false;
    }
  }
  async function loadHistory(silent = false, force = false) {
    const id = ++historyRequestId;
    if (force) {
      historyController?.abort();
      historyController = new AbortController();
    }
    if (!silent) historyLoading = true;
    historyError = "";
    try {
      const response = await fetchMaintenanceHistory(range, { force, signal: force ? historyController?.signal : undefined });
      if (id === historyRequestId) {
        data = { ...data, history: response.history };
        scrollTrendToLatest();
      }
    } catch (cause: any) {
      if (cause.name !== "AbortError" && id === historyRequestId) historyError = cause.message;
    } finally {
      if (id === historyRequestId) historyLoading = false;
    }
  }
  function refreshAll() {
    void loadCurrent(false, true);
    void loadHistory(false, true);
  }
  function scrollTrendToLatest() {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      trendScroller?.scrollTo({ left: trendScroller.scrollWidth, behavior: "auto" });
    }));
  }
  function chooseRange(value: string) {
    if (value === range) return;
    range = value;
    appliedRange = value;
    onRangeChange(value);
    const snapshot = maintenanceSnapshot(value);
    if (snapshot.history) {
      data = { ...data, history: snapshot.history.history };
      scrollTrendToLatest();
    }
    void loadHistory(Boolean(snapshot.history));
  }
  function scrollKey(section = activeSection) {
    return `dns-query-maintenance-scroll-${section}`;
  }
  function saveSectionScroll() {
    sessionStorage.setItem(scrollKey(), String(Math.max(0, window.scrollY)));
  }
  function restoreSectionScroll(section: string) {
    const saved = Number(sessionStorage.getItem(scrollKey(section)) || 0);
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: saved, behavior: "auto" })));
  }
  function switchMaintenanceSection(next: string, button?: HTMLButtonElement) {
    if (!maintenanceSectionOrder.includes(next)) return;
    if (next === activeSection) {
      button?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      return;
    }
    saveSectionScroll();
    const previousIndex = maintenanceSectionOrder.indexOf(activeSection);
    activeSection = next;
    onSectionChange(next);
    sectionTransition = maintenanceSectionOrder.indexOf(next) > previousIndex ? "forward" : "backward";
    if (sectionTransitionTimer) clearTimeout(sectionTransitionTimer);
    sectionTransitionTimer = setTimeout(() => sectionTransition = "", 190);
    button?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    restoreSectionScroll(next);
  }
  function openMaintenanceHelp() {
    if (maintenanceHelpOpen) return;
    maintenanceHelpOpen = true;
    pushLayerHistory("maintenance", "maintenance-help");
  }
  function finishMaintenanceHelpClose() {
    maintenanceHelpOpen = false;
  }
  function closeMaintenanceHelp() {
    if (!requestLayerBack("maintenance-help")) finishMaintenanceHelpClose();
  }
  function openHistoryDiagnostic(diagnostic: string) {
    onOpenLogs({ from: data?.history?.range?.start, to: data?.history?.range?.end, diagnostic });
  }
  function openCurrentDiagnostic(diagnostic = "abnormal") {
    if (diagnostic === "abnormal" && data?.health?.formatOnly) diagnostic = "client_format_error";
    const end = new Date(data?.current?.generatedAt || Date.now());
    const start = new Date(end.getTime() - 15 * 60000);
    onOpenLogs({ from: start.toISOString(), to: end.toISOString(), diagnostic });
  }
  function openIncident(incident: any) {
    onOpenLogs({
      from: incident.from || data?.history?.incidentRange?.start,
      to: incident.to || data?.history?.incidentRange?.end,
      diagnostic: incident.type,
      domain: incident.domain
    });
  }
  function toggleTrendSegment(key: string) {
    hiddenTrendSegments = hiddenTrendSegments.includes(key)
      ? hiddenTrendSegments.filter((item) => item !== key)
      : [...hiddenTrendSegments, key];
  }
  function trendSegmentCount(item: any, key: string) {
    return hiddenTrendSegments.includes(key) ? 0 : Math.max(0, Number(item?.[key] || 0));
  }
  function visibleTrendTotal(item: any) {
    return trendSegments.reduce((sum, segment) => sum + trendSegmentCount(item, segment.key), 0);
  }
  function isCurrentHistoryBucket(item: any, index: number) {
    if (index !== (data?.history?.trend?.length || 0) - 1) return false;
    const end = new Date(item?.end || 0).getTime();
    return Number.isFinite(end) && Math.abs(Date.now() - end) < 5 * 60000;
  }
  const activeIncidents = $derived(data?.incidents?.filter((item: any) => item.status !== "recovered") || []);
  const recoveredIncidents = $derived(data?.history?.incidents?.filter((item: any) => item.status === "recovered") || []);
  const maxTrendTotal = $derived(Math.max(...(data?.history?.trend || []).map((item: any) => visibleTrendTotal(item)), 1));

  onMount(() => {
    range = initialRange;
    activeSection = maintenanceSectionOrder.includes(initialSection) ? initialSection : "current";
    appliedRange = initialRange;
    appliedRefreshToken = refreshToken;
    mounted = true;
    void loadInitial();
    if (autoRefresh) refreshTimer = setInterval(() => void loadCurrent(true, true), 60000);
    const restoreLayer = (event: PopStateEvent) => {
      if (readNavigationState(event.state)?.layer !== "maintenance-help") finishMaintenanceHelpClose();
    };
    window.addEventListener("popstate", restoreLayer);
    restoreSectionScroll(activeSection);
    return () => {
      saveSectionScroll();
      if (refreshTimer) clearInterval(refreshTimer);
      window.removeEventListener("popstate", restoreLayer);
      currentController?.abort();
      historyController?.abort();
      if (sectionTransitionTimer) clearTimeout(sectionTransitionTimer);
    };
  });
  $effect(() => {
    const nextRange = initialRange;
    if (!mounted || nextRange === appliedRange) return;
    appliedRange = nextRange;
    chooseRange(nextRange);
  });
  $effect(() => {
    const nextSection = maintenanceSectionOrder.includes(initialSection) ? initialSection : "current";
    if (!mounted || nextSection === activeSection) return;
    switchMaintenanceSection(nextSection);
  });
  $effect(() => {
    const nextToken = refreshToken;
    if (!mounted || nextToken === appliedRefreshToken) return;
    appliedRefreshToken = nextToken;
    refreshAll();
  });
</script>

<section class="page maintenance-page" aria-label="系统维护">
  <PageHeading title="系统维护" eyebrow="DIAGNOSTICS" description="当前状态与历史分析分开观察，沿用原诊断规则。"/>
  <nav class="context-tabs page-category-tabs maintenance-category-tabs" aria-label="系统维护分类">
    {#each maintenanceSections as item}
      <button
        class:active={activeSection === item[0]}
        aria-current={activeSection === item[0] ? "page" : undefined}
        onclick={(event) => switchMaintenanceSection(item[0], event.currentTarget)}
      >{item[1]}</button>
    {/each}
  </nav>
  {#if activeSection === "current"}
    <div class="page-toolbar maintenance-toolbar">
      <div class="toolbar-note-with-help"><span class="toolbar-note">当前状态：最近 15 分钟</span><button class="help-icon" onclick={openMaintenanceHelp} aria-label="查看维护口径说明" title="维护口径说明">?</button></div>
      <div class="heading-buttons">
        <button onclick={() => onOpenSettings("analysis")}>统计排除</button>
      </div>
    </div>
  {/if}

  {#if currentError}<div class="notice error">{currentError}<button onclick={() => loadCurrent(false, true)}>重试</button></div>{/if}
  {#if initialLoading && !data}<UiState kind="loading" title="正在读取诊断数据…" detail="当前与历史各自读取，保留原诊断口径。"/>{/if}

  {#if data}
    {#if activeSection === "current" && data.health}
    <div id="maintenance-current" class="maintenance-section-page maintenance-anchor" class:section-forward={sectionTransition === "forward"} class:section-backward={sectionTransition === "backward"}>
    <article class={`health-overview ${data.health.status}`}>
      <div class="health-summary">
        <div class="health-icon">{data.health.serviceStatus === "healthy" ? "✓" : data.health.status === "observe" ? "·" : data.health.status === "incomplete" ? "?" : "!"}</div>
        <div>
          <div class="health-kicker"><span>当前 DNS 服务</span><b class:service-healthy={data.health.serviceStatus === "healthy"}>{statusLabels[data.health.serviceStatus || data.health.status]}</b><em class={`trend ${data.health.trend}`}>{data.health.formatOnly ? "客户端请求观察" : trendLabel(data.health)}</em></div>
          <h2>{data.health.title}</h2>
          <p>{data.health.conclusion}</p>
        </div>
      </div>
      <div class="health-numbers">
        <div><span>最近 15 分钟</span><strong>{number(data.current.current15.total)}</strong><small>次查询</small></div>
        <div><span>需关注</span><strong>{number(data.current.current15.attention ?? data.current.current15.actionable)}</strong><small>{number(data.current.current15.actionable)} 次需处理 · {number(data.current.current15.clientFormatAttention)} 次格式观察</small></div>
        <div><span>客户端失败响应</span><strong>{number(data.current.current15.clientFailureResponses)}</strong><small>{number(data.current.current15.originalFailureQueries)} 次原始 · {number(data.current.current15.cachedFailureResponses)} 次缓存</small></div>
        <div><span>影响范围</span><strong>{number(data.current.current15.attentionAffectedClients ?? data.current.current15.affectedClients)} / {number(data.current.current15.attentionAffectedDomains ?? data.current.current15.affectedDomains)}</strong><small>客户端 / 域名</small></div>
        <div class="last-anomaly"><span>最后关注项</span><strong class="compact-time">{data.current.current15.lastAttentionAt ? localTime(data.current.current15.lastAttentionAt) : "—"}</strong><small>{data.health.sampleSufficient ? "15 分钟样本充足" : "样本较少，结合 1 小时判断"}</small></div>
      </div>
      <div class="health-actions">
        <span>每 60 秒自动更新</span>
        <button onclick={() => openCurrentDiagnostic()}>查看当前日志</button>
      </div>
    </article>

    <div class="comparison-grid">
      <article>
        <span>DNS 需处理请求率</span>
        <strong>{percent(data.current.current15.actionableRate)}</strong>
        <small class:up={data.health.rateDelta > 0} class:down={data.health.rateDelta < 0}>较前 15 分钟 {signedPercentPoint(data.health.rateDelta)}</small>
      </article>
      <article>
        <span>解析器原始失败率</span>
        <strong>{percent(data.current.current15.resolverFailureRate)}</strong>
        <small>{number(data.current.current15.originalFailureQueries)} 次原始递归失败 · 按递归查询数计算</small>
      </article>
      <article>
        <span>客户端失败响应率</span>
        <strong>{percent(data.current.current15.clientFailureResponseRate)}</strong>
        <small>{number(data.current.current15.clientFailureResponses)} 次 ServerFailure · 按全部查询数计算</small>
      </article>
      <article>
        <span>较慢边界</span>
        <strong>{latency(data.current.current15.p95Rtt)}</strong>
        <small class:up={data.health.p95Delta > 0} class:down={data.health.p95Delta < 0}>95% 查询低于此值 · 较前 15 分钟 {signedLatency(data.health.p95Delta)}</small>
      </article>
      <article class="baseline-card" class:building={Number(data.health.baselineSamples) < 3}>
        <span>7 天同时段基线</span>
        <strong>{Number(data.health.baselineSamples) >= 3 ? percent(data.health.baselineRate) : "建立中"}</strong>
        <small>{Number(data.health.baselineSamples) >= 3
          ? `${number(data.health.baselineSamples)} 个有效样本 · P95 ${latency(data.health.baselineP95Rtt)}${data.health.baselineGapSamples ? ` · 跳过 ${number(data.health.baselineGapSamples)} 个缺口样本` : ""}`
          : `已收集 ${number(data.health.baselineSamples)} / 7 个同时段样本${data.health.baselineGapSamples ? ` · 跳过 ${number(data.health.baselineGapSamples)} 个缺口样本` : ""}`}</small>
      </article>
    </div>

    <article class="panel incident-panel">
      <div class="panel-title">
        <div><h2>当前异常事件</h2><p>合并重复记录，显示仍在持续的异常</p></div>
        <button class="text-button" onclick={() => openCurrentDiagnostic()}>全部日志</button>
      </div>
      <div class="incident-list">
        {#if data.current.clientFormatAlert?.active}
          <button class="incident-row warning" onclick={() => openCurrentDiagnostic("client_format_error")}>
            <i></i>
            <div class="incident-main">
              <div><strong>客户端异常请求激增</strong><span class="event-status recurring">需要检查</span></div>
              <b>{number(data.current.clientFormatAlert.clients)} 个客户端</b>
              <p>设备持续提交无效名称或完整 URL，请检查对应应用的 DNS 配置。</p>
            </div>
            <div class="incident-impact">
              <strong>{number(data.current.clientFormatAlert.count)} 次</strong>
              <span>{number(data.current.clientFormatAlert.domains)} 个异常名称</span>
              <time>{localTime(data.current.clientFormatAlert.lastAt)}</time>
            </div>
          </button>
        {/if}
        {#each activeIncidents as incident}
          <button class={`incident-row ${incident.severity}`} onclick={() => openIncident(incident)}>
            <i></i>
            <div class="incident-main">
              <div><strong>{incident.title}</strong><span class={`event-status ${incident.status}`}>{eventLabels[incident.status]}</span></div>
              <b>{displayDomain(incident.domain, privacy)}</b>
              <p>{incident.cause}</p>
            </div>
            <div class="incident-impact">
              <strong>{number(incident.count)} 次</strong>
              <span>{number(incident.clients)} 个客户端</span>
              <time>{localTime(incident.lastAt)}</time>
            </div>
          </button>
        {:else}
          {#if !data.current.clientFormatAlert?.active}<div class="empty incident-empty">当前没有持续中的异常事件</div>{/if}
        {/each}
      </div>
    </article>
    </div>
    {:else if activeSection === "current"}
      <div class="panel empty">正在读取当前诊断…</div>
    {:else if data.history}
    <div id="maintenance-history" class="maintenance-section-page maintenance-anchor" class:section-forward={sectionTransition === "forward"} class:section-backward={sectionTransition === "backward"}>
    <div class="history-heading">
      <div><span class="eyebrow blue">历史分析</span><h2>{historyLoading ? `正在读取${ranges.find((item) => item[0] === range)?.[1] || "历史"}…` : data.history.range.label}</h2></div>
    </div>

    {#if historyError}<div class="notice error">{historyError}<button onclick={() => loadHistory(false, true)}>重试</button></div>{/if}
    <div class="history-results" class:history-loading={historyLoading} aria-busy={historyLoading}>
    {#if historyConclusion}
      <article class={`history-conclusion ${historyConclusion.level}`}>
        <div><span>历史结论</span><h3>{historyConclusion.title}</h3><p>{historyConclusion.description}</p></div>
        <button onclick={() => openHistoryDiagnostic(historyConclusion.level === "warning" ? "abnormal" : "normal")}>查看对应日志</button>
      </article>
    {/if}
    <article class="panel trend-panel">
      <div class="panel-title">
        <div><h2>维护事件趋势</h2><p>按严重程度拆分{data.history.range.trendStart && data.history.range.trendStart !== data.history.range.start ? ` · 始于 ${localTime(data.history.range.trendStart)}` : data.history.range.dataStart ? ` · 数据始于 ${localTime(data.history.range.dataStart)}` : ""}</p></div>
        <div class="trend-panel-actions">
          <strong>{number(data.history.summary.actionable)} 次 · {percent(data.history.summary.actionableRate)}</strong>
        </div>
      </div>
      <div class="maintenance-trend-legend" aria-label="维护趋势图例">
        {#each trendSegments as segment}
          <button class={segment.className} class:disabled={hiddenTrendSegments.includes(segment.key)} aria-pressed={!hiddenTrendSegments.includes(segment.key)} onclick={() => toggleTrendSegment(segment.key)}><i></i>{segment.label}</button>
        {/each}
        <span class="gap"><i></i>停机缺口</span>
      </div>
      <div class="trend-scroll" bind:this={trendScroller}>
      <div class="maintenance-trend">
        {#each data.history.trend as item, index}
          <button
            class:has-gap={Number(item.gapSeconds) > 0}
            class:partial={isCurrentHistoryBucket(item, index)}
            title={`${item.label}：${number(item.actionable)} 次，${percent(item.actionableRate)}${item.gapSeconds ? `；停机缺口 ${duration(item.gapSeconds)}` : ""}`}
            onclick={() => onOpenLogs({ from: item.start, to: item.end, diagnostic: "abnormal" })}
          >
            <div class="trend-column">
              <span class="maintenance-trend-stack" style={`height:${Math.max(3, visibleTrendTotal(item) / maxTrendTotal * 100)}%`}>
                {#each trendSegments as segment}
                  {@const count = trendSegmentCount(item, segment.key)}
                  {#if count}<i class={segment.className} style={`flex-grow:${count}`}></i>{/if}
                {/each}
              </span>
            </div>
            <b>{item.actionable ? percent(item.actionableRate) : "0"}</b>
            <span>{item.label}</span>
          </button>
        {/each}
      </div>
      </div>
    </article>

    {#if data.history.completeness?.gapCount}
      <article class="panel gap-panel">
        <div class="panel-title">
          <div><h2>数据缺口</h2><p>停机期间不补日志，趋势图以灰色斜纹标记。</p></div>
          <strong>{number(data.history.completeness.gapCount)} 个 · {duration(data.history.completeness.gapSeconds)}</strong>
        </div>
        <div class="gap-list">
          {#each data.history.completeness.gaps.slice(-10).reverse() as gap}
            <div>
              <i></i>
              <span><b>查询台停止</b><small>{localTime(gap.start)} — {localTime(gap.end)}</small></span>
              <strong>{duration((new Date(gap.end).getTime() - new Date(gap.start).getTime()) / 1000)}</strong>
            </div>
          {/each}
        </div>
      </article>
    {/if}

    <div class="maintenance-columns">
      <article class="panel">
        <div class="panel-title"><div><h2>需处理项目</h2><p>失败和不低于 500 ms 的查询</p></div></div>
        <div class="maintenance-item-list">
          {#each data.history.issues as issue}
            <button onclick={() => openHistoryDiagnostic(issue.type)}>
              <i class={issue.severity}>!</i>
              <div>
                <strong>{issue.title}</strong><p>{issue.hint}</p>
                {#if issue.type === "upstream_resolution_failure"}
                  <small>{number(issue.originalFailureQueries)} 次原始失败 · {number(issue.failureIncidents)} 个事件 · {number(issue.cachedFailureResponses)} 次缓存响应</small>
                {:else}
                  <small>{number(issue.clients)} 个客户端 · {number(issue.domains)} 个域名</small>
                {/if}
              </div>
              <b>{number(issue.count)}<small>{percent(issue.rate)}</small></b>
            </button>
          {:else}<div class="empty">选定范围没有需处理项目</div>{/each}
        </div>
      </article>

      <article class="panel">
        <div class="panel-title"><div><h2>观察项目</h2><p>仅供观察，不计入 DNS 故障率</p></div></div>
        <div class="maintenance-item-list observation-list">
          {#each data.history.observations as issue}
            <button onclick={() => openHistoryDiagnostic(issue.type)}>
              <i>i</i>
              <div><strong>{issue.title}</strong><p>{issue.hint}</p><small>{number(issue.clients)} 个客户端 · {number(issue.domains)} 个域名</small></div>
              <b>{number(issue.count)}<small>{percent(issue.rate)}</small></b>
            </button>
          {:else}<div class="empty">选定范围没有观察项目</div>{/each}
        </div>
      </article>
    </div>

    <article class="panel latency-panel">
      <div class="panel-title">
        <div><h2>响应时间分布</h2><p>P50、P95、P99 与最慢响应</p></div>
        <button class="text-button" onclick={() => openHistoryDiagnostic("warning_slow")}>慢查询日志</button>
      </div>
      <div class="latency-grid">
        <div><span>常规响应</span><strong>{latency(data.history.summary.p50Rtt)}</strong><small>P50 · 50% 查询不超过此时间</small></div>
        <div><span>较慢边界</span><strong>{latency(data.history.summary.p95Rtt)}</strong><small>P95 · 95% 查询不超过此时间</small></div>
        <div><span>极慢边界</span><strong>{latency(data.history.summary.p99Rtt)}</strong><small>P99 · 99% 查询不超过此时间</small></div>
        <div><span>最慢一次</span><strong>{latency(data.history.summary.maxRtt)}</strong><small>当前范围内最慢查询</small></div>
        <div><span>缓存命中率</span><strong>{percent(data.history.summary.cacheHitRate)}</strong><small>无需访问上游的查询占比</small></div>
      </div>
    </article>

    {#if recoveredIncidents.length}
      <article class="panel recovered-panel">
        <div class="panel-title"><div><h2>最近结束事件</h2><p>后续成功即确认恢复；10 分钟未再出现则标记停止。</p></div></div>
        <div class="recovered-list">
          {#each recoveredIncidents.slice(0, 10) as incident}
            <button onclick={() => openIncident(incident)}>
              <span class={`tag diag ${incident.type}`}>{diagnosticLabels[incident.type] || incident.title}</span>
              <b>{displayDomain(incident.domain, privacy)}</b>
              <small>{number(incident.count)} 次 · {incident.recoveryType === "confirmed" ? `恢复 ${localTime(incident.recoveredAt)}` : `最后 ${localTime(incident.lastAt)}`}</small>
              <em class:quiet={incident.recoveryType !== "confirmed"}>{incident.recoveryType === "confirmed" ? "已确认恢复" : "已停止出现"}</em>
            </button>
          {/each}
        </div>
      </article>
    {/if}
    </div>
    </div>
    {:else}
      <div class="panel empty">正在读取历史分析…</div>
    {/if}
  {/if}
</section>

{#if maintenanceHelpOpen}
  <div class="modal-backdrop" role="presentation" onclick={(event) => event.target === event.currentTarget && closeMaintenanceHelp()}>
    <div class="modal maintenance-help-modal" role="dialog" aria-modal="true" aria-label="维护口径说明">
      <header><div><span class="eyebrow blue">系统维护</span><h2>维护口径</h2></div><button class="close" onclick={closeMaintenanceHelp}>×</button></header>
      <div class="maintenance-help-body methodology-list">
        <div><strong>当前状态</strong><p>始终分析最近 15 分钟，不随顶栏时间变化。</p></div>
        <div><strong>历史分析</strong><p>顶栏时间仅控制历史趋势、项目和响应时间分布。</p></div>
        <div><strong>趋势图</strong><p>横滑浏览时段，点击柱形查看对应日志；灰色斜纹表示停机缺口。</p></div>
      </div>
    </div>
  </div>
{/if}
