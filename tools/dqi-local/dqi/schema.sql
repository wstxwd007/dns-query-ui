PRAGMA foreign_keys=ON;
CREATE TABLE metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE sources (
    source_id TEXT PRIMARY KEY,
    upstream_url TEXT NOT NULL,
    license_id TEXT NOT NULL,
    redistributable INTEGER NOT NULL CHECK (redistributable IN (0,1)),
    retrieved_at TEXT NOT NULL,
    upstream_version TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE indicators (
    id INTEGER PRIMARY KEY,
    domain TEXT NOT NULL,
    match_mode TEXT NOT NULL CHECK(match_mode IN ('exact','suffix')),
    evidence_kind TEXT NOT NULL CHECK(evidence_kind IN ('service','threat')),
    category TEXT NOT NULL,
    service TEXT NOT NULL DEFAULT '',
    purpose TEXT NOT NULL DEFAULT 'unknown',
    source_id TEXT NOT NULL REFERENCES sources(source_id),
    confidence REAL CHECK(confidence >= 0.0 AND confidence <= 1.0),
    first_seen TEXT,
    expires_at TEXT,
    upstream_ref TEXT NOT NULL DEFAULT '',
    UNIQUE(domain,match_mode,evidence_kind,category,service,purpose,source_id,upstream_ref)
);
CREATE INDEX idx_indicator_domain ON indicators(domain, match_mode);
CREATE INDEX idx_indicator_expiry ON indicators(expires_at);
CREATE INDEX idx_indicator_source ON indicators(source_id);
