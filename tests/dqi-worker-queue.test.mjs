import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';
import {Worker} from 'node:worker_threads';
import {createDqiWorkerQueue} from '../dqi-worker-queue.mjs';

class ControlledWorker extends EventEmitter {
  posts = [];
  outstanding = null;
  terminate() {
    return new Promise(resolve => this.once('exit', resolve));
  }
  postMessage(message) {
    assert.equal(this.outstanding, null, 'transport mailbox already occupied');
    this.outstanding = message;
    this.posts.push(message);
  }
  get cancelFlag() { return Atomics.load(this.outstanding.cancel, 0); }
  ready() { this.emit('message', {ready:true, classificationId:'core'}); }
  finish(overrides = {}) {
    const old = this.outstanding;
    assert.ok(old);
    this.outstanding = null;
    this.emit('message', {id:old.id, results:old.names, ...overrides});
  }
  exit() { this.outstanding = null; this.emit('exit', 1); }
}

function lab() {
  const workers = [];
  const generation = {coreClassificationId:'core'};
  const queue = createDqiWorkerQueue(() => {
    const worker = new ControlledWorker();
    workers.push(worker);
    return worker;
  });
  const submit = (name, extra = {}) => queue.submit({
    names:[name], lane:'behavior', generation, valid:() => true, ...extra
  });
  return {workers, queue, submit, generation};
}

test('one physical slot, reserved log admission, bounded burst and duplicate waiters', async () => {
  const {workers,queue,submit} = lab();
  const first = submit('long', {names:Array.from({length:340},(_,i)=>'name-'+i)});
  const two = submit('second');
  const three = submit('third');
  const [worker] = workers;
  worker.ready();
  const client = submit('log', {lane:'log',includeEvidence:true});
  const copies = Array.from({length:7},()=>submit('log',{lane:'log',includeEvidence:true}));
  await assert.rejects(submit('log',{lane:'log',includeEvidence:true}),{code:'DQI_UNIFIED_QUEUE_FULL'});
  const burst = await Promise.allSettled(Array.from({length:1500},(_,i)=>submit('burst-'+i)));
  assert.ok(burst.every(entry=>entry.status==='rejected'&&entry.reason.code==='DQI_UNIFIED_QUEUE_FULL'));
  assert.equal(queue.status().queued,3);
  assert.equal(queue.status().outstanding,4);
  assert.equal(worker.outstanding.names.length,128);
  worker.finish();
  assert.deepEqual(worker.outstanding.names,['log']);
  worker.finish();
  for (let i=0;i<4;i++) worker.finish();
  assert.equal((await first).length,340);
  assert.deepEqual(await two,['second']);
  assert.deepEqual(await three,['third']);
  assert.deepEqual(await client,['log']);
  assert.deepEqual(await Promise.all(copies),Array.from({length:7},()=>['log']));
  assert.deepEqual([queue.status().outstanding,queue.status().peak,queue.status().peakInFlight,queue.status().merged],[0,4,1,7]);
  await assert.rejects(submit('big',{names:Array.from({length:300},()=> 'x'.repeat(1024))}),{code:'DQI_UNIFIED_BATCH_INVALID'});
  worker.exit();
});

test('expired and individually cancelled calls retain actual capacity until acknowledgement', async () => {
  const {workers,queue,submit} = lab();
  const cancel = new AbortController();
  const inflight = submit('slow',{lane:'log',signal:cancel.signal,expiresAt:Date.now()+35});
  void inflight.catch(()=>{});
  const waiting = submit('next');
  const stale = submit('stale',{lane:'log',expiresAt:Date.now()+35});
  void stale.catch(()=>{});
  const [worker] = workers;
  worker.ready();
  assert.deepEqual(worker.outstanding.names,['slow']);
  await delay(65);
  await assert.rejects(inflight,{code:'DQI_UNIFIED_READER_TIMEOUT'});
  await assert.rejects(stale,{code:'DQI_UNIFIED_READER_TIMEOUT'});
  cancel.abort(); // already timed out; one terminal transition
  for(let i=0;i<40;i++){
    const late=submit('another-'+i,{expiresAt:Date.now()+4});
    if(i===0)void late.catch(()=>{});
    if(i===0)await delay(15);
    else {void late.catch(()=>{}); await delay(5);}
    await assert.rejects(late,{code:'DQI_UNIFIED_READER_TIMEOUT'});
  }
  assert.equal(worker.posts.length,1);
  assert.equal(worker.cancelFlag,1);
  assert.equal(queue.status().inFlight,1);
  assert.equal(queue.status().outstanding,2);
  worker.finish({cancelled:true});
  assert.deepEqual(worker.outstanding.names,['next']);
  worker.finish();
  assert.deepEqual(await waiting,['next']);
  assert.equal(queue.status().outstanding,0);
  assert.equal(queue.status().expired,42);
  assert.equal(queue.status().discarded,1);
  worker.exit();
});

