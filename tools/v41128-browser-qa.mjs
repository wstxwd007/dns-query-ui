/** Actual Chromium + real Svelte components. Local synthetic data only. */
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {compile} from 'svelte/compiler';
const {chromium}=await import(pathToFileURL(process.env.QA_PLAYWRIGHT_MODULE));
const output=path.resolve(process.argv[2]||'browser-results');await mkdir(output,{recursive:true});await writeFile(path.join(output,'result.json'),JSON.stringify({status:'RUNNING'}));
const bundle=await build({stdin:{contents:'import{mount}from"svelte";import Fixture from"./tests/helpers/LogoAcceptance.svelte";mount(Fixture,{target:document.body});',resolveDir:process.cwd()},bundle:true,write:false,format:'iife',conditions:['browser'],plugins:[{name:'svelte',setup(b){b.onLoad({filter:/\.svelte$/},async({path:filename})=>({contents:compile(await readFile(filename,'utf8'),{filename,generate:'client',css:'external'}).js.code,loader:'js',resolveDir:path.dirname(filename)}));}}]});
const version=JSON.parse(await readFile('package.json')).version;
const css=await readFile(`public/assets/app-v${version}.css`),png=await readFile(path.join(process.env.QA_DQI_ROOT||'../dqi','inputs/icon-assets/tencent-maps.png'));let requests=[];
const fixture=createServer(async(req,res)=>{try{
 const url=new URL(req.url,'http://localhost');requests.push(url.pathname+url.search);
 if(url.pathname==='/'){res.setHeader('Content-Type','text/html');res.end('<html lang="zh-CN"><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><script src="/fixture.js"></script></body></html>');}
 else if(url.pathname==='/style.css'){res.setHeader('Content-Type','text/css');res.end(css);}
 else if(url.pathname==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);}
 else if(url.pathname==='/api/dqi/unified/icon/tencent-maps.png'){res.setHeader('Content-Type','image/png');res.end(png);}
 else if(url.pathname==='/service-icons/youtube.svg'){res.setHeader('Content-Type','image/svg+xml');res.end(await readFile('static/service-icons/youtube.svg'));}
 else{res.statusCode=404;res.end();}
 }catch{res.statusCode=500;res.end();}});
