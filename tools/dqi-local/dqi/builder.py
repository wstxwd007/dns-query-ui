"""Offline, deterministic-format SQLite database builder (no network access)."""
import argparse
from datetime import date, datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3

from .domain import normalize_domain
from .psl import PublicSuffixList

SCHEMA_VERSION = 2
ALLOWED_PURPOSES = frozenset(('unknown', 'speed-test', 'corporate', 'software-update', 'video-playback', 'game-traffic'))


def semantic_identity(conn, psl_hash):
    """Streaming semantic identity; independent of timestamps and SQLite layout."""
    digest = hashlib.sha256()
    digest.update(b'DQI-SEMANTIC-IDENTITY-V2\n')
    digest.update((psl_hash + '\n').encode('ascii'))
    sources = conn.execute('''SELECT source_id,upstream_url,license_id,redistributable,upstream_version
                              FROM sources ORDER BY source_id''')
    for source in sources:
        digest.update(b'S')
        digest.update(json.dumps(source, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
        digest.update(b'\n')
    rows = conn.execute('''SELECT domain,match_mode,evidence_kind,category,service,purpose,
                                  source_id,confidence,first_seen,expires_at,upstream_ref
                           FROM indicators
                           ORDER BY domain,match_mode,evidence_kind,category,service,purpose,source_id,upstream_ref''')
    for row in rows:
        digest.update(b'R')
        digest.update(json.dumps(row, ensure_ascii=False, separators=(',', ':')).encode('utf-8'))
        digest.update(b'\n')
    content_sha256 = digest.hexdigest()
    return content_sha256, 'dqi-' + content_sha256[:20]


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open('rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


def parse_date(value, field):
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValueError(f'{field} requires YYYY-MM-DD')
    try:
        return date.fromisoformat(value).isoformat()
    except ValueError as exc:
        raise ValueError(f'{field} invalid date') from exc


def build(records: Path, sources_file: Path, psl_file: Path, output: Path,
          version: str, sample: bool, release_mode: bool):
    if release_mode and sample:
        raise ValueError('cannot publish a sample database')
    if not version or len(version) > 80 or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-_' for c in version):
        raise ValueError('unsafe database version')
    sources = json.loads(sources_file.read_text(encoding='utf-8'))
    if not isinstance(sources, dict) or not sources:
        raise ValueError('source registry must not be empty')
    for sid, src in sources.items():
        if not sid or any(c not in 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-' for c in sid):
            raise ValueError('invalid source id')
        for key in ('upstream_url', 'license_id', 'redistributable', 'retrieved_at', 'upstream_version'):
            if key not in src:
                raise ValueError(f'{sid} missing source field {key}')
        if not isinstance(src['redistributable'], bool):
            raise ValueError('redistributable must be boolean')
        if release_mode and not src['redistributable']:
            raise ValueError(f'{sid}: unapproved redistribution')
        if release_mode and (sid.startswith('demo-') or not src.get('legal_reviewed_at')):
            raise ValueError(f'{sid}: missing production legal review')
    psl = PublicSuffixList(psl_file)
    if not sample and len(psl.exact) < 1000:
        raise ValueError('production build requires full PSL (test fixture rejected)')
    output.mkdir(parents=True, exist_ok=True)
    final_db = output / 'intelligence.sqlite'
    staging = output / 'intelligence.sqlite.tmp'
    if final_db.exists() or staging.exists():
        raise FileExistsError('output database exists; choose a new output directory')
    conn = sqlite3.connect(staging)
    total = 0
    try:
        conn.execute('PRAGMA journal_mode=DELETE')
        conn.execute('PRAGMA foreign_keys=ON')
        conn.executescript((Path(__file__).parent / 'schema.sql').read_text(encoding='utf-8'))
        conn.executemany('INSERT INTO sources VALUES(?,?,?,?,?,?)', [
            (sid, src['upstream_url'], src['license_id'], int(src['redistributable']),
             src['retrieved_at'], src['upstream_version']) for sid, src in sorted(sources.items())
        ])
        created = datetime.now(timezone.utc).isoformat(timespec='seconds')
        conn.executemany('INSERT INTO metadata(key,value) VALUES (?,?)', [
            ('schema_version', str(SCHEMA_VERSION)),
            ('database_version', version),
            ('sample_data_only', 'true' if sample else 'false'),
            ('created_at', created),
            ('psl_sha256', sha256_file(psl_file)),
        ])
        with records.open(encoding='utf-8') as f:
            for lineno, line in enumerate(f, 1):
                if not line.strip():
                    continue
                try:
                    row = json.loads(line)
                    domain = normalize_domain(row['domain'])
                    mode = row['match_mode']
                    kind = row['evidence_kind']
                    category = row['category']
                    source_id = row['source_id']
                    purpose = row.get('purpose', 'unknown')
                    if purpose not in ALLOWED_PURPOSES:
                        raise ValueError('unknown purpose; no automatic activity inference')
                    if mode not in ('exact', 'suffix') or kind not in ('service', 'threat'):
                        raise ValueError('unknown match_mode or evidence_kind')
                    if not isinstance(category, str) or not category.strip() or len(category) > 96:
                        raise ValueError('invalid category')
                    if source_id not in sources:
                        raise ValueError('unknown source_id')
                    if mode == 'suffix' and not psl.safe_suffix_rule(domain):
                        raise ValueError('suffix rule crosses a public suffix boundary')
                    confidence = row.get('confidence')
                    if confidence is not None and (isinstance(confidence, bool) or not isinstance(confidence, (int, float)) or not 0 <= confidence <= 1):
                        raise ValueError('confidence must be between 0 and 1')
                    expires = parse_date(row.get('expires_at'), 'expires_at')
                    first_seen = parse_date(row.get('first_seen'), 'first_seen')
                    if kind == 'threat' and not expires:
                        raise ValueError('threat evidence requires expires_at')
                    service = row.get('service', '')
                    upstream_ref = row.get('upstream_ref', '')
                    if not isinstance(service, str) or not isinstance(upstream_ref, str):
                        raise ValueError('service and upstream_ref must be text')
                    conn.execute('''INSERT OR IGNORE INTO indicators
                        (domain,match_mode,evidence_kind,category,service,purpose,source_id,confidence,first_seen,expires_at,upstream_ref)
                        VALUES(?,?,?,?,?,?,?,?,?,?,?)''',
                        (domain, mode, kind, category, service, purpose, source_id, confidence, first_seen, expires, upstream_ref))
                    total += 1
                except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
                    raise ValueError(f'line {lineno}: {exc}') from exc
        content_sha256, build_id = semantic_identity(conn, sha256_file(psl_file))
        conn.executemany('INSERT INTO metadata(key,value) VALUES (?,?)', [
            ('content_sha256', content_sha256), ('build_id', build_id),
        ])
        conn.commit()
        status = conn.execute('PRAGMA integrity_check').fetchone()[0]
        if status != 'ok':
            raise RuntimeError(f'SQLite integrity check: {status}')
        count = conn.execute('SELECT COUNT(*) FROM indicators').fetchone()[0]
        if count == 0:
            raise ValueError('empty database rejected')
    except BaseException:
        conn.close()
        staging.unlink(missing_ok=True)
        raise
    conn.close()
    staging.rename(final_db)
    manifest = {
        'format': 'dns-query-intelligence', 'schema_version': SCHEMA_VERSION,
        'version': version, 'created_at': created, 'sample_data_only': sample,
        'build_id': build_id, 'content_sha256': content_sha256,
        'record_count': count, 'input_row_count': total,
        'psl_sha256': sha256_file(psl_file),
        'assets': [{'name': final_db.name, 'bytes': final_db.stat().st_size,
                    'sha256': sha256_file(final_db)}],
        'sources': [{'source_id': sid, 'license_id': src['license_id'],
                     'upstream_version': src['upstream_version'],
                     'redistributable': src['redistributable']} for sid, src in sorted(sources.items())],
    }
    (output / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (output / 'SHA256SUMS').write_text(f"{manifest['assets'][0]['sha256']}  intelligence.sqlite\n", encoding='utf-8')
    return manifest


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--records', type=Path, required=True)
    p.add_argument('--sources', type=Path, required=True)
    p.add_argument('--psl', type=Path, required=True)
    p.add_argument('--output', type=Path, required=True)
    p.add_argument('--version', required=True)
    p.add_argument('--sample', action='store_true', help='Explicitly label demo/test-only output')
    p.add_argument('--release-mode', action='store_true', help='Reject redistribution-unapproved sources and demo output')
    a = p.parse_args()
    result = build(a.records, a.sources, a.psl, a.output, a.version, a.sample, a.release_mode)
    print(json.dumps({'version': result['version'], 'build_id': result['build_id'], 'records': result['record_count'], 'sample_data_only': result['sample_data_only']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
