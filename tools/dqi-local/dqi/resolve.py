"""Conservative, read-only service resolution over existing DQI evidence.

Does NOT change the indicator SQLite schema or mutate the underlying evidence.
One hostname yields at most one primary service. Multiple unrelated or sibling
services at equal evidence specificity remain explicitly ambiguous.
"""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3

from .match import _match_on_connection
from .domain import normalize_domain


class HierarchyError(ValueError):
    pass


def load_hierarchy(path: Path, mapping_path: Path | None = None):
    data = json.loads(Path(path).read_text(encoding='utf-8'))
    if not isinstance(data, dict) or set(data) != {'schema_version', 'parents'} or data['schema_version'] != 1:
        raise HierarchyError('unsupported hierarchy schema')
    parents = data['parents']
    if not isinstance(parents, dict):
        raise HierarchyError('parents must be a map')
    for child, parent in parents.items():
        if (not isinstance(child, str) or not child.strip() or child != child.strip()
                or not isinstance(parent, str) or not parent.strip() or parent != parent.strip()):
            raise HierarchyError('invalid service name in hierarchy')
        if child == parent:
            raise HierarchyError(f'self-parenting service: {child}')
    if mapping_path is not None:
        mapping = json.loads(Path(mapping_path).read_text(encoding='utf-8'))
        names = {item['service'] for item in mapping.values()}
        for child, parent in parents.items():
            if child not in names or parent not in names:
                raise HierarchyError(f'unknown service in hierarchy: {child} -> {parent}')
    # Reject cycles even if hierarchy is used without a V2Fly mapping.
    for name in parents:
        visited = set()
        cur = name
        while cur in parents:
            if cur in visited:
                raise HierarchyError(f'service hierarchy cycle at: {cur}')
            visited.add(cur)
            cur = parents[cur]
    # Textual canonical hash avoids differences from whitespace/key order.
    canonical = json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    return {'parents': dict(parents), 'taxonomy_sha256': hashlib.sha256(canonical).hexdigest()}


def _is_ancestor(parent: str, child: str, parents: dict):
    current = child
    while current in parents:
        current = parents[current]
        if current == parent:
            return True
    return False


def _strength(e):
    # Prefer a more specific hostname match; exact is preferred only on ties.
    return (len(e['domain'].split('.')), int(e['match_mode'] == 'exact'))


def resolve_evidence(hostname: str, evidence: list[dict], taxonomy: dict):
    """Resolve matching evidence; preserve all raw evidence for forensic display.

    One primary label is selected only when the strongest evidence has a
    unique deepest service in the declared parent-child hierarchy. Unknown
    services are independent roots; no arbitrary alphabetic tie-breaking.
    """
    parents = taxonomy['parents']
    by_service = {}
    for e in evidence:
        if e['evidence_kind'] != 'service' or not e.get('service'):
            continue
        by_service.setdefault(e['service'], []).append(e)
    all_services = sorted(by_service)
    if not by_service:
        return {
            'domain': hostname, 'status': 'unmatched',
            'primary_service': None, 'primary_category': None, 'purpose': 'unknown',
            'associated_services': [], 'strongest_services': [],
            'matched_evidence_count': len(evidence), 'unique_service_count': 0,
            'threat_evidence_count': sum(e['evidence_kind'] == 'threat' for e in evidence),
            'taxonomy_sha256': taxonomy['taxonomy_sha256'],
        }
    strengths = {s: max(_strength(e) for e in es) for s, es in by_service.items()}
    strongest = max(strengths.values())
    strongest_services = {s for s in by_service if strengths[s] == strongest}
    leaves = sorted(s for s in strongest_services
                    if not any(s != other and _is_ancestor(s, other, parents)
                               for other in strongest_services))
    primary = leaves[0] if len(leaves) == 1 else None
    # Multiple categories under one service are not silently picked.
    categories = {e['category'] for e in by_service[primary]} if primary is not None else set()
    if primary is not None and len(categories) != 1:
        primary = None
    purpose = 'unknown'
    category = None
    if primary is not None:
        category = next(iter(categories))
        # Only explicit evidence on the exact hostname can establish purpose;
        # inherited purpose from suffix rules must not be treated as activity.
        purposes = {e['purpose'] for e in by_service[primary]
                    if e['domain'] == hostname and e['purpose'] != 'unknown'}
        if len(purposes) == 1:
            purpose = next(iter(purposes))
    return {
        'domain': hostname, 'status': 'resolved' if primary else 'ambiguous',
        'primary_service': primary, 'primary_category': category, 'purpose': purpose,
        'associated_services': all_services, 'strongest_services': leaves,
        'matched_evidence_count': len(evidence), 'unique_service_count': len(by_service),
        'threat_evidence_count': sum(e['evidence_kind'] == 'threat' for e in evidence),
        'taxonomy_sha256': taxonomy['taxonomy_sha256'],
    }


def resolve_many(db: Path, domains, taxonomy: dict):
    """Use one SQLite connection for the whole batch; yield a single result/name."""
    uri = Path(db).resolve().as_uri() + '?mode=ro&immutable=1'
    with closing(sqlite3.connect(uri, uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        for name in domains:
            normalized = normalize_domain(name)
            evidence = _match_on_connection(conn, normalized)
            yield resolve_evidence(normalized, evidence, taxonomy)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--db', type=Path, required=True)
    p.add_argument('--hierarchy', type=Path, default=Path('inputs/service-hierarchy.json'))
    p.add_argument('domains', nargs='+')
    args = p.parse_args()
    hierarchy = load_hierarchy(args.hierarchy)
    print(json.dumps(list(resolve_many(args.db, args.domains, hierarchy)), ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
