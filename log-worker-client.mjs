import { Worker } from "node:worker_threads";

export class LogWorkerClient {
  constructor(options = {}) {
    this.worker = new Worker(new URL("./log-worker.mjs", import.meta.url), { workerData: options });
    this.nextId = 1;
    this.pending = new Map();
    this.worker.on("message", ({ id, result, error, timing }) => {
      const request = this.pending.get(id);
      if (!request) return;
      this.pending.delete(id);
      request.cleanup?.();
      if (request.abortCode) request.reject(Object.assign(new Error("Bounded read cancelled"), { code: request.abortCode }));
      else if (error) request.reject(Object.assign(new Error(error.message), { stack: error.stack || undefined }));
      else request.resolve(request.timed ? { result, timing } : result);
    });
    const rejectPending = (error) => {
      for (const request of this.pending.values()) { request.cleanup?.(); request.reject(error); }
      this.pending.clear();
    };
    this.worker.on("error", rejectPending);
    this.worker.on("exit", (code) => {
      if (code !== 0) rejectPending(new Error(`日志数据库线程异常退出（${code}）`));
    });
    this.ready = this.call("init");
  }

  observeProbePending() {
    if (this.probeMetrics) this.probeMetrics.peakPending = Math.max(this.probeMetrics.peakPending, this.pending.size);
  }

  call(method, ...args) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.observeProbePending();
      this.worker.postMessage({ id, method, args });
    });
  }

  // Keep the result only on the object created for this HTTP request.
  // The worker executes the entire batch before admitting another writer.
  async annualStage(scope) {
    const {batch, start, end, snapshotPlan} = scope;
    if (!batch.results) {
      batch.results = await this.call("annualDashboard", start, end, snapshotPlan.exclusionFilter,
        batch.stages, batch.ranks, performance.now());
    }
    const stage = batch.results[snapshotPlan.type];
    if (!stage) throw new Error("Missing annual dashboard stage");
    return stage;
  }

  async queryTimed(method, sql, params = [], scope = null) {
    if (method !== "get" && method !== "all" && method !== "behaviorAll") throw new Error("Only read queries can be profiled");
    if (method === "behaviorAll" && scope) throw new Error("Behavior read cannot change the Dashboard view");
    await this.ready;
    if (scope?.batch) return this.annualStage(scope);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, timed: true });
      this.observeProbePending();
      this.worker.postMessage({ id, method: scope ? "dashboardRead" : method,
        args: scope ? [method, sql, params, scope] : [sql, params], timed: true });
    });
  }

  async behaviorAll(sql, params = []) {
    await this.ready;
    return this.call("behaviorAll", sql, params);
  }

  async all(sql, params = [], scope = null, bounded = null) {
    await this.ready;
    if (bounded) {
      if (scope) throw new Error("Bounded read cannot change the Dashboard view");
      return this.boundedAll(sql, params, bounded);
    }
    if (scope?.batch) return (await this.annualStage(scope)).result;
    return scope ? this.call("dashboardRead", "all", sql, params, scope) : this.call("all", sql, params);
  }

  boundedAll(sql, params, { signal, timeoutMs = 10000 } = {}) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw new Error("Invalid bounded read budget");
    if (signal?.aborted) return Promise.reject(Object.assign(new Error("Bounded read cancelled"), { code: "DQI_CANCELLED" }));
    // Admission and dispatch are synchronous after ready: no other request is
    // admitted between the idle check and this postMessage.
    if (this.pending.size) return Promise.reject(Object.assign(new Error("Worker busy"), { code: "DQI_BUSY" }));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const request = { resolve, reject };
      const cancel = (code) => {
        if (request.abortCode || !this.pending.has(id)) return;
        request.abortCode = code;
        this.worker.postMessage({ cancelBoundedRead: id });
        // Keep the pending slot until Worker ACK, including interrupted-query
        // errors. Releasing it early could interrupt an unrelated subsequent job.
      };
      const timer = setTimeout(() => cancel("DQI_TIMEOUT"), timeoutMs);
      timer.unref?.();
      const onAbort = () => cancel("DQI_CANCELLED");
      request.cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); };
      this.pending.set(id, request);
      this.observeProbePending();
      signal?.addEventListener("abort", onAbort, { once: true });
      this.worker.postMessage({ id, method: "all", args: [sql, params], boundedRead: true,
        deadline: Date.now() + timeoutMs });
      if (signal?.aborted) onAbort();
    });
  }

  async get(sql, params = [], scope = null) {
    await this.ready;
    if (scope?.batch) return (await this.annualStage(scope)).result;
    return scope ? this.call("dashboardRead", "get", sql, params, scope) : this.call("get", sql, params);
  }

  async ingest(entries) {
    await this.ready;
    return this.call("ingest", entries);
  }

  async buildArchiveSnapshots(options = {}) {
    await this.ready;
    return this.call("buildArchiveSnapshots", options);
  }

  async status(archiveCutoff = "") {
    await this.ready;
    return this.call("status", archiveCutoff);
  }

  async detail(eventHash, timestamp = "") {
    await this.ready;
    return this.call("detail", eventHash, timestamp);
  }

  async maintain(settings) {
    await this.ready;
    return this.call("maintain", settings);
  }

  async integrityCheck(options = {}) {
    await this.ready;
    return this.call("integrityCheck", options);
  }

  async deleteBefore(cutoff) {
    await this.ready;
    return this.call("deleteBefore", cutoff);
  }

  async clearAll() {
    await this.ready;
    return this.call("clearAll");
  }

  async close({strict = false} = {}) {
    try {
      await this.ready;
      await this.call("close");
    } catch (error) {
      if (strict) throw error;
    } finally {
      await this.worker.terminate();
    }
  }
}
