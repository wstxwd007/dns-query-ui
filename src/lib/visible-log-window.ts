export function rowAtOffset(offsets: readonly number[], position: number) {
  let start = 0;
  let end = offsets.length - 1;
  while (start < end) {
    const middle = (start + end + 1) >>> 1;
    if (offsets[middle] <= position) start = middle;
    else end = middle - 1;
  }
  return Math.min(start, Math.max(0, offsets.length - 2));
}

export function visibleLogWindow(offsets: readonly number[], top: number, height: number, overscan: number) {
  const count = offsets.length - 1;
  if (count === 0) return {start: 0, end: 0, before: 0, after: 0};
  const start = rowAtOffset(offsets, top - overscan);
  const end = rowAtOffset(offsets, Math.max(0, top + height) + overscan) + 1;
  return {start, end, before: offsets[start], after: offsets[count] - offsets[end]};
}
