<script lang="ts">
 import ServiceIcon from './ServiceIcon.svelte';
 let {descriptor,privacy=false}:{descriptor:any;privacy?:boolean}=$props();
</script>
{#if descriptor?.known && descriptor?.source!=='learned'}
 <span class="service-inline-label"><ServiceIcon service={descriptor} {privacy}/><span><b>{privacy ? "已隐藏服务" : descriptor.service}</b><small>{descriptor.categoryLabel} · {descriptor.roleLabel}</small></span></span>
{/if}
