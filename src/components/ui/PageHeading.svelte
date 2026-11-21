<script lang="ts">
 import type {Snippet} from 'svelte';
 let {title,eyebrow='',description='',actions}:{title:string;eyebrow?:string;description?:string;actions?:Snippet}=$props();
</script>
<header class="ui-page-heading"><div>{#if eyebrow}<small>{eyebrow}</small>{/if}<h1>{title}</h1>{#if description}<p>{description}</p>{/if}</div>{#if actions}<div class="ui-heading-actions">{@render actions()}</div>{/if}</header>
