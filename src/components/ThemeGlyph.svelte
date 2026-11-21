<script lang="ts">
  let { theme }: { theme: "system" | "light" | "dark" } = $props();
</script>

<span class="theme-glyph" aria-hidden="true">
  <svg viewBox="0 0 24 24">
    {#if theme === "light"}
      <circle cx="12" cy="12" r="3.6"></circle>
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"></path>
    {:else if theme === "dark"}
      <path class="moon" d="M19.3 15.2A8.1 8.1 0 0 1 8.8 4.7a8.1 8.1 0 1 0 10.5 10.5Z"></path>
    {:else}
      <circle cx="12" cy="12" r="3.6"></circle>
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M18.7 5.3l-1.4 1.4M6.7 17.3l-1.4 1.4"></path>
    {/if}
  </svg>
  {#if theme === "system"}<small>A</small>{/if}
</span>
