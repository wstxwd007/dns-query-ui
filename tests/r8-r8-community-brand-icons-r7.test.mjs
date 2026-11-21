import test from 'node:test';
import assert from 'node:assert/strict';
import {serviceIcon,localIconFor} from '../src/lib/service-icons.ts';

test('curated external brands use exact IDs; candidate nature preserved', () => {
  for (const brand of ['spotify','discord','instagram','telegram','plex']) {
    assert.deepEqual(serviceIcon({known:true,source:'builtin',serviceId:brand}),{slug:brand,candidate:false});
    assert.deepEqual(serviceIcon({known:false,source:'learned',associationServiceId:brand}),{slug:brand,candidate:true});
    assert.equal(localIconFor(brand),null); // allow verified Unified Full PNG
  }
});

test('brand art never turns an unknown service into known evidence', () => {
  assert.equal(serviceIcon({known:false,source:'unknown',serviceId:'spotify'}),null);
  assert.equal(serviceIcon({known:true,serviceId:'unknown-brand'}),null);
  assert.equal(localIconFor('amap'),null); // remote reviewed logo or category fallback
});
