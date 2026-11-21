import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_BEHAVIOR_SETTINGS,
  behaviorAnalysis,
  normalizeBehaviorSettings
} from "../behavior-analytics.mjs";
import { describeDomain, isRiskCategory, registrableDomain } from "../domain-intelligence.mjs";

test("domain intelligence keeps unknown domains neutral and produces readable local service labels", () => {
  assert.equal(registrableDomain("api.example.com.cn"), "example.com.cn");
  assert.deepEqual(
    Object.fromEntries(Object.entries(describeDomain("v5-dy-o-abtest.zjcdn.com")).filter(([key]) => ["category", "categoryLabel"].includes(key))),
    { category: "general", categoryLabel: "常规服务" }
  );
  assert.equal(describeDomain("api.amemv.com").service, "抖音");
  assert.equal(describeDomain("www.netflix.com").categoryLabel, "视频");
  assert.equal(describeDomain("news.qq.com").category, "general");
  assert.equal(describeDomain("qzone.qq.com").category, "social");
  assert.equal(describeDomain("mail.163.com").category, "general");
  assert.equal(describeDomain("game.163.com").category, "game");
  assert.equal(describeDomain("img.qpic.cn").category, "general");
  assert.equal(describeDomain("wx.qlogo.cn").category, "general");
  assert.equal(describeDomain("cdn.sinaimg.cn").category, "general");
  assert.equal(describeDomain("img.alicdn.com").category, "cloud");
  assert.equal(describeDomain("static.jdcloud.com").category, "cloud");
  assert.equal(describeDomain("p3-sign.byteimg.com").category, "general");
  assert.equal(describeDomain("p3-sign.byteimg.com").infrastructure, true);
  assert.equal(describeDomain("img.qpic.cn").infrastructure, true);
  assert.equal(describeDomain("cdn.sinaimg.cn").infrastructure, true);
  assert.equal(describeDomain("img.alicdn.com").infrastructure, true);
  assert.equal(describeDomain("api.mypikpak.com").infrastructure, false);
  assert.equal(describeDomain("api.bytedance.com").category, "general");
  assert.equal(describeDomain("api.snssdk.com").category, "general");
  assert.equal(describeDomain("www.toutiao.com").category, "general");
  assert.equal(describeDomain("tc.qq.com").category, "general");
  assert.equal(describeDomain("track.example.test", { fraud: "*.example.test" }).category, "fraud");
  assert.equal(describeDomain("track.example.test", { fraud: "*.example.test" }).source, "custom");
  assert.equal(registrableDomain("1.0.0.127.in-addr.arpa"), "in-addr.arpa");
  assert.equal(registrableDomain("b.a.ip6.arpa"), "ip6.arpa");
  const reverseDns = describeDomain("1.0.0.127.in-addr.arpa", { fraud: "*.in-addr.arpa" });
  assert.equal(reverseDns.service, "反向 DNS 查询");
  assert.equal(reverseDns.role, "reverse_dns");
  assert.equal(reverseDns.category, "network");
  assert.equal(reverseDns.infrastructure, true);
  assert.equal(isRiskCategory(reverseDns.category), false);
  assert.equal(describeDomain("time.apple.com").service, "网络时间同步");
  assert.equal(describeDomain("printer.local").infrastructure, true);
  assert.equal(describeDomain("www.linksyssmartwifi.com").service, "Linksys Smart WiFi");
  assert.equal(describeDomain("www.linksyssmartwifi.com").infrastructure, false);
  const linksysUpdate = describeDomain("update1.linksys.com");
  assert.equal(linksysUpdate.source, "builtin");
  assert.equal(linksysUpdate.vendor, "Linksys");
  assert.equal(linksysUpdate.service, "Linksys 固件更新");
  assert.equal(linksysUpdate.role, "system_update");
  assert.equal(linksysUpdate.infrastructure, true);
  assert.equal(describeDomain("www.linksys.com").source, "unknown");
  for (const hostname of ["sdk.open.talk.getui.net", "sdk.open.talk.gepush.com"]) {
    const push = describeDomain(hostname);
    assert.equal(push.source, "builtin");
    assert.equal(push.confidence, "confirmed");
    assert.equal(push.vendor, "个推");
    assert.equal(push.service, "个推消息推送");
    assert.equal(push.category, "device");
    assert.equal(push.role, "push");
    assert.equal(push.infrastructure, true);
  }
  assert.equal(describeDomain("www.getui.net").source, "unknown");
  assert.equal(describeDomain("www.gepush.com").source, "unknown");
  for (const hostname of [
    "download.windowsupdate.com",
    "fe2.update.microsoft.com",
    "fe3.delivery.mp.microsoft.com"
  ]) {
    const update = describeDomain(hostname);
    assert.equal(update.source, "builtin");
    assert.equal(update.service, "Windows 系统更新");
    assert.equal(update.category, "device");
    assert.equal(update.role, "system_update");
    assert.equal(update.infrastructure, true);
  }
  for (const hostname of [
    "appldnld.apple.com",
    "configuration.apple.com",
    "gdmf.apple.com",
    "gg.apple.com",
    "gs.apple.com",
    "ig.apple.com",
    "updates-http.cdn-apple.com",
    "updates.cdn-apple.com"
  ]) {
    const update = describeDomain(hostname);
    assert.equal(update.source, "builtin");
    assert.equal(update.service, "Apple 系统更新");
    assert.equal(update.category, "device");
    assert.equal(update.role, "system_update");
    assert.equal(update.infrastructure, true);
  }
  assert.notEqual(describeDomain("www.microsoft.com").service, "Windows 系统更新");
  assert.notEqual(describeDomain("www.apple.com").service, "Apple 系统更新");
  assert.notEqual(describeDomain("support.linksys.com").service, "Linksys 固件更新");
  assert.equal(describeDomain("unseen.example").known, false);
  assert.equal(describeDomain("unseen.example").source, "unknown");
  assert.equal(isRiskCategory("fraud"), true);
  assert.equal(isRiskCategory("video"), false);
  assert.equal(isRiskCategory(describeDomain("unseen.example").category), false);
});

