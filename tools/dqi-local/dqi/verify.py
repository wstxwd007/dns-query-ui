"""Verify demo/prototype database + JSON manifest before local usage."""
import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
from .builder import sha256_file, semantic_identity


def verify(directory: Path, allow_sample=False):
    manifest = json.loads((directory / 'manifest.json').read_text(encoding='utf-8'))
    if manifest.get('format') != 'dns-query-intelligence' or manifest.get('schema_version') != 2:
        raise ValueError('unsupported manifest format/schema')
    if manifest.get('sample_data_only') and not allow_sample:
        raise ValueError('sample database is not allowed in production')
    assets = manifest.get('assets')
    if not isinstance(assets, list) or len(assets) != 1 or assets[0].get('name') != 'intelligence.sqlite':
        raise ValueError('invalid asset list')
    db = directory / 'intelligence.sqlite'
    if db.stat().st_size != assets[0]['bytes'] or sha256_file(db) != assets[0]['sha256']:
        raise ValueError('asset hash/size mismatch')
    uri = db.resolve().as_uri() + '?mode=ro&immutable=1'
    with closing(sqlite3.connect(uri, uri=True)) as conn:
        if conn.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
            raise ValueError('database corrupt')
        if conn.execute('PRAGMA foreign_key_check').fetchone() is not None:
            raise ValueError('foreign key check failed')
        metadata = dict(conn.execute('SELECT key,value FROM metadata'))
        if int(metadata['schema_version']) != 2 or metadata['database_version'] != manifest['version']:
            raise ValueError('incompatible database metadata')
        content_sha256, build_id = semantic_identity(conn, manifest['psl_sha256'])
        if any((manifest.get('content_sha256') != content_sha256,
                manifest.get('build_id') != build_id,
                metadata.get('content_sha256') != content_sha256,
                metadata.get('build_id') != build_id,
                metadata.get('psl_sha256') != manifest['psl_sha256'])):
            raise ValueError('content/build identity mismatch')
        if (metadata['sample_data_only'] == 'true') != manifest['sample_data_only']:
            raise ValueError('sample marker mismatch')
        count = conn.execute('SELECT COUNT(*) FROM indicators').fetchone()[0]
        if count != manifest['record_count'] or count == 0:
            raise ValueError('record count mismatch')
        source_count = conn.execute('SELECT COUNT(*) FROM sources').fetchone()[0]
        if source_count != len(manifest['sources']):
            raise ValueError('source count mismatch')
    return {'ok': True, 'records': count, 'version': manifest['version'], 'build_id': build_id}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--directory', type=Path, required=True)
    p.add_argument('--allow-sample', action='store_true')
    a = p.parse_args()
    print(json.dumps(verify(a.directory, a.allow_sample), ensure_ascii=False))


if __name__ == '__main__':
    main()
