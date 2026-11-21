# DNS Query UI R3.1 中文开发交付报告

日期：2026-11-01。交付状态：完成当前环境能够实施的代码、离线验证、构建及发布资产校验；仍为**候选交付**。未连接或修改 QNAP，未发布 Docker 镜像、GitHub Release 或 Actions artifact。

## 基线与实际调用链审查

唯一应用起点为附件 `dns-query-ui-4.11.27-dqi-github-r3-source.zip`，SHA-256 `3a7644b4125288735886d9644d7fc4f443bb4ffc502df17bcdbe0a425c23f5de`；DQI 起点为附件 v0.3.3 源码。外层 R3.1 交接包 SHA-256 `defd51cda81ee7521d66fd0c9413e79efceaff6622fd918d627bfa1936801eda`，其内部 SHA 清单已核对。

先核对真实代码，再修改：`server /api/behavior → behaviorAnalysis → 原 Worker/统计排除过滤器 → DQI manager 只读 overlay → Behavior.svelte`。原分析完成后才附加候选字段，不重算原聚合、偏移分或 Guardian。V2Fly 旧 importer 确实保留了 data/子组:行号，但把被 include 的记录套用外层平台 service；因此保留 origin 引用本身不足以解决父平台覆盖。

主版本继续 v4.11.27，R3.1 用源码包名和前端资产 revision 区分；主数据库仍 Schema **4111**，没有迁移。behavior-analytics、domain-intelligence、domain-learning、DuckDB/Parquet、Worker、diagnostic、通知、信任策略、旧隔离探针及 package-lock 等核心文件与 R3 逐字节一致，见 compatibility.json。server 差异仅增加默认关闭的本地一次性验证入口和 DQI 版本目录选择；未改 ingestion、统计过滤器或儿童守护分支。

## 三端图形化页面与内联依据

- 新 BehaviorVisual 使用现有 total、actual、blocked 绘制互斥环图，先检查三者一致性；四张卡显示请求、实际、拦截、失败/NXDOMAIN。未混加缓存/递归/转发。
- 主要服务条形图使用**原正式聚合**的 actual 与原设备实际解析分母；基础设施另列，不用候选样本数冒充 Top 服务流量。
- 历史比较仅用已有 expectedActualQueries 和实际汇总值；缺少基线显示缺省，API 没有小时桶时不造时间曲线。新域名、偏移解释与 Guardian 仍取原 API。
- 使用可用容器宽度：默认 2 列指标、1 列图卡；容器 ≥600px 展开摘要双列，≥760px 展开 4 指标与双图卡。平板放宽详情；桌面 ≥1200px 采用宽详情、左侧局部页签和顶部日志操作，隐藏手机底栏，正文限宽 1440px。小空间会自然降列，未按 UA 猜设备。
- RecognitionBasis 默认关闭，嵌入当前服务、偏移原因或具体守护信号；不增加独立“证据”栏目/页签。只列该项目样本，无域名样本的统计原因不借用其他项目域名。只有明确点击读取时才请求当前域名原规则，按分类身份缓存，并支持取消请求和原 DNS 日志入口。
- 实体层级提示供应商、云/CDN、广告/分析/遥测，未知保持中性。深浅主题使用已有可读 token；新增选择框/按钮/焦点状态明确，主要触控目标 44px。隐私模式隐藏域名、规则引用和未知服务根域。
- 320/360/390/768/820/1024/1280/1440/1920 的真实 Svelte 组件 DOM 交互合同和 CSS 响应式/对比度合同已测试。**真实浏览器渲染、三端截图、真机视频对照：NOT TESTED**，当前环境缺少可用本地浏览器，不能用 DOM 测试冒充视觉验收。

## DQI v0.4.0-candidate

旧 inputs/、v0.3.3 / Schema 2 和原两份批准分类 ID 继续兼容。新增 inputs/v040/，包含 23 个显式子组、6 条特定域名复核、服务角色表和层级关系；不按 filename、国家、ASN 或包含关键词自动猜 App。

候选 SQLite 使用独立 Schema 3，以 indicator_provenance 保存 origin_group、entity_type、provider、reviewed_at、review_note、rule_sha256、source_sha256。source/indicator/provenance 纳入语义 hash，profile/roles/review/taxonomy/policy 纳入身份；所有文件有大小与 SHA 清单。许可、源文件 inventory、角色、记录数与来源引用交叉校验。两份候选每条规则均与随包固定源文件的行哈希核对。

高德、优酷、钉钉、饿了么、菜鸟、阿里云盘、UC、友盟及腾讯音乐子产品等保留自己的子组归属；供应商关联作为辅助记录保留，唯一主归属选最强具体叶节点，聚合计权不重复。共享 CDN 不推断主动使用，role 与 purpose 分离；purpose 无审核仍 unknown。

