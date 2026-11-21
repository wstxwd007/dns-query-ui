import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "node:http";
import path from "node:path";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Ip2RegionDatabase, validateIp2RegionBuffer } from "../ip2region-xdb.mjs";
import {
  DEFAULT_IP2REGION_DATABASE_URL,
  DEFAULT_IP2REGION_VERSION_URL,
  addressScope,
  createIpIntelligence,
  normalizeIpInfoSettings
} from "../ip-intelligence.mjs";
import { buildIp2RegionXdb } from "./ip2region-fixture.mjs";

test("official ip2region.js binding validates IPv4 structure and returns structured UTF-8 regions", async () => {
  const bytes = buildIp2RegionXdb();
  const validated = validateIp2RegionBuffer(bytes);
  assert.equal(validated.structureVersion, 3);
  assert.equal(validated.recordCount, 2);

  const database = new Ip2RegionDatabase(bytes);
  assert.deepEqual(await database.lookup("1.1.1.1"), {
    ip: "1.1.1.1",
    raw: "澳大利亚|昆士兰州|布里斯班|Cloudflare|AU",
    country: "澳大利亚",
    province: "昆士兰州",
    city: "布里斯班",
    isp: "Cloudflare",
    countryCode: "AU",
    area: "昆士兰州 布里斯班 Cloudflare",
    location: "澳大利亚 昆士兰州 布里斯班 Cloudflare",
    rangeStart: "",
    rangeEnd: ""
  });
  assert.equal((await database.lookup("8.8.8.8")).countryCode, "US");
  await assert.rejects(() => database.lookup("9.9.9.9"), /未覆盖/);
  assert.throws(() => new Ip2RegionDatabase(Buffer.from("<html>not an xdb</html>")), /ip2region XDB/);
});

test("ip2region settings expose editable default version and database URLs", () => {
  const settings = normalizeIpInfoSettings();
  assert.equal(settings.versionUrl, DEFAULT_IP2REGION_VERSION_URL);
  assert.equal(settings.databaseUrl, DEFAULT_IP2REGION_DATABASE_URL);
  assert.equal(settings.connectionMode, "direct");
  assert.throws(() => normalizeIpInfoSettings({ versionUrl: "file:///tmp/version.json" }), /http:\/\/ 或 https:\/\//);
  assert.throws(() => normalizeIpInfoSettings({ databaseUrl: "" }), /不能为空/);
});


test("upgrade ignores stale QQWry metadata and immediately checks for the first XDB", () => {
  const metadata = new Map([
    ["ip_info_database_version", "20260415"],
    ["ip_info_remote_version", "20260415"],
    ["ip_info_next_check_at", "2099-01-01T00:00:00.000Z"],
    ["ip_info_last_error", "old QQWry download failed"]
  ]);
  const intelligence = createIpIntelligence({
    xdbPath: path.join(tmpdir(), `missing-upgrade-${process.pid}-${Date.now()}.xdb`),
    getSettings: () => normalizeIpInfoSettings(),
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value))
  });
  const status = intelligence.status();
  assert.equal(status.available, false);
  assert.equal(status.version, "");
  assert.equal(status.remoteVersion, "");
  assert.equal(status.nextCheckAt, "");
  assert.equal(status.checkDue, true);
  assert.doesNotMatch(status.lastError, /old QQWry/);
});

