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

The Dockerfile embeds OCI source, version and revision labels, plus the DNS Query UI UI-revision and candidate labels. The candidate workflow now saves a machine-readable image identity JSON and raw OCI manifest index as a 90-day Actions artifact after successful remote verification; docs/workflow-only changes are excluded from image build/push triggers.

**已验证的候选镜像：** 2026-12-02 的 Docker Hub 发布工作流 Run 46809541555 已确认 v4.11.28-candidate 与 sha-afa30eb7f3ade6f02fc5b6737386d52d462495bb 指向同一顶层 digest `sha256:0265c44e63fc0d903d95592284e0967f4151b09b41702b1cd7faf31415ba25ff`，平台 linux/amd64，远端 OCI 标签及 /healthz 均通过。构建源 commit 为 afa30eb7f3ade6f02fc5b6737386d52d462495bb；当前 main 7a253062a8a0190199efebad0a9dd8da3ab18abf 与其比较仅有 dockerhub-candidate.yml 一行工作流变更，应用源码未变。完整证据见 [镜像身份记录](IMAGE-IDENTITY-2026-12-02.md)。

**仍 UNVERIFIED：** 当前生产部署实际使用的镜像 tag/digest、Docker Hub 当前生产标签状态及独立的 platform child manifest digest。不得将候选镜像 digest 冒充生产镜像身份。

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
