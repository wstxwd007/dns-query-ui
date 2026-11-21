import assert from "node:assert/strict";
import test from "node:test";
import { normalizeSettingsTab, resolveSettingsDirtyReport, resolveSettingsTabChange } from "../src/lib/settings-navigation.ts";

test("Settings sibling navigation resolves every direction through the parent tab state", () => {
  for (const current of ["general", "collection", "notifications", "system"]) {
    assert.deepEqual(resolveSettingsTabChange({ current, requested: "analysis" }), {
      accepted: true,
      changed: true,
      tab: "analysis"
    }, `${current} → analysis`);
  }
  for (const requested of ["general", "collection", "notifications", "system"]) {
    assert.deepEqual(resolveSettingsTabChange({ current: "analysis", requested }), {
      accepted: true,
      changed: true,
      tab: requested
    }, `analysis → ${requested}`);
  }
});

test("Settings external and Behavior analysis entry normalize to the same active tab", () => {
  assert.equal(normalizeSettingsTab("analysis"), "analysis");
  assert.equal(resolveSettingsTabChange({ current: "general", requested: "analysis" }).tab, "analysis");
  assert.equal(resolveSettingsTabChange({ current: "system", requested: "analysis" }).tab, "analysis");
  assert.equal(normalizeSettingsTab("unknown"), "general");
});

test("Settings dirty guard keeps the current tab on cancel and switches after confirmation", () => {
  for (const current of ["general", "collection"]) {
    assert.deepEqual(resolveSettingsTabChange({
      current,
      requested: "analysis",
      dirty: true,
      discardConfirmed: false
    }), { accepted: false, changed: false, tab: current }, `${current} dirty Cancel`);

    assert.deepEqual(resolveSettingsTabChange({
      current,
      requested: "analysis",
      dirty: true,
      discardConfirmed: true
    }), { accepted: true, changed: true, tab: "analysis" }, `${current} dirty Confirm`);
  }
});

test("Settings canonical tab supports repeated sibling navigation without remounting", () => {
  let current = "general";
  for (const requested of ["analysis", "system", "analysis", "collection"]) {
    const transition = resolveSettingsTabChange({ current, requested });
    assert.equal(transition.accepted, true);
    assert.equal(transition.changed, true);
    current = transition.tab;
  }
  assert.equal(current, "collection");

  const unchanged = resolveSettingsTabChange({
    current,
    requested: current,
    dirty: true,
    discardConfirmed: false
  });
  assert.deepEqual(unchanged, { accepted: true, changed: false, tab: "collection" });
});

test("Settings dirty reports only apply to the canonical active tab", () => {
  assert.deepEqual(resolveSettingsDirtyReport({
    current: "general",
    reportedTab: "general",
    dirty: true
  }), { dirty: true, tab: "general" });

  assert.equal(resolveSettingsDirtyReport({
    current: "analysis",
    reportedTab: "general",
    dirty: true
  }), null, "a late report from the previous tab must not re-arm the guard");

  assert.deepEqual(resolveSettingsDirtyReport({
    current: "collection",
    reportedTab: "collection",
    dirty: false
  }), { dirty: false, tab: null });
});
