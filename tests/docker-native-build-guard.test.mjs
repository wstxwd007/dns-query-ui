import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const docker = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
const script = readFileSync(new URL('../tools/qnap-dns-r32.sh', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));

test('production image explicitly installs the exact locked Alpine native bindings', () => {
  for (const arch of ['linux-x64-musl', 'linux-arm64-musl']) {
    const key = `node_modules/@duckdb/node-bindings-${arch}`;
    const version = pkg.packages[key]?.version;
    assert.equal(version, '1.5.5-r.1', `missing fixed ${key}`);
    assert.match(docker, new RegExp(`@duckdb/node-bindings-${arch}@${version.replaceAll('.', '\\.').replace('-', '\\-')}`));
  }
  assert.match(docker, /npm ci --omit=dev --include=optional/);
  assert.match(docker, /npm install --no-save --package-lock=false/);
  assert.match(docker, /DuckDBInstance\.create\(":memory:"\)/);
});
test('QNAP build script must verify real native loading in the just-built image', () => {
  assert.match(script, /docker run --rm --network none --entrypoint node/);
  assert.match(script, /IMAGE_DUCKDB_NATIVE=PASS/);
});
test('production runtime keeps the original pinned application dependencies and /data', () => {
  assert.match(docker, /COPY package\.json package-lock\.json \.\//);
  assert.match(docker, /VOLUME \["\/data"\]/);
  assert.doesNotMatch(script, /docker\s+(rm|volume rm|system prune)/);
});
