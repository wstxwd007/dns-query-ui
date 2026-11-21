import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {compile} from 'svelte/compiler';
import {r3BehaviorFixture} from './helpers/dqi-r3-fixture.mjs';
import {installFakeDom,elementsByTag} from './helpers/fake-dom.mjs';
let compiledComponents;
async function components(){
  if(compiledComponents)return compiledComponents;
  const root=new URL('..',import.meta.url).pathname;
  const result=await build({stdin:{contents:'export{default as Scope}from"./tests/helpers/BasisScope.svelte";export{default as Basis}from"./src/components/RecognitionBasis.svelte";export{default as Visual}from"./src/components/BehaviorVisual.svelte";export{default as Evidence}from"./src/components/DqiEvidence.svelte";export{default as Settings}from"./src/components/DqiSettings.svelte";export{default as Behavior}from"./src/components/Behavior.svelte";export{mount,tick,unmount}from"svelte";',loader:'js',resolveDir:root},bundle:true,write:false,format:'esm',platform:'browser',conditions:['browser'],plugins:[{name:'svelte-dqi-dom',setup(b){b.onLoad({filter:/\.svelte$/},async({path:filename})=>({contents:compile(await readFile(filename,'utf8'),{filename,generate:'client',dev:false,fragments:'tree',css:'external'}).js.code,loader:'js',resolveDir:path.dirname(filename)}));}}]});
  return compiledComponents=import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
}
async function settle(tick){for(let i=0;i<6;i++){await tick();await new Promise(r=>setTimeout(r,0));}}
const dqi=(status,service=null)=>({status,primaryService:service,associatedServices:service?[service]:[],purpose:'unknown',profile:'cn-priority',classificationId:'public-fixture',matchedEvidenceCount:service?1:0,integrityVerified:true,authenticated:false});
const client={services:[{service:'现有服务',source:'learned',samples:[{domain:'jd.com',dqi:dqi('resolved','JD')},{domain:'unknown.example',dqi:dqi('unmatched')},{domain:'ambiguous.example',dqi:dqi('ambiguous')}]}]};
test('real evidence component: desktop/mobile selection, neutral unknown, lazy cached evidence and privacy',async()=>{
  const {document,window}=installFakeDom({width:1440});const{Evidence,mount,tick,unmount}=await components();let calls=0;
  globalThis.fetch=async()=>{calls++;return Response.json({evidence:[{domain:'jd.com',service:'JD',match_mode:'suffix',source_id:'public-test',upstream_ref:'public-rule/jd.com'}]});};
  const target=document.createElement('div');document.body.appendChild(target);
  const app=mount(Evidence,{target,props:{client,overlay:{enabled:true,status:'ok'}}});
  try{
    await settle(tick);assert.equal(calls,0);assert.equal(target.querySelectorAll('.dqi-sample-list').length,0);assert.match(target.textContent,/唯一候选归属 1 \/ 3/);
    const button=s=>elementsByTag(target,'button').find(b=>b.textContent.includes(s));
    button('查看匹配依据').click();await settle(tick);assert.match(target.textContent,/可能关联 JD/);assert.match(target.textContent,/本机学习/);
    button('展开原始依据').click();await settle(tick);assert.equal(calls,1);assert.match(target.textContent,/public-test/);
    button('展开原始依据').click();await settle(tick);assert.equal(calls,1);
    window.innerWidth=390;button('unknown.example').click();await settle(tick);assert.match(target.textContent,/不指定/);assert.equal(calls,1);
    assert.match(target.textContent,/未匹配 · 中性/);assert.doesNotMatch(target.textContent,/高风险/);
    button('ambiguous.example').click();await settle(tick);assert.match(target.textContent,/存在归属歧义/);
    assert.equal(elementsByTag(target,'button').filter(b=>b.getAttribute('aria-pressed')==='true').length,1);
    assert.equal(calls,1);
  }finally{await unmount(app);}
  const hidden=mount(Evidence,{target,props:{client,overlay:{enabled:true,status:'ok'},privacy:true}});
  try{await settle(tick);elementsByTag(target,'button').find(b=>b.textContent==='查看匹配依据').click();await settle(tick);elementsByTag(target,'button').find(b=>b.textContent==='展开原始依据').click();await settle(tick);assert.doesNotMatch(target.textContent,/jd\.com|public-rule/);assert.match(target.textContent,/已隐藏规则域名/);}finally{await unmount(hidden);}
  const off=mount(Evidence,{target,props:{client,overlay:null}});await settle(tick);assert.equal(target.textContent,'');await unmount(off);
});
test('settings component shows both profile identities and disabled production; no mutation endpoint',async()=>{
  const {document}=installFakeDom({width:390});const{Settings,mount,tick,unmount}=await components();const urls=[];
  globalThis.fetch=async(url,init)=>{urls.push([url,init?.method||'GET']);return Response.json({enabled:false,isolatedAvailable:false,profiles:['cn-priority','full'].map(profile=>({profile,status:'not-loaded'}))});};
  const target=document.createElement('div');document.body.appendChild(target);const app=mount(Settings,{target});
  try{await settle(tick);assert.match(target.textContent,/Unified Full/);assert.match(target.textContent,/未认证 \/ 未配置固定公钥 · 不启用可信在线更新/);assert.match(target.textContent,/签名不代表分类准确或获得儿童守护授权/);assert.deepEqual(urls,[['/api/dqi/unified/status','GET'],['/api/dqi/status','GET'],['/api/dqi/unified/source-config','GET']]);}finally{await unmount(app);}
});
test('R3.1 real Behavior clicks keep all six tabs, inline candidate attribution, collapsed evidence, logs and return navigation',async()=>{
  const {document,window}=installFakeDom({width:390});const{Behavior,mount,tick,unmount}=await components();const fixture=await r3BehaviorFixture();assert.equal(fixture.queries,3);
  globalThis.fetch=async(url)=>{assert.match(String(url),/^\/api\/behavior\?/);return Response.json(fixture.overlay);};
  const target=document.createElement('div');document.body.appendChild(target);const opened=[];
  const app=mount(Behavior,{target,props:{onOpenLogs:filters=>opened.push(filters),onOpenSettings:()=>{}}});
  const button=label=>elementsByTag(target,'button').find(b=>b.textContent.trim()===label);
  try{
    await settle(tick);const row=target.querySelectorAll('.behavior-row')[0];row.click();await settle(tick);
    assert.equal(document.activeElement,target.querySelectorAll('.behavior-detail-modal')[0]);
    assert.equal(elementsByTag(target,'button').filter(b=>b.getAttribute('role')==='tab').length,6);
    assert.equal(target.querySelectorAll('.dqi-candidate-clues').length,0);assert.equal(target.querySelectorAll('.visual-ring').length,0);assert.equal(target.querySelectorAll('.profile-zone').length,6);assert.equal(target.querySelectorAll('.profile-main-detail').length,1);assert.ok(target.querySelectorAll('.recognition-basis').length>0);assert.equal(target.querySelectorAll('.recognition-content').length,0);
    button('网站与服务').click();await settle(tick);assert.equal(target.querySelectorAll('.dqi-sample-list').length,0);
    assert.equal(target.querySelectorAll('.dqi-service-summary').length,0);assert.ok(target.querySelectorAll('.recognition-basis').length>0);
    assert.match(target.querySelectorAll('.dqi-attribution').map(x=>x.textContent).join(' '),/待核对（不同归属）/);
    button('新域名').click();await settle(tick);assert.match(target.textContent,/可能关联 Steam（候选）/);assert.match(target.textContent,/内置：京东/);
    button('异常').click();await settle(tick);assert.match(target.textContent,/判断依据与偏移分/);button('儿童守护').click();await settle(tick);assert.match(target.textContent,/儿童守护/);
    button('DNS 指标').click();await settle(tick);assert.match(target.textContent,/DNS 指标/);
    button('网站与服务').click();await settle(tick);
    const details=target.querySelectorAll('.recognition-basis')[0];details.open=true;details.dispatchEvent(new Event('toggle'));await settle(tick);
    assert.equal(target.querySelectorAll('.recognition-content').length,1);assert.equal(target.querySelectorAll('.dqi-sample-list').length,0);
    elementsByTag(target,'button').find(b=>b.textContent==='查看原始 DNS 日志').click();await settle(tick);assert.equal(opened.length,1);assert.equal(opened[0].clientIp,'192.0.2.10');assert.ok(opened[0].domain);assert.equal(target.querySelectorAll('.behavior-detail-modal').length,0);
    row.click();await settle(tick);for(const listener of window.listeners.get('popstate')||[])listener({state:{dnsQueryUi:true,view:'behavior',layer:''}});await settle(tick);assert.equal(target.querySelectorAll('.behavior-detail-modal').length,0);assert.equal(document.activeElement,row);
    row.click();await settle(tick);let backCalls=0;history.back=()=>{backCalls++;};
    for(const listener of window.listeners.get('keydown')||[])listener({key:'Escape',preventDefault(){}});assert.equal(backCalls,1);
    for(const listener of window.listeners.get('popstate')||[])listener({state:{dnsQueryUi:true,view:'behavior',layer:''}});await settle(tick);
  }finally{await unmount(app);}
});
test('R3 sync UI distinguishes a loaded offline database from a failed connection attempt and retained online success',async()=>{
  const {document}=installFakeDom({width:390});const{Settings,mount,tick,unmount}=await components();
  globalThis.fetch=async()=>Response.json({enabled:true,profiles:[],github:{configured:true,source:'public-fixture',databaseLoaded:true,cache:{generatedAt:'2026-10-30T00:00:00Z',loadedFrom:'cache'},lastOnlineSuccess:{at:'2026-10-30T01:00:00Z'},lastAttempt:{at:'2026-10-31T01:00:00Z',status:'failed',stage:'connect',operation:'artifact_list',errorCode:'UND_ERR_CONNECT_TIMEOUT'}}});
  const target=document.createElement('div');document.body.appendChild(target);const app=mount(Settings,{target});
  try{await settle(tick);assert.match(target.textContent,/已加载（离线缓存）/);assert.match(target.textContent,/上次在线成功/);assert.match(target.textContent,/网络连接 · UND_ERR_CONNECT_TIMEOUT/);assert.match(target.textContent,/未签名|并非已签名/);}finally{await unmount(app);}
});
test('R3 existing API payload without DQI stays usable; privacy also masks unknown-service roots',async()=>{
  const {document}=installFakeDom({width:390});const{Behavior,mount,tick,unmount}=await components();const fixture=await r3BehaviorFixture();
  globalThis.fetch=async()=>Response.json(fixture.base);
  const target=document.createElement('div');document.body.appendChild(target);const app=mount(Behavior,{target,props:{privacy:true,onOpenLogs:()=>{},onOpenSettings:()=>{}}});
  const button=label=>elementsByTag(target,'button').find(b=>b.textContent.trim()===label);
  try{
    await settle(tick);target.querySelectorAll('.behavior-row')[0].click();await settle(tick);button('网站与服务').click();await settle(tick);
    assert.doesNotMatch(target.textContent,/哔哩哔哩|京东|bilibili/i);assert.match(target.textContent,/已隐藏服务/);assert.equal(target.querySelectorAll('.dqi-evidence').length,0);assert.doesNotMatch(target.textContent,/192\.0\.2\.10|sdk\.example\.org|合成测试终端/);
    button('新域名').click();await settle(tick);assert.doesNotMatch(target.textContent,/sdk\.example\.org|example\.org/);assert.match(target.textContent,/新出现域名/);
  }finally{await unmount(app);}
});

