import {Buffer} from 'node:buffer';

// One SQLite reader can execute one chunk. Reserve one of four jobs for logs;
// interleave log and Behavior chunks while both lanes have work.
const maximumJobs = 4;
const maximumWaiters = 8;
const chunkSize = 128;
const maximumDomains = 5000;
const maximumInputBytes = 128 * 1024;
const budgetMs = 8000;
const fail = code => Object.assign(new Error(code), {code});

export function createDqiWorkerQueue(startWorker) {
  const queued = [];
  const jobs = new Map();
  const counts = {peak:0, peakQueued:0, peakInFlight:0, submitted:0, completed:0, expired:0, cancelled:0,
    rejected:0, merged:0, discarded:0, failures:0, starts:0, restarts:0, posts:0};
  let worker, running, retiring, readyTimer, version;
  let workerState = 'idle', lastLane = 'behavior', messageId = 0;

  function finish(job, status, value) {
    if (job.state !== 'queued' && job.state !== 'in-flight') return;
    job.state = status;
    counts[status]++;
    clearTimeout(job.timer);
    const index = queued.indexOf(job);
    if (index !== -1) queued.splice(index, 1);
    // Running tasks keep ownership of the physical slot until ACK or exit.
    if (running?.job !== job) jobs.delete(job.key);
    else if (status !== 'completed') Atomics.store(running.cancel, 0, 1);
    for (const waiter of job.waiters) {
      waiter.cleanup();
      if (status === 'completed') waiter.resolve(value);
      else waiter.reject(value);
    }
    job.waiters.clear();
  }

  function retire(error, failure = false, exited = false) {
    if (retiring) return retiring;
    const current = worker;
    clearTimeout(readyTimer);
    readyTimer = undefined;
    worker = undefined;
    if (failure) counts.failures++;
    workerState = current ? 'stopping' : 'idle';
    for (const job of jobs.values()) finish(job, failure ? 'rejected' : 'cancelled', error);
    if (!current) return Promise.resolve();
    // Keep the physical slot and prevent constructing a replacement reader
    // until the old thread has finished terminating.
    const terminated = exited ? Promise.resolve() : new Promise(resolve => {
      current.once('exit', resolve);
      // A termination error is not an acknowledgement that the thread stopped.
      try { current.terminate().then(resolve, () => {}); } catch {}
    });
    retiring = terminated.then(() => {
      if (running) {
        jobs.delete(running.job.key);
        running = undefined;
      }
      version = undefined;
      retiring = undefined;
      workerState = 'idle';
      pump();
    });
    return retiring;
  }

  function receive(current, message) {
    if (current !== worker) {
      if (Number.isInteger(message.id)) counts.discarded++;
      return;
    }
    if (workerState === 'starting') {
      if (!Object.hasOwn(message, 'ready')) return;
      clearTimeout(readyTimer);
      if (!message.ready || message.classificationId !== version.coreClassificationId) {
        void retire(fail('DQI_UNIFIED_READER_FAILED'), true);
        return;
      }
      workerState = 'ready';
      pump();
      return;
    }
    if (!running || message.id !== running.id) return;
    const {job, length} = running;
    running = undefined;
    if (job.state !== 'in-flight') {
      counts.discarded++;
      jobs.delete(job.key);
    } else if (job.deadline <= Date.now()) {
      counts.discarded++;
      finish(job, 'expired', fail('DQI_UNIFIED_READER_TIMEOUT'));
    } else if (!job.valid()) {
      counts.discarded++;
      finish(job, 'cancelled', fail('DQI_UNIFIED_READER_CHANGED'));
    } else if (message.errorCode || message.cancelled || message.results?.length !== length) {
      finish(job, 'rejected', fail('DQI_UNIFIED_READER_FAILED'));
    } else {
      job.results.push(...message.results);
      job.offset += length;
      if (job.offset === job.names.length) finish(job, 'completed', job.results);
      else {
        job.state = 'queued';
        queued.push(job);
        counts.peakQueued = Math.max(counts.peakQueued, queued.length);
      }
    }
    pump();
  }

  function pump() {
    if (retiring || running) return;
    for (const job of [...queued]) {
      if (job.deadline <= Date.now()) finish(job, 'expired', fail('DQI_UNIFIED_READER_TIMEOUT'));
      else if (!job.valid()) finish(job, 'cancelled', fail('DQI_UNIFIED_READER_CHANGED'));
    }
    if (!queued.length) return;
    if (!worker) {
      version = queued[0].generation;
      try {
        const current = worker = startWorker();
        counts.starts++;
        if (counts.starts > 1) counts.restarts++;
        workerState = 'starting';
        readyTimer = setTimeout(() => {
          if (current === worker) void retire(fail('DQI_UNIFIED_READER_TIMEOUT'), true);
        }, 5000);
        readyTimer.unref?.();
        current.on('message', message => receive(current, message));
        current.on('error', () => {
          if (current === worker) void retire(fail('DQI_UNIFIED_READER_FAILED'), true);
        });
        current.on('exit', () => {
          if (current === worker) void retire(fail('DQI_UNIFIED_READER_EXITED'), true, true);
        });
      } catch {
        void retire(fail('DQI_UNIFIED_READER_FAILED'), true);
      }
      return;
    }
    if (workerState !== 'ready') return;
    const alternate = queued.findIndex(job => job.lane !== lastLane);
    const [job] = queued.splice(alternate < 0 ? 0 : alternate, 1);
    if (job.generation !== version) {
      finish(job, 'cancelled', fail('DQI_UNIFIED_READER_CHANGED'));
      pump();
      return;
    }
    const names = job.names.slice(job.offset, job.offset + chunkSize);
    const cancel = new Int32Array(new SharedArrayBuffer(4));
    const id = ++messageId;
    running = {job, id, length:names.length, cancel};
    job.state = 'in-flight';
    lastLane = job.lane;
    counts.peakInFlight = 1;
    try {
      worker.postMessage({id, names, includeEvidence:job.includeEvidence, cancel});
      counts.posts++;
    } catch {
      void retire(fail('DQI_UNIFIED_READER_FAILED'), true);
    }
  }

  function submit({names, includeEvidence = false, lane, generation, valid, signal, expiresAt = Infinity}) {
    const reject = code => {
      counts.rejected++;
      return Promise.reject(fail(code));
    };
    if (retiring || !valid() || signal?.aborted) return reject('DQI_UNIFIED_READER_CHANGED');
    if (!names.length || names.length > maximumDomains) return reject('DQI_UNIFIED_BATCH_INVALID');
    let bytes = 0;
    for (const name of names) {
      if (typeof name !== 'string' || name.length > 1024) return reject('DQI_UNIFIED_BATCH_INVALID');
      bytes += Buffer.byteLength(name);
      if (bytes > maximumInputBytes) return reject('DQI_UNIFIED_BATCH_INVALID');
    }
    const key = JSON.stringify([lane, includeEvidence, names]);
    let job = jobs.get(key);
    if (job) {
      if (job.generation !== generation || job.waiters.size >= maximumWaiters ||
          (job.state !== 'queued' && job.state !== 'in-flight')) return reject('DQI_UNIFIED_QUEUE_FULL');
      counts.merged++;
    } else {
      if (jobs.size >= maximumJobs || (lane === 'behavior' && [...jobs.values()].filter(j => j.lane === 'behavior').length >= maximumJobs - 1)) {
        return reject('DQI_UNIFIED_QUEUE_FULL');
      }
      const deadline = Math.min(Date.now() + budgetMs, expiresAt);
      job = {key, lane, generation, valid, includeEvidence, names, deadline, state:'queued', offset:0,
        results:[], waiters:new Set()};
      job.timer = setTimeout(() => {
        finish(job, 'expired', fail('DQI_UNIFIED_READER_TIMEOUT'));
        pump();
      }, Math.max(0, deadline - Date.now()));
      job.timer.unref?.();
      jobs.set(key, job);
      queued.push(job);
      counts.peakQueued = Math.max(counts.peakQueued, queued.length);
      counts.submitted++;
      counts.peak = Math.max(counts.peak, jobs.size);
    }
    const promise = new Promise((resolve, rejectWaiter) => {
      const abort = () => {
        job.waiters.delete(waiter);
        waiter.cleanup();
        rejectWaiter(fail('DQI_UNIFIED_READER_CANCELLED'));
        if (!job.waiters.size) finish(job, 'cancelled', fail('DQI_UNIFIED_READER_CANCELLED'));
        pump();
      };
      const waiter = {resolve, reject:rejectWaiter, cleanup:() => signal?.removeEventListener('abort', abort)};
      job.waiters.add(waiter);
      signal?.addEventListener('abort', abort, {once:true});
    });
    pump();
    return promise;
  }

  return {
    submit,
    invalidate() {
      for (const job of jobs.values()) {
        if (!job.valid()) finish(job, 'cancelled', fail('DQI_UNIFIED_READER_CHANGED'));
      }
      pump();
    },
    reset:() => retire(fail('DQI_UNIFIED_READER_CHANGED')),
    status:() => ({...counts, queued:queued.length, inFlight:Number(Boolean(running)), outstanding:jobs.size,
      state:workerState, maximumJobs, maximumWaiters, chunkSize, maximumDomains, maximumInputBytes})
  };
}
