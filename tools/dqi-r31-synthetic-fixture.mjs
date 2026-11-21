// Synthetic-only fixtures. Never fetches or copies household DNS data.
import{createHash}from'node:crypto';
export async function seedSynthetic(app, count = 10000) {
  if(!Number.isInteger(count)||count<1||count>100000)throw new Error('Invalid synthetic fixture size');
  const now=1793515950450;const inputHash=createHash('sha256');
  const domains=['steampowered.com','youtube.com','jd.com','meituan.com','iqiyi.com','netease.com','unknown.synthetic.example','printer.local','1.0.0.127.in-addr.arpa','bad name'];
  for(let offset=0;offset<count;offset+=1000){
    const entries=Array.from({length:Math.min(1000,count-offset)},(_,n)=>{
      const i=offset+n,old=i%3===0;
      return {eventHash:'dqi-synthetic-'+i,timestamp:new Date(now-(old?3*86400000:60000)-(i%3600)*1000).toISOString(),
        clientIp:'192.0.2.'+(1+i%4),protocol:'Udp',responseType:i%17===0?'Blocked':'Recursive',
        rcode:'NoError',responseRtt:20+i%700,qname:domains[i%domains.length],qtype:i%7===0?'AAAA':'A',
        qclass:'IN',answers:'',diagnosticClass:'normal',rawJson:'{}',createdAt:new Date(now).toISOString()};
    });
    inputHash.update(JSON.stringify(entries)+'\n');await app.logs.ingest(entries);
  }
  // Exercise the actual Parquet view with a closed synthetic historical day.
  const coldDay=new Date(now-3*86400000).toISOString().slice(0,10);
  await app.logs.call('archiveDay',coldDay);
  for(const [type,value] of [['domain','meituan.com'],['raw_qname_exact','bad name'],['client','192.0.2.4'],['qtype','AAAA'],['diagnostic','blocked']]){
    app.database.prepare('INSERT INTO statistic_exclusions(rule_type,rule_value,created_at) VALUES(?,?,?)').run(type,value,new Date(now).toISOString());
  }
  return {synthetic:true,queries:count,exclusionRules:5,frozen_epoch_ms:now,input_sha256:inputHash.digest('hex')};
}
