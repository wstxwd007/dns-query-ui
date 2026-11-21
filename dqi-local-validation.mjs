// Explicit, one-shot NAS-local aggregation. Reuses the existing Worker and exclusion filter.
import {open,unlink,lstat,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {timingSafeEqual} from 'node:crypto';
import {exportAggregate,isLoopback,probeError} from './dqi-coverage-export.mjs';
export const LOCAL_VALIDATION_PATH='/api/internal/dqi-local-validation';
const TOKEN_FILE='/data/dqi-validation.once';
export function localValidationGate(request,{enabled,username,password}){
  let u,host;try{host=new URL('http://'+request.headers.host).hostname;u=new URL(request.url,'http://'+request.headers.host);}catch{return false;}
  return enabled===true&&Boolean(username&&password)&&request.method==='POST'&&isLoopback(request.socket.remoteAddress)
    &&['127.0.0.1','[::1]'].includes(host)&&['127.0.0.1','[::1]'].includes(u.hostname)&&!u.search&&!request.headers.origin&&!request.headers.forwarded
    &&!Object.keys(request.headers).some(k=>k.startsWith('x-forwarded-'))&&!request.headers['transfer-encoding']
    &&Number(request.headers['content-length']||0)===0;
}
export function createLocalValidation({enabled=false,username,password,logs,getExclusionFilter,getBusy,tokenFile=TOKEN_FILE}){
  let active=false,used=false;
  const gate=request=>localValidationGate(request,{enabled,username,password});
  return{preflight:gate,async run(request,response){
    if(!gate(request))throw probeError('DQI_LOCAL_FORBIDDEN',404);
    if(active||used)throw probeError('DQI_LOCAL_ONCE_CONSUMED',409);
    if(getBusy()||logs.pending.size||process.memoryUsage().rss>512*1024*1024)throw probeError('DQI_OVERLOADED',503);
    active=true;let handle,controller=new AbortController();
    const abort=()=>controller.abort(),close=()=>{if(!response.writableFinished)abort();};
    try{
      // Parent path and file cannot traverse symlinks. Token creation belongs to a local operator.
      if(await realpath(tokenFile)!==tokenFile)throw probeError('DQI_LOCAL_TOKEN_INVALID',403);
      handle=await open(tokenFile,constants.O_RDONLY|constants.O_NOFOLLOW);const st=await handle.stat();
      const supplied=request.headers['x-dqi-local-token'];
      if(!st.isFile()||st.nlink!==1||st.size>128||(st.mode&0o077)||Date.now()-st.mtimeMs>900000||st.mtimeMs>Date.now()+1000)throw probeError('DQI_LOCAL_TOKEN_INVALID',403);
      const token=(await handle.readFile('utf8')).trim();
      if(!/^[a-f0-9]{64}$/.test(token)||typeof supplied!=='string'||!/^[a-f0-9]{64}$/.test(supplied)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(token)))throw probeError('DQI_LOCAL_TOKEN_INVALID',403);
      const current=await lstat(tokenFile);if(current.ino!==st.ino||current.dev!==st.dev)throw probeError('DQI_LOCAL_TOKEN_INVALID',403);
      await unlink(tokenFile);used=true;
      request.once('aborted',abort);response.once('close',close);
      const result=await exportAggregate({logs,exclusionFilter:getExclusionFilter(),timeoutMs:10000,signal:controller.signal});
      return{...result,version:'v4.11.27-r31',candidate:'dqi-r31-local-validation-once',local_only:true,real_qnap_verification:'operator must record environment; no automatic PASS'};
    }catch(e){if(e.code?.startsWith('DQI_'))throw e;throw probeError('DQI_LOCAL_EXPORT_FAILED',500);}
    finally{await handle?.close();active=false;request.removeListener('aborted',abort);response.removeListener('close',close);}
  }};
}
