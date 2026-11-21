<script lang="ts">
  import { onDestroy } from 'svelte';
  import { api, number } from '../lib/api';
  import { displayDomain } from '../lib/privacy';
  import { dqiClientSamples, dqiStateLabels, summarizeDqiSamples, dqiComparisonLabels, dqiSourceLabel } from '../lib/dqi';
  let { client, overlay, privacy = false, onOpenLogs = () => undefined, focusRequest = null }:
    {client:any; overlay:any; privacy?:boolean; onOpenLogs?:(domain:string)=>void; focusRequest?:{domain:string;nonce:number}|null} = $props();
  const rows = $derived(dqiClientSamples(client));
  const quality = $derived(summarizeDqiSamples(rows));
  let expanded = $state(false), filter = $state('focus'), limit = $state(8), selectedKey = $state('');
  const filtered = $derived(rows.filter((row:any)=>filter==='all'||(filter==='focus'?row.comparison.state!=='agree':row.comparison.state===filter)));
  const selected = $derived(filtered.find((row:any)=>row.sampleKey===selectedKey)||filtered[0]);
  const visibleRows = $derived(selected && !filtered.slice(0,limit).some((row:any)=>row.sampleKey===selected.sampleKey)
    ? [selected, ...filtered.filter((row:any)=>row.sampleKey!==selected.sampleKey).slice(0,limit-1)] : filtered.slice(0,limit));
  let evidence:any = $state(null), loading = $state(false), error = $state('');
  let controller:AbortController|null = null, contextKey = '';
  const detailCache = new Map<string,any>();
  let handledFocus = 0;
  $effect(()=>{
    const key=(selected?.sampleKey||'')+'|'+(selected?.dqi?.classificationId||'');
    if(key!==contextKey){controller?.abort();controller=null;evidence=null;loading=false;error='';contextKey=key;}
  });
  $effect(()=>{
    if(focusRequest && focusRequest.nonce!==handledFocus){handledFocus=focusRequest.nonce;expanded=true;filter='all';limit=8;selectedKey=rows.find((row:any)=>row.domain===focusRequest.domain)?.sampleKey||'';}
  });
  function choose(key:string){controller?.abort();selectedKey=key;evidence=null;loading=false;error='';}
  function changeFilter(value:string){filter=value;limit=8;selectedKey='';}
  async function details(){
    if(!selected)return;
    const key=selected.dqi.classificationId+'|'+selected.sampleKey+'|'+new Date().toISOString().slice(0,10);
    if(detailCache.has(key)){evidence=detailCache.get(key);return;}
    controller?.abort();const request=new AbortController();controller=request;loading=true;error='';
    try{
      const result=await api<any>('/api/dqi/evidence',{method:'POST',body:JSON.stringify({domain:selected.domain})},request.signal);
      if(request!==controller)return;
      detailCache.set(key,result);if(detailCache.size>50)detailCache.delete(detailCache.keys().next().value!);evidence=result;
    }catch(cause:any){if(!request.signal.aborted)error=cause?.message||'证据暂不可用';}
    finally{if(request===controller)loading=false;}
  }
  onDestroy(()=>controller?.abort());
