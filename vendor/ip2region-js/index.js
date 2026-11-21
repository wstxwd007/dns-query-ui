// Copyright 2022 The Ip2Region Authors. All rights reserved.
// Official ip2region.js v3.1.8 IPv4-only vendored entry point.

export {
  Header,
  Version,
  IPv4,
  XdbStructure20,
  XdbStructure30,
  XdbIPv4Id,
  HeaderInfoLength,
  VectorIndexRows,
  VectorIndexCols,
  VectorIndexSize,
  parseIP,
  ipToString,
  loadHeader,
  loadHeaderFromFile,
  loadContent,
  loadContentFromFile,
  verify,
  verifyFromFile
} from './util.js';

export { Searcher, newWithBuffer } from './searcher.js';
