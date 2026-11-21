export type BehaviorViewState = {
  search: string;
  summaryFilter: string;
  selectedWindow: string;
  scrollY: number;
};

export function nextBehaviorSummaryFilter(current: string, next: string) {
  return current === next ? "all" : next;
}

export function behaviorSearchText(item: any) {
  const grouped = Object.values(item.serviceGroups || {})
    .flatMap((group: any) => Array.isArray(group) ? group : []);
  return [
    item.clientIp,
    item.note,
    ...(item.services || []).concat(grouped).flatMap((service: any) => [
      service.service,
      service.vendor,
      service.role,
      service.roleLabel,
      service.category,
      service.categoryLabel,
      service.source === "learned" ? "本机学习 长期行为关联" : "",
      ...(service.samples || []).map((sample: any) => sample.domain)
    ]),
    ...(item.newDomains || []).flatMap((domain: any) => [
      domain.domain,
      domain.root,
      domain.service,
      domain.vendor,
      domain.role,
      domain.roleLabel,
      domain.category,
      domain.categoryLabel,
      domain.source === "learned" ? "本机学习 长期行为关联" : ""
    ])
  ].filter(Boolean).join(" ").toLowerCase();
}

export function filterBehaviorClients(clients: any[], summaryFilter: string, search: string) {
  const needle = search.trim().toLowerCase();
  return clients.filter((item) => {
    if (summaryFilter === "guardian" && !item.guardianEnabled) return false;
    if (summaryFilter !== "all" && summaryFilter !== "guardian" && item.status !== summaryFilter) return false;
    return !needle || behaviorSearchText(item).includes(needle);
  });
}
