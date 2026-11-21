"""Local read-only aggregate coverage. No networking, input content never reported."""
import argparse
from collections import Counter
import csv
import ipaddress
import json
from pathlib import Path
import re

from .domain import normalize_domain
from .match import match_many
from .resolve import load_hierarchy, resolve_evidence

COUNT = re.compile(r'^[0-9]{1,1000}$')
LOCAL_SUFFIXES = ('local', 'lan', 'localhost', 'home.arpa', 'internal',
                  'in-addr.arpa', 'ip6.arpa')


def _pct(n, d):
    # Integer arithmetic handles weights far larger than IEEE float range.
    return ((n * 10000 + d // 2) // d) / 100 if d else None


def _not_applicable(raw):
    value = raw.strip().rstrip('.').lower()
    try:
        ipaddress.ip_address(value)
        return True
    except ValueError:
        pass
    return (bool(value) and '.' not in value and '_' not in value or '_' in value and '.' in value or
            any(value == s or value.endswith('.' + s) for s in LOCAL_SUFFIXES))


def read_input(path: Path, input_format='domains', psl=None):
    if input_format not in ('domains', 'csv'):
        raise ValueError('unsupported input format')
    weights = Counter()
    accounting = Counter()
    with Path(path).open(encoding='utf-8-sig', newline='') as handle:
        if input_format == 'csv':
            reader = csv.reader(handle, strict=True)
            header = next(reader, None)
            if header != ['normalized_domain', 'query_count']:
                raise ValueError('expected normalized_domain,query_count header')
            rows = reader
        else:
            rows = ((line.strip(), '1') for line in handle if line.strip() and not line.lstrip().startswith('#'))
        for row in rows:
            accounting['input_rows'] += 1
            if len(row) != 2 or not COUNT.fullmatch(row[1]):
                accounting['excluded_rows'] += 1
                accounting['unknown_weight_rows'] += 1
                continue
            weight = int(row[1])
            accounting['known_input_weight'] += weight
            if _not_applicable(row[0]):
                accounting['not_applicable_rows'] += 1
                accounting['not_applicable_weight'] += weight
                continue
            try:
                domain = normalize_domain(row[0])
            except ValueError:
                accounting['excluded_rows'] += 1
                accounting['excluded_known_weight'] += weight
                continue
            if psl is not None and psl.registrable_domain(domain) is None:
                accounting['not_applicable_rows'] += 1
                accounting['not_applicable_weight'] += weight
                continue
            accounting['valid_rows'] += 1
            accounting['valid_weight'] += weight
            accounting['duplicate_normalized_rows'] += int(domain in weights)
            weights[domain] += weight
    # Explicit zeros make denominator checks and downstream consumption stable.
    return weights, {k: accounting[k] for k in (
        'input_rows','known_input_weight','valid_rows','valid_weight',
        'duplicate_normalized_rows','excluded_rows','excluded_known_weight',
        'unknown_weight_rows','not_applicable_rows','not_applicable_weight')}


def evaluate(db, weights, accounting, taxonomy=None, identity=None):
    domains = Counter()
    query_weights = Counter()
    categories = Counter()
    primary = Counter()
    multiple = 0
    for name, rows in match_many(db, weights):
        services = {r['service'] for r in rows if r['evidence_kind'] == 'service' and r['service']}
        status = resolve_evidence(name, rows, taxonomy)['status'] if taxonomy else ('resolved' if len(services)==1 else 'ambiguous' if services else 'unmatched')
        domains[status] += 1
        query_weights[status] += weights[name]
        multiple += int(len(services) > 1)
        categories.update({r['category'] for r in rows if r['evidence_kind'] == 'service' and r['service']})
        if taxonomy:
            resolved = resolve_evidence(name, rows, taxonomy)
            if resolved['primary_service']:
                primary[resolved['primary_service']] += 1
    total = len(weights)
    total_weight = sum(weights.values())
    matched = domains['resolved'] + domains['ambiguous']
    matched_weight = query_weights['resolved'] + query_weights['ambiguous']
    result = {
        'format':'dqi-coverage-v2','identity':identity,
        'input_accounting':accounting,
        'input_distinct_valid_domains':total,
        'invalid_lines':accounting['excluded_rows'],
        'matched_service_domains':matched,'unmatched_domains':domains['unmatched'],
        'multiple_service_domains':multiple,'coverage_pct':_pct(matched,total) if total else 0.0,
        'distinct_coverage':{'numerator':matched,'denominator':total,'pct':_pct(matched,total)},
        'query_weighted_coverage':{'numerator':matched_weight,'denominator':total_weight,'pct':_pct(matched_weight,total_weight)},
        'status_distribution':{s:{'domains':domains[s],'query_weight':query_weights[s],
                                  'domains_pct':_pct(domains[s],total),'query_weight_pct':_pct(query_weights[s],total_weight)}
                               for s in ('resolved','ambiguous','unmatched')},
        'category_domain_counts':dict(sorted(categories.items())),
        'limitations':'Coverage is association evidence (resolved + ambiguous), NOT accuracy, safety, duration or bandwidth. Excluded and not-applicable input is outside both denominators; unknown weights cannot be totalled. Category labels overlap.',
    }
    if taxonomy:
        result['primary_service_resolution']={
            'taxonomy_sha256':taxonomy['taxonomy_sha256'],
            **{s+'_distinct_domains':domains[s] for s in ('resolved','ambiguous','unmatched')},
            'primary_service_domain_counts':dict(sorted(primary.items())),
            'note':'One primary service at most per normalized domain; multi-associations never multiply query weights.'}
    return result


def coverage(db: Path, names_file: Path, hierarchy_path: Path | None = None, input_format='domains'):
    weights, accounting = read_input(names_file, input_format)
    return evaluate(db, weights, accounting, load_hierarchy(hierarchy_path) if hierarchy_path else None)


def compare(roots, input_file, input_format='csv', exclusions='unspecified', window='unspecified'):
    from .bundle import verify
    if len(roots) != 2:
        raise ValueError('compare requires two candidate roots')
    from .psl import PublicSuffixList
    first=Path(roots[0])
    verify(first,first/'candidate-bundle.json')
    psl=PublicSuffixList(first/'upstream/public_suffix_list.dat')
    weights, accounting = read_input(input_file,input_format,psl)
    results = []
    for root in map(Path, roots):
        verify(root, root/'candidate-bundle.json')
        if (root/'upstream/public_suffix_list.dat').read_bytes() != (first/'upstream/public_suffix_list.dat').read_bytes():
            raise ValueError('profiles must use the same PSL input contract')
        bundle=json.loads((root/'candidate-bundle.json').read_text(encoding='utf-8'))
        identity={k:bundle[k] for k in ('profile','build_id','profile_sha256','taxonomy_sha256','classification_id')}
        taxonomy=load_hierarchy(root/'profile/service-hierarchy.json',root/'profile/mapping.json')
        results.append(evaluate(root/'candidate-db/intelligence.sqlite',weights,accounting,taxonomy,identity))
    if {r['identity']['profile'] for r in results} != {'cn-priority','full'}:
        raise ValueError('compare requires cn-priority and full')
    return {'format':'dqi-coverage-comparison-v1','input_scope':{'exclusions':exclusions,'window':window,
            'contract':'Caller supplies local aggregates from the existing system; exclusion consistency is NOT implemented or verified here.'},
            'results':results,'real_qnap_validation':'NOT TESTED unless executed locally on approved QNAP aggregates'}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--db',type=Path)
    p.add_argument('--domains','--input',dest='input_file',type=Path,required=True)
    p.add_argument('--format',dest='input_format',choices=['domains','csv'],default='domains')
    p.add_argument('--hierarchy',type=Path)
    p.add_argument('--candidate',type=Path,action='append',help='Use twice: cn-priority root and full root')
    p.add_argument('--exclusions',choices=['included','excluded','unspecified'],default='unspecified')
    p.add_argument('--window',choices=['24h','7d','unspecified'],default='unspecified')
    a=p.parse_args()
    if bool(a.db)==bool(a.candidate):
        p.error('choose --db or two --candidate roots')
    try:
        result=compare(a.candidate,a.input_file,a.input_format,a.exclusions,a.window) if a.candidate else coverage(a.db,a.input_file,a.hierarchy,a.input_format)
    except Exception:
        # Do not echo raw names, paths, SQLite data or parser input on failure.
        p.exit(2,'Coverage failed: invalid local input or candidate. No input contents reported.\n')
    print(json.dumps(result,ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
