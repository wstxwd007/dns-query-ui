"""Recreate checked-in Node/Python oracle from PUBLIC rule fixtures only."""
import argparse
import json
from pathlib import Path
import sqlite3
import sys
sys.path.insert(0,str(Path(__file__).resolve().parent/'dqi-local'))
from dqi.domain import normalize_domain
from dqi.match import match_many
from dqi.resolve import load_hierarchy,resolve_evidence
ROOT=Path(__file__).resolve().parents[1]

def generate():
    profiles={}
    special=['weixin.qq.com','im.qq.com','alipay.com','taobao.com','jd.com','www.jd.com','meituan.com','iqiyi.com','netease.com','steampowered.com.attacker.example','例子.中国','bücher.de','faß.de','FAẞ.DE','βόλος.gr','éxample.com','e\u0301xample.com','xn--a.com','xn--bcher-kva.de','a\u200db.com','a\u00adb.com','１２７.０.０.１','127.0.0.1','010.0.0.1','1.2.3','localhost','a..com','https://jd.com','foo.example.com..','bad name','x.test。','😀.com','a。com','☃.net']
    for profile in ['cn-priority','full']:
        root=ROOT/'tests/fixtures/dqi-v033'/profile
        with sqlite3.connect((root/'candidate-db/intelligence.sqlite').resolve().as_uri()+'?mode=ro&immutable=1',uri=True) as conn:
            all_names=[r[0] for r in conn.execute('SELECT DISTINCT domain FROM indicators ORDER BY domain')]
            strata=[]
            for mode in ['exact','suffix']:
                strata.extend(r[0] for r in conn.execute('SELECT DISTINCT domain FROM indicators WHERE match_mode=? ORDER BY domain LIMIT 150',(mode,)))
            strata.extend(r[0] for r in conn.execute('SELECT domain FROM indicators GROUP BY domain HAVING COUNT(DISTINCT service)>1 ORDER BY domain LIMIT 100'))
        sampled=list(dict.fromkeys(strata+all_names[::max(1,len(all_names)//500)]))[:600]
        names=list(dict.fromkeys(sampled+['sub.'+s for s in sampled[:150]]+[s+'.attacker.example' for s in sampled[:100]]+special))
        taxonomy=load_hierarchy(root/'profile/service-hierarchy.json',root/'profile/mapping.json')
        rows=[]
        for name in names:
            try:
                normalized=normalize_domain(name)
                evidence=next(match_many(root/'candidate-db/intelligence.sqlite',[normalized],today='2026-10-31'))[1]
                rows.append({'input':name,'result':resolve_evidence(normalized,evidence,taxonomy),'evidence':evidence})
            except ValueError:
                rows.append({'input':name,'invalid':True})
        profiles[profile]=rows
    taxonomy={'parents':{'Child':'Parent','Sibling':'Parent'},'taxonomy_sha256':'synthetic-policy'}
    def e(service,domain='example.org',mode='suffix',category='provider',purpose='unknown',kind='service'):
        return {'service':service,'domain':domain,'match_mode':mode,'category':category,'purpose':purpose,'evidence_kind':kind}
    synthetic=[]
    variants=[[e('Parent'),e('Child')],[e('Child'),e('Sibling')],[e('A'),e('B')],
              [e('A'),e('B','sub.example.org')],[e('A'),e('B',mode='exact')],
              [e('A'),e('A',category='other')],[e('Parent',purpose='video-playback')],
              [e('A'),e('',kind='threat')],[],[e('Child'),e('Parent'),e('Sibling',mode='exact')]]
    for i in range(100):
        evidence=variants[i%len(variants)];hostname='sub.example.org' if i%2 else 'example.org'
        synthetic.append({'input':hostname,'evidence':evidence,'result':resolve_evidence(hostname,evidence,taxonomy)})
    return {'format':'dqi-public-python-oracle-v1','asOf':'2026-10-31','profiles':profiles,'syntheticTaxonomy':taxonomy,'synthetic':synthetic,
            'sample_count':sum(map(len,profiles.values()))+len(synthetic),'privacy':'Public V2Fly rules and synthetic names only; no household DNS input'}

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--write',action='store_true');args=parser.parse_args()
    out=ROOT/'tests/fixtures/dqi-python-oracle.json';actual=generate()
    if args.write:out.write_text(json.dumps(actual,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
    else:
        assert json.loads(out.read_text(encoding='utf-8'))==actual
    print(json.dumps({'ok':True,'sample_count':actual['sample_count'],'mode':'write' if args.write else 'verify'}))
if __name__=='__main__':main()
