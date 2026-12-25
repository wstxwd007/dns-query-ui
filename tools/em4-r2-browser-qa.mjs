import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer, createConnection} from 'node:net';
import {once} from 'node:events';
import {writeFile} from 'node:fs/promises';

const [upstream, output] = process.argv.slice(2);
const target = new URL(upstream);
const require = createRequire(process.env.PLAYWRIGHT_PACKAGE || import.meta.url);
const engines = require('playwright');
const relay = createServer(client => {
  const remote = createConnection({host: target.hostname, port: Number(target.port) || 80});
  remote.on('error', () => client.destroy());
  client.on('error', () => remote.destroy());
  remote.on('close', () => client.destroy());
  client.pipe(remote).pipe(client);
});
relay.listen(0, '127.0.0.1');
await once(relay, 'listening');
const base = 'http://127.0.0.1:' + relay.address().port;
const evidence = {};
const query = page => page.getByRole('button', {name:'查询',exact:true});
const response = page => page.waitForResponse(r => r.url().endsWith('/api/query') && r.request().method()==='POST');
const logs = page => page.locator('button:visible').filter({hasText:/日志查询/}).first();
const iconPath = '/api/dqi/unified/icon/';
const rows = '.results [data-log-index]';
const display = '.results .dqi-log-display';

async function scene(browser, options = {}) {
  const context = await browser.newContext({viewport:options.mobile?{width:390,height:844}:{width:1440,height:900},
    reducedMotion:'reduce',hasTouch:Boolean(options.mobile)});
  await context.addInitScript(({privacy,domain})=>{
    localStorage.setItem('dns-query-ui-preferences',JSON.stringify({autoRefresh:false,privacyMode:privacy}));
    localStorage.setItem('dns-query-log-filters',JSON.stringify({search:domain,pageSize:50}));
  },{privacy:Boolean(options.privacy),domain:options.domain??'member.bilibili.com'});
  const page = await context.newPage();
  page.setDefaultTimeout(14000);
  const calls={queries:0,completion:0,icons:0,errors:[]};
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    if(path==='/api/query')calls.queries++;
    if(path==='/api/query/display')calls.completion++;
    if(path.startsWith(iconPath))calls.icons++;
  });
  page.on('pageerror',error=>calls.errors.push(error.message));
  await page.goto(base,{waitUntil:'domcontentloaded'});
  return {context,page,calls};
}
async function navigate(page) {
  const [r]=await Promise.all([response(page),logs(page).click()]);
  assert.equal(r.status(),200);
  await page.locator(rows).first().waitFor();
  return r.json();
}
async function status(page) {
  const response=await page.request.get(base+'/api/dqi/unified/status');
  assert.equal(response.status(),200);
  return response.json();
}

async function progressive(browser) {
  const {context,page,calls}=await scene(browser);
  try {
    await page.clock.install();
    // Withhold only the browser's read connection. The real signed server
    // still returns rows and completes its normal background work.
    let requested, resume;
    const requestedCompletion=new Promise(resolve=>{requested=resolve;});
    const release=new Promise(resolve=>{resume=resolve;});
    await page.route('**/api/query/display',async route=>{
      requested();
      await release;
      await route.continue();
    },{times:1});
    const raw=await navigate(page);
    assert.equal(raw.rows.length,50);
    assert.ok(raw.dqiPage);
    await requestedCompletion;
    assert.equal(await page.locator(display).count(),0);
    assert.equal(await page.getByLabel('每 5 秒刷新').isChecked(),false);
    assert.equal(calls.queries,1);
    const initial=await page.locator(rows).first().getAttribute('data-log-index');
    resume();
    await page.locator(display).first().waitFor();
    await page.locator(rows).first().scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>document.querySelector('.results .dqi-log-display img')?.naturalWidth>0);
    assert.equal(calls.completion,1);
    assert.equal(calls.queries,1);
    assert.equal(await page.locator(rows).first().getAttribute('data-log-index'),initial);
    assert.deepEqual(calls.errors,[]);
    await page.clock.fastForward(901000);
    await page.locator(display).first().waitFor({state:'hidden'});
    assert.ok(await page.locator(rows).count()>0);
    assert.equal(calls.completion,1);
    assert.equal(calls.queries,1);
    return {...calls,rawFirst:true,leaseExpired:true};
  }finally{await context.close();}
}

async function privacy(browser) {
  const {context,page,calls}=await scene(browser,{privacy:true,mobile:true});
  try {
    const raw=await navigate(page);
    assert.ok(!raw.dqiPage);
    await page.locator(rows).first().scrollIntoViewIfNeeded();
    assert.equal(await page.locator(display).count(),0);
    assert.equal(calls.completion,0);
    assert.equal(calls.icons,0);
    assert.deepEqual(calls.errors,[]);
    return calls;
  }finally{await context.close();}
}

async function navigation(browser) {
  const {context,page,calls}=await scene(browser);
  try {
    let oldRequested, resume;
    const held=new Promise(resolve=>{oldRequested=resolve;});
    const resumeOld=new Promise(resolve=>{resume=resolve;});
    const admitted=await status(page);
    await page.route('**/api/query/display',async route=>{
      oldRequested();
      await resumeOld;
      await route.continue().catch(()=>{});
    },{times:1});
    await navigate(page);
    await held;
    const search=page.getByPlaceholder('域名、IP、客户端备注或应答');
    await search.fill('unknown.invalid');
    const [filtered]=await Promise.all([response(page),query(page).click()]);
    assert.equal((await filtered.json()).rows.length,50);
    resume();
    await page.locator(rows).first().waitFor();
    assert.equal(await page.locator(display).count(),0);
    if(!await page.getByLabel('排序依据').isVisible())await page.getByRole('button',{name:'高级筛选',exact:true}).click();
    await page.getByLabel('排序依据').selectOption('responseRtt');
    const [sorted]=await Promise.all([response(page),query(page).click()]);
    const right=(await sorted.json()).rows;
    assert.ok(right.every((row,i)=>!i||Number(right[i-1].responseRtt)>=Number(row.responseRtt)));
    const next=page.getByRole('button',{name:'下一页',exact:true});
    await next.scrollIntoViewIfNeeded();
    const [paged]=await Promise.all([response(page),next.press('Enter')]);
    assert.equal(paged.request().postDataJSON().page,2);
    assert.equal(await page.locator(display).count(),0);
    await page.locator('button:visible').filter({hasText:/信息概览/}).first().click();
    await page.locator('.logs-page').waitFor({state:'hidden'});
    await navigate(page);
    assert.ok(calls.completion<=calls.queries);
    assert.deepEqual(calls.errors,[]);
    return {...calls,diagnostics:(await status(page)).displayCompletion,initialDiagnostics:admitted.displayCompletion};
  }finally{await context.close();}
}

try {
  for (const name of ['chromium','firefox','webkit']) {
    const browser=await engines[name].launch();
    const row=evidence[name]={version:browser.version()};
    try {
      for (const [label,task] of Object.entries({progressive,privacy,navigation})) {
        try { row[label]={status:'PASS',...await task(browser)}; }
        catch(error) { row[label]={status:'FAIL',error:error.stack}; }
        console.log(name,label,row[label].status,row[label].error?.split('\n')[0]??'');
        await writeFile(output,JSON.stringify(evidence,null,2)+'\n');
      }
    }finally{await browser.close();}
  }
}finally{relay.close();}
if (Object.values(evidence).some(row=>Object.values(row).some(item=>item?.status==='FAIL'))) process.exitCode=1;
