# R3 API 与样本统计口径

所有现有路由、请求参数、认证、API version、Schema 4111 和原字段含义保留。`server.mjs` 未修改。R3 只扩展 DQI 派生字段，不把候选数据写入日志、统计表或 Guardian。

## Behavior 附加字段

| 位置 | 新增字段 | 含义 |
| --- | --- | --- |
| root `dqiOverlay.quality` | sampledTotal、resolved、ambiguous、unmatched、invalid、agree、conflict、candidateOnly、scope、scopeLevel | 本窗口所有客户端代表域名的去重并集；scopeLevel=window |
| client `dqiOverlay.quality` | 同上 | 当前设备的去重代表域名；scopeLevel=device |
| client `dqiOverlay.candidateServices` | service、sampledDomains；最多 4 项 | 唯一候选服务线索，以代表域名个数排序，不能视为主动使用次数 |
| client `dqiOverlay.reviewDomains` | domain、state、candidateService；最多 8 项 | 优先核对只有候选、不同归属、歧义、未匹配、无效项；不是风险列表 |
| sample `.dqi` | 原字段保留，新增 normalizedDomain、sampleKey、comparison | 同一规范化域名在服务、新域名、证据面板复用同一候选对照 |
| `.dqi.comparison` | state、builtinService、builtinSource、builtinKnown、candidateService、basis | 展示对照，不参与正式分类、评分、统计或守护 |

`/api/behavior/client/:clientIp` 仍由同一窗口结果取 client；root 的 quality 是窗口并集，client.dqiOverlay.quality 才是该设备分母。不能将各设备 sampledTotal 相加当作全窗口不同域名数。

规范化使用现有 DQI normalizer；合法域名按规范化结果去重，非法名称按原始名称保留为独立代表样本，跨视图重复不累加。样本请求量仅用于设备内核对排序，同一设备跨视图取最大值，不把副本相加。统计关系：

```text
sampledTotal = resolved + ambiguous + unmatched + invalid
resolved = agree + conflict + candidateOnly
```

- resolved：存在唯一候选主服务；不是已确认服务。
- ambiguous/unmatched/invalid：均不属于已识别，不转为高风险。
- agree：与现有服务身份的显式别名一致（如京东/JD、哔哩哔哩/Bilibili）。一致不代表真实性或准确率通过。
- conflict：服务标签/归属粒度不同，需要核对；不自动认定内置或候选错误。腾讯 provider 与微信、Google 与 YouTube、共享 CDN 与具体应用不视为同义。
- candidateOnly：现有分类没有具体服务身份，只有 DQI 候选。仅有本地风险类别规则也不能充当具体服务名；本地规则及其决策继续保留。

`enrichedDomains` 保留“送入匹配的去重代表域名数”的含义，包含非 resolved 状态，不表示成功数。预算仍为 5,000 个去重代表域名，单 worker reader 批次 500；超预算整体不做部分附加。关闭 DQI 时不附加新字段，原 JSON 继续使用；缓存/开关不会重建 Dashboard Snapshot。

UI 使用 **代表域名样本匹配情况**，不称全量 DNS 覆盖率或识别准确率。Top 活动保留原算法，新增独立的“候选服务线索”小结。宽泛 provider/cloud/CDN 不能推出正在使用具体网站、观看内容或发生支付。

## GitHub 状态扩展

GET `/api/dqi/status` 的既有 enabled/mode/active/profiles/reasonCode/github.lastSync 均保留。新增：

| 字段 | 含义 |
| --- | --- |
| github.databaseLoaded | 当前是否确实已加载可提供证据的 reader；与网络是否正常分开 |
| github.cache.generatedAt / loadedFrom / classificationId | 已加载候选的生成时间、online/cache 来源与身份；没有加载时生成时间可为 null |
| github.lastOnlineSuccess | 最近完成下载与完整校验的在线成功记录；兼容保留 lastSync |
| github.lastAttempt | 最近在线尝试 at/status/stage/operation/completedAt/errorCode/reasonCode |

连接超时保存 `stage=connect`、`errorCode=UND_ERR_CONNECT_TIMEOUT`，同时保留实际操作（如 artifact_list/download）。原异常 message、下载 URL、Token、文件路径和 DNS 内容不会写入状态。

每个 profile 成功下载后仅在 DQI 私有目录增加 `sync-state-<profile>.json`：原子写入、0600、小于 4 KiB、固定白名单元数据。离线恢复重新校验数据库，且只在 receipt 的 profile/classificationId 与当前 reader 一致时恢复历史在线成功时间。R2 旧缓存没有 receipt 时显示“未记录”，仍可正常加载。此 JSON 不改变 SQLite Schema，也不阻碍 R2 回滚。

新状态没有引入远程同步/启用入口，也未扩大 PAT 权限。签名真实性仍未通过，`production.enableAllowed=false`；R2 已存在的管理员显式 GitHub 候选展示模式继续保留，不能将其误称为签名安全情报。
