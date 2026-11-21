<script lang="ts">
 let {kind='empty',title='暂无数据',detail='',onRetry}:{kind?:string;title?:string;detail?:string;onRetry?:()=>void}=$props();
</script>
<div class={`ui-state ui-state-${kind}`} role={kind==='error'?'alert':'status'} aria-busy={kind==='loading'}>
 <span class="ui-state-mark" aria-hidden="true">{kind==='error'?'!':kind==='loading'?'…':'○'}</span><div><strong>{title}</strong>{#if detail}<p>{detail}</p>{/if}</div>{#if onRetry}<button onclick={onRetry}>重试</button>{/if}
</div>
