import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {overlayBehaviorAppCandidates} from '../dqi-app-behavior.mjs';
import {attachBehaviorDeviceTypes} from '../client-note-types.mjs';

const sample=(domain,actual=2)=>({domain,actual,blocked:0,count:actual});
const result=(domain,appId='youtube',review='candidate')=>({status:'associated',primary_app:appId,evidence:[{
  domain,match_mode:'exact',app_id:appId,dns_role:'dedicated',confidence:'medium',
  review_status:review,name:'YouTube',name_zh:'YouTube',category:'video',icon_key:'youtube'
}]});
const record={clientIp:'10.0.0.10',note:'客厅电视',status:'observe',score:25,
  guardian:{attention:false},current:{actual:9,blocked:3,total:12},
  serviceGroups:{online:[{service:'视频',actual:4,samples:[sample('www.youtube.com'),sample('www.youtube.com')] }],
    infrastructure:[{service:'Google CDN',infrastructure:true,samples:[sample('cdn.google.com')]}],
    policyBlocked:[{service:'屏蔽',samples:[sample('ads.bad.test',0)]}]},
  newDomains:[sample('newsite.example.com')]};

test('Unified App candidate overlay is evidence-only, bounded, unique and leaves behavior untouched',()=>{
 const original={clients:[record],range:{key:'6h'},summary:{actual:9},dqiOverlay:{status:'ok'}};
 const originalSnapshot=structuredClone(original);
 const looked=[];
 const catalog={lookup(name,{includeCandidates}){
   looked.push(name);assert.equal(includeCandidates,true);
   if(name==='www.youtube.com')return result(name);
   if(name==='newsite.example.com')return {status:'unclassified',primary_app:null,evidence:[]};
   throw new Error('Should not look up infrastructure / blocked-only domains: '+name);
 }};
 const output=overlayBehaviorAppCandidates(original,catalog);
 assert.deepEqual(original,originalSnapshot);
 assert.equal(output.clients[0].score,25);
 assert.deepEqual(output.clients[0].guardian,record.guardian);
 assert.deepEqual(output.clients[0].current,record.current);
 assert.equal(output.clients[0].appCandidateEvidence.apps.length,1);
 assert.deepEqual(looked,['www.youtube.com','newsite.example.com']);
 assert.equal(output.clients[0].appCandidateEvidence.apps[0].sampledDomains,1);
 assert.equal(output.clients[0].appCandidateEvidence.apps[0].reviewStatus,'candidate');
 assert.equal(output.appCandidateOverlay.candidateOnly,true);
});

test('Shared infrastructure and ambiguous domains never become a certain App association',()=>{
 const client={clientIp:'10.0.0.20',services:[
   {service:'shared',samples:[sample('shared.cdn.example')]},
   {service:'ambiguous',samples:[sample('mixed.example')]}
 ]};
 const catalog={lookup(name){return name==='mixed.example'?{...result(name),status:'ambiguous',primary_app:null}:
   {status:'shared',primary_app:null,evidence:[{...result(name).evidence[0],dns_role:'shared'}]};}};
 const resultValue=overlayBehaviorAppCandidates({clients:[client]},catalog);
 assert.deepEqual(resultValue.clients[0].appCandidateEvidence.apps,[]);
});

test('A provider or CDN claim without dedicated evidence cannot be displayed as an App',()=>{
 const catalog={lookup(name){return {...result(name),evidence:[{...result(name).evidence[0],dns_role:'infrastructure'}]};}};
 assert.equal(overlayBehaviorAppCandidates({clients:[{clientIp:'10.0.0.1',services:[{samples:[sample('cdn.example')]}]}]},catalog)
   .clients[0].appCandidateEvidence.apps.length,0);
});

test('Evidence lookup limit is explicit and does not modify original results',()=>{
 const clients=[{clientIp:'1',services:[{samples:[sample('first.example'),sample('second.example')]}]}];
 const value=overlayBehaviorAppCandidates({clients},{lookup(name){return result(name)}},{maxDomains:1});
 assert.equal(value.appCandidateOverlay.inspectedDomains,1);
 assert.equal(value.appCandidateOverlay.skippedDomains,1);
 assert.equal(value.clients[0].appCandidateEvidence.partial,true);
 assert.throws(()=>overlayBehaviorAppCandidates({clients},{lookup(){}},{maxDomains:257}),/DQI_APP_BEHAVIOR_LIMIT/);
});

test('Device type annotation is detached from cached analytics and safely validates values',()=>{
 const cached={clients:[{clientIp:'10.0.0.10',score:10,guardian:{attention:true}}]};
 const typeMap=Object.assign(Object.create(null),{'10.0.0.10':'phone'});
 const result=attachBehaviorDeviceTypes(cached,typeMap);
 assert.equal(result.clients[0].deviceType,'phone');
 assert.equal(cached.clients[0].deviceType,undefined);
 assert.equal(result.clients[0].score,10);
 assert.deepEqual(result.clients[0].guardian,cached.clients[0].guardian);
 assert.equal(attachBehaviorDeviceTypes(cached,{'10.0.0.10':'untrusted'}).clients[0].deviceType,'auto');
});

test('UI status badge distinguishes warning from healthy after final color layer',()=>{
 const styles=readFileSync(new URL('../src/r8-preview-colors.css',import.meta.url),'utf8');
 const dash=readFileSync(new URL('../src/components/Dashboard.svelte',import.meta.url),'utf8');
 assert.match(styles,/dashboard-status-overview\.attention \.dashboard-status-kicker/);
 assert.match(styles,/--status-warning/);
 assert.match(styles,/dashboard-status-copy \{[\s\S]*?width: 100%/);
 assert.match(dash,/class:critical=\{dashboardStatus\.level === "critical"\}/);
});

test('Behavior only exposes candidate App evidence separately from formal service counts',()=>{
 const behavior=readFileSync(new URL('../src/components/Behavior.svelte',import.meta.url),'utf8');
 const backend=readFileSync(new URL('../dqi-unified-source.mjs',import.meta.url),'utf8');
 assert.match(behavior,/AppCandidateEvidence/);
 assert.match(behavior,/DeviceGlyph/);
 assert.match(behavior,/selected\.appCandidateEvidence/);
 assert.match(backend,/overlayBehaviorAppCandidates\(enriched,reader\)/);
});
