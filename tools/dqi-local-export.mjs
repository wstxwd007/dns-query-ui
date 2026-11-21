// Run INSIDE the NAS container. No remote hosts, input SQL or raw log export.
import {randomBytes} from 'node:crypto';
import {writeFile,unlink,lstat,realpath} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {validateAggregate} from '../dqi-coverage-export.mjs';
const output=resolve(process.argv[2]||'/data/dqi-validation/aggregate.json');
const tokenFile='/data/dqi-validation.once';
let tokenCreated=false;
try{
  if(!output.startsWith('/data/dqi-validation/')||await realpath(dirname(output))!==dirname(output)||(await lstat(dirname(output))).mode&0o077)throw Error('private /data/dqi-validation directory (0700) required');
  const token=randomBytes(32).toString('hex');await writeFile(tokenFile,token+'\n',{flag:'wx',mode:0o600});tokenCreated=true;
  const user=process.env.APP_USER,password=process.env.APP_PASSWORD;
  if(!user||!password)throw Error('APP_USER and APP_PASSWORD must match this local instance');
  const port=Number(process.env.PORT||80);if(!Number.isInteger(port)||port<1||port>65535)throw Error('invalid PORT');
  const response=await fetch('http://127.0.0.1:'+port+'/api/internal/dqi-local-validation',{method:'POST',headers:{authorization:'Basic '+Buffer.from(user+':'+password).toString('base64'),'x-dqi-local-token':token},redirect:'error',signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error('local export rejected (HTTP '+response.status+'); inspect opt-in and local credentials');
  const value=await response.json();if(value.candidate!=='dqi-r31-local-validation-once'||!value.complete||value.local_only!==true)throw Error('unexpected local response');validateAggregate(value.rows);
  await writeFile(output,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600});
  console.log(JSON.stringify({saved:true,domains:value.distinct_domains,totals:value.totals,warning:'Keep aggregate and review files on NAS. Do not upload.'}));
}catch(e){console.error(e.message);process.exitCode=1;}finally{if(tokenCreated)await unlink(tokenFile).catch(()=>{});}
