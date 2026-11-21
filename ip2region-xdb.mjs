import { isIP } from "node:net";
import {
  Header,
  IPv4,
  XdbStructure20,
  XdbStructure30,
  XdbIPv4Id,
  HeaderInfoLength,
  VectorIndexRows,
  VectorIndexCols,
  VectorIndexSize,
  loadContentFromFile,
  newWithBuffer,
  verifyFromFile
} from "./vendor/ip2region-js/index.js";

const VECTOR_BYTES = VectorIndexRows * VectorIndexCols * VectorIndexSize;
const MIN_XDB_BYTES = HeaderInfoLength + VECTOR_BYTES + IPv4.indexSize;
const OFFICIAL_BINDING_VERSION = "3.1.8";
const VALIDATION_IPS = ["1.1.1.1", "8.8.8.8", "113.118.113.77"];

function cleanField(value) {
  const text = String(value || "").trim();
  return !text || text === "0" ? "" : text;
}

function parseRegion(region) {
  const raw = String(region || "").trim();
  const fields = raw.split("|");
  while (fields.length < 5) fields.push("");
  const [country, province, city, isp, countryCode] = fields.slice(0, 5).map(cleanField);
  const locationParts = [];
  for (const field of [country, province, city, isp]) {
    if (field && locationParts.at(-1) !== field) locationParts.push(field);
  }
  return {
    raw,
    country,
    province,
    city,
    isp,
    countryCode,
    area: [province, city, isp].filter(Boolean).join(" "),
    location: locationParts.join(" ") || "未知归属地"
  };
}

function inspectBuffer(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  if (buffer.length < MIN_XDB_BYTES) throw new Error("ip2region XDB 数据库过小或下载不完整");

  const header = new Header(buffer.subarray(0, HeaderInfoLength));
  let runtimePtrBytes = 0;
  let ipVersion = XdbIPv4Id;
  if (header.version === XdbStructure20) {
    runtimePtrBytes = 4;
  } else if (header.version === XdbStructure30) {
    runtimePtrBytes = header.runtimePtrBytes;
    ipVersion = header.ipVersion;
  } else {
    throw new Error(`ip2region XDB 结构版本不受支持：${header.version}`);
  }
  if (ipVersion !== XdbIPv4Id) throw new Error("请选择 ip2region IPv4 XDB 数据库");
  if (!Number.isInteger(runtimePtrBytes) || runtimePtrBytes < 1 || runtimePtrBytes > 8) {
    throw new Error(`ip2region XDB 指针宽度无效：${runtimePtrBytes}`);
  }
  const maxFilePointer = (1n << BigInt(runtimePtrBytes * 8)) - 1n;
  if (BigInt(buffer.length) > maxFilePointer) {
    throw new Error("ip2region XDB 超出当前指针宽度允许的大小");
  }

  const startIndexPtr = Number(header.startIndexPtr || 0);
  const endIndexPtr = Number(header.endIndexPtr || 0);
  const recordCount = startIndexPtr > 0 && endIndexPtr >= startIndexPtr
    ? Math.floor((endIndexPtr - startIndexPtr) / IPv4.indexSize) + 1
    : 0;

  return { buffer, header, runtimePtrBytes, recordCount };
}

export class Ip2RegionDatabase {
  constructor(input) {
    const inspected = inspectBuffer(input);
    this.buffer = inspected.buffer;
    this.header = inspected.header;
    this.structureVersion = inspected.header.version;
    this.createdAt = inspected.header.createdAt;
    this.recordCount = inspected.recordCount;
    this.bindingVersion = OFFICIAL_BINDING_VERSION;
    this.searcher = newWithBuffer(IPv4, this.buffer);
  }

  async lookup(ipInput) {
    const ip = String(ipInput || "").trim();
    if (isIP(ip) !== 4) throw new Error("ip2region 仅支持 IPv4");
    const raw = await this.searcher.search(ip);
    if (!raw) throw new Error("ip2region XDB 未覆盖该 IPv4 地址");
    return { ip, ...parseRegion(raw), rangeStart: "", rangeEnd: "" };
  }
}

export function validateIp2RegionBuffer(input) {
  const database = new Ip2RegionDatabase(input);
  return {
    database,
    recordCount: database.recordCount,
    size: database.buffer.length,
    structureVersion: database.structureVersion,
    createdAt: database.createdAt,
    bindingVersion: database.bindingVersion
  };
}

export async function validateIp2RegionFile(filePath) {
  try {
    verifyFromFile(filePath);
  } catch (error) {
    throw new Error(`ip2region 官方兼容性校验失败：${String(error?.message || error)}`);
  }

  const database = new Ip2RegionDatabase(loadContentFromFile(filePath));
  const successes = [];
  const failures = [];
  for (const ip of VALIDATION_IPS) {
    try {
      const result = await database.lookup(ip);
      if (!result.raw || result.raw.includes("\uFFFD")) throw new Error("地区文本无效");
      successes.push({ ip, region: result.raw });
    } catch (error) {
      failures.push(`${ip}: ${String(error?.message || error)}`);
    }
  }
  if (successes.length < 2) {
    throw new Error(`ip2region 官方查询验证失败：${failures.join("；") || "测试查询无有效结果"}`);
  }

  return {
    database,
    recordCount: database.recordCount,
    size: database.buffer.length,
    structureVersion: database.structureVersion,
    createdAt: database.createdAt,
    bindingVersion: database.bindingVersion,
    samples: successes
  };
}