test('R31 real inline basis stays scoped, default closed, lazy and cached; privacy masks domain roots',async()=>{
 const{document}=installFakeDom({width:390});const{Basis,mount,tick,unmount}=await components();let calls=0;
 globalThis.fetch=async(url,init)=>{calls++;assert.equal(url,'/api/dqi/evidence');assert.deepEqual(JSON.parse(init.body),{domain:'jd.com'});return Response.json({evidence:[{service:'JD',domain:'jd.com',match_mode:'exact',source_id:'public',upstream_ref:'data/jd:1'}]});};
 const target=document.createElement('div');document.body.appendChild(target);
 const app=mount(Basis,{target,props:{samples:client.services[0].samples.slice(0,1),descriptor:{service:'private.example.org',known:false},privacy:true}});
 try{await settle(tick);assert.equal(calls,0);assert.doesNotMatch(target.textContent,/jd.com|private.example.org/);
 const details=target.querySelectorAll('details')[0];details.open=true;details.dispatchEvent(new Event('toggle'));await settle(tick);assert.equal(calls,0);assert.doesNotMatch(target.textContent,/jd.com|private.example.org|unknown.example/);
 const read=elementsByTag(target,'button').find(b=>b.textContent==='读取当前域名匹配规则');read.click();await settle(tick);assert.equal(calls,1);read.click();await settle(tick);assert.equal(calls,1);assert.match(target.textContent,/精确匹配/);assert.doesNotMatch(target.textContent,/data\/jd|jd\.com/);
 }finally{await unmount(app);}
});
test('R31 all requested widths render real metrics and six tabs without evidence navigation (DOM contracts, not visual browser QA)',async()=>{
 const{Behavior,mount,tick,unmount}=await components();const fixture=await r3BehaviorFixture();
 for(const width of [320,360,390,768,820,1024,1280,1440,1920]){const{document}=installFakeDom({width});globalThis.fetch=async()=>Response.json(fixture.overlay);const target=document.createElement('div');document.body.appendChild(target);const app=mount(Behavior,{target,props:{onOpenLogs:()=>{},onOpenSettings:()=>{}}});
 try{await settle(tick);target.querySelectorAll('.behavior-row')[0].click();await settle(tick);assert.equal(target.querySelectorAll('.visual-kpis')[0].children.length,4,String(width));assert.equal(elementsByTag(target,'button').filter(b=>b.getAttribute('role')==='tab').length,6);assert.equal(target.querySelectorAll('.dqi-evidence').length,0);assert.equal(target.querySelectorAll('.recognition-content').length,0);assert.equal(target.querySelectorAll('.profile-main-detail')[0].getAttribute('data-active-section'),'services');}finally{await unmount(app);}}
});

