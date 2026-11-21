// Copyright 2022 The Ip2Region Authors. All rights reserved.
// Use of this source code is governed by an Apache-2.0-style
// license that can be found in the LICENSE.md file.
//
// Vendored IPv4-only subset of the official ip2region.js v3.1.8 binding.
// Source: lionsoul2014/ip2region, tag v3.17.0, binding/javascript/util.js.

import fs from 'node:fs';

export const XdbStructure20 = 2;
export const XdbStructure30 = 3;
export const XdbIPv4Id = 4;
export const HeaderInfoLength = 256;
export const VectorIndexRows = 256;
export const VectorIndexCols = 256;
export const VectorIndexSize = 8;

export class Header {
  constructor(buff) {
    this.version = buff.readUInt16LE(0);
    this.indexPolicy = buff.readUInt16LE(2);
    this.createdAt = buff.readUInt32LE(4);
    this.startIndexPtr = buff.readUInt32LE(8);
    this.endIndexPtr = buff.readUInt32LE(12);
    this.ipVersion = buff.readUInt16LE(16);
    this.runtimePtrBytes = buff.readUInt16LE(18);
    this.buff = buff;
  }
}

function parseIpv4Address(value) {
  const parts = String(value).split('.', 4);
  if (parts.length !== 4) throw new Error('invalid ipv4 address');
  const bytes = Buffer.alloc(4);
  for (let index = 0; index < parts.length; index += 1) {
    if (!/^\d{1,3}$/.test(parts[index])) throw new Error(`invalid ipv4 part '${parts[index]}', a valid number expected`);
    const number = Number(parts[index]);
    if (!Number.isInteger(number) || number < 0 || number > 255) {
      throw new Error(`invalid ipv4 part '${parts[index]}' should >= 0 and <= 255`);
    }
    bytes[index] = number & 0xff;
  }
  return bytes;
}

export function parseIP(ipString) {
  const value = String(ipString || '').trim();
  if (value.includes('.') && !value.includes(':')) return parseIpv4Address(value);
  throw new Error(`invalid ip address '${value}'`);
}

export function ipToString(ipBytes) {
  if (!Buffer.isBuffer(ipBytes) || ipBytes.length !== 4) {
    throw new Error('invalid IPv4 bytes');
  }
  return [...ipBytes].join('.');
}

export class Version {
  constructor(id, name, bytes, indexSize, ipCompareFunc) {
    this.id = id;
    this.name = name;
    this.bytes = bytes;
    this.indexSize = indexSize;
    this.ipCompareFunc = ipCompareFunc;
  }

  ipCompare(ip1, ip2) {
    return this.ipCompareFunc(ip1, ip2, 0);
  }

  ipSubCompare(ip1, ip2, offset) {
    return this.ipCompareFunc(ip1, ip2, offset);
  }
}

export const IPv4 = new Version(XdbIPv4Id, 'IPv4', 4, 14, (ip1, buff, offset) => {
  let pointer = offset + ip1.length - 1;
  for (let index = 0; index < ip1.length; index += 1, pointer -= 1) {
    const first = ip1[index] & 0xff;
    const second = buff[pointer] & 0xff;
    if (first < second) return -1;
    if (first > second) return 1;
  }
  return 0;
});

export function loadHeader(fd) {
  const buffer = Buffer.alloc(HeaderInfoLength);
  const readBytes = fs.readSync(fd, buffer, 0, HeaderInfoLength, 0);
  if (readBytes !== HeaderInfoLength) {
    throw new Error(`incomplete read (${readBytes} read, ${HeaderInfoLength} expected)`);
  }
  return new Header(buffer);
}

export function loadHeaderFromFile(dbPath) {
  const fd = fs.openSync(dbPath, 'r');
  try {
    return loadHeader(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function loadContent(fd) {
  const stats = fs.fstatSync(fd);
  const buffer = Buffer.alloc(stats.size);
  const readBytes = fs.readSync(fd, buffer, 0, buffer.length, 0);
  if (readBytes !== stats.size) {
    throw new Error(`incomplete read (${readBytes} read, ${stats.size} expected)`);
  }
  return buffer;
}

export function loadContentFromFile(dbPath) {
  const fd = fs.openSync(dbPath, 'r');
  try {
    return loadContent(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function verify(fd) {
  const header = loadHeader(fd);
  let runtimePtrBytes = 0;
  if (header.version === XdbStructure20) runtimePtrBytes = 4;
  else if (header.version === XdbStructure30) runtimePtrBytes = header.runtimePtrBytes;
  else throw new Error(`invalid structure version ${header.version}`);

  const maxFilePtr = (1n << BigInt(runtimePtrBytes * 8)) - 1n;
  const fileBytes = BigInt(fs.fstatSync(fd).size);
  if (fileBytes > maxFilePtr) {
    throw new Error(`xdb file exceeds the maximum supported bytes: ${maxFilePtr}`);
  }

  const ipVersion = header.version === XdbStructure20 ? XdbIPv4Id : header.ipVersion;
  if (ipVersion !== XdbIPv4Id) throw new Error(`invalid xdb ip version ${ipVersion}, IPv4 expected`);
  return header;
}

export function verifyFromFile(dbPath) {
  const fd = fs.openSync(dbPath, 'r');
  try {
    return verify(fd);
  } finally {
    fs.closeSync(fd);
  }
}
