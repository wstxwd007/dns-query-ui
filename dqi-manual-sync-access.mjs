/**
 * DNS Query UI: limited LAN-only manual candidate download without global UI login.
 * This does not authenticate a LAN user. It protects against remote / cross-origin
 * browser initiation in a deliberately unauthenticated, self-hosted installation.
 * GitHub credentials remain server-side and URLs remain pinned by the downloader.
 */
import { isIP } from 'node:net';

export function isLocalNetworkAddress(value) {
  const address = String(value || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (address === 'localhost' || address === '::1') return true;
  if (address.startsWith('::ffff:')) return isLocalNetworkAddress(address.slice(7));
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (isIP(address) === 6) {
    // ULA fc00::/7, link-local fe80::/10.
    return /^(fc|fd)/.test(address) || /^fe[89ab]/.test(address);
  }
  return false;
}

export function allowManualUnifiedSync(request, {
  configured = false,
  managementLogin = false,
  tokenReady = false,
  lanModeEnabled = true,
  requireOrigin = false
} = {}) {
  if (!configured) return false;
  if (managementLogin) return true; // Existing Basic auth preflight remains authoritative.
  if (!lanModeEnabled || !tokenReady) return false;

  const headers = request?.headers || {};
  if (headers.forwarded || headers['x-forwarded-for'] || headers['x-forwarded-host'] || headers['x-forwarded-proto'] || headers['x-real-ip'] || headers.via) return false;
  const host = headers.host;
  if (typeof host !== 'string' || host.length > 255) return false;
  let target;
  try { target = new URL('http://' + host); } catch { return false; }
  if (!isLocalNetworkAddress(target.hostname) || !isLocalNetworkAddress(request?.socket?.remoteAddress)) return false;
  if (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin') return false;

  if (requireOrigin) {
    if (typeof headers.origin !== 'string') return false;
    let origin;
    try { origin = new URL(headers.origin); } catch { return false; }
    if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== target.host) return false;
  }
  return true;
}
