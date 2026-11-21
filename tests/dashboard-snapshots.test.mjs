import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { snapshotCut, snapshotPlanValid, SNAPSHOT_COUNTS, snapshotVersionForExclusions } from '../dashboard-snapshot-query.mjs';
import { DuckLogStore } from '../duck-log-store.mjs';
import { buildDashboardTrendQuery } from '../dashboard-trend-query.mjs';

const iso = (value) => new Date(value).toISOString();
const makeEvent = (timestamp, index, kind = 'Recursive') => ({
  eventHash: `snap-${index}`, timestamp, clientIp: `10.0.0.${index % 3 + 2}`,
  protocol: 'Udp', responseType: kind, responseRtt: index % 4 ? 20 : 2500,
  rcode: index % 7 === 0 ? 'ServerFailure' : 'NoError',
  qname: `host${index % 5}.test`, qtype: 'A', qclass: 'IN', answers: '',
  rawJson: '{}', diagnosticClass: 'normal', createdAt: timestamp
});
const normalize = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row)
  .map(([key, value]) => [key, typeof value === 'bigint' ? Number(value) : value])));

test('snapshot boundaries reserve partial five-minute edges and exclusion fingerprints are stable', () => {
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
  const filterA = { where: 'NOT (qname = ?)', params: ['a.test'], ruleCount: 1 };
  const filterB = { where: 'NOT (qname = ?)', params: ['b.test'], ruleCount: 1 };
  assert.equal(snapshotVersionForExclusions(filterA), snapshotVersionForExclusions(filterA));
  assert.notEqual(snapshotVersionForExclusions(filterA), snapshotVersionForExclusions(filterB));
  assert.notEqual(snapshotVersionForExclusions(filterA), snapshotVersionForExclusions(null));
});

