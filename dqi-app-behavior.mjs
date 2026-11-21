/**
 * Display-only app evidence for bounded, already-computed Behavior domain samples.
 * Does not change service classification, request counts, baseline, score, or Guardian.
 * DNS resolution is not proof of an App being opened or used.
 */
import { behaviorSampleEntries } from './dqi-comparison.mjs';
import { normalizeDqiDomain } from './dqi-readonly-adapter.mjs';

const IGNORE_ROLES = new Set(['advertising', 'analytics', 'telemetry']);
const MAX_DOMAINS = 256;

/** A dedicated, single-App candidate is evidence; shared/CDN/provider is not. */
function candidateFor(result) {
  if (result?.status !== 'associated' || typeof result.primary_app !== 'string') return null;
  const dedicated = (Array.isArray(result.evidence) ? result.evidence : []).filter(row =>
    row?.dns_role === 'dedicated' && row.app_id === result.primary_app &&
    ['candidate', 'reviewed'].includes(row.review_status)
  );
  if (!dedicated.length) return null;
  const first = dedicated[0];
  return {
    appId: first.app_id, name: String(first.name_zh || first.name || first.app_id),
    category: String(first.category || 'other'), iconKey: String(first.icon_key || ''),
    reviewStatus: dedicated.every(row => row.review_status === 'reviewed') ? 'reviewed' : 'candidate',
    confidence: String(first.confidence || 'candidate'),
    ruleDomain: String(first.domain || ''), matchMode: String(first.match_mode || ''),
    sourceId: String(first.source_id || 'unknown'), reference: String(first.reference || '').slice(0,240)
  };
}

export function overlayBehaviorAppCandidates(payload, catalog, {maxDomains = MAX_DOMAINS} = {}) {
  if (!Array.isArray(payload?.clients) || !catalog || typeof catalog.lookup !== 'function') return payload;
  if (!Number.isSafeInteger(maxDomains) || maxDomains < 1 || maxDomains > MAX_DOMAINS) throw new Error('DQI_APP_BEHAVIOR_LIMIT');
  const domains = new Map();
  const perClient = new Map();
  let ignored = 0;
  for (const client of payload.clients) {
    const names = new Set();
    for (const {sample, descriptor} of behaviorSampleEntries(client)) {
      if ((Number(sample.actual) || 0) <= 0 || descriptor?.infrastructure || sample?.infrastructure ||
          IGNORE_ROLES.has(descriptor?.role) || IGNORE_ROLES.has(sample?.role)) continue;
      const name = normalizeDqiDomain(sample.domain);
      if (!name || names.has(name)) continue;
      names.add(name);
      if (!domains.has(name)) {
        if (domains.size < maxDomains) domains.set(name, null);
        else ignored++;
      }
    }
    perClient.set(client.clientIp, names);
  }
  // The SQLite catalog is already verified by the unified downloader. Cache each
  // lookup once for a whole Behavior response; do not add DuckDB log queries.
  for (const name of domains.keys()) {
    const result = catalog.lookup(name, {includeCandidates:true});
    domains.set(name, candidateFor(result));
  }
  const clients = payload.clients.map(client => {
    const apps = new Map();
    for (const name of perClient.get(client.clientIp) || []) {
      const app = domains.get(name);
      if (!app) continue;
      const previous = apps.get(app.appId);
      if (previous) {
        previous.sampledDomains += 1;
        if (previous.domains.length < 3) previous.domains.push({domain:name,ruleDomain:app.ruleDomain,matchMode:app.matchMode});
        if (app.reviewStatus !== 'reviewed') previous.reviewStatus = 'candidate';
      } else {
        apps.set(app.appId, {...app,sampledDomains:1,
          domains:[{domain:name,ruleDomain:app.ruleDomain,matchMode:app.matchMode}]});
      }
    }
    return {...client,appCandidateEvidence:{source:'unified-app-catalog',scope:'bounded-representative-domains',
      candidateOnly:true,apps:[...apps.values()].sort((a,b)=>b.sampledDomains-a.sampledDomains||a.appId.localeCompare(b.appId)),
      inspectedDomains:[...(perClient.get(client.clientIp)||[])].filter(n=>domains.has(n)).length,
      partial:ignored>0}};
  });
  return {...payload,clients,appCandidateOverlay:{source:'unified-app-catalog',candidateOnly:true,
    inspectedDomains:domains.size,skippedDomains:ignored,partial:ignored>0,
    semantics:'Candidate-only dedicated DNS evidence. No App usage, Guardian, score, or counts changed.'}};
}
