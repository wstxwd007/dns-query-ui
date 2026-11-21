// Rebuild the offline R3 demo using actual components and synthetic Behavior output only.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';import {compile} from 'svelte/compiler';
import {r3BehaviorFixture} from '../tests/helpers/dqi-r3-fixture.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const fixture=await r3BehaviorFixture();
const entry=`
import{mount,unmount}from'svelte';
import Behavior from './src/components/Behavior.svelte';import Settings from './src/components/DqiSettings.svelte';
const fixture=${JSON.stringify(fixture)};let privacy=false,mode='online';let app,settings;
globalThis.fetch=async(url,init)=>{
 if(url.startsWith('/api/behavior?'))return Response.json(mode==='off'?fixture.base:fixture.overlay);
 if(url==='/api/dqi/status')return Response.json({enabled:mode!=='off',profiles:[],github:{configured:true,databaseLoaded:mode!=='off',source:'离线合成 UI fixture',cache:{generatedAt:'2026-10-30T00:00:00Z',loadedFrom:mode==='offline'?'cache':'online'},lastOnlineSuccess:{at:'2026-10-30T01:00:00Z'},lastAttempt:{at:'2026-10-31T01:00:00Z',status:mode==='offline'?'failed':'success',stage:mode==='offline'?'connect':'complete',operation:'artifact_list',errorCode:mode==='offline'?'UND_ERR_CONNECT_TIMEOUT':null}}});
 if(url==='/api/dqi/evidence'){const domain=JSON.parse(init.body).domain;const row=fixture.overlay.clients[0].newDomains.find(row=>row.domain===domain);return Response.json({evidence:row?.dqi.primaryService?[{domain,service:row.dqi.primaryService,match_mode:'exact',source_id:'synthetic-r3',upstream_ref:'fixture/no-real-traffic'}]:[]});}
 throw Error('Offline fixture only');
};
function render(){if(app)unmount(app);if(settings)unmount(settings);app=mount(Behavior,{target:document.getElementById('behavior'),props:{privacy,onOpenLogs:filters=>{document.getElementById('result').textContent=privacy?'已选择日志筛选（隐私模式）':'已选择本地日志筛选：'+JSON.stringify(filters);},onOpenSettings:()=>document.getElementById('settings').scrollIntoView({behavior:'smooth'})}});settings=mount(Settings,{target:document.getElementById('settings')});}
render();document.getElementById('theme').onclick=()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';};
document.getElementById('privacy').onclick=()=>{privacy=!privacy;document.getElementById('result').textContent='';render();};
document.getElementById('mode').onchange=event=>{mode=event.target.value;render();};
`;
const result=await build({stdin:{contents:entry,loader:'js',resolveDir:root},bundle:true,write:false,format:'iife',platform:'browser',conditions:['browser'],minify:true,plugins:[{name:'r3-real-svelte-components',setup(b){b.onLoad({filter:/\.svelte$/},async({path:filename})=>({contents:compile(await readFile(filename,'utf8'),{filename,generate:'client',dev:false,css:'external'}).js.code,loader:'js',resolveDir:path.dirname(filename)}));}}]});
const css=await readFile(path.join(root,'src/app.css'),'utf8');
const html=`<!doctype html><html lang="zh-CN" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'unsafe-inline';style-src 'unsafe-inline';connect-src 'none';img-src data:"><title>DNS Query UI · R3 合成界面回归示例</title><style>${css}\nmain{max-width:1280px;margin:auto;padding:20px}.demo-head{display:grid;gap:12px;margin-bottom:20px}.demo-head h1{font-size:20px}.demo-head p{font-size:12px;line-height:1.6;color:var(--text-soft)}.demo-actions{display:flex;gap:8px;flex-wrap:wrap}.demo-actions button,.demo-actions select{min-height:44px;padding:8px;border:1px solid var(--border-strong);border-radius:8px;color:var(--text);background:var(--surface-2)}#settings{margin-top:24px}#result{overflow-wrap:anywhere;color:var(--text-soft);font-size:12px;padding:10px 0}@media(max-width:700px){main{padding:12px}}</style></head><body><main><header class="demo-head"><h1>R3 · 设备行为与候选归属对照</h1><p>使用实际 Behavior / DQI 组件。全部为合成数据，包含刻意构造的冲突、歧义与无效样本，不代表真实分类结果。点击测试设备查看五个页签；页面不联网。</p><div class="demo-actions"><button id="theme">切换深浅主题</button><button id="privacy">切换隐私模式</button><label>场景 <select id="mode"><option value="online">候选已加载</option><option value="offline">连接失败 · 缓存可用</option><option value="off">DQI 关闭 / 旧数据</option></select></label></div></header><div id="behavior"></div><p id="result" role="status"></p><div class="settings-body" id="settings"></div></main><script>${result.outputFiles[0].text.replaceAll('</script','<\\/script')}</script></body></html>`;
const target=path.join(root,'docs/dqi-r3');await mkdir(target,{recursive:true});await writeFile(path.join(target,'ui-example.html'),html);
console.log('R3 offline example built from real components; synthetic data only, no external requests.');
