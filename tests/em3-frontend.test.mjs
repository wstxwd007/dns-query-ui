import assert from 'node:assert/strict';
import test from 'node:test';
import {rowAtOffset, visibleLogWindow} from '../src/lib/visible-log-window.ts';
import {acquireLogo} from '../src/lib/logo-resource.ts';

test('log window includes measured rows, absolute offsets and overscan at both ends', () => {
  const offsets = [0, 60, 160, 225, 410, 510, 610];
  assert.deepEqual(visibleLogWindow([0], 0, 200, 250), {start:0, end:0, before:0, after:0});
  assert.deepEqual(visibleLogWindow(offsets, 170, 60, 15), {start:1, end:4, before:60, after:200});
  assert.deepEqual(visibleLogWindow(offsets, -350, 200, 30), {start:0, end:1, before:0, after:550});
  assert.deepEqual(visibleLogWindow(offsets, 571, 80, 10), {start:5, end:6, before:510, after:0});
  assert.equal(rowAtOffset(offsets, 225), 3);
});

test('DQI logo requests share only the same allowlisted revision while consumers are mounted', async t => {
  const url = '/api/dqi/unified/icon/synthetic.png?v=dqi-unified-' + '1'.repeat(64);
  const switched = url.replace(/1/g, '2');
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (path, request) => {
    requests.push({path, request});
    return new Response(Uint8Array.from([137,80,78,71,13,10,26,10]), {headers:{'Content-Type':'image/png'}});
  });
  assert.equal(acquireLogo('https://example.invalid' + url), null);
  assert.equal(acquireLogo(url.split('?')[0]), null);
  const first = acquireLogo(url);
  const duplicate = acquireLogo(url);
  const newer = acquireLogo(switched);
  assert.strictEqual(first.image, duplicate.image);
  assert.notStrictEqual(first.image, newer.image);
  assert.match(await first.image, /^data:image\/png;base64,/);
  assert.match(await newer.image, /^data:image\/png;base64,/);
  assert.equal(requests.length, 2);
  assert.equal(requests[0].request.credentials, 'same-origin');
  assert.equal(requests[0].request.cache, 'no-cache');
  assert.equal(requests[0].request.redirect, 'error');
  first.release();
  assert.equal(requests[0].request.signal.aborted,false);
  duplicate.release();
  assert.equal(requests[0].request.signal.aborted,true);
  const reopened = acquireLogo(url);
  assert.match(await reopened.image, /^data:image\/png;base64,/);
  assert.equal(requests.length, 3);
  reopened.release();
  newer.release();
});

test('logo fetch rejects data outside the authorized PNG format and server byte limit', async t => {
  const base = '/api/dqi/unified/icon/';
  const revision = '?v=dqi-unified-' + '3'.repeat(64);
  const fixtures = {
    svg: new Response('<svg/>', {headers:{'Content-Type':'image/svg+xml'}}),
    invalid: new Response('invalid image', {headers:{'Content-Type':'image/png'}}),
    oversized: new Response(new Uint8Array(256 * 1024 + 1), {headers:{'Content-Type':'image/png'}})
  };
  t.mock.method(globalThis,'fetch', async path => fixtures[path.slice(base.length,path.indexOf('.png'))]);
  for (const key of Object.keys(fixtures)) {
    const handle = acquireLogo(base + key + '.png' + revision);
    assert.equal(await handle.image, null, key);
    handle.release();
  }
});
