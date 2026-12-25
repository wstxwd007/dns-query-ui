// UI-neutral view model. No HTML/links/images, no trusted identity projection.
const sources = new Set(['v2fly','adguard','disconnect','tracker_radar','public_endpoint_leads']);
const scopes = new Set(['exact','suffix','subdomains']);
const states = new Set(['source_statements_only','conflicting_source_labels']);
const hex = /^[a-f0-9]{64}$/;
/** @param {unknown} v */
const text = (v,max=500) => typeof v==='string' && v.trim().length>0 && v.length<=max && !/\p{C}/u.test(v);
/** @param {any} payload */
export function panelView(payload,{enabled=false,expanded=false}={}) {
  if (enabled!==true || expanded!==true || !payload || payload.format!=='dqi-knowledge-panel-v1' || payload.research_only!==true || payload.recognized!==false) return null;
  if (!states.has(payload.state) || !Array.isArray(payload.statements) || payload.statements.length===0 || payload.statements.length>64 || !Number.isSafeInteger(payload.generation) || payload.generation<1) return null;
  const rows=[];
  for (const s of payload.statements) {
    if (!s || !sources.has(s.source) || !scopes.has(s.scope) || !text(s.display_label) || !text(s.raw_label) || !text(s.scope_domain,253) || !text(s.source_kind) || !text(s.label_basis) || !Number.isSafeInteger(s.line_no) || s.line_no<1 || typeof s.snapshot_sha256!=='string' || !hex.test(s.snapshot_sha256) || typeof s.record_sha256!=='string' || !hex.test(s.record_sha256)) return null;
    if (s.match_relation!==(s.scope==='exact'?'exact_host':'list_scope_only')) return null;
    rows.push({source:s.source, sourceKind:s.source_kind, displayLabel:s.display_label, originalLabel:s.raw_label, scope:s.scope, domain:s.scope_domain, basis:s.label_basis, line:s.line_no, snapshot:s.snapshot_sha256, record:s.record_sha256});
  }
  return {heading:'公开来源记录（非可信识别）',warning:payload.state==='conflicting_source_labels'?'来源标签存在冲突；不推断归属。':'仅展示来源陈述；不证明域名控制权、应用或用户行为。',rows};
}
