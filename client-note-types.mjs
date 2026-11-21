/** Optional device glyph metadata for existing client notes, stored in app_settings.
 * No change to DNS logs, client_notes columns, or SQLite schema version. */
export const CLIENT_DEVICE_TYPES = new Set(['auto','phone','tablet','pc','router','nas','game','tv','monitor','container','wearable','smart_home','iot','other']);

export function readClientDeviceTypes(raw) {
  const result = Object.create(null);
  try {
    const saved = JSON.parse(raw || '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return result;
    for (const [clientIp, kind] of Object.entries(saved)) {
      if (clientIp.length > 0 && clientIp.length <= 128 && CLIENT_DEVICE_TYPES.has(kind) && kind !== 'auto') result[clientIp] = kind;
    }
  } catch { /* older or corrupted optional metadata must not hide existing notes */ }
  return result;
}

/** Attach optional presentation metadata after a cached Behavior computation.
 * Does not modify the cached response or any score/Guardian/metric field. */
export function attachBehaviorDeviceTypes(payload, types) {
  if (!payload || !Array.isArray(payload.clients)) return payload;
  const clients = payload.clients.map(client => ({...client,
    deviceType: CLIENT_DEVICE_TYPES.has(types?.[client.clientIp]) ? types[client.clientIp] : 'auto'}));
  return {...payload, clients};
}

export function updateClientDeviceTypes(previous, { clientIp, originalClientIp='', deviceType='auto' }) {
  if (!CLIENT_DEVICE_TYPES.has(deviceType)) throw new Error('INVALID_CLIENT_DEVICE_TYPE');
  const result = Object.assign(Object.create(null), previous);
  if (originalClientIp && originalClientIp !== clientIp) delete result[originalClientIp];
  if (deviceType === 'auto') delete result[clientIp];
  else result[clientIp] = deviceType;
  return result;
}
