# DNS Query UI — 当前状态与路线图

更新时间：2026-12-02

## 正式基线与边界
- Repository: wstxwd007/dns-query-ui; default branch: main.
- Main HEAD: `7a253062a8a0190199efebad0a9dd8da3ab18abf`.
- App version: `4.11.28`; SQLite Schema: `4111`.
- DQI is a separate repository and independent build/test/release unit. Integration occurs through the verified DQI publisher contract.
- Phase 1.1-R2 DQI evidence is recorded in the root README. No Phase 1.1 rerun is required.

## Image identity — current evidence and gaps
The checked-in Docker workflow publishes `wstxwd007/dns-query-ui:v4.11.28-candidate` and `sha-<source-commit>`, for `linux/amd64` only, when a main push occurs and Docker Hub credentials exist. It verifies tag digest equality, platform, OCI source, build revision, UI revision, version, candidate label and remote health. It never writes `latest`.

The Dockerfile embeds OCI source, version and revision labels, plus the DNS Query UI UI-revision and candidate labels.

**UNVERIFIED in this repository snapshot:** live Docker Hub tag inventory, current tag-to-manifest digest, per-platform manifest/config labels, actual production image digest, and the latest completed Actions run conclusion. Do not infer these from source labels or workflow configuration. A registry-side digest and manifest inspection is required before claiming image identity ACCEPT.

## Delivery and rollback record requirements
For each delivery record: repository + source commit + Git tree; workflow/run URL; application version; build revision + UI revision; tag(s); top-level manifest/index digest; platform-specific manifest digest(s); OCI labels; health/smoke result; creation time; and previous known-good digest. Keep the record with CI evidence; do not rebuild solely to update documentation.

## Development and release rules
1. Branch from current main; use focused PRs and review the exact diff.
2. Run Node 24 npm ci, npm run check, npm test; test only affected contracts when a change is strictly documentation-only.
3. For container changes, verify the exact platform and image digest; do not substitute a tag for digest identity.
4. Ordinary PR CI is non-publishing. Candidate image publishing is a separate main-only workflow. Production releases/deployment require explicit authorization.
5. Preserve schema, ingest, statistics, exclusion and Guardian contracts. Do not put private DNS logs into CI.

## Roadmap
- Now — engineering closeout: document identity and governance, inventory actual registry and Actions storage, resolve only proven provenance/control defects.
- Phase 2 — data quality: quality scoring, source provenance, duplicate/conflict handling, freshness and reproducible coverage metrics in DQI.
- Phase 2 — application identification: improve high-value service/app mappings with confidence and evidence, without equating shared infrastructure with a specific app.
- Phase 2 — logo coverage: measurable coverage by known service IDs, safe fallback behavior, source/license provenance and asset integrity.
- Device-side QNAP acceptance and any production rollout remain separate explicit gates.
