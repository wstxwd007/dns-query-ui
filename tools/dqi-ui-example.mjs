// Build a self-contained, public/synthetic UI example from the real Svelte components.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {compile} from 'svelte/compiler';
import {openCandidateForIsolatedTest} from '../dqi-readonly-adapter.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const previous=process.env.DQI_ISOLATED_TEST;process.env.DQI_ISOLATED_TEST='1';
const reader=openCandidateForIsolatedTest({bundleRoot:path.join(root,'tests/fixtures/dqi-v033/cn-priority'),profile:'cn-priority',isolated:true,allowUnsignedCandidate:true});
const metadata=reader.metadata,evidence=reader.matchBatch(['jd.com'],{includeEvidence:true})[0];reader.close();
if(previous===undefined)delete process.env.DQI_ISOLATED_TEST;else process.env.DQI_ISOLATED_TEST=previous;
const entry=`
import{mount,unmount}from'svelte';
import Evidence from './src/components/DqiEvidence.svelte';
import Settings from './src/components/DqiSettings.svelte';
const metadata=${JSON.stringify(metadata)},evidence=${JSON.stringify(evidence)};
const dqi=(status,primaryService=null)=>({status,primaryService,associatedServices:primaryService?[primaryService]:[],purpose:'unknown',profile:'cn-priority',classificationId:metadata.classificationId,matchedEvidenceCount:primaryService?evidence.evidence.length:0,integrityVerified:true,authenticated:false});
const client={services:[{service:'原有内置归属',source:'catalog',samples:[{domain:'jd.com',dqi:dqi('resolved','JD')},{domain:'unknown.example',dqi:dqi('unmatched')},{domain:'ambiguous.example',dqi:dqi('ambiguous')}]}]};
globalThis.fetch=async(url,init)=>{
 if(url==='/api/dqi/status')return Response.json({enabled:true,isolatedAvailable:true,profiles:[{...metadata,status:'active'},{profile:'full',status:'not-loaded'}]});
 if(url==='/api/dqi/evidence')return Response.json(JSON.parse(init.body).domain==='jd.com'?evidence:{evidence:[]});
 throw Error('Offline public fixture only');
};
let privacy=false;let panel;
function render(){if(panel)unmount(panel);panel=mount(Evidence,{target:document.getElementById('evidence'),props:{client,overlay:{enabled:true,status:'ok'},privacy}});}
render();mount(Settings,{target:document.getElementById('settings')});
document.getElementById('privacy').onclick=()=>{privacy=!privacy;render();};
document.getElementById('theme').onclick=()=>{document.documentElement.dataset.theme=document.documentElement.dataset.theme==='dark'?'light':'dark';};
`;
const output=await build({stdin:{contents:entry,loader:'js',resolveDir:root},bundle:true,write:false,format:'iife',platform:'browser',conditions:['browser'],minify:true,plugins:[{name:'actual-dqi-components',setup(b){b.onLoad({filter:/\.svelte$/},async({path:filename})=>({contents:compile(await readFile(filename,'utf8'),{filename,generate:'client',dev:false,css:'external'}).js.code,loader:'js',resolveDir:path.dirname(filename)}));}}]});
const css=await readFile(path.join(root,'src/app.css'),'utf8');
const html=`<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; img-src data:"><title>v4.11.27 · DQI 设备详情示例</title><style>${css}\nmain{max-width:1080px;margin:40px auto;padding:20px}.demo-header{display:flex;align-items:center;justify-content:space-between;gap:20px;margin-bottom:24px}.demo-header h1{font-size:23px}.demo-header p{color:var(--muted);margin-top:10px;line-height:1.7}.demo-actions{display:flex;gap:8px;flex-wrap:wrap}.demo-actions button{padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:var(--surface)}#settings{margin-top:24px}@media(max-width:720px){main{margin:0 auto;padding:16px}.demo-header{align-items:flex-start;flex-direction:column}}</style></head><body><main><header class="demo-header"><div><h1>测试终端 · 服务归属证据</h1><p>v4.11.27 Candidate R1 · 实际组件离线示例<br>公开规则与合成状态，无家庭数据。歧义示例为合成情形。所有交互在本页面内完成。</p></div><div class="demo-actions"><button id="privacy">切换隐私模式</button><button id="theme">切换明暗主题</button></div></header><div id="evidence"></div><div class="settings-body" id="settings"></div></main><script>${output.outputFiles[0].text.replaceAll('</script','<\\/script')}</script></body></html>`;
await mkdir(path.join(root,'docs/dqi-integration'),{recursive:true});
await writeFile(path.join(root,'docs/dqi-integration/ui-example.html'),html);
console.log('Built real-component offline UI example; no external requests or real client data.');
