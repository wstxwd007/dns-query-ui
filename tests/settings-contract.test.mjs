import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const root = new URL("../", import.meta.url);
const read = (file) => readFile(new URL(file, root), "utf8");

test("Settings rendering and every navigation surface share the App canonical tab", async () => {
  const [app, settings] = await Promise.all([
    read("src/App.svelte"),
    read("src/components/Settings.svelte")
  ]);

  assert.match(app, /let settingsTab = \$state<SettingsTab>\("general"\)/);
  assert.match(app, /activeTab=\{settingsTab\}/);
  assert.match(app, /onTabChange=\{\(next\) => chooseSettingsTab\(next, false\)\}/);
  assert.match(app, /onclick=\{\(\) => openSettings\(child\[0\]\)\}/);
  assert.match(app, /onOpenSettings=\{openSettings\}/);

  const bottomSettingsBranch = app.slice(
    app.indexOf('} else if (group === "settings") {'),
    app.indexOf("\n  }\n  function chooseSettingsTab")
  );
  assert.match(bottomSettingsBranch, /openSettings\(value\)/);
  assert.doesNotMatch(bottomSettingsBranch, /chooseSettingsTab\(value/);

  assert.match(settings, /data-active-tab=\{activeTab\}/);
  assert.match(settings, /data-settings-content=\{activeTab\}/);
  assert.match(settings, /\{#key activeTab\}/);
  assert.match(settings, /class="settings-card preference-card"[\s\S]*class="form-grid preference-grid"/);
  assert.doesNotMatch(settings, /class="settings-card form-grid preference-grid"/);
  for (const tab of ["general", "collection", "analysis", "notifications"]) {
    assert.match(settings, new RegExp(`activeTab === "${tab}"`));
  }
  assert.doesNotMatch(settings, /appliedTab|pendingTabButton|applySettingsTab/);
  assert.doesNotMatch(settings, /\b(?:const|let) tab\s*=/);
  assert.match(settings, /let generalBaselineReady = \$state\(false\)/);
  assert.match(settings, /generalBaselineReady && generalSnapshot\(\) !== savedGeneral/);
  assert.match(settings, /onDirtyChange\(currentDirty, activeTab\)/);
  assert.match(settings, /placeholder=\{'https:\/\/raw\.githubusercontent\.com\/lionsoul2014\/ip2region\/\{version\}\/data\/ip2region_v4\.xdb'\}/);
  assert.doesNotMatch(settings, /placeholder="[^"]*ip2region\/\{version\}\//);
  assert.match(settings, /if \(previousActiveTab && currentTab !== previousActiveTab\)[\s\S]*restoreUnsaved\(previousActiveTab\)/);
  const activeTabCleanup = settings.slice(settings.indexOf("$effect(() => {\n    const currentTab = activeTab;"), settings.indexOf("$effect(() => {\n    currentDirty"));
  assert.doesNotMatch(activeTabCleanup, /return \(\) => \{[\s\S]*restoreUnsaved/);
});

test("Dashboard, Maintenance and Settings use the same page-level workspace width", async () => {
  const styles = await read("src/app.css");

  assert.match(styles, /\.app-shell \{ width: min\(1700px, calc\(100% - 48px\)\)/);
  assert.match(styles, /\.dashboard-page, \.maintenance-page, \.settings-page \{[^}]*width: 100%;[^}]*max-width: none;/);
  assert.doesNotMatch(styles, /(?:dashboard-page|maintenance-page|settings-page)[^{]*\{[^}]*max-width:\s*1440px/);
  assert.match(styles, /\.settings-body \.form-grid \{ width: 100%; max-width: 1040px; \}/);
  assert.match(styles, /\.preference-card \{ width: 100%; \}/);
  assert.match(styles, /\.ip-info-settings-card \{ width: 100%; margin: 0; \}/);
  assert.doesNotMatch(styles, /\.settings-body \.settings-card\s*\{[^}]*max-width:/);
  assert.doesNotMatch(styles, /\.settings-section\s*\{[^}]*max-width:/);
  assert.match(styles, /@media \(max-width: 700px\)[\s\S]*\.maintenance-category-tabs, \.settings-category-tabs \{ display: flex; \}/);
  assert.match(styles, /@media \(max-width: 700px\)[\s\S]*\.form-grid \{ grid-template-columns: 1fr; \}/);
  assert.match(styles, /@media \(max-width: 700px\)[\s\S]*\.settings-body \.settings-card \{ padding: 14px; \}/);
  assert.match(styles, /@media \(min-width: 1500px\)[\s\S]*\.preference-grid \{ grid-template-columns: repeat\(3, minmax\(0, 1fr\)\); \}/);
  assert.match(styles, /\.settings-body \.section-heading h3 \{ font-size: 18px; \}/);
  assert.match(styles, /\.maintenance-page \.maintenance-item-list strong \{ font-size: 12px; \}/);
});

test("same-version Candidate assets use a source revision without changing their filenames", async () => {
  const [vite, index] = await Promise.all([
    read("vite.config.ts"),
    read("public/index.html")
  ]);

  assert.match(vite, /name:'versioned-asset-revision'/);
  assert.match(vite, /createHash\('sha256'\)/);
  assert.match(vite, /sourceFingerprint/);
  const jsRevision = index.match(/app-v4\.11\.33\.js\?rev=([a-f0-9]{12})/);
  const cssRevision = index.match(/app-v4\.11\.33\.css\?rev=([a-f0-9]{12})/);
  assert.ok(jsRevision, "JS asset must carry a source revision");
  assert.ok(cssRevision, "CSS asset must carry a source revision");
  assert.equal(jsRevision[1], cssRevision[1]);
  const{sourceFingerprint}=await import('../build-fingerprint.mjs');const info=sourceFingerprint(root.pathname);
  assert.equal(jsRevision[1],info.uiRevision);assert.equal(info.buildRevision,'r41133-'+jsRevision[1]);
  const metadata=JSON.parse(await read('public/build.json'));assert.equal(metadata.buildRevision,info.buildRevision);

});