`map.qq.com`、`weixin.qq.com` 等维持 Tencent/provider，`cloud.tencent.com` 也没有因名字含 cloud 被猜成云产品。`api.m.jd.com`、`m.jd.com` 继续 unmatched；部分 JD/网易/美团/爱奇艺域名受原 restricted allow-list 限制。`music.163.com` 不冒认网易云音乐，未知和未匹配不自动变成风险。精确、label 边界后缀、PSL 与原限制规则均未放宽。

| Profile | R3 记录数 | R3.1 记录数 | 新 SQLite 字节 |
|---|---:|---:|---:|
| cn-priority | 2719 | 3559 | 1933312 |
| full | 4286 | 5126 | 2756608 |

新分类身份（SHA 是完整性/内容绑定，**不是签名认证**）：

- cn-priority：`dqi-class-93926f4e33d674fd81e10f00b5e3d13062e36d7142077707174056962e5396e3`；build `dqi-fd87cc5d5349585b3914`。
- full：`dqi-class-dc76419998688641ba63810ee31e952f3a83ccf54722b43d3c0bcae6164e453d`；build `dqi-4280ab08071935419568`。

实际来源仍只有 V2Fly 固定提交 333d8a1810d04600bcb00870155a369954ed37f5，PSL 沿用 R3 副本。所有候选仍 sample_data_only=true / candidate_only=true / signed=false / redistributable=false；生产信任开关保持拒绝，未进入拦截、安全判断或 Guardian。

新增数据源已核对官方 README/LICENSE、当前提交与哈希：MetaCubeX GPL-3.0、blackmatrix GPL-2.0 加额外声明、anti-AD MIT 多上游、dnsmasq WTFPL v2、Tracker Radar CC BY-NC-SA 4.0、Loyalsoldier GPL-3.0。**没有导入或再分发这些新来源的规则**，许可决定、用途限制和固定链接详见 LICENSE-AUDIT.zh-CN.md / license-audit.json。

## 覆盖、准确率和真实数据工具

黄金集固定 158 正向 + 71 反向/无效，共 229 项，含任务书全部 34 个重点域名、边界反例和实体层级；有可重现 dev/holdout 切分。来源辅助预检修正 12 个初始期望（11 个原导入限制、1 个已有层级），随后固定回归合同。它没有独立人工盲测属性，**不能称为分类准确率**。Python/Node 新版一致性 1,231 项；旧版 1,861 项一致性回归仍保留。规则域名自我解析报告只用于库内一致性，不作为实网覆盖或准确率。

新 `/api/internal/dqi-local-validation` 是单独审查的一次性 NAS 本地入口，默认关闭，不冒充旧 isolated-v1。真实 Basic Auth + 回环地址/Host + 无 Origin/转发 + 0600 随机令牌文件（15 分钟有效）+ 单次消费；无输入 SQL、URL、请求体或查询参数。重用现有 Worker all_logs 与同一 statisticsExclusionFilter，输出同一截止时间原始/排除后 24h/7d 域名计数，最多 50,000 域名、10 秒超时，繁忙/内存过载拒绝，失败不返回截断样本。未建立第二个 DuckDB 连接，也未改变 actual=total-blocked。

离线 compare 工具对完全相同冻结输入同时比较旧/新 cn/full，输出唯一域名及请求加权 resolved/ambiguous/unmatched/invalid、具体 App/供应商/云/CDN 等层级、与交付内置 catalog 的 conflict/candidate-only。旧库无角色的记录标 unlayered，避免虚增 App 命中。有效域名按 DQI 规范化合并重复，保留全部请求权重和无效分母，并另列输入 qname 分组数。内置对照不自动读取 NAS 私有学习库/自定义分类。

高频 unknown/conflict 和人工标签模板仅保存在本机 0600 文件，私有目录 0700。域名聚合仍有隐私，禁止上传；没有客户端 IP、MAC、备注、原始事件/答案/时间线。离线比较使用明确的只读 verifier API，不设置隔离环境变量，不绕过原 HTTP probe。新 API 性能工具只做本机回环 GET，输出四窗口 P50/P95、queryCount、缓存和采样 RSS，丢弃响应中的设备/域名正文。

**真实 QNAP 聚合、24h/7d 实网覆盖、独立人工 precision/false-positive：NOT TESTED。** 当前没有获准取得任何真实聚合输入，所有工具演练均使用公共/合成数据。

## GitHub artifact_list 排查与缓存

复现测试覆盖 UND_ERR_CONNECT_TIMEOUT（stage=connect，operation=artifact_list）、DNS/连接错误、PAT 401、Actions 权限 403、限流 403/429、仓库不可访问 404、过期 410/expired、缺失产物、工作流未核验、异常 JSON 和 ZIP 内容问题。设置页显示中文原因和候选版本。本轮未读取私有令牌、未访问当前 QNAP，**当前生产 artifact_list 失败的实际根因、私有仓库在线同步：NOT TESTED**；不能把合成超时测试当成已修复 NAS 网络。

固定 repo/workflow/main/profile/artifact 名与 classification pin 仍生效，PAT 不转发给下载 CDN。v040 产物名使用 dqi-v040-<profile>-candidate-not-for-production；手动 workflow 的 PSL 改为审核固定副本。未运行 GitHub 写入或发布。

