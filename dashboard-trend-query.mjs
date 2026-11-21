// Dashboard trend counts must keep their original calendar buckets and exclusion
// semantics. Classify each qualifying event into one bucket before aggregation,
// rather than joining every event to a range of bucket rows.
export const TREND_COUNTS = {
  normal: "diagnostic_class = 'normal'",
  latency_observe: "diagnostic_class = 'latency_observe'",
  client_format_error: "diagnostic_class = 'client_format_error'",
  cached_failure_response: "diagnostic_class = 'cached_failure_response'",
  blocked: "diagnostic_class = 'blocked'",
  nxdomain: "diagnostic_class IN ('nxdomain', 'ipv4_ptr_nxdomain', 'ipv6_ptr_nxdomain')",
  warning_slow: "diagnostic_class = 'warning_slow'",
  severe: "diagnostic_class IN ('critical_slow', 'upstream_resolution_failure', 'dns_service_failure', 'refused', 'protocol_error')",
  dns_failure: `response_type <> 'Blocked'
    AND diagnostic_class <> 'client_format_error'
    AND (rcode IN ('ServerFailure', 'Refused') OR diagnostic_class = 'protocol_error')`
};

export function buildDashboardTrendQuery(buckets, trendStart, end, exclusionFilter) {
  if (!Array.isArray(buckets) || buckets.length === 0) throw new Error('Dashboard trend requires buckets');
  const iso = (date) => {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime())) throw new Error('Invalid trend bucket boundary');
    return date.toISOString();
  };
  const starts = buckets.map((bucket) => iso(bucket.start));
  const ends = buckets.map((bucket) => iso(bucket.end));
  for (let i = 0; i < buckets.length; i += 1) {
    if (starts[i] >= ends[i] || (i > 0 && starts[i] !== ends[i - 1])) {
      throw new Error('Dashboard trend buckets must be nonempty and contiguous');
    }
  }
  if (starts[0] !== trendStart || ends.at(-1) !== end) {
    throw new Error('Dashboard trend bounds differ from the requested window');
  }
  // Split the ordered UTC ISO boundaries into a balanced decision tree. Each
  // event crosses O(log(bucket count)) predicates; equality goes to the next
  // bucket, preserving the original [start, end) SQL semantics.
  const boundaryParams = [];
  function classify(first, last) {
    if (first === last) return String(first);
    const mid = Math.floor((first + last) / 2);
    boundaryParams.push(ends[mid]);
    const left = classify(first, mid);
    const right = classify(mid + 1, last);
    return `(CASE WHEN timestamp < ? THEN ${left} ELSE ${right} END)`;
  }
  const bucketSql = classify(0, buckets.length - 1);
  const countSql = Object.entries(TREND_COUNTS)
    .map(([name, condition]) => `COUNT(*) FILTER (WHERE ${condition}) AS ${name}`)
    .join(',\n        ');
  const projection = ['total', ...Object.keys(TREND_COUNTS)]
    .map((field) => `COALESCE(aggregated.${field}, 0) AS ${field}`)
    .join(',\n      ');
  const placeholders = buckets.map((_, index) => `(${index})`).join(', ');
  return {
    sql: `WITH events AS (
      SELECT ${bucketSql} AS bucket, diagnostic_class, response_type, rcode
      FROM all_logs
      WHERE timestamp >= ? AND timestamp < ? AND ${exclusionFilter.where}
    ), aggregated AS (
      SELECT bucket, COUNT(*) AS total,
        ${countSql}
      FROM events GROUP BY bucket
    )
    SELECT buckets.bucket, ${projection}
    FROM (VALUES ${placeholders}) AS buckets(bucket)
    LEFT JOIN aggregated ON aggregated.bucket = buckets.bucket
    ORDER BY buckets.bucket`,
    params: [...boundaryParams, trendStart, end, ...exclusionFilter.params]
  };
}
