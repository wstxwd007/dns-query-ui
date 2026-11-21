// Display-only attribution comparison. Never imported by scoring or Guardian.
// Equivalence is explicit; a provider/parent or shared CDN is not an App alias.
const aliases = [
  ['alipay','支付宝'],['taobao','淘宝'],['tmall','天猫'],['kuaishou','快手'],
  ['amap','高德地图'], ['youku','优酷'], ['dingtalk','钉钉'], ['eleme','Ele.me','饿了么'], ['cainiao','菜鸟'], ['aliyun-drive','Aliyun Drive','阿里云盘'], ['bilibili', '哔哩哔哩'], ['jd', '京东'], ['iqiyi', '爱奇艺'], ['douyin', '抖音'],
  ['youtube'], ['netflix'], ['steam'], ['epicgames', 'Epic Games', 'epic-games'],
  ['xbox'], ['microsoft', 'Microsoft 服务'], ['microsoftazure', 'azure', 'Microsoft Azure'],
  ['alibabacloud', 'aliyun', 'Alibaba Cloud', '阿里云'], ['tencentcloud', 'tencent-cloud', 'Tencent Cloud', '腾讯云'],
  ['tencentgames', 'tencent-games', 'Tencent Games', '腾讯游戏'], ['meituan', '美团'],
  ['wechat', '微信'], ['qq'], ['tencent-video', '腾讯视频'], ['netease-games', '网易游戏']
];
/** @param {unknown} value */
const key = value => String(value || '').normalize('NFKC').trim().toLowerCase().replace(/[\s_/-]+/gu, '');
const identities = new Map(aliases.flatMap(group => group.map(alias => [key(alias), key(group[0])])));
export const DQI_COMPARISON_VERSION = 'attribution-alias-v2';
/** @type {Readonly<Record<string,string>>} */
export const dqiComparisonLabels = Object.freeze({
  agree: '一致', conflict: '待核对（不同归属）', candidateOnly: '只有 DQI 候选',
  ambiguous: '归属歧义 · 未识别', unmatched: '未匹配 · 中性', invalid: '名称无效 · 未识别'
});
/** @param {unknown} source */
export const dqiSourceLabel = source => source === 'learned' ? '本机学习' : source === 'custom' ? '本地规则' : source === 'unknown' ? '现有分类' : '内置';
/** @param {unknown} value */
function identity(value) { const normalized = key(value); return identities.get(normalized) || normalized; }
/** @param {Record<string,any>|null|undefined} dqi */
export function dqiMatchState(dqi) {
  return dqi?.status === 'resolved' && typeof dqi.primaryService === 'string' && dqi.primaryService.trim()
    ? 'resolved' : dqi?.status==='ambiguous' ? 'ambiguous' : dqi?.status==='unmatched' ? 'unmatched' : 'invalid';
}
/** @param {Record<string,any>|null|undefined} dqi
 * @param {Record<string,any>} [descriptor] */
export function compareDqiAttribution(dqi, descriptor = {}) {
  const service = descriptor.associationService || descriptor.service || '未识别';
  const serviceId = descriptor.associationServiceId || descriptor.serviceId || '';
  // A custom risk/category rule alone is not an identified service.
  const known = descriptor.known !== false && descriptor.source !== 'unknown'
    && Boolean(serviceId || (descriptor.known !== undefined && descriptor.source !== 'custom' && service !== '未识别')
      || (descriptor.known === undefined && ['builtin', 'catalog', 'learned'].includes(descriptor.source) && service !== '未识别'));
  const state = dqiMatchState(dqi);
  const same = known && [serviceId, service].filter(Boolean).some(value => identity(value) === identity(dqi?.primaryService));
  return {state: state === 'resolved' ? known ? same ? 'agree' : 'conflict' : 'candidateOnly' : state,
    builtinService: service, builtinSource: descriptor.source || 'unknown', builtinKnown: known,
    candidateService: state === 'resolved' ? dqi?.primaryService : null, basis: DQI_COMPARISON_VERSION};
}
/** @param {Record<string,any>} client */
export function behaviorSampleEntries(client) {
  /** @type {Array<{sample:Record<string,any>,descriptor:Record<string,any>,priority:number}>} */
  const entries = [];
  /** @param {Record<string,any>} sample @param {Record<string,any>} descriptor @param {number} priority */
  const add = (sample, descriptor, priority) => { if (typeof sample?.domain === 'string') entries.push({sample, descriptor, priority}); };
  for (const service of client?.services || []) for (const sample of service.samples || []) add(sample, service, 1);
  for (const group of Object.values(client?.serviceGroups || {})) if (Array.isArray(group))
    for (const service of group) for (const sample of service.samples || []) add(sample, service, 2);
  for (const sample of client?.newDomains || []) add(sample, sample, 3);
  return entries;
}
/** @param {Record<string,any>} client */
export function dqiClientSamples(client) {
  const rows = new Map();
  for (const {sample, descriptor, priority} of behaviorSampleEntries(client)) {
    if (!sample.dqi) continue;
    const sampleKey = sample.dqi.sampleKey || sample.domain.trim().toLowerCase().replace(/\.+$/, '');
    const comparison = sample.dqi.comparison || compareDqiAttribution(sample.dqi, descriptor);
    const previous = rows.get(sampleKey);
    const count = Math.max(Number(sample.count) || 0, previous?.count || 0);
    if (!previous || priority > previous.priority) rows.set(sampleKey, {...sample, sampleKey, count, comparison,
      builtinService: comparison.builtinService, builtinSource: comparison.builtinSource, priority});
    else previous.count = count;
  }
  return [...rows.values()].sort((a, b) => {
    /** @type {Record<string,number>} */
    const rank = {candidateOnly: 0, conflict: 1, ambiguous: 2, unmatched: 3, invalid: 4, agree: 5};
    return (rank[a.comparison.state] ?? 5) - (rank[b.comparison.state] ?? 5) || b.count - a.count || a.domain.localeCompare(b.domain);
  });
}
/** @param {Array<Record<string,any>>} rows */
export function summarizeDqiSamples(rows) {
  /** @type {{scope:string,sampledTotal:number,resolved:number,ambiguous:number,unmatched:number,invalid:number,agree:number,conflict:number,candidateOnly:number}} */
  const quality = {scope: 'unique-representative-domain-samples', sampledTotal: rows.length,
    resolved: 0, ambiguous: 0, unmatched: 0, invalid: 0, agree: 0, conflict: 0, candidateOnly: 0};
  for (const row of rows) {
    const state = dqiMatchState(row.dqi); quality[state] += 1;
    if (state === 'resolved' && ['agree', 'conflict', 'candidateOnly'].includes(row.comparison.state)) quality[/** @type {'agree'|'conflict'|'candidateOnly'} */(row.comparison.state)] += 1;
  }
  return quality;
}
/** @param {Array<Record<string,any>>} rows */
export function candidateServiceClues(rows, limit = 4) {
  const services = new Map();
  for (const row of rows) if (dqiMatchState(row.dqi) === 'resolved') {
    const service = row.dqi.primaryService;
    services.set(service, (services.get(service) || 0) + 1);
  }
  return [...services].map(([service, sampledDomains]) => ({service, sampledDomains}))
    .sort((a, b) => b.sampledDomains - a.sampledDomains || a.service.localeCompare(b.service)).slice(0, limit);
}
/** @param {Array<Record<string,any>>} rows */
export function reviewDomainSamples(rows, limit = 8) {
  return rows.filter(row => row.comparison.state !== 'agree').slice(0, limit)
    .map(row => ({domain: row.domain, state: row.comparison.state, candidateService: row.comparison.candidateService}));
}
