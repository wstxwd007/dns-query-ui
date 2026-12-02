# Agent and contributor instructions

## Scope and invariants
- This repository owns the DNS Query UI application/runtime. DQI is a separate repository and release unit; do not copy DQI data or release artifacts into source control.
- Preserve SQLite Schema 4111, existing DNS ingest semantics, public API contracts, statistics/exclusion semantics, and Guardian decisions unless a separately approved feature explicitly changes them.
- Never upload private DNS logs, /data, user identifiers, private keys, or production data to CI.
- Do not enable unsigned or unverified DQI data for production use.

## Change workflow
- Start from current main; use a focused branch and Draft PR for non-trivial changes.
- Run Node 24: npm ci, npm run check, and npm test. Do not claim tests that were not executed.
- For Docker changes, build and smoke-test the exact target platform. Verify health, OCI source/version/revision labels and both build/UI revision fingerprints.
- Workflow-only changes must not trigger an unnecessary Docker image push. PR builds must remain build-only.
- Record exact source commit, tree, workflow run, artifact and image digest for each deliverable. Tags are mutable pointers; digest is the immutable image identity.

## Merge, release and rollback
- Do not merge, publish a production release, move latest, deploy to QNAP, or modify production without explicit user authorization.
- Candidate tags are not production acceptance. Retain the previous image digest and a verified /data backup before any deployment.
- Rollback means restore the prior digest and compatible configuration/data backup; never delete the previous image or user data as part of rollback.
- Keep CI permissions least-privilege and separate source validation from registry publishing.
