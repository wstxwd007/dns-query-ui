import test from "node:test";
import assert from "node:assert/strict";
import { promoteBehaviorDqiDisplay, describeDqiService } from "../dqi-behavior-display.mjs";
import { mergeLearningRows, pruneLearningState, evaluateLearningEntries } from "../domain-learning.mjs";

test("describeDqiService maps Chinese/English aliases and infrastructure/ads buckets", () => {
  const bili = describeDqiService({ status: "resolved", primaryService: "Bilibili", primaryCategory: "video", purpose: "unknown" });
  assert.equal(bili.bucket, "online");
  assert.equal(bili.service, "哔哩哔哩");
  assert.equal(bili.serviceId, "bilibili");
  assert.equal(bili.infrastructure, false);

  const cloud = describeDqiService({ status: "resolved", primaryService: "Tencent Cloud", primaryCategory: "technology-provider", entityType: "provider", purpose: "cdn" });
  assert.equal(cloud.bucket, "infrastructure");
  assert.equal(cloud.service, "腾讯云");
  assert.equal(cloud.infrastructure, true);

  const ads = describeDqiService({ status: "resolved", primaryService: "Example Tracker", primaryCategory: "analytics", purpose: "telemetry" });
  assert.equal(ads.bucket, "adsTracking");
  assert.equal(ads.infrastructure, true);

  const custom = describeDqiService({ status: "resolved", primaryService: "SomeNewService", primaryCategory: "general", purpose: "unknown" });
  assert.equal(custom.bucket, "online");
  assert.equal(custom.service, "SomeNewService");
  assert.equal(custom.serviceId, "dqi:somenewservice");
});

test("promoteBehaviorDqiDisplay promotes resolved unknown samples, merges matching services, and preserves security/scoring invariants", () => {
  const payload = {
    summary: { totalClients: 1, high: 0 },
    range: { key: "24h" },
    performance: { queryCount: 3 },
    dqiOverlay: { enabled: true, status: "ok", enrichedDomains: 5 },
    coverage: {
      actual: 100,
      confirmedActual: 20,
      learnedActual: 10,
      explainableActual: 30,
      actualCoverage: 0.3,
      confirmedActualCoverage: 0.2,
      learnedActualCoverage: 0.1
    },
    clients: [
      {
        clientIp: "10.0.0.50",
        status: "observe",
        score: 18,
        scoreBreakdown: { newDomains: 5 },
        guardianEnabled: true,
        guardian: { attention: false, actualRiskRequests: 0 },
        current: { total: 120, actual: 100, blocked: 20 },
        baseline: { expectedActualQueries: 90 },
        changes: { volumeRatio: 1.1 },
        dqiOverlay: { enabled: true, status: "ok" },
        services: [],
        serviceGroups: {
          online: [
            {
              serviceId: "bilibili",
              service: "哔哩哔哩",
              known: true,
              source: "builtin",
              infrastructure: false,
              count: 20,
              actual: 20,
              blocked: 0,
              domains: 1,
              newDomains: 0,
              samples: [{ domain: "www.bilibili.com", count: 20, actual: 20, blocked: 0 }]
            }
          ],
          infrastructure: [],
          adsTracking: [],
          policyBlocked: [
            { serviceId: "blocked.test", service: "blocked.test", known: false, count: 20, actual: 0, blocked: 20, domains: 1, samples: [{ domain: "blocked.test", count: 20, actual: 0, blocked: 20 }] }
          ],
          unknown: [
            {
              serviceId: "unknown",
              service: "未知服务",
              known: false,
              source: "unknown",
              infrastructure: false,
              count: 60,
              actual: 60,
              blocked: 0,
              domains: 4,
              newDomains: 1,
              samples: [
                { domain: "extra.bilivideo.cn", count: 15, actual: 15, blocked: 0, isNew: true, dqi: { status: "resolved", primaryService: "Bilibili", primaryCategory: "video", purpose: "unknown" } },
                { domain: "edge.newapp.example", count: 12, actual: 12, blocked: 0, dqi: { status: "resolved", primaryService: "NewApp", primaryCategory: "general", purpose: "unknown" } },
                { domain: "cdn.somecloud.example", count: 10, actual: 10, blocked: 0, dqi: { status: "resolved", primaryService: "SomeCloud", primaryCategory: "cloud", purpose: "cdn" } },
                { domain: "mixed.example", count: 8, actual: 8, blocked: 0, dqi: { status: "ambiguous", primaryService: null } },
                { domain: "unseen.example", count: 5, actual: 5, blocked: 0, dqi: { status: "unmatched", primaryService: null } }
              ]
            }
          ]
        },
        newDomains: [
          { domain: "extra.bilivideo.cn", count: 15, actual: 15, blocked: 0, known: false, dqi: { status: "resolved", primaryService: "Bilibili", primaryCategory: "video", purpose: "unknown" } },
          { domain: "unseen.example", count: 5, actual: 5, blocked: 0, known: false, dqi: { status: "unmatched", primaryService: null } }
        ],
        newDomainSummary: { displayed: 2, known: 0, knownServiceCount: 0, infrastructure: 0, adsTracking: 0, unknown: 2, blockedOnly: 0 }
      }
    ]
  };

  const snapshot = structuredClone(payload);
  const out = promoteBehaviorDqiDisplay(payload);

  // Original input untouched
  assert.deepEqual(payload, snapshot);

  // Security, scoring, and baseline fields completely preserved
  const c = out.clients[0];
  assert.equal(c.score, 18);
  assert.deepEqual(c.scoreBreakdown, snapshot.clients[0].scoreBreakdown);
  assert.equal(c.status, "observe");
  assert.deepEqual(c.guardian, snapshot.clients[0].guardian);
  assert.equal(c.guardianEnabled, true);
  assert.deepEqual(c.current, snapshot.clients[0].current);
  assert.deepEqual(c.baseline, snapshot.clients[0].baseline);
  assert.deepEqual(c.changes, snapshot.clients[0].changes);
  assert.deepEqual(c.dqiOverlay, snapshot.clients[0].dqiOverlay);
  assert.deepEqual(out.dqiOverlay, snapshot.dqiOverlay);
  assert.deepEqual(out.summary, snapshot.summary);

  // Bilibili merged, NewApp promoted to online, SomeCloud promoted to infrastructure
  const bili = c.serviceGroups.online.find((s) => s.serviceId === "bilibili");
  assert.equal(bili.actual, 35);
  assert.equal(bili.domains, 2);
  const newApp = c.serviceGroups.online.find((s) => s.service === "NewApp");
  assert.equal(newApp.source, "dqi_candidate");
  assert.equal(newApp.candidateOnly, true);
  assert.equal(newApp.actual, 12);
  const someCloud = c.serviceGroups.infrastructure.find((s) => s.service === "SomeCloud");
  assert.equal(someCloud.source, "dqi_candidate");
  assert.equal(someCloud.infrastructure, true);
  assert.equal(someCloud.actual, 10);

  // Remaining unknown deducted accurately (60 - 15 - 12 - 10 = 23) and ambiguous/unmatched stay
  assert.equal(c.serviceGroups.unknown.length, 1);
  assert.equal(c.serviceGroups.unknown[0].actual, 23);
  assert.deepEqual(c.serviceGroups.unknown[0].samples.map((s) => s.domain), ["mixed.example", "unseen.example"]);

  // Coverage updated cleanly
  assert.equal(out.coverage.builtinActualCoverage, 0.3);
  assert.equal(out.coverage.dqiCandidateActual, 37);
  assert.equal(out.coverage.explainableActual, 67);
  assert.equal(out.coverage.actualCoverage, 0.67);
  assert.equal(out.coverage.dqiCandidateCoverage, 0.37);

  // newDomains promoted and summarized
  assert.equal(c.newDomains[0].known, true);
  assert.equal(c.newDomains[0].source, "dqi_candidate");
  assert.equal(c.newDomains[1].known, false);
  assert.equal(c.newDomainSummary.known, 1);
  assert.equal(c.newDomainSummary.unknown, 1);
});

