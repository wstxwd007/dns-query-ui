export function whenNear(node: Element, show: () => void) {
  if (typeof IntersectionObserver === 'undefined') {
    show();
    return;
  }
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    show();
  }, {rootMargin: '240px 0px'});
  observer.observe(node);
  return {destroy() { observer.disconnect(); }};
}
