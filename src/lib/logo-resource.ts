const versionedIcon = /^\/api\/dqi\/unified\/icon\/[a-z][a-z0-9-]{0,47}\.png\?v=dqi-unified-[a-f0-9]{64}$/;
const maximumBytes = 256 * 1024;
const maximumEntries = 64;
const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];

type Entry = {users: number; controller: AbortController; image: Promise<string | null>};
const active = new Map<string, Entry>();

async function load(url: string, signal: AbortSignal) {
  const response = await fetch(url, {credentials: 'same-origin', redirect: 'error', cache: 'no-cache', signal});
  if (!response.ok || response.headers.get('content-type') !== 'image/png' || !response.body) return null;
  const reader = response.body.getReader();
  const bytes = new Uint8Array(maximumBytes);
  let length = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (length + value.length > bytes.length) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, length);
    length += value.length;
  }
  if (length < pngHeader.length || !pngHeader.every((value, index) => bytes[index] === value)) return null;
  let binary = '';
  for (let index = 0; index < length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, Math.min(index + 8192, length)));
  }
  return 'data:image/png;base64,' + btoa(binary);
}

/** Reuse the same authorized response while consumers share a visible logo.
 * Drop the bytes when the last consumer leaves so a later mount revalidates. */
export function acquireLogo(url: string) {
  if (!versionedIcon.test(url)) return null;
  let entry = active.get(url);
  if (!entry) {
    if (active.size >= maximumEntries) return null;
    const controller = new AbortController();
    entry = {users: 0, controller, image: load(url, controller.signal).catch(() => null)};
    active.set(url, entry);
  }
  const current = entry;
  current.users++;
  let released = false;
  return {
    image: current.image,
    release() {
      if (released) return;
      released = true;
      if (--current.users > 0) return;
      current.controller.abort();
      active.delete(url);
    }
  };
}