test("ip2region updater reads tag_name, expands {version}, installs atomically and avoids duplicate downloads", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-ip2region-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = path.join(directory, "geoip", "ip2region_v4.xdb");
  const metadata = new Map();
  const xdb = buildIp2RegionXdb();
  const requests = [];
  const intelligence = createIpIntelligence({
    xdbPath: databasePath,
    getSettings: () => normalizeIpInfoSettings({
      enabled: true,
      versionUrl: DEFAULT_IP2REGION_VERSION_URL,
      databaseUrl: DEFAULT_IP2REGION_DATABASE_URL,
      connectionMode: "direct"
    }),
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value)),
    download: async ({ candidates, validator }) => {
      const url = candidates[0].url;
      requests.push(url);
      const bytes = url.includes("releases/latest")
        ? Buffer.from(JSON.stringify({ tag_name: "v3.17.0" }))
        : xdb;
      return { bytes, validated: validator(bytes), source: candidates[0].label, connection: "direct" };
    }
  });

  const first = await intelligence.checkForUpdate({ force: true });
  assert.equal(first.status, "updated");
  assert.equal(first.latest, "v3.17.0");
  assert.deepEqual(requests, [
    DEFAULT_IP2REGION_VERSION_URL,
    "https://raw.githubusercontent.com/lionsoul2014/ip2region/v3.17.0/data/ip2region_v4.xdb"
  ]);
  assert.deepEqual(await readFile(databasePath), xdb);
  assert.equal((await intelligence.lookup("1.1.1.1")).countryCode, "AU");

  requests.length = 0;
  const second = await intelligence.checkForUpdate({ force: true });
  assert.equal(second.status, "current");
  assert.deepEqual(requests, [DEFAULT_IP2REGION_VERSION_URL]);
});

test("invalid XDB updates and uploads never replace the active database", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-ip2region-invalid-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = path.join(directory, "ip2region_v4.xdb");
  const original = buildIp2RegionXdb();
  await writeFile(databasePath, original);
  const metadata = new Map([["ip_info_database_version", "v3.16.0"]]);
  let call = 0;
  const intelligence = createIpIntelligence({
    xdbPath: databasePath,
    getSettings: () => normalizeIpInfoSettings(),
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value)),
    download: async ({ candidates, validator }) => {
      call += 1;
      const bytes = call === 1
        ? Buffer.from('{"tag_name":"v3.17.0"}')
        : Buffer.from("<html>not an xdb</html>");
      return { bytes, validated: validator(bytes), source: candidates[0].label, connection: "direct" };
    }
  });

  await assert.rejects(() => intelligence.checkForUpdate({ force: true }), /ip2region XDB/);
  assert.deepEqual(await readFile(databasePath), original);
  assert.equal((await intelligence.lookup("8.8.8.8")).countryCode, "US");
  await assert.rejects(() => intelligence.upload(Buffer.from("bad"), "ip2region_v4.xdb"), /ip2region XDB/);
  assert.deepEqual(await readFile(databasePath), original);
});

test("offline lookup skips private, reserved and IPv6 addresses", async () => {
  assert.equal(addressScope("192.168.1.1").public, false);
  assert.equal(addressScope("100.64.0.1").label, "运营商共享地址");
  const intelligence = createIpIntelligence({
    xdbPath: path.join(tmpdir(), `missing-${process.pid}-${Date.now()}.xdb`),
    getSettings: () => normalizeIpInfoSettings(),
    getMetadata: (_key, fallback = "") => fallback,
    setMetadata: () => {}
  });
  assert.equal((await intelligence.lookup("10.0.0.1")).source, "local");
  const ipv6 = await intelligence.lookup("2606:4700:4700::1111");
  assert.equal(ipv6.source, "unsupported");
  assert.equal(ipv6.location, "IPv6 暂不查询");
});


test("manual version check exposes the resolved placeholder URL and native downloader accepts URL-proxy paths", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-ip2region-native-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const xdb = buildIp2RegionXdb();
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    if (request.url === "/version") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ tag_name: "v3.17.0" }));
      return;
    }
    if (request.url === "/https://raw.githubusercontent.com/lionsoul2014/ip2region/v3.17.0/data/ip2region_v4.xdb") {
      response.setHeader("content-type", "application/octet-stream");
      response.setHeader("content-length", String(xdb.length));
      response.end(xdb);
      return;
    }
    response.statusCode = 404;
    response.end("not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const metadata = new Map();
  const settings = normalizeIpInfoSettings({
    versionUrl: `http://127.0.0.1:${port}/version`,
    databaseUrl: `http://127.0.0.1:${port}/https://raw.githubusercontent.com/lionsoul2014/ip2region/{version}/data/ip2region_v4.xdb`
  });
  const intelligence = createIpIntelligence({
    xdbPath: path.join(directory, "ip2region_v4.xdb"),
    getSettings: () => settings,
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value))
  });

  const preview = await intelligence.inspectRemote({ settings });
  assert.equal(preview.latest, "v3.17.0");
  assert.equal(preview.templateExpanded, true);
  assert.match(preview.resolvedDatabaseUrl, /\/v3\.17\.0\/data\/ip2region_v4\.xdb$/);
  assert.equal(intelligence.status().remoteVersion, "v3.17.0");
  assert.equal(intelligence.status().resolvedDatabaseUrl, preview.resolvedDatabaseUrl);

  const downloaded = await intelligence.downloadNow({ settings });
  assert.equal(downloaded.status, "downloaded");
  assert.equal(downloaded.latest, "v3.17.0");
  assert.equal((await intelligence.lookup("1.1.1.1")).countryCode, "AU");
  assert.ok(requests.includes("/version"));
  assert.ok(requests.some((url) => url.includes("/https://raw.githubusercontent.com/")));
});

