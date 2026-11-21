<script lang="ts">
  import {onDestroy} from 'svelte';
  import {api,number} from '../lib/api';
  import {displayDomain} from '../lib/privacy';
  import DqiAttribution from './DqiAttribution.svelte';
  let {samples=[],descriptor={},privacy=false,onOpenLogs=()=>undefined,label='识别依据'}:
    {samples:any[];descriptor?:any;privacy?:boolean;onOpenLogs?:(domain:string)=>void;label?:string}=$props();
  let open=$state(false),selected=$state(''),evidence:any=$state(null),loading=$state(false),error=$state('');
  const rows=$derived([...new Map(samples.filter(s=>typeof s?.domain==='string').map(s=>[s.domain,s])).values()].slice(0,8));
  const sample=$derived(rows.find(s=>s.domain===selected)||rows[0]);
  let request:AbortController|null=null;const cache=new Map<string,any>();
  let box:HTMLDetailsElement|undefined=$state();
  const visible=$derived(rows.length>0&&(descriptor.known||rows.some(r=>r.dqi?.status==='resolved'||r.dqi?.matchedEvidenceCount>0)));
  $effect(()=>{const scope=rows.map(r=>r.domain+'|'+r.dqi?.classificationId).join(';')+'|'+descriptor.service;
    request?.abort();request=null;selected='';evidence=null;loading=false;error='';open=false;if(box)box.open=false;
  });
  async function read(){
    if(!sample?.dqi)return;const key=sample.dqi.classificationId+'|'+sample.domain+'|'+new Date().toISOString().slice(0,10);
    if(cache.has(key)){evidence=cache.get(key);return;}
    request?.abort();const current=new AbortController();request=current;loading=true;error='';
    try{const value=await api<any>('/api/dqi/evidence',{method:'POST',body:JSON.stringify({domain:sample.domain})},current.signal);if(request===current){evidence=value;cache.set(key,value);if(cache.size>16){const oldest=cache.keys().next().value;if(oldest!==undefined)cache.delete(oldest);}}}
    catch(e:any){if(!current.signal.aborted)error=e?.message||'候选依据暂不可用';}finally{if(request===current)loading=false;}
  }
  function toggle(event:Event){open=(event.currentTarget as HTMLDetailsElement).open;if(!open){request?.abort();request=null;loading=false;}}
  function choose(domain:string){request?.abort();request=null;selected=domain;evidence=null;loading=false;error='';}
  onDestroy(()=>{request?.abort();request=null;});
</script>
{#if visible}<details bind:this={box} class="recognition-basis" ontoggle={toggle}>
  <summary>{label}<span>来源、规则与 DNS 记录</span></summary>
  {#if open}<div class="recognition-content">
    <p>现有分类：{privacy ? '已隐藏服务' : (descriptor.service||descriptor.label||'内置行为规则')}。原统计、评分与儿童守护继续使用原决策；DQI 未签名，仅作候选关联。</p>
    {#if sample}
      <label>当前项目的代表域名<select aria-label="当前项目识别域名" value={sample.domain} onchange={(event)=>choose(event.currentTarget.value)}>{#each rows as row}<option value={row.domain}>{displayDomain(row.domain,privacy)}</option>{/each}</select></label>
      <div class="recognition-sample"><strong>{displayDomain(sample.domain,privacy)}</strong><span>实际 {number(sample.actual)} / 请求 {number(sample.count)} · 拦截 {number(sample.blocked)}</span><DqiAttribution dqi={sample.dqi} {descriptor} {privacy}/></div>
      {#if sample.dqi}<dl><div><dt>候选身份</dt><dd><code>{privacy ? '已隐藏' : sample.dqi.classificationId}</code></dd></div><div><dt>匹配状态</dt><dd>{sample.dqi.status} · 文件完整性已校验，来源未签名</dd></div><div><dt>服务层级</dt><dd>{sample.dqi.entityType||'旧数据未分层'}{!privacy && sample.dqi.provider ? ` · provider: ${sample.dqi.provider}` : ''}</dd></div></dl>{/if}
      <div class="recognition-actions">{#if sample.dqi}<button onclick={read} disabled={loading}>{loading?'正在读取…':'读取当前域名匹配规则'}</button>{/if}<button onclick={()=>onOpenLogs(sample.domain)}>查看原始 DNS 日志</button></div>
      {#if error}<p role="status">{error}</p>{/if}
      {#if evidence}<ul>{#each evidence.evidence||[] as row}<li><b>{privacy ? '已隐藏服务' : (row.service||'无具体服务')} · {row.entity_type||'未分层候选'}</b><span>{privacy?'已隐藏规则域名':row.domain} · {row.match_mode==='exact'?'精确匹配':'label 边界后缀匹配'}</span><small>来源 {privacy ? '已隐藏' : row.source_id} · 子组 {row.origin_group||'旧数据未记录'}</small><small>{privacy?'已隐藏规则引用':row.upstream_ref}</small><small>{privacy ? '已隐藏规则说明' : (row.review_note||'旧候选数据，无独立复核说明')}</small></li>{:else}<li>无候选规则；未知与未匹配不代表危险。</li>{/each}</ul>{/if}
    {:else}<p>此项目没有域名样本；判断说明见原偏移分、时段和统计分母。</p>{/if}
  </div>{/if}
</details>{/if}