显式 DQI_GITHUB_DATA_VERSION=0.4.0 才选新候选，默认继续 0.3.3。新 `/data/dqi-github/v040/` 与旧缓存目录分离；last-good 直到完整核验后才替换，同步失败不关闭已加载 reader，启动在线失败可从完整本地缓存恢复。未知分类 ID/修改文件/路径/身份不一致会拒绝候选，原业务分类继续可用。

## 同机合成性能对照

使用原 R3 业务源码与 R3.1、相同工具、同一冻结 10,000 条合成输入（含 Parquet 归档和五类原统计排除规则），两次输入 SHA 完全相同：

`2d771ed0195b4c789cba7eaf470150b208b26f1065fd0c8f9ed7afaa3bf2f01a`

每模式/窗口 10 次 cold + 10 次 warm 顺序 HTTP，500 域名固定批次 30 次匹配；全部窗口 queryCount 仍为 3。下表单位 ms（P50 / P95），完整 warm/cache/memory 见 performance-comparison.json 和两份原始结果。

| 模式 | 窗口 | R3 cold | R3.1 cold | P95 差值 |
|---|---|---:|---:|---:|
| off | 6h | 59.449 / 76.786 | 58.230 / 68.356 | -10.98% |
| off | 24h | 61.053 / 78.808 | 56.883 / 66.047 | -16.19% |
| off | 3d | 59.111 / 71.676 | 54.308 / 57.179 | -20.23% |
| off | 7d | 54.436 / 68.123 | 52.703 / 56.852 | -16.55% |
| cn-priority | 6h | 57.531 / 73.153 | 57.443 / 71.530 | -2.22% |
| cn-priority | 24h | 57.000 / 67.954 | 58.303 / 68.252 | +0.44% |
| cn-priority | 3d | 55.717 / 58.006 | 53.857 / 58.051 | +0.08% |
| cn-priority | 7d | 54.177 / 56.755 | 53.364 / 57.132 | +0.66% |
| full | 6h | 58.481 / 75.070 | 57.792 / 72.156 | -3.88% |
| full | 24h | 57.866 / 66.066 | 54.321 / 57.232 | -13.37% |
| full | 3d | 57.878 / 61.537 | 58.715 / 78.365 | +27.35% |
| full | 7d | 53.159 / 69.968 | 52.514 / 82.640 | +18.11% |

| 500 域名固定批次 | R3 加载 ms | R3.1 加载 ms | R3 匹配 P50/P95 ms | R3.1 匹配 P50/P95 ms |
|---|---:|---:|---:|---:|
| cn-priority | 28.120 | 73.443 | 8.044 / 13.222 | 9.955 / 11.535 |
| full | 45.574 | 85.525 | 9.205 / 13.911 | 11.149 / 13.728 |

采样进程 RSS 峰值：R3 460.7 MiB → R3.1 514.5 MiB。新库行数和来源校验增加了加载工作；部分 full P95 变慢，不能宣称普遍提速。一次顺序试验不足以作统计显著性结论，RSS 包括 DuckDB/JIT/Workers，不能把所有差值归因于某一个模块。真实 QNAP 资源验收 **NOT TESTED**；本地导出在 RSS 超 512 MiB 时会安全拒绝，建议在空闲窗口测量。

## 测试、构建与发布校验

最终机器结果、完整日志、离线重建身份和构建重复性见 test-results.json / evidence 日志。当前环境通过主应用回归、DQI 单元/黄金/全规则来源哈希、四份 bundle 双实现验证、1,231 项新版 oracle、独立验证包、前端生产构建与 release-assets 检查。新增公开资产与源码重建一致，版本文件名不变、source revision 更新，无旧版生产资产残留。完整源码含 public/、lockfile、测试、Dockerfile 和升级说明，不是补丁覆盖包。

未完成且明确不得报通过：真实 QNAP 原地升级/回滚/实网覆盖、独立人工准确率、实际手机/平板/PC 浏览器视觉、Docker 镜像构建/架构验收、私有 GitHub 在线同步/远程 main 对照，均为 **NOT TESTED**。未连接生产环境、未推送代码、未发布镜像或 Release。

升级只替换原 UI 镜像，保留原卷/网络/配置/采集链路；回滚恢复原 R3 实际镜像与原环境，继续原 4111 数据和旧候选目录，不需要 SQL 降级。完整步骤、备份、离线候选可选安装和一次性 NAS 本地验收见 QNAP-UPGRADE.zh-CN.md。

## 交付内容

完整应用源码 ZIP；DQI v0.4.0 候选生成器源码 ZIP（含固定离线输入）；cn-priority/full 两份完整候选数据库 ZIP；不依赖 npm 的独立验证 ZIP；中文报告、文件修改清单/补丁、测试/性能证据、数据来源许可审计、QNAP 升级回滚说明及 SHA-256 清单。所有交付均不含家庭数据或私有凭据。
