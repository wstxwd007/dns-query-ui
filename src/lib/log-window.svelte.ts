import {onMount, tick} from 'svelte';
import {rowAtOffset, visibleLogWindow} from './visible-log-window';

const overscan = 250;

export function createLogWindow(rows: () => readonly {id: string}[], stacked: () => boolean) {
  let list: HTMLElement | undefined;
  let measures = $state.raw(new Map<string, number>());
  let showAll = $state(false);
  let viewport = $state({top: 0, height: typeof window === 'undefined' ? 900 : window.innerHeight});
  let frame = 0;
  let observer: ResizeObserver | undefined;
  let width: number | undefined;
  let scrollAnchor: {id: string; index: number; inset: number} | undefined;
  let restoreAnchor = false;
  const measured = new Map<Element, string>();
  const pending = new Map<Element, number>();
  const keyFor = (id: string, index: number) => (stacked() ? 'card:' : 'row:') + index + ':' + id;
  const offsets = $derived.by(() => {
    const values = [0];
    const fallback = stacked() ? 182 : 73;
    rows().forEach((item, index) => values.push(values[index] + (measures.get(keyFor(item.id, index)) ?? fallback)));
    return values;
  });
  const range = $derived(showAll
    ? {start: 0, end: rows().length, before: 0, after: 0}
    : visibleLogWindow(offsets, viewport.top, viewport.height, overscan));

  function sync() {
    const node = list;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    let top = -rect.top;
    const height = window.innerHeight;
    const oldOffsets = offsets;
    const anchorIndex = rowAtOffset(oldOffsets, top);
    if (width !== undefined && Math.abs(rect.width - width) > 4) {
      // Offscreen measurements belong to the previous column width.
      measures = new Map(Array.from(measured, ([row, key]) => [key, row.getBoundingClientRect().height]));
      pending.clear();
    } else if (pending.size) {
      const next = measures.size > 1100 ? new Map<string, number>() : new Map(measures);
      let changed = false;
      for (const [row, size] of pending) {
        const key = measured.get(row);
        if (key && size > 0 && next.get(key) !== size) {
          next.set(key, size);
          changed = true;
        }
      }
      pending.clear();
      if (changed) measures = next;
    }
    width = rect.width;
    let adjustment = 0;
    if (restoreAnchor && scrollAnchor && rows()[scrollAnchor.index]?.id === scrollAnchor.id) {
      const {index, inset} = scrollAnchor;
      const rowHeight = offsets[index + 1] - offsets[index];
      adjustment = offsets[index] + Math.min(inset, rowHeight - 1) - top;
    } else if (!showAll && top > 0 && top < oldOffsets.at(-1)! && anchorIndex > 0) {
      adjustment = offsets[anchorIndex] - oldOffsets[anchorIndex];
    }
    restoreAnchor = false;
    top += adjustment;
    if (viewport.top !== top || viewport.height !== height) viewport = {top, height};
    const nextIndex = rowAtOffset(offsets, top);
    const item = rows()[nextIndex];
    scrollAnchor = item && top > 0 && top < offsets.at(-1)!
      ? {id: item.id, index: nextIndex, inset: top - offsets[nextIndex]} : undefined;
    if (adjustment) void tick().then(() => { if (list === node) window.scrollBy(0, adjustment); });
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; sync(); });
  }

  function mountList(node: HTMLElement) {
    restoreAnchor = Boolean(scrollAnchor);
    list = node;
    schedule();
    return {destroy() { if (list === node) list = undefined; }};
  }

  function measureRow(node: HTMLElement, key: string) {
    measured.set(node, key);
    if (typeof ResizeObserver !== 'undefined') {
      observer ??= new ResizeObserver(entries => {
        // Apply state updates after observer delivery to avoid layout loops.
        for (const entry of entries) {
          pending.set(entry.target, entry.borderBoxSize?.[0]?.blockSize ?? entry.target.getBoundingClientRect().height);
        }
        schedule();
      });
      observer.observe(node);
    }
    return {destroy() { observer?.unobserve(node); measured.delete(node); pending.delete(node); }};
  }

  async function focus(index: number) {
    if (index < 0 || index >= rows().length || !list) return;
    if (index < range.start || index >= range.end) {
      window.scrollTo({top: window.scrollY + list.getBoundingClientRect().top + offsets[index] - 100});
      sync();
      await tick();
    }
    const button = list?.querySelector<HTMLElement>('[data-log-index="' + index + '"] button');
    button?.focus({preventScroll: true});
    button?.scrollIntoView({block: 'nearest'});
  }

  onMount(() => {
    window.addEventListener('scroll', schedule, {passive: true});
    window.addEventListener('resize', schedule);
    return () => {
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  });

  return {get range() { return range; }, get showAll() { return showAll; },
    toggleAll() { showAll = !showAll; schedule(); },
    keyFor, mountList, measureRow, focus, schedule};
}