test('coalesced cancellation, generation reset, late completion and worker recovery', async () => {
  const {workers,queue,submit,generation} = lab();
  const control = new AbortController();
  const detached = submit('same',{signal:control.signal});
  const remaining = submit('same');
  const [old] = workers;
  old.ready();
  const oldMessage=old.outstanding.id;
  control.abort();
  await assert.rejects(detached,{code:'DQI_UNIFIED_READER_CANCELLED'});
  assert.equal(old.cancelFlag,0);
  const queued = submit('old-queued');
  const resetting = queue.reset();
  await assert.rejects(remaining,{code:'DQI_UNIFIED_READER_CHANGED'});
  await assert.rejects(queued,{code:'DQI_UNIFIED_READER_CHANGED'});
  assert.equal(queue.status().inFlight,1);
  await assert.rejects(submit('early'),{code:'DQI_UNIFIED_READER_CHANGED'});
  old.emit('message',{id:oldMessage,results:['old']});
  assert.equal(queue.status().inFlight,1);
  old.exit();
  await resetting;
  const freshGeneration={...generation};
  const next=submit('new',{generation:freshGeneration});
  const fresh = workers[1];
  fresh.ready();
  old.emit('message',{id:fresh.outstanding.id,results:['bad']});
  fresh.finish();
  assert.deepEqual(await next,['new']);
  const crashing=submit('crashes',{generation:{...generation}}); // invalid generation on current reader
  await assert.rejects(crashing,{code:'DQI_UNIFIED_READER_CHANGED'});
  assert.equal(fresh.posts.length,1);
  const crashingJob=submit('running',{generation:freshGeneration});
  const queuedAtFailure=submit('queued-at-failure',{generation:freshGeneration});
  fresh.emit('error',new Error('controlled worker error'));
  await assert.rejects(crashingJob,{code:'DQI_UNIFIED_READER_FAILED'});
  await assert.rejects(queuedAtFailure,{code:'DQI_UNIFIED_READER_FAILED'});
  assert.equal(queue.status().inFlight,1);
  assert.equal(queue.status().state,'stopping');
  fresh.exit();
  await new Promise(resolve=>setImmediate(resolve));
  const recovery=submit('recover');
  workers[2].ready();workers[2].finish();
  assert.deepEqual(await recovery,['recover']);
  assert.equal(queue.status().outstanding,0);
  assert.equal(queue.status().restarts,2);
  workers[2].exit();
});


test('actual worker mailbox and memory stay bounded during sustained mixed-lane saturation', async t => {
  const generation={coreClassificationId:'stress'};
  const worker=new Worker(
    "const {parentPort}=require('node:worker_threads');" +
    "parentPort.postMessage({ready:true,classificationId:'stress'});" +
    "parentPort.on('message',({id,names,cancel})=>setTimeout(()=>{" +
    "parentPort.postMessage(Atomics.load(cancel,0)?{id,cancelled:true}:{id,results:names})},15));",
    {eval:true,resourceLimits:{maxOldGenerationSizeMb:64}});
  const queue=createDqiWorkerQueue(()=>worker);
  const capacity=queue.status();
  const rssBefore=process.memoryUsage().rss;
  let rssPeak=rssBefore;
  let requests=0;
  const names=key=>Array.from({length:128},(_,i)=>'synthetic-'+key+'-'+i+'.invalid');
  try {
    for(let wave=0;wave<40;wave++){
      for(let i=0;i<48;i++){
        const lane=i%4?'behavior':'log';
        const key=i<24?lane:'unique-'+wave+'-'+i;
        const task=queue.submit({names:names(key),lane,generation,valid:()=>true});
        void task.catch(error=>{assert.equal(error.code,'DQI_UNIFIED_QUEUE_FULL');});
        requests++;
      }
      const snapshot=queue.status();
      assert.ok(snapshot.outstanding<=capacity.maximumJobs);
      assert.ok(snapshot.inFlight<=1);
      rssPeak=Math.max(rssPeak,process.memoryUsage().rss);
      await delay(4);
    }
    for(let i=0;i<80&&queue.status().outstanding;i++)await delay(5);
    const status=queue.status();
    assert.equal(status.outstanding,0);
    assert.equal(status.peak,4);
    assert.equal(status.peakInFlight,1);
    assert.ok(status.rejected>0&&status.merged>0&&status.completed>0);
    assert.ok(rssPeak-rssBefore<96*1024*1024);
    t.diagnostic(JSON.stringify({requests,rssBefore,rssPeak,...status}));
  }finally{
    await queue.reset();
  }
});