test("manual full database URL downloads even when the version endpoint is unavailable", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-ip2region-full-url-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const xdb = buildIp2RegionXdb();
  let versionHits = 0;
  const server = createServer((request, response) => {
    if (request.url === "/db/v3.17.0/ip2region_v4.xdb") {
      response.setHeader("content-type", "application/octet-stream");
      response.end(xdb);
      return;
    }
    versionHits += 1;
    response.statusCode = 503;
    response.end("version unavailable");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const metadata = new Map();
  const settings = normalizeIpInfoSettings({
    versionUrl: `http://127.0.0.1:${port}/unavailable`,
    databaseUrl: `http://127.0.0.1:${port}/db/v3.17.0/ip2region_v4.xdb`
  });
  const intelligence = createIpIntelligence({
    xdbPath: path.join(directory, "ip2region_v4.xdb"),
    getSettings: () => settings,
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value))
  });
  const result = await intelligence.downloadNow({ settings });
  assert.equal(result.status, "downloaded");
  assert.equal(result.latest, "v3.17.0");
  assert.equal(intelligence.status().available, true);
  assert.equal(versionHits, 0);
});

test("real XDB layout keeps region data before the binary index", async () => {
  const bytes = buildIp2RegionXdb();
  const startIndexPtr = bytes.readUInt32LE(8);
  const firstDataLength = bytes.readUInt16LE(startIndexPtr + 8);
  const firstDataPointer = bytes.readUInt32LE(startIndexPtr + 10);
  assert.ok(firstDataLength > 0);
  assert.ok(firstDataPointer >= 256 + 256 * 256 * 8);
  assert.ok(firstDataPointer + firstDataLength <= startIndexPtr);
  assert.equal((await new Ip2RegionDatabase(bytes).lookup("1.1.1.1")).countryCode, "AU");
});

test("scheduled first install skips an unavailable version endpoint when database URL is complete", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-ip2region-startup-full-url-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const xdb = buildIp2RegionXdb();
  let versionHits = 0;
  let databaseHits = 0;
  const server = createServer((request, response) => {
    if (request.url === "/db/v3.17.0/ip2region_v4.xdb") {
      databaseHits += 1;
      response.setHeader("content-type", "application/octet-stream");
      response.end(xdb);
      return;
    }
    versionHits += 1;
    response.statusCode = 503;
    response.end("version unavailable");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const metadata = new Map();
  const settings = normalizeIpInfoSettings({
    versionUrl: `http://127.0.0.1:${port}/unavailable`,
    databaseUrl: `http://127.0.0.1:${port}/db/v3.17.0/ip2region_v4.xdb`
  });
  const intelligence = createIpIntelligence({
    xdbPath: path.join(directory, "ip2region_v4.xdb"),
    getSettings: () => settings,
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value))
  });

  const result = await intelligence.checkForUpdate();
  assert.equal(result.status, "updated");
  assert.equal(result.latest, "v3.17.0");
  assert.equal(versionHits, 0);
  assert.equal(databaseHits, 1);
  assert.equal((await intelligence.lookup("8.8.8.8")).countryCode, "US");
});