test("behavior settings are bounded and guardian categories are explicit", () => {
  const settings = normalizeBehaviorSettings({
    currentWindowHours: 999,
    baselineDays: 2,
    minimumQueries: 1,
    cacheSeconds: 2,
    guardian: {
      allowedStart: "5:30",
      allowedEnd: "25:00",
      watchedCategories: ["video", "unknown", "video"],
      customRules: { fraud: ["bad.example"], unknown: "ignored.example" }
    }
  });
  assert.equal(settings.currentWindowHours, 168);
  assert.equal(settings.baselineDays, 7);
  assert.equal(settings.minimumQueries, 10);
  assert.equal(settings.cacheSeconds, 60);
  assert.equal(settings.guardian.allowedStart, "05:30");
  assert.equal(settings.guardian.allowedEnd, DEFAULT_BEHAVIOR_SETTINGS.guardian.allowedEnd);
  assert.deepEqual(settings.guardian.watchedCategories, ["video"]);
  assert.equal(settings.guardian.customRules.fraud, "bad.example");
  assert.equal(settings.guardian.customRules.unknown, undefined);
});

test("behavior analysis keeps guardian evidence outside the top-domain sample and explains every score point", async () => {
  const calls = [];
  const logs = {
    async all(sql) {
      calls.push(sql);
      if (sql.includes("WITH current_domains")) {
        return [
          {
            client_ip: "10.0.0.26", qname: "api.amemv.com", count: 100, blocked: 0,
            first_seen: "2026-08-14T12:00:00.000Z", last_seen: "2026-08-15T11:30:00.000Z",
            is_new: true, is_actual_new: true, unique_domains: 10, new_domains: 5,
            actual_unique_domains: 10, actual_new_domains: 5, domain_rank: 1
          },
          {
            client_ip: "10.0.0.26", qname: "www.netflix.com", count: 3, blocked: 0,
            first_seen: "2026-08-15T10:00:00.000Z", last_seen: "2026-08-15T11:00:00.000Z",
            is_new: true, unique_domains: 10, new_domains: 5, domain_rank: 75
          },
          ...[90, 80, 70, 60, 50].map((count, index) => ({
            client_ip: "10.0.0.26", qname: `api-${index + 1}.amemv.com`, count, blocked: 0,
            first_seen: "2026-08-14T12:00:00.000Z", last_seen: "2026-08-15T11:30:00.000Z",
            is_new: index === 0, unique_domains: 10, new_domains: 5, domain_rank: index + 3
          })),
          {
            client_ip: "10.0.0.26", qname: "device.example.com", count: 400, blocked: 0,
            first_seen: "2026-08-14T12:00:00.000Z", last_seen: "2026-08-15T11:45:00.000Z",
            is_new: false, unique_domains: 10, new_domains: 5, domain_rank: 2
          },
        ];
      }
      if (sql.includes("0 AS outside_schedule")) {
        return [{
          client_ip: "10.0.0.26", total: 700, unique_domains: 20, active_days: 7,
          blocked: 100, failures: 7, nxdomain: 14, slow: 7, cached: 300,
          cache_eligible: 600, outside_schedule: 0
        }];
      }
      return [{
        client_ip: "10.0.0.26", total: 500, unique_domains: 10, active_days: 1,
        blocked: 100, failures: 50, nxdomain: 100, slow: 25, cached: 200,
        cache_eligible: 400, outside_schedule: 10,
        first_outside_schedule: "2026-08-15T15:18:00.000Z",
        last_outside_schedule: "2026-08-15T15:46:00.000Z"
      }];
    }
  };
  const settings = normalizeBehaviorSettings({
    currentWindowHours: 24,
    baselineDays: 7,
    minimumQueries: 30,
    guardian: { enabled: true, watchedCategories: ["video"], minimumDomainQueries: 3 }
  });
  const result = await behaviorAnalysis({
    logs,
    exclusionFilter: { where: "qname <> ?", params: ["excluded.example"], ruleCount: 1 },
    settings,
    notes: [{ clientIp: "10.0.0.26", note: "儿童平板", guardianEnabled: true }],
    now: new Date("2026-08-15T12:00:00.000Z")
  });
  assert.equal(calls.length, 3);
  const domainSql = calls.find((sql) => sql.includes("WITH current_domains"));
  assert.match(domainSql, /domain_rank <= 60 OR \(is_new AND new_domain_rank <= 20\) OR \(blocked > 0 AND blocked_domain_rank <= 20\) OR \(client_ip IN \(\?\) AND count >= \?\)/);
  assert.match(domainSql, /behavior_actual_new_domains/);
  assert.match(domainSql, /infrastructure_rules/);
  assert.ok(calls.every((sql) => sql.includes("qname <> ?")));
  assert.equal(result.clients.length, 1);
  const [client] = result.clients;
  assert.equal(client.note, "儿童平板");
  assert.equal(client.status, "high");
  assert.ok(client.score >= 70);
  assert.equal(Object.values(client.scoreBreakdown).reduce((sum, value) => sum + value, 0), client.score);
  assert.equal(client.current.newDomainRate, 0.5);
  assert.equal(client.current.failureRate, 0.125);
  assert.equal(client.current.nxDomainRate, 0.25);
  assert.equal(client.current.slowRate, 0.0625);
  assert.equal(client.current.blockedRate, 0.2);
  assert.ok(Math.abs(client.changes.volumeRatio - (14 / 3)) < 1e-10);
  assert.ok(client.reasons.some((reason) => reason.includes("4.7 倍") && reason.includes("分")));
  const byteDance = client.services.find((service) => service.service === "抖音");
  assert.ok(byteDance);
  assert.deepEqual(byteDance.samples.map((sample) => sample.count), [100, 90, 80, 70, 60]);
  assert.equal(byteDance.samples.length, 5);
  assert.equal(new Set(byteDance.samples.map((sample) => sample.domain)).size, byteDance.samples.length);
  assert.equal(byteDance.samples[0].isNew, true);
  assert.equal(client.serviceGroups.online[0].service, "抖音");
  assert.match(client.interpretation.headline, /主要活动服务/);
  assert.ok(client.interpretation.changes.some((line) => line.includes("4.7 倍")));
  assert.match(client.interpretation.conclusion, /明显变化/);
  assert.equal(client.guardian.attention, true);
  assert.ok(client.guardian.signals.some((signal) =>
    signal.label === "视频"
    && signal.risk === false
    && signal.samples.some((sample) => sample.domain === "www.netflix.com")
  ));
  assert.equal(client.guardian.firstOutsideScheduleAt, "2026-08-15T15:18:00.000Z");
  assert.equal(client.guardian.lastOutsideScheduleAt, "2026-08-15T15:46:00.000Z");
  assert.match(client.guardian.summary.headline, /家长关注/);
  assert.ok(client.guardian.summary.activity.some((line) => line.includes("视频")));
  assert.ok(client.guardian.summary.risk.some((line) => line.includes("未发现") && line.includes("高风险")));
  assert.equal(result.summary.guardianAttention, 1);
  assert.equal(result.summary.explicitHighRisk, 0);
  assert.equal(result.performance.queryCount, 3);
  assert.ok(calls.some((sql) => sql.includes("'Cached', 'Recursive', 'Forwarded'")));
  assert.ok(calls.some((sql) => sql.includes("MIN(timestamp) FILTER") && sql.includes("MAX(timestamp) FILTER")));
  assert.match(result.notes.risk, /未知、新域名或策略拦截不会自动判为恶意/);
});

