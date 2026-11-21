import { test, expect } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  // Keep the shell smoke tests independent from a live API. A deliberate offline
  // response exercises the app's handled-error path without inventing API payloads.
  await page.route("**/api/**", async (route) => {
    await route.fulfill({
      status: 503,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "Browser acceptance: API intentionally unavailable" })
    });
  });
});

for (const viewport of [
  { name: "desktop", width: 1440, height: 1000 },
  { name: "tablet", width: 768, height: 1024 },
  { name: "mobile", width: 390, height: 844 }
]) {
  test(`app shell renders without horizontal overflow at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));

    await page.goto("/");
    await expect(page.locator("#app .app-layout")).toBeVisible();
    await expect(page.getByRole("heading", { name: "DNS 运行总览" })).toBeVisible();

    const dimensions = await page.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth,
      body: document.body.scrollWidth
    }));
    expect(dimensions.document, JSON.stringify(dimensions)).toBeLessThanOrEqual(dimensions.viewport + 2);
    expect(dimensions.body, JSON.stringify(dimensions)).toBeLessThanOrEqual(dimensions.viewport + 2);
    expect(pageErrors).toEqual([]);
  });
}

test("desktop navigation switches views and theme control responds", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");

  await page.getByRole("button", { name: "设备行为" }).first().click();
  await expect(page.locator(".workspace-context strong")).toHaveText("设备行为");

  await page.getByRole("button", { name: "日志查询" }).first().click();
  await expect(page.locator(".workspace-context strong")).toHaveText("日志查询");

  const themeButton = page.getByRole("button", { name: /切换主题/ });
  const before = await page.locator("html").getAttribute("data-theme");
  await themeButton.click();
  await expect.poll(() => page.locator("html").getAttribute("data-theme")).not.toBe(before);
});

test("mobile quick navigation is visible and opens settings", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const mobileNav = page.getByRole("navigation", { name: "手机快捷导航" });
  await expect(mobileNav).toBeVisible();
  await mobileNav.getByRole("button", { name: "设置" }).click();
  await expect(page.locator(".workspace-context strong")).toHaveText("设置");
});

test("dashboard renders successful API responses and runtime status", async ({ page }) => {
  await page.unroute("**/api/**");
  const requests = [];
  let queryPayload = null;
  const summary = {
    total: 12, blocked: 2, blockedRate: 2 / 12, actualQueries: 10, validQueries: 10,
    requestValidRate: 1, healthyCompleted: 10, healthyRate: 1, dnsHealthyCompleted: 10,
    dnsHealthyRate: 1, performanceSlow: 0, clientFormatError: 0, originalFailureQueries: 0,
    cachedFailureResponses: 0, dnsServiceFailures: 0, clientFailureResponses: 0, failureIncidents: 0,
    resolverFailureRate: 0, clientFailureResponseRate: 0, cacheHitRate: 0.25, cacheHitQueries: 3,
    cacheEligibleQueries: 12, severe: 0, severeEvents: 0, severeCriticalEvents: 0,
    severeWarningEvents: 0, severeInfoEvents: 0, attention: 0, attentionRate: 0,
    clients: 2, domains: 4, averageRtt: 8, noErrorRate: 1, excluded: 0, exclusionRules: 0
  };
  const start = "2026-11-20T00:00:00.000Z";
  const end = "2026-11-21T00:00:00.000Z";
  const dashboard = {
    range: { key: "24h", label: "1 天", start, end, trendStart: start, dataStart: start, bucketUnit: "hour", bucketCount: 0 },
    summary,
    series: [],
    topClients: [],
    topDomains: [],
    topBlocked: [],
    responseTypes: [],
    completeness: { gapCount: 0, gapSeconds: 0, ratio: 1 },
    diagnostics: {
      status: "healthy", statusScope: "selected_range", actionable: 0, actionableRate: 0,
      abnormal: 0, abnormalRate: 0,
      counters: {
        serverFailure: 0, originalFailureQueries: 0, cachedFailureResponses: 0,
        dnsServiceFailures: 0, clientFailureResponses: 0, failureIncidents: 0,
        recursiveQueries: 0, resolverFailureRate: 0, clientFailureResponseRate: 0,
        refused: 0, nxdomain: 0, ordinaryNxDomain: 0, ptrNxDomain: 0,
        ipv4PtrNxDomain: 0, ipv6PtrNxDomain: 0, protocolError: 0, clientFormatError: 0,
        slow: 0, latencyObserve: 0, warningSlow: 0, criticalSlow: 0, maxRtt: null
      },
      slowInsights: { recursive: 0, cached: 0, other: 0, clients: 0, averageRtt: null, maxRtt: null, peakMinute: "", peakCount: 0 },
      issues: [], recent: []
    }
  };
  const runtime = {
    version: "v4.11.28", apiVersion: "1", schemaVersion: 4111,
    connection: { state: "connected", lastReceived: 12 },
    storage: { hot: 12, archived: 0, archiveFiles: 0 },
    cacheSeconds: 60
  };

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    let body;
    if (url.pathname === "/api/status") {
      body = { status: "ok", version: "v4.11.28", apiVersion: "1", schemaVersion: 4111, connection: { state: "connected" }, runtime: { startedAt: start, uptimeSeconds: 60 } };
    } else if (url.pathname === "/api/query" && route.request().method() === "POST") {
      queryPayload = route.request().postDataJSON();
      body = { stats: { total: 0, clients: 0, actionable: 0, facets: { diagnostics: { items: {} }, recordTypes: { items: [] }, responseTypes: { items: [] } } }, rows: [], pagination: { page: 1, pageSize: 100, hasNext: false } };
    } else if (url.pathname === "/api/dashboard") {
      body = dashboard;
    } else if (url.pathname === "/api/runtime") {
      body = runtime;
    } else {
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Unexpected API request" }) });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json; charset=utf-8", body: JSON.stringify(body) });
  });

  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "当前 DNS 运行概况稳定" })).toBeVisible();
  await expect(page.locator(".dashboard-core-metrics").getByText("12", { exact: true })).toBeVisible();
  await expect(page.locator(".dashboard-support-metric").filter({ hasText: "活跃客户端" }).locator("strong")).toHaveText("2");
  await expect(page.locator(".runtime-strip")).toContainText("采集正常");
  expect(requests).toContain("/api/status");
  expect(requests).toContain("/api/dashboard");
  expect(requests).toContain("/api/runtime");
  expect(pageErrors).toEqual([]);

  // Drill into the dashboard time window and verify that logs preserve the selected range.
  await page.locator(".dashboard-core-metrics .ui-metric").first().click();
  await expect(page.getByRole("heading", { name: "日志查询" })).toBeVisible();
  await expect.poll(() => queryPayload).not.toBeNull();
  expect(queryPayload.from).toBeTruthy();
  expect(queryPayload.to).toBeTruthy();
  expect(queryPayload.from).not.toBe(queryPayload.to);
  await expect(page.getByText("查询结果", { exact: true })).toBeVisible();
  expect(pageErrors).toEqual([]);
});


test("logs quick search submits the entered filter", async ({ page }) => {
  await page.unroute("**/api/**");
  const queryPayloads = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/query" && request.method() === "POST") {
      queryPayloads.push(request.postDataJSON());
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          stats: {
            total: 0, clients: 0, actionable: 0,
            facets: {
              diagnostics: { items: {} },
              recordTypes: { items: [] },
              responseTypes: { items: [] }
            }
          },
          rows: [],
          pagination: { page: 1, pageSize: 100, hasNext: false }
        })
      });
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "Browser acceptance: unrelated API intentionally unavailable" })
    });
  });

  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "日志查询" }).first().click();
  await expect(page.getByRole("heading", { name: "日志查询" })).toBeVisible();
  await expect(page.getByLabel("查询结果摘要")).toBeVisible();

  const search = "example.test";
  await page.getByPlaceholder("域名、IP、客户端备注或应答").fill(search);
  await page.getByRole("button", { name: "查询", exact: true }).click();
  await expect.poll(() => queryPayloads.length).toBeGreaterThanOrEqual(2);
  expect(queryPayloads.at(-1).search).toBe(search);
  expect(pageErrors).toEqual([]);
});


test("logs pagination requests the next page", async ({ page }) => {
  await page.unroute("**/api/**");
  const queryPayloads = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/query" && request.method() === "POST") {
      const payload = request.postDataJSON();
      queryPayloads.push(payload);
      await route.fulfill({
        status: 200,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          stats: {
            total: 150, clients: 2, actionable: 0,
            facets: {
              diagnostics: { items: {} },
              recordTypes: { items: [] },
              responseTypes: { items: [] }
            }
          },
          rows: [],
          pagination: { page: payload.page || 1, pageSize: 100, hasNext: (payload.page || 1) < 2 }
        })
      });
      return;
    }
    await route.fulfill({
      status: 503,
      contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "Browser acceptance: unrelated API intentionally unavailable" })
    });
  });

  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "日志查询" }).first().click();
  await expect(page.getByLabel("查询结果摘要")).toBeVisible();
  await expect.poll(() => queryPayloads.length).toBeGreaterThanOrEqual(1);

  await page.getByRole("button", { name: "下一页" }).click();
  await expect.poll(() => queryPayloads.length).toBeGreaterThanOrEqual(2);
  expect(queryPayloads.at(-1).page).toBe(2);
  await expect(page.locator(".page-jump")).toContainText("/ 2 页");
  await expect(page.getByRole("button", { name: "下一页" })).toBeDisabled();
  expect(pageErrors).toEqual([]);
});


test("log detail opens, loads the raw record, and closes", async ({ page }) => {
  await page.unroute("**/api/**");
  const detailItem = {
    id: "browser-log-1", time: "2026-11-21T10:15:00.000Z",
    clientIp: "10.0.0.125", clientNote: "Test client",
    domain: "example.test", qtype: "A", qclass: "IN", protocol: "Udp",
    responseType: "Cached", rcode: "NoError", diagnostic: "normal",
    responseRtt: 12, archived: false, answer: "—"
  };
  const queryPayloads = [];
  const rawRecord = { id: detailItem.id, domain: detailItem.domain, queryType: "A", answer: [] };

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/query" && request.method() === "POST") {
      queryPayloads.push(request.postDataJSON());
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          stats: {
            total: 1, clients: 1, actionable: 0,
            facets: {
              diagnostics: { items: {} },
              recordTypes: { items: [] },
              responseTypes: { items: [] }
            }
          },
          rows: [detailItem],
          pagination: { page: 1, pageSize: 100, hasNext: false }
        })
      });
      return;
    }
    if (url.pathname === "/api/log-detail" && request.method() === "GET") {
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ raw: rawRecord })
      });
      return;
    }
    if (url.pathname === "/api/stat-exclusions") {
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ rules: [] })
      });
      return;
    }
    await route.fulfill({
      status: 503, contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "Browser acceptance: unrelated API intentionally unavailable" })
    });
  });

  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "日志查询" }).first().click();
  await expect(page.getByRole("button", { name: "详情" })).toBeVisible();
  await page.getByRole("button", { name: "详情" }).click();

  const dialog = page.getByRole("dialog", { name: "DNS 日志详情" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "example.test" })).toBeVisible();
  await expect(dialog).toContainText("10.0.0.125");
  await dialog.getByRole("button", { name: "原始记录" }).click();
  await expect(dialog.locator("pre")).toContainText('"queryType": "A"');
  await dialog.getByRole("button", { name: "×" }).click();
  await expect(dialog).toHaveCount(0);
  expect(queryPayloads.length).toBeGreaterThanOrEqual(1);
  expect(pageErrors).toEqual([]);
});

test("log detail can filter the query by its domain", async ({ page }) => {
  await page.unroute("**/api/**");
  const queryPayloads = [];
  const detailItem = {
    id: "browser-log-2", time: "2026-11-21T10:15:00.000Z",
    clientIp: "10.0.0.125", domain: "filter-me.test",
    qtype: "AAAA", qclass: "IN", protocol: "Udp",
    responseType: "Cached", rcode: "NoError", diagnostic: "normal",
    responseRtt: 8, archived: false, answer: "—"
  };

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/query" && request.method() === "POST") {
      const payload = request.postDataJSON();
      queryPayloads.push(payload);
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          stats: {
            total: 1, clients: 1, actionable: 0,
            facets: {
              diagnostics: { items: {} },
              recordTypes: { items: [] },
              responseTypes: { items: [] }
            }
          },
          rows: [detailItem],
          pagination: { page: 1, pageSize: 100, hasNext: false }
        })
      });
      return;
    }
    if (url.pathname === "/api/stat-exclusions") {
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ rules: [] })
      });
      return;
    }
    await route.fulfill({
      status: 503, contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "Browser acceptance: unrelated API intentionally unavailable" })
    });
  });

  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "日志查询" }).first().click();
  await expect(page.getByRole("button", { name: "详情" })).toBeVisible();
  await page.getByRole("button", { name: "详情" }).click();
  const dialog = page.getByRole("dialog", { name: "DNS 日志详情" });
  await dialog.getByRole("button", { name: "查看该域名" }).click();

  await expect(dialog).toHaveCount(0);
  await expect.poll(() => queryPayloads.length).toBeGreaterThanOrEqual(2);
  expect(queryPayloads.at(-1).domain).toBe("filter-me.test");
  expect(queryPayloads.at(-1).page).toBe(1);
  expect(pageErrors).toEqual([]);
});


test("logs advanced filters submit and reset the query", async ({ page }) => {
  await page.unroute("**/api/**");
  const queryPayloads = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/query" && request.method() === "POST") {
      queryPayloads.push(request.postDataJSON());
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          stats: {
            total: 0, clients: 0, actionable: 0,
            facets: {
              diagnostics: { items: {} },
              recordTypes: { items: [] },
              responseTypes: { items: [] }
            }
          },
          rows: [], pagination: { page: 1, pageSize: 100, hasNext: false }
        })
      });
      return;
    }
    await route.fulfill({
      status: 503, contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "Browser acceptance: unrelated API intentionally unavailable" })
    });
  });

  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "日志查询" }).first().click();
  await expect(page.getByLabel("查询结果摘要")).toBeVisible();
  await page.getByRole("button", { name: "高级筛选" }).click();
  await page.getByPlaceholder("10.0.0.125").fill("10.0.0.125");
  await page.getByPlaceholder("example.com 或 *.example.com").fill("example.test");
  await page.getByLabel("记录类型").selectOption("AAAA");
  await page.getByRole("button", { name: "查询", exact: true }).click();

  await expect.poll(() => queryPayloads.length).toBeGreaterThanOrEqual(2);
  expect(queryPayloads.at(-1).clientIp).toBe("10.0.0.125");
  expect(queryPayloads.at(-1).domain).toBe("example.test");
  expect(queryPayloads.at(-1).qtype).toBe("AAAA");

  await page.getByRole("button", { name: "重置", exact: true }).click();
  await expect.poll(() => queryPayloads.length).toBeGreaterThanOrEqual(3);
  expect(queryPayloads.at(-1).clientIp).toBe("");
  expect(queryPayloads.at(-1).domain).toBe("");
  expect(queryPayloads.at(-1).qtype).toBe("");
  expect(pageErrors).toEqual([]);
});

test("logs CSV export includes headers and correctly escaped row values", async ({ page }) => {
  await page.unroute("**/api/**");
  const row = {
    id: "browser-csv-1", time: "2026-11-21T10:15:00.000Z",
    clientIp: "10.0.0.125", clientNote: 'Lab "A"',
    domain: "csv.example.test", qtype: "A", qclass: "IN", protocol: "Udp",
    responseType: "Cached", rcode: "NoError", diagnostic: "normal",
    responseRtt: 12, archived: false, answer: "192.0.2.1"
  };

  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/api/query" && request.method() === "POST") {
      await route.fulfill({
        status: 200, contentType: "application/json; charset=utf-8",
        body: JSON.stringify({
          stats: {
            total: 1, clients: 1, actionable: 0,
            facets: {
              diagnostics: { items: {} },
              recordTypes: { items: [] },
              responseTypes: { items: [] }
            }
          },
          rows: [row], pagination: { page: 1, pageSize: 100, hasNext: false }
        })
      });
      return;
    }
    await route.fulfill({
      status: 503, contentType: "application/json; charset=utf-8",
      body: JSON.stringify({ error: "Browser acceptance: unrelated API intentionally unavailable" })
    });
  });

  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "日志查询" }).first().click();
  await expect(page.getByRole("button", { name: "导出本页 CSV" })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出本页 CSV" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^dns-query-\d{4}-\d{2}-\d{2}\.csv$/);

  const stream = await download.createReadStream();
  let csv = "";
  for await (const chunk of stream) csv += chunk.toString("utf8");
  expect(csv.replace(/^\\uFEFF/, "")).toContain("\"时间\",\"客户端\",\"域名\",\"类型\",\"响应\",\"分类\",\"RCODE\",\"耗时(ms)\",\"应答\"");
  expect(csv).toContain('"Lab ""A"" 10.0.0.125"');
  expect(csv).toContain('"csv.example.test"');
  expect(csv).toContain('"192.0.2.1"');
  expect(pageErrors).toEqual([]);
});
