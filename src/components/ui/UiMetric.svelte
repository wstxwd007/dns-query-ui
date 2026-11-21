<script lang="ts">
 let {label,value='—',detail='',unit='',tone='neutral',icon='',onSelect}:{label:string;value?:string|number;detail?:string;unit?:string;tone?:string;icon?:'stack'|'resolver'|'shield'|'pulse'|'';onSelect?:()=>void}=$props();
</script>
{#snippet content()}
{#if icon}
  <span class="ui-metric-emblem" aria-hidden="true">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
      {#if icon === 'stack'}
        <path d="m12 3-9 5 9 5 9-5-9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>
      {:else if icon === 'resolver'}
        <ellipse cx="12" cy="5.5" rx="8" ry="3"/><path d="M4 5.5v12c0 1.65 3.58 3 8 3s8-1.35 8-3v-12M4 11.5c0 1.65 3.58 3 8 3s8-1.35 8-3"/>
      {:else if icon === 'shield'}
        <path d="m12 2 8 4v6c0 5-3.5 8-8 10-4.5-2-8-5-8-10V6l8-4Z"/><path d="M12 8v8M8 12h8"/>
      {:else if icon === 'pulse'}
        <path d="M2 12h5l3-7 4 14 3-7h5"/>
      {/if}
    </svg>
  </span>
{/if}
<span class="ui-metric-label">{label}</span><strong>{value}{#if unit}<small>{unit}</small>{/if}</strong><span class="ui-metric-detail">{detail}</span>{/snippet}
{#if onSelect}<button class={`ui-metric ui-tone-${tone}`} onclick={onSelect}>{@render content()}<span class="ui-metric-arrow" aria-hidden="true">↗</span></button>{:else}<article class={`ui-metric ui-tone-${tone}`}>{@render content()}</article>{/if}
