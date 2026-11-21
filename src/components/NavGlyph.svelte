<script lang="ts">
  let { name }: { name: "menu" | "dashboard" | "behavior" | "logs" | "maintenance" | "settings" | "collapse" } = $props();
</script>

<svg class="nav-glyph" viewBox="0 0 24 24" aria-hidden="true">
  {#if name === "menu"}
    <path d="M4 7h16M4 12h16M4 17h16" />
  {:else if name === "dashboard"}
    <rect x="4" y="4" width="6" height="6" rx="1.4" />
    <rect x="14" y="4" width="6" height="6" rx="1.4" />
    <rect x="4" y="14" width="6" height="6" rx="1.4" />
    <rect x="14" y="14" width="6" height="6" rx="1.4" />
  {:else if name === "logs"}
    <path d="M7 4h8l3 3v13H7z" />
    <path d="M15 4v4h4M10 12h5M10 16h5" />
  {:else if name === "behavior"}
    <path d="M3.5 12s3.1-5.2 8.5-5.2 8.5 5.2 8.5 5.2-3.1 5.2-8.5 5.2S3.5 12 3.5 12z" />
    <circle cx="12" cy="12" r="2.7" />
  {:else if name === "maintenance"}
    <path d="M12 3.5 21 19H3z" />
    <path d="M12 9v4.5M12 17h.01" />
  {:else if name === "settings"}
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.09a2 2 0 0 1 1 1.74v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  {:else}
    <path d="m14 7-5 5 5 5" />
  {/if}
</svg>
