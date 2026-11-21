# v4.11.27 Candidate R1 开发报告

本轮完成可选服务归属证据层的源码整合、设备详情 UI、隔离加载管理和本机回归；当前结论是“本机代码回归通过，待 Docker/QNAP 验收”。没有推送镜像、部署、重启生产或访问真实家庭数据。生产 DQI 保持禁止启用。

## 基线和改动

使用完整 v4.11.26 Coverage R1 源码，SHA-256 `9698f2742e82a65d2c7ef6fd198a580cd3a3af6ae2c7c0eb174893565fd9d9af`；未用不完整运行 tar 冒充源码。依赖锁定树保持相同，仅包版本元数据更新到 4.11.27。

- 新增只读 adapter、专用 reader Worker、manager、纯 overlay 和 fail-closed 信任门槛。校验来源、语义身份、profile 和层级；来源存入私有 staging/release，原子切换，保留前版。
- 新增缓存状态、容器内控制与受限单域 evidence API。默认关闭，启用复用完整 R1 门槛，会话到期回退；不增加日志 SQL 或原始 DNS 行扫描。
- Behavior 完成后只读附加 `dqiOverlay` / sample `dqi`。原内置/学习/本地归属、风险评分、Guardian、actual/blocked/health 与排除规则不变。
- 服务详情采用可点击样本列表、属性面板、按需原始依据；桌面分栏/移动堆叠。只在设备 Behavior 服务页和既有分析设置中加入。
- 提供独立 QNAP 脚本、容器本地 CLI、合成归档性能记录、匿名验收模板、完整 API/状态文档和真实组件离线 UI 示例。

经逐字节对比，behavior-analytics、domain-intelligence、domain-learning、duck-log-store、log-worker、log-worker-client、Dashboard 查询与 Dashboard.svelte 都未变，详见 compatibility-check.json。服务端只在缓存后的结果上附加证据，不重建 Dashboard 历史快照，不改 SQLite Schema 4111。完整改动文件列表、全部 diff（含新文件和资产）及测试原始日志放在验证包。

## 测试结论

完整基线 npm test：119/119。候选 npm test：152/152、0 failed、0 skipped，包含前端构建和 release 检验。新增 33 项：参考 adapter 12、额外安全 6、管理/API/不变式/生命周期 12、Python oracle 1、实际 Svelte DOM 2。Python 原规则回归 6/6；官方 dqi.match/dqi.resolve 与 Node 共对照 1,861 个公开/合成分层样本，覆盖 IDN/Punycode、尾点、非法名、父子/兄弟歧义、最长 label、exact/suffix 和用途不继承。此对照不构成全量跨语言 Unicode/IDNA 等价证明。

集成测试在相同原 Behavior 缓存上，对 6h/24h/3d/7d 开启前后剥除新增字段后做 deep equality；关闭后 JSON 直接一致；保留 scoreBreakdown、Guardian、actual=total-blocked、排除结果和 queryCount=3。来源异常、全部必需文件篡改、重写 hash 后的恶意 schema/内容、链接/穿越、50,001 输入、超时、切换、回退、重启默认关闭、隐式降级和会话到期有回归。该不变式测试与原模块字节相同共同构成兼容证据；不是 QNAP 实际历史数据逐项验收。

## 本机合成性能

环境：v24.22.1、linux/x64、AMD EPYC 9V74 80-Core Processor。10,000 条确定性合成请求，含实际 Parquet 归档，Schema 4111。固定顺序同一候选版本 off / cn-priority / full，每窗口每阶段 10 次 refresh MISS 和 10 次 warm HIT；非并发压力测试，也不是原版 v4.11.26 对照。缓存和 JIT/顺序会影响结果，不能解释为开启后速度提高。

| 阶段 | 窗口 | refresh HTTP p50 / p95 ms | warm HTTP p50 / p95 ms | 查询数 |
| --- | --- | --- | --- | --- |
| off | 6h | 62.51 / 76.437 | 1.697 / 2.874 | 3 |
| off | 24h | 60.939 / 71.515 | 1.27 / 1.661 | 3 |
| off | 3d | 65.352 / 75.395 | 1.375 / 1.842 | 3 |
| off | 7d | 62.218 / 79.901 | 1.301 / 1.657 | 3 |
| cn-priority | 6h | 64.084 / 91.116 | 1.3 / 2.573 | 3 |
| cn-priority | 24h | 62.89 / 75.002 | 1.331 / 1.661 | 3 |
| cn-priority | 3d | 63.286 / 83.043 | 1.414 / 3.941 | 3 |
| cn-priority | 7d | 60.686 / 69.141 | 1.522 / 1.839 | 3 |
| full | 6h | 70.621 / 83.892 | 1.379 / 1.984 | 3 |
| full | 24h | 66.177 / 73.229 | 1.143 / 1.484 | 3 |
| full | 3d | 63.137 / 65.864 | 1.25 / 1.541 | 3 |
| full | 7d | 59.703 / 74.137 | 1.319 / 1.784 | 3 |

| 只读批处理 | 域名数 / 次数 | p50 / p95 ms | 加载校验 ms |
| --- | --- | --- | --- |
| cn-priority | 500 / 30 | 8.037 / 10.354 | 30.442 |
| full | 500 / 30 | 8.315 / 14.078 | 35.49 |

本机整个进程 RSS 采样峰值 477,466,624 bytes，原日志 Worker pending 采样峰值 3；包含本进程中的测试服务与 Worker，并非容器独立开销归因。前端 JS HTTP 读取 281,038 bytes / 13.397 ms，只测本机资源传输，不是浏览器渲染/移动端体验验收。详见 local-benchmark.json。

## 遗留、限制和验收门槛

- npm audit 全依赖仍有 8 项（4 high / 1 moderate / 3 low），生产依赖审计当前为 0；没有执行自动修复或无关升级。继承的 Docker ENV INGEST_TOKEN 告警未解决，见单列安全审查。
- 本环境没有 Docker 或可用 Chromium，未构建容器镜像、未做浏览器布局截图验收。Dockerfile 具备 UI 重构建和新增模块装载，但“镜像可运行”仍须 QNAP 实测，不宣称 Docker 已 PASS。
- QNAP 的首次启动、旧 Schema 4111 设置/旧数据升级、实际断开来源、UI/证据回退，以及实际归档同机原版/候选 p50/p95、pending/RSS/浏览器加载均待验收。原 R1 已有 QNAP 合成验证只是已知背景，不代替本轮。
- 当前通过的是公开候选库完整性与 resolver 对照；没有真实家庭覆盖率、语义准确率、风险或健康率提升结论。
- 生产仍硬关闭。需要可信签名与公钥固定、授权审查、真实数据性能验收及正式加载器后才能另行放行。本任务不引入新外部来源、不改采集链、不提供自动更新。

下一步仅在独立 QNAP 容器执行 README 中的 verify/build/合成预览流程，并本机填写 acceptance-template.json；不需要也不应提交私人域名或请求。
