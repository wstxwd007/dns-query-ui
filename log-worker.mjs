import { parentPort, workerData } from "node:worker_threads";
import { DuckLogStore } from "./duck-log-store.mjs";

const store = new DuckLogStore(workerData);
const foreground = [];
const background = [];
const maintenanceMethods = new Set(["maintenanceSlice", "buildArchiveSnapshots", "prepareLive", "prepareAnnual", "restoreAnnual", "saveAnnual", "close"]);
const MAX_CONCURRENT_READS = 3;
let exclusiveRunning = false;
let activeReads = 0;
let drainScheduled = false;
let cleaning = false;
let parallelRead = null;
let foregroundStreak = 0;
let activeBoundedRead = null;
const cancelledReads = new Set();
const boundedReads = new Set();

async function handle(message, mode = "normal") {
  const { id, method, args = [], timed } = message;
  const started = performance.now();
  try {
    if (message.boundedRead) {
      if (cancelledReads.has(id) || Date.now() >= message.deadline) throw new Error("Bounded read expired");
      if (mode === "normal") activeBoundedRead = id;
    }
    if (store.archivePublication && !["maintenanceSlice", "close"].includes(method)) {
      throw new Error("日志归档发布等待恢复");
    }
    if (typeof store[method] !== "function" || method.startsWith("_")) throw new Error("日志存储操作不存在");
    let result;
    let concurrentTiming = null;
    if (mode === "hot") {
      result = await store.readHotDuringCleanup(...args);
    } else if (mode === "concurrent") {
      const outcome = await store.concurrentDashboardRead(...args);
      result = outcome.result;
      concurrentTiming = outcome.timingStats;
    } else {
      result = await store[method](...args);
    }
    parentPort.postMessage({ id, result, ...(timed ? { timing: {
      queueMs: Math.round(started - message.queuedAt),
      executionMs: Math.round(performance.now() - started),
      ...(mode === "hot" ? { archiveFilesBound: 0, archiveFilesAvailable: store.archiveFiles.length,
        snapshotFilesUsed: 0, parallelCleanup: true } : mode === "concurrent" ? { ...concurrentTiming, concurrentRead: true } :
        method === "dashboardRead" ? { liveStage: store.liveStage, annualRestored: !!store.year?.restored, archiveFilesBound: store.dashboardFilesBound,
        archiveFilesAvailable: store.archiveFiles.length, snapshotFilesUsed: store.snapshotFilesUsed || 0 } : {})
    } } : {}) });
  } catch (error) {
    if (mode === "hot") {
      // Retry once in FIFO order on the normal connection after cleanup.
      foreground.unshift(message);
      return;
    }
    parentPort.postMessage({
      id,
      error: {
        message: error?.message || "日志存储操作失败",
        stack: process.env.NODE_ENV === "test" ? error?.stack : ""
      }
    });
  } finally {
    if (activeBoundedRead === id) activeBoundedRead = null;
    cancelledReads.delete(id);
    boundedReads.delete(id);
  }
}

function peekNextJob() {
  if (background.length && (!foreground.length || foregroundStreak >= 8)) {
    return { queue: background, job: background[0] };
  }
  if (foreground.length) return { queue: foreground, job: foreground[0] };
  return null;
}

function scheduleDrain() {
  if (drainScheduled) return;
  drainScheduled = true;
  setImmediate(drain);
}

function drain() {
  drainScheduled = false;
  if (exclusiveRunning) return;
  while (activeReads < MAX_CONCURRENT_READS) {
    const next = peekNextJob();
    if (!next) return;
    const { queue, job } = next;
    const isConcurrentRead = !maintenanceMethods.has(job.method) && store.canRunConcurrentRead(job.method, job.args);
    if (isConcurrentRead) {
      queue.shift();
      foregroundStreak += 1;
      activeReads += 1;
      handle(job, "concurrent").finally(() => {
        activeReads -= 1;
        scheduleDrain();
      });
      continue;
    }
    // Exclusive job at the head: wait for in-flight concurrent reads to finish
    // before running, and stop dispatching new reads so writers never starve.
    if (activeReads > 0) return;
    queue.shift();
    foregroundStreak = maintenanceMethods.has(job.method) ? 0 : foregroundStreak + 1;
    exclusiveRunning = true;
    cleaning = job.method === "maintenanceSlice" && !!store.archiveCleanup && !store.archivePublication;
    handle(job, "normal").finally(async () => {
      cleaning = false;
      if (parallelRead) await parallelRead;
      exclusiveRunning = false;
      scheduleDrain();
    });
    return;
  }
}

parentPort.on("message", (message) => {
  if (message.cancelBoundedRead) {
    const id = message.cancelBoundedRead;
    if (activeBoundedRead === id) store.connection.interrupt();
    else if (boundedReads.has(id)) cancelledReads.add(id);
    return;
  }
  if (message.boundedRead) boundedReads.add(message.id);
  if (message.timed) message.queuedAt = performance.now();
  // Only overlap a disjoint hot read with a cleanup batch. No overtaking
  // pending writes, shutdown, or another read. Join before the next job.
  if (cleaning && !parallelRead && !foreground.length && !background.length &&
      message.method === "dashboardRead" && store.canReadHotDuringCleanup(message.args[3]) &&
      !store.preferLiveDuringCleanup(message.args[3])) {
    parallelRead = handle(message, "hot").finally(() => { parallelRead = null; });
    return;
  }
  (maintenanceMethods.has(message.method) ? background : foreground).push(message);
  scheduleDrain();
});