test("behavior interpretation keeps stable and learning devices readable without manufacturing risk", async () => {
  const calls = [];
  const logs = {
    async all(sql) {
      calls.push(sql);
      if (sql.includes("WITH current_domains")) {
        return [
          { client_ip: "10.0.0.10", qname: "www.youtube.com", count: 50, blocked: 0, first_seen: "2026-08-15T01:00:00.000Z", last_seen: "2026-08-15T11:00:00.000Z", is_new: false, unique_domains: 3, new_domains: 0, domain_rank: 1 },
          { client_ip: "10.0.0.10", qname: "api.apple.com", count: 30, blocked: 0, first_seen: "2026-08-15T01:00:00.000Z", last_seen: "2026-08-15T11:00:00.000Z", is_new: false, unique_domains: 3, new_domains: 0, domain_rank: 2 },
          { client_ip: "10.0.0.10", qname: "weixin.qq.com", count: 20, blocked: 0, first_seen: "2026-08-15T01:00:00.000Z", last_seen: "2026-08-15T11:00:00.000Z", is_new: false, unique_domains: 3, new_domains: 0, domain_rank: 3 },
          { client_ip: "10.0.0.11", qname: "store.steampowered.com", count: 20, blocked: 0, first_seen: "2026-08-15T01:00:00.000Z", last_seen: "2026-08-15T11:00:00.000Z", is_new: true, unique_domains: 1, new_domains: 1, domain_rank: 1 }
        ];
      }
      if (sql.includes("0 AS outside_schedule")) {
        return [
          { client_ip: "10.0.0.10", total: 700, unique_domains: 3, active_days: 7, blocked: 0, failures: 7, nxdomain: 7, slow: 7, cached: 350, cache_eligible: 700 },
          { client_ip: "10.0.0.11", total: 700, unique_domains: 1, active_days: 7, blocked: 0, failures: 0, nxdomain: 0, slow: 0, cached: 350, cache_eligible: 700 }
        ];
      }
      return [
        { client_ip: "10.0.0.10", total: 100, unique_domains: 3, active_days: 1, blocked: 0, failures: 1, nxdomain: 1, slow: 1, cached: 50, cache_eligible: 100, outside_schedule: 0 },
        { client_ip: "10.0.0.11", total: 20, unique_domains: 1, active_days: 1, blocked: 0, failures: 0, nxdomain: 0, slow: 0, cached: 10, cache_eligible: 20, outside_schedule: 0 }
      ];
    }
  };
  const result = await behaviorAnalysis({
    logs,
    exclusionFilter: { where: "1 = 1", params: [], ruleCount: 0 },
    settings: normalizeBehaviorSettings({ minimumQueries: 30, guardian: { enabled: false } }),
    now: new Date("2026-08-15T12:00:00.000Z")
  });
  assert.equal(calls.length, 3);
  assert.equal(result.performance.queryCount, 3);
  const stable = result.clients.find((item) => item.clientIp === "10.0.0.10");
  assert.equal(stable.status, "stable");
  assert.match(stable.interpretation.activity[0], /YouTube.*微信/);
  assert.ok(stable.serviceGroups.infrastructure.some((item) => item.service === "Apple 设备服务"));
  assert.match(stable.interpretation.conclusion, /未发现.*明显变化/);
  const learning = result.clients.find((item) => item.clientIp === "10.0.0.11");
  assert.equal(learning.status, "learning");
  assert.equal(learning.score, null);
  assert.match(learning.interpretation.headline, /历史样本不足/);
  assert.match(learning.interpretation.conclusion, /暂不生成异常结论/);
});

