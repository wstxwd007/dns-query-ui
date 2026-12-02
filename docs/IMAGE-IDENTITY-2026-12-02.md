# DNS Query UI image identity record — 2026-12-02

## Verified candidate

| Field | Value |
|---|---|
| Repository | `wstxwd007/dns-query-ui` |
| Application version | `4.11.28` |
| Candidate tag | `wstxwd007/dns-query-ui:v4.11.28-candidate` |
| Commit-specific tag | `wstxwd007/dns-query-ui:sha-afa30eb7f3ade6f02fc5b6737386d52d462495bb` |
| Top-level OCI index/manifest digest | `sha256:0265c44e63fc0d903d95592284e0967f4151b09b41702b1cd7faf31415ba25ff` |
| Platform verified by registry inspection | `linux/amd64` |
| Source commit used to build | `afa30eb7f3ade6f02fc5b6737386d52d462495bb` |
| Build revision label | `r41128-0894d07a39e8` |
| UI revision label | `0894d07a39e8` |
| OCI source label | `https://github.com/wstxwd007/dns-query-ui` |
| OCI version / candidate labels | `4.11.28` / `v4.11.28-candidate` |
| Workflow run | [46809541555](https://github.com/wstxwd007/dns-query-ui/actions/runs/46809541555) |
| Registry verification | Candidate and commit tag resolved to the same digest; remote labels and `/healthz` passed |
| Verification time | 2026-12-02 approximately 04:24 UTC |

## Relationship to current source

Current main is `7a253062a8a0190199efebad0a9dd8da3ab18abf`. GitHub compare confirms it is exactly one commit ahead of the image source commit and that the only changed path is `.github/workflows/dockerhub-candidate.yml` (one added line). Therefore the application/runtime source files are unchanged between the candidate build source and current main. The full Git tree is not identical because the workflow definition changed; do not report exact whole-tree identity.

The candidate build and remote verification passed for `linux/amd64`. The workflow does not currently build `linux/arm64`; do not infer ARM64 support from the Dockerfile's native-binding branch.

## Production image status

This repository's current Docker workflow publishes candidate and commit-specific tags only; it does not write `latest`. The production deployment tag/digest and the actual image currently running on QNAP were not available from the inspected Actions records. They remain **UNVERIFIED** and must not be inferred from the candidate digest. No production image was pulled, overwritten, rolled back or redeployed during this work.

## Rollback record requirements

Before any authorized deployment, capture the deployed image's exact digest and platform, application version, build/UI revisions, current `/data` backup identity and prior known-good image digest. Roll back by restoring the prior digest and compatible data/config backup. Keep both the candidate and production identities separate; never treat a mutable tag as a rollback identifier.

## Evidence limitation

The successful workflow logs expose the top-level index digest and confirm `linux/amd64`, but do not preserve a structured registry manifest document or independently verified platform-specific child digest. The current candidate run predates the receipt step, so it has no structured identity artifact. The candidate workflow now creates and uploads `image-identity.json` plus the raw OCI manifest index after a successful push/remote verification, with 90-day retention. That receipt will include the manifest-index digest and each manifest's platform/digest. This change is workflow-only and is excluded from image-build triggers; it does not rebuild or republish the current candidate.
