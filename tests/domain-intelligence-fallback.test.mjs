import test from "node:test";
import assert from "node:assert/strict";
import { describeDomain, describeDomainWithAnswers, extractCnameTargets } from "../domain-intelligence.mjs";

test("extractCnameTargets parses JSON arrays, objects, and semicolon strings", () => {
  assert.deepEqual(
    extractCnameTargets('[{"type":"CNAME","value":"a.alicdn.com."},{"type":"A","value":"1.2.3.4"}]'),
    ["a.alicdn.com"]
  );
  assert.deepEqual(
    extractCnameTargets("CNAME edge.qcloudcdn.com; A 10.0.0.1"),
    ["edge.qcloudcdn.com"]
  );
  assert.deepEqual(extractCnameTargets(""), []);
});

test("describeDomainWithAnswers infers protocol infrastructure and CNAME targets without altering known domains", () => {
  const ptr = describeDomainWithAnswers("1.0.0.10.in-addr.arpa", "");
  assert.equal(ptr.known, true);
  assert.equal(ptr.role, "reverse_dns");
  assert.equal(ptr.category, "network");

  const lan = describeDomainWithAnswers("printer.local", "");
  assert.equal(lan.known, true);
  assert.equal(lan.role, "local_discovery");

  const ntp = describeDomainWithAnswers("ntp1.unknown-isp.example", "");
  assert.equal(ntp.known, true);
  assert.equal(ntp.role, "ntp");
  assert.equal(ntp.source, "protocol");

  // Unknown app domain whose CNAME points to a known catalog service inherits via CNAME.
  const unknownDirect = describeDomain("custom-api.unknown-vendor.example");
  assert.equal(unknownDirect.known, false);
  const viaCname = describeDomainWithAnswers(
    "custom-api.unknown-vendor.example",
    '[{"type":"CNAME","value":"static.gstatic.com"}]'
  );
  assert.equal(viaCname.known, true);
  assert.equal(viaCname.source, "cname");
  assert.equal(viaCname.confidence, "inferred");
  assert.equal(viaCname.cnameTarget, "static.gstatic.com");
  assert.equal(viaCname.category, "cloud");

  // Unknown domain with no CNAME and no protocol pattern stays neutral.
  const neutral = describeDomainWithAnswers("random-host.unknown-vendor.example", '[{"type":"A","value":"93.184.216.34"}]');
  assert.equal(neutral.known, false);
  assert.equal(neutral.source, "unknown");
});

test("createDqiManager.lookupDomains returns empty map safely when disabled", async () => {
  const { createDqiManager } = await import("../dqi-manager.mjs");
  const mgr = createDqiManager({ paths: [] });
  const hits = await mgr.lookupDomains(["example.com", "unknown.test"]);
  assert.equal(hits.size, 0);
  await mgr.close();
});
