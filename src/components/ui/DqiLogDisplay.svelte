<script lang="ts">
  import RemoteIcon from './RemoteIcon.svelte';
  let {display,privacy=false}:{display:any;privacy?:boolean}=$props();
</script>
{#if display && !privacy && display.notUsageEvidence===true}
  <span class="service-inline-label" title="DQI 展示线索 · 不代表实际使用 App，不参与守护或拦截">
    <span class="service-brand-icon"><RemoteIcon iconKey={display.logoKey} fallbackKind="general"/></span>
    <span><b>{display.label}</b><small>{display.purposeLabel} · {display.status==='documented_service'?'文档支持':display.status==='ambiguous'?'归属待确认':'上游提示'}</small></span>
  </span>
{/if}
