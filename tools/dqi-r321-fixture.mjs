// Wholly synthetic. Reserved client addresses and public/example domains; no NAS reads.
import {createHash} from 'node:crypto';
export async function seedPerformanceFixture(app,{count=10000,asOf='2026-11-03T04:00:00.000Z'}={}){
 if(!Number.isInteger(count)||count<1000||count>100000)throw Error('Synthetic fixture size out of range');
 const now=Date.parse(asOf);if(!Number.isFinite(now))throw Error('Invalid synthetic cutoff');
 const domains=['jd.com','API.M.JD.COM.','youtube.com','time.apple.com','pool.ntp.org','img.qpic.cn','qq.com.evil.example','notjd.com','learned.example','api.learned.example','risk.example','news.safe.example','printer.local','1.0.0.127.in-addr.arpa','bad name','...','quote\'domain.example','semi;colon.example','api..jd.com','app.example.org'];
 const hash=createHash('sha256');
 for(let offset=0;offset<count;offset+=1000){
  const entries=Array.from({length:Math.min(1000,count-offset)},(_,n)=>{
   const i=offset+n,age=i%3===0?1+(i%35):0,name=domains[i%domains.length];
   const qname=i%4===0?'host-'+(i%157)+'.'+name:name;
   const denied=i%17===0,rcode=i%29===0?'ServerFailure':i%23===0?'NxDomain':'NoError';
   return {eventHash:'r321-synthetic-'+i,timestamp:new Date(now-age*86400000-900000-(i%3600)*1000).toISOString(),clientIp:'192.0.2.'+(1+i%5),protocol:'Udp',responseType:denied?'Blocked':i%7===0?'Cached':'Recursive',rcode,responseRtt:20+i%700,qname,qtype:i%7===0?'AAAA':'A',qclass:'IN',answers:'',diagnosticClass:denied?'blocked':rcode==='NxDomain'?'nxdomain':rcode==='ServerFailure'?'upstream_resolution_failure':'normal',rawJson:'{}',createdAt:new Date(now).toISOString()};
  });
  hash.update(JSON.stringify(entries)+'\n');await app.logs.ingest(entries);
 }
 for(const age of[3,10,20,30])await app.logs.call('archiveDay',new Date(now-age*86400000-3600000).toISOString().slice(0,10));
 return {synthetic:true,count,asOf:new Date(now).toISOString(),input_sha256:hash.digest('hex'),contains_private_household_data:false};
}
