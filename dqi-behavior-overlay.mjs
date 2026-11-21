// Pure post-processing of ALREADY computed, bounded Behavior samples.
import { normalizeDqiDomain } from './dqi-readonly-adapter.mjs';
import { behaviorSampleEntries, compareDqiAttribution, dqiClientSamples, summarizeDqiSamples,
  candidateServiceClues, reviewDomainSamples } from './dqi-comparison.mjs';
const sampleKey = name => normalizeDqiDomain(name) || 'raw:' + name;
export function behaviorEvidenceDomains(payload) {
  const domains = new Map();
  for (const client of payload?.clients || []) for (const {sample} of behaviorSampleEntries(client)) {
    const key = sampleKey(sample.domain); if (!domains.has(key)) domains.set(key, sample.domain);
  }
  return [...domains.values()];
}
export function overlayBehaviorEvidence(payload, reader, {maxDomains = 5000} = {}) {
  if (!payload || !Array.isArray(payload.clients) || !reader || typeof reader.matchBatch !== 'function') return payload;
  if (!Number.isSafeInteger(maxDomains) || maxDomains < 1 || maxDomains > 5000) throw new Error('DQI_OVERLAY_LIMIT');
  const names = behaviorEvidenceDomains(payload);
  if (names.length > maxDomains) return {...payload, dqiOverlay: {enabled: true, status: 'capacity-limited', enrichedDomains: 0, maxDomains}};
  const results = reader.matchBatch(names), known = new Map(names.map((name, i) => [sampleKey(name), results[i]]));
  const descriptors = new Map();
  for (const client of payload.clients) for (const entry of behaviorSampleEntries(client)) {
    const key = sampleKey(entry.sample.domain), previous = descriptors.get(key);
    if (!previous || entry.priority > previous.priority) descriptors.set(key, entry);
  }
  const evidence = new Map();
  for (const [key, r] of known) {
    if (!r) throw new Error('DQI_INCOMPLETE_MATCH');
    const dqi = {status: r.status, primaryService: r.primary_service, primaryCategory: r.primary_category,
      associatedServices: r.associated_services, purpose: r.purpose, matchedEvidenceCount: r.matched_evidence_count,
      classificationId: reader.classification_id, profile: reader.profile, integrityVerified: true, authenticated: false,
      normalizedDomain: r.domain, sampleKey: key,
      entityType:r.primary_entity_type|| (r.primary_category==='technology-provider'?'provider':'unlayered'),provider:r.provider||null,originGroups:r.origin_groups||[]};
    evidence.set(key, {...dqi, comparison: compareDqiAttribution(dqi, descriptors.get(key)?.descriptor)});
  }
  const get = name => evidence.get(sampleKey(name));
  const samples = service => ({...service, ...(Array.isArray(service.samples)
    ? {samples: service.samples.map(sample => ({...sample, dqi: get(sample.domain)}))} : {})});
  const clients = payload.clients.map(client => {
    const result = {...client,
      ...(client.services ? {services: client.services.map(samples)} : {}),
      ...(client.serviceGroups ? {serviceGroups: Object.fromEntries(Object.entries(client.serviceGroups)
        .map(([key, value]) => [key, Array.isArray(value) ? value.map(samples) : value]))} : {}),
      ...(client.newDomains ? {newDomains: client.newDomains.map(row => ({...row, dqi: get(row.domain)}))} : {})};
    const rows = dqiClientSamples(result);
    return {...result, dqiOverlay: {enabled: true, status: 'ok', quality: {...summarizeDqiSamples(rows), scopeLevel: 'device'},
      candidateServices: candidateServiceClues(rows), reviewDomains: reviewDomainSamples(rows)}};
  });
  const unique = new Map();
  for (const client of clients) for (const row of dqiClientSamples(client)) if (!unique.has(row.sampleKey)) unique.set(row.sampleKey, row);
  return {...payload, clients, dqiOverlay: {enabled: true, status: 'ok', profile: reader.profile,
    classificationId: reader.classification_id, enrichedDomains: names.length, quality: {...summarizeDqiSamples([...unique.values()]), scopeLevel: 'window'},
    semantics: 'DNS service association only; original classification, score, guardian and counts unchanged'}};
}
