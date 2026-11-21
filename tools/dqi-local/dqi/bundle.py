"""Candidate-only binding of SQLite, taxonomy and profile. Hashes detect corruption, NOT authenticity."""
import argparse
import hashlib
import json
from pathlib import Path

from .resolve import load_hierarchy
from .verify import verify as verify_database


FILES = ('candidate-db/intelligence.sqlite','candidate-db/manifest.json',
         'candidate-input/import-report.json','candidate-input/quality-report.json',
         'profile/profile-report.json','profile/mapping.json','profile/purposes.json',
         'profile/service-hierarchy.json','profile/import-policy.json','candidate-input/sources.json','candidate-input/import-policy.json',
         'candidate-input/records.jsonl','candidate-db/SHA256SUMS',
         'upstream/V2FLY-COMMIT','upstream/PSL-SHA256SUMS',
         'upstream/public_suffix_list.dat','upstream/V2FLY-LICENSE')


def _sha(file):
    h=hashlib.sha256()
    with file.open('rb') as f:
        for chunk in iter(lambda:f.read(1024*1024), b''):
            h.update(chunk)
    return h.hexdigest()


def _payload(root:Path):
    root=Path(root)
    verify_database(root/'candidate-db', allow_sample=True)
    manifest=json.loads((root/'candidate-db/manifest.json').read_text(encoding='utf-8'))
    profile=json.loads((root/'profile/profile-report.json').read_text(encoding='utf-8'))
    imp=json.loads((root/'candidate-input/import-report.json').read_text(encoding='utf-8'))
    quality=json.loads((root/'candidate-input/quality-report.json').read_text(encoding='utf-8'))
    taxonomy=load_hierarchy(root/'profile/service-hierarchy.json',root/'profile/mapping.json')
    mapping=json.loads((root/'profile/mapping.json').read_text(encoding='utf-8'))
    purposes=json.loads((root/'profile/purposes.json').read_text(encoding='utf-8'))
    policy=json.loads((root/'candidate-input/import-policy.json').read_text(encoding='utf-8'))
    sources=json.loads((root/'candidate-input/sources.json').read_text(encoding='utf-8'))
    if ((root/'upstream/V2FLY-COMMIT').read_text().strip()!=imp['source_commit'] or
        _sha(root/'upstream/public_suffix_list.dat')!=manifest['psl_sha256']):
        raise ValueError('upstream identity mismatch')
    if policy != json.loads((root/'profile/import-policy.json').read_text(encoding='utf-8')) or policy != imp.get('import_policy') or any(sources[s['source_id']]['upstream_version'] != s['upstream_version'] for s in manifest['sources']):
        raise ValueError('source or policy mismatch')
    identity={'profile':profile['profile'],'groups':mapping,'purpose_overrides':purposes,'import_policy':policy}
    canonical=lambda obj: json.dumps(obj,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode('utf-8')
    if hashlib.sha256(canonical(policy)).hexdigest()!=imp['import_policy_sha256']:
        raise ValueError('import policy identity mismatch')
    if (hashlib.sha256(canonical(identity)).hexdigest()!=profile['profile_sha256'] or
        profile.get('format')!='dqi-profile-v2' or profile.get('taxonomy_sha256')!=taxonomy['taxonomy_sha256'] or
        sorted(mapping)!=profile['selected_groups'] or len(mapping)!=profile['selected_group_count'] or
        set(imp['groups'])!=set(mapping)):
        raise ValueError('profile identity mismatch')
    if not (manifest['sample_data_only'] and profile['candidate_only'] and imp['candidate_only'] and quality['candidate_only']):
        raise ValueError('candidate-only guard failed')
    if (len(imp['groups']) != profile['selected_group_count'] or
        imp['records'] != manifest['record_count'] or quality['database_records'] != manifest['record_count'] or
        quality['resolution_on_rule_domains']['taxonomy_sha256'] != taxonomy['taxonomy_sha256']):
        raise ValueError('inconsistent component identities')
    files={name:{'sha256':_sha(root/name),'bytes':(root/name).stat().st_size} for name in FILES}
    if files['candidate-db/intelligence.sqlite']['sha256']!=manifest['assets'][0]['sha256']:
        raise ValueError('SQLite does not match database manifest')
    binding={'format':'dqi-candidate-bundle-v2','candidate_only':True,
             'profile':profile['profile'],'profile_sha256':profile['profile_sha256'],
             'build_id':manifest['build_id'],'content_sha256':manifest['content_sha256'],
             'taxonomy_sha256':taxonomy['taxonomy_sha256'],
             'import_policy_sha256':imp['import_policy_sha256'],
             'source_commit':imp['source_commit'],'record_count':manifest['record_count'],
             'files':files,'signed':False,
             'warning':'SHA256 is an integrity check only. No signature or release trust established.'}
    binding['classification_id']='dqi-class-'+hashlib.sha256(canonical({k:binding[k] for k in ('build_id','profile_sha256','taxonomy_sha256')})).hexdigest()
    return binding


def bind(root:Path, output:Path):
    binding=_payload(root)
    output.parent.mkdir(parents=True,exist_ok=True)
    output.write_text(json.dumps(binding,ensure_ascii=False,sort_keys=True,indent=2)+'\n',encoding='utf-8')
    return binding


def verify(root:Path, binding_path:Path):
    binding=json.loads(Path(binding_path).read_text(encoding='utf-8'))
    if binding.get('format')!='dqi-candidate-bundle-v2' or binding.get('signed') is not False or set(binding.get('files',{}))!=set(FILES):
        raise ValueError('invalid bundle manifest')
    for name in FILES:
        entry=binding['files'][name]
        file=Path(root)/name
        if file.stat().st_size!=entry['bytes'] or _sha(file)!=entry['sha256']:
            raise ValueError('bundle asset mismatch: '+name)
    # Re-check cross-component semantics, not just self-consistent hashes.
    expected=_payload(Path(root))
    if expected!=binding:
        raise ValueError('bundle identities differ')
    return {'ok':True,'profile':binding['profile'],'records':binding['record_count']}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--root',type=Path,required=True)
    p.add_argument('--output',type=Path)
    p.add_argument('--verify',type=Path)
    a=p.parse_args()
    if bool(a.output)==bool(a.verify):
        p.error('choose exactly --output or --verify')
    data=bind(a.root,a.output) if a.output else verify(a.root,a.verify)
    print(json.dumps({'ok':True,'profile':data['profile'],'records':data.get('record_count',data.get('records'))}))

if __name__=='__main__':
    main()
