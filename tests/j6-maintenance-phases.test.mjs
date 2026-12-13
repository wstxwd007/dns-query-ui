import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DuckLogStore} from '../duck-log-store.mjs';

test('optional maintenance timings preserve legacy order, counts and response', async ()=>{
  const calls=[];
  const mock={
    async deleteBefore(){calls.push('retention'); return {deleted:2};},
    async rows(){calls.push('archive-selection');return [{day:'2026-12-01'},{day:'2026-12-02'}];},
    async archiveDay(){calls.push('archive-days');return 1;},
    connection:{async run(sql){assert.equal(sql,'CHECKPOINT');calls.push('checkpoint');}},
    async status(){calls.push('status');return {active:true};}
  };
  const maintain=(phaseTimings)=>DuckLogStore.prototype.maintain.call(mock,{phaseTimings});
  assert.deepEqual(await maintain(false),{moved:2,deleted:2,active:true});
  const {phaseTimingsMs,...report}=await maintain(true);
  assert.deepEqual(report,{moved:2,deleted:2,active:true});
  assert.deepEqual(Object.keys(phaseTimingsMs),['retention','archive-selection','archive-days','checkpoint','status']);
  assert.ok(Object.values(phaseTimingsMs).every(n=>Number.isFinite(n)&&n>=0));
  assert.deepEqual(calls.slice(0,6),calls.slice(6));
});
