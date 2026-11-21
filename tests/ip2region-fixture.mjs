const HEADER_BYTES = 256;
const VECTOR_BYTES = 256 * 256 * 8;
const INDEX_BYTES = 14;

function ipNumber(ip) {
  return String(ip).split(".").reduce((value, part) => (value * 256 + Number(part)) >>> 0, 0);
}

export function buildIp2RegionXdb(records = [
  { start: "1.0.0.0", end: "1.255.255.255", region: "澳大利亚|昆士兰州|布里斯班|Cloudflare|AU" },
  { start: "8.0.0.0", end: "8.255.255.255", region: "美国|California|Mountain View|Google|US" }
]) {
  const ordered = [...records].sort((a, b) => ipNumber(a.start) - ipNumber(b.start));
  const dataStart = HEADER_BYTES + VECTOR_BYTES;
  const dataBuffers = ordered.map((record) => Buffer.from(record.region, "utf8"));
  const totalDataBytes = dataBuffers.reduce((sum, buffer) => sum + buffer.length, 0);
  // 官方 XDB 文件顺序：Header -> Vector -> 地域信息 -> 二分索引。
  const startIndexPtr = dataStart + totalDataBytes;
  const endIndexPtr = startIndexPtr + (ordered.length - 1) * INDEX_BYTES;
  const xdb = Buffer.alloc(startIndexPtr + ordered.length * INDEX_BYTES);

  xdb.writeUInt16LE(3, 0);
  xdb.writeUInt16LE(1, 2);
  xdb.writeUInt32LE(1785686400, 4);
  xdb.writeUInt32LE(startIndexPtr, 8);
  xdb.writeUInt32LE(endIndexPtr, 12);
  xdb.writeUInt16LE(4, 16);
  xdb.writeUInt16LE(4, 18);

  let dataPointer = dataStart;
  ordered.forEach((record, index) => {
    const bytes = dataBuffers[index];
    bytes.copy(xdb, dataPointer);
    const offset = startIndexPtr + index * INDEX_BYTES;
    xdb.writeUInt32LE(ipNumber(record.start), offset);
    xdb.writeUInt32LE(ipNumber(record.end), offset + 4);
    xdb.writeUInt16LE(bytes.length, offset + 8);
    xdb.writeUInt32LE(dataPointer, offset + 10);
    dataPointer += bytes.length;
  });

  for (let first = 0; first < 256; first += 1) {
    for (let second = 0; second < 256; second += 1) {
      const vectorOffset = HEADER_BYTES + (first * 256 + second) * 8;
      const bucketStart = ipNumber(`${first}.${second}.0.0`);
      const bucketEnd = ipNumber(`${first}.${second}.255.255`);
      const matches = ordered
        .map((record, index) => ({ record, index }))
        .filter(({ record }) => ipNumber(record.start) <= bucketEnd && ipNumber(record.end) >= bucketStart);
      if (!matches.length) continue;
      xdb.writeUInt32LE(startIndexPtr + matches[0].index * INDEX_BYTES, vectorOffset);
      xdb.writeUInt32LE(startIndexPtr + matches[matches.length - 1].index * INDEX_BYTES, vectorOffset + 4);
    }
  }

  return xdb;
}
