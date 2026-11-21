// Synthetic loopback preview. Never opens /data or any NAS/network target.
import {mkdtemp,rm}from'node:fs/promises';import {once}from'node:events';import path from'node:path';
import {createAppServer}from'../server.mjs';import {seedSynthetic}from'./dqi-synthetic-fixture.mjs';
const root=await mkdtemp('/tmp/dqi-isolated-r32-preview-');process.env.DQI_ISOLATED_TEST='1';
const sources=Object.fromEntries(['cn-priority','full'].map(p=>[p,new URL('../tests/fixtures/dqi-v041/'+p,import.meta.url).pathname]));
const app=createAppServer({configPath:path.join(root,'settings.sqlite'),logDatabasePath:path.join(root,'hot.duckdb'),archiveDirectory:path.join(root,'archive'),username:'preview',password:'synthetic-only',learningEnabled:false,geoAutoUpdate:false,notificationIntervalMs:0,operationalLogging:false,coverageProbe:{enabled:true,candidate:'isolated-v1',token:'r32-preview-synthetic-only-token-000000'},dqi:{sources,storageRoot:path.join(root,'intelligence')}});
await app.logs.ready;for(let i=0;i<100&&app.logs.pending.size;i++)await new Promise(r=>setTimeout(r,10));await seedSynthetic(app,1000);await app.dqi?.control?.('enable','cn-priority');
app.listen(0,'127.0.0.1');await once(app,'listening');console.log('仅合成数据预览：http://127.0.0.1:'+app.address().port+' · 用户 preview / 密码 synthetic-only');console.log('不会连接 QNAP 或使用真实日志；Ctrl+C 清理临时数据。');
let closing=false;async function close(){if(closing)return;closing=true;await new Promise(r=>app.close(r));await app.closeStorage();await rm(root,{recursive:true,force:true});}
process.once('SIGINT',()=>void close());process.once('SIGTERM',()=>void close());
