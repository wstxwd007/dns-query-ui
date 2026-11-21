import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { compile } from "svelte/compiler";
import { elementsByTag, installFakeDom } from "./helpers/fake-dom.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tabLabels = {
  general: "常规设置",
  collection: "采集与存储",
  analysis: "分析与规则",
  notifications: "通知设置",
  system: "系统与维护"
};

const bootstrap = {
  tdnsUrl: "http://127.0.0.1:5380",
  ingestEndpoint: "/api/ingest",
  ingestToken: "",
  maxQueueSize: 1000,
  archiveAfterDays: 14,
  retentionDays: 90,
  connection: { state: "connected", lastIngestAgeSeconds: 2, lastReceived: 10, lastIngestAt: new Date().toISOString() },
  storage: { hot: 10, archived: 0, total: 10, pending: 0, mainBytes: 1024, archiveBytes: 0, archiveFiles: 0, lastArchiveAt: null, diskUsedRate: 0.2, diskFreeBytes: 1024 },
  maintenance: { status: "idle", lastError: "", lastSuccessAt: null },
  integrity: { status: "idle" }
};

const behavior = {
  enabled: true,
  currentWindowHours: 24,
  baselineDays: 14,
  minimumQueries: 30,
  cacheSeconds: 300,
  guardian: {
    enabled: false,
    allowedStart: "07:00",
    allowedEnd: "22:00",
    minimumDomainQueries: 3,
    notifyEnabled: false,
    watchedCategories: [],
    customRules: {}
  }
};

const notifications = {
  settings: {
    enabled: false,
    notifyRecovery: true,
    repeatMinutes: 0,
    collectionSilenceMinutes: 10,
    criticalSlowThreshold: 2000,
    upstreamFailureThreshold: 10,
    warningSlowThreshold: 1000
  },
  channels: [],
  events: []
};

const ipInfo = {
  enabled: false,
  autoUpdate: false,
  scheduledCheck: false,
  checkIntervalDays: 7,
  retryIntervalHours: 12,
  connectionMode: "direct",
  databaseUrl: "",
  versionUrl: "",
  mirrorUrl: "",
  proxyUrl: "",
  proxyUsername: "",
  proxyPassword: "",
  database: { available: false, version: "", remoteVersion: "", size: 0, recordCount: 0, lastCheckedAt: null, lastUpdatedAt: null, nextCheckAt: null, lastError: "", databaseConnection: "direct", versionConnection: "direct" }
};

function responseFor(url) {
  if (url === "/api/settings/bootstrap") return bootstrap;
  if (url === "/api/stat-exclusions") return { rules: [] };
  if (url === "/api/client-notes") return { notes: [] };
  if (url === "/api/status") return { status: "ok", runtime: { uptimeSeconds: 120 } };
  if (url === "/api/runtime") return { connection: bootstrap.connection, storage: bootstrap.storage };
  if (url.startsWith("/api/collection-gaps")) return { ratio: 1, gapCount: 0, gapSeconds: 0, gaps: [], observations: [] };
  if (url === "/api/ip-info/settings") return ipInfo;
  if (url === "/api/notifications") return notifications;
  if (url === "/api/behavior/settings") return behavior;
  if (url.startsWith("/api/behavior?")) return { disabled: true };
  return null;
}

async function compileApp() {
  const result = await build({
    stdin: {
      contents: 'import App from "./src/App.svelte"; export { mount, tick, unmount } from "svelte"; export { App };',
      loader: "js",
      resolveDir: root
    },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    conditions: ["browser"],
    plugins: [{
      name: "svelte-tree-test",
      setup(esbuild) {
        esbuild.onLoad({ filter: /\.svelte$/ }, async ({ path: filename }) => {
          const source = await readFile(filename, "utf8");
          const output = compile(source, {
            filename,
            generate: "client",
            dev: false,
            fragments: "tree",
            css: "external"
          });
          return { contents: output.js.code, loader: "js", resolveDir: path.dirname(filename) };
        });
      }
    }]
  });
  const source = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);
}

function descendants(rootNode, selector) {
  return rootNode.querySelectorAll(selector);
}

function exactButton(rootNode, label) {
  return elementsByTag(rootNode, "button").find((button) => button.textContent.trim() === label);
}

function activeSettingsTab(document) {
  const nav = descendants(document.body, ".sidebar-submenu")[0];
  return elementsByTag(nav, "button").find((button) => button.getAttribute("aria-current") === "page");
}

function settingsHeading(document) {
  const body = descendants(document.body, ".settings-body")[0];
  return elementsByTag(body, "h3")[0]?.textContent.trim();
}

async function settle(tick, turns = 5) {
  for (let index = 0; index < turns; index += 1) {
    await Promise.resolve();
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

test("Settings real Svelte clicks keep canonical active state and rendered content aligned", async () => {
  const { document, window } = installFakeDom({ width: 1440 });
  globalThis.fetch = async (input) => {
    const payload = responseFor(String(input));
    return new Response(JSON.stringify(payload || { error: "fixture endpoint" }), {
    status: payload ? 200 : 503,
    headers: { "content-type": "application/json" }
    });
  };

  const { App, mount, tick, unmount } = await compileApp();
  const target = document.createElement("div");
  target.setAttribute("id", "app");
  document.body.appendChild(target);
  const app = mount(App, { target });

  try {
    await settle(tick);
    exactButton(document.body, "设置").click();
    await settle(tick, 2);
    const sidebar = descendants(document.body, ".sidebar-submenu")[0];
    exactButton(sidebar, "常规设置").click();
    await settle(tick, 8);

    const sequence = [
      "analysis", "collection", "analysis", "notifications", "analysis",
      "system", "analysis", "general", "analysis"
    ];
    for (const tab of sequence) {
      const currentSidebar = descendants(document.body, ".sidebar-submenu")[0];
      exactButton(currentSidebar, tabLabels[tab]).click();
      await settle(tick, 2);
      assert.equal(activeSettingsTab(document)?.textContent.trim(), tabLabels[tab], `active ${tab}`);
      assert.equal(settingsHeading(document), tabLabels[tab], `content ${tab}`);
    }

    window.innerWidth = 390;
    const settingsNav = descendants(document.body, ".settings-category-tabs")[0];
    for (const tab of ["general", "analysis", "collection", "analysis", "system", "analysis"]) {
      const button = elementsByTag(settingsNav, "button").find((item) => item.getAttribute("data-settings-tab") === tab);
      button.click();
      await settle(tick, 2);
      assert.equal(button.getAttribute("aria-current"), "page", `mobile selected ${tab}`);
      assert.equal(settingsHeading(document), tabLabels[tab], `mobile content ${tab}`);
    }

    exactButton(descendants(document.body, ".sidebar-links")[0], "设备行为").click();
    await settle(tick, 6);
    exactButton(document.body, "前往分析设置").click();
    await settle(tick, 8);
    assert.equal(activeSettingsTab(document)?.textContent.trim(), tabLabels.analysis, "Behavior entry active analysis");
    assert.equal(settingsHeading(document), tabLabels.analysis, "Behavior entry content analysis");
    for (const tab of ["general", "analysis"]) {
      exactButton(descendants(document.body, ".sidebar-submenu")[0], tabLabels[tab]).click();
      await settle(tick, 2);
      assert.equal(settingsHeading(document), tabLabels[tab], `Behavior return ${tab}`);
    }
  } finally {
    await unmount(app);
  }
});
