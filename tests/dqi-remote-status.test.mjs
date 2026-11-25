import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileUnifiedRemoteStatus } from '../dqi-remote-status.mjs';

const remote = {
  releaseTag: 'dqi-full-current',
  unifiedId: 'unified-abc',
  downloaded: false,
  pointerRefreshNeeded: true,
  publisher: { sequence: 17 }
};

test('reconciles a cached remote inspection after the matching local database is loaded', () => {
  const local = {
    loaded: true,
    current: { unifiedId: 'unified-abc' },
    acceptedSequence: 17
  };
  const result = reconcileUnifiedRemoteStatus(remote, local);
  assert.equal(result.downloaded, true);
  assert.equal(result.pointerRefreshNeeded, false);
  assert.equal(result.releaseTag, remote.releaseTag);
});

test('keeps a newer remote database downloadable when local content differs', () => {
  const local = {
    loaded: true,
    current: { unifiedId: 'unified-old' },
    acceptedSequence: 16
  };
  const result = reconcileUnifiedRemoteStatus(remote, local);
  assert.equal(result.downloaded, false);
  assert.equal(result.pointerRefreshNeeded, true);
});

test('distinguishes an unchanged database with a newer signed pointer', () => {
  const local = {
    loaded: true,
    current: { unifiedId: 'unified-abc' },
    acceptedSequence: 16
  };
  const result = reconcileUnifiedRemoteStatus(remote, local);
  assert.equal(result.downloaded, true);
  assert.equal(result.pointerRefreshNeeded, true);
});

test('does not claim downloaded when no verified local database is loaded', () => {
  const result = reconcileUnifiedRemoteStatus(remote, {
    loaded: false,
    current: { unifiedId: 'unified-abc' },
    acceptedSequence: 17
  });
  assert.equal(result.downloaded, false);
});
