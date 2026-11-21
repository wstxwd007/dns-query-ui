"""QNAP-local orchestration of unchanged DQI v0.3.3 APIs; aggregate output only."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
import re
from pathlib import Path
import stat
import sys
import tempfile
import time

sys.path.insert(0,str(Path(__file__).resolve().parent/'dqi-local'))
from dqi.bundle import verify
from dqi.coverage import compare


def json_file(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def private_file(path):
    info=path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_nlink!=1:
        raise ValueError('private regular files required')
    if hasattr(os,'getuid') and info.st_uid!=os.getuid():
        raise ValueError('private owner required')


def validate_candidates(roots):
    if len(roots)!=2: raise ValueError('two profiles required')
    approved=json_file(Path(__file__).with_name("dqi-approved-v033.json"))
    bundles=[]
    for root in map(Path,roots):
        verify(root,root/'candidate-bundle.json')
        b=json_file(root/'candidate-bundle.json');m=json_file(root/'candidate-db/manifest.json')
        if m['version']!='0.3.3-candidate' or not m['sample_data_only'] or b['signed'] is not False:
            raise ValueError('requires unsigned v0.3.3 candidates')
        if not b['candidate_only'] or (root/'upstream/V2FLY-COMMIT').read_text().strip()!=b['source_commit']:
            raise ValueError('candidate identity mismatch')
        expected=approved.get(b['profile'])
        if not expected or any((m['psl_sha256'] if k=='psl_sha256' else b[k])!=v for k,v in expected.items()):
            raise ValueError('candidate is not the reviewed v0.3.3 logical build')
        bundles.append((b,m))
    if {b['profile'] for b,m in bundles}!={'cn-priority','full'}:
        raise ValueError('profile pair mismatch')
    if len({b['source_commit'] for b,m in bundles})!=1 or len({m['psl_sha256'] for b,m in bundles})!=1:
        raise ValueError('source/PSL mismatch across profiles')
    # Taxonomy/profile hashes legitimately differ; core bundle.verify recomputes
    # each one against its OWN hierarchy and mapping. Never require equal hashes.
    versions=[sorted((x['source_id'],x['upstream_version'],x['license_id']) for x in m['sources']) for b,m in bundles]
    if versions[0]!=versions[1]: raise ValueError('source registry mismatch')
    return [{'profile':b['profile'],'build_id':b['build_id'],'classification_id':b['classification_id'],
             'profile_sha256':b['profile_sha256'],'taxonomy_sha256':b['taxonomy_sha256'],
             'source_commit':b['source_commit'],'psl_sha256':m['psl_sha256'],
             'bundle_sha256':hashlib.sha256((Path(root)/'candidate-bundle.json').read_bytes()).hexdigest()}
            for root,(b,m) in zip(roots,bundles)]


def run(roots,input_dir):
    started=time.perf_counter()
    directory=Path(input_dir)
    di=directory.lstat()
    if not stat.S_ISDIR(di.st_mode) or di.st_mode & 0o077 or directory.is_symlink():
        raise ValueError('private input directory required')
    if directory.resolve().is_relative_to(Path('/data')):
        raise ValueError('input must not be production data directory')
    private_file(directory/'scope-report.json')
    scope=json_file(directory/'scope-report.json')
    if scope.get('format')!='dqi-qnap-aggregate-v2' or scope.get('complete') is not True or scope.get('resources',{}).get('isolated_only') is not True:
        raise ValueError('complete isolated export required')
    resources=scope['resources']
    if (scope['exclusions'].get('applied') is not True or not re.fullmatch(r'[a-f0-9]{64}',scope['exclusions'].get('sql_sha256',''))
        or type(scope.get('elapsed_ms')) is not int or scope['elapsed_ms']<0
        or any(type(resources.get(k)) is not int or resources[k]<0 for k in ('worker_pending_peak_sampled','worker_pending_peak','rss_before','rss_peak_sampled','timeout_ms'))):
        raise ValueError('invalid anonymous metadata')
    times=scope['window']
    dt={k:datetime.fromisoformat(times[k].replace('Z','+00:00')) for k in ('start24','start7','end')}
    if any(v.utcoffset().total_seconds()!=0 for v in dt.values()) or (dt['end']-dt['start24']).total_seconds()!=86400 or (dt['end']-dt['start7']).total_seconds()!=604800:
        raise ValueError('inconsistent UTC windows')
    totals=scope['totals'];rules=scope['exclusions']['activeRules']
    if not isinstance(rules,int) or isinstance(rules,bool) or rules<0 or rules>200:
        raise ValueError('invalid rule count')
    if not all(type(totals[k]) is int and 0<=totals[k]<=2**53-1 for k in ('raw_24h','raw_7d','included_24h','included_7d')):
        raise ValueError('invalid export total')
    if not (totals['included_24h']<=totals['raw_24h']<=totals['raw_7d'] and totals['included_24h']<=totals['included_7d']<=totals['raw_7d'] and totals['raw_24h']-totals['included_24h']<=totals['raw_7d']-totals['included_7d']):
        raise ValueError('inconsistent export total')
    if not isinstance(scope.get('distinct_domains'),int) or not 0<=scope['distinct_domains']<=50000:
        raise ValueError('invalid complete domain count')
    identities=validate_candidates(roots)
    periods={}
    for period in ('24h','7d'):
        comparisons={}
        for subset in ('raw','included'):
            name=f'domains-{period}-{subset}.csv';file=directory/name;private_file(file)
            if hashlib.sha256(file.read_bytes()).hexdigest()!=scope['csv_sha256'][name]:
                raise ValueError('CSV changed after export')
            # DQI's existing CLI terminology: excluded = exclusions already applied.
            result=compare(roots,file,'csv','included' if subset=='raw' else 'excluded',period)
            for r in result['results']:
                acc=r['input_accounting'];weight=totals[subset+'_'+period]
                if acc['known_input_weight']!=weight or acc['unknown_weight_rows'] or acc['input_rows']>50000:
                    raise ValueError('CSV totals do not reconcile')
                acc['not_applicable_known_query_weight_pct']=round(acc['not_applicable_weight']*100/weight,4) if weight else None
                r.pop('real_qnap_validation',None)
            comparisons[subset]=result['results']
        periods[period]={'start':times['start24' if period=='24h' else 'start7'],'end':times['end'],
                         'raw_queries':totals['raw_'+period],'after_exclusions_queries':totals['included_'+period],
                         'excluded_queries':totals['raw_'+period]-totals['included_'+period],
                         'raw':comparisons['raw'],'after_exclusions':comparisons['included']}
    # Whitelist only aggregate fields; never copy unknown scope metadata/paths.
    resources=scope['resources']
    return {'format':'dqi-qnap-coverage-report-v1','complete':True,'isolated_only':True,
            'evidence_scope':'LOCAL DATA ONLY: this tool does not certify that the input is production data',
            'created_at':datetime.now(timezone.utc).isoformat(),
            'source_version':'v4.11.26','dqi_version':'0.3.3',
            'boundaries':{'utc_half_open':True,'shared_7d_scan':True,'sql_group':'lower(trim(qname)); null/blank retained',
                          'raw_unit':'all DNS requests; not actual=total-blocked','invalid_local_names_outside_valid_denominators':True},
            'exclusions':{'rule_count':rules,'sql_sha256':scope['exclusions']['sql_sha256'],'source':'existing statisticsExclusionFilter(database)'},
            'classification_versions':identities,'periods':periods,
            'resources':{k:resources[k] for k in ('worker_pending_peak_sampled','worker_pending_peak','rss_before','rss_peak_sampled','timeout_ms')},
            'elapsed_ms':{'aggregate':scope['elapsed_ms'],'compare_and_validate':round((time.perf_counter()-started)*1000)},
            'privacy':'Aggregate counts and public classification metadata only. CSVs never leave QNAP.',
            'limitations':['Coverage is not accuracy, usage duration, bandwidth or threat classification.',
                           'Correctness depends on the exact local isolated dataset; QNAP production impact needs separate validation.']}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--candidate',type=Path,action='append',required=True)
    p.add_argument('--input-dir',type=Path,required=True)
    a=p.parse_args()
    try:
        report=run(a.candidate,a.input_dir)
    except Exception:
        p.exit(2,'DQI comparison refused: incomplete, changed or incompatible local input/candidates. No input contents reported.\n')
    print(json.dumps(report,ensure_ascii=False,indent=2))

if __name__=='__main__': main()
