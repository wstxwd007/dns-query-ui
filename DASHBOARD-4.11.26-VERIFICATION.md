# DNS Query UI v4.11.26 Candidate — SlowPeak Snapshot / Consistency Gate

Date: 2026-10-27
Baseline: `dns-query-ui-4.11.25-ui-fix-r1-source.zip`
Target production image before upgrade: `wstxwd007/dns-query-ui:4.11.25-candidate-ui-r1`
SQLite schema: 4111 (unchanged)

## Scope

- Add an independently versioned per-minute historical SlowPeak projection, separated into global counts and counts matched by the active statistical exclusion rules.
- Reuse snapshots only for complete UTC five-minute intervals. Incomplete first/last intervals, missing or stale partitions, and hot-store late arrivals remain on the exact query path.
- Validate projected row totals against the source Parquet partition before committing snapshot metadata.
- Add DuckDB integration coverage for UTC edge handling, late-arriving hot rows, equal-count latest-minute tie breaking, and exclusion-rule changes rebuilding only the exclusion-side projection.
- Preserve existing v4.11.25 UI Fix R1 changes and prior Dashboard snapshot logic.

## Compatibility

- SQLite schema remains 4111.
- No raw Parquet format changes.
- No public REST API field or endpoint changes intended.
- No dependency version upgrades.
- Snapshot tables are derived data. If their metadata is missing, stale, or invalid, the query path must fall back to exact raw querying.

## Local checks performed in the authoring environment

- `node --check` passed for `duck-log-store.mjs`, `dashboard-snapshot-query.mjs`, `server.mjs`, and `tests/dashboard-slow-peak-snapshot.test.mjs`.
- Focused built-in Node tests passed: 7/7 across snapshot-query, exclusion-pure, and trend-query suites.
- Full `npm test` was **not completed locally**: dependency installation (`npm ci`) timed out in this authoring environment, which has Node 22 rather than the project's required Node 24 and no working local Docker CLI. Do not interpret these partial checks as full acceptance.

## Mandatory QNAP gate before upgrade

Run the companion `qnap_dns_query_ui_4_11_26.sh verify` first. It uses an isolated `node:24-bookworm` container to run `npm ci && npm test`, including the new DuckDB integration test, frontend build, and release asset verification. A failed test must leave the running v4.11.25 UI R1 container unchanged. Only after successful verification may `upgrade` be run.

## Runtime acceptance after upgrade

1. Confirm `/healthz` reports `v4.11.26`, API version 1, schema version 4111; container healthy and restart count 0.
2. Check logs for snapshot build errors and verify slow-peak snapshot progress reaches zero pending partitions.
3. Run `cache=MISS` dashboard requests for 7d, 30d, and 1y, then inspect `dashboard_stage` entries for `slowPeak`: expect complete snapshot use for fully covered archive partitions, while `archiveFilesBound` should reflect only hot/uncovered/boundary inputs rather than every archive.
4. Compare raw and snapshot SlowPeak results with identical time windows and exclusion rules. Verify count and latest-minute tie-break match exactly.
5. Change an exclusion rule only in an isolated copy or dedicated test fixture and confirm the global SlowPeak projection is reused while the exclusion projection is rebuilt.

## Known limitation

Full Node 24 / DuckDB integration and runtime performance acceptance have not been established in the authoring environment. The QNAP `verify` and post-upgrade runtime checks are mandatory; this is a Candidate, not a pre-accepted production release.
