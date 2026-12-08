import {createHash} from 'node:crypto';
import {readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';

const sourceRevision = /^[a-f0-9]{12}$/;
const sha256 = /^[a-f0-9]{64}$/;

/** @param {string} root */
export function sourceFingerprint(root) {
  const {version} = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Invalid package version');
  const files = [];
  /** @param {string} directory */
  const walk = directory => {
    for (const entry of readdirSync(path.join(root, directory), {withFileTypes: true})) {
      const relative = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) walk(relative);
      else if (entry.isFile()) files.push(relative);
      else throw Error('Unsupported source input: ' + relative);
    }
  };
  for (const directory of ['src', 'static', 'domain-intelligence', 'vendor']) walk(directory);
  const buildFiles = ['package.json', 'package-lock.json', 'index.html', 'vite.config.ts',
    'svelte.config.js', 'tsconfig.json', 'Dockerfile'];
  for (const entry of readdirSync(root)) {
    if (entry.endsWith('.mjs') || buildFiles.includes(entry)) files.push(entry);
  }
  const hash = createHash('sha256');
  for (const name of files.sort()) {
    const bytes = readFileSync(path.join(root, name));
    // Normalize Git's checkout line endings for textual build inputs.
    const content = /\.(?:[cm]?js|ts|json|svelte|css|html|svg|md|txt|csv)$/i.test(name) || name === 'Dockerfile'
      ? Buffer.from(bytes.toString('utf8').replaceAll('\r\n', '\n'))
      : bytes;
    hash.update(JSON.stringify([name, content.length]) + '\n');
    hash.update(content);
  }
  const sourceSha256 = hash.digest('hex');
  const uiRevision = sourceSha256.slice(0, 12);
  return {version: 'v' + version, candidate: 'v' + version + '-candidate',
    buildRevision: 'r' + version.replaceAll('.', '') + '-' + uiRevision, uiRevision, sourceSha256};
}

/** @param {string} root */
export function publicInventory(root) {
  /** @type {Record<string, string>} */
  const assets = {};
  /** @param {string} directory */
  const walk = directory => {
    for (const entry of readdirSync(path.join(root, directory), {withFileTypes: true})) {
      const name = path.posix.join(directory, entry.name);
      if (entry.isDirectory()) walk(name);
      else if (!entry.isFile()) throw Error('Unsupported public asset: ' + name);
      else if (name !== 'build.json') {
        assets[name] = createHash('sha256').update(readFileSync(path.join(root, name))).digest('hex');
      }
    }
  };
  walk('');
  return Object.fromEntries(Object.entries(assets).sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1));
}

/** @param {Record<string, string>} assets */
export function uiAssetHash(assets) {
  const entries = Object.entries(assets).filter(([name]) => name !== 'index.html');
  return createHash('sha256').update(JSON.stringify(entries)).digest('hex');
}

/** @param {string} root */
export function readBuildInfo(root) {
  const {version} = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const fallback = {version: 'v' + version, candidate: 'v' + version + '-candidate',
    buildRevision: 'unbuilt', uiRevision: null, uiAssetSha256: null};
  try {
    const info = JSON.parse(readFileSync(path.join(root, 'public/build.json'), 'utf8'));
    if (info.version !== fallback.version || info.candidate !== fallback.candidate ||
        !sourceRevision.test(info.uiRevision) ||
        info.buildRevision !== 'r' + version.replaceAll('.', '') + '-' + info.uiRevision ||
        !sha256.test(info.uiAssetSha256) || !sha256.test(info.sourceSha256) ||
        !info.sourceSha256.startsWith(info.uiRevision)) throw Error('Invalid build identity');
    return Object.freeze(info);
  } catch {
    return Object.freeze(fallback);
  }
}
