import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createHash } from 'node:crypto';
import { sourceFingerprint } from './build-fingerprint.mjs';
import { fileURLToPath } from "node:url";

export function validateReleaseAssets(root = process.cwd()) {
  const packagePath = path.join(root, "package.json");
  const publicDirectory = path.join(root, "public");
  const indexPath = path.join(publicDirectory, "index.html");
  const packageData = JSON.parse(readFileSync(packagePath, "utf8"));
  const version = String(packageData.version || "").trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`package.json version 无效：${version || "<empty>"}`);

  const expected = {
    js: `app-v${version}.js`,
    css: `app-v${version}.css`
  };
  const index = readFileSync(indexPath, "utf8");
  for (const [type, file] of Object.entries(expected)) {
    const reference = `/assets/${file}`;
    if (!index.includes(reference)) throw new Error(`public/index.html 未引用 ${reference}`);
    const assetPath = path.join(publicDirectory, "assets", file);
    if (!existsSync(assetPath)) throw new Error(`缺少 production ${type.toUpperCase()}：public/assets/${file}`);
  }

  const versionedAssets = readdirSync(path.join(publicDirectory, "assets"))
    .filter((file) => /^app-v\d+\.\d+\.\d+\.(?:js|css)$/.test(file));
  const unexpected = versionedAssets.filter((file) => file !== expected.js && file !== expected.css);
  if (unexpected.length) throw new Error(`存在其他版本 production asset：${unexpected.join(", ")}`);

  const bundle = readFileSync(path.join(publicDirectory, "assets", expected.js), "utf8");
  if (!bundle.includes(`v${version}`)) throw new Error(`production JS 未包含运行版本 v${version}`);
  if(existsSync(path.join(root,'build-fingerprint.mjs'))){
    const info=JSON.parse(readFileSync(path.join(publicDirectory,'build.json'),'utf8'));
    if(info.version!=='v'+version||!/^r41128-[a-f0-9]{12}$/.test(info.buildRevision)||info.buildRevision!=='r41128-'+info.uiRevision)throw Error('构建指纹无效');
    for(const name of ['index.html','assets/'+expected.js,'assets/'+expected.css])if(createHash('sha256').update(readFileSync(path.join(publicDirectory,name))).digest('hex')!==info.assets[name])throw Error('构建资产 SHA 不一致：'+name);
    if(!index.includes('?rev='+info.uiRevision)||!bundle.includes(info.buildRevision))throw Error('UI 与健康元数据构建身份不一致');
    if(existsSync(path.join(root,'src'))&&sourceFingerprint(root).buildRevision!==info.buildRevision)throw Error('public/ 与实际源码指纹不一致');
  }
  return { version, ...expected };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = validateReleaseAssets();
  console.log(`Release assets OK: v${result.version} (${result.js}, ${result.css})`);
}
