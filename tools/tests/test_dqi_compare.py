import csv
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[2]
spec=importlib.util.spec_from_file_location('dqi_compare',ROOT/'tools/dqi-compare.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)

class CompareTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.dir=Path(self.tmp.name);os.chmod(self.dir,0o700)
        self.candidates=[ROOT/'tests/fixtures/dqi-v033'/p for p in ('cn-priority','full')]
        datasets={'raw_24h':[20,20,10,5,5],'included_24h':[20,10,5,3,2],'raw_7d':[40,30,20,5,5],'included_7d':[30,20,5,3,2]}
        scope={'format':'dqi-qnap-aggregate-v2','complete':True,'distinct_domains':5,
               'window':{'start24':'2026-10-29T12:00:00.000Z','start7':'2026-10-23T12:00:00.000Z','end':'2026-10-30T12:00:00.000Z'},
               'exclusions':{'activeRules':5,'applied':True,'sql_sha256':'a'*64},'elapsed_ms':10,
               'resources':{'isolated_only':True,'worker_pending_peak_sampled':1,'worker_pending_peak':1,'rss_before':1,'rss_peak_sampled':2,'timeout_ms':10000},
               'totals':{k:sum(v) for k,v in datasets.items()},'csv_sha256':{},'private_extra':'secret-household.synthetic.example'}
        for k,counts in datasets.items():
            subset,period=k.split('_');name=f'domains-{period}-{subset}.csv'
            p=self.dir/name
            with p.open('w',encoding='utf-8',newline='') as f:
                w=csv.writer(f);w.writerow(['normalized_domain','query_count']);w.writerows(zip(['steampowered.com','youtube.com','private.synthetic.example','printer.local',''],counts))
            os.chmod(p,0o600);scope['csv_sha256'][name]=hashlib.sha256(p.read_bytes()).hexdigest()
        self.scope=scope;self.save_scope()

    def save_scope(self):
        p=self.dir/'scope-report.json';p.write_text(json.dumps(self.scope));os.chmod(p,0o600)

    def test_real_reviewed_pair_and_denominators(self):
        r=module.run(self.candidates,self.dir);p=r['periods']['24h']
        self.assertEqual((p['raw_queries'],p['after_exclusions_queries'],p['excluded_queries']),(60,40,20))
        cn,full=p['after_exclusions']
        self.assertEqual(cn['query_weighted_coverage'],{'numerator':20,'denominator':35,'pct':57.14})
        self.assertEqual(full['query_weighted_coverage'],{'numerator':30,'denominator':35,'pct':85.71})
        self.assertEqual(cn['input_accounting']['not_applicable_weight'],3)
        self.assertEqual(cn['input_accounting']['excluded_known_weight'],2)
        text=json.dumps(r);self.assertNotIn('private.synthetic.example',text);self.assertNotIn('secret-household',text);self.assertNotIn(str(self.dir),text)
        self.assertNotEqual(r['classification_versions'][0]['taxonomy_sha256'],r['classification_versions'][1]['taxonomy_sha256'])

    def test_changed_csv_refuses(self):
        p=self.dir/'domains-24h-raw.csv';p.write_text(p.read_text()+'changed.synthetic.example,1\n')
        with self.assertRaises(ValueError):module.run(self.candidates,self.dir)

    def test_incomplete_and_untrusted_metadata_refuses(self):
        for field,value in [('complete',False),('distinct_domains',50001),('elapsed_ms','private.synthetic.example')]:
            old=self.scope.get(field);self.scope[field]=value;self.save_scope()
            with self.assertRaises(ValueError):module.run(self.candidates,self.dir)
            self.scope[field]=old

    def test_wrong_pair_and_tampered_taxonomy_refuses(self):
        with self.assertRaises(ValueError):module.validate_candidates([self.candidates[0],self.candidates[0]])
        target=self.dir/'bad';shutil.copytree(self.candidates[0],target)
        (target/'profile/service-hierarchy.json').write_text('{}')
        with self.assertRaises(ValueError):module.validate_candidates([target,self.candidates[1]])

    def test_wide_permissions_and_symlink_refuses(self):
        p=self.dir/'domains-24h-raw.csv';os.chmod(p,0o644)
        with self.assertRaises(ValueError):module.run(self.candidates,self.dir)
        os.chmod(p,0o600);other=self.dir/'linked';other.symlink_to(p);p.unlink();p.symlink_to(other)
        with self.assertRaises(ValueError):module.run(self.candidates,self.dir)

    def test_cli_errors_do_not_echo_names(self):
        self.scope['complete']=False;self.save_scope()
        proc=subprocess.run([sys.executable,str(ROOT/'tools/dqi-compare.py'),'--candidate',str(self.candidates[0]),'--candidate',str(self.candidates[1]),'--input-dir',str(self.dir)],capture_output=True,text=True)
        self.assertEqual(proc.returncode,2);self.assertNotIn('synthetic.example',proc.stdout+proc.stderr);self.assertNotIn('Traceback',proc.stderr)

if __name__=='__main__':unittest.main()
