import { parentPort, workerData } from "node:worker_threads";
import { DuckLogStore } from "./duck-log-store.mjs";

const store = new DuckLogStore(workerData);
let queue = Promise.resolve();
let activeBoundedRead = null;
const cancelledReads = new Set();
const boundedReads = new Set();

async function handle(message) {
  const { id, method, args = [], timed } = message;
  const started = performance.now();
  try {
    if (message.boundedRead) {
      if (cancelledReads.has(id) || Date.now() >= message.deadline) throw new Error("Bounded read expired");
      activeBoundedRead = id;
    }
    if (typeof store[method] !== "function" || method.startsWith("_")) throw new Error("日志存储操作不存在");
    const result = await store[method](...args);
    parentPort.postMessage({ id, result, ...(timed ? { timing: {
      queueMs: Math.round(started - message.queuedAt),
      executionMs: Math.round(performance.now() - started),
      ...(method === "dashboardRead" ? { archiveFilesBound: store.dashboardFilesBound,
        archiveFilesAvailable: store.archiveFiles.length, snapshotFilesUsed: store.snapshotFilesUsed || 0 } : {})
    } } : {}) });
  } catch (error) {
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

parentPort.on("message", (message) => {
  if (message.cancelBoundedRead) {
    const id = message.cancelBoundedRead;
    if (activeBoundedRead === id) store.connection.interrupt();
    else if (boundedReads.has(id)) cancelledReads.add(id);
    return;
  }
  if (message.boundedRead) boundedReads.add(message.id);
  if (message.timed) message.queuedAt = performance.now();
  queue = queue.then(() => handle(message), () => handle(message));
});
