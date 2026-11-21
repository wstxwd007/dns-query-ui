<script lang="ts">
  let { hint, label }: { hint: string; label: string } = $props();
  let expanded = $state(false);
  let hovering = $state(false);
  const open = $derived(expanded || hovering);
</script>
<span class="field-help-control">
  <button type="button" class="field-help-trigger" aria-label={`${label}说明`} aria-expanded={open}
    onclick={() => expanded = !expanded}
    onpointerenter={(event) => { if (event.pointerType === 'mouse') hovering = true; }}
    onpointerleave={() => hovering = false}
    onblur={() => expanded = false}>?</button>
  {#if open}<span class="field-help-popover" role="tooltip">{hint}</span>{/if}
</span>
