import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {openCandidateForIsolatedTest,normalizeDqiDomain,resolveDqiEvidence} from '../dqi-readonly-adapter.mjs';
const data=JSON.parse(await readFile(new URL('./fixtures/dqi-python-oracle.json',import.meta.url),'utf8'));
test('>=1000 stratified public/synthetic samples match original Python match/resolve, including IDNA and ambiguity',()=>{
  process.env.DQI_ISOLATED_TEST='1';let checked=0;
  try{
    for(const profile of ['cn-priority','full']){
      const reader=openCandidateForIsolatedTest({bundleRoot:new URL('./fixtures/dqi-v033/'+profile,import.meta.url).pathname,profile,isolated:true,allowUnsignedCandidate:true});
      try{for(const sample of data.profiles[profile]){
        const result=reader.matchBatch([sample.input],{asOf:data.asOf,includeEvidence:true})[0];checked++;
        if(sample.invalid){assert.equal(result.status,'invalid',sample.input);continue;}
        const {evidence,...resolution}=result;
        assert.deepEqual(resolution,sample.result,sample.input);
        const order=rows=>rows.map(r=>JSON.stringify(Object.fromEntries(Object.entries(r).sort()))).sort();
        assert.deepEqual(order(evidence),order(sample.evidence),sample.input+' evidence');
      }}finally{reader.close();}
    }
    for(const sample of data.synthetic){checked++;assert.deepEqual(resolveDqiEvidence(sample.input,sample.evidence,data.syntheticTaxonomy),sample.result);}
    assert.ok(checked>=1000);assert.equal(checked,data.sample_count);
  }finally{delete process.env.DQI_ISOLATED_TEST;}
});
