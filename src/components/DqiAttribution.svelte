<script lang="ts">
  import { dqiComparisonLabels, dqiSourceLabel } from '../lib/dqi';
  import { compareDqiAttribution } from '../../dqi-comparison.mjs';
  let { dqi, descriptor = {}, privacy = false }: {dqi:any; descriptor?:any; privacy?:boolean} = $props();
  const comparison = $derived(dqi?.comparison || compareDqiAttribution(dqi, descriptor));
</script>
{#if dqi}
  <span class="dqi-attribution" aria-label="候选服务归属对照">
    <span>{dqiSourceLabel(comparison.builtinSource)}：{comparison.builtinKnown ? privacy ? '已隐藏服务' : comparison.builtinService : '未识别服务'}</span>
    <span>{dqi.entityType==='provider'?'供应商候选':dqi.entityType==='cdn'||dqi.entityType==='cloud'?'基础设施候选':dqi.entityType==='advertising'||dqi.entityType==='analytics'||dqi.entityType==='telemetry'?'广告/遥测候选':'DQI'}：{comparison.candidateService ? privacy ? '可能关联已隐藏服务（候选）' : `可能关联 ${comparison.candidateService}（候选）` : dqiComparisonLabels[comparison.state]}</span>
    {#if comparison.candidateService}<span class="dqi-comparison-state">{dqiComparisonLabels[comparison.state]}</span>{/if}
  </span>
{/if}
