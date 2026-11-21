import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DuckLogStore } from '../duck-log-store.mjs';
import { snapshotPlanValid } from '../dashboard-snapshot-query.mjs';

const makeEvent = (timestamp, index, overrides = {}) => ({
  eventHash: `slow-peak-${index}`, timestamp, clientIp: `10.0.0.${index % 4 + 2}`,
  protocol: 'Udp', responseType: 'Recursive', responseRtt: 1200,
  rcode: 'NoError', qname: `slow-${index}.test`, qtype: 'A', qclass: 'IN', answers: '',
  rawJson: '{}', diagnosticClass: 'normal', createdAt: timestamp, ...overrides
});
const normalize = (row) => row && Object.fromEntries(Object.entries(row)
  .map(([key, value]) => [key, typeof value === 'bigint' ? Number(value) : value]));
const FILTER = { where: '1 = 1', params: [], ruleCount: 0 };

async function query(store, start, end, filter) {
  const sql = `SELECT substr(timestamp, 1, 16) AS minute, COUNT(*) AS count
    FROM all_logs WHERE timestamp >= ? AND timestamp < ? AND (${filter.where})
      AND response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500
    GROUP BY minute ORDER BY count DESC, minute DESC LIMIT 1`;
  const params = [start, end, ...filter.params];
  const raw = normalize(await store.get(sql, params));
  const snapshot = normalize(await store.dashboardRead('get', sql, params, {
    start, end, snapshotPlan: { type: 'slowPeak', exclusionFilter: filter }
  }));
  return { raw, snapshot };
}

test('slow-peak snapshots match exact raw query across UTC edges, hot late arrivals and exclusion changes', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dashboard-slow-peak-v41126-'));
  const store = new DuckLogStore({ databasePath: path.join(root, 'hot.duckdb'), archiveDirectory: path.join(root, 'archive') });
  t.after(async () => { await store.close(); await rm(root, { recursive: true, force: true }); });
  await store.init();

  const start = '2026-01-01T00:01:30.000Z';
  const endFull = '2026-01-02T00:15:00.000Z';
  const endWithEdge = '2026-01-02T00:18:00.000Z';
  assert.equal(snapshotPlanValid({ type: 'slowPeak' }, { start, end: endFull }), true);

  const events = [];
  // Partial first five-minute edge is read from raw Parquet, not from the snapshot.
  for (let i = 0; i < 2; i += 1) events.push(makeEvent(`2026-01-01T00:02:0${i}.000Z`, i));
  // Two included complete minutes inside archived five-minute snapshot coverage.
  for (let i = 0; i < 3; i += 1) events.push(makeEvent(`2026-01-01T00:10:0${i}.000Z`, 10 + i));
  for (let i = 0; i < 4; i += 1) events.push(makeEvent(`2026-01-02T00:14:0${i}.000Z`, 20 + i));
  // Partial final edge. These rows must be read raw and excluded by the active rule.
  for (let i = 0; i < 5; i += 1) events.push(makeEvent(`2026-01-02T00:16:0${i}.000Z`, 30 + i, { qname: 'edge-after.test' }));
  await store.ingest(events);
  await store.archiveDay('2026-01-01');
  await store.archiveDay('2026-01-02');

  // A late event for an already archived minute remains in the hot side and is counted once.
  await store.ingest([makeEvent('2026-01-02T00:14:30.000Z', 50, { qname: 'late-arrival.test', responseRtt: 1800 })]);

  const initialBuild = await store.buildArchiveSnapshots({ maxFiles: 2, exclusionFilter: FILTER });
  assert.equal(initialBuild.built, 2);
  assert.equal(initialBuild.slowPeakBuilt, 2);
  assert.equal(initialBuild.slowPeakExclusionBuilt, 2);

  const full = await query(store, start, endFull, FILTER);
  assert.deepEqual(full.snapshot, full.raw);
  assert.deepEqual(full.snapshot, { minute: '2026-01-02T00:14', count: 5 });
  assert.ok(store.snapshotFilesUsed > 0, 'complete archived minutes are read from snapshots');

  const withEdge = await query(store, start, endWithEdge, FILTER);
  assert.deepEqual(withEdge.snapshot, withEdge.raw);
  assert.deepEqual(withEdge.snapshot, { minute: '2026-01-02T00:16', count: 5 }, 'later minute wins ties');

  const changedFilter = { where: 'NOT (qname = ? COLLATE NOCASE)', params: ['edge-after.test'], ruleCount: 1 };
  const changedBuild = await store.buildArchiveSnapshots({ maxFiles: 2, exclusionFilter: changedFilter });
  assert.equal(changedBuild.globalBuilt, 0, 'slow-peak rule changes do not rebuild global aggregates');
  assert.equal(changedBuild.slowPeakBuilt, 0, 'global slow-peak snapshots are reusable');
  assert.equal(changedBuild.slowPeakExclusionBuilt, 2, 'only exclusion slow-peak projections are rebuilt');
  assert.equal(changedBuild.exclusionBuilt, 2, 'other exclusion projections follow the active rule version');

  const filtered = await query(store, start, endWithEdge, changedFilter);
  assert.deepEqual(filtered.snapshot, filtered.raw);
  assert.deepEqual(filtered.snapshot, { minute: '2026-01-02T00:14', count: 5 });
  assert.ok(store.snapshotFilesUsed > 0, 'filtered query still uses complete global/exclusion projections');
});
