import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createAppServer} from '../server.mjs';

test('runtime serves immutable entrypoints only for the current source and byte digests', async t => {
  const app = createAppServer({configPath: ':memory:', logDatabasePath: ':memory:', geoAutoUpdate: false,
    notificationIntervalMs: 0, learningEnabled: false, operationalLogging: false, username: '', password: ''});
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(async () => { await new Promise(resolve => app.close(resolve)); await app.closeStorage(); });
  const base = 'http://127.0.0.1:' + app.address().port;
  const manifest = JSON.parse(await readFile(new URL('../public/build.json', import.meta.url)));
  const health = await fetch(base + '/healthz');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal((await health.json()).uiAssetSha256, manifest.uiAssetSha256);
  const metadata = await fetch(base + '/build.json');
  assert.equal(metadata.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await metadata.json(), manifest);

  for (const type of ['js', 'css']) {
    const asset = 'assets/app-' + manifest.version + '.' + type;
    const current = base + '/' + asset + '?rev=' + manifest.uiRevision + '&sha=' + manifest.assets[asset];
    const served = await fetch(current);
    assert.equal(served.status, 200);
    assert.match(served.headers.get('cache-control'), /immutable/);
    const bytes = Buffer.from(await served.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'), manifest.assets[asset]);
    const etag = served.headers.get('etag');
    assert.equal((await fetch(current, {headers: {'If-None-Match': etag}})).status, 304);
    for (const url of [
      current.replace(manifest.uiRevision, '9bc90d8e4062'),
      current.replace(manifest.assets[asset], '0'.repeat(64)),
      current + '&rev=' + manifest.uiRevision,
      current.split('&')[0]
    ]) {
      const old = await fetch(url, {headers: {'If-None-Match': etag}});
      assert.equal(old.status, 404);
      assert.equal(old.headers.get('cache-control'), 'no-store');
    }
    assert.equal((await fetch(base + '/' + asset)).headers.get('cache-control'), 'no-store');
  }
});