test("promoteBehaviorDqiDisplay no-ops when dqiOverlay is not ok", () => {
  const input = { clients: [{ serviceGroups: { unknown: [] } }], dqiOverlay: { status: "unavailable" } };
  assert.equal(promoteBehaviorDqiDisplay(input), input);
  const empty = { clients: [] };
  assert.equal(promoteBehaviorDqiDisplay(empty), empty);
});

test("domain-learning skips and prunes domains already covered by external DQI", () => {
  const now = new Date("2026-12-29T12:00:00.000Z");
  const covered = (domain) => domain === "dqi-covered.example" || domain.endsWith(".dqi-covered.example");
  const rows = [
    { client_ip: "10.0.0.1", qname: "www.bilibili.com", day: "2026-12-29", time_bucket: "100", count: 10 },
    { client_ip: "10.0.0.1", qname: "api.dqi-covered.example", day: "2026-12-29", time_bucket: "100", count: 50 },
    { client_ip: "10.0.0.1", qname: "app.longtail-private.example", day: "2026-12-29", time_bucket: "100", count: 12 }
  ];
  const initial = {
    schemaVersion: 1,
    observations: {
      "dqi-covered.example": {
        days: { "2026-12-28": { actual: 99, buckets: 3, clients: ["10.0.0.1"], associations: { bilibili: 3 } } }
      }
    },
    entries: []
  };
  const merged = mergeLearningRows(initial, rows, now, { isExternallyCovered: covered });
  assert.equal("dqi-covered.example" in merged.observations, false);
  assert.equal("longtail-private.example" in merged.observations, true);

  const pruned = pruneLearningState(initial, now, { isExternallyCovered: covered });
  assert.deepEqual(Object.keys(pruned.observations), []);

  const entries = evaluateLearningEntries(initial, now, { isExternallyCovered: covered });
  assert.deepEqual(entries, []);
});
