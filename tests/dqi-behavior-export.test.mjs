import test from 'node:test';
import assert from 'node:assert/strict';
import { lstat, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  DQI_BEHAVIOR_CSV_HEADER,
  exportDqiBehaviorBuckets,
  loadOrCreateBehaviorHmacKey
} from '../dqi-behavior-export.mjs';

const NOW = new Date('2026-11-23T10:00:00.000Z');
const KEY = Buffer.alloc(32, 7);

function fakeLogs(rows) {
  const calls = [];
  return {
    calls,
    async all(sql, params) {
      calls.push({ sql, params });
      return rows;
    }
  };
}

test('exports real all_logs aggregates as the strict DQI CSV contract with HMAC-only device keys', async () => {
  const logs = fakeLogs([
    { client_ip: '10.0.0.8', bucket_start: '2026-11-20T08:00:00.000Z', normalized_domain: 'API.ALPHA.COM.', query_count: 5 },
    { client_ip: '10.0.0.8', bucket_start: '2026-11-20T08:05:00.000Z', normalized_domain: 'cdn.example.com', query_count: 2 },
    { client_ip: '2001:db8::8', bucket_start: '2026-11-20T08:10:00.000Z', normalized_domain: 'printer.lan', query_count: 3 },
    { client_ip: '10.0.0.9', bucket_start: '2026-11-20T08:15:00.000Z', normalized_domain: 'bad-domain', query_count: 1 }
  ]);
  const result = await exportDqiBehaviorBuckets({
    logs,
    deviceTypeByClientIp: { '10.0.0.8': 'phone', '2001:db8::8': 'nas' },
    deviceVendorByClientIp: { '10.0.0.8': 'vivo', '2001:db8::8': 'unknown' },
    exclusionFilter: { where: 'qname <> ?', params: ['excluded.test'], ruleCount: 1 },
    hmacKey: KEY,
    windowDays: 7,
    bucketMinutes: 5,
    now: NOW
  });

  const lines = result.csv.trimEnd().split('\n');
  assert.equal(lines[0], DQI_BEHAVIOR_CSV_HEADER);
  assert.equal(lines.length, 4);
  const alphaLine = lines.find(line => line.includes(',api.alpha.com,'));
  assert.match(alphaLine, /^[a-f0-9]{64},2026-11-20T08:00:00\.000Z,api\.alpha\.com,5,phone,vivo$/);
  const cdnLine = lines.find(line => line.includes(',cdn.example.com,'));
  assert.equal(alphaLine.split(',')[0], cdnLine.split(',')[0]);
  const printerLine = lines.find(line => line.includes(',printer.lan,'));
  assert.match(printerLine, /^[a-f0-9]{64},2026-11-20T08:10:00\.000Z,printer\.lan,3,nas,unknown$/);
  assert.doesNotMatch(result.csv, /10\.0\.0\.8|2001:db8::8|10\.0\.0\.9/);
  assert.equal(result.summary.rows, 3);
  assert.equal(result.summary.devices, 2);
  assert.equal(result.summary.distinctDomains, 3);
  assert.equal(result.summary.excludedDomains, 1);
  assert.equal(result.summary.deviceTypeCounts.phone, 2);
  assert.equal(result.summary.deviceTypeCounts.nas, 1);
  assert.equal(result.summary.deviceVendorCounts.vivo, 2);
  assert.equal(result.summary.windowDays, 7);
  assert.equal(result.summary.bucketMinutes, 5);

  const call = logs.calls[0];
  assert.match(call.sql, /FROM all_logs/);
  assert.match(call.sql, /response_type <> 'Blocked'/);
  assert.match(call.sql, /rcode = 'NoError'/);
  assert.match(call.sql, /date_trunc\('minute'/);
  assert.match(call.sql, /EXTRACT\(minute/);
  assert.match(call.sql, /GROUP BY client_ip, bucket_start, normalized_domain/);
  assert.match(call.sql, /qname <> \?/);
  assert.deepEqual(call.params, [
    '2026-11-16T10:00:00.000Z',
    '2026-11-23T10:00:00.000Z',
    'excluded.test',
    500001
  ]);
});

test('same local key gives stable pseudonyms and different keys cannot correlate devices', async () => {
  const rows = [
    { client_ip: '10.0.0.8', bucket_start: '2026-11-20T08:00:00.000Z', normalized_domain: 'api.alpha.com', query_count: 1 }
  ];
  const first = await exportDqiBehaviorBuckets({ logs: fakeLogs(rows), hmacKey: KEY, now: NOW });
  const second = await exportDqiBehaviorBuckets({ logs: fakeLogs(rows), hmacKey: KEY, now: NOW });
  const third = await exportDqiBehaviorBuckets({ logs: fakeLogs(rows), hmacKey: Buffer.alloc(32, 8), now: NOW });
  const a = first.csv.split('\n')[1].split(',')[0];
  const b = second.csv.split('\n')[1].split(',')[0];
  const c = third.csv.split('\n')[1].split(',')[0];
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.equal(a.length, 64);

  const ipv6Expanded = await exportDqiBehaviorBuckets({
    logs: fakeLogs([{
      client_ip: '2001:0db8:0:0:0:0:0:8',
      bucket_start: '2026-11-20T08:00:00.000Z',
      normalized_domain: 'api.alpha.com',
      query_count: 1
    }]), hmacKey: KEY, now: NOW
  });
  const ipv6Compressed = await exportDqiBehaviorBuckets({
    logs: fakeLogs([{
      client_ip: '2001:db8::8',
      bucket_start: '2026-11-20T08:00:00.000Z',
      normalized_domain: 'api.alpha.com',
      query_count: 1
    }]), hmacKey: KEY, now: NOW
  });
  assert.equal(
    ipv6Expanded.csv.split('\n')[1].split(',')[0],
    ipv6Compressed.csv.split('\n')[1].split(',')[0]
  );
});

test('stable UI device identity survives a client IP change and merges the same device', async () => {
  const identity = '11111111-1111-4111-8111-111111111111';
  const rows = [
    { client_ip: '10.0.0.8', bucket_start: '2026-11-20T08:00:00.000Z', normalized_domain: 'api.alpha.com', query_count: 2 },
    { client_ip: '10.0.0.18', bucket_start: '2026-11-20T08:00:00.000Z', normalized_domain: 'api.alpha.com', query_count: 3 }
  ];
  const result = await exportDqiBehaviorBuckets({
    logs: fakeLogs(rows),
    hmacKey: KEY,
    deviceIdentityByClientIp: { '10.0.0.8': identity, '10.0.0.18': identity },
    deviceTypeByClientIp: { '10.0.0.8': 'phone', '10.0.0.18': 'phone' },
    deviceVendorByClientIp: { '10.0.0.8': 'vivo', '10.0.0.18': 'vivo' },
    now: NOW
  });
  const lines = result.csv.trimEnd().split('\n');
  assert.equal(lines.length, 2);
  const alphaLine = lines.find(line => line.includes(',api.alpha.com,'));
  assert.match(alphaLine, /^[a-f0-9]{64},2026-11-20T08:00:00\.000Z,api\.alpha\.com,5,phone,vivo$/);
  assert.doesNotMatch(result.csv, /10\.0\.0\.(8|18)|11111111-1111/);
  assert.equal(result.summary.devices, 1);
  assert.equal(result.summary.rows, 1);
});

test('duplicate source aggregates are rejected even when migrated client identities merge', async () => {
  const base = { bucket_start: '2026-11-20T08:00:00.000Z', normalized_domain: 'api.alpha.com', query_count: 1 };
  await assert.rejects(exportDqiBehaviorBuckets({
    logs: fakeLogs([
      { ...base, client_ip: '10.0.0.8' },
      { ...base, client_ip: '10.0.0.8' }
    ]),
    hmacKey: KEY,
    now: NOW
  }), error => error.code === 'DQI_BEHAVIOR_DUPLICATE_EVENT');
});

test('local HMAC key is generated once with owner-only permissions and is never replaced', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dqi-behavior-key-'));
  const path = join(root, 'private', 'device.key');
  try {
    const first = await loadOrCreateBehaviorHmacKey(path);
    const second = await loadOrCreateBehaviorHmacKey(path);
    const stat = await lstat(path);
    assert.equal(first.length, 32);
    assert.deepEqual(first, second);
    assert.equal(stat.mode & 0o777, 0o600);
    assert.deepEqual(await readFile(path), first);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('refuses a symlink or malformed local HMAC key', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dqi-behavior-key-invalid-'));
  try {
    const real = join(root, 'real.key');
    const link = join(root, 'linked.key');
    await import('node:fs/promises').then(({ writeFile }) => writeFile(real, Buffer.alloc(32, 1)));
    await symlink(real, link);
    await assert.rejects(loadOrCreateBehaviorHmacKey(link), error => error.code === 'DQI_BEHAVIOR_KEY_INVALID');
    const malformed = join(root, 'bad.key');
    await import('node:fs/promises').then(({ writeFile }) => writeFile(malformed, Buffer.alloc(16, 1)));
    await assert.rejects(loadOrCreateBehaviorHmacKey(malformed), error => error.code === 'DQI_BEHAVIOR_KEY_INVALID');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('rejects non-IP identifiers, duplicate events, bad buckets and invalid ranges', async () => {
  const base = { bucket_start: '2026-11-20T08:00:00.000Z', normalized_domain: 'api.alpha.com', query_count: 1 };
  await assert.rejects(exportDqiBehaviorBuckets({
    logs: fakeLogs([{ ...base, client_ip: '001122334455' }]), hmacKey: KEY, now: NOW
  }), error => error.code === 'DQI_BEHAVIOR_DEVICE_INVALID');
  await assert.rejects(exportDqiBehaviorBuckets({
    logs: fakeLogs([
      { ...base, client_ip: '10.0.0.8' },
      { ...base, client_ip: '10.0.0.8' }
    ]), hmacKey: KEY, now: NOW
  }), error => error.code === 'DQI_BEHAVIOR_DUPLICATE_EVENT');
  await assert.rejects(exportDqiBehaviorBuckets({
    logs: fakeLogs([{ ...base, client_ip: '10.0.0.8', bucket_start: '2026-11-20T08:01:00.000Z' }]),
    hmacKey: KEY, now: NOW
  }), error => error.code === 'DQI_BEHAVIOR_BUCKET_INVALID');
  await assert.rejects(exportDqiBehaviorBuckets({
    logs: fakeLogs([]), hmacKey: KEY, windowDays: 6, now: NOW
  }), error => error.code === 'DQI_BEHAVIOR_RANGE_INVALID');
  await assert.rejects(exportDqiBehaviorBuckets({
    logs: fakeLogs([]), hmacKey: Buffer.alloc(8), now: NOW
  }), error => error.code === 'DQI_BEHAVIOR_KEY_INVALID');
});

test('caps export rows before materializing an oversized CSV', async () => {
  const logs = fakeLogs([]);
  logs.all = async (sql, params) => {
    logs.calls.push({ sql, params });
    return new Array(500_001);
  };
  await assert.rejects(exportDqiBehaviorBuckets({
    logs, hmacKey: KEY, now: NOW
  }), error => error.code === 'DQI_BEHAVIOR_EXPORT_LIMIT');
});
