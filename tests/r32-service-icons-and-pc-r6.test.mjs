import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {serviceIcon,VETTED_LOCAL_ICON_SLUGS,localIconFor} from '../src/lib/service-icons.ts';
const root=new URL('../',import.meta.url);
const text=p=>readFileSync(new URL(p,root),'utf8');

test('explicit local icon mapping never infers owners from domain/vendor',()=>{
 assert.deepEqual(serviceIcon({known:true,serviceId:'youtube',service:'YouTube'}),{slug:'youtube',candidate:false});
 assert.deepEqual(serviceIcon({known:true,serviceId:'bilibili',service:'哔哩哔哩'}),{slug:'bilibili',candidate:false});
 assert.deepEqual(serviceIcon({known:true,serviceId:'kuaishou',service:'快手'}),{slug:'kuaishou',candidate:false});
 assert.deepEqual(serviceIcon({known:true,serviceId:'douyin',service:'抖音'}),{slug:'douyin',candidate:false});
 assert.equal(serviceIcon({known:false,service:'youtube.com',vendor:'Google',source:'unknown'}),null);
 assert.equal(serviceIcon({known:false,serviceId:'youtube',source:'unknown'}),null);
 assert.equal(serviceIcon({known:true,serviceId:'unknown-infrastructure',vendor:'Google',infrastructure:true}),null);
 assert.deepEqual(serviceIcon({known:true,serviceId:'amap',vendor:'阿里巴巴'}),{slug:'amap',candidate:false});
 assert.deepEqual(serviceIcon({known:true,serviceId:'pinduoduo',service:'拼多多'}),{slug:'pinduoduo',candidate:false});
 assert.deepEqual(serviceIcon({known:true,serviceId:'taobao-tmall',service:'淘宝 / 天猫'}),{slug:'taobao',candidate:false});
 assert.deepEqual(serviceIcon({known:true,serviceId:'baidu',service:'百度'}),{slug:'baidu',candidate:false});
 assert.equal(serviceIcon({known:true,serviceId:'other',service:'YouTube CDN'}),null);
});
test('candidate icon only from explicit association ID, visually marked',()=>{
 assert.deepEqual(serviceIcon({known:false,source:'learned',associationServiceId:'youtube',service:'可能关联 YouTube'}),{slug:'youtube',candidate:true});
 assert.equal(serviceIcon({known:false,source:'learned',service:'YouTube',vendor:'Google'}),null);
 assert.equal(serviceIcon({known:false,source:'learned',associationServiceId:'unknown'}),null);
});
test('all bundled icons exist locally, contain no scripts or external fetch',()=>{
 for(const slug of VETTED_LOCAL_ICON_SLUGS){
  const file=new URL('static/service-icons/'+slug+'.svg',root);
  assert.ok(existsSync(file),slug);
  const svg=readFileSync(file,'utf8');
  assert.match(svg,/Font Awesome Free/);
  assert.match(svg,/License - https:\/\/fontawesome.com\/license\/free/);
  assert.doesNotMatch(svg,/<script|<foreignObject|<image\b|href=|onload=/i);
 }
 assert.match(text('docs/service-icon-attribution.zh-CN.md'),/CC BY 4\.0/);
});
test('brand icons integrated with real service summaries and profile rankings',()=>{
 assert.match(text('src/components/BehaviorVisual.svelte'),/ServiceIcon \{service\} \{privacy\}/);
 assert.match(text('src/components/Behavior.svelte'),/ServiceIcon \{service\} \{privacy\}/);
 assert.match(text('src/components/ui/RemoteIcon.svelte'),/loading="lazy"/);
 assert.match(text('server.mjs'),/getIcon\(slug\.slice\(0,-4\),\{displayOnly:true\}\)/);
 assert.match(text('src/components/ui/ServiceIcon.svelte'),/preferLocal=\{!!localSlug\}/);
 assert.equal(localIconFor('youtube'),'youtube');
 assert.equal(localIconFor('amap'),null);
 assert.equal(localIconFor('unreviewed'),null);
 assert.doesNotMatch(text('src/components/ui/ServiceIcon.svelte'),/https?:\/\//);
});
test('PC and tablet layout splits by actual inspector width, not user agent',()=>{
 const css=text('src/cohesive-theme.css');
 assert.match(css,/\.behavior-detail-scroll\{container-type:inline-size;container-name:behaviorDetail\}/);
 assert.match(css,/@container behaviorDetail \(min-width:850px\)/);
 assert.match(css,/\.portrait-main\{display:grid;grid-template-columns:minmax\(0,1\.03fr\) minmax\(0,\.97fr\)/);
 assert.match(css,/\.portrait-workspace\{grid-template-columns:minmax\(0,1fr\)\}/);
});
