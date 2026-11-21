import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SNAPSHOT_VERSION,
  normalizeSnapshotExclusionFilter,
  snapshotResponseTypesSql,
  snapshotVersionForExclusions
} from '../dashboard-snapshot-query.mjs';

test('snapshot versions are tied to the exact active exclusion filter', () => {
  assert.equal(snapshotVersionForExclusions(null), SNAPSHOT_VERSION);
  const a = { where: 'NOT (qname = ? COLLATE NOCASE)', params: ['a.test'], ruleCount: 1 };
  const b = { where: 'NOT (qname = ? COLLATE NOCASE)', params: ['b.test'], ruleCount: 1 };
  assert.equal(snapshotVersionForExclusions(a), snapshotVersionForExclusions(a));
  assert.notEqual(snapshotVersionForExclusions(a), snapshotVersionForExclusions(b));
  assert.notEqual(snapshotVersionForExclusions(a), snapshotVersionForExclusions(null));
});

test('snapshot response-type SQL applies the active exclusion predicate to raw rows', () => {
  const filter = { where: 'NOT (qname = ?)', params: ['excluded.test'], ruleCount: 1 };
  const normalized = normalizeSnapshotExclusionFilter(filter);
  assert.deepEqual(normalized.params, ['excluded.test']);
  const sql = snapshotResponseTypesSql(['2026-01-01'], (v) => `'${v}'`, normalized.where);
  assert.match(sql, /timestamp >= \? AND timestamp < \? AND \(NOT \(qname = \?\)\)/);
  assert.match(sql, /FROM archive_stat_5m/);
  assert.match(sql, /HAVING SUM\(count\) > 0/,
    'snapshot aggregation must not return zero-count response types absent from raw results');
});