test("blocked-only traffic stays observable without becoming actual activity or guardian usage", async () => {
  const calls = [];
  const logs = {
    async all(sql) {
      calls.push(sql);
      if (sql.includes("WITH current_domains")) {
        return [
          { client_ip: "10.0.0.129", qname: "www.google.com", count: 1000, blocked: 0, is_new: false, is_actual_new: false, unique_domains: 2, new_domains: 1, actual_unique_domains: 1, actual_new_domains: 0, domain_rank: 1 },
          { client_ip: "10.0.0.129", qname: "blocked-only.example", count: 3000, blocked: 3000, is_new: true, is_actual_new: false, unique_domains: 2, new_domains: 1, actual_unique_domains: 1, actual_new_domains: 0, domain_rank: 2 },
          { client_ip: "10.0.0.130", qname: "www.google.com", count: 60, blocked: 0, is_new: false, is_actual_new: false, unique_domains: 1, new_domains: 0, actual_unique_domains: 1, actual_new_domains: 0, domain_rank: 1 },
          { client_ip: "10.0.0.131", qname: "attempt.bad.example", count: 20, blocked: 20, is_new: true, is_actual_new: false, unique_domains: 1, new_domains: 1, actual_unique_domains: 0, actual_new_domains: 0, domain_rank: 1 }
        ];
      }
      if (sql.includes("0 AS outside_schedule")) {
        return [
          { client_ip: "10.0.0.129", total: 7000, blocked: 0, active_days: 7, actual_active_days: 7 },
          { client_ip: "10.0.0.130", total: 420, blocked: 0, active_days: 7, actual_active_days: 7 },
          { client_ip: "10.0.0.131", total: 70, blocked: 70, active_days: 7, actual_active_days: 0 }
        ];
      }
      return [
        { client_ip: "10.0.0.129", total: 4000, blocked: 3000, active_days: 1, actual_active_days: 1, outside_schedule: 100, outside_schedule_blocked: 100 },
        { client_ip: "10.0.0.130", total: 100, blocked: 40, active_days: 1, actual_active_days: 1, outside_schedule: 10, outside_schedule_blocked: 6, first_outside_schedule_actual: "2026-08-15T15:10:00.000Z", last_outside_schedule_actual: "2026-08-15T15:20:00.000Z" },
        { client_ip: "10.0.0.131", total: 20, blocked: 20, active_days: 1, actual_active_days: 0, outside_schedule: 0, outside_schedule_blocked: 0 }
      ];
    }
  };
  const settings = normalizeBehaviorSettings({
    minimumQueries: 10,
    guardian: { enabled: true, minimumDomainQueries: 3, customRules: { fraud: "*.bad.example" } }
  });
  const result = await behaviorAnalysis({
    logs,
    exclusionFilter: { where: "qname <> ?", params: ["excluded.example"], ruleCount: 1 },
    settings,
    notes: [
      { clientIp: "10.0.0.129", guardianEnabled: true },
      { clientIp: "10.0.0.130", guardianEnabled: true },
      { clientIp: "10.0.0.131", guardianEnabled: true }
    ],
    now: new Date("2026-08-15T12:00:00.000Z")
  });

  assert.equal(calls.length, 3);
  assert.ok(calls.every((sql) => sql.includes("qname <> ?")));
  assert.ok(calls.some((sql) => sql.includes("outside_schedule_blocked") && sql.includes("first_outside_schedule_actual")));
  assert.ok(calls.some((sql) => sql.includes("actual_new_domains") && sql.includes("baseline_actual_domains")));

  const blockedStorm = result.clients.find((item) => item.clientIp === "10.0.0.129");
  assert.equal(blockedStorm.current.actual, 1000);
  assert.equal(blockedStorm.changes.totalVolumeRatio, 4);
  assert.equal(blockedStorm.changes.volumeRatio, 1);
  assert.equal(blockedStorm.scoreBreakdown.volume, 0);
  assert.equal(blockedStorm.current.newDomains, 1);
  assert.equal(blockedStorm.current.actualNewDomains, 0);
  assert.equal(blockedStorm.scoreBreakdown.newDomains, 0);
  assert.equal(blockedStorm.services[0].service, "Google 相关基础设施");
  assert.equal(blockedStorm.services[0].actual, 1000);
  const blockedService = blockedStorm.services.find((item) => item.service === "blocked-only.example");
  assert.deepEqual({ count: blockedService.count, actual: blockedService.actual, blocked: blockedService.blocked }, { count: 3000, actual: 0, blocked: 3000 });
  assert.deepEqual({ actual: blockedService.samples[0].actual, blocked: blockedService.samples[0].blocked }, { actual: 0, blocked: 3000 });
  assert.match(blockedStorm.interpretation.activity[0], /系统与网络基础设施/);
  assert.ok(blockedStorm.serviceGroups.infrastructure.some((item) => item.service === "Google 相关基础设施"));
  assert.ok(blockedStorm.serviceGroups.policyBlocked.some((item) => item.service === "blocked-only.example"));
  assert.ok(blockedStorm.interpretation.attention.some((line) => line.includes("DNS 策略阻止 3000 次请求")));
  assert.equal(blockedStorm.guardian.outsideScheduleQueries, 100);
  assert.equal(blockedStorm.guardian.outsideScheduleBlocked, 100);
  assert.equal(blockedStorm.guardian.outsideScheduleActual, 0);
  assert.equal(blockedStorm.guardian.attention, false);
  assert.match(blockedStorm.guardian.summary.attention[0], /仅检测到.*策略拦截/);
  assert.match(blockedStorm.guardian.summary.conclusion, /不据此判断.*使用时段变化/);

  const mixed = result.clients.find((item) => item.clientIp === "10.0.0.130");
  assert.equal(mixed.guardian.outsideScheduleQueries, 10);
  assert.equal(mixed.guardian.outsideScheduleActual, 4);
  assert.equal(mixed.guardian.outsideScheduleBlocked, 6);
  assert.equal(mixed.guardian.attention, true);
  assert.equal(mixed.guardian.firstOutsideScheduleActualAt, "2026-08-15T15:10:00.000Z");
  assert.match(mixed.guardian.summary.attention[0], /实际解析 4 次、策略拦截 6 次/);

  const blockedRisk = result.clients.find((item) => item.clientIp === "10.0.0.131");
  const fraud = blockedRisk.guardian.signals.find((signal) => signal.risk);
  assert.deepEqual({ count: fraud.count, actual: fraud.actual, blocked: fraud.blocked }, { count: 20, actual: 0, blocked: 20 });
  assert.equal(blockedRisk.guardian.attention, true);
  assert.equal(blockedRisk.guardian.actualRiskRequests, 0);
  assert.equal(blockedRisk.guardian.blockedRiskRequests, 20);
  assert.match(blockedRisk.guardian.summary.headline, /已阻止.*未观察到成功解析/);
  assert.match(blockedRisk.guardian.summary.risk[0], /均已被策略拦截/);
  assert.match(blockedRisk.guardian.summary.conclusion, /不代表成功访问/);
  assert.equal(result.summary.explicitHighRiskActual, 0);
  assert.equal(result.summary.explicitHighRiskBlocked, 1);
  assert.equal(result.performance.queryCount, 3);
});

