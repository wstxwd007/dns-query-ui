"""Read-only DNS-domain matching; returns evidence, never a single risk verdict."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
from .domain import normalize_domain


def _match_on_connection(conn, hostname: str, today: str | None = None):
    domain = normalize_domain(hostname)
    suffixes = ['.'.join(domain.split('.')[i:]) for i in range(len(domain.split('.')) - 1)]
    parameters = list(suffixes) + [domain, today or datetime.now(timezone.utc).date().isoformat()]
    sql = f'''SELECT domain,match_mode,evidence_kind,category,service,purpose,source_id,confidence,
                     first_seen,expires_at,upstream_ref
              FROM indicators
              WHERE domain IN ({','.join('?' for _ in suffixes)})
                AND (match_mode='suffix' OR (match_mode='exact' AND domain=?))
                AND (expires_at IS NULL OR expires_at >= ?)
              ORDER BY LENGTH(domain) DESC, evidence_kind, source_id'''
    results = [dict(row) for row in conn.execute(sql, parameters)]
    # Provider association can inherit suffix rules, but purpose cannot.
    for item in results:
        if item['domain'] != domain:
            item['purpose'] = 'unknown'
    return results


def match(db: str | Path, hostname: str, today: str | None = None):
    uri = Path(db).resolve().as_uri() + '?mode=ro&immutable=1'
    with closing(sqlite3.connect(uri, uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        return _match_on_connection(conn, hostname, today)


def match_many(db: str | Path, hostnames, today: str | None = None):
    """Iterate using ONE read-only SQLite connection (not one per DNS name)."""
    uri = Path(db).resolve().as_uri() + '?mode=ro&immutable=1'
    with closing(sqlite3.connect(uri, uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        for name in hostnames:
            yield name, _match_on_connection(conn, name, today)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--db', type=Path, required=True)
    p.add_argument('domains', nargs='+')
    a = p.parse_args()
    print(json.dumps({s: match(a.db, s) for s in a.domains}, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
