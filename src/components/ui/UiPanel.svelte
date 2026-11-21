<script lang="ts">
 import type {Snippet} from 'svelte';
 let {title='',subtitle='',children,actions,tone='neutral',label=''}:{title?:string;subtitle?:string;children?:Snippet;actions?:Snippet;tone?:string;label?:string}=$props();
</script>
<section class={`ui-panel ui-tone-${tone}`} aria-label={label||title}>
 {#if title}<header class="ui-panel-heading"><div><h3>{title}</h3>{#if subtitle}<p>{subtitle}</p>{/if}</div>{#if actions}<div class="ui-panel-actions">{@render actions()}</div>{/if}</header>{/if}
 {@render children?.()}
</section>
