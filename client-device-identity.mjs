/** Stable local identities for manually annotated DNS clients.
 * Values are random UUIDs stored only in app_settings; never export them directly. */
const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function readClientDeviceIdentities(raw) {
  const result = Object.create(null);
  try {
    const saved = JSON.parse(raw || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return result;
    for (const [clientIp, identity] of Object.entries(saved)) {
      if (clientIp.length > 0 && clientIp.length <= 128 &&
          typeof identity === 'string' && DEVICE_ID_RE.test(identity)) {
        result[clientIp] = identity.toLowerCase();
      }
    }
  } catch { /* corrupted optional metadata must not affect DNS logs or notes */ }
  return result;
}

export function ensureClientDeviceIdentities(previous, clientIps, createId) {
  if (typeof createId !== 'function') throw new TypeError('createId must be a function');
  const result = Object.assign(Object.create(null), previous || {});
  for (const rawIp of clientIps || []) {
    const clientIp = String(rawIp || '').trim();
    if (!clientIp || clientIp.length > 128 || result[clientIp]) continue;
    const identity = createId();
    if (typeof identity !== 'string' || !DEVICE_ID_RE.test(identity)) throw new Error('INVALID_DEVICE_IDENTITY');
    result[clientIp] = identity.toLowerCase();
  }
  return result;
}

export function updateClientDeviceIdentities(previous, { clientIp, originalClientIp = '' }) {
  const result = Object.assign(Object.create(null), previous || {});
  if (originalClientIp && originalClientIp !== clientIp) {
    const identity = result[originalClientIp];
    delete result[originalClientIp];
    if (identity) result[clientIp] = identity;
  }
  return result;
}

const DEVICE_VENDOR_PATTERNS = [
  ['vivo', /vivo|维沃/i],
  ['xiaomi', /小米|xiaomi|redmi|红米|poco/i],
  ['huawei', /华为|huawei|harmonyos/i],
  ['honor', /荣耀|honor/i],
  ['oppo', /oppo/i],
  ['oneplus', /一加|oneplus/i],
  ['realme', /realme|真我/i],
  ['zte', /中兴|zte/i],
  ['apple', /苹果|apple|iphone|ipad/i],
  ['samsung', /三星|samsung|galaxy/i],
  ['motorola', /摩托罗拉|motorola/i],
  ['google', /pixel|google/i],
];

export function inferClientDeviceVendor(note) {
  const value = String(note || '').trim();
  for (const [vendor, pattern] of DEVICE_VENDOR_PATTERNS) {
    if (pattern.test(value)) return vendor;
  }
  return 'unknown';
}
