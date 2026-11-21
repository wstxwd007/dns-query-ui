import assert from "node:assert/strict";
import test from "node:test";
import { dashboardStatusTarget, deriveDashboardStatus } from "../src/lib/dashboard-status.ts";

test("Dashboard status Hero routes healthy and warning to current maintenance, and critical to severe events", () => {
  assert.deepEqual(dashboardStatusTarget("healthy"), { view: "maintenance", section: "current" });
  assert.deepEqual(dashboardStatusTarget("warning"), { view: "maintenance", section: "current" });
  assert.deepEqual(dashboardStatusTarget("critical"), {
    view: "logs",
    filters: { diagnostic: "severe", resultView: "events" }
  });
});

test("Dashboard is healthy only without diagnostics, collection gaps or ingest warnings", () => {
  assert.deepEqual(deriveDashboardStatus({ severe: 0, gapCount: 0, connectionState: "connected" }), {
    level: "healthy",
    label: "运行正常",
    title: "当前 DNS 运行概况稳定",
    description: ""
  });
});

test("Dashboard collection gaps produce a warning instead of a healthy conclusion", () => {
  const status = deriveDashboardStatus({ severe: 0, gapCount: 3, connectionState: "connected" });
  assert.equal(status.level, "warning");
  assert.equal(status.label, "需要关注");
  assert.match(status.title, /采集完整性/);
  assert.match(status.description, /存在 3 个采集缺口/);
});

test("Dashboard severe diagnostics remain critical and keep collection gap context", () => {
  const severeOnly = deriveDashboardStatus({ severe: 2, gapCount: 0, connectionState: "connected" });
  assert.equal(severeOnly.level, "critical");
  assert.match(severeOnly.title, /DNS 异常/);

  const severeWithGap = deriveDashboardStatus({ severe: 2, gapCount: 4, connectionState: "connected" });
  assert.equal(severeWithGap.level, "critical");
  assert.match(severeWithGap.description, /存在 4 个采集缺口/);
});

test("Dashboard stale, waiting and offline ingest states cannot report healthy", () => {
  for (const connectionState of ["stale", "waiting", "offline"]) {
    const status = deriveDashboardStatus({ severe: 0, gapCount: 0, connectionState });
    assert.equal(status.level, "warning", connectionState);
    assert.equal(status.label, "需要关注", connectionState);
    assert.notEqual(status.title, "当前 DNS 运行概况稳定", connectionState);
  }
});

test("Dashboard keeps backward compatibility when runtime connection state is absent", () => {
  assert.equal(deriveDashboardStatus({ severe: 0, gapCount: 0 }).level, "healthy");
});
