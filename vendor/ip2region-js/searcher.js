// Copyright 2022 The Ip2Region Authors. All rights reserved.
// Use of this source code is governed by an Apache-2.0-style
// license that can be found in the LICENSE.md file.
//
// Vendored from the official ip2region.js v3.1.8 binding.
// Source: lionsoul2014/ip2region, tag v3.17.0, binding/javascript/searcher.js.

import fs from 'node:fs';
import { parseIP, HeaderInfoLength, VectorIndexCols, VectorIndexSize, ipToString } from './util.js';

export class Searcher {
  constructor(version, dbPath, vectorIndex, cBuffer) {
    this.ioCount = 0;
    this.dbPath = dbPath;
    this.version = version;
    if (cBuffer != null) {
      this.handle = null;
      this.vectorIndex = null;
      this.cBuffer = cBuffer;
    } else {
      this.handle = fs.openSync(dbPath, 'r');
      this.vectorIndex = vectorIndex;
      this.cBuffer = null;
    }
  }

  getIPVersion() {
    return this.version;
  }

  getIOCount() {
    return this.ioCount;
  }

  async search(ip) {
    const ipBytes = Buffer.isBuffer(ip) ? ip : parseIP(ip);
    if (ipBytes.length !== this.version.bytes) {
      throw new Error(`invalid ip address '${ipToString(ipBytes)}' (${this.version.name} expected)`);
    }

    this.ioCount = 0;
    let startPointer = 0;
    let endPointer = 0;
    const first = ipBytes[0];
    const second = ipBytes[1];
    const vectorOffset = first * VectorIndexCols * VectorIndexSize + second * VectorIndexSize;
    if (this.vectorIndex != null) {
      startPointer = this.vectorIndex.readUint32LE(vectorOffset);
      endPointer = this.vectorIndex.readUint32LE(vectorOffset + 4);
    } else if (this.cBuffer != null) {
      startPointer = this.cBuffer.readUint32LE(HeaderInfoLength + vectorOffset);
      endPointer = this.cBuffer.readUint32LE(HeaderInfoLength + vectorOffset + 4);
    } else {
      const vector = Buffer.alloc(VectorIndexSize);
      this.read(HeaderInfoLength + vectorOffset, vector);
      startPointer = vector.readUInt32LE(0);
      endPointer = vector.readUInt32LE(4);
    }

    if (startPointer === 0 || endPointer === 0) return '';

    const bytes = ipBytes.length;
    const dataOffset = ipBytes.length << 1;
    const indexSize = this.version.indexSize;
    const index = Buffer.alloc(indexSize);
    let dataLength = 0;
    let dataPointer = 0;
    let low = 0;
    let high = (endPointer - startPointer) / indexSize;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const pointer = startPointer + middle * indexSize;
      this.read(pointer, index);
      if (this.version.ipSubCompare(ipBytes, index, 0) < 0) {
        high = middle - 1;
      } else if (this.version.ipSubCompare(ipBytes, index, bytes) > 0) {
        low = middle + 1;
      } else {
        dataLength = index.readUint16LE(dataOffset);
        dataPointer = index.readUint32LE(dataOffset + 2);
        break;
      }
    }

    if (dataLength === 0) return '';
    const region = Buffer.alloc(dataLength);
    this.read(dataPointer, region);
    return region.toString('utf8');
  }

  read(offset, buffer) {
    if (this.cBuffer != null) {
      this.cBuffer.copy(buffer, 0, offset, offset + buffer.length);
      return;
    }
    this.ioCount += 1;
    const readBytes = fs.readSync(this.handle, buffer, 0, buffer.length, offset);
    if (readBytes !== buffer.length) {
      throw new Error(`incomplete read: read bytes should be ${buffer.length}`);
    }
  }

  close() {
    if (this.handle != null) fs.closeSync(this.handle);
  }
}

export function newWithBuffer(version, cBuffer) {
  return new Searcher(version, null, null, cBuffer);
}
