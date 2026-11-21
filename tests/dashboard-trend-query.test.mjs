import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDashboardTrendQuery } from '../dashboard-trend-query.mjs';

function fixture(count) {
  const start = Date.parse('2026-01-01T00:00:00.000Z');
  const buckets = Array.from({ length: count }, (_, index) => ({
    start: new Date(start + index * 3600000),
    end: new Date(start + (index + 1) * 3600000)
  }));
  const filter = { where: 'client_ip <> ? AND diagnostic_class <> ?', params: ['10.0.0.1', 'blocked'] };
  return { buckets, filter };
}

test('trend query emits one aggregate row per calendar bucket and preserves all category fields', () => {
  const fields = ['total', 'normal', 'latency_observe', 'client_format_error', 'cached_failure_response',
    'blocked', 'nxdomain', 'warning_slow', 'severe', 'dns_failure'];
  for (const count of [1, 2, 3, 4, 12, 24, 26, 28, 73]) {
    const { buckets, filter } = fixture(count);
    const start = buckets[0].start.toISOString();
    const end = buckets.at(-1).end.toISOString();
    const query = buildDashboardTrendQuery(buckets, start, end, filter);
    assert.equal((query.sql.match(/\?/g) || []).length, query.params.length);
    assert.equal(query.params.length, count - 1 + 2 + filter.params.length);
    assert.deepEqual(query.params.slice(-4), [start, end, ...filter.params]);
    assert.equal((query.sql.match(/timestamp < \?/g) || []).length, count);
    assert.match(query.sql, /timestamp >= \? AND timestamp < \? AND client_ip <> \? AND diagnostic_class <> \?/);
    assert.match(query.sql, /FROM all_logs/);
    assert.match(query.sql, /LEFT JOIN aggregated/);
    assert.match(query.sql, /ORDER BY buckets\.bucket/);
    for (const field of fields) assert.ok(query.sql.includes(`AS ${field}`), `${count} buckets: ${field}`);
    for (const index of [0, count - 1]) assert.ok(query.sql.includes(`(${index})`));
    assert.doesNotMatch(query.sql, /JOIN events ON events\.timestamp >= buckets\.bucket_start/);
  }
});

test('trend query reject gaps, overlaps, reversed buckets and a window mismatch', () => {
  const { buckets, filter } = fixture(5);
  const start = buckets[0].start.toISOString();
  const end = buckets.at(-1).end.toISOString();
  assert.throws(() => buildDashboardTrendQuery([], start, end, filter), /requires buckets/);
  assert.throws(() => buildDashboardTrendQuery(buckets, start, new Date(end).toISOString().replace('05:00', '06:00'), filter), /bounds/);
  const gap = buckets.map((bucket) => ({ ...bucket }));
  gap[1].start = new Date(gap[1].start.getTime() + 1);
  assert.throws(() => buildDashboardTrendQuery(gap, start, end, filter), /contiguous/);
  const overlap = buckets.map((bucket) => ({ ...bucket }));
  overlap[1].start = new Date(overlap[1].start.getTime() - 1);
  assert.throws(() => buildDashboardTrendQuery(overlap, start, end, filter), /contiguous/);
  const zero = buckets.map((bucket) => ({ ...bucket }));
  zero[1].end = zero[1].start;
  assert.throws(() => buildDashboardTrendQuery(zero, start, end, filter), /nonempty/);
});

// Validate generated balanced SQL CASE against interval membership across every
// boundary, without requiring DuckDB to be installed for this structural test.
test('balanced timestamp classification retains all inclusive starts and exclusive ends', () => {
  const { buckets, filter } = fixture(26);
  const start = buckets[0].start.toISOString();
  const end = buckets.at(-1).end.toISOString();
  const { sql, params } = buildDashboardTrendQuery(buckets, start, end, filter);
  const caseSql = sql.slice(sql.indexOf('SELECT ') + 7, sql.indexOf(' AS bucket, diagnostic_class'));
  let offset = 0;
  const tokens = caseSql.match(/CASE|WHEN|timestamp|<|\?|THEN|ELSE|END|\d+/g);
  let pos = 0;
  function parse() {
    const next = tokens[pos++];
    if (next !== 'CASE') return { index: Number(next) };
    assert.deepEqual(tokens.slice(pos, pos + 5), ['WHEN', 'timestamp', '<', '?', 'THEN']);
    pos += 5;
    const boundary = params[offset++];
    const left = parse();
    assert.equal(tokens[pos++], 'ELSE');
    const right = parse();
    assert.equal(tokens[pos++], 'END');
    return { boundary, left, right };
  }
  const tree = parse();
  assert.equal(offset, 25);
  assert.equal(pos, tokens.length);
  const resolve = (node, time) => 'index' in node ? node.index
    : resolve(time < node.boundary ? node.left : node.right, time);
  for (let i = 0; i < buckets.length; i++) {
    for (const instant of [buckets[i].start.getTime(), buckets[i].end.getTime() - 1]) {
      assert.equal(resolve(tree, new Date(instant).toISOString()), i);
    }
  }
});
