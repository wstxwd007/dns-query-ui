import { parentPort, workerData } from "node:worker_threads";
import { DuckLogStore } from "./duck-log-store.mjs";

const store = new DuckLogStore(workerData);
const foreground = [];
const background = [];
const maintenanceMethods = new Set(["maintenanceSlice", "buildArchiveSnapshots", "prepareLive", "prepareAnnual", "restoreAnnual", "saveAnnual", "close"]);
let draining = false;
let cleaning = false;
let parallelRead = null;
let foregroundStreak = 0;
let activeBoundedRead = null;
const cancelledReads = new Set();
const boundedReads = new Set();

async function handle(message, hotOnly = false) {
  const { id, method, args = [], timed } = message;
  const started = performance.now();
  try {
    if (message.boundedRead) {
      if (cancelledReads.has(id) || Date.now() >= message.deadline) throw new Error("Bounded read expired");
      activeBoundedRead = id;
    }
    if (store.archivePublication && !["maintenanceSlice", "close"].includes(method)) {
      throw new Error("日志归档发布等待恢复");
    }
    if (typeof store[method] !== "function" || method.startsWith("_")) throw new Error("日志存储操作不存在");
    const result = hotOnly ? await store.readHotDuringCleanup(...args) : await store[method](...args);
    parentPort.postMessage({ id, result, ...(timed ? { timing: {
      queueMs: Math.round(started - message.queuedAt),
      executionMs: Math.round(performance.now() - started),
      ...(hotOnly ? { archiveFilesBound: 0, archiveFilesAvailable: store.archiveFiles.length,
        snapshotFilesUsed: 0, parallelCleanup: true } : method === "dashboardRead" ? { liveStage: store.liveStage, annualRestored: !!store.year?.restored, archiveFilesBound: store.dashboardFilesBound,
        archiveFilesAvailable: store.archiveFiles.length, snapshotFilesUsed: store.snapshotFilesUsed || 0 } : {})
    } } : {}) });
  } catch (error) {
    if (hotOnly) {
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

function drain() {
  if (draining) return;
  draining = true;
  setImmediate(async () => {
    try {
      // Give interactive reads and ingest priority, then guarantee progress
      // for the oldest waiting maintenance slice under sustained load.
      const job = background.length && (!foreground.length || foregroundStreak >= 8)
        ? background.shift() : foreground.shift();
      if (!job) return;
      foregroundStreak = maintenanceMethods.has(job.method) ? 0 : foregroundStreak + 1;
      cleaning = job.method === "maintenanceSlice" && !!store.archiveCleanup && !store.archivePublication;
      await handle(job);
    } finally {
      cleaning = false;
      if (parallelRead) await parallelRead;
      draining = false;
      if (foreground.length || background.length) drain();
    }
  });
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
    parallelRead = handle(message, true).finally(() => { parallelRead = null; });
    return;
  }
  (maintenanceMethods.has(message.method) ? background : foreground).push(message);
  drain();
});