fixture.listen(0,'127.0.0.1');await once(fixture,'listening');
const child=spawn(process.execPath,['tools/r32-local-preview.mjs'],{stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',x=>stdout+=x);child.stderr.on('data',x=>stderr+=x);
let browser;const results=[],errors=[];
const assert=(ok,message)=>{if(!ok)throw Error(message);};
try{
 for(let i=0;i<200&&!stdout.match(/http:\/\/127\.0\.0\.1:\d+/);i++)await new Promise(r=>setTimeout(r,100));
 const appUrl=stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];assert(appUrl,'Preview failed: '+stderr);
 browser=await chromium.launch({executablePath:process.env.QA_CHROMIUM,env:{...process.env,FONTCONFIG_PATH:process.env.FONTCONFIG_PATH||'/tmp/fonts'},args:['--no-sandbox','--disable-dev-shm-usage','--single-process']});
 const context=await browser.newContext({httpCredentials:{username:'preview',password:'synthetic-only'}});
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 for(const width of [390,768,1440])for(const theme of ['light','dark']){
  await page.setViewportSize({width,height:1000});
  await page.goto('http://127.0.0.1:'+fixture.address().port);await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
  await page.waitForFunction(()=>document.querySelector('#second img')?.complete&&document.querySelector('#remote img')?.naturalWidth>0);
  for(const id of ['local','remote','second']){
   assert(await page.locator('#'+id+' img').evaluate(e=>e.complete&&e.naturalWidth>0),'logo failed '+id);
   assert(await page.locator('#'+id+' .remote-icon-category-fallback').count()===0,'overlaid fallback '+id);
  }
  await page.waitForFunction(()=>document.querySelector('#failed img')?.hidden===true);
  assert(await page.locator('#failed .remote-icon-category-fallback').count()===1,'missing error category');
  const centers=await page.locator('#remote img').evaluate(e=>{const a=e.getBoundingClientRect(),b=e.parentElement.getBoundingClientRect();return {dx:Math.abs(a.x+a.width/2-b.x-b.width/2),dy:Math.abs(a.y+a.height/2-b.y-b.height/2)};});assert(centers.dx<1&&centers.dy<1,'logo not centered');
  await page.getByRole('button',{name:'模拟数据库切换'}).click();await page.waitForFunction(()=>document.querySelector('#remote img')?.src.includes('?v=')&&document.querySelector('#remote img')?.naturalWidth>0);
  await page.screenshot({path:path.join(output,`logos-${width}-${theme}.png`),fullPage:true});
  await page.goto(appUrl);await page.evaluate(t=>{localStorage.setItem('dns-query-theme',t);},theme);await page.reload();
  await page.getByRole('button',{name:'设备行为',exact:true}).filter({visible:true}).first().click();
  await page.locator('.behavior-row').first().click();await page.locator('.behavior-detail-modal').waitFor();
  assert(await page.locator('[role=tab]').count()===6,'missing detail tabs');
  assert(await page.locator('.profile-zone').count()===6,'missing portrait areas');
  await page.screenshot({path:path.join(output,`behavior-${width}-${theme}.png`),fullPage:true});
  const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);assert(!overflow,`page overflow ${width}`);
  await page.getByRole('tab',{name:'网站与服务',exact:true}).click();assert(await page.locator('.recognition-content').count()===0,'evidence expanded by default');
  await page.screenshot({path:path.join(output,`services-${width}-${theme}.png`),fullPage:true});
  await page.getByRole('button',{name:'关闭',exact:true}).click();
  await page.getByRole('button',{name:'行为设置',exact:true}).click();
  await page.locator('.behavior-settings-card').getByRole('button',{name:'编辑设置',exact:true}).click();
  await page.locator('.guardian-settings-details').waitFor();
  if(!await page.locator('.guardian-settings-details').evaluate(e=>e.open))await page.locator('.guardian-settings-details summary').click();
  assert(await page.locator('.guardian-category-fieldset input[type=checkbox]').count()===9,'guardian category drift');
  assert((await page.locator('.guardian-settings-body').innerText()).includes('日常关注'),'missing category grouping');
  await page.locator('.guardian-settings-details').scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(output,`guardian-settings-${width}-${theme}.png`)});
  const query=await page.request.post(appUrl+'/api/query',{data:{page:1,pageSize:20}});
  assert(query.ok(),'log API failed');const logs=await query.json();assert(logs.rows.length>0&&logs.rows.every(r=>r.serviceDisplay&&typeof r.domain==='string'),'log identity/raw domain missing');
  await page.evaluate(()=>scrollTo(0,0));await page.waitForTimeout(250);
  await page.locator(width<701?'.mobile-bottom-nav':'.desktop-sidebar').getByRole('button',{name:/日志/}).first().click();
  await page.locator('.log-card:visible, .desktop-table:visible').first().waitFor();
  await page.screenshot({path:path.join(output,`logs-${width}-${theme}.png`)});
  results.push({width,theme,logoDecode:true,singleLayer:true,centered:true,revisionRefresh:true,behaviorTabs:6,guardianCategories:9,logApiLabels:true,noOverflow:true});
 }
 assert(errors.length===0,'Browser errors: '+errors.join(';'));
 await writeFile(path.join(output,'result.json'),JSON.stringify({status:'PASS',browserVersion:browser.version(),results,errors,requests:requests.filter(x=>x.startsWith('/api/')),real_qnap:'NOT TESTED'},null,2));console.log('Browser acceptance PASS: 6 viewport/theme combinations');
}catch(error){await writeFile(path.join(output,'result.json'),JSON.stringify({status:'FAIL',results,errors,error:String(error)}));throw error;}finally{await browser?.close();child.kill('SIGTERM');await new Promise(r=>fixture.close(r));}
