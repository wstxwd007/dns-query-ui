# R3.2 覆盖与层级比较：仅公开合成输入

**SYNTHETIC，非实网频率与独立准确率。** 10,000 条冻结公共样本经热库/Parquet，再附加 1,100 条刻意覆盖新角色/边界的公共样本；不能把增益外推为家庭覆盖。截止时间统一，原五类统计排除规则；实际导出 raw 24h=7,216 / 7d=11,100，included 24h=4,046 / 7d=6,343。全量失败不退化为 Top 样本。

| 候选 | 窗口/分母 | 唯一域名 | 请求数 | resolved/ambiguous/unmatched/invalid（域名） | 关联覆盖 unique% | 关联覆盖 query-weighted% |
|---|---|---:|---:|---|---:|---:|
| old_cn-priority | raw_24h | 21 | 7216 | 12/0/8/1 | 57.14 | 51.04 |
| old_cn-priority | raw_7d | 21 | 11100 | 12/0/8/1 | 57.14 | 51.35 |
| old_cn-priority | included_24h | 19 | 4046 | 11/0/8/0 | 57.89 | 55.19 |
| old_cn-priority | included_7d | 19 | 6343 | 11/0/8/0 | 57.89 | 55.53 |
| old_full | raw_24h | 21 | 7216 | 13/0/7/1 | 61.9 | 60.28 |
| old_full | raw_7d | 21 | 11100 | 13/0/7/1 | 61.9 | 60.36 |
| old_full | included_24h | 19 | 4046 | 12/0/7/0 | 63.16 | 61.84 |
| old_full | included_7d | 19 | 6343 | 12/0/7/0 | 63.16 | 61.88 |
| new_cn-priority | raw_24h | 21 | 7216 | 14/0/6/1 | 66.67 | 52.43 |
| new_cn-priority | raw_7d | 21 | 11100 | 14/0/6/1 | 66.67 | 53.15 |
| new_cn-priority | included_24h | 19 | 4046 | 13/0/6/0 | 68.42 | 57.66 |
| new_cn-priority | included_7d | 19 | 6343 | 13/0/6/0 | 68.42 | 58.68 |
| new_full | raw_24h | 21 | 7216 | 15/0/5/1 | 71.43 | 61.67 |
| new_full | raw_7d | 21 | 11100 | 15/0/5/1 | 71.43 | 62.16 |
| new_full | included_24h | 19 | 4046 | 14/0/5/0 | 73.68 | 64.31 |
| new_full | included_7d | 19 | 6343 | 14/0/5/0 | 73.68 | 65.03 |

下表为排除后 7d 同一请求分母的主身份层级；provider 关联保留但不重复计权。完整各窗口分层与按域名/请求的 agree/conflict/candidateOnly 见 synthetic-summary.json。

| 候选 | App 请求 | provider 请求 | 基础设施请求 | 广告/遥测请求 | service 请求 | agree/conflict/candidateOnly 请求 |
|---|---:|---:|---:|---:|---:|---|
| old_cn-priority | 2419 | 1103 | 0 | 0 | 0 | 2419 / 500 / 603 |
| old_full | 2822 | 1103 | 0 | 0 | 0 | 2822 / 500 / 603 |
| new_cn-priority | 2819 | 603 | 0 | 200 | 100 | 2619 / 400 / 703 |
| new_full | 3222 | 603 | 0 | 200 | 100 | 3022 / 400 / 703 |

invalid 仍计入分母；关联覆盖含 ambiguous，与唯一 resolved 覆盖分列在 JSON。infra 在此样本为 0，不能把没有出现理解为库缺失能力。内置对照为随交付的静态 catalog，不自动读取/改动 NAS 学习/自定义分类。API 页面仍用原正式聚合，不能以这份候选样本改变计数/Guardian。

72 条新黄金合同来源辅助、分 dev/holdout；旧 229 和旧 oracle 原样保留。合同通过与规则自匹配只能证明边界/实现一致性。真实 QNAP 24h/7d 全量覆盖、独立人工 precision、false-positive、被新规则误归属比例全部 **NOT TESTED**；相应 JSON 字段为 null，不填造 100% 或 0%。可使用交付 NAS 本地标签工具计算人工提供标注，操作员必须独立审核，不上传任何域名/IP/设备信息。
