# EM-4-R1 QNAP 真实数据联合隔离验收回执

**最终结论为 REJECT，本轮实机准入在 Gate A 停止。** 远端制品身份、原 OCI 内容、验收包和原 J4 签名独立核验通过。日志展示的单航班只控制本路径，共用的 DQI Worker 缺少总待处理上限及超时任务撤回。该资源控制缺口须先处理或获单独验收决定。本轮未连接 QNAP，Gate B–H 的实机证据均待验证。

## Gate A 远端证据

- PR #15 为 OPEN / Draft，未合并，远端分支 engineering/em-0-2 指向 3abd6839f19f72854303f46e528f3f0d971daf1c。Run 47629097661 的 headSha 与其一致，源码 tree 为 420cab56bcbe51abd0b3c1f749b6aeae1fec9120。Web、AMD64、ARM64 与 Index 四个 Job 均成功。 [Draft PR](https://github.com/wstxwd007/dns-query-ui/pull/15) · [冻结 Run](https://github.com/wstxwd007/dns-query-ui/actions/runs/47629097661)
- 远端七个 Artifact 的 Run 和源码约束一致。独立重算已保存的组合 OCI ZIP、小型镜像身份和两份平台证据原始 SHA256，均匹配 GitHub API。打开组合 OCI 原件核对 Index、两平台 Manifest、Config、每架构 8 层的压缩摘要与 Diff ID，以及 SPDX SBOM 和 Provenance subject。每架构 SBOM 有 28 个包。AMD64 和 ARM64 的原生 smoke、Trivy 均与各自精确 Manifest 绑定，扫描配置口径下漏洞、密钥和配置项均为零。 [原 OCI Artifact](https://github.com/wstxwd007/dns-query-ui/actions/runs/47629097661/artifacts/15978608716)
- 3abd683 至本地报告 5b4ae87 的差异只有报告、机器可读结果和 SOURCE-SHA256SUMS。重新校验两个报告 blob 和此前六份原始测量。远端 Draft 保持源码 checkpoint。 [R1 工程报告](acceptance-em4-r1.zh-CN.md)
- 验收包 SHA256 为 d9197d00da261b40f91e5a4176623cf9a03327a51370d56170c5f45b9b64d1b1。外层 ZIP 的 SHA256 和内部 SHA256SUMS 覆盖的 8 个成员均一致。

| 制品 | Digest |
|---|---|
| OCI Index | sha256:0e81425b96c9ad880407cb07f54b169051ef5c0f0c87b51d9e04ca8c4de18e5f |
| AMD64 Manifest | sha256:69e5ef292ec9164837998972b09c2e5f742af08b105bf1ca3cd67ac3b82a2b08 |
| ARM64 Manifest | sha256:7c99aa3293e2dd42e1bba917966f627ad01b11180ff774f5ea29f65a8d38ebe2 |
| AMD64 Config ID | sha256:265e74729025e1d2fcc86622f257a8552abec4b6ba62137ab7baef027780625e |

### DQI 签名与数据边界

以原 QA 临时公钥离线复验 J4 Artifact 15964778082。签名绑定 Index 和内容 ZIP，核对时仍有效，截止北京时间 2026-12-09 10:10:23。内容含 102 Apps、4,310 条核心规则、469 条候选证据、0 条人工审核晋升、108 个图标、96 条展示声明。权限仅为 display 与 icons，candidate_only 为 true，Guardian、风险评分与 blocking 均为 false。87 项受限图标继续按原私用路径保存。域名查询只作为展示线索。 [原 J4 QA Artifact](https://github.com/wstxwd007/dns-query-intelligence/actions/runs/47596748781/artifacts/15964778082)

### 源码审计结论

| 审计项 | 结果 |
|---|---|
| 日志后台准入 | 每代最多一个展示填充批。输入最多 500 行，同批域名去重，域名键限制 1,024 字符，缓存最多 4,096 项。忙时继续返回原始行。 |
| 高频不同域名 | 日志路径内存与同一时刻批数有界。持续不同域名可连续提交新批次，独立速率及冷库资源表现未实测。 |
| 共用 Worker 背压 | **阻断。** 设备行为响应缓存命中后仍可调用统一 DQI enrich，和日志展示共用 queryBatch。workerPending 没有总数准入限额，8 秒超时只回收主线程回调，Worker 端已投递消息仍留待处理。单消息长度限制不能保证总积压有界。没有在 NAS 发起压力或异常注入。 |
| 切换期间旧任务 | 切换期间 pending 禁止展示，重新验通过后替换缓存代际。后台结果回写前比较同一代际并重验授权。既有独立切换试验另有记录。 |
| 授权到期 | 新日志查询的缓存门禁重新按当前时间判定，失效后直接返回原始行。已打开页面仍可能保留过去收到的投影。旧版已接受离线数据契约单列，现场已打开页面能否即时撤回不作通过判定。 |
| 首次页面自动增强 | 日志页面默认关闭五秒刷新。后台缓存填充完成后，页面没有自动拉取信号。首个冷查询已经返回的原始行会等到后续查询才出现新的展示字段。 |

关键实现位于 dqi-unified-source.mjs 第 219–250 行、第 269 行、第 401–456 行，server.mjs 第 4481–4494 行，以及 src/components/Logs.svelte 第 84、117–140、396–399 行。

## 实机 Q01–Q12

| 项目 | Gate | 判定 | 证据或待测范围 |
|---|---|---|---|
| Q01 远端与原制品 | A | PASS | PR、Run、源码树、原 OCI、扫描、验收包与原记录一致。 |
| Q02 运行时资源控制与缓存审计 | A | REJECT | 共用 Worker 缺少总待处理上限，超时不会撤回已投递任务。 |
| Q03 生产基线与 J2 本地可用性 | B | PENDING | 容器身份、挂载、网络、健康、NAS 基线与 J2 Config ID 均待现场核查。 |
| Q04 冷备隔离恢复及完整性 | C | PENDING | NAS 上的原备份清单、容量、Schema 4111 与恢复数据摘要。 |
| Q05 真库历史、设备及配置 | C | PENDING | 实际历史条数、冷热时间范围、SQLite/DuckDB/Parquet、设备和配置可读性。 |
| Q06 真机配对性能 | D | PENDING | 100/500 行、冷首查、热查询、四路并发和 DQI 开关。 |
| Q07 真机稳定性及降级 | D | PENDING | 资源峰值、队列和积压、命中及降级、不同域名和重复域名、切换后首个展示、受控 30 分钟观察。 |
| Q08 现场展示和授权 | E | PENDING | 原包签名已离线复核。实际展示、隐私、损坏包、切换、到期和旧缓存须在隔离实例内验证。 |
| Q09 合成写入与重启持久化 | F | PENDING | R1 写入、设备配置保存、DuckDB/Parquet 与重启后的信任状态。 |
| Q10 精确 J2 原位回滚 | G | PENDING | 实际 J2 ID、Schema、R1 新增行可读、J2 后续写入与健康。 |
| Q11 冷备回滚边界 | G | PENDING | 使用单独恢复副本，验证冷备时点及其后新增记录的预期边界。 |
| Q12 生产前后不变证明 | H | PENDING | 前后指纹、RestartCount、健康及隔离测试挂载现场证据。 |

## 性能与包覆盖

真机 P50/P95/P99、CPU、RSS、内存峰值、Worker 队列及首次展示时间均无本轮实测。R1 工程报告中的合成统计保留原口径。本阶段记录新增建议门槛，冷查附加 P95 上限为关闭态的 15% 或 20 ms 中较宽者，预热和四路并发分别为 15% 和 20%。现有更严格门槛继续有效。

原包会导入精确 AMD64、核验冷备、隔离恢复和运行两种 DQI 模式，每模式测一次 500 行首查、25 次热查询及 12 组四路并发。原包的 J2 PASS 仅覆盖对同一演练卷的读取。它缺少 100 行和冷态配对样本、30 分钟观测、Worker 指标、现场浏览器安全用例、设备配置写回、J2 后续写入以及独立冷备回滚分支。原包生产可选自检只比较三项身份。补充 SSH 步骤提供前后 RestartCount、挂载摘要、网络摘要与 HTTP 健康核对。命令已按原包的真实入口、参数和输出审查，等待 Gate A 放行。 [SSH 命令及覆盖说明](em4-r1-qnap-ssh.zh-CN.md)

本轮没有生成新 ZIP、构建或发布镜像。原始输入和既有本机证据留存。现场回传仅接受脱敏摘要。 [机器可读回执](em4-r1-qnap-evidence.json)
