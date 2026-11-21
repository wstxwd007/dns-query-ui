import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CLIENT_DEVICE_TYPES,readClientDeviceTypes,updateClientDeviceTypes,attachBehaviorDeviceTypes} from '../client-note-types.mjs';
import {deviceTypes,inferredDeviceType} from '../src/lib/device-type-display.ts';

const content=file=>readFileSync(new URL(file,import.meta.url),'utf8');

test('monitor replaces printer in selectable device types without dropping legacy iot',()=>{
  const labels=new Map(deviceTypes);
  assert.equal(labels.get('monitor'),'监控设备');
  assert.equal([...labels.values()].some(s=>s.includes('打印机')),false);
  for(const kind of ['monitor','game','tv','container','wearable','smart_home'])assert.ok(CLIENT_DEVICE_TYPES.has(kind));
  assert.ok(CLIENT_DEVICE_TYPES.has('iot'),'old stored values remain valid');
  const note={clientIp:'10.0.0.33',note:'客厅摄像头',deviceType:'monitor'};
  assert.equal(inferredDeviceType(note),'monitor');
  for(const s of ['海康摄像机','大华NVR','小米监控','DVR 录像机','CCTV'])assert.equal(inferredDeviceType({note:s}),'monitor');
  assert.equal(inferredDeviceType({note:'客厅电视'}),'tv');
  assert.equal(inferredDeviceType({note:'PlayStation 5'}),'game');
  assert.equal(inferredDeviceType({note:'办公室打印机'}),'iot','legacy printer descriptions have generic fallback');
});

test('monitor type is persisted per IP and Behavior remains a display-only overlay',()=>{
  const types=updateClientDeviceTypes({}, {clientIp:'10.0.0.22',deviceType:'monitor'});
  assert.equal(readClientDeviceTypes(JSON.stringify(types))['10.0.0.22'],'monitor');
  const payload={clients:[{clientIp:'10.0.0.22',score:25,guardian:{attention:true},current:{actual:23}}]};
  const enriched=attachBehaviorDeviceTypes(payload,types);
  assert.equal(enriched.clients[0].deviceType,'monitor');
  assert.deepEqual(enriched.clients[0].guardian,payload.clients[0].guardian);
  assert.equal(payload.clients[0].deviceType,undefined);
});

test('monitor glyph and settings inline help are accessible without altering the original explanations',()=>{
  const glyph=content('../src/components/DeviceGlyph.svelte');
  const settings=content('../src/components/Settings.svelte');
  const help=content('../src/components/ui/FieldHelp.svelte');
  const css=content('../src/app.css');
  assert.match(glyph,/kind === "monitor"/);
  assert.match(help,/aria-expanded/);
  assert.match(help,/onclick=/);
  assert.match(help,/role="tooltip"/);
  for(const item of ['守护通知窗口','守护通知基线','最低查询量','结果缓存','单域名关注门槛','Telegram 通知'])assert.match(settings,new RegExp(`<FieldHelp label="${item}"`));
  assert.match(css,/\.field-help-popover/);
  assert.match(css,/max-width: min\(260px, calc\(100vw - 70px\)\)/);
});