</script>
{#if overlay?.enabled}
<section class="dqi-evidence" aria-label="外部服务归属证据">
  <div class="dqi-heading"><div><h3>代表域名样本匹配情况</h3><p>DQI 候选补充服务线索，不参与评分或儿童守护。</p></div><span class="dqi-pill">未签名 · 候选</span></div>
  {#if overlay.status !== 'ok'}
    <p class="dqi-neutral">{overlay.status === 'capacity-limited' ? '本次样本超过证据预算，未进行部分分类。' : '外部证据暂不可用，原有识别与统计继续工作。'}</p>
  {:else}
    <div class="dqi-quality" aria-label="去重代表样本分母">
      <strong>唯一候选归属 {number(quality.resolved)} / {number(quality.sampledTotal)} 个域名</strong>
      <span>歧义 {number(quality.ambiguous)} · 未匹配 {number(quality.unmatched)} · 无效 {number(quality.invalid)}</span>
      <span>一致 {number(quality.agree)} · 待核对 {number(quality.conflict)} · 只有候选 {number(quality.candidateOnly)}</span>
    </div>
    <div class="dqi-disclosure"><small>仅为去重代表样本，不是全量 DNS 覆盖率或识别准确率。</small><button aria-expanded={expanded} aria-controls="dqi-evidence-inspector" onclick={()=>expanded=!expanded}>{expanded ? '收起匹配依据' : '查看匹配依据'}</button></div>
    {#if expanded}
      <div id="dqi-evidence-inspector">
        <label class="dqi-filter">优先核对<select aria-label="候选样本筛选" value={filter} onchange={(event)=>changeFilter(event.currentTarget.value)}>
          <option value="focus">值得核对</option><option value="candidateOnly">只有 DQI 候选</option><option value="conflict">不同归属</option><option value="ambiguous">归属歧义</option><option value="unmatched">未匹配</option><option value="invalid">名称无效</option><option value="agree">一致</option><option value="all">全部代表样本</option>
        </select><span>{number(filtered.length)} 个域名</span></label>
        {#if selected}
          <div class="dqi-inspector">
            <div class="dqi-sample-list" aria-label="DNS 样本选择">
              {#each visibleRows as row}
                <button class:active={selected.sampleKey===row.sampleKey} aria-pressed={selected.sampleKey===row.sampleKey} onclick={()=>choose(row.sampleKey)}>
                  <strong>{displayDomain(row.domain,privacy)}</strong><span>{row.comparison.candidateService ? privacy ? '可能关联已隐藏服务（候选）' : `可能关联 ${row.comparison.candidateService}（候选）` : dqiComparisonLabels[row.comparison.state]}</span><small>{dqiComparisonLabels[row.comparison.state]} · 代表域名请求 {number(row.count)}</small>
                </button>
              {/each}
              {#if filtered.length>limit}<button class="dqi-load-more" onclick={()=>limit+=8}>再显示 {number(Math.min(8,filtered.length-limit))} 个域名</button>{/if}
            </div>
            <div class="dqi-properties" aria-live="polite">
              <h4>{displayDomain(selected.domain,privacy)}</h4>
              <dl>
                <div><dt>现有归属</dt><dd>{selected.comparison.builtinKnown ? privacy ? '已隐藏服务' : selected.builtinService : '未识别服务'} · {dqiSourceLabel(selected.builtinSource)}</dd></div>
                <div><dt>归属对照</dt><dd>{dqiComparisonLabels[selected.comparison.state]}</dd></div>
                <div><dt>DQI 状态</dt><dd>{dqiStateLabels[selected.dqi.status]||'证据不足'}</dd></div>
                <div><dt>候选服务</dt><dd>{selected.comparison.candidateService ? privacy ? '可能关联已隐藏服务（候选）' : `可能关联 ${selected.comparison.candidateService}（候选）` : '不指定'}</dd></div>
                <div><dt>关联标签</dt><dd>{privacy && selected.dqi.associatedServices?.length ? '已隐藏服务' : (selected.dqi.associatedServices?.join('、')||'无')}</dd></div>
                <div><dt>访问用途</dt><dd>{selected.dqi.purpose === 'unknown' ? '未知' : `${selected.dqi.purpose}（域名级候选证据）`}</dd></div>
                <div><dt>证据状态</dt><dd>文件完整性已校验 · 未签名，来源真实性待确认</dd></div>
                <div><dt>分类来源</dt><dd>DQI {selected.dqi.profile} · {number(selected.dqi.matchedEvidenceCount)} 条依据</dd></div>
                <div><dt>分类标识</dt><dd><code>{privacy ? '已隐藏' : selected.dqi.classificationId}</code></dd></div>
              </dl>
              <p class="dqi-neutral">DNS 查询不能证明正在使用应用、观看内容或发生支付。宽泛云服务/CDN 不推断具体网站；未知和歧义均不代表危险。</p>
              <div class="dqi-detail-actions"><button onclick={details} disabled={loading}>{loading ? '正在读取依据…' : '展开原始依据'}</button><button onclick={()=>onOpenLogs(selected.domain)}>查看该域名 DNS 日志</button></div>
              {#if error}<p role="alert" class="dqi-neutral">{error}</p>{/if}
              {#if evidence}<ul class="dqi-raw-evidence">{#each evidence.evidence||[] as item}<li><b>{privacy ? '已隐藏服务' : (item.service||'服务未指定')}</b><span>{privacy ? '已隐藏规则域名' : item.domain} · {item.match_mode} · {privacy ? '已隐藏来源' : item.source_id}</span><small>{privacy ? '已隐藏规则引用' : item.upstream_ref}</small></li>{:else}<li>没有可用的服务归属依据。</li>{/each}</ul>{/if}
            </div>
          </div>
        {:else}<p class="dqi-neutral">当前筛选没有代表域名。可选择“全部代表样本”查看一致项。</p>{/if}
      </div>
    {/if}
  {/if}
</section>
{/if}
