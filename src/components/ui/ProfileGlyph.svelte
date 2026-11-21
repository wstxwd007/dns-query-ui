<script lang="ts">let {kind='services'}:{kind?:string}=$props();</script>
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
 {#if kind==='services'}<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M5 7h14M5 17h14"/>
 {:else if kind==='infrastructure'}<path d="m3 7 9-5 9 5-9 5-9-5Zm0 5 9 5 9-5M3 17l9 5 9-5"/>
 {:else if kind==='history'}<rect x="3" y="14" width="4" height="7" rx="1"/><rect x="10" y="9" width="4" height="12" rx="1"/><rect x="17" y="3" width="4" height="18" rx="1"/>
 {:else if kind==='domains'}<path d="M3 11V3h8l10 10-8 8L3 11Z"/><circle cx="7" cy="7" r="1"/>
 {:else if kind==='guardian'}<path d="m12 2 9 4v6c0 5-5 8-9 10-4-2-9-5-9-10V6l9-4Z"/><path d="m8 12 3 3 5-6"/>
 {:else}<path d="m12 3 10 18H2L12 3Z"/><path d="M12 9v5m0 3v1"/>{/if}
</svg>