test("Behavior separates PTR, infrastructure, ads, blocked and unknown semantics without adding a query", async () => {
  const calls = [];
  const logs = {
    async all(sql) {
      calls.push(sql);
      if (sql.includes("WITH current_domains")) {
        const analytics = {
          unique_domains: 5, new_domains: 4, actual_unique_domains: 4, actual_new_domains: 3,
          behavior_actual_unique_domains: 2, behavior_actual_new_domains: 1,
          infrastructure_actual_new_domains: 2, current_actual_queries: 280,
          confirmed_actual: 270, learned_actual: 0
        };
        return [
          { client_ip: "10.0.0.55", qname: "www.youtube.com", count: 50, blocked: 0, is_new: false, is_actual_new: false, domain_rank: 1, ...analytics },
          { client_ip: "10.0.0.55", qname: "1.0.0.127.in-addr.arpa", count: 200, blocked: 0, is_new: true, is_actual_new: true, domain_rank: 2, new_domain_rank: 1, ...analytics },
          { client_ip: "10.0.0.55", qname: "www.google-analytics.com", count: 20, blocked: 0, is_new: true, is_actual_new: true, domain_rank: 3, new_domain_rank: 2, ...analytics },
          { client_ip: "10.0.0.55", qname: "neutral-unseen.test", count: 10, blocked: 0, is_new: true, is_actual_new: true, domain_rank: 4, new_domain_rank: 3, ...analytics },
          { client_ip: "10.0.0.55", qname: "policy-only.test", count: 30, blocked: 30, is_new: true, is_actual_new: false, domain_rank: 5, new_domain_rank: 4, blocked_domain_rank: 1, ...analytics }
        ];
      }
      if (sql.includes("0 AS outside_schedule")) {
        return [{ client_ip: "10.0.0.55", total: 1960, blocked: 0, active_days: 7, actual_active_days: 7 }];
      }
      return [{
        client_ip: "10.0.0.55", total: 310, blocked: 30, active_days: 1, actual_active_days: 1,
        outside_schedule: 0, outside_schedule_blocked: 0
      }];
    }
  };
  const result = await behaviorAnalysis({
    logs,
    exclusionFilter: { where: "qname <> ?", params: ["excluded.test"], ruleCount: 1 },
    settings: normalizeBehaviorSettings({ minimumQueries: 10, guardian: { enabled: false } }),
    notes: [{ clientIp: "10.0.0.55", note: "书房电视", guardianEnabled: false }],
    now: new Date("2026-08-15T12:00:00.000Z")
  });
  assert.equal(calls.length, 3);
  assert.ok(calls.every((sql) => sql.includes("qname <> ?")));
  const client = result.clients[0];
  assert.equal(client.note, "书房电视");
  assert.equal(client.current.actualNewDomains, 3);
  assert.equal(client.current.behaviorActualNewDomains, 1);
  assert.equal(client.current.behaviorActualUniqueDomains, 2);
  assert.equal(client.current.infrastructureActualNewDomains, 2);
  assert.equal(client.current.behaviorActualNewDomainRate, 0.5);
  assert.equal(client.current.behaviorNewDomainRateNumerator, 1);
  assert.equal(client.current.behaviorNewDomainRateDenominator, 2);
  assert.equal(client.scoreBreakdown.newDomains, 18);
  assert.deepEqual(client.serviceGroups.online.map((item) => item.service), ["YouTube"]);
  assert.deepEqual(client.serviceGroups.infrastructure.map((item) => item.service), ["反向 DNS 查询"]);
  assert.deepEqual(client.serviceGroups.adsTracking.map((item) => item.service), ["Google Analytics"]);
  assert.deepEqual(client.serviceGroups.unknown.map((item) => item.service), ["neutral-unseen.test"]);
  assert.deepEqual(client.serviceGroups.policyBlocked.map((item) => item.service), ["policy-only.test"]);
  assert.ok(!client.serviceGroups.online.some((item) => item.role === "reverse_dns"));
  assert.deepEqual(client.newDomainSummary, {
    displayed: 4, known: 0, knownServiceCount: 0, infrastructure: 1, adsTracking: 1, unknown: 1, blockedOnly: 1
  });
  assert.deepEqual(client.interpretation.attentionMetrics, [
    { label: "新出现域名", value: 4 },
    { label: "实际解析新域名", value: 3 },
    { label: "基础设施", value: 2 },
    { label: "仅策略拦截", value: 1 },
    { label: "展示项未识别", value: 1 }
  ]);
  assert.deepEqual(client.interpretation.newDomainAttention, {
    total: 4, actual: 3, blockedOnly: 1, remainder: 0,
    infrastructureActual: 2, displayed: 4, displayedUnknown: 1
  });
  assert.ok(client.interpretation.attention.some((line) => line.includes("未知不等于风险")));
  assert.ok(client.interpretation.attention.some((line) => line.includes("策略阻止 30 次请求")));
  assert.equal(result.performance.queryCount, 3);
});