test("startup promotes a previously verified ip2region-test.xdb before using the network", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-ip2region-local-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const geoDirectory = path.join(directory, "geoip");
  const databasePath = path.join(geoDirectory, "ip2region_v4.xdb");
  const candidatePath = path.join(geoDirectory, "ip2region-test.xdb");
  await writeFile(candidatePath, buildIp2RegionXdb(), { recursive: true }).catch(async () => {
    const { mkdir } = await import("node:fs/promises");
    await mkdir(geoDirectory, { recursive: true });
    await writeFile(candidatePath, buildIp2RegionXdb());
  });
  const metadata = new Map([["ip_info_remote_version", "v3.17.0"]]);
  let downloads = 0;
  const intelligence = createIpIntelligence({
    xdbPath: databasePath,
    getSettings: () => normalizeIpInfoSettings(),
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value)),
    download: async () => { downloads += 1; throw new Error("should not download"); }
  });

  const result = await intelligence.lookup("1.1.1.1");
  assert.equal(result.countryCode, "AU");
  assert.equal(downloads, 0);
  assert.deepEqual(await readFile(databasePath), buildIp2RegionXdb());
  await assert.rejects(() => readFile(candidatePath), /ENOENT/);
  assert.equal(intelligence.status().databaseConnection, "local");
});

test("scheduled policy can only report a new version and manual update still installs it", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-ip2region-policy-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const databasePath = path.join(directory, "ip2region_v4.xdb");
  const metadata = new Map();
  const requests = [];
  const settings = normalizeIpInfoSettings({
    scheduledCheck: true,
    autoUpdate: false,
    checkIntervalDays: 3,
    retryIntervalHours: 12
  });
  const intelligence = createIpIntelligence({
    xdbPath: databasePath,
    getSettings: () => settings,
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value)),
    download: async ({ candidates, validator }) => {
      const url = candidates[0].url;
      requests.push(url);
      const bytes = url.includes("releases/latest")
        ? Buffer.from(JSON.stringify({ tag_name: "v3.17.0" }))
        : buildIp2RegionXdb();
      return { bytes, validated: validator(bytes), source: candidates[0].label, connection: "direct" };
    }
  });

  const reported = await intelligence.checkForUpdate();
  assert.equal(reported.status, "available");
  assert.equal(intelligence.status().updateAvailable, true);
  assert.equal(intelligence.status().checkIntervalDays, 3);
  assert.equal(intelligence.status().retryIntervalHours, 12);
  assert.deepEqual(requests, [DEFAULT_IP2REGION_VERSION_URL]);
  await assert.rejects(() => readFile(databasePath));

  const installed = await intelligence.checkForUpdate({ force: true, install: true });
  assert.equal(installed.status, "updated");
  assert.equal(intelligence.status().updateAvailable, false);
  assert.equal((await intelligence.lookup("1.1.1.1")).countryCode, "AU");
});

test("a successful update clears the active update error and retry state", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "dns-ip2region-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const metadata = new Map();
  let failDatabase = true;
  const intelligence = createIpIntelligence({
    xdbPath: path.join(directory, "ip2region_v4.xdb"),
    getSettings: () => normalizeIpInfoSettings({ retryIntervalHours: 3 }),
    getMetadata: (key, fallback = "") => metadata.get(key) ?? fallback,
    setMetadata: (key, value) => metadata.set(key, String(value)),
    download: async ({ candidates, validator }) => {
      const url = candidates[0].url;
      const bytes = url.includes("releases/latest")
        ? Buffer.from(JSON.stringify({ tag_name: "v3.17.0" }))
        : (failDatabase ? Buffer.from("broken") : buildIp2RegionXdb());
      return { bytes, validated: validator(bytes), source: candidates[0].label, connection: "direct" };
    }
  });

  await assert.rejects(() => intelligence.checkForUpdate({ force: true }), /ip2region XDB/);
  const failed = intelligence.status();
  assert.equal(failed.lastErrorKind, "update");
  assert.equal(failed.lastErrorSeverity, "error");
  assert.ok(new Date(failed.nextCheckAt).getTime() > Date.now());

  failDatabase = false;
  await intelligence.checkForUpdate({ force: true });
  const recovered = intelligence.status();
  assert.equal(recovered.lastError, "");
  assert.equal(recovered.lastErrorKind, "");
  assert.equal(recovered.available, true);
});
