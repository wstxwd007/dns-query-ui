import {createHash} from 'node:crypto';
import {createReadStream, constants} from 'node:fs';
import {chmod, copyFile, lstat, mkdir, mkdtemp, open, readFile, readdir, realpath, rename, rm, rmdir, statfs} from 'node:fs/promises';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {DuckDBInstance} from '@duckdb/node-api';

const format = 'dns-query-ui-cold-data-v1';
const margin = 64 * 1024 * 1024;
const manifestName = 'manifest.json';
const portableSidecar = /(?:-wal|-shm|-journal|\.wal)$/i;

async function sha256(file) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

async function inventory(root, maxBytes, withHashes) {
  const entries = [];
  let bytes = 0;
  async function walk(relative = '') {
    for (const name of (await readdir(path.join(root, relative))).sort()) {
      if (name.includes('\\') || portableSidecar.test(name)) throw Error('Unsupported path or live database sidecar');
      const suffix = path.posix.join(relative, name);
      const file = path.join(root, suffix);
      const stat = await lstat(file);
      if (stat.isDirectory()) {
        entries.push({path: suffix, type: 'directory'});
        await walk(suffix);
        continue;
      }
      if (!stat.isFile() || stat.nlink !== 1) throw Error('Data must contain only directories and regular, unlinked files');
      bytes += stat.size;
      if (!Number.isSafeInteger(bytes) || bytes > maxBytes) throw Error('Data exceeds the explicit byte budget');
      const digest = withHashes ? await sha256(file) : null;
      entries.push({path: suffix, type: 'file', bytes: stat.size, sha256: digest});
    }
  }
  await walk();
  return {entries, bytes};
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function syncPath(file) {
  const handle = await open(file, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

async function copyInventory(source, target, {entries}) {
  for (const entry of entries) {
    const destination = path.join(target, entry.path);
    if (entry.type === 'directory') await mkdir(destination, {mode: 0o700});
    else {
      // The enclosing staging tree is private from creation onward.
      const handle = await open(destination, 'wx', 0o600);
      await handle.close();
      await copyFile(path.join(source, entry.path), destination);
      await chmod(destination, 0o600);
      await syncPath(destination);
    }
  }
  for (const entry of entries.filter(entry => entry.type === 'directory').reverse()) {
    await syncPath(path.join(target, entry.path));
  }
  await syncPath(target);
}

async function examineData(root, {entries}) {
  const paths = new Map(entries.map(entry => [entry.path, entry.type]));
  if (paths.get('settings.sqlite') !== 'file' || paths.get('dns-hot.duckdb') !== 'file' ||
      paths.get('archive') !== 'directory') throw Error('Missing default settings, hot store or archive directory');
  const sqliteUrl = pathToFileURL(path.join(root, 'settings.sqlite'));
  sqliteUrl.searchParams.set('immutable', '1');
  const sqlite = new DatabaseSync(sqliteUrl.href, {readOnly: true});
  let settings;
  try {
    sqlite.exec('PRAGMA trusted_schema=OFF;');
    const integrity = sqlite.prepare('PRAGMA integrity_check').all();
    const schema = sqlite.prepare('PRAGMA user_version').get().user_version;
    if (!same(integrity, [{integrity_check: 'ok'}]) || schema !== 4111) throw Error('SQLite integrity/schema verification failed');
    settings = {schema, integrity: 'ok', notes: sqlite.prepare('SELECT count(*) n FROM client_notes').get().n,
      exclusions: sqlite.prepare('SELECT count(*) n FROM statistic_exclusions').get().n};
  } finally {
    sqlite.close();
  }

  const instance = await DuckDBInstance.create(path.join(root, 'dns-hot.duckdb'), {
    access_mode: 'READ_ONLY', autoload_known_extensions: 'false', autoinstall_known_extensions: 'false'
  });
  const query = await instance.connect();
  const rows = async (sql, values) => (await query.runAndReadAll(sql, values)).getRowObjectsJson();
  try {
    const [hot] = await rows('SELECT count(*) n, min(timestamp) oldest, max(timestamp) newest FROM dns_logs');
    const columns = (await rows('DESCRIBE dns_logs')).map(row => [row.column_name, row.column_type]);
    const projection = columns.map(([name]) => '"' + name.replaceAll('"', '""') + '"').join(',');
    const archive = [];
    for (const entry of entries) {
      if (!entry.path.startsWith('archive/') || !entry.path.endsWith('.parquet')) continue;
      const partition = /^archive\/year=(\d{4})\/month=(\d{2})\/day=(\d{2})\/dns-logs\.parquet$/.exec(entry.path);
      if (!partition) throw Error('Unknown Parquet partition layout');
      const day = partition.slice(1).join('-');
      const file = path.join(root, entry.path);
      const described = await rows('DESCRIBE SELECT ' + projection + ' FROM read_parquet(?)', [file]);
      if (!same(columns, described.map(row => [row.column_name, row.column_type]))) throw Error('Parquet schema mismatch');
      const [summary] = await rows('SELECT count(*) n, min(timestamp) oldest, max(timestamp) newest, ' +
        'count(*) FILTER (WHERE timestamp IS NULL OR substr(timestamp, 1, 10) != ?) invalid FROM read_parquet(?)', [day, file]);
      if (Number(summary.invalid) !== 0) throw Error('Parquet timestamp is outside its partition');
      const {invalid, ...bounds} = summary;
      archive.push({day, ...bounds});
    }
    return {settings, hot, archive};
  } finally {
    query.closeSync();
    instance.closeSync();
  }
}

async function checkedRoot(directory) {
  if (!path.isAbsolute(directory) || !(await lstat(directory)).isDirectory() ||
      path.resolve(directory) !== await realpath(directory)) throw Error('Use an absolute physical directory path');
  return path.resolve(directory);
}

function within(parent, child) {
  const relative = path.relative(parent, child);
  return !relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep));
}

export async function coldData({mode, source, destination, maxBytes, stopped}) {
  if (process.platform === 'win32') throw Error('Use a POSIX filesystem with enforceable private permissions');
  if (!['backup', 'restore'].includes(mode) || !stopped || !Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw Error('Specify backup/restore, explicit --stopped and a positive byte budget');
  }
  source = await checkedRoot(source);
  const parent = await checkedRoot(path.dirname(destination));
  destination = path.resolve(destination);
  if (within(source, destination) || within(destination, source)) throw Error('Source and destination must be disjoint');
  const lock = destination + '.em-cold-lock';
  await mkdir(lock, {mode: 0o700});
  let staging;
  try {
    const assertAbsent = async file => {
      try { await lstat(file); } catch (error) { if (error.code === 'ENOENT') return; throw error; }
      throw Error('Destination already exists');
    };
    await assertAbsent(destination);
    const dataRoot = mode === 'backup' ? source : await checkedRoot(path.join(source, 'data'));
    let recorded;
    if (mode === 'restore') {
      const stat = await lstat(path.join(source, manifestName));
      if (!stat.isFile() || stat.nlink !== 1 || stat.size > 32 * 1024 * 1024) throw Error('Invalid backup manifest');
      recorded = JSON.parse(await readFile(path.join(source, manifestName), 'utf8'));
      if (recorded.format !== format) throw Error('Unknown backup manifest version');
    }
    const size = await inventory(dataRoot, maxBytes, false);
    const disk = await statfs(parent);
    if (disk.bsize * disk.bavail < size.bytes + margin) throw Error('Insufficient free disk space for isolated copy');
    const before = await inventory(dataRoot, size.bytes, true);
    if (recorded && !same(recorded.inventory, before)) throw Error('Backup inventory SHA-256 mismatch');
    staging = await mkdtemp(path.join(parent, '.dns-cold-'));
    const target = mode === 'backup' ? path.join(staging, 'data') : staging;
    if (mode === 'backup') await mkdir(target, {mode: 0o700});
    await copyInventory(dataRoot, target, before);
    const result = await examineData(target, before);
    if (!same(before, await inventory(target, size.bytes, true)) ||
        !same(before, await inventory(dataRoot, size.bytes, true))) throw Error('Data changed during offline copy');
    if (recorded && !same(recorded.validation, result)) throw Error('Restored database summary mismatch');
    if (mode === 'backup') {
      const temporary = path.join(staging, 'manifest.tmp');
      const handle = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
      try {
        await handle.writeFile(JSON.stringify({format, inventory: before, validation: result}, null, 2) + '\n');
        await handle.sync();
      } finally { await handle.close(); }
      await rename(temporary, path.join(staging, manifestName));
      await syncPath(staging);
    }
    await assertAbsent(destination);
    await rename(staging, destination);
    staging = undefined;
    await syncPath(parent);
    return {mode, bytes: before.bytes, files: before.entries.filter(entry => entry.type === 'file').length,
      schema: result.settings.schema, partitions: result.archive.length};
  } finally {
    if (staging) await rm(staging, {recursive: true, force: true});
    await rmdir(lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, source, destination, maxBytes, confirmation, ...extra] = process.argv.slice(2);
  if (extra.length || !source || !destination || !path.isAbsolute(destination) || !/^\d+$/.test(maxBytes || '')) {
    console.error('Usage: node tools/cold-data.mjs backup|restore SOURCE NEW_DESTINATION MAX_BYTES --stopped');
    process.exitCode = 1;
  } else {
    try {
      console.log(JSON.stringify(await coldData({mode, source, destination, maxBytes: Number(maxBytes),
        stopped: confirmation === '--stopped'})));
    } catch (error) {
      console.error('Cold data operation failed: ' + (error.code || error.message));
      process.exitCode = 1;
    }
  }
}
