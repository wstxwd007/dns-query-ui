// No public/production feature: this controller is closed unless ALL gates pass.
import { timingSafeEqual } from 'node:crypto';
import { realpathSync, existsSync } from 'node:fs';
import path from 'node:path';
import { exportAggregate, isLoopback, probeError } from './dqi-coverage-export.mjs';
export const PROBE_PATH = '/api/internal/dqi-coverage';
const equal = (a, b) => {
  const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
};
export function isolatedStorage(paths) {
  if (paths.every(p => p === ':memory:' || p === '')) return true;
  return paths.every(p => {
    if (!path.isAbsolute(p) || !/^\/tmp\/dqi-isolated-[a-zA-Z0-9_-]+\//.test(p)) return false;
    const normalized = path.resolve(p);
    if (normalized !== p) return false;
    let existing = p;
    while (!existsSync(existing) && existing !== path.dirname(existing)) existing = path.dirname(existing);
    try { return realpathSync(existing) === existing; } catch { return false; }
  });
}
export function accessStatus(request, { enabled, candidate, token, username, password, paths, startedAt }, now = Date.now()) {
  let host;
  try { host = new URL('http://' + request.headers.host).hostname; } catch { return 404; }
  if (!enabled || candidate !== 'isolated-v1' || !isLoopback(request.socket.remoteAddress)
      || !['127.0.0.1','[::1]'].includes(host) || request.method !== 'POST'
      || !username || !password || typeof token !== 'string' || token.length < 32
      || !isolatedStorage(paths) || now - startedAt > 1800000) return 404;
  if (request.headers.origin || request.headers.forwarded
      || Object.keys(request.headers).some(h => h.startsWith('x-forwarded-'))) return 403;
  return equal(request.headers['x-dqi-probe-token'], token) ? 200 : 403;
}
export function createCoverageProbe({ logs, getExclusionFilter, getBusy, paths, username, password,
  enabled = false, candidate = '', token = '', timeoutMs = 10000, cooldownMs = 300000,
  maxDomains = 50000, maxRssBytes = 512 * 1024 * 1024 }) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000
      || !Number.isInteger(cooldownMs) || cooldownMs < 0) throw new Error('Invalid probe budget');
  const gates = { enabled, candidate, token, username, password, paths, startedAt: Date.now() };
  let active = false, lastStarted = -Infinity;
  return {
    // Gate before shared UI auth so disabled/LAN endpoints remain invisible.
    preflight(request) {
      const status = accessStatus(request, gates);
      // Basic authentication itself remains in isUiAuthorized (single source).
      if (status === 404) return 404;
      return null;
    },
    authorize(request) { return accessStatus(request,gates); },
    async run(request, response) {
      const status = accessStatus(request, gates);
      if (status !== 200) throw probeError('DQI_FORBIDDEN', status);
      if (new URL(request.url, 'http://localhost').search || request.headers['transfer-encoding']
          || Number(request.headers['content-length'] || 0) !== 0) throw probeError('DQI_NO_INPUT_ALLOWED', 400);
      if (active) throw probeError('DQI_BUSY', 409);
      if (Date.now() - lastStarted < cooldownMs) throw probeError('DQI_RATE_LIMIT', 429);
      if (getBusy() || logs.pending.size || process.memoryUsage().rss > maxRssBytes) throw probeError('DQI_OVERLOADED', 503);
      active = true; lastStarted = Date.now();
      logs.probeMetrics = { peakPending: 0 };
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      const onClose = () => { if (!response.writableFinished) onAbort(); };
      request.once('aborted', onAbort); response.once('close', onClose);
      const rssBefore = process.memoryUsage().rss;
      let peakPending = logs.pending.size, peakRss = rssBefore;
      const sample = setInterval(() => {
        peakPending = Math.max(peakPending, logs.pending.size);
        peakRss = Math.max(peakRss, process.memoryUsage().rss);
        if (peakRss > maxRssBytes) controller.abort();
      }, 25);
      sample.unref?.();
      try {
        // The filter snapshot is captured once on the existing settings handle.
        const result = await exportAggregate({ logs, exclusionFilter: getExclusionFilter(),
          timeoutMs, maxDomains, signal: controller.signal });
        return { ...result, resources: { worker_pending_peak_sampled: peakPending, worker_pending_peak: logs.probeMetrics.peakPending,
          rss_before: rssBefore, rss_peak_sampled: Math.max(peakRss, process.memoryUsage().rss),
          timeout_ms: timeoutMs, isolated_only: true } };
      } catch (error) {
        const code = error?.code;
        if (code === 'DQI_TIMEOUT') throw probeError(code, 504);
        if (code === 'DQI_BUSY') throw probeError(code, 503);
        if (code === 'DQI_CANCELLED') throw probeError(code, 499);
        if (code?.startsWith('DQI_')) throw error;
        throw probeError('DQI_EXPORT_FAILED', 500);
      } finally {
        clearInterval(sample); request.removeListener('aborted', onAbort); response.removeListener('close', onClose);
        logs.probeMetrics = null;
        active = false; // boundedAll only settles after the Worker has ACKed.
      }
    }
  };
}