test("behavior analysis avoids guardian expansion when guardian is disabled and respects the configured time windows", async () => {
  const calls = [];
  const logs = {
    async all(sql, params) {
      calls.push({ sql, params });
      if (sql.includes("WITH current_domains")) return [];
      return [];
    }
  };
  const settings = normalizeBehaviorSettings({
    currentWindowHours: 48,
    baselineDays: 14,
    minimumQueries: 30,
    guardian: { enabled: false, minimumDomainQueries: 7 }
  });
  const result = await behaviorAnalysis({
    logs,
    exclusionFilter: { where: "1 = 1", params: [], ruleCount: 0 },
    settings,
    notes: [{ clientIp: "10.0.0.26", note: "儿童平板", guardianEnabled: true }],
    now: new Date("2026-08-15T12:00:00.000Z")
  });
  assert.equal(calls.length, 3);
  const domainCall = calls.find((call) => call.sql.includes("WITH current_domains"));
  assert.ok(domainCall);
  assert.doesNotMatch(domainCall.sql, /OR \(client_ip IN/);
  assert.equal(domainCall.params[0], "2026-08-13T12:00:00.000Z");
  assert.equal(domainCall.params[2], "2026-07-30T12:00:00.000Z");
  assert.equal(result.performance.queryCount, 3);
  assert.equal(result.summary.guardianDevices, 0);
});

test("6h, 24h, 3d and 7d windows keep three queries and compare normalized activity on the same scale", async () => {
  const cases = [
    ["6h", 60, 420, 1],
    ["24h", 100, 700, 1],
    ["3d", 300, 2100, 1],
    ["7d", 700, 2800, 1]
  ];
  for (const [window, currentTotal, baselineTotal, expectedRatio] of cases) {
    const calls = [];
    const logs = {
      async all(sql, params) {
        calls.push({ sql, params });
        if (sql.includes("WITH current_domains")) {
          return [{
            client_ip: "10.0.0.8",
            qname: "aps.amap.com",
            count: currentTotal,
            blocked: 0,
            is_new: false,
            is_actual_new: false,
            unique_domains: 1,
            new_domains: 0,
            actual_unique_domains: 1,
            actual_new_domains: 0,
            current_actual_queries: currentTotal,
            confirmed_actual: currentTotal,
            learned_actual: 0,
            domain_rank: 1
          }];
        }
        if (sql.includes("0 AS outside_schedule")) {
          return [{
            client_ip: "10.0.0.8",
            total: baselineTotal,
            blocked: 0,
            active_days: 7,
            actual_active_days: 7
          }];
        }
        return [{
          client_ip: "10.0.0.8",
          total: currentTotal,
          blocked: 0,
          active_days: 1,
          actual_active_days: 1,
          outside_schedule: 0,
          outside_schedule_blocked: 0
        }];
      }
    };
    const result = await behaviorAnalysis({
      logs,
      exclusionFilter: { where: "1 = 1", params: [], ruleCount: 0 },
      settings: normalizeBehaviorSettings({ minimumQueries: 10, guardian: { enabled: false } }),
      window,
      now: new Date("2026-08-15T12:00:00.000Z")
    });
    assert.equal(calls.length, 3, window);
    assert.equal(result.performance.queryCount, 3, window);
    assert.equal(result.range.key, window);
    assert.equal(result.clients[0].changes.volumeRatio, expectedRatio, window);
    assert.equal(result.clients[0].scoreBreakdown.volume, 0, window);
    assert.equal(result.coverage.actualCoverage, 1, window);
  }
});

test("6h baseline uses the same Asia/Shanghai period while new domains use the full seven-day lookback", async () => {
  const calls = [];
  const logs = {
    async all(sql, params) {
      calls.push({ sql, params });
      return [];
    }
  };
  const result = await behaviorAnalysis({
    logs,
    exclusionFilter: { where: "qname <> ?", params: ["excluded.test"], ruleCount: 1 },
    settings: normalizeBehaviorSettings({ guardian: { enabled: false } }),
    window: "6h",
    now: new Date("2026-08-15T12:00:00.000Z")
  });
  const baselineCall = calls.find((call) => call.sql.includes("0 AS outside_schedule"));
  const domainCall = calls.find((call) => call.sql.includes("WITH current_domains"));
  assert.match(baselineCall.sql, /INTERVAL '8 hours'/);
  assert.match(baselineCall.sql, />= 840/);
  assert.match(baselineCall.sql, /< 1200/);
  assert.equal(baselineCall.params[0], "2026-08-08T06:00:00.000Z");
  assert.equal(domainCall.params[3], "2026-08-08T06:00:00.000Z");
  assert.equal(result.range.newDomainLookbackStart, "2026-08-08T06:00:00.000Z");
  assert.equal(result.range.comparisonLabel, "最近 6 小时，与过去 7 天相同时段的设备自身行为比较");
  assert.equal(result.performance.queryCount, 3);
});

test("3d new-domain lookback remains 14 days even though activity baseline uses 21 days", async () => {
  const calls = [];
  const logs = { async all(sql, params) { calls.push({ sql, params }); return []; } };
  const result = await behaviorAnalysis({
    logs,
    exclusionFilter: { where: "1 = 1", params: [], ruleCount: 0 },
    settings: normalizeBehaviorSettings({ guardian: { enabled: false } }),
    window: "3d",
    now: new Date("2026-08-15T12:00:00.000Z")
  });
  const baselineCall = calls.find((call) => call.sql.includes("0 AS outside_schedule"));
  const domainCall = calls.find((call) => call.sql.includes("WITH current_domains"));
  assert.equal(baselineCall.params[0], "2026-07-22T12:00:00.000Z");
  assert.equal(domainCall.params[2], "2026-07-29T12:00:00.000Z");
  assert.equal(result.performance.queryCount, 3);
});
