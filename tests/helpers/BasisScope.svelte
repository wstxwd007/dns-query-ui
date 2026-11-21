<script lang="ts">
 import RecognitionBasis from '../../src/components/RecognitionBasis.svelte';
 let {first,second}:{first:any[];second:any[]}=$props();let other=$state(false);
</script>
<button onclick={()=>other=!other}>切换项目</button>
<RecognitionBasis samples={other?second:first} descriptor={{known:true,service:other?'Second':'First',source:'builtin'}}/>
