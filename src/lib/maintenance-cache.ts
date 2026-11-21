import { api } from "./api";

type CacheEntry<T> = {
  value?: T;
  fetchedAt: number;
  pending?: Promise<T>;
  generation: number;
};

const FRESH_FOR = 55_000;
const HISTORY_LIMIT = 5;
const currentEntry: CacheEntry<any> = { fetchedAt: 0, generation: 0 };
const historyEntries = new Map<string, CacheEntry<any>>();

const isFresh = (entry?: CacheEntry<any>) => Boolean(entry?.value) && Date.now() - Number(entry?.fetchedAt || 0) < FRESH_FOR;

function historyEntry(range: string) {
  let entry = historyEntries.get(range);
  if (!entry) {
    entry = { fetchedAt: 0, generation: 0 };
    historyEntries.set(range, entry);
  } else {
    historyEntries.delete(range);
    historyEntries.set(range, entry);
  }
  while (historyEntries.size > HISTORY_LIMIT) historyEntries.delete(historyEntries.keys().next().value!);
  return entry;
}

async function readThrough<T>(entry: CacheEntry<T>, url: string, force = false, signal?: AbortSignal) {
  if (!force && isFresh(entry)) return entry.value as T;
  if (!force && entry.pending) return entry.pending;
  const generation = ++entry.generation;
  const request = api<T>(url, undefined, signal).then((value) => {
    if (generation === entry.generation) {
      entry.value = value;
      entry.fetchedAt = Date.now();
    }
    return value;
  }).finally(() => {
    if (entry.pending === request) entry.pending = undefined;
  });
  entry.pending = request;
  return request;
}

export function maintenanceSnapshot(range: string) {
  const history = historyEntries.get(range);
  return {
    current: currentEntry.value,
    history: history?.value,
    currentFresh: isFresh(currentEntry),
    historyFresh: isFresh(history),
    currentFetchedAt: currentEntry.fetchedAt,
    historyFetchedAt: history?.fetchedAt || 0
  };
}

export function fetchMaintenanceCurrent(options: { force?: boolean; signal?: AbortSignal } = {}) {
  return readThrough<any>(currentEntry, "/api/maintenance/current", Boolean(options.force), options.signal);
}

export function fetchMaintenanceHistory(range: string, options: { force?: boolean; signal?: AbortSignal } = {}) {
  return readThrough<any>(historyEntry(range), `/api/maintenance/history?range=${encodeURIComponent(range)}`, Boolean(options.force), options.signal);
}

export async function preloadMaintenance(range: string, includeHistory = true) {
  const requests: Promise<unknown>[] = [fetchMaintenanceCurrent()];
  if (includeHistory) requests.push(fetchMaintenanceHistory(range));
  await Promise.allSettled(requests);
}
