import test from 'node:test';
import assert from 'node:assert/strict';
import {allowManualUnifiedSync, isLocalNetworkAddress} from '../dqi-manual-sync-access.mjs';

const request=(remoteAddress='10.0.0.50',headers={})=>({socket:{remoteAddress},headers:{host:'10.0.0.22',origin:'http://10.0.0.22','sec-fetch-site':'same-origin',...headers}});
const enabled={configured:true,tokenReady:true};

test('local IP classification does not confuse public and private addresses',()=>{
  for(const a of ['10.0.0.50','192.168.11.1','172.16.1.2','127.0.0.1','::1','::ffff:10.0.0.50','fd00::4','fe80::1']) assert.equal(isLocalNetworkAddress(a),true,a);
  for(const a of ['8.8.8.8','172.32.0.1','192.169.0.1','github.com','::ffff:8.8.8.8','2001:4860::8888']) assert.equal(isLocalNetworkAddress(a),false,a);
});

test('enables self-hosted LAN origin POST with token kept server-side',()=>{
  assert.equal(allowManualUnifiedSync(request(),{...enabled,requireOrigin:true}),true);
  assert.equal(allowManualUnifiedSync(request(),{...enabled,requireOrigin:false}),true);
});

test('rejects public clients, public Host, Origin forgery and forward-proxy headers',()=>{
  const attempts=[
    request('8.8.8.8'),
    request('10.0.0.50',{host:'example.com',origin:'http://example.com'}),
    request('10.0.0.50',{origin:'https://attacker.example'}),
    request('10.0.0.50',{'sec-fetch-site':'cross-site'}),
    request('10.0.0.50',{'x-forwarded-for':'10.0.0.50'}),
    request('10.0.0.50',{'x-real-ip':'8.8.8.8'}),
    request('10.0.0.50',{'forwarded':'for=1.2.3.4'}),
    request('10.0.0.50',{origin:undefined})
  ];
  for(const req of attempts) assert.equal(allowManualUnifiedSync(req,{...enabled,requireOrigin:true}),false,JSON.stringify(req.headers));
});

test('rejects disabled, missing token and non-activated source',()=>{
  assert.equal(allowManualUnifiedSync(request(),{...enabled,configured:false}),false);
  assert.equal(allowManualUnifiedSync(request(),{...enabled,tokenReady:false}),false);
  assert.equal(allowManualUnifiedSync(request(),{...enabled,lanModeEnabled:false}),false);
});

test('existing configured management login continues to control authorization separately',()=>{
  assert.equal(allowManualUnifiedSync(request('8.8.8.8'),{configured:true,managementLogin:true,tokenReady:false,requireOrigin:true}),true);
});


test('the status flag, POST protection and UI share the same LAN permission gate',async()=>{
  const {readFileSync}=await import('node:fs');
  const {fileURLToPath}=await import('node:url');
  const path=fileURLToPath(new URL('../server.mjs',import.meta.url));
  const server=readFileSync(path,'utf8');
  const ui=readFileSync(new URL('../src/components/DqiSettings.svelte',import.meta.url),'utf8');
  assert.match(server,/manualSyncAvailable:unifiedManualPermission\(request\)/);
  assert.match(server,/source-config.*request.method==="GET"/);
  assert.match(server,/unifiedManualPermission\(request,false,true\)/);
  assert.match(server,/remote-check.*request.method === "GET"/);
  assert.match(server,/unifiedManualPermission\(request\)/);
  assert.match(server,/unifiedManualPermission\(request,true\)/);
  assert.match(server,/unifiedManualSyncAt<60000/);
  assert.match(ui,/disabled=\{unifiedSyncing\|\|!unified\?\.manualSyncAvailable\}/);
  assert.match(ui,/GitHub Token 仅由服务器使用/);
});
