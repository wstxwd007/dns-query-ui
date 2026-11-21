import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CLIENT_DEVICE_TYPES,readClientDeviceTypes,updateClientDeviceTypes,attachBehaviorDeviceTypes } from '../client-note-types.mjs';
import { deviceTypes,inferredDeviceType } from '../src/lib/device-type-display.ts';
const src=(name)=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('container wearable and smart home types are persisted, editable, removable and restorable',()=>{
 const kinds=['container','wearable','smart_home'];
 for(const kind of kinds){
   assert.ok(CLIENT_DEVICE_TYPES.has(kind));
   assert.ok(deviceTypes.some(([key])=>key===kind));
   const saved=updateClientDeviceTypes(Object.create(null),{clientIp:'10.0.0.4',deviceType:kind});
   assert.equal(readClientDeviceTypes(JSON.stringify(saved))['10.0.0.4'],kind);
   const moved=updateClientDeviceTypes(saved,{clientIp:'10.0.0.5',originalClientIp:'10.0.0.4',deviceType:kind});
   assert.equal(moved['10.0.0.4'],undefined);
   assert.equal(moved['10.0.0.5'],kind);
   const cleared=updateClientDeviceTypes(moved,{clientIp:'10.0.0.5',deviceType:'auto'});
   assert.equal(cleared['10.0.0.5'],undefined);
   const enriched=attachBehaviorDeviceTypes({clients:[{clientIp:'10.0.0.4',score:25,guardian:{attention:true}}]},saved);
   assert.equal(enriched.clients[0].deviceType,kind);
   assert.equal(enriched.clients[0].score,25);
 }
});

test('automatic icons are display-only, explicit user selection overrides name inference',()=>{
 const examples={container:'Docker 容器',wearable:'华为 Watch GT',smart_home:'Home Assistant 中枢'};
 for(const [kind,name] of Object.entries(examples)){
  assert.equal(inferredDeviceType({note:name,deviceType:'auto'}),kind);
  assert.equal(inferredDeviceType({note:name,deviceType:'pc'}),'pc');
 }
 assert.equal(inferredDeviceType({note:'RB5009',deviceType:'auto'}),'router');
 assert.equal(inferredDeviceType({note:'华为 Nova 6',deviceType:'auto'}),'phone');
});

test('three new glyphs render local SVG without embedding remote files or updating app scores',()=>{
 const glyph=src('src/components/DeviceGlyph.svelte');
 for(const kind of ['container','wearable','smart_home']) assert.ok(glyph.includes(`kind === "${kind}"`));
 assert.match(glyph,/<svg/);
 assert.ok(!glyph.includes('fetch('));
 const server=src('server.mjs');
 assert.match(server,/client_device_types_json/);
 assert.match(server,/CLIENT_DEVICE_TYPES\.has\(deviceType\)/);
 assert.match(src('src/components/Settings.svelte'),/deviceTypeOptions/);
});

test('management grid cancels inherited second card margin without changing all settings cards',()=>{
 const css=src('src/design-system.css');
 assert.match(css,/\.settings-page \.settings-card\+\.settings-card\{margin-top:16px\}/);
 assert.match(css,/\.settings-page \.analysis-management-grid > \.settings-card \+ \.settings-card\{margin-top:0\}/);
 assert.match(src('src/app.css'),/\.analysis-management-grid > \.management-card \{ align-self:stretch; margin-block:0;/);
});
