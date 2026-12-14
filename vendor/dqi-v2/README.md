# DQI Publisher v2 consumer modules

These modules are sourced from DNS Query Intelligence commit
`50d7c6a6189fbd7f061bef7106e8bbeec15199f9` under `tools/`. In
`dqi-next-v2-reader.mjs`, only the domain normalizer import is redirected to
the UI runtime. The standard UI startup opens commissioning state read-only.
The source copy supports the offline, signed local handoff and has no downloader
or supplemental publishing operation.
