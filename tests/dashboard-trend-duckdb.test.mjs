import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DuckLogStore } from '../duck-log-store.mjs';
import { buildDashboardTrendQuery } from '../dashboard-trend-query.mjs';

// Independently execute the R2 range-join SQL as an exact reference. This is a
// regression oracle, not a second production statistics implementation.
function r2Trend(buckets, from, to, exclusion) {
  const values = buckets.map(() => '(?, ?, ?)').join(', ');
  const bucketParams = buckets.flatMap((b, index) => [index, b.start.toISOString(), b.end.toISOString()]);
  const terms = {
    normal: "events.diagnostic_class = 'normal'",
    latency_observe: "events.diagnostic_class = 'latency_observe'",
    client_format_error: "events.diagnostic_class = 'client_format_error'",
    cached_failure_response: "events.diagnostic_class = 'cached_failure_response'",
    blocked: "events.diagnostic_class = 'blocked'",
    nxdomain: "events.diagnostic_class IN ('nxdomain', 'ipv4_ptr_nxdomain', 'ipv6_ptr_nxdomain')",
    warning_slow: "events.diagnostic_class = 'warning_slow'",
    severe: "events.diagnostic_class IN ('critical_slow', 'upstream_resolution_failure', 'dns_service_failure', 'refused', 'protocol_error')",
    dns_failure: "events.response_type <> 'Blocked' AND events.diagnostic_class <> 'client_format_error' AND (events.rcode IN ('ServerFailure', 'Refused') OR events.diagnostic_class = 'protocol_error')"
  };
  const sums = Object.entries(terms).map(([key, condition]) =>
    `COALESCE(SUM(CASE WHEN ${condition} THEN 1 ELSE 0 END), 0) AS ${key}`).join(', ');
  return {
    sql: `WITH buckets(bucket, bucket_start, bucket_end) AS (VALUES ${values}),
      events AS (SELECT timestamp, diagnostic_class, response_type, rcode FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusion.where})
      SELECT buckets.bucket, COUNT(events.timestamp) AS total, ${sums}
      FROM buckets LEFT JOIN events ON events.timestamp >= buckets.bucket_start
        AND events.timestamp < buckets.bucket_end
      GROUP BY buckets.bucket ORDER BY buckets.bucket`,
    params: [...bucketParams, from, to, ...exclusion.params]
  };
}

test('R3 bucket aggregation equals R2 range join for hot/cold, boundaries, diagnostic and client exclusions', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'dashboard-trend-r3-'));
  const store = new DuckLogStore({ databasePath: path.join(root, 'hot.duckdb'), archiveDirectory: path.join(root, 'archive') });
  t.after(async () => { await store.close(); await rm(root, { recursive: true, force: true }); });
  await store.init();
  const origin = Date.parse('2026-01-31T22:00:00.000Z');
  const times = [-3600, -1, 0, 1, 3599, 3600, 3601, 7199, 7200, 7201, 10799, 10800, 14399, 14400];
  const responses = [
    ['Recursive', 'NoError', 20, 'A', 'good.test'],
    ['Blocked', 'NoError', 0, 'A', 'block.test'],
    ['Recursive', 'ServerFailure', 2000, 'A', 'fail.test'],
    ['Cached', 'ServerFailure', 0, 'A', 'cached.test'],
    ['Forwarded', 'NxDomain', 22, 'PTR', 'x.in-addr.arpa'],
    ['Recursive', 'NoError', 600, 'A', 'slow.test'],
    ['Authoritative', 'Refused', 2, 'A', 'refuse.test'],
    ['Recursive', 'FormatError', 2, 'A', 'format.test']
  ];
  await store.ingest(times.map((seconds, index) => {
    const [responseType, rcode, responseRtt, qtype, qname] = responses[index % responses.length];
    const timestamp = new Date(origin + seconds * 1000).toISOString();
    return { eventHash: `fixture-${index}`, timestamp, clientIp: index % 3 === 0 ? '10.0.0.1' : '10.0.0.2',
      protocol: 'Udp', responseType, rcode, responseRtt, qname, qtype, qclass: 'IN', answers: '',
      diagnosticClass: 'normal', rawJson: '{}', createdAt: timestamp };
  }));
  const buckets = Array.from({ length: 4 }, (_, index) => ({
    start: new Date(origin + index * 3600000), end: new Date(origin + (index + 1) * 3600000)
  }));
  const from = buckets[0].start.toISOString(), to = buckets.at(-1).end.toISOString();
  for (const storage of ['hot', 'cold-mixed']) {
    if (storage === 'cold-mixed') await store.archiveDay('2026-01-31');
    for (const exclusion of [
      { where: 'TRUE', params: [] },
      { where: 'client_ip <> ?', params: ['10.0.0.1'] },
      { where: "diagnostic_class <> ? AND qtype <> ?", params: ['blocked', 'PTR'] },
      { where: 'qname <> ?', params: ['good.test'] }
    ]) {
      const before = r2Trend(buckets, from, to, exclusion);
      const after = buildDashboardTrendQuery(buckets, from, to, exclusion);
      const scope = { start: from, end: to };
      const reference = await store.dashboardRead('all', before.sql, before.params, scope);
      const candidate = await store.dashboardRead('all', after.sql, after.params, scope);
      assert.deepEqual(candidate, reference, `${storage}: ${exclusion.where}`);
    }
  }
});
