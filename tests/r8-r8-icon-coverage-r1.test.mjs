import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {serviceIcon,localIconFor} from '../src/lib/service-icons.ts';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const assertService=(id,slug)=>assert.deepEqual(serviceIcon({known:true,source:'builtin',serviceId:id}),{slug,candidate:false});
test('maps and common domestic service IDs have explicit icon keys',()=>{
 for(const [id,slug] of Object.entries({
  amap:'amap','baidu-maps':'baidu-maps','tencent-maps':'tencent-maps',
  'taobao-tmall':'taobao',pinduoduo:'pinduoduo',jd:'jd',baidu:'baidu',
  douyin:'douyin',kuaishou:'kuaishou',youku:'youku','tencent-video':'tencent-video',
  iqiyi:'iqiyi',wechat:'weixin',xiaohongshu:'xiaohongshu',
  'tencent-cloud':'tencent-cloud','netease-games':'netease-games'
 })) assertService(id,slug);
});
test('brand logos bundled locally take precedence over candidate pictograms',()=>{
 for(const key of ['youtube','weixin','qq','bilibili','steam','microsoft'])assert.equal(localIconFor(key),key);
 for(const key of ['amap','baidu-maps','tencent-maps','taobao','pinduoduo'])assert.equal(localIconFor(key),null);
 const markup=read('src/components/ui/RemoteIcon.svelte');
 assert.match(markup,/preferLocal && localValid/);
 assert.match(markup,/fallbackKind/);
 assert.doesNotMatch(markup,/src=.['`]https?:\/\//);
});
test('unknown service ID remains unknown; candidate icon does not upgrade identification',()=>{
 assert.equal(serviceIcon({known:false,serviceId:'youtube',vendor:'Google'}),null);
 assert.equal(serviceIcon({known:true,serviceId:'unreviewed',vendor:'Tencent'}),null);
 assert.deepEqual(serviceIcon({known:false,source:'learned',associationServiceId:'amap'}),{slug:'amap',candidate:true});
});
test('server image endpoint remains same-origin, whitelisted and cache-revalidated',()=>{
 const server=read('server.mjs');
 assert.match(server,/unifiedCandidate\.getIcon\(slug\.slice\(0,-4\),\{displayOnly:true\}\)/);
 assert.match(server,/private, no-cache, must-revalidate/);assert.match(server,/iconHashes\?\.\[slug\.slice\(0,-4\)\]/);
 assert.match(server,/X-Content-Type-Options/);
});
