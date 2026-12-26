<script lang="ts">
  import DqiLogDisplay from "./ui/DqiLogDisplay.svelte";
  import PageHeading from "./ui/PageHeading.svelte";
  import UiState from "./ui/UiState.svelte";
  import { onMount, tick } from "svelte";
  import { SvelteMap } from "svelte/reactivity";
  import {readLogDisplay} from "../lib/log-display-stream";
  import {createLogWindow} from "../lib/log-window.svelte";
  import { api, diagnosticLabels, diagnosticOrder, latency, localTime, number } from "../lib/api";
  import { clientLabel, displayAnswer, displayDomain, maskIp } from "../lib/privacy";
  import DeviceGlyph from "./DeviceGlyph.svelte";
  import { inferredDeviceType } from "../lib/device-type-display";
  import { beijingInputToIso, toBeijingInput } from "../lib/time";
  import {
    pushLayerHistory, readNavigationState, requestLayerBack
  } from "../lib/navigation";
  import LogCard from "./LogCard.svelte";
  import { panelView } from "../lib/dqi-knowledge-panel.mjs";
  import RemoteIcon from "./ui/RemoteIcon.svelte";

  let { initialFilters = {}, source = "", onBack = () => {}, privacy = false, rememberFilters = true, refreshToken = 0, stacked = false }: {
    initialFilters?: Record<string, any>;
    source?: "" | "dashboard" | "behavior" | "maintenance";
    onBack?: () => void;
    privacy?: boolean;
    rememberFilters?: boolean;
    refreshToken?: number;
    stacked?: boolean;
  } = $props();
  const filterStorageKey = "dns-query-log-filters";
  const updateFilterKey = "dnsQueryUiUpdateFilters";
  export function storeUpdateFilters() {
    history.replaceState({
      ...history.state,
      [updateFilterKey]: {filters: $state.snapshot(filters), resultMode}
    }, "");
  }
  const hasInitialFilterValues = () => Object.values(initialFilters).some((value) => value !== "" && value !== undefined && value !== null);
  function rememberedFilters() {
    if (!rememberFilters || hasInitialFilterValues()) return {};
    try {
      const saved = JSON.parse(localStorage.getItem(filterStorageKey) || "{}");
      return saved && typeof saved === "object" ? saved : {};
    } catch {
      return {};
    }
  }
  const createDefaults = () => ({
    from: toBeijingInput(initialFilters.from), to: toBeijingInput(initialFilters.to),
    search: "",
    clientIp: initialFilters.clientIp || "", protocol: "", responseType: initialFilters.responseType || "",
    rcode: initialFilters.rcode || "", diagnostic: initialFilters.diagnostic || "", diagnosticScope: "",
    domain: initialFilters.domain || "", qtype: "", qclass: "", minRtt: initialFilters.minRtt || "",
    page: 1, pageSize: 100, sortBy: initialFilters.sortBy || "timestamp", order: initialFilters.order || "desc",
    includeExcluded: false,
    ...rememberedFilters()
  });
  let filters = $state(createDefaults());
  let result: any = $state.raw(null);
  const emptyRows: any[] = [];
  const rows = $derived((result?.rows ?? emptyRows) as any[]);
  const rowWindow = createLogWindow(() => rows, () => stacked);
  const visibleRows = $derived(rows.slice(rowWindow.range.start, rowWindow.range.end));
  type LogDisplay = {
    status: string; label: string; purposeLabel: string; logoKey?: string | null;
    providerLogoKey?: string | null; notUsageEvidence: boolean;
  };
  const displayById = new SvelteMap<string, LogDisplay>();
  let displayController: AbortController | undefined;
  let displayTimer: ReturnType<typeof setTimeout> | undefined;
  let displayFrame = 0;

  function closeDisplayStream() {
    displayController?.abort();
    displayController = undefined;
    clearTimeout(displayTimer);
    displayTimer = undefined;
    if (displayFrame) cancelAnimationFrame(displayFrame);
    displayFrame = 0;
  }

  function stopDisplay() {
    closeDisplayStream();
    displayById.clear();
  }

  function sameDisplay(previous: LogDisplay | undefined, next: LogDisplay) {
    return previous && previous.status === next.status && previous.label === next.label &&
      previous.purposeLabel === next.purposeLabel && previous.logoKey === next.logoKey &&
      previous.providerLogoKey === next.providerLogoKey && previous.notUsageEvidence === next.notUsageEvidence;
  }

  async function completeDisplay(page: any, id: number) {
    if (typeof page.dqiPage !== "string") return;
    await tick();
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    if (id !== requestId || !mounted || privacy) return;
    const current = displayController = new AbortController();
    const start = rowWindow.range.start;
    const length = Math.min(64, rowWindow.range.end - start);
    const indices = Array.from({length}, (_, offset) => start + offset);
    const pending = new Map<string, LogDisplay>();
    let expiresAt = 0;
    try {
      await readLogDisplay(page.dqiPage, indices, current.signal, update => {
        if (current !== displayController || id !== requestId || privacy) return;
        if (Number.isFinite(update.expiresInMs)) {
          clearTimeout(displayTimer);
          const remaining = Math.max(0, update.expiresInMs!);
          expiresAt = performance.now() + remaining;
          displayTimer = setTimeout(stopDisplay, remaining);
        }
        if (Array.isArray(update.updates)) {
          for (const [index, display] of update.updates) {
            const item = page.rows[index];
            if (!item || !display) continue;
            const next = display as LogDisplay;
            if (sameDisplay(displayById.get(item.id), next)) continue;
            pending.set(item.id, next);
          }
          if (!pending.size || displayFrame) return;
          // Combine adjacent feed frames while retaining per-row subscriptions.
          displayFrame = requestAnimationFrame(() => {
            displayFrame = 0;
            if (current !== displayController || id !== requestId || privacy) return;
            if (performance.now() >= expiresAt) return stopDisplay();
            for (const [rowId, display] of pending) displayById.set(rowId, display);
            pending.clear();
          });
        }
      });
    } catch {
      // Completion is optional. A disconnected lease invalidates its overlay.
    } finally {
      if (current === displayController) stopDisplay();
    }
  }

  $effect(() => {
    if (privacy) stopDisplay();
  });

  let expandedAnswers = $state.raw(new Set<string>());
  let detailsTrigger: HTMLElement | null = null;
  const answerKey = (item: any) => String(item.id) + ":" + String(item.time);
  function toggleAnswer(item: any) {
    const key = answerKey(item);
    const next = new Set(expandedAnswers);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    expandedAnswers = next;
  }
  function navigateRow(event: KeyboardEvent, index: number) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    void rowWindow.focus(index + (event.key === "ArrowDown" ? 1 : -1));
  }
  let incidentResult: any = $state(null);
  let resultMode: "events" | "raw" = $state("raw");
  let loading = $state(false);
  let error = $state("");
  let expanded = $state(false);
  let compactFilterOverride = $state<boolean | null>(null);
  const compactFilters = $derived(compactFilterOverride ?? Boolean(
    source && Object.values(initialFilters).some((value) => value !== "" && value !== undefined && value !== null)
  ));
  let detail: any = $state(null);
  let knowledgeRequest: AbortController | undefined;
  $effect(() => {
    if (privacy) clearKnowledgeRequest();
  });
  let detailLoading = $state(false);
  let live = $state(false);
  let categoryMode = $state<"diagnostics" | "recordTypes" | "responseTypes">("diagnostics");
  let moreDiagnostics = $state(false);
  let pageInput = $state("1");
  let rowIpInfo: Record<string, any[]> = $state({});
  let exclusionRules: any[] = $state([]);
  let liveTimer: ReturnType<typeof setInterval> | null = null;
  let requestId = 0;
  let controller: AbortController | null = null;
  let mounted = $state(false);
  let appliedRefreshToken = -1;
  const failureDiagnostics = new Set([
    "upstream_resolution_failure", "cached_failure_response", "dns_service_failure"
  ]);
  const primaryDiagnosticKeys = [
    "severe", "critical_slow", "warning_slow", "upstream_resolution_failure", "nxdomain_all", "blocked"
  ];
  const secondaryDiagnosticKeys = diagnosticOrder.filter((key) => !primaryDiagnosticKeys.includes(key));
  const filterSummary = $derived([
    filters.from || filters.to
      ? `${filters.from ? filters.from.replace("T", " ") : "不限"} 至 ${filters.to ? filters.to.replace("T", " ") : "不限"}`
      : "全部时间",
    filters.diagnostic ? diagnosticLabels[filters.diagnostic] || filters.diagnostic : "",
    filters.domain ? `域名 ${filters.domain}` : "",
    filters.clientIp ? `客户端 ${filters.clientIp}` : "",
    filters.responseType ? `响应 ${filters.responseType}` : "",
    filters.minRtt ? `耗时 ≥ ${filters.minRtt} ms` : ""
  ].filter(Boolean));
  const totalPages = $derived.by(()=>Math.max(1, Math.ceil(Number(
    resultMode === "events" ? incidentResult?.stats?.events : result?.stats?.total || 0
  ) / Math.max(1, Number(resultMode === "events" ? incidentResult?.pagination?.pageSize : filters.pageSize || 1)))));
  const hasResults = $derived.by(()=>resultMode === "events" ? Boolean(incidentResult) : Boolean(result));

  async function query() {
    const id = ++requestId;
    const started = performance.now();
    // Ignore late projections for the previous query. Its stream can still
    // revoke labels on the old rows until the replacement response arrives.
    controller?.abort();
    controller = new AbortController();
    loading = true;
    error = "";
    const payload: any = { ...filters, dqiProgressive: !privacy };
    if (rememberFilters && !source) {
      const { from: _from, to: _to, page: _page, ...saved } = filters;
      localStorage.setItem(filterStorageKey, JSON.stringify(saved));
    }
    payload.from = beijingInputToIso(filters.from);
    payload.to = beijingInputToIso(filters.to);
    try {
      const [next, nextIncidents] = resultMode === "events"
        ? [null, await api<any>("/api/incidents", { method: "POST", body: JSON.stringify(payload) }, controller.signal)]
        : [await api<any>("/api/query", { method: "POST", body: JSON.stringify(payload) }, controller.signal), null];
      if (id === requestId) {
        if (resultMode === "events") {
          stopDisplay();
          incidentResult = nextIncidents;
        } else {
          closeDisplayStream();
          const hasTicket = !privacy && typeof next.dqiPage === "string";
          const remaining = started + Number(next.dqiInitialLeaseMs) - performance.now();
          if (hasTicket && Number.isFinite(remaining) && remaining > 0) {
            const verified = new Map<string, LogDisplay>();
            for (const row of next.rows) if (row.dqiDisplay) verified.set(row.id, row.dqiDisplay);
            for (const rowId of displayById.keys()) if (!verified.has(rowId)) displayById.delete(rowId);
            for (const [rowId, display] of verified) {
              if (!sameDisplay(displayById.get(rowId), display)) displayById.set(rowId, display);
            }
            // Only the current response's short lease bridges the stream handshake.
            if (displayById.size) displayTimer = setTimeout(stopDisplay, remaining);
          } else {
            displayById.clear();
          }
          result = next;
          if (hasTicket) void completeDisplay(next, id);
          if (expandedAnswers.size) expandedAnswers = new Set(
            (next?.rows ?? []).map(answerKey).filter((key: string) => expandedAnswers.has(key))
          );
          void tick().then(rowWindow.schedule);
        }
        pageInput = String((resultMode === "events" ? nextIncidents?.pagination?.page : next?.pagination?.page) || filters.page || 1);
        rowIpInfo = {};
        if (resultMode === "raw" && !privacy) void loadVisibleIpInfo(next?.rows || [], id);
      }
    } catch (cause: any) {
      if (cause.name !== "AbortError" && id === requestId) error = cause.message;
    } finally {
      if (id === requestId) loading = false;
    }
  }

  async function loadVisibleIpInfo(rows: any[], id: number) {
    const values = [...new Set(rows
      .map((item) => String(item.answer || "").trim())
      .filter((value) => value && value !== "—" && /(?:\d{1,3}\.){3}\d{1,3}|:/.test(value))
    )].slice(0, 16);
    if (!values.length) return;
    try {
      const response = await api<any>("/api/ip-info/batch", {
        method: "POST",
        body: JSON.stringify({ values })
      });
      if (id !== requestId || privacy || !response?.enabled) return;
      const next: Record<string, any[]> = {};
      for (const entry of response.results || []) next[String(entry.value)] = entry.items || [];
      rowIpInfo = next;
    } catch {
      // 归属地是辅助信息，失败不影响日志列表。
    }
  }

  function rowLocation(item: any) {
    const match = (rowIpInfo[String(item.answer || "")] || []).find((entry: any) => entry && !entry.error && entry.public);
    return match ? ipLocation(match) : "";
  }

  function apply() {
    filters.page = 1;
    void query();
  }
  function switchResultMode(mode: "events" | "raw") {
    if (mode === resultMode) return;
    resultMode = mode;
    filters.page = 1;
    pageInput = "1";
    void query();
  }
  function openIncidentRaw(item: any) {
    resultMode = "raw";
    Object.assign(filters, {
      from: toBeijingInput(item.rawFilter?.from || item.firstAt),
      to: toBeijingInput(item.rawFilter?.to || item.lastAt),
      diagnostic: item.rawFilter?.diagnostic || item.type,
      domain: item.rawFilter?.domain || "",
      incidentUpstream: item.rawFilter?.incidentUpstream || "",
      incidentRoute: item.rawFilter?.incidentRoute || "",
      page: 1,
      sortBy: "timestamp",
      order: "desc"
    });
    pageInput = "1";
    compactFilterOverride = true;
    void query();
  }
  const incidentSeverityLabel = (value: string) => ({ critical: "严重", warning: "警告", info: "提示" }[value] || value);
  const incidentStatusLabel = (value: string) => ({ recurring: "持续发生", ongoing: "刚刚发生", stopped: "当前已停止" }[value] || value);
  function reset() {
    localStorage.removeItem(filterStorageKey);
    Object.assign(filters, { ...createDefaults(), from: "", to: "", page: 1 });
    compactFilterOverride = false;
    void query();
  }
  function category(value: string) {
    filters.diagnostic = filters.diagnostic === value ? "" : value;
    apply();
  }
  function diagnosticCount(value: string) {
    const items = result?.stats?.facets?.diagnostics?.items || {};
    if (value === "severe") return ["upstream_resolution_failure", "dns_service_failure", "refused", "protocol_error", "critical_slow"]
      .reduce((sum, key) => sum + Number(items[key] || 0), 0);
    if (value === "nxdomain_all") return Number(items.nxdomain || 0) + Number(items.ptr_nxdomain || 0);
    return Number(items[value] || 0);
  }
  function recordCategory(value: string) {
    filters.qtype = filters.qtype === value ? "" : value;
    apply();
  }
  function responseCategory(value: string) {
    filters.responseType = filters.responseType === value ? "" : value;
    apply();
  }
  function openDetail(item: any) {
    clearKnowledgeRequest();
    if (!detail) {
      pushLayerHistory("logs", "log-detail");
      detailsTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    detail = {
      item, raw: null, error: "", showRaw: false, message: "", context: null, contextLoading: false,
      ipInfo: null, ipInfoLoading: false, ipInfoError: ""
    };
    if (failureDiagnostics.has(item.diagnostic)) void loadDetailContext(item);
    if (!privacy && item.answer && item.answer !== "—") void loadIpInfo(item);
  }
  function clearDetail() {
    clearKnowledgeRequest();
    detail = null;
    detailLoading = false;
    const trigger = detailsTrigger;
    detailsTrigger = null;
    if (trigger?.isConnected) void tick().then(() => trigger.focus({preventScroll: true}));
  }
  function closeDetail() {
    if (!requestLayerBack("log-detail")) clearDetail();
  }
  function clearKnowledgeRequest() {
    knowledgeRequest?.abort();
    knowledgeRequest = undefined;
    if (detail) {
      detail.knowledge = null;
      detail.knowledgeMessage = "";
      detail.knowledgeLoading = false;
    }
  }
  async function showKnowledge() {
    if (!detail || privacy || !result?.knowledgeAvailable || detail.knowledgeLoading) return;
    const item = detail.item;
    const request = knowledgeRequest = new AbortController();
    detail.knowledgeLoading = true;
    detail.knowledgeMessage = "";
    try {
      const response = await api<any>("/api/knowledge-detail",
        {method:"POST",body:JSON.stringify({id:item.id,time:item.time})},request.signal);
      if (knowledgeRequest !== request || detail?.item?.id !== item.id || privacy) return;
      detail.knowledge = panelView(response.knowledge,{enabled:true,expanded:true});
      if (!detail.knowledge) detail.knowledgeMessage = "暂无可展示的公开来源记录";
    } catch {
      if (knowledgeRequest === request && detail?.item?.id === item.id && !privacy) detail.knowledgeMessage = "公开来源记录暂不可用";
    } finally {
      if (knowledgeRequest === request && detail?.item?.id === item.id) detail.knowledgeLoading = false;
    }
  }
  async function loadDetailContext(item: any) {
    if (!detail || detail.item.id !== item.id) return;
    detail.contextLoading = true;
    detail.error = "";
    try {
      const response = await api<any>(
        `/api/log-detail?id=${encodeURIComponent(item.id)}&time=${encodeURIComponent(item.time)}&context=1`
      );
      if (detail?.item?.id === item.id) detail.context = response.failure;
    } catch (cause: any) {
      if (detail?.item?.id === item.id) detail.error = cause.message;
    } finally {
      if (detail?.item?.id === item.id) detail.contextLoading = false;
    }
  }
  async function loadIpInfo(item: any, refresh = false) {
    if (!detail || detail.item.id !== item.id || privacy) return;
    detail.ipInfoLoading = true;
    detail.ipInfoError = "";
    try {
      const response = await api<any>(
        `/api/ip-info?value=${encodeURIComponent(item.answer || "")}${refresh ? "&refresh=1" : ""}`
      );
      if (detail?.item?.id === item.id) detail.ipInfo = response;
    } catch (cause: any) {
      if (detail?.item?.id === item.id) detail.ipInfoError = cause.message;
    } finally {
      if (detail?.item?.id === item.id) detail.ipInfoLoading = false;
    }
  }
  const ipLocation = (item: any) => item.location || [item.country, item.area || item.region, item.city].filter(Boolean).join(" ") || item.label || "—";
  const ipOrganization = (item: any) => [item.asn, item.organization || item.isp].filter(Boolean).join(" · ") || (item.source === "ip2region" ? "ip2region 离线数据库" : "—");
  const ipFlags = (item: any) => Object.entries(item.flags || {}).filter(([, enabled]) => enabled).map(([key]) => ({
    datacenter: "数据中心", proxy: "代理", vpn: "VPN", tor: "Tor", abuser: "风险地址"
  }[key] || key)).join(" · ");
  async function toggleRaw() {
    if (!detail || privacy) return;
    detail.showRaw = !detail.showRaw;
    if (!detail.showRaw || detail.raw !== null) return;
    detailLoading = true;
    detail.error = "";
    try {
      const item = detail.item;
      const response = await api<any>(`/api/log-detail?id=${encodeURIComponent(item.id)}&time=${encodeURIComponent(item.time)}`);
      detail.raw = response.raw;
    } catch (cause: any) {
      detail.error = cause.message;
    } finally {
      detailLoading = false;
    }
  }
  async function copyDomain() {
    if (!detail?.item?.domain) return;
    try {
      await navigator.clipboard.writeText(detail.item.domain);
      detail.message = "域名已复制";
    } catch {
      detail.message = "浏览器未允许复制";
    }
  }
  function filterDetail(key: "domain" | "clientIp" | "diagnostic", value: string) {
    requestLayerBack("log-detail");
    clearDetail();
    filters[key] = value;
    apply();
  }
  function canUseDomainExclusion(value: string) {
    const normalized = String(value || "").trim().replace(/\.+$/, "");
    return Boolean(normalized && normalized.length <= 253 && /^[a-z0-9*._-]+$/i.test(normalized));
  }
  function detailExclusionType() {
    return canUseDomainExclusion(detail?.item?.domain) ? "domain" : "raw_qname_exact";
  }
  function domainRuleMatches(ruleValue: string, domain: string) {
    const pattern = String(ruleValue || "")
      .split("*")
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*");
    return new RegExp(`^${pattern}$`, "i").test(domain);
  }
  function detailExclusionRule() {
    const domain = String(detail?.item?.domain || "").trim();
    if (!domain) return null;
    const type = detailExclusionType();
    if (type === "raw_qname_exact") {
      return exclusionRules.find((rule) =>
        rule.type === type && String(rule.value || "").toLowerCase() === domain.toLowerCase()
      ) || null;
    }
    const normalized = domain.toLowerCase().replace(/\.+$/, "");
    return exclusionRules.find((rule) =>
      rule.type === "domain" && domainRuleMatches(String(rule.value || ""), normalized)
    ) || null;
  }
  function detailExclusionNotice() {
    if (!detailExclusionRule()) return "";
    return "该查询名已排除统计，原始日志仍保留；可在“设置 → 分析与规则”中管理。";
  }
  async function loadExclusionRules() {
    try {
      const response = await api<any>("/api/stat-exclusions");
      exclusionRules = response.rules || [];
    } catch {
      // 排除状态仅用于辅助显示，不阻塞日志查询。
    }
  }
  async function excludeDetailDomain() {
    if (!detail?.item?.domain || detailExclusionRule()) return;
    detail.message = "";
    const type = detailExclusionType();
    try {
      const response = await api<any>("/api/stat-exclusions", {
        method: "POST",
        body: JSON.stringify({ type, value: detail.item.domain })
      });
      exclusionRules = response.rules || exclusionRules;
      detail.message = type === "raw_qname_exact"
        ? `已排除原始查询名“${detail.item.domain}”的统计，可在设置中管理`
        : "已加入域名统计排除，可在设置中管理";
    } catch (cause: any) {
      detail.message = cause.message;
    }
  }
  function exportCsv() {
    if (!result?.rows?.length) return;
    const csv = [
      ["时间", "客户端", "域名", "类型", "响应", "分类", "RCODE", "耗时(ms)", "应答"],
      ...result.rows.map((item: any) => [
        item.time, privacy ? maskIp(item.clientIp) : (item.clientNote ? `${item.clientNote} ${item.clientIp}` : item.clientIp),
        displayDomain(item.domain, privacy),
        item.qtype, item.responseType, diagnosticLabels[item.diagnostic] || item.diagnostic,
        item.rcode, item.responseRtt, displayAnswer(item.answer, privacy)
      ])
    ].map((row) => row.map((cell: any) => `"${String(cell ?? "").replaceAll('"', '""')}"`).join(",")).join("\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }));
    link.download = `dns-query-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  }
  function toggleLive() {
    live = !live;
    if (live) liveTimer = setInterval(query, 5000);
    else if (liveTimer) clearInterval(liveTimer);
  }
  function goToPage(target: number) {
    const next = Math.max(1, Math.min(totalPages, Math.trunc(Number(target) || 1)));
    pageInput = String(next);
    if (next === filters.page) return;
    filters.page = next;
    void query();
    scrollTo({ top: 0, behavior: "smooth" });
  }
  function page(delta: number) {
    goToPage(filters.page + delta);
  }
  function submitPageInput() {
    goToPage(Number(pageInput));
  }
  onMount(() => {
    const restoreLayer = (event: PopStateEvent) => {
      if (readNavigationState(event.state)?.layer !== "log-detail" && detail) clearDetail();
    };
    window.addEventListener("popstate", restoreLayer);
    resultMode = initialFilters.resultView === "events" ? "events" : "raw";
    const restored = history.state?.[updateFilterKey];
    if (restored) {
      const {[updateFilterKey]: _, ...state} = history.state;
      history.replaceState(state, "");
      Object.assign(filters, restored.filters);
      resultMode = restored.resultMode === "events" ? "events" : "raw";
    }
    appliedRefreshToken = refreshToken;
    mounted = true;
    void query();
    void loadExclusionRules();
    return () => {
      window.removeEventListener("popstate", restoreLayer);
      ++requestId;
      stopDisplay();
      controller?.abort();
      if (liveTimer) clearInterval(liveTimer);
    };
  });
  $effect(() => {
    const nextToken = refreshToken;
    if (!mounted || nextToken === appliedRefreshToken) return;
    appliedRefreshToken = nextToken;
    void query();
  });
</script>

<section class="page logs-page">
  <PageHeading title="日志查询" eyebrow="DNS RECORDS" description="保留完整检索与导出；统计排除项按原设置处理。"/>
  <article class="panel filters query-workbench" class:compact={compactFilters}>
    <div class="panel-title filter-title">
      <div><h2>筛选条件</h2><p>搜索域名、IP、备注或应答；时间留空将查询全部日志。</p></div>
      <div class="filter-title-actions">
        {#if source === "maintenance"}<button class="text-button back-button" onclick={onBack}>← 返回维护</button>
        {:else if source === "behavior"}<button class="text-button back-button" onclick={onBack}>← 返回设备行为</button>{/if}
        {#if compactFilters}
          <button class="text-button" onclick={() => compactFilterOverride = false}>修改筛选</button>
        {:else}
          <button class="text-button" onclick={() => expanded = !expanded}>{expanded ? "收起高级筛选" : "高级筛选"}</button>
        {/if}
      </div>
    </div>
    {#if compactFilters}
      <div class="filter-summary">
        <div>{#each filterSummary as item}<span>{item}</span>{/each}</div>
        <button onclick={exportCsv}>导出本页 CSV</button>
      </div>
    {:else}
      <div class="quick-filter-grid">
        <label class="quick-search">快速搜索<input autocomplete="off" placeholder="域名、IP、客户端备注或应答" bind:value={filters.search} onkeydown={(event) => event.key === "Enter" && apply()} /></label>
        <label>开始时间<input type="datetime-local" step="1" bind:value={filters.from} /></label>
        <label>结束时间<input type="datetime-local" step="1" bind:value={filters.to} /></label>
        <label>维护分类<select bind:value={filters.diagnostic}><option value="">全部</option><option value="severe">严重异常（合并）</option><option value="nxdomain_all">全部 NXDOMAIN</option>{#each diagnosticOrder as value}<option value={value}>{diagnosticLabels[value]}</option>{/each}</select></label>
        <button class="primary" onclick={apply}>查询</button>
      </div>
      {#if expanded}
        <div class="filter-grid advanced-filter-grid">
          <label>客户端 IP<input autocomplete="off" placeholder="10.0.0.125" bind:value={filters.clientIp} /></label>
          <label>协议<select bind:value={filters.protocol}><option value="">全部</option>{#each ["Udp","Tcp","Tls","Https","Quic"] as value}<option>{value}</option>{/each}</select></label>
          <label>响应类型<select bind:value={filters.responseType}><option value="">全部</option><option value="NotBlocked">未拦截</option>{#each ["Blocked","Recursive","Cached","Forwarded","Authoritative"] as value}<option>{value}</option>{/each}</select></label>
          <label>返回码<select bind:value={filters.rcode}><option value="">全部</option>{#each ["NoError","NxDomain","ServerFailure","Refused","FormatError","NotImplemented"] as value}<option>{value}</option>{/each}</select></label>
          <label>域名<input autocomplete="off" placeholder="example.com 或 *.example.com" bind:value={filters.domain} /></label>
          <label>记录类型<select bind:value={filters.qtype}><option value="">全部</option>{#each ["A","AAAA","HTTPS","CNAME","TXT","MX","NS","PTR","SRV","SOA","CAA","ANY"] as value}<option>{value}</option>{/each}</select></label>
          <label>查询类别<select bind:value={filters.qclass}><option value="">全部</option><option>IN</option><option>CH</option></select></label>
          <label>最小耗时<input type="number" min="0" placeholder="例如 500 ms" bind:value={filters.minRtt} /></label>
          <label>每页数量<select bind:value={filters.pageSize}><option value={50}>50</option><option value={100}>100</option><option value={200}>200</option><option value={500}>500</option></select></label>
          <label>排序依据<select bind:value={filters.sortBy}><option value="timestamp">查询时间</option><option value="responseRtt">响应耗时</option></select></label>
          <label>排序方向<select bind:value={filters.order}>{#if filters.sortBy === "timestamp"}<option value="desc">最新优先</option><option value="asc">最早优先</option>{:else}<option value="desc">耗时最高优先</option><option value="asc">耗时最低优先</option>{/if}</select></label>
        </div>
      {/if}
      <div class="filter-actions">
        <button onclick={exportCsv}>导出本页 CSV</button>
        <button onclick={reset}>重置</button>
        <label class="switch"><input type="checkbox" checked={live} onchange={toggleLive} /><span></span>每 5 秒刷新</label>
        <label class="check"><input type="checkbox" bind:checked={filters.includeExcluded} />包括统计排除项</label>
        {#if privacy}<span class="privacy-export-note">CSV 同步隐藏敏感字段</span>{/if}
      </div>
    {/if}
  </article>

  {#if error}<div class="notice error">{error}<button onclick={query}>重试</button></div>{/if}
  {#if hasResults}
    <div class="logs-result-summary query-result-context" aria-label="查询结果摘要">
      <div class="logs-result-facts">
        <span><strong>{number(resultMode === "events" ? incidentResult?.stats?.events : result.stats.total)}</strong>{resultMode === "events" ? "个聚合事件" : "条匹配日志"}</span>
        <span><strong>{number(resultMode === "events" ? incidentResult?.stats?.records : result.stats.clients)}</strong>{resultMode === "events" ? "原始次数" : "个客户端"}</span>
        <span class:attention={Number(resultMode === "events" ? incidentResult?.stats?.critical : result.stats.actionable) > 0}><strong>{number(resultMode === "events" ? incidentResult?.stats?.critical : result.stats.actionable)}</strong>{resultMode === "events" ? "个严重事件" : "条需处理"}</span>
        <small>第 {filters.page} / {totalPages} 页</small>
      </div>
      <div class="result-mode-tabs" role="tablist" aria-label="查询结果视图">
        <button class:active={resultMode === "events"} aria-selected={resultMode === "events"} onclick={() => switchResultMode("events")} role="tab">事件视图</button>
        <button class:active={resultMode === "raw"} aria-selected={resultMode === "raw"} onclick={() => switchResultMode("raw")} role="tab">原始记录</button>
        <span>事件按相同原因聚合，10 分钟无连续记录后分为新事件</span>
      </div>
    </div>

    {#if resultMode === "raw"}
    <section class="logs-category-strip" aria-label="分类查看">
      <div class="logs-category-heading">
        <div><strong>分类查看</strong><span>筛选当前结果</span></div>
        <div class="category-modes">
          <button class:active={categoryMode === "diagnostics"} onclick={() => categoryMode = "diagnostics"}>维护分类</button>
          <button class:active={categoryMode === "recordTypes"} onclick={() => categoryMode = "recordTypes"}>记录类型</button>
          <button class:active={categoryMode === "responseTypes"} onclick={() => categoryMode = "responseTypes"}>响应方式</button>
        </div>
        {#if categoryMode === "diagnostics"}
          <button class="category-more" aria-expanded={moreDiagnostics} onclick={() => moreDiagnostics = !moreDiagnostics}>{moreDiagnostics ? "收起" : "更多"}</button>
        {/if}
      </div>
      <div class="category-chips">
        {#if categoryMode === "diagnostics"}
          {#each [...primaryDiagnosticKeys, ...(moreDiagnostics ? secondaryDiagnosticKeys : [])] as key}
            {@const count = diagnosticCount(key)}
            <button class:active={filters.diagnostic === key} onclick={() => category(key)}><span>{diagnosticLabels[key]}</span><strong>{number(count)}</strong></button>
          {/each}
        {:else if categoryMode === "recordTypes"}
          {#each result.stats.facets.recordTypes.items as item}
            <button class:active={filters.qtype === item.value} onclick={() => recordCategory(item.value)}><span>{item.value}</span><strong>{number(item.count)}</strong></button>
          {:else}<span class="empty compact">暂无记录类型</span>{/each}
        {:else}
          {#each result.stats.facets.responseTypes.items as item}
            <button class:active={filters.responseType === item.value} onclick={() => responseCategory(item.value)}><span>{item.value}</span><strong>{number(item.count)}</strong></button>
          {:else}<span class="empty compact">暂无响应类型</span>{/each}
        {/if}
      </div>
    </section>

    <article class="panel results">
      <div class="panel-title"><div><h2>查询结果</h2><p>匹配 {number(result.stats.total)} 条，第 {filters.page} 页</p></div>{#if loading}<span class="inline-loading">更新中</span>{/if}</div>
      <div class="log-window-tools">
        <button class="text-button" onclick={rowWindow.toggleAll} aria-pressed={rowWindow.showAll}>{rowWindow.showAll ? "按视口显示" : "显示本页全部"}</button>
      </div>
      {#if !stacked}
      <div class="desktop-table">
        <table class="log-window-table" aria-rowcount={rows.length + 1}>
          <colgroup><col class="log-time"/><col class="log-client"/><col class="log-name"/><col class="log-diagnostic"/><col class="log-response"/><col class="log-answer"/><col class="log-action"/></colgroup>
          <thead><tr><th>时间</th><th>客户端</th><th>域名</th><th>分类</th><th>响应</th><th>应答</th><th></th></tr></thead>
          <tbody use:rowWindow.mountList>
            {#if rowWindow.range.before > 0}<tr aria-hidden="true" class="log-window-spacer"><td colspan="7" style:height={rowWindow.range.before + "px"}></td></tr>{/if}
            {#each visibleRows as item, localIndex (rowWindow.keyFor(item.id, rowWindow.range.start + localIndex))}
              {@const rowIndex = rowWindow.range.start + localIndex}
              <tr data-log-index={rowIndex} aria-rowindex={rowIndex + 2} use:rowWindow.measureRow={rowWindow.keyFor(item.id, rowIndex)}>
                <td>{localTime(item.time)}</td>
                <td><span class="log-client-cell"><span class="log-client-device-icon" title={inferredDeviceType({ deviceType: item.clientDeviceType, note: item.clientNote })}><DeviceGlyph kind={inferredDeviceType({ deviceType: item.clientDeviceType, note: item.clientNote })} /></span><span>{clientLabel(item, privacy)}</span></span></td>
                <td><DqiLogDisplay descriptor={item.serviceDisplay} display={displayById.get(item.id)} {privacy}/><b>{displayDomain(item.domain, privacy)}</b><small>{item.qtype} · {item.protocol}</small></td>
                <td><span class={`tag diag ${item.diagnostic}`}>{diagnosticLabels[item.diagnostic] || item.diagnostic}</span></td>
                <td>
                  {item.responseType}<small class:danger={Number(item.responseRtt) >= 2000}>{item.rcode} · {latency(item.responseRtt)}</small>
                  {#if item.diagnostic === "cached_failure_response"}
                    <small class="failure-link">{item.originalFailureTime ? `关联 ${localTime(item.originalFailureTime)}` : "原始事件不在当前数据范围"}</small>
                  {/if}
                </td>
                <td class="answer-cell"><span class="answer-preview">{displayAnswer(item.answer, privacy)}</span>{#if rowLocation(item)}<small class="answer-location">{rowLocation(item)}</small>{/if}</td>
                <td><button class="text-button" onclick={() => openDetail(item)} onkeydown={(event) => navigateRow(event, rowIndex)}>详情</button></td>
              </tr>
            {:else}<tr><td colspan="7" class="empty">没有匹配日志</td></tr>{/each}
            {#if rowWindow.range.after > 0}<tr aria-hidden="true" class="log-window-spacer"><td colspan="7" style:height={rowWindow.range.after + "px"}></td></tr>{/if}
          </tbody>
        </table>
      </div>
      {:else}
      <div class="mobile-cards">
        <div class="log-window-list" use:rowWindow.mountList>
          <div aria-hidden="true" style:height={rowWindow.range.before + "px"}></div>
          {#each visibleRows as item, localIndex (rowWindow.keyFor(item.id, rowWindow.range.start + localIndex))}
            {@const rowIndex = rowWindow.range.start + localIndex}
            <div class="log-window-card" data-log-index={rowIndex} use:rowWindow.measureRow={rowWindow.keyFor(item.id, rowIndex)}>
              <LogCard {item} display={displayById.get(item.id)} {privacy} location={rowLocation(item)} onDetail={openDetail}
                answerExpanded={expandedAnswers.has(answerKey(item))} onToggleAnswer={() => toggleAnswer(item)}
                onRowKeyDown={(event) => navigateRow(event, rowIndex)} />
            </div>
          {:else}<div class="empty">没有匹配日志</div>{/each}
          <div aria-hidden="true" style:height={rowWindow.range.after + "px"}></div>
        </div>
      </div>
      {/if}
      <div class="pagination">
        <button class="page-skip" disabled={filters.page <= 1 || loading} onclick={() => page(-5)} aria-label="向前跳转五页">前5页</button>
        <button disabled={filters.page <= 1 || loading} onclick={() => page(-1)}>上一页</button>
        <label class="page-jump"><span>第</span><input type="number" min="1" max={totalPages} inputmode="numeric" bind:value={pageInput} onkeydown={(event) => event.key === "Enter" && submitPageInput()} onchange={submitPageInput} aria-label="跳转页码" /><span>/ {totalPages} 页</span></label>
        <button disabled={!result.pagination.hasNext || loading} onclick={() => page(1)}>下一页</button>
        <button class="page-skip" disabled={!result.pagination.hasNext || loading} onclick={() => page(5)} aria-label="向后跳转五页">后5页</button>
      </div>
    </article>
    {:else}
      <article class="panel incident-results">
        <div class="panel-title">
          <div><h2>异常事件</h2><p>{number(incidentResult?.stats?.records)} 次异常归并为 {number(incidentResult?.stats?.events)} 个事件；单次偶发不会自动判为严重故障。</p></div>
          {#if loading}<span class="inline-loading">更新中</span>{/if}
        </div>
        <div class="incident-summary">
          <span class="critical">严重 {number(incidentResult?.stats?.critical)}</span>
          <span class="warning">警告 {number(incidentResult?.stats?.warning)}</span>
          <span class="info">提示 {number(incidentResult?.stats?.info)}</span>
        </div>
        <div class="incident-list">
          {#each incidentResult?.rows || [] as item}
            <button class={`incident-card ${item.severity}`} onclick={() => openIncidentRaw(item)}>
              <span class={`incident-severity ${item.severity}`}>{incidentSeverityLabel(item.severity)}</span>
              <div class="incident-main">
                <div><strong>{item.title}</strong><em>{incidentStatusLabel(item.status)}</em></div>
                <b>{item.domains === 1 ? displayDomain(item.domain, privacy) : `${number(item.domains)} 个域名`}</b>
                <p>{item.cause}</p>
                <small>{item.responseType} · {item.rcode}{item.qtype ? ` · ${item.qtype}` : ""}{item.maxRtt !== null ? ` · 最慢 ${latency(item.maxRtt)}` : ""}</small>
              </div>
              <div class="incident-impact">
                <strong>{number(item.count)} 次</strong>
                <span>{number(item.clients)} 个客户端 · {number(item.domains)} 个域名</span>
                <time>{localTime(item.firstAt)} — {localTime(item.lastAt)}</time>
                {#if item.upstream}<small>上游：{item.upstream}</small>{/if}
                {#if item.forwardingRoute}<small>分流：{item.forwardingRoute}</small>{/if}
              </div>
            </button>
          {:else}<div class="empty">当前筛选范围没有需要聚合的异常事件</div>{/each}
        </div>
        <div class="incident-context-note">仅在 Log Exporter 原始记录提供字段时展示具体上游或分流；响应耗时为日志记录的总耗时，不拆分不存在的阶段数据。</div>
        <div class="pagination">
          <button class="page-skip" disabled={filters.page <= 1 || loading} onclick={() => page(-5)}>前5页</button>
          <button disabled={filters.page <= 1 || loading} onclick={() => page(-1)}>上一页</button>
          <label class="page-jump"><span>第</span><input type="number" min="1" max={totalPages} inputmode="numeric" bind:value={pageInput} onkeydown={(event) => event.key === "Enter" && submitPageInput()} onchange={submitPageInput} /><span>/ {totalPages} 页</span></label>
          <button disabled={!incidentResult?.pagination?.hasNext || loading} onclick={() => page(1)}>下一页</button>
          <button class="page-skip" disabled={!incidentResult?.pagination?.hasNext || loading} onclick={() => page(5)}>后5页</button>
        </div>
      </article>
    {/if}
  {/if}
</section>

{#if detail}
  <div class="modal-backdrop" role="presentation" onclick={(event) => event.target === event.currentTarget && closeDetail()}>
    <div class="modal detail-modal" role="dialog" aria-modal="true" aria-label="DNS 日志详情">
      <header><div><span class="eyebrow blue">结构化详情</span><h2>{displayDomain(detail.item.domain, privacy)}</h2></div><button class="close" onclick={closeDetail}>×</button></header>
      <DqiLogDisplay descriptor={detail.item.serviceDisplay} display={displayById.get(detail.item.id)} {privacy}/>
      <dl class="detail-grid">
        <div><dt>查询时间</dt><dd>{localTime(detail.item.time)}</dd></div>
        <div><dt>客户端</dt><dd>{clientLabel(detail.item, privacy)}</dd></div>
        <div><dt>记录 / 类别 / 协议</dt><dd>{detail.item.qtype || "—"} / {detail.item.qclass || "—"} / {detail.item.protocol || "—"}</dd></div>
        <div><dt>响应类型 / 返回码</dt><dd>{detail.item.responseType || "—"} / {detail.item.rcode || "—"}</dd></div>
        <div><dt>维护分类</dt><dd>{diagnosticLabels[detail.item.diagnostic] || detail.item.diagnostic}</dd></div>
        <div><dt>响应耗时</dt><dd>{latency(detail.item.responseRtt)}</dd></div>
        <div><dt>存储位置</dt><dd>{detail.item.archived ? "历史归档" : "近期日志"}</dd></div>
        {#if detail.item.diagnostic === "cached_failure_response"}
          <div><dt>事件性质</dt><dd>失败缓存响应</dd></div>
          <div><dt>原始失败时间</dt><dd>{detail.context?.originalFailureFound ? localTime(detail.context.originalFailureTime) : detail.contextLoading ? "正在关联…" : "原始事件不在当前数据范围"}</dd></div>
          <div><dt>时间间隔</dt><dd>{detail.context?.failureTimeGapMs !== null && detail.context?.failureTimeGapMs !== undefined ? `${(detail.context.failureTimeGapMs / 1000).toFixed(1)} 秒` : "—"}</dd></div>
          <div><dt>缓存失败 TTL</dt><dd>{detail.context?.cacheFailureTtlSeconds || 10} 秒</dd></div>
          <div><dt>是否为新故障</dt><dd>否</dd></div>
          <div><dt>故障事件编号</dt><dd>{detail.context?.failureIncidentId || "—"}</dd></div>
        {:else if detail.item.diagnostic === "upstream_resolution_failure"}
          <div><dt>事件性质</dt><dd>原始递归失败</dd></div>
          <div><dt>后续缓存复用</dt><dd>{detail.contextLoading ? "正在统计…" : `${number(detail.context?.cachedReuseCount)} 次`}</dd></div>
          <div><dt>受影响客户端</dt><dd>{detail.contextLoading ? "正在统计…" : `${number(detail.context?.affectedClients)} 个`}</dd></div>
          <div><dt>最终解析位置</dt><dd>{detail.context?.finalResolutionLocation ? displayDomain(detail.context.finalResolutionLocation, privacy) : "—"}</dd></div>
          <div><dt>故障事件编号</dt><dd>{detail.context?.failureIncidentId || detail.item.failureIncidentId || "—"}</dd></div>
        {:else if detail.item.diagnostic === "dns_service_failure"}
          <div><dt>事件性质</dt><dd>DNS 服务异常</dd></div>
          <div><dt>是否为新故障</dt><dd>是</dd></div>
          <div><dt>故障事件编号</dt><dd>{detail.context?.failureIncidentId || detail.item.failureIncidentId || "—"}</dd></div>
        {/if}
        <div class="detail-answer"><dt>应答</dt><dd>{displayAnswer(detail.item.answer, privacy)}</dd></div>
      </dl>
      {#if !privacy && (detail.ipInfoLoading || detail.ipInfoError || detail.ipInfo?.items?.length)}
        <section class="detail-ip-info">
          <header><div><b>应答 IP 信息</b><small>{detail.ipInfo?.database?.version ? `ip2region 离线数据库 · 版本 ${detail.ipInfo.database.version}` : "ip2region 离线查询，不参与 DNS 统计"}</small></div></header>
          {#if detail.ipInfoLoading}<div class="empty compact">正在查询 IP 归属信息…</div>
          {:else if detail.ipInfoError}<div class="notice error">{detail.ipInfoError}</div>
          {:else}<div class="detail-ip-list">{#each detail.ipInfo.items as item}<div><strong>{item.ip}</strong><span>{item.error || ipLocation(item)}</span><small>{item.error ? "归属查询失败，不影响日志记录" : item.public ? ipOrganization(item) : item.label}</small>{#if ipFlags(item)}<em>{ipFlags(item)}</em>{/if}</div>{/each}</div>{/if}
        </section>
      {/if}
      {#if !privacy && result?.knowledgeAvailable}
        <section class="detail-ip-info" aria-label="公开知识">
          <header><div><b>公开来源记录</b></div></header>
          {#if detail.knowledge}
            <p>{detail.knowledge.warning}</p>
            <ul>
              {#each detail.knowledge.rows as row}
                <li>
                  <RemoteIcon fallbackKind="general" fallback="源" />
                  <strong>{row.displayLabel}</strong>
                  <span>{row.sourceKind} · {row.domain} · {row.scope}</span>
                  <details><summary>来源与原标签</summary><div>{row.source} · {row.originalLabel} · {row.basis}</div>
                    <small>第 {row.line} 行 · {row.record}</small>
                  </details>
                </li>
              {/each}
            </ul>
            <button onclick={clearKnowledgeRequest}>收起公开来源</button>
          {:else}
            <button disabled={detail.knowledgeLoading} onclick={showKnowledge}>
              {detail.knowledgeLoading ? "加载中…" : "查询公开来源"}
            </button>
            {#if detail.knowledgeMessage}<p role="status">{detail.knowledgeMessage}</p>{/if}
          {/if}
        </section>
      {/if}
      <div class="detail-actions">
        <button onclick={copyDomain}>复制域名</button>
        <button onclick={() => filterDetail("domain", detail.item.domain)}>查看该域名</button>
        <button onclick={() => filterDetail("clientIp", detail.item.clientIp)}>查看该客户端</button>
        <button onclick={() => filterDetail("diagnostic", detail.item.diagnostic)}>查看同类请求</button>
        <button disabled={Boolean(detailExclusionRule())} onclick={excludeDetailDomain}>
          {detailExclusionRule() ? "已排除统计" : detailExclusionType() === "raw_qname_exact" ? "排除该原始查询名" : "排除该域名统计"}
        </button>
        <button disabled={privacy} onclick={toggleRaw}>{detail.showRaw ? "收起原始记录" : "原始记录"}</button>
      </div>
      {#if detail.message || detailExclusionNotice()}<div class="detail-message">{detail.message || detailExclusionNotice()}</div>{/if}
      {#if privacy}<div class="privacy-raw-note">隐私显示已开启，原始记录暂不展示。</div>{/if}
      {#if detail.showRaw}
        {#if detailLoading}<div class="empty">正在读取原始记录…</div>{:else if detail.error}<div class="notice error">{detail.error}</div>{:else}<pre>{JSON.stringify(detail.raw, null, 2)}</pre>{/if}
      {/if}
    </div>
  </div>
{/if}
