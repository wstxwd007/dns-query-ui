import assert from 'node:assert/strict';
import test from 'node:test';
import { snapshotCut, snapshotPlanValid, snapshotResponseTypesSql, snapshotTrendSql, SNAPSHOT_COUNTS } from '../dashboard-snapshot-query.mjs';

test('cold archive snapshots cover only complete UTC five-minute intervals', () => {
  assert.deepEqual(snapshotCut('2026-10-01T00:01:00.000Z', '2026-10-01T00:12:00.000Z'), {
    start: '2026-10-01T00:01:00.000Z', end: '2026-10-01T00:12:00.000Z',
    fullStart: '2026-10-01T00:05:00.000Z', fullEnd: '2026-10-01T00:10:00.000Z',
    firstEdge: ['2026-10-01T00:01:00.000Z', '2026-10-01T00:05:00.000Z'],
    lastEdge: ['2026-10-01T00:10:00.000Z', '2026-10-01T00:12:00.000Z']
  });
  assert.equal(snapshotCut('2026-10-01T00:01:00.000Z', '2026-10-01T00:04:00.000Z'), null);
  assert.equal(snapshotPlanValid({ type: 'trend', buckets: [{ start: '2026-10-01T00:02:00.000Z', end: '2026-10-01T01:00:00.000Z' }] },
    { start: '2026-10-01T00:02:00.000Z', end: '2026-10-01T01:00:00.000Z' }), false);
  assert.equal(Object.keys(SNAPSHOT_COUNTS).length, 9);
});

test('trend snapshot SQL reuses original classification and excludes incomplete final five minutes', () => {
  const cut = snapshotCut('2026-10-01T00:00:00.000Z', '2026-10-01T00:12:00.000Z');
  const quote = (value) => `'${value}'`;
  const query = snapshotTrendSql('SELECT 1 AS bucket, 3 AS total', ['2026-10-01'], [
    { start: '2026-10-01T00:00:00.000Z', end: '2026-10-01T00:05:00.000Z' },
    { start: '2026-10-01T00:05:00.000Z', end: '2026-10-01T00:12:00.000Z' }
  ], cut, quote);
  assert.match(query, /2026-10-01T00:10:00.000Z/);
  assert.doesNotMatch(query, /2026-10-01T00:12:00.000Z/);
  assert.match(query, /archive_stat_5m/);
  assert.match(query, /cached\.dns_failure/);
  assert.match(snapshotResponseTypesSql(['2026-10-01'], quote), /GROUP BY value HAVING SUM\(count\) > 0 ORDER BY count DESC/);
});
