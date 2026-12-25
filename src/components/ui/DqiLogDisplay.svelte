<script lang="ts">
  import RemoteIcon from './RemoteIcon.svelte';
  import ServiceLabel from './ServiceLabel.svelte';
  let {display,descriptor,privacy=false}:{display:any;descriptor?:any;privacy?:boolean}=$props();
  const localKnown=$derived(descriptor?.known===true && descriptor?.source!=='learned');
  const showDqi=$derived(!privacy && display?.notUsageEvidence===true &&
    typeof display.label==='string' && ['documented_service','upstream_hint','ambiguous'].includes(display.status) &&
    (!localKnown || display.status==='documented_service') &&
    descriptor?.source!=='custom' && descriptor?.categorySource!=='custom' && !['reverse_dns','local_discovery'].includes(descriptor?.role));
  // The provider key is a separate allowlist, never an App icon or remote filename.
  const provider=$derived(display?.status==='documented_service' && ['apple','google','microsoft','android','cloudflare','github'].includes(display?.providerLogoKey) ? display.providerLogoKey : null);
</script>
{#if showDqi}
  <span class="service-inline-label dqi-log-display" title="DQI 展示线索 · 提供方图标不代表 App 使用，不参与守护或拦截">
    <span class="service-brand-icon"><RemoteIcon iconKey={display.logoKey} localSlug={provider} fallbackKind="general"/></span>
    <span><b>{display.label}</b><small>{display.purposeLabel} · {display.status==='documented_service'?'文档支持':display.status==='ambiguous'?'归属待确认':'上游提示'}{#if provider && !display.logoKey} · 提供方{/if}</small>{#if localKnown && descriptor.service!==display.label}<small>本机分类：{descriptor.service}</small>{/if}</span>
  </span>
{:else}
  <ServiceLabel {descriptor} {privacy}/>
{/if}
