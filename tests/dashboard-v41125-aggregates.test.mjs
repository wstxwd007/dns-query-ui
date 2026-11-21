import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ACTIONABLE_CLASS_SQL } from '../diagnostic-rules.mjs';
import { DuckLogStore } from '../duck-log-store.mjs';

const iso = (value) => new Date(value).toISOString();
const makeEvent = (timestamp, index, overrides = {}) => ({
  eventHash: `r41125-${index}`, timestamp, clientIp: `10.0.0.${index % 5 + 2}`,
  protocol: 'Udp', responseType: index % 9 === 0 ? 'Blocked' : 'Recursive',
  responseRtt: index % 4 === 0 ? 2500 : 20,
  rcode: index % 10 === 0 ? 'ServerFailure' : 'NoError',
  qname: index % 13 === 0 ? 'excluded.test' : `host${index % 11}.test`,
  qtype: index % 3 === 0 ? 'AAAA' : 'A', qclass: 'IN', answers: '',
  rawJson: '{}', diagnosticClass: 'normal', createdAt: timestamp, ...overrides
});
const normalize = (rows) => rows.map((row) => Object.fromEntries(Object.entries(row)
  .map(([key, value]) => [key, typeof value === 'bigint' ? Number(value) : value])));

const SUMMARY_SQL = `SELECT
  COUNT(*) AS total, MIN(timestamp) AS data_start,
  SUM(CASE WHEN response_type = 'Blocked' THEN 1 ELSE 0 END) AS blocked,
  COUNT(DISTINCT CASE WHEN client_ip <> '' THEN client_ip END) AS clients,
  COUNT(DISTINCT CASE WHEN qname <> '' THEN qname END) AS domains,
  AVG(response_rtt) AS average_rtt, COUNT(response_rtt) AS _rtt_count, COALESCE(SUM(response_rtt), 0) AS _rtt_sum,
  SUM(CASE WHEN rcode = 'NoError' THEN 1 ELSE 0 END) AS no_error,
  SUM(CASE WHEN response_type = 'Recursive' AND rcode = 'ServerFailure' THEN 1 ELSE 0 END) AS original_failure_queries,
  SUM(CASE WHEN response_type = 'Cached' AND rcode = 'ServerFailure' THEN 1 ELSE 0 END) AS cached_failure_responses,
  SUM(CASE WHEN response_type NOT IN ('Blocked', 'Recursive', 'Cached') AND rcode = 'ServerFailure' THEN 1 ELSE 0 END) AS dns_service_failures,
  SUM(CASE WHEN rcode = 'ServerFailure' THEN 1 ELSE 0 END) AS client_failure_responses,
  SUM(CASE WHEN response_type = 'Recursive' THEN 1 ELSE 0 END) AS recursive_queries,
  SUM(CASE WHEN response_type = 'Cached' THEN 1 ELSE 0 END) AS cached_queries,
  SUM(CASE WHEN response_type = 'Forwarded' THEN 1 ELSE 0 END) AS forwarded_queries,
  COUNT(DISTINCT CASE WHEN response_type = 'Recursive' AND rcode = 'ServerFailure' THEN lower(qname) || '|' || qtype || '|' || timestamp END) AS failure_incidents,
  SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'Refused' THEN 1 ELSE 0 END) AS refused,
  SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NxDomain' AND qtype <> 'PTR' AND qname NOT LIKE '%.in-addr.arpa' AND qname NOT LIKE '%.ip6.arpa' THEN 1 ELSE 0 END) AS ordinary_nxdomain,
  SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NxDomain' AND (qname LIKE '%.in-addr.arpa' OR (qtype = 'PTR' AND qname NOT LIKE '%.ip6.arpa')) THEN 1 ELSE 0 END) AS ipv4_ptr_nxdomain,
  SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NxDomain' AND qname LIKE '%.ip6.arpa' THEN 1 ELSE 0 END) AS ipv6_ptr_nxdomain,
  SUM(CASE WHEN diagnostic_class = 'protocol_error' THEN 1 ELSE 0 END) AS protocol_error,
  SUM(CASE WHEN diagnostic_class = 'client_format_error' THEN 1 ELSE 0 END) AS client_format_error,
  SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 100 THEN 1 ELSE 0 END) AS slow,
  SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 100 AND response_rtt < 500 THEN 1 ELSE 0 END) AS latency_observe,
  SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 AND response_rtt < 2000 THEN 1 ELSE 0 END) AS warning_slow,
  SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 2000 THEN 1 ELSE 0 END) AS critical_slow,
  MAX(CASE WHEN response_type <> 'Blocked' THEN response_rtt END) AS max_rtt,
  SUM(CASE WHEN response_type = 'Recursive' AND rcode = 'NoError' AND response_rtt >= 500 THEN 1 ELSE 0 END) AS slow_recursive,
  SUM(CASE WHEN response_type = 'Cached' AND rcode = 'NoError' AND response_rtt >= 500 THEN 1 ELSE 0 END) AS slow_cached,
  SUM(CASE WHEN response_type NOT IN ('Blocked', 'Recursive', 'Cached') AND rcode = 'NoError' AND response_rtt >= 500 THEN 1 ELSE 0 END) AS slow_other,
  COUNT(DISTINCT CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 AND client_ip <> '' THEN client_ip END) AS slow_clients,
  AVG(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS slow_average_rtt,
  COUNT(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS _slow_rtt_count,
  COALESCE(SUM(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END), 0) AS _slow_rtt_sum,
  MAX(CASE WHEN response_type <> 'Blocked' AND rcode = 'NoError' AND response_rtt >= 500 THEN response_rtt END) AS slow_max_rtt
  FROM all_logs WHERE timestamp >= ? AND timestamp < ? AND (NOT (qname = ? COLLATE NOCASE))`;

