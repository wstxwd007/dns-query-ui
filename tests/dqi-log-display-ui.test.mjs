import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {compile} from 'svelte/compiler';
import {installFakeDom} from './helpers/fake-dom.mjs';

test('single DNS service label, provider vs App logo, local override and privacy in actual Svelte component',async()=>{
  const {document}=installFakeDom({width:390});
  const root=fileURLToPath(new URL('..',import.meta.url));
  const result=await build({stdin:{contents:'export{default as Display}from"./src/components/ui/DqiLogDisplay.svelte";export{mount,tick,unmount}from"svelte";',loader:'js',resolveDir:root},bundle:true,write:false,format:'esm',platform:'browser',conditions:['browser'],plugins:[{name:'svelte-log-display-dom',setup(b){b.onLoad({filter:/\.svelte$/},async({path:filename})=>({contents:compile(await readFile(filename,'utf8'),{filename,generate:'client',dev:false,fragments:'tree',css:'external'}).js.code,loader:'js',resolveDir:path.dirname(filename)}));}}]});
  const {Display,mount,tick,unmount}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
  const apple={known:true,source:'builtin',service:'Apple',serviceId:'apple-device',categoryLabel:'系统',roleLabel:'系统服务'};
  const display={status:'documented_service',label:'Apple 系统更新目录',purposeLabel:'软件更新',logoKey:null,providerLogoKey:'apple',notUsageEvidence:true};
  const cases=[
    {props:{descriptor:apple,display},includes:/Apple 系统更新目录[\s\S]*软件更新[\s\S]*提供方[\s\S]*本机分类：Apple/,image:'/service-icons/apple.svg',dqi:true},
    {props:{descriptor:apple,display:{...display,label:'Apple'}},includes:/Apple[\s\S]*软件更新/,excludes:/本机分类：/,image:'/service-icons/apple.svg',dqi:true},
    {props:{descriptor:{known:false},display:{...display,label:'哔哩哔哩',logoKey:'bilibili',providerLogoKey:null}},includes:/哔哩哔哩/,image:'/api/dqi/unified/icon/bilibili.png',dqi:true},
    {props:{descriptor:{...apple,source:'custom',service:'自定义'},display},includes:/自定义/,excludes:/Apple 系统更新目录|提供方/,dqi:false},
    {props:{descriptor:apple,display,privacy:true},includes:/已隐藏服务/,excludes:/Apple|软件更新|提供方/,noImage:true,dqi:false},
    {props:{descriptor:{known:false},display:{...display,status:'ambiguous',label:'归属待确认',purposeLabel:'多服务证据',providerLogoKey:null}},includes:/归属待确认/,noImage:true,dqi:true},
    {props:{descriptor:apple,display:null},includes:/Apple/,excludes:/文档支持/,dqi:false}
  ];
  for(const c of cases){
    const target=document.createElement('div');document.body.appendChild(target);
    const app=mount(Display,{target,props:c.props});
    try{
      await tick();await tick();
      assert.equal(target.querySelectorAll('.service-inline-label').length,1);
      assert.equal(target.querySelectorAll('.dqi-log-display').length,Number(c.dqi));
      assert.match(target.textContent,c.includes);
      if(c.excludes)assert.doesNotMatch(target.textContent,c.excludes);
      const imgs=target.querySelectorAll('img');
      if(c.image){assert.equal(imgs.length,1);assert.equal(imgs[0].getAttribute('src')??imgs[0].src,c.image);}
      if(c.noImage)assert.equal(imgs.length,0);
    }finally{await unmount(app);target.remove();}
  }
});
