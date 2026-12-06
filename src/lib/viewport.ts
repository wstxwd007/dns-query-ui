// Match the app shell and log layout media queries in app.css.
export type Viewport = {
  narrow: boolean;
  stackedLogs: boolean;
  compactRail: boolean;
  landscape: boolean;
  pointer: 'coarse' | 'fine';
};

export const initialViewport: Viewport = {
  narrow: false, stackedLogs: false, compactRail: false, landscape: false, pointer: 'fine'
};

export function observeViewport(notify: (viewport: Viewport) => void) {
  const narrow = matchMedia('(max-width: 700px)');
  const stackedLogs = matchMedia('(max-width: 1020px)');
  const compactRail = matchMedia('(max-width: 1279px)');
  const orientation = matchMedia('(orientation: landscape)');
  const coarse = matchMedia('(pointer: coarse), (hover: none)');
  const queries = [narrow, stackedLogs, compactRail, orientation, coarse];
  let actualPointer: Viewport['pointer'] | undefined;
  let previous: string | undefined;
  function sync() {
    const next: Viewport = {
      narrow: narrow.matches, stackedLogs: stackedLogs.matches, compactRail: compactRail.matches,
      landscape: orientation.matches, pointer: actualPointer ?? (coarse.matches ? 'coarse' : 'fine')
    };
    const key = JSON.stringify(next);
    if (key !== previous) {
      previous = key;
      notify(next);
    }
  }
  function pointer(event: PointerEvent) {
    const next = event.pointerType === 'touch' ? 'coarse' : 'fine';
    if (next === actualPointer) return;
    actualPointer = next;
    sync();
  }
  function keyboard(event: KeyboardEvent) {
    if (event.key !== 'Tab' && !event.key.startsWith('Arrow')) return;
    if (actualPointer === 'fine') return;
    actualPointer = 'fine';
    sync();
  }
  for (const query of queries) query.addEventListener('change', sync);
  window.addEventListener('pointerdown', pointer, {passive: true});
  window.addEventListener('keydown', keyboard);
  sync();
  return () => {
    for (const query of queries) query.removeEventListener('change', sync);
    window.removeEventListener('pointerdown', pointer);
    window.removeEventListener('keydown', keyboard);
  };
}
