import test from 'node:test';
import assert from 'node:assert/strict';
import {
  readClientDeviceIdentities, ensureClientDeviceIdentities, updateClientDeviceIdentities
} from '../client-device-identity.mjs';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

test('reads only valid local UUID mappings and tolerates malformed settings', () => {
  assert.deepEqual({ ...readClientDeviceIdentities(JSON.stringify({
    '10.0.0.8': A, '10.0.0.9': 'not-an-id', '': B
  })) }, { '10.0.0.8': A });
  assert.deepEqual({ ...readClientDeviceIdentities('{broken') }, {});
});

test('creates an identity once and preserves it across note edits', () => {
  const first = ensureClientDeviceIdentities({}, ['10.0.0.8'], () => A);
  const second = ensureClientDeviceIdentities(first, ['10.0.0.8'], () => B);
  assert.equal(second['10.0.0.8'], A);
});

test('moves the stable identity when a manually noted client IP is changed', () => {
  const moved = updateClientDeviceIdentities({ '10.0.0.8': A }, {
    originalClientIp: '10.0.0.8', clientIp: '10.0.0.18'
  });
  assert.equal(moved['10.0.0.8'], undefined);
  assert.equal(moved['10.0.0.18'], A);
});

test('creates independent identities for different clients', () => {
  const ids = [A, B];
  const result = ensureClientDeviceIdentities({}, ['10.0.0.8', '10.0.0.9'], () => ids.shift());
  assert.notEqual(result['10.0.0.8'], result['10.0.0.9']);
});