test('cold five-minute projections and hot/boundary raw events preserve exact trend and response types', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dashboard-snapshot-v41125-'));
  const store = new DuckLogStore({ databasePath: path.join(root, 'hot.duckdb'), archiveDirectory: path.join(root, 'archive') });
  t.after(async () => { await store.close(); await rm(root, { recursive: true, force: true }); });
  await store.init();
  const origin = Date.parse('2026-01-31T16:00:00.000Z');
  const events = Array.from({ length: 240 }, (_, i) => makeEvent(iso(origin + (i * 60000)), i, i % 9 === 0 ? 'Blocked' : 'Recursive'));
  events.push(makeEvent('2026-02-01T00:01:12.000Z', 1000, 'Cached'));
  await store.ingest(events);
  await store.archiveDay('2026-01-31');
  await store.archiveDay('2026-02-01');
  const bucketStart = new Date('2026-01-31T16:00:00.000Z');
  const buckets = Array.from({ length: 5 }, (_, i) => ({
    start: new Date(bucketStart.getTime() + i * 3600000),
    end: new Date(bucketStart.getTime() + (i + 1) * 3600000)
  }));
  const start = buckets[0].start.toISOString();
  const end = '2026-01-31T20:13:17.000Z';
  buckets.at(-1).end = new Date(end);
  const exclusion = { where: 'TRUE', params: [] };
  const query = buildDashboardTrendQuery(buckets, start, end, exclusion);
  const scope = { start, end };
  const responseTypesSql = `SELECT response_type AS value, COUNT(*) AS count FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND TRUE AND response_type <> '' GROUP BY response_type ORDER BY count DESC`;
  const baselineTrend = normalize(await store.dashboardRead('all', query.sql, query.params, scope));
  const baselineTypes = normalize(await store.dashboardRead('all', responseTypesSql, [start, end], scope));
  const first = await store.buildArchiveSnapshots({ maxFiles: 1 });
  assert.equal(first.built, 1);
  await store.buildArchiveSnapshots({ maxFiles: 1 });
  const snapScope = { ...scope, snapshotPlan: { type: 'trend', buckets: buckets.map((b) => ({
    start: b.start.toISOString(), end: b.end.toISOString()
  })) } };
  assert.deepEqual(normalize(await store.dashboardRead('all', query.sql, query.params, snapScope)), baselineTrend);
  assert.ok(store.snapshotFilesUsed > 0, 'at least one archived file uses snapshot');
  assert.deepEqual(normalize(await store.dashboardRead('all', responseTypesSql, [start, end],
    { ...scope, snapshotPlan: { type: 'responseTypes' } })), baselineTypes);

  // Late archived-day traffic is in hot DuckDB and must be added exactly once;
  // a subsequent archive merge must invalidate old partition snapshots.
  await store.ingest([makeEvent('2026-01-31T19:53:00.000Z', 1001, 'Forwarded')]);
  const changed = normalize(await store.dashboardRead('all', query.sql, query.params, scope));
  assert.deepEqual(normalize(await store.dashboardRead('all', query.sql, query.params, snapScope)), changed);
  await store.archiveDay('2026-01-31');
  const afterMerge = normalize(await store.dashboardRead('all', query.sql, query.params, scope));
  assert.deepEqual(normalize(await store.dashboardRead('all', query.sql, query.params, snapScope)), afterMerge);
  assert.equal(store.snapshotFilesUsed, 0, 'changed archive is excluded until rebuilt');
  await store.buildArchiveSnapshots({ maxFiles: 2 });
  assert.deepEqual(normalize(await store.dashboardRead('all', query.sql, query.params, snapScope)), afterMerge);

  const filter = {
    where: "NOT (qname = ? COLLATE NOCASE OR qname LIKE ? ESCAPE '\\' COLLATE NOCASE OR diagnostic_class = 'blocked')",
    params: ['host0.test', 'host1.%'], ruleCount: 3
  };
  const filteredQuery = buildDashboardTrendQuery(buckets, start, end, filter);
  const filteredBaseline = normalize(await store.dashboardRead('all', filteredQuery.sql, filteredQuery.params, scope));
  const filteredTypesSql = `SELECT response_type AS value, COUNT(*) AS count FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND (${filter.where}) AND response_type <> '' GROUP BY response_type ORDER BY count DESC`;
  const filteredTypesParams = [start, end, ...filter.params];
  const filteredTypesBaseline = normalize(await store.dashboardRead('all', filteredTypesSql, filteredTypesParams, scope));

  // Unfiltered snapshots must not be used under a different exclusion set.
  const filteredScope = { ...scope, snapshotPlan: { type: 'trend',
    buckets: buckets.map((b) => ({ start: b.start.toISOString(), end: b.end.toISOString() })),
    exclusionFilter: filter } };
  assert.deepEqual(normalize(await store.dashboardRead('all', filteredQuery.sql, filteredQuery.params, filteredScope)), filteredBaseline);
  assert.equal(store.snapshotFilesUsed, 0, 'unfiltered snapshots are invalid under active exclusions');

  await store.buildArchiveSnapshots({ maxFiles: 2, exclusionFilter: filter });
  assert.deepEqual(normalize(await store.dashboardRead('all', filteredQuery.sql, filteredQuery.params, filteredScope)), filteredBaseline);
  assert.ok(store.snapshotFilesUsed > 0, 'filtered snapshots are used after rebuild');

  const filteredTypesScope = { ...scope, snapshotPlan: { type: 'responseTypes', exclusionFilter: filter } };
  assert.deepEqual(normalize(await store.dashboardRead('all', filteredTypesSql, filteredTypesParams, filteredTypesScope)), filteredTypesBaseline);
  assert.ok(store.snapshotFilesUsed > 0, 'response type snapshot honors active exclusions');

  const changedFilter = { ...filter, params: ['host2.test', 'host1.%'] };
  const changedQuery = buildDashboardTrendQuery(buckets, start, end, changedFilter);
  const changedBaseline = normalize(await store.dashboardRead('all', changedQuery.sql, changedQuery.params, scope));
  const changedScope = { ...scope, snapshotPlan: { ...filteredScope.snapshotPlan, exclusionFilter: changedFilter } };
  assert.deepEqual(normalize(await store.dashboardRead('all', changedQuery.sql, changedQuery.params, changedScope)), changedBaseline);
  assert.equal(store.snapshotFilesUsed, 0, 'rule changes invalidate snapshots until rebuilt');
});
