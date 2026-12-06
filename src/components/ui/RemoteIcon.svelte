<script lang="ts">
  import {iconRevision} from "../../lib/icon-revision";
  import {acquireLogo} from "../../lib/logo-resource";
  import {whenNear} from "../../lib/near-viewport";
  let { iconKey, localSlug = null, fallback = '?', preferLocal = false, fallbackKind = null }: {
    iconKey?: string|null; localSlug?:string|null; fallback?:string;
    preferLocal?:boolean; fallbackKind?:string|null;
  } = $props();
  const valid=$derived(typeof iconKey==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(iconKey));
  const localValid=$derived(typeof localSlug==='string' && /^[a-z][a-z0-9-]{0,47}$/.test(localSlug));
  const remoteSrc=$derived(valid ? `/api/dqi/unified/icon/${iconKey}.png${$iconRevision ? '?v='+$iconRevision : ''}` : null);
  const firstSrc=$derived(preferLocal && localValid ? `/service-icons/${localSlug}.svg${$iconRevision ? "?v="+$iconRevision : ""}` : valid ? remoteSrc : localValid ? `/service-icons/${localSlug}.svg${$iconRevision ? "?v="+$iconRevision : ""}` : null);
  const secondSrc=$derived(preferLocal && valid ? remoteSrc : !preferLocal && localValid && valid ? `/service-icons/${localSlug}.svg${$iconRevision ? "?v="+$iconRevision : ""}` : null);
  const kind=$derived(['maps','shopping','video','social','music','gaming','cloud','general'].includes(fallbackKind||'') ? fallbackKind : null);
  // A category glyph is a loading/error fallback, never a layer behind a
  // successfully decoded (often transparent) SVG/PNG logo.
  let near = $state(false);
  let failedSrc = $state<string | null>(null);
  let resolved = $state<{key: string; url: string} | null>(null);
  let loadedSrc = $state<string | null>(null);
  const source = $derived(failedSrc === firstSrc ? secondSrc : firstSrc);
  const image = $derived(resolved?.key === source ? resolved?.url : null);
  const imageReady = $derived(Boolean(image) && loadedSrc === image);

  function onImageError(key: string) {
    loadedSrc = null;
    if (key === firstSrc && secondSrc && secondSrc !== key) failedSrc = key;
    else resolved = null;
  }

  $effect(() => {
    const key = source;
    if (!near || !key) return;
    const shared = acquireLogo(key);
    if (!shared) {
      resolved = {key, url: key};
      return;
    }
    let current = true;
    void shared.image.then(url => {
      if (!current) return;
      if (url) resolved = {key, url};
      else onImageError(key);
    });
    return () => {
      current = false;
      shared.release();
    };
  });
</script>
<span class="remote-icon-container" aria-hidden="true" use:whenNear={() => near = true}>
  {#if !imageReady}
    {#if kind}
    <svg class="remote-icon-category-fallback" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      {#if kind === 'maps'}
        <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>
      {:else if kind === 'shopping'}
        <path d="M5 9h14l-1 12H6L5 9Z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/>
      {:else if kind === 'video'}
        <rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3V9Z"/>
      {:else if kind === 'social'}
        <path d="M4 5h16v12H9l-5 4V5Z"/><path d="M8 10h8M8 14h5"/>
      {:else if kind === 'music'}
        <path d="M10 18V5l9-2v13"/><circle cx="7" cy="19" r="3"/><circle cx="16" cy="17" r="3"/>
      {:else if kind === 'gaming'}
        <path d="M7 9h10a5 5 0 0 1 5 5l-1 4a2 2 0 0 1-3 1l-3-2H9l-3 2a2 2 0 0 1-3-1l-1-4a5 5 0 0 1 5-5Z"/><path d="M7 12v4M5 14h4"/><circle cx="17" cy="13" r=".7" fill="currentColor"/>
      {:else if kind === 'cloud'}
        <path d="M7 18a5 5 0 0 1-1-10 7 7 0 0 1 13 3 3.5 3.5 0 0 1-.5 7H7Z"/>
      {:else}
        <circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c4 4 4 14 0 18M12 3c-4 4-4 14 0 18"/>
      {/if}
    </svg>
    {:else}
      <span class="service-brand-fallback">{fallback}</span>
    {/if}
  {/if}
  {#if image && source}
    {@const key = source}
    {#key key}<img class="remote-icon-image" src={image} alt="" width="28" height="28" loading="lazy" decoding="async" onload={() => loadedSrc = image || null} onerror={() => onImageError(key)}/>{/key}
  {/if}
</span>
