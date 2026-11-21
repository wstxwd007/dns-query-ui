// Explicit public/synthetic fixture. All UI values come through the unchanged behaviorAnalysis.
import{behaviorAnalysis,normalizeBehaviorSettings}from'../../behavior-analytics.mjs';
export async function r32BehaviorFixture(){
 const items=[['bilibili.com',118,8],['douyin.com',74,0],['jd.com',57,0],['taobao.com',43,0],['alipay.com',36,0],['kuaishou.com',31,0],['pool.ntp.org',29,0],['time.apple.com',21,0],['unknown.example.org',17,0]];
 const total=items.reduce((n,r)=>n+r[1],0),blocked=items.reduce((n,r)=>n+r[2],0),client='192.0.2.31';let queries=0;
 const rows=items.map(([qname,count,denied],i)=>({client_ip:client,qname,count,blocked:denied,first_seen:'2026-11-02T01:00:00.000Z',last_seen:'2026-11-02T08:00:00.000Z',is_new:true,is_actual_new:true,unique_domains:items.length,new_domains:items.length,actual_unique_domains:items.length,actual_new_domains:items.length,domain_rank:i+1,new_domain_rank:i+1}));
 const base=await behaviorAnalysis({logs:{async all(sql){queries++;if(sql.includes('WITH current_domains'))return rows;if(sql.includes('0 AS outside_schedule'))return[{client_ip:client,total:total*6,blocked:blocked*6,unique_domains:items.length,active_days:7,cached:500,cache_eligible:total*6}];return[{client_ip:client,total,blocked,unique_domains:items.length,active_days:1,cached:51,cache_eligible:total,failures:2,nxdomain:3,slow:4,outside_schedule:0,outside_schedule_actual:0,outside_schedule_blocked:0}];}},settings:normalizeBehaviorSettings({minimumQueries:30,guardian:{enabled:true,minimumDomainQueries:3}}),notes:[{clientIp:client,note:'公开合成演示终端',guardianEnabled:true}],now:new Date('2026-11-02T09:00:00.000Z'),window:'24h'});
 return{base,queries,expected:{total,blocked,actual:total-blocked}};
}