test('R32 six portrait entries update exactly one main panel at every requested width and theme',async()=>{
 const{Visual,mount,tick,unmount}=await components();const fixture=await r3BehaviorFixture();const client=fixture.overlay.clients[0];
 for(const width of[320,360,390,430,600,768,820,1024,1280,1440,1920])for(const theme of['light','dark']){
 const{document}=installFakeDom({width});document.documentElement?.setAttribute('data-theme',theme);const target=document.createElement('div');document.body.appendChild(target);const opened=[];let requests=0;globalThis.fetch=async()=>{requests++;return Response.json({});};
 const app=mount(Visual,{target,props:{client,windowLabel:'24 小时',onOpenLogs:(domain,filters)=>opened.push({domain,filters})}});
 try{await settle(tick);const buttons=target.querySelectorAll('.profile-zone');assert.equal(buttons.length,6);assert.equal(requests,0);assert.equal(target.querySelectorAll('.visual-ring').length,0);
 const expected=['services','infrastructure','history','domains','guardian','anomalies'];for(let i=0;i<6;i++){buttons[i].click();await settle(tick);const panels=target.querySelectorAll('.profile-main-detail');assert.equal(panels.length,1);assert.equal(panels[0].getAttribute('data-active-section'),expected[i],width+'/'+theme);assert.equal(buttons.filter(b=>b.getAttribute('aria-pressed')==='true').length,1);assert.equal(target.querySelectorAll('.recognition-content').length,0);}
 assert.match(target.textContent,/数量、单位与分母不同，不能相加/);elementsByTag(target,'button').find(b=>b.textContent==='慢查询').click();await settle(tick);assert.deepEqual(opened[0],{domain:undefined,filters:{diagnostic:'warning_slow'}});assert.equal(requests,0);
 const event=new Event('keydown');event.key='Home';buttons[5].dispatchEvent(event);await settle(tick);assert.equal(target.querySelectorAll('.profile-main-detail')[0].getAttribute('data-active-section'),'services');assert.ok(document.activeElement===buttons[0],'keyboard focus follows the selected functional entry');
 }finally{await unmount(app);}}
});
test('R32 hides empty evidence entries and scopes visible evidence to the current project',async()=>{
 const{document}=installFakeDom({width:390});const{Basis,mount,tick,unmount}=await components();const target=document.createElement('div');document.body.appendChild(target);
 for(const props of[{samples:[],descriptor:{known:true}},{samples:[{domain:'unknown.example',dqi:{status:'unmatched',matchedEvidenceCount:0}}],descriptor:{known:false}}]){const app=mount(Basis,{target,props});await settle(tick);assert.equal(target.querySelectorAll('.recognition-basis').length,0);await unmount(app);}
});

