import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createAppServer} from '../server.mjs';

const [phase, expectedArch, expectedUiSha] = process.argv.slice(2);
assert.equal(process.arch, expectedArch);
assert.match(process.versions.modules, /^\d+$/);
const build = JSON.parse(await readFile(new URL('../public/build.json', import.meta.url)));
assert.equal(build.uiAssetSha256, expectedUiSha);

async function request(url, init) {
  const response = await fetch('http://127.0.0.1' + url, {signal: AbortSignal.timeout(4000), ...init});
  assert.equal(response.status, 200, url);
  return response;
}

if (phase === 'prepare') {
  // This entrypoint only runs on a stopped, empty synthetic volume.
  const app = createAppServer({learningEnabled: false, geoAutoUpdate: false, notificationIntervalMs: 0,
    operationalLogging: false, strictShutdown: true});
  try {
    await app.logs.ready;
    const timestamp = new Date(Date.now() - 48 * 3600000).toISOString();
    await app.logs.ingest([{eventHash: 'em-archive', timestamp, clientIp: '192.0.2.1',
      protocol: 'Udp', responseType: 'Recursive', rcode: 'NoError', responseRtt: 42,
      qname: 'archive.example', qtype: 'A', qclass: 'IN', answers: '', diagnosticClass: 'normal',
      rawJson: '{}', createdAt: timestamp}]);
    assert.equal(await app.logs.call('archiveDay', timestamp.slice(0, 10)), 1);
    assert.equal((await app.logs.get('SELECT count(*) n FROM all_logs WHERE archived')).n, 1);
    app.database.prepare('INSERT INTO client_notes(client_ip,note,updated_at) VALUES(?,?,?)')
      .run('192.0.2.1', 'synthetic', timestamp);
    app.database.prepare('INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)')
      .run('domain', 'excluded.example', timestamp);
  } finally {
    await app.closeStorage();
  }
} else {
  assert.ok(['initial', 'restored', 'restarted'].includes(phase));
  const health = await request('/healthz');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  const value = await health.json();
  assert.equal(value.schemaVersion, 4111);
  for (const key of ['buildRevision', 'uiRevision', 'uiAssetSha256']) assert.equal(value[key], build[key]);
  const html = await (await request('/')).text();
  const script = html.match(/src="(\/assets\/app-[^"]+\.js\?rev=[^"]+)"/)[1].replace('&amp;', '&');
  const response = await request(script);
  const digest = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
  assert.equal(digest, build.assets[script.split('?')[0].slice(1)]);
  const state = await (await request('/api/health')).json();
  assert.equal(state.storage, 'duckdb-parquet');
  assert.equal(state.total, {initial: 1, restored: 2, restarted: 3}[phase]);
  const {notes} = await (await request('/api/client-notes')).json();
  assert.equal(notes[0].note, 'synthetic');
  const {rules} = await (await request('/api/stat-exclusions')).json();
  assert.equal(rules[0].value, 'excluded.example');
  if (phase !== 'restarted') {
    const payload = [{timestamp: new Date().toISOString(), clientIp: '192.0.2.1', protocol: 'Udp',
      responseType: 'Recursive', rcode: 'NoError', responseRtt: 42,
      question: {questionName: phase + '.example', questionType: 'A', questionClass: 'IN'}}];
    const ingest = await request('/api/ingest', {method: 'POST', body: JSON.stringify(payload),
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer em-synthetic-test-only'}});
    const result = await ingest.json();
    assert.equal(result.accepted, 1);
    assert.equal(result.duplicates, 0);
  }
}
console.log(JSON.stringify({phase, architecture: process.arch, node: process.version,
  abi: process.versions.modules, sqlite: process.versions.sqlite, schema: 4111, uiAssetSha256: expectedUiSha}));