test('v4.11.26 global snapshots remain reusable when exclusion rules change; summary/top/incidents/recent match raw queries', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dashboard-v41125-'));
  const store = new DuckLogStore({ databasePath: path.join(root, 'hot.duckdb'), archiveDirectory: path.join(root, 'archive') });
  t.after(async () => { await store.close(); await rm(root, { recursive: true, force: true }); });
  await store.init();
  const start = '2026-01-01T00:00:00.000Z';
  const end = '2026-01-02T00:20:00.000Z';
  const events = [];
  for (let i = 0; i < 60; i += 1) events.push(makeEvent(iso(Date.parse(start) + i * 60000), i));
  for (let i = 0; i < 80; i += 1) events.push(makeEvent(iso(Date.parse('2026-01-02T00:00:00.000Z') + i * 15000), 1000 + i,
    { responseType: i % 9 === 0 ? 'Blocked' : 'Recursive', responseRtt: 2500,
      rcode: i % 10 === 0 ? 'ServerFailure' : 'NoError' }));
  await store.ingest(events);
  await store.archiveDay('2026-01-01');
  await store.archiveDay('2026-01-02');
  // A late event in an already snapshotted time bucket must remain in the hot/raw side.
  await store.ingest([makeEvent('2026-01-02T00:19:50.000Z', 9000, { qname: 'late.test', responseType: 'Recursive', responseRtt: 2500, rcode: 'NoError' })]);
  const filter = { where: 'NOT (qname = ? COLLATE NOCASE)', params: ['excluded.test'], ruleCount: 1 };
  const build = await store.buildArchiveSnapshots({ maxFiles: 2, exclusionFilter: filter });
  assert.equal(build.built, 2);
  assert.equal(build.remaining, 0);
  assert.equal(build.globalBuilt, 2);
  assert.equal(build.exclusionBuilt, 2);
  assert.equal(build.incidentBuilt, 2);
  const scope = { start, end, snapshotPlan: { type: 'summary', exclusionFilter: filter } };
  const params = [start, end, ...filter.params];
  const rawSummary = await store.get(SUMMARY_SQL, params);
  const snapSummary = await store.dashboardRead('get', SUMMARY_SQL, params, scope);
  for (const field of Object.keys(rawSummary)) {
    if (['average_rtt', 'slow_average_rtt'].includes(field)) {
      assert.ok(Math.abs(Number(rawSummary[field] || 0) - Number(snapSummary[field] || 0)) < 1e-9, `${field} exact average`);
    } else if (['max_rtt', 'slow_max_rtt'].includes(field)) {
      assert.equal(snapSummary[field] == null ? null : Number(snapSummary[field]), rawSummary[field] == null ? null : Number(rawSummary[field]), field);
    } else {
      assert.equal(snapSummary[field], rawSummary[field], field);
    }
  }
  assert.ok(store.snapshotFilesUsed > 0);

  const topQueries = [
    ['topClients', `SELECT client_ip AS value, COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN response_type = 'Blocked' THEN 1 ELSE 0 END), 0) AS blocked
      FROM all_logs WHERE timestamp >= ? AND timestamp < ? AND (${filter.where}) AND client_ip <> ''
      GROUP BY value ORDER BY count DESC, value ASC LIMIT 10`],
    ['topDomains', `SELECT qname AS value, COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN response_type = 'Blocked' THEN 1 ELSE 0 END), 0) AS blocked
      FROM all_logs WHERE timestamp >= ? AND timestamp < ? AND (${filter.where})
        AND response_type <> 'Blocked' AND qname <> '' GROUP BY value ORDER BY count DESC, value ASC LIMIT 10`],
    ['topBlocked', `SELECT qname AS value, COUNT(*) AS count,
      COALESCE(SUM(CASE WHEN response_type = 'Blocked' THEN 1 ELSE 0 END), 0) AS blocked
      FROM all_logs WHERE timestamp >= ? AND timestamp < ? AND (${filter.where})
        AND response_type = 'Blocked' AND qname <> '' GROUP BY value ORDER BY count DESC, value ASC LIMIT 10`]
  ];
  for (const [type, topSql] of topQueries) {
    const rawTop = normalize(await store.all(topSql, params));
    const snapTop = normalize(await store.dashboardRead('all', topSql, params,
      { start, end, snapshotPlan: { type, exclusionFilter: filter } }));
    assert.deepEqual(snapTop, rawTop, type);
  }
  const rawTotalSql = 'SELECT COUNT(*) AS total FROM all_logs WHERE timestamp >= ? AND timestamp < ?';
  const rawTotal = await store.get(rawTotalSql, [start, end]);
  const snapRawTotal = await store.dashboardRead('get', rawTotalSql, [start, end],
    { start, end, snapshotPlan: { type: 'rawTotal', exclusionFilter: filter } });
  assert.deepEqual(snapRawTotal, rawTotal);

  const recentSql = `SELECT all_logs.*, diagnostic_class AS diagnostic_reason FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND (${filter.where}) AND ${ACTIONABLE_CLASS_SQL}
    ORDER BY timestamp DESC LIMIT 30`;
  const rawRecent = normalize(await store.all(recentSql, params));
  const snapRecent = normalize(await store.dashboardRead('all', recentSql, params,
    { start, end, snapshotPlan: { type: 'recent' } }));
  assert.deepEqual(snapRecent, rawRecent);
  assert.equal(store.dashboardFilesBound, 1, 'recent query stops before older archive files once 30 newer rows are certain');

  const incidentsSql = `SELECT diagnostic_class, COUNT(*) AS count FROM all_logs
    WHERE timestamp >= ? AND timestamp < ? AND (${filter.where}) AND ${ACTIONABLE_CLASS_SQL}
    GROUP BY diagnostic_class ORDER BY diagnostic_class`;
  const rawIncidents = normalize(await store.all(incidentsSql, params));
  const snapIncidents = normalize(await store.dashboardRead('all', incidentsSql, params,
    { start, end, snapshotPlan: { type: 'incidents', exclusionFilter: filter } }));
  assert.deepEqual(snapIncidents, rawIncidents);
  assert.ok(store.snapshotFilesUsed > 0, 'incident query uses archived actionable candidate projection');

  const changedFilter = { where: 'NOT (qname = ? COLLATE NOCASE)', params: ['host1.test'], ruleCount: 1 };
  const changed = await store.buildArchiveSnapshots({ maxFiles: 2, exclusionFilter: changedFilter });
  assert.equal(changed.globalBuilt, 0, 'global snapshots are not rebuilt after rule changes');
  assert.equal(changed.exclusionBuilt, 2, 'only exclusion projections are rebuilt after rule changes');
  assert.equal(changed.incidentBuilt, 0, 'incident candidate projection is independent of exclusion rules');
  const changedParams = [start, end, ...changedFilter.params];
  const changedRaw = await store.get(SUMMARY_SQL.replace('qname = ? COLLATE NOCASE', 'qname = ? COLLATE NOCASE'), changedParams);
  const changedSnap = await store.dashboardRead('get', SUMMARY_SQL.replace('qname = ? COLLATE NOCASE', 'qname = ? COLLATE NOCASE'), changedParams,
    { start, end, snapshotPlan: { type: 'summary', exclusionFilter: changedFilter } });
  assert.equal(changedSnap.total, changedRaw.total);
  assert.equal(changedSnap.clients, changedRaw.clients);
  assert.equal(changedSnap.domains, changedRaw.domains);
});