test('R32 project changes and closing disclosures abort pending evidence and ignore stale completions',async()=>{
 const{document}=installFakeDom({width:390});const{Scope,mount,tick,unmount}=await components();const target=document.createElement('div');document.body.appendChild(target);let release,aborted=false,calls=0;
 globalThis.fetch=async(url,init)=>{calls++;if(calls===1){init.signal.addEventListener('abort',()=>aborted=true);return await new Promise(resolve=>release=()=>resolve(Response.json({evidence:[{domain:'first.example.org',service:'STALE',match_mode:'exact'}]})));}return Response.json({evidence:[{domain:'second.example.org',service:'Second only',match_mode:'exact'}]});};
 const row=domain=>({domain,actual:3,count:3,blocked:0,dqi:dqi('resolved','Demo')});const app=mount(Scope,{target,props:{first:[row('first.example.org')],second:[row('second.example.org')]}});
 try{await settle(tick);let box=target.querySelectorAll('.recognition-basis')[0];box.open=true;box.dispatchEvent(new Event('toggle'));await settle(tick);elementsByTag(target,'button').find(b=>b.textContent==='读取当前域名匹配规则').click();await settle(tick);assert.equal(calls,1);
 elementsByTag(target,'button').find(b=>b.textContent==='切换项目').click();await settle(tick);assert.equal(aborted,true);assert.equal(target.querySelectorAll('.recognition-content').length,0);release();await settle(tick);assert.doesNotMatch(target.textContent,/STALE|first.example.org/);
 box=target.querySelectorAll('.recognition-basis')[0];box.open=true;box.dispatchEvent(new Event('toggle'));await settle(tick);elementsByTag(target,'button').find(b=>b.textContent==='读取当前域名匹配规则').click();await settle(tick);assert.match(target.textContent,/Second only/);assert.doesNotMatch(target.textContent,/STALE|first.example.org/);
 box.open=false;box.dispatchEvent(new Event('toggle'));await settle(tick);assert.equal(target.querySelectorAll('.recognition-content').length,0);
 }finally{await unmount(app);}
});

test('R32 sync failures show Chinese reason hints alongside raw network codes and retained cache',async()=>{
 const {Settings,mount,tick,unmount}=await components();
 for(const [stage,errorCode,reasonCode,hint]of [['connect','UND_ERR_CONNECT_TIMEOUT','DQI_GITHUB_CONNECT_TIMEOUT',/核对出站网络、代理和防火墙/],['tls','CERT_HAS_EXPIRED','DQI_GITHUB_TLS_FAILED',/核对 NAS 时间和 CA 信任链/]]){
  const {document}=installFakeDom({width:390});globalThis.fetch=async()=>Response.json({enabled:true,profiles:[],github:{configured:true,databaseLoaded:true,cache:{loadedFrom:'cache'},lastAttempt:{at:'2026-11-03T00:00:00Z',status:'failed',stage,operation:'artifact_list',errorCode,reasonCode}}});
  const target=document.createElement('div');document.body.appendChild(target);const app=mount(Settings,{target});try{await settle(tick);assert.match(target.textContent,hint);assert.match(target.textContent,/已加载（离线缓存）/);assert.ok(target.textContent.includes(errorCode));}finally{await unmount(app);}
 }
});
