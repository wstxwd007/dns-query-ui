import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateReleaseAssets } from "../release-assets.mjs";

async function releaseFixture({ indexVersion = "4.11.28", assetVersion = "4.11.28", bundleVersion = "4.11.28", includeJs = true } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "dns-release-assets-"));
  await mkdir(path.join(root, "public", "assets"), { recursive: true });
  await writeFile(path.join(root, "package.json"), JSON.stringify({ version: "4.11.28" }));
  await writeFile(path.join(root, "public", "index.html"), `
    <script type="module" src="/assets/app-v${indexVersion}.js"></script>
    <link rel="stylesheet" href="/assets/app-v${indexVersion}.css">
  `);
  if (includeJs) await writeFile(path.join(root, "public", "assets", `app-v${assetVersion}.js`), `const version="v${bundleVersion}";`);
  await writeFile(path.join(root, "public", "assets", `app-v${assetVersion}.css`), "body{}\n");
  return root;
}

test("release asset validation accepts matching package, index, files and runtime bundle", async (t) => {
  const root = await releaseFixture();
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.deepEqual(validateReleaseAssets(root), {
    version: "4.11.28", js: "app-v4.11.28.js", css: "app-v4.11.28.css"
  });
});

test("release asset validation rejects an old public index or missing current asset", async (t) => {
  const oldIndex = await releaseFixture({ indexVersion: "4.11.11", assetVersion: "4.11.11", bundleVersion: "4.11.11" });
  const missingJs = await releaseFixture({ includeJs: false });
  t.after(() => Promise.all([
    rm(oldIndex, { recursive: true, force: true }),
    rm(missingJs, { recursive: true, force: true })
  ]));
  assert.throws(() => validateReleaseAssets(oldIndex), /未引用 \/assets\/app-v4\.11\.28\.js/);
  assert.throws(() => validateReleaseAssets(missingJs), /缺少 production JS/);
});

test("release asset validation rejects a renamed bundle carrying an old runtime version", async (t) => {
  const root = await releaseFixture({ bundleVersion: "4.11.11" });
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.throws(() => validateReleaseAssets(root), /未包含运行版本 v4\.11\.28/);
});
