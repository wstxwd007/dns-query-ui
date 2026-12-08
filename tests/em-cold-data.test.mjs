import assert from 'node:assert/strict';
import {appendFile, lstat, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {createAppServer} from '../server.mjs';
import {seedPerformanceFixture} from '../tools/dqi-r321-fixture.mjs';
import {coldData} from '../tools/cold-data.mjs';

function openLocal(root) {
  return createAppServer({configPath: path.join(root, 'settings.sqlite'),
    logDatabasePath: path.join(root, 'dns-hot.duckdb'), archiveDirectory: path.join(root, 'archive'),
    learningEnabled: false, geoAutoUpdate: false, notificationIntervalMs: 0,
    operationalLogging: false, strictShutdown: true, archiveAfterDays: 365});
}

test('cold backup seals all files, restores archived and hot data, and rejects unsafe copies', {
  skip: process.platform === 'win32' && 'POSIX data permissions are required'
}, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'dns-em-cold-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const source = path.join(root, 'original');
  const backup = path.join(root, 'backup');
  const restored = path.join(root, 'restored');
  const app = openLocal(source);
  let hot;
  try {
    await app.logs.ready;
    await seedPerformanceFixture(app, {count: 1000});
    app.database.prepare('INSERT INTO client_notes(client_ip,note,updated_at) VALUES(?,?,?)').run('192.0.2.1', 'synthetic', '2026-11-03T04:00:00.000Z');
    app.database.prepare('INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)')
      .run('domain', 'example.test', '2026-11-03T04:00:00.000Z');
    hot = await app.logs.get('SELECT count(*) n FROM dns_logs');
  } finally {
    await app.closeStorage();
  }
  const limits = {maxBytes: 128 * 1024 * 1024, stopped: true};
  await writeFile(path.join(source, 'synthetic-private-state'), 'synthetic trust-state bytes\n', {mode: 0o600});
  const sourceBytes = await readFile(path.join(source, 'settings.sqlite'));
  await assert.rejects(coldData({mode: 'backup', source, destination: backup, ...limits, maxBytes: 1}), /budget/);
  const sidecar = path.join(source, 'settings.sqlite-wal');
  await writeFile(sidecar, 'dirty');
  await assert.rejects(coldData({mode: 'backup', source, destination: backup, ...limits}), /sidecar/);
  await rm(sidecar);
  const result = await coldData({mode: 'backup', source, destination: backup, ...limits});
  assert.equal(result.schema, 4111);
  assert.ok(result.partitions > 0);
  assert.equal((await stat(path.join(backup, 'manifest.json'))).mode & 0o777, 0o600);
  const manifest = JSON.parse(await readFile(path.join(backup, 'manifest.json')));
  assert.equal(manifest.validation.settings.notes, 1);
  assert.equal(manifest.validation.settings.exclusions, 1);
  assert.equal(Number(manifest.validation.hot.n), hot.n);

  await coldData({mode: 'restore', source: backup, destination: restored, ...limits});
  assert.equal((await stat(restored)).mode & 0o777, 0o700);
  assert.equal(await readFile(path.join(restored, 'synthetic-private-state'), 'utf8'), 'synthetic trust-state bytes\n');
  let recovered = openLocal(restored);
  try {
    await recovered.logs.ready;
    assert.deepEqual(await recovered.logs.get('SELECT count(*) n FROM dns_logs'), hot);
    const archive = await recovered.logs.get('SELECT count(*) n FROM all_logs WHERE archived');
    assert.equal(archive.n, manifest.validation.archive.reduce((count, part) => count + Number(part.n), 0));
    assert.equal(recovered.database.prepare('SELECT note FROM client_notes').get().note, 'synthetic');
    recovered.database.prepare('UPDATE client_notes SET note=?').run('after recovery');
    await recovered.logs.call('archiveDay', '2026-11-03');
    assert.ok((await recovered.logs.get('SELECT count(*) n FROM all_logs WHERE archived')).n > archive.n);
  } finally {
    await recovered.closeStorage();
  }
  recovered = openLocal(restored);
  try {
    assert.equal(recovered.database.prepare('SELECT note FROM client_notes').get().note, 'after recovery');
    const remaining = await recovered.logs.get('SELECT count(*) n FROM dns_logs WHERE substr(timestamp, 1, 10) = ?', ['2026-11-03']);
    assert.equal(remaining.n, 0);
  } finally {
    await recovered.closeStorage();
  }
  assert.deepEqual(await readFile(path.join(source, 'settings.sqlite')), sourceBytes);
  await appendFile(path.join(backup, 'data', 'synthetic-private-state'), 'tampered');
  const rejected = path.join(root, 'rejected');
  await assert.rejects(coldData({mode: 'restore', source: backup, destination: rejected, ...limits}), /SHA-256 mismatch/);
  await assert.rejects(lstat(rejected), {code: 'ENOENT'});
});
