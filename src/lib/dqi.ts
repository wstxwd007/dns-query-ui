// Shared display semantics with the additive API overlay; never used for risk decisions.
export { dqiClientSamples, summarizeDqiSamples, candidateServiceClues, dqiComparisonLabels, dqiSourceLabel } from '../../dqi-comparison.mjs';
export const dqiStateLabels: Record<string,string> = {
  resolved: '唯一候选服务', ambiguous: '存在归属歧义', unmatched: '未匹配 · 中性', invalid: '查询名无法规范化'
};
