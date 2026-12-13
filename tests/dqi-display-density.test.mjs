import {test} from 'node:test';
import assert from 'node:assert/strict';
import {compileDisplayPreview,projectLogDisplay} from '../dqi-log-display.mjs';

const manifest={core_classification_id:'test',app_content_sha256:'a'.repeat(64)};
const source='dqi-unified-'+'b'.repeat(64);
const row={domain:'parent.example',match_mode:'suffix',service_id:'service:parent',label:'Parent',
  brand_app_id:null,purpose:'api',role:'service',expires_at:null,first_seen:null,reference:'Synthetic',
  ownership_reviewed:false,reviewed_at:'2026-12-13',source_id:'fixture',source_version:null,
  dimensions:{domain_ownership:{state:'unverified',confidence:null},client_usage:{state:'unverified',confidence:null},
    service_association:{state:'documented',confidence:'high'},service_purpose:{state:'documented',confidence:'high'},
    app_association:{state:'unverified',confidence:null}}};
const reader={getApp:()=>null};
export const buildDense=({compileDisplayPreview})=>compileDisplayPreview(Buffer.from(JSON.stringify({
  format:'dqi-log-display-preview-v1',candidate_only:true,scopes:['display','icons'],guardian_authorized:false,
  risk_scoring_authorized:false,blocking_authorized:false,...manifest,source_unified_id:source,
  claims_sha256:'f'.repeat(64),claims:[row,...Array.from({length:500},(_,i)=>({
    ...row,match_mode:'subdomains',service_id:'service:fixture-'+i})),
    {...row,domain:'api.parent.example',match_mode:'exact',label:'API'}],
  sources:{fixture:{title:'Synthetic',url:'https://example.com'}},service_display:{}
})),manifest,reader,source);
export const project=(impl,ext,host)=>impl.projectLogDisplay(host,{domain:host,status:'unknown',evidence:[]},ext,reader,[]);
test('dense scope remains ambiguous and respects exact and apex precedence',()=>{
  const impl={compileDisplayPreview,projectLogDisplay};
  const ext=buildDense(impl);
  assert.equal(project(impl,ext,'parent.example').label,'Parent');
  assert.equal(project(impl,ext,'api.parent.example').label,'API');
  assert.equal(project(impl,ext,'child.parent.example').status,'ambiguous');
  assert.equal(project(impl,ext,'sibling.example'),null);
});
