<script lang="ts">
 import {serviceIcon, localIconFor, customLocalIconFor, type ServiceIconDescriptor} from '../../lib/service-icons';
 import RemoteIcon from './RemoteIcon.svelte';
 let {service,privacy=false}:{service:ServiceIconDescriptor;privacy?:boolean}=$props();
 const icon=$derived(serviceIcon(service));
 const localSlug=$derived(localIconFor(icon?.slug) || customLocalIconFor(icon?.slug));
 const fallbackKind=$derived((()=>{
   const role=String(service?.role||'');
   const category=String(service?.category||'');
   if(role==='maps_location')return 'maps';
   if(role==='shopping'||category==='shopping')return 'shopping';
   if(['short_video','video'].includes(role)||category==='video')return 'video';
   if(['social','messaging'].includes(role)||category==='social')return 'social';
   if(role==='music'||category==='music')return 'music';
   if(role==='game'||category==='game')return 'gaming';
   if(['cloud','cdn'].includes(role)||category==='cloud')return 'cloud';
   return 'general';
 })());
 const fallback=$derived(String(service?.service||'?').trim().slice(0,1).toUpperCase()||'?');
</script>
<span class="service-brand-icon" class:candidate={icon?.candidate} aria-hidden="true">
 {#if privacy}
   <span class="remote-icon-container"><span class="service-brand-fallback">?</span></span>
 {:else}
   <RemoteIcon iconKey={icon?.slug} {localSlug} preferLocal={!!localSlug} {fallback} {fallbackKind}/>
 {/if}
</span>
