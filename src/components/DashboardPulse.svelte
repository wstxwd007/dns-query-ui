<script lang="ts">
  import { number } from '../lib/api';
  let { total=0, actual=0, blocked=0, windowLabel='当前窗口', onActual=()=>undefined, onBlocked=()=>undefined }:
    { total?:number; actual?:number; blocked?:number; windowLabel?:string; onActual?:()=>void; onBlocked?:()=>void } = $props();
  const safeTotal=$derived(Math.max(0, Number(total)||0));
  const safeActual=$derived(Math.max(0, Number(actual)||0));
  const safeBlocked=$derived(Math.max(0, Number(blocked)||0));
  const actualShare=$derived(safeTotal>0?Math.min(100,safeActual/safeTotal*100):0);
  const blockedShare=$derived(safeTotal>0?Math.min(100,safeBlocked/safeTotal*100):0);
</script>
<div class="dashboard-pulse" aria-label="DNS 查询构成">
  <header class="dashboard-pulse-heading">
    <div><span class="dashboard-pulse-eyebrow">REQUEST MIX</span><h2>请求结果分布</h2><p>{windowLabel} · 实际解析 = 总查询 − 策略拦截</p></div>
  </header>
  <div class="dashboard-pulse-flow" role="group" aria-label="按请求结果查看 DNS 日志">
    {#if safeTotal>0}
      {#if safeActual>0}
        <button class="pulse-actual" class:tiny={actualShare<18} style={`--pulse-share:${actualShare}`} onclick={onActual} aria-label={`实际解析 ${number(safeActual)} 次，占 ${actualShare.toFixed(1)}%；查看相关日志`}><span>实际解析 <b>{actualShare.toFixed(1)}%</b></span><strong>{number(safeActual)} 次</strong></button>
      {/if}
      {#if safeBlocked>0}
        <button class="pulse-blocked" class:tiny={blockedShare<18} style={`--pulse-share:${blockedShare}`} onclick={onBlocked} aria-label={`策略拦截 ${number(safeBlocked)} 次，占 ${blockedShare.toFixed(1)}%；查看相关日志`}><span>策略拦截 <b>{blockedShare.toFixed(1)}%</b></span><strong>{number(safeBlocked)} 次</strong></button>
      {/if}
    {:else}<div class="dashboard-pulse-empty">当前窗口暂无 DNS 请求</div>{/if}
  </div>
  <div class="dashboard-pulse-legend">
    <button onclick={onActual}><i class="pulse-dot-actual"></i>实际解析 {actualShare.toFixed(1)}%</button>
    <button onclick={onBlocked}><i class="pulse-dot-blocked"></i>策略拦截 {blockedShare.toFixed(1)}%</button>
    <small>点击图形或图例查看日志 · 仅表示 DNS 查询次数，不代表带宽或 App 使用时长</small>
  </div>
</div>
