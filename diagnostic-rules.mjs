export const CLIENT_FORMAT_NAME_SQL = `(
  trim(qname) = ''
  OR lower(trim(qname)) IN ('null', '(null)', '"null"', '(empty)')
  OR lower(qname) LIKE '%(null)%'
  OR regexp_matches(lower(trim(qname)), '^[a-z][a-z0-9+.-]*://')
  OR regexp_matches(qname, '[/\\\\?#@[:space:]:]')
  OR length(rtrim(qname, '.')) > 253
  OR regexp_matches(rtrim(qname, '.'), '(^|\\\\.)[^.]{64,}(\\\\.|$)')
)`;

export const DIAGNOSTIC_CLASS_SQL = `CASE
  WHEN response_type = 'Blocked' THEN 'blocked'
  WHEN rcode = 'ServerFailure' AND response_type = 'Recursive' THEN 'upstream_resolution_failure'
  WHEN rcode = 'ServerFailure' AND response_type = 'Cached' THEN 'cached_failure_response'
  WHEN rcode = 'ServerFailure' THEN 'dns_service_failure'
  WHEN rcode = 'Refused' THEN 'refused'
  WHEN rcode = 'FormatError' AND ${CLIENT_FORMAT_NAME_SQL} THEN 'client_format_error'
  WHEN rcode IN ('FormatError', 'NotImplemented') THEN 'protocol_error'
  WHEN rcode = 'NxDomain' AND qname LIKE '%.ip6.arpa' THEN 'ipv6_ptr_nxdomain'
  WHEN rcode = 'NxDomain' AND (qtype = 'PTR' OR qname LIKE '%.in-addr.arpa') THEN 'ipv4_ptr_nxdomain'
  WHEN rcode = 'NxDomain' THEN 'nxdomain'
  WHEN rcode = 'NoError' AND response_rtt >= 2000 THEN 'critical_slow'
  WHEN rcode = 'NoError' AND response_rtt >= 500 THEN 'warning_slow'
  WHEN rcode = 'NoError' AND response_rtt >= 100 THEN 'latency_observe'
  ELSE 'normal'
END`;

export const ACTIONABLE_CLASS_SQL = "diagnostic_class IN ('upstream_resolution_failure', 'dns_service_failure', 'refused', 'protocol_error', 'warning_slow', 'critical_slow')";

export const DIAGNOSTIC_INDEX_CLAUSES = {
  normal: "diagnostic_class = 'normal'",
  blocked: "diagnostic_class = 'blocked'",
  abnormal: "diagnostic_class IN ('upstream_resolution_failure', 'dns_service_failure', 'refused', 'protocol_error', 'warning_slow', 'critical_slow')",
  upstream_resolution_failure: "diagnostic_class = 'upstream_resolution_failure'",
  cached_failure_response: "diagnostic_class = 'cached_failure_response'",
  dns_service_failure: "diagnostic_class = 'dns_service_failure'",
  upstream_failure: "diagnostic_class = 'upstream_resolution_failure'",
  refused: "diagnostic_class = 'refused'",
  nxdomain: "diagnostic_class = 'nxdomain'",
  nxdomain_all: "diagnostic_class IN ('nxdomain', 'ipv4_ptr_nxdomain', 'ipv6_ptr_nxdomain')",
  ptr_nxdomain: "diagnostic_class IN ('ipv4_ptr_nxdomain', 'ipv6_ptr_nxdomain')",
  ipv4_ptr_nxdomain: "diagnostic_class = 'ipv4_ptr_nxdomain'",
  ipv6_ptr_nxdomain: "diagnostic_class = 'ipv6_ptr_nxdomain'",
  protocol_error: "diagnostic_class = 'protocol_error'",
  client_format_error: "diagnostic_class = 'client_format_error'",
  latency_observe: "diagnostic_class = 'latency_observe'",
  warning_slow: "diagnostic_class = 'warning_slow'",
  critical_slow: "diagnostic_class = 'critical_slow'",
  severe: "diagnostic_class IN ('critical_slow', 'upstream_resolution_failure', 'dns_service_failure', 'refused', 'protocol_error')"
};

export function isClientFormatQueryName(value) {
  const qname = String(value || '').trim();
  const lower = qname.toLowerCase();
  if (!qname || ['null', '(null)', '"null"', '(empty)'].includes(lower)) return true;
  if (lower.includes('(null)')) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(qname)) return true;
  if (/[/\\\\?#@\s:]/u.test(qname)) return true;
  const withoutRootDot = qname.endsWith('.') ? qname.slice(0, -1) : qname;
  if (withoutRootDot.length > 253) return true;
  return withoutRootDot.split('.').some((label) => label.length > 63);
}

export function diagnosticReason(row) {
  const stored = String(row.diagnostic_class || '');
  if (stored && stored !== 'upstream_failure') return stored;
  if (row.response_type === 'Blocked') return 'blocked';
  if (row.rcode === 'ServerFailure' && row.response_type === 'Recursive') return 'upstream_resolution_failure';
  if (row.rcode === 'ServerFailure' && row.response_type === 'Cached') return 'cached_failure_response';
  if (row.rcode === 'ServerFailure') return 'dns_service_failure';
  if (row.rcode === 'Refused') return 'refused';
  if (row.rcode === 'FormatError' && isClientFormatQueryName(row.qname)) return 'client_format_error';
  if (['FormatError', 'NotImplemented'].includes(row.rcode)) return 'protocol_error';
  if (row.rcode === 'NxDomain') {
    const qname = String(row.qname || '').toLowerCase();
    if (qname.endsWith('.ip6.arpa')) return 'ipv6_ptr_nxdomain';
    if (row.qtype === 'PTR' || qname.endsWith('.in-addr.arpa')) return 'ipv4_ptr_nxdomain';
    return 'nxdomain';
  }
  const rtt = Number(row.response_rtt);
  if (row.rcode === 'NoError' && Number.isFinite(rtt) && rtt >= 2000) return 'critical_slow';
  if (row.rcode === 'NoError' && Number.isFinite(rtt) && rtt >= 500) return 'warning_slow';
  if (row.rcode === 'NoError' && Number.isFinite(rtt) && rtt >= 100) return 'latency_observe';
  return 'normal';
}
