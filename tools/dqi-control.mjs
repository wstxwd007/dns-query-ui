// Container-local control. Never accepts a bundle path, SQL or a public URL.
import {pathToFileURL} from 'node:url';
export async function control(action,profile,env=process.env){
  if(!['enable','disable','rollback','status'].includes(action)||profile&&!['cn-priority','full'].includes(profile))throw Error('DQI_OPERATION_REJECTED');
  if(env.DQI_COVERAGE_PROBE!=='1'||env.DQI_COVERAGE_CANDIDATE!=='isolated-v1'||env.DQI_ISOLATED_TEST!=='1'||!env.APP_USER||!env.APP_PASSWORD||env.DQI_COVERAGE_TOKEN?.length<32)throw Error('DQI_ISOLATION_REQUIRED');
  const port=Number(env.PORT||80);if(!Number.isInteger(port)||port<1||port>65535)throw Error('DQI_PORT_INVALID');
  const response=await fetch('http://127.0.0.1:'+port+(action==='status'?'/api/dqi/status':'/api/internal/dqi-intelligence'),{
    method:action==='status'?'GET':'POST',headers:{authorization:'Basic '+Buffer.from(env.APP_USER+':'+env.APP_PASSWORD).toString('base64'),'x-dqi-probe-token':env.DQI_COVERAGE_TOKEN,'content-type':'application/json'},
    ...(action==='status'?{}:{body:JSON.stringify({action,...(profile?{profile}:{})})}),signal:AbortSignal.timeout(10000)});
  if(!response.ok)throw Error('DQI_HTTP_'+response.status);
  return response.json();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{console.log(JSON.stringify(await control(process.argv[2]||'status',process.argv[3]),null,2));}catch(e){console.error(/^DQI_[A-Z_0-9]+$/.test(e.message)?e.message:'DQI_CONTROL_FAILED');process.exitCode=1;}}
