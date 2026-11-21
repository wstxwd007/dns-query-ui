<script lang="ts">
  let { kind = "auto" }: { kind?: string } = $props();
</script>
<svg class="device-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if kind === "phone"}<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>
  {:else if kind === "tablet"}<rect x="4" y="2" width="16" height="20" rx="2"/><path d="M11 18h2"/>
  {:else if kind === "router"}<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 13V6M17 13V6M7 17h.01M11 17h.01"/>
  {:else if kind === "nas"}<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 9h8M8 15h8M8 6h.01M8 12h.01M8 18h.01"/>
  {:else if kind === "monitor"}<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/><path d="M8 22h8M12 19v3"/>
  {:else if kind === "game"}<path d="M7 9h10a4 4 0 0 1 3.8 3l1.1 4.5a2.4 2.4 0 0 1-4 2.3L16 17H8l-1.9 1.8a2.4 2.4 0 0 1-4-2.3L3.2 12A4 4 0 0 1 7 9Z"/><path d="M7 13h4M9 11v4M16 12h.01M19 14h.01"/>
  {:else if kind === "tv"}<rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 22h8M12 18v4"/>
  {:else if kind === "container"}<rect x="3" y="4" width="7" height="7" rx="1"/><rect x="14" y="4" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>
  {:else if kind === "wearable"}<rect x="7" y="7" width="10" height="10" rx="3"/><path d="M9 7V2h6v5M9 17v5h6v-5"/><path d="M10 12h4"/>
  {:else if kind === "smart_home"}<path d="m3 11 9-8 9 8"/><path d="M5 10v11h14V10"/><path d="M9 21v-7h6v7"/><path d="m17 4 2-2"/>
  {:else if kind === "iot"}<rect x="5" y="6" width="14" height="12" rx="3"/><circle cx="12" cy="12" r="2"/><path d="M9 3h6M9 21h6"/>
  {:else if kind === "pc"}<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/>
  {:else}<path d="M4 7h16v10H4zM9 20h6M12 17v3"/>{/if}
</svg>
