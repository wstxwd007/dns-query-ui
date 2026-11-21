// Verification only. Preserve all fields and all non-tied order; never used by runtime.
export function canonicalBehaviorPayload(value){
 const result=structuredClone(value);if(result.dqiOverlay)delete result.dqiOverlay.elapsedMs;
 const clients=result.clients||[],rank=c=>JSON.stringify([c.status,Boolean(c.guardian?.attention),c.score||0,c.current?.actual,c.current?.total]);
 for(let start=0;start<clients.length;){let end=start+1;while(end<clients.length&&rank(clients[end])===rank(clients[start]))end++;clients.splice(start,end-start,...clients.slice(start,end).sort((a,b)=>a.clientIp.localeCompare(b.clientIp)));start=end;}
 return result;
}
