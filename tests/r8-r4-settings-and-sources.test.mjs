import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readClientDeviceTypes, updateClientDeviceTypes } from '../client-note-types.mjs';
import { inspectDqiGitHubOnline, DQI_ARTIFACT_NAMES } from '../dqi-github-source.mjs';

const source = name => readFileSync(new URL('../'+name, import.meta.url),'utf8');

test('optional device types preserve legacy notes and refuse invalid values', () => {
  assert.deepEqual(Object.keys(readClientDeviceTypes('not json')),[]);
  const original=readClientDeviceTypes(JSON.stringify({'10.0.0.1':'router','10.0.0.2':'auto','bad':'invalid'}));
  assert.equal(original['10.0.0.1'],'router');
  assert.equal(original['10.0.0.2'],undefined);
  const moved=updateClientDeviceTypes(original,{clientIp:'10.0.0.3',originalClientIp:'10.0.0.1',deviceType:'phone'});
  assert.equal(moved['10.0.0.1'],undefined);
  assert.equal(moved['10.0.0.3'],'phone');
  assert.equal(original['10.0.0.1'],'router');
  assert.deepEqual(Object.keys(updateClientDeviceTypes(moved,{clientIp:'10.0.0.3',deviceType:'auto'})),[]);
  assert.throws(()=>updateClientDeviceTypes(original,{clientIp:'x',deviceType:'script'}),/INVALID_CLIENT_DEVICE_TYPE/);
});

test('prototype-shaped IP keys cannot alter an object prototype', () => {
  const stored=readClientDeviceTypes('{"__proto__":"router","constructor":"phone"}');
  assert.equal(Object.getPrototypeOf(stored),null);
  const changed=updateClientDeviceTypes(stored,{clientIp:'__proto__',deviceType:'pc'});
  assert.equal(Object.getPrototypeOf(changed),null);
  assert.equal(changed['__proto__'],'pc');
});

test('online inspection uses full artifact metadata only and never downloads or changes active database', async () => {
  const prior=process.env.DQI_GITHUB_EVIDENCE_PREVIEW;
  process.env.DQI_GITHUB_EVIDENCE_PREVIEW='1';
  try {
    const requests=[];
    const fetchImpl=async url=>{
      requests.push(url);
      if(url.includes('/actions/artifacts?')) return {ok:true,status:200,body:null,json:async()=>({total_count:1,artifacts:[{
        id:921,name:DQI_ARTIFACT_NAMES.full,created_at:'2026-11-05T10:00:00Z',expired:false,
        archive_download_url:'https://api.github.com/repos/example-owner/example-dqi/actions/artifacts/921/zip',
        workflow_run:{id:9,head_branch:'main'}
      }]})};
      if(url.includes('/actions/runs/9')) return {ok:true,status:200,body:null,json:async()=>({name:'V2Fly candidate database (manual review only)',conclusion:'success',head_branch:'main'})};
      throw new Error('not expected');
    };
    const result=await inspectDqiGitHubOnline({repository:'example-owner/example-dqi',profile:'full',dataVersion:'0.3.3',fetchImpl,tokenReader:async()=> 'synthetic-token'});
    assert.equal(result.profile,'full');
    assert.equal(result.artifactId,921);
    assert.equal(requests.length,2);
    assert.ok(requests.every(url=>!url.endsWith('/zip')));
  }finally{if(prior===undefined)delete process.env.DQI_GITHUB_EVIDENCE_PREVIEW;else process.env.DQI_GITHUB_EVIDENCE_PREVIEW=prior;}
});

test('settings retains five entry categories, rule notes path and separated data source', () => {
  const settings=source('src/components/Settings.svelte');
  assert.match(settings,/activeTab === "analysis"/);
  assert.match(settings,/analysisPane === "manage"/);
  assert.match(settings,/analysisPane === "sources"/);
  assert.match(settings,/统计排除规则/);
  assert.match(settings,/客户端备注/);
  assert.match(settings,/DeviceGlyph/);
  assert.match(settings,/设备类型/);
  assert.match(source('src/lib/settings-navigation.ts'),/"general", "collection", "analysis", "notifications", "system"/);
  const server=source('server.mjs');
  assert.match(server,/githubProfile:'full'/);
  assert.match(server,/client_device_types_json/);
  assert.match(server,/APP_USER/); // existing Basic auth system
  assert.match(server,/"\/api\/dqi\/remote-check"/);
  assert.match(server,/"\/api\/dqi\/sync"/);
  const dqi=source('src/components/DqiSettings.svelte');
  assert.match(dqi,/unified\?\.current\?\.coreRecordCount/);
  assert.match(dqi,/type="url" placeholder="https:\/\/github.com\/owner\/repo"/);
  assert.match(dqi,/api\/dqi\/unified\/source-config/);
  assert.match(server,/writeDqiRepositoryConfig/);
});
