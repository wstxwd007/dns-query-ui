<script lang="ts">
 import ServiceIcon from './ServiceIcon.svelte';
 let {descriptor,privacy=false}:{descriptor:any;privacy?:boolean}=$props();
 const meta = $derived(
   descriptor?.roleLabel && descriptor.roleLabel !== descriptor.categoryLabel
     ? `${descriptor.categoryLabel} · ${descriptor.roleLabel}`
     : (descriptor?.categoryLabel || descriptor?.roleLabel || "")
 );
</script>
{#if descriptor?.known && descriptor?.source!=='learned'}
 <span class="service-inline-label"><ServiceIcon service={descriptor} {privacy}/><span><b>{privacy ? "已隐藏服务" : descriptor.service}</b>{#if meta}<small>{meta}</small>{/if}</span></span>
{/if}
