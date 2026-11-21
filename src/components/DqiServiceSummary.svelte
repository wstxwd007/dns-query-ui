<script lang="ts">
  import { dqiClientSamples, summarizeDqiSamples, candidateServiceClues } from '../lib/dqi';
  let { service, onInspect }: {service:any; onInspect:(domain:string)=>void} = $props();
  const rows = $derived(dqiClientSamples({services:[service]}));
  const quality = $derived(summarizeDqiSamples(rows));
  const clues = $derived(candidateServiceClues(rows,3));
</script>
{#if rows.length}
  <div class="dqi-service-summary">
    <span>DQI 代表样本：{clues.length ? clues.map((clue:any)=>`可能关联 ${clue.service}（候选）`).join('、') : '尚无唯一候选归属'}<small>唯一候选 {quality.resolved} / {quality.sampledTotal} 个域名 · 一致 {quality.agree} · 待核对 {quality.conflict} · 仅候选 {quality.candidateOnly}</small></span>
    <button class="dqi-evidence-link" onclick={()=>onInspect(rows[0].domain)}>核对候选</button>
  </div>
{/if}
