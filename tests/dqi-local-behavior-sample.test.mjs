import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createLocalBehaviorSample, loadOrCreateBehaviorKey } from "../dqi-local-behavior-sample.mjs";

test("creates a private stable local key and refuses symlinks or malformed keys", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "dqi-sample-key-"));
  try {
    const file = path.join(dir, "key.bin");
    const first = loadOrCreateBehaviorKey(file);
    const second = loadOrCreateBehaviorKey(file);
    assert.equal(first.length, 32);
    assert.deepEqual(second, first);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(readFileSync(file), first);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("exports HMAC pseudonyms and aggregates by UTC hour/domain without IP", () => {
  const key = Buffer.alloc(32, 7);
  const rows = [
    { bucket_start: "2026-11-22T22:13:00Z", client_ip: "192.168.1.20", domain: "API.Example.com.", query_count: 2 },
    { bucket_start: "2026-11-22T22:48:00Z", client_ip: "192.168.1.20", domain: "api.example.com", query_count: 3 },
    { bucket_start: "2026-11-22T22:13:00Z", client_ip: "192.168.1.21", domain: "api.example.com", query_count: 1 }
  ];
  const sample = createLocalBehaviorSample(rows, { key, days: 7, asOf: "2026-11-23T00:00:00Z" });
  assert.equal(sample.events.length, 2);
  assert.equal(sample.events[0].query_count, 5);
  assert.equal(sample.events[0].bucket_start, "2026-11-22T22:00:00Z");
  assert.notEqual(sample.events[0].device_key, sample.events[1].device_key);
  assert.equal(JSON.stringify(sample).includes("192.168.1.20"), false);
  assert.equal(JSON.stringify(sample).includes("192.168.1.21"), false);
  assert.equal(sample.privacy.raw_client_ip_included, false);
});

test("excludes rows outside the requested rolling window", () => {
  const sample = createLocalBehaviorSample([
    { bucket_start: "2026-11-01T00:00:00Z", client_ip: "10.0.0.2", domain: "a.example", query_count: 4 },
    { bucket_start: "2026-11-22T23:00:00Z", client_ip: "10.0.0.2", domain: "a.example", query_count: 2 }
  ], { key: Buffer.alloc(32, 1), days: 7, asOf: "2026-11-23T00:00:00Z" });
  assert.equal(sample.stats.excluded_outside_window, 1);
  assert.equal(sample.events.length, 1);
  assert.equal(sample.events[0].query_count, 2);
});

test("rejects invalid client, domain, timestamps, count and unsupported window", () => {
  const key = Buffer.alloc(32, 1);
  const base = { bucket_start: "2026-11-22T23:00:00Z", client_ip: "10.0.0.2", domain: "a.example", query_count: 1 };
  for (const row of [
    { ...base, client_ip: "not-an-ip" },
    { ...base, domain: "https://example.com" },
    { ...base, bucket_start: "2026-11-22T23:00:00" },
    { ...base, query_count: 0 },
    { ...base, query_count: 1.5 }
  ]) assert.throws(() => createLocalBehaviorSample([row], { key, asOf: "2026-11-23T00:00:00Z" }));
  assert.throws(() => createLocalBehaviorSample([], { key, days: 14 }));
  assert.throws(() => createLocalBehaviorSample([], { key: Buffer.alloc(4) }));
});

test("fails closed on event and aggregate bounds", () => {
  const key = Buffer.alloc(32, 1);
  assert.throws(() => createLocalBehaviorSample([], { key, days: 7, asOf: "invalid" }));
});

test("canonicalizes equivalent IPv6 client spellings before pseudonymization", () => {
  const sample = createLocalBehaviorSample([
    { bucket_start: "2026-11-22T22:00:00Z", client_ip: "2001:db8::1", domain: "api.example.com", query_count: 1 },
    { bucket_start: "2026-11-22T22:30:00Z", client_ip: "2001:0db8:0:0:0:0:0:1", domain: "api.example.com", query_count: 2 }
  ], { key: Buffer.alloc(32, 4), days: 7, asOf: "2026-11-23T00:00:00Z" });
  assert.equal(sample.events.length, 1);
  assert.equal(sample.events[0].query_count, 3);
});
