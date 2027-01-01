## 2026-12-02 — Candidate image provenance

- Recorded the successful Docker Hub candidate push and remote verification: `v4.11.28-candidate` and `sha-afa30eb7f3ade6f02fc5b6737386d52d462495bb` resolved to `sha256:0265c44e63fc0d903d95592284e0967f4151b09b41702b1cd7faf31415ba25ff` for `linux/amd64`.
- Build source: `afa30eb7f3ade6f02fc5b6737386d52d462495bb`; build revision `r41128-0894d07a39e8`; UI revision `0894d07a39e8`; remote OCI labels and `/healthz` passed (Run 46809541555).
- Current main differs from that image source only by a Docker workflow-only edit; application source is unchanged. Production deployed image digest remains unverified.

# v4.11.28 开发验收候选

- 增加固定所有者 Ed25519 公钥验签、内容/序号/有效期/用途校验；拒绝降级，保留旧库。
- PNG 分块 CRC/解压尺寸验证、读取哈希复核、动态版本刷新；非品牌图案退回类别符号。
- 日志、首页、守护样本复用现有服务归属；单域名门槛说明与风险/日常关注分组。
- 依赖与 Schema 4111 不变；实际解析仍为 total - blocked；无正式安全数据库激活。

# v4.11.27 GitHub DQI Candidate R3

- 正式分类旁显示统一的 DQI 候选对照，一致/不同归属/仅候选分开，不参与安全和 Guardian 决策。
- 代表域名去重统计四种匹配状态和三个归属对照状态，提供设备筛选、分批展开与日志证据跳转。
- 修复深浅主题控件状态和移动详情占屏；保留五个页签及四个日志入口。
- 区分本机库、缓存生成、在线成功和最近失败阶段；离线恢复保留历史成功 receipt。
- 中文报告和 QNAP 原地升级/R2 回滚说明见 docs/dqi-r3。

# v4.11.27 Candidate R1 — DQI Intelligence Integration

- 在原 Behavior 完成后可选附加服务证据；不改变原分类、评分、Guardian、统计排除和三次查询。
- 默认关闭，只支持 R1 门槛下独立隔离预览；未签名候选不能在生产启用。
- 新增只读 Worker、完整内容校验、staging/原子指针/回退、受限证据 API 和设备服务详情面板。
- 全量测试、安全遗留、隔离部署及未完成实机验收见 docs/dqi-integration。

## v4.11.26 Candidate — 慢查询峰值快照与一致性回归（2026-10-27）

- 为 Dashboard `SlowPeak` 增加独立版本的分钟级全局/排除投影；不改变现有全局/排除快照版本，避免仅为新增投影强制重建所有已有聚合。
- 慢查询峰值只对完整 UTC 五分钟区间复用快照；首尾不完整区间、未完成/失效分区和热库晚到记录继续走精确原始查询并合并。
- 增加快照投影行数完整性校验，分别核对全局与当前排除规则下的慢查询记录数。
- 增加回归测试覆盖跨日时间边界、热库晚到事件、峰值并列的最新分钟优先，以及规则变化只重建排除侧。
- 不修改 SQLite schema 4111、Parquet 文件格式、公开 API 数据结构或依赖版本；保留 v4.11.25 UI Fix R1。

## v4.11.25 Candidate UI Fix R1 — 桌面端重复时间范围控件（2026-10-27）

- 修复 workspace 通用按钮样式覆盖 `.mobile-range-trigger { display: none; }` 的 CSS 优先级问题，导致桌面端同时显示原生时间范围下拉框和移动端时间范围按钮。
- 桌面端继续使用原生下拉框；移动端仍使用原来的范围按钮与选择面板。
- 只修改前端 CSS 与回归断言；Dashboard 请求、查询范围状态、API、SQLite schema 4111、DuckDB 快照与 Parquet 均不变。
- 保持应用版本 v4.11.25，通过新的 source revision 使浏览器重新加载修订后的 CSS；修复镜像使用独立 Candidate tag。

## v4.11.25 Candidate — 全局/排除快照与 Dashboard 长周期优化（2026-10-26）

- 将历史 5 分钟快照拆分为全局计数与规则命中计数；统计排除规则变化时，全局快照保持有效，仅重建排除侧。
- 为 Dashboard Summary 增加可加计数与 RTT 汇总快照；客户端、域名、慢客户端和失败事件使用按值精确合并，避免 DISTINCT 简单相减。
- 为 TopClients / TopDomains / TopBlocked 增加按实体值合并的历史计数，合并后重新排序，不再只合并各日 Top N。
- 为 Dashboard Incidents 生成独立的历史 actionable 候选投影，保留原始聚类 SQL 与排除规则过滤。
- Recent 改为热数据优先、按归档最新时间边界逐文件检索；已找到 30 条且后续文件不可能包含更新记录时安全停止。
- SQLite schema 4111、REST API 字段和原始 Parquet 格式不变；派生表版本变化后自动重建，快照错误仍回退原始查询。
- Candidate 需要在 QNAP Node 24 环境通过完整测试、DuckDB 集成测试和真实统计对照后再升级。

## v4.11.24 Candidate — 统计排除规则兼容历史快照（2026-10-26）

- 修复前端运行版本常量、版本化构建资产及发布校验测试中的旧版本号残留。
- 历史统计快照按当前统计排除规则指纹校验；规则不匹配时不复用旧快照。
- 保留原始查询回退、SQLite schema 4111、Parquet 格式与 API 结构。

# Changelog

## v4.11.23 Candidate — 历史分区快照 / 采集口径修正（2026-10-23）

- 新增 DuckDB `archive_stat_5m` / `archive_stat_meta` 可重建派生表，按归档文件路径、大小、修改时间、manifest 更新时间与分类规则版本验证，事务性重建，旧文件补录/归档替换自动失效。
- Dashboard Trend、ResponseTypes 在没有统计排除规则且 5 分钟完整区间可证明的情况下，合并 Parquet 快照、热库和边界明细；缺失快照、异常元数据或不对齐的趋势桶自动回退 R3 原始 SQL。
- 历史回填每分钟最多一个归档分区，不在日志采集或启动时批量扫全年；保留真实统计排除语义及精确 DISTINCT/Incidents 查询。
- 修复迟到日志写入已归档日期后，5 分钟 Rollup 可能被热库局部重算覆盖的问题；只重算受影响的 5 分钟桶。
- Docker 多阶段构建强制编译生产 Svelte 资产，避免 `public/` 发布漂移。Node 24 全量测试、QNAP 数据对照和 ingest 高峰验收仍须执行；未宣称生产 ACCEPT。


## v4.11.22 Candidate R3（仅源码候选，未实机验收）

- Dashboard Trend 保留原有上海时区、28 天/26 周参考窗口、排除规则及 10 项分类字段，将范围 JOIN 改为事件侧按平衡时间边界归入唯一桶、聚合后补齐空桶；未采用不完整 Rollup 或近似 DISTINCT。
- Dashboard 事件概况仅对 fingerprint 所需类别提取上游 JSON；完整 `/api/incidents` 详情查询不变，600 秒事件分簇与级别标准不变。
- 新增 Trend SQL 构造与真实 DuckDB 旧/新 SQL 对照测试；基准脚本识别新 SQL。Dockerfile 明确复制新增模块，`public/` 前端未改。
- 当前执行环境 Node 22 且无法离线安装依赖，不能宣称 Node 24 全量测试、DuckDB EXPLAIN 或 QNAP 性能 ACCEPT，禁止直接升级生产，参见 `DASHBOARD-R3-VERIFICATION.md`。

## v4.11.22 Candidate R2（应用版本不变）

- Dashboard 根据现有归档 manifest 的可信 min/max 边界绑定相关文件，保留精确时间谓词和统计排除；趋势继续使用既有扩大窗口，元数据缺失或不一致时保守保留归档。
- 不改变普通 all_logs 视图及单 Worker 串行执行方式；增加实际绑定文件计时信息和全部子 SQL 的 JSON EXPLAIN 采样。
- 增加完整 Dashboard 热/冷/混合/空、缺失 Rollup、上海跨月、排除规则及分级临界点回归。隔离样本三轮冷/暖与采集结果见 DASHBOARD-R2-VERIFICATION.md。
- 本地短范围中位数改善，长范围尚无稳定整体收益；仍待 QNAP 相同冻结数据实机验收，未宣称 ACCEPT。SQLite 4111、DuckDB/Parquet/Rollup、API、统计口径与 Behavior/Guardian 三查询保持兼容，无迁移。

## v4.11.22 Candidate R1（性能验收修正，版本不变）

- Dashboard 趋势查询只投影需要的列，避免把归档中的 `event_hash` 带入按桶连接；保持桶边界、统计排除和结果字段不变。
- 事件聚类分级与 600 秒边界共用阈值常量，增加临界点与完整事件接口一致性回归。
- 同版本资产修订哈希覆盖 Dashboard 源码；隔离性能基准增加采集重复/丢弃、Worker 排队、健康与资源记录。
- 本地混合热表/Parquet 样本存在明显测量波动，未验证 QNAP 实机吞吐改善；仍为 Candidate，正式性能验收待同一 QNAP 冻结快照前后实测。数据/API/schema 均未改变。

## v4.11.22 — 2026-10-13（Dashboard 性能 Candidate）

- Dashboard 严重事件概况沿用原有 600 秒指纹聚类与分级规则，在 DuckDB 内计算全范围级别计数，避免传回所有事件详情；分页事件接口仍提供完整详情。
- 同一 Dashboard key 的并发请求合并计算；缓存清理与未完成请求隔离，避免旧筛选结果污染新缓存；10 秒 TTL 不延长。
- `DASHBOARD_PROFILE=1` 输出安全的分阶段耗时、Worker 排队/执行时间、结果行数与缓存状态，默认关闭。
- 切换周期时明确标记上次成功数据所属周期，失败时保留标签；浏览器取消等待不表示已启动的 DuckDB 查询被取消。
- 历史归档的五分钟 Rollup 覆盖不能保证完整，本版 Dashboard 仍使用精确明细路径。API、统计口径、SQLite schema 4111、DuckDB/Parquet/Rollup 结构及采集协议均不变，无迁移；QNAP 实机性能待验收。


## v4.11.21 — 2026-08-29

- Settings 分类导航改为以 App 状态为单一事实来源，修复组件已挂载后从常规、采集、通知或系统分类进入“分析与规则”失效；页内 Mobile Tab、Behavior 入口和未保存修改确认复用同一状态提交路径。
- Dashboard DNS 健康率颜色与 Hero 总体状态解耦；critical/warning Hero 不再把 100% 健康率染成红色或橙色，低于 100% 时保持中性且不新增产品阈值。
- Settings Desktop 主内容取消整页 1100px 限宽，恢复与 Dashboard、Maintenance 协调的 workspace 尺度；内部表单继续保持合理阅读宽度。
- API、SQLite schema 4111、DuckDB、Parquet、Rollup、`actual = total - blocked` 与 Behavior/Guardian 三查询均不变，无数据迁移。

## v4.11.20 — 2026-08-29

- 建立共享的界面语义 Token，统一 surface、文字、边框、圆角、状态色和浮层阴影；普通 Panel 取消普遍重阴影，交互焦点继续清晰可见。
- App Shell、Sidebar 与 workspace header 改为更克制的持续导航语言；active 项使用轻量表面和左侧指示，不再使用强渐变卡片。
- Dashboard 重组为状态优先的首屏：运行结论、总查询/实际解析/策略拦截/健康率四项核心量、对象与性能量、诊断入口分层展示，保留原有数据和全部 Logs、排行、Maintenance 下钻。
- Behavior 继续使用 v4.11.19 已验证的右侧 Inspector 与五个 Tab，仅减轻背景遮罩和传统 Modal 感；history、Back、详情到 Logs 链不变。
- Logs、Maintenance 与 Settings 保持现有业务结构和高信息密度，统一 Panel、Table、Tabs、Button、Form 与状态反馈语言；Light、Dark、PC、Mobile 同步适配并保留 reduced-motion。
- 不改变 API、DuckDB 查询、统计口径或数据结构；Behavior/Guardian 继续固定 3 次查询，`actual = total - blocked`，SQLite schema 4111，DuckDB、Parquet、Rollup 均不变，无数据迁移。

## v4.11.19 — 2026-08-29

- Behavior PC 详情由 1120px 居中弹窗收口为右侧 Inspector，保留主页面上下文；header、Tab 与调查 footer 固定，正文独立滚动。
- 现有详情数据按“概览 / 服务 / 新域名 / 异常 / DNS”五个前端 Tab 重组；默认概览只突出行为结论、四项核心指标、Top 活动和简化 Guardian，切换 Tab 不请求 API、不写 history。
- 完整服务分类、代表域名、新域名来源、偏移分项、Guardian 证据和 DNS 指标均保留入口；代表域名降低常态蓝色按钮噪声，仍可进入同一窗口 Logs。
- 手机详情改为 `100dvh` 全屏 Inspector，Tab 可横向滚动，footer 使用安全区并保持 2×2 触控布局；长设备名、IP 与域名继续允许换行或截断。
- 加强 Svelte `if-as alias` guard 的跨行覆盖并保留 v4.11.18 history、Escape、backdrop、浏览器 Back、详情到 Logs 及 selected 消失清理回归。
- Behavior/Guardian 继续固定 3 次 DuckDB 查询；Behavior API、`actual = total - blocked`、新域名口径、SQLite schema 4111、DuckDB、Parquet、Rollup、Domain Intelligence 与 Learning 均不变，无数据迁移。

## v4.11.18 — 2026-08-29

- 修复 v4.11.17 Candidate 中把 `{#if ... as newDomainAttention}` 误作模板别名绑定造成的浏览器 `ReferenceError`；“值得关注”完整信息、`attentionMetrics` fallback 和中性空状态继续保留。
- 新增全 `src/**/*.svelte` 模板守卫，禁止 `#if` / `:else if` 使用无效 alias 语法，同时允许合法 `#each ... as item`。
- Behavior 详情刷新后若原 selected client 已消失，会清理 modal disclosure、焦点引用并以 replace 方式消费 `behavior-detail` layer，不遗留 ghost history。
- 保留 v4.11.17 的统一 backdrop、Escape/Back/焦点行为、详情到 Logs 单次返回，以及搜索、摘要筛选、时间窗口和滚动位置恢复。
- Behavior 与 Guardian 均继续固定 3 次 DuckDB 查询；`actual = total - blocked`、新域名率、Behavior API、SQLite schema 4111、DuckDB、Parquet、Rollup、Domain Intelligence 与 Learning 均不变，无数据迁移。

## v4.11.17 — 2026-08-29

> Candidate rejected：实机浏览器因无效的 `newDomainAttention` 模板别名产生运行时 `ReferenceError`；相关交互改进由 v4.11.18 修复后继续保留。

- Behavior 详情统一使用项目现有 backdrop 关闭模式，移除会参与 Grid 布局的专用 `modal-scrim`，恢复 PC 与手机端设备详情可靠显示。
- 详情下钻 Logs 时直接消费 `behavior-detail` history entry；一次 Back 返回 Behavior 列表，不留下幽灵详情层或额外返回层。
- Behavior 搜索、摘要卡单选筛选、时间窗口和列表位置在 Logs 往返期间保留；清筛选与清搜索继续互不影响，并显示当前/总设备数。
- 设备行补充明确 hover、focus-visible 和当前详情设备选中态；详情增加 Escape 关闭、焦点进入/恢复、身份与分析范围层级以及长文本换行保护。
- 新域名、风险类别和基线不足使用中性空状态，避免将无数据表达成绝对正常或安全认证。
- Behavior 与 Guardian 均继续固定 3 次 DuckDB 查询；`actual = total - blocked`、新域名率、SQLite schema 4111、DuckDB、Parquet、Rollup、Domain Learning 和 Behavior API 均不变，无数据迁移。

## v4.11.16 — 2026-08-29

- Behavior 的“行为新域名率”保持原有计算：非基础设施实际新域名 ÷ 非基础设施实际解析唯一域名；详情和列表明确显示分子与分母，不再把全部新域名总数误作分母。
- “值得关注”将新域名信息重组为总量、实际解析/仅策略拦截拆分及来源解释；基础设施和“当前展示项未识别”明确为解释来源，后者不代表完整集合或风险。
- Domain Intelligence 增加 `sdk.open.talk.getui.net` 与 `sdk.open.talk.gepush.com` 两个精确 hostname，识别为个推消息推送基础设施；不扩展 `getui.net` 或 `gepush.com` 根域。
- 内置规则继续优先于本机学习；学习关联保持中性，不生成风险类别、Guardian 风险结论或未知域名风险。
- Behavior 与 Guardian 均继续固定 3 次 DuckDB 查询；`actual = total - blocked`、SQLite schema 4111、DuckDB、Parquet、Rollup 和学习缓存格式不变，无数据迁移；Behavior API 仅追加分子/分母和分层解释字段。

## v4.11.15 — 2026-08-28

- Behavior PC 详情弹窗适度扩展至最多 1120px，手机继续保持单列；“值得关注”将新域名的数量拆为短键值项，减少连续统计文字。
- 新域名保留原始 hostname 下钻，并新增基于当前已展示域名的来源摘要：已知服务及服务数、基础设施、未识别、仅策略拦截均明确显示为展示范围，不将 top 20 误作完整集合。
- 本机学习服务统一显示为“可能关联 … · 本机学习”；内置确认规则仍优先，本机学习不改变风险类别、Guardian 风险结论或未知域名中性语义。
- 保留 v4.11.14 的 Guardian、服务摘要和 Logs 下钻；本轮不新增未经新样本验证的 catalog 规则。
- Behavior 与 Guardian 均继续固定 3 次 DuckDB 查询；Behavior API 仅追加已展示新域名摘要与学习关联展示字段，`actual = total - blocked`、SQLite schema 4111、DuckDB、Parquet、Rollup 与 Domain Learning cache 均不变，无数据迁移。

## v4.11.14 — 2026-08-28

- Behavior 详情将主要正文提升至可长期阅读的字号，PC 结论栏调整为约 30% / 30% / 40%，手机仍为单列；服务默认展示可读名称、主量级与域名/新域名/拦截摘要，完整统计按需展开。
- Guardian 合并高风险实际/已拦截为同一张“高风险活动”卡，保留两项独立语义，并使用现有结果新增“新域名”KPI；点击“时段外实际活动”会展开并聚焦判断依据，可继续进入该设备当前窗口日志。
- Guardian 判断依据保持默认折叠，展开后按时段异常、守护结论、风险与关注域名分组；底部四个日志操作保留且缩减 PC 垂直占用，手机安全区和 2×2 布局不变。
- Domain Intelligence 仅增加 Windows 与 Apple 系统更新的 11 个精确 hostname；不扩大 `microsoft.com`、`apple.com` 或 `linksys.com` 根域匹配，未知与新域名仍保持中性。
- Behavior 与 Guardian 均继续固定 3 次 DuckDB 查询；Behavior API、`actual = total - blocked`、SQLite schema 4111、DuckDB、Parquet、Rollup 和 Domain Learning cache 均不变，无数据迁移。

## v4.11.13 — 2026-08-28

- Behavior 详情弹窗在 PC 使用更充分的响应式宽度，重新建立标题、结论、正文和辅助信息字号层级；手机继续保持单列与底部操作区。
- 行为 headline 成为首要信息，三栏摘要优先显示关键内容；Guardian 先展示结论及实际解析、策略拦截、高风险实际/拦截、时段外实际活动等核心指标。
- 服务代表域名、Guardian signal 域名和新域名分类改为纯前端渐进展开；关闭详情后自动重置，不增加 API 请求、DuckDB 查询或持久化状态。
- Guardian 详细判断依据与 Behavior 偏移分构成默认折叠，补充指标降级展示；blocked-only 风险继续明确为已拦截请求，不表示成功访问。
- Domain Intelligence 新增 `update1.linksys.com` 精确的 Linksys 固件更新基础设施规则，不扩大匹配整个 `linksys.com`，未知域名继续保持中性。
- 6h / 24h / 3d / 7d 与 Guardian 均继续固定 3 次 DuckDB 查询；Behavior API、学习算法和 `actual = total - blocked` 口径不变。
- SQLite schema 仍为 4111；DuckDB `dns_logs`、Parquet、five-minute Rollup、设置备份和 ingest 均不变，无数据迁移。

## v4.11.12 — 2026-08-28

- Behavior 将网站与在线服务、系统与网络基础设施、广告与追踪、策略拦截和未识别域名分层展示；服务下钻、搜索和客户端时间窗口保持不变。
- Domain Intelligence 增加反向 DNS、NTP、局域网发现和 Linksys Smart WiFi 等小型稳定规则；`in-addr.arpa` / `ip6.arpa` 不再进入主要网站或普通新域名偏移，也不会进入本机学习或风险分类。
- 策略拦截使用现有 `response_type = Blocked` 的可靠数据，返回精确总数并展示现有第三次域名聚合中的代表项；不复制 TDNS blocklist，不推测日志中不存在的拦截原因。
- Guardian 区分明确风险类别的实际解析与已拦截请求；blocked-only 风险请求不再使用成功访问语义，未知、拦截和本机学习均不会自动产生风险。
- Behavior、Guardian、通知与本机学习继续复用正式统计排除规则；客户端备注与儿童守护标记继续使用现有 SQLite 数据源。
- 设置页底部的统计排除规则和客户端备注统一数量徽标、表单高度、搜索框、列表行、操作区、分页和手机端布局。
- 6h / 24h / 3d / 7d 与 Guardian 均继续固定 3 次 DuckDB 查询；API 仅追加 `serviceGroups` 和语义计数字段。
- SQLite schema 仍为 4111；DuckDB `dns_logs`、Parquet、five-minute Rollup、设置备份和 ingest 均不变，无数据迁移。

## v4.11.11 — 2026-08-27

- Domain Intelligence v2 将 catalog 与解析引擎分离，启动时编译 exact/suffix Map；识别结果追加 serviceId、vendor、role、roleLabel、confidence、categorySource 等字段。
- 自定义 category/risk 规则与服务身份解耦，不再擦除已知服务；新增高德地图及第一批高价值手机生态、社交、视频、地图、云/CDN 服务，基础设施继续独立标记。
- 新增 Local Learned Intelligence v1：日志存储 ready 后最多每日运行一次，只处理 actual 活动和统计排除后的数据；不进入 ingest、不学习风险、失败时回退 builtin。
- Learning 使用可删除重建的原子 JSON 缓存，滚动观察 60 天，最多 1500 个候选和 1000 条 learned 关联；首次最多 bootstrap 7 天，之后按未处理时间段增量推进。
- Behavior 新增 6h / 24h / 3d / 7d 标准窗口；6h 与过去 7 天相同时段比较，3d / 7d 采用同尺度日均等价量，新域名使用独立完整历史 lookback。
- 四个 Behavior 窗口继续固定 3 次 DuckDB 查询，窗口进入缓存 key，refresh 只影响对应窗口，客户端详情与 Logs 下钻继承当前精确范围。
- Behavior 搜索追加 vendor、role、roleLabel 和 learned 关联；服务卡显示厂商/role/本机学习标记，并增加 actual 可解释覆盖及 learned 贡献。
- API 仅追加窗口、情报、覆盖率及服务元数据；SQLite schema 仍为 4111，DuckDB/Parquet/五分钟 Rollup/设置备份均不变，无数据迁移。

## v4.11.10 — 2026-08-26

- Behavior 查询量偏移改用 `actual = total - blocked` 与设备自身历史实际解析量比较，blocked storm 不再制造实际活动异常分。
- 新域名评分改用实际解析新域名；blocked-only 新域名继续保留观察数据，但不提高偏移分。
- 服务及代表域名增加 actual / blocked 字段，默认按实际解析优先排序，并明确已识别、基础设施、未识别与仅拦截状态。
- 主要活动结论只归纳存在实际解析的服务；仅有拦截请求时明确说明未观察到可归纳的实际解析服务。
- 儿童守护时段外请求和关注信号拆分 total / actual / blocked；仅拦截时不再判断为设备使用时段变化，高风险已拦截请求仍保留核查价值。
- Guardian 通知同步采用 actual / blocked 语义；普通与儿童守护 Behavior 均继续固定 3 次 DuckDB 聚合。
- API 仅追加字段；SQLite schema 仍为 4111，DuckDB、Parquet、five-minute Rollup 与设置备份不变，无数据迁移。

## v4.11.9 — 2026-08-26

- 主要网站与服务现在基于现有 Behavior 域名聚合附带最多 5 个按查询量排序的代表域名，可直接带客户端、当前时间窗口和域名进入 Logs；不增加 DuckDB 查询。
- Behavior 搜索扩展到服务、分类、服务代表域名、新域名及根域名，并可与摘要卡单选筛选组合使用。
- 新域名区明确展示准确总数，以及受 top 20 限制时当前正在展示的查询量最高条数。
- 客户端行为列表新增当前筛选提示与清除入口；摘要卡继续使用统一 `summaryFilter`，清除不会影响搜索词。
- 普通与儿童守护设备继续固定 3 次 DuckDB 聚合；API 仅为 `services[]` 追加代表域名字段。
- SQLite schema 仍为 4111；DuckDB、Parquet、five-minute Rollup、设置备份与 API 既有字段不变，无数据迁移。

## v4.11.8 — 2026-08-25

- 修复 Behavior 状态卡与儿童守护卡使用独立筛选状态导致的交叉筛选：所有摘要卡现在统一单选，切换卡片会立即显示对应设备，再次点击当前卡片恢复全部；同时增强选中背景和边框识别度。
- Behavior 增加结构化行为结论，直接说明主要活动、与设备自身历史的变化、关注项和结论；稳定与学习中设备不会被制造风险感。
- 域名情报增加 `known`、`source`、`infrastructure` 等稳定元数据，新域名按已识别服务、基础设施和未识别域名分层；未知继续保持中性。
- 儿童守护增加活动、关注、高风险和结论摘要，视频/游戏/社交等关注类别不再与明确高风险类别混淆。
- 在现有当前指标 SQL 中补充允许时段外活动的首次和末次时间，不增加 DuckDB 查询；普通和 guardian 设备均保持固定 3 次聚合。
- 保留在途 Behavior 计算复用、guardian 完整候选、scoreBreakdown、统计排除规则、实际解析量口径和 v4.11.7 发布资产保护。
- SQLite schema 仍为 4111；DuckDB、Parquet、five-minute Rollup 与设置备份不变，API 仅增加字段，无数据迁移。

## v4.11.7 — 2026-08-25

- 修复源码版本、测试预期与预编译 `public/` 生产资产之间的版本漂移，并正式重新生成 v4.11.7 production bundle。
- Vite production asset 文件名改为从 `package.json` 当前版本自动生成，减少版本升级时的重复配置。
- Docker 继续直接消费预编译 `public/`，新增 package、index、JS/CSS 文件及 bundle 运行版本一致性校验；旧资产会使镜像构建失败。
- production bundle 完整保留 v4.11.6 的 Behavior 三次聚合、在途请求复用、儿童守护候选与域名情报误报收窄。
- 不改变 SQLite 4111、DuckDB `dns_logs`、Parquet、five-minute Rollup 或 API v1，无用户数据迁移。

## v4.11.6 — 2026-08-24

- Behavior 将儿童守护完整域名候选并入原有域名聚合查询：普通设备仍只返回 top 60，守护设备在同一次聚合中额外保留达到阈值的完整候选，存在 guardian 时查询数由 4 次降回固定 3 次。
- Behavior 手动刷新继续绕过已完成缓存，但同一缓存键若仍在计算则复用在途结果，避免前端 Abort 后再次排队重复 DuckDB 扫描。
- 收窄字节跳动、腾讯/新浪静态资源、阿里 CDN 与京东云等通用基础域名的关注分类，避免 CDN/云资源被误判为视频、社交或购物；未知域名继续保持中性。
- 保持偏移分与儿童守护关注原因分开展示；现有 scoreBreakdown、异常时段、代表域名下钻和实际解析量口径不变。
- 长期运行审计未发现需要重构的无界 cache、重复周期 timer、未关闭 Worker 或 DuckDB connection；现有资源关闭链路继续保留。
- 不改变 SQLite 4111、DuckDB `dns_logs`、Parquet、five-minute Rollup 或 API 结构，无用户数据迁移。

## v4.11.5 — 2026-08-24

- Maintenance 同时段历史基线继续使用五分钟 Rollup 统计可相加计数，P95 改为按七个原始 15 分钟窗口独立计算，避免加权平均桶内分位数造成延迟基线偏差。
- 儿童守护分类不再受每台设备 top 60 展示域名限制；仅在存在守护设备时执行额外的当前窗口候选聚合，并保留行为缓存。
- 行为详情增加查询量、新域名、失败、NXDOMAIN 与慢查询的评分分项；儿童守护关注项显示代表域名并可直接进入对应日志。
- 收窄 `qq.com`、`163.com` 等通用父域名的社交/游戏分类，保留明确服务子域名，降低正常服务误报。
- Logs 诊断统计统一基于共享 `diagnostic_class`，不再重复展开基础 response type、rcode 与 RTT 分类条件。
- 不改变 SQLite 4111、DuckDB `dns_logs`、Parquet 或 five-minute Rollup schema，无用户数据迁移。

## v4.11.4 — 2026-08-22

- 统一行为分析的失败、NXDOMAIN 与慢查询比例分母为实际解析量；拦截率继续使用总查询量。
- 行为缓存命中率、日志筛选与五分钟 Rollup 均补齐 Forwarded，维护页缓存命中率与 Dashboard/Homepage 一致。
- 行为页手动刷新现在会跳过当前缓存并回写正常缓存键；后续普通请求继续命中缓存。
- 诊断 SQL 分类和 JS fallback 收敛到 `diagnostic-rules.mjs`，移除未执行的重复 raw 分类规则。
- DuckDB 仅重建派生五分钟 Rollup，不变更原始日志、Parquet 或 SQLite schema。

## v4.11.3 — 2026-08-15

- 客户端备注和统计排除规则采用独立加载状态，不再把读取失败降级为假 0。
- 切换到“分析与规则”时自动补读未成功加载的列表，每张管理卡可单独重试。
- 刷新失败时保留上次成功读取的列表，新增、修改和删除后同步维护可靠状态。
- 设备行为与儿童守护设置默认折叠，编辑时再展开，缩短日常设置页面。
- 修复触控模式下复选框被全局输入框最小高度放大的问题，并优化手机端双列紧凑布局。
- 不新增数据库迁移，现有 bind 数据目录、备注、排除规则、日志与归档保持不变。

## v4.11.2 — 2026-08-15

- 修复设置页被单个未返回接口永久阻塞在“正在读取设置”的问题。
- 新增 `/api/settings/bootstrap` 轻量启动接口，不等待 DuckDB 存储统计即可返回核心设置。
- 核心设置先行渲染，存储、完整度、IP 归属、通知和行为设置在后台分别限时补充。
- 单项读取失败只显示局部警告并允许重试；核心读取失败显示明确错误和重试入口。
- 不新增数据库迁移，现有 bind 数据目录、日志、归档、备注、规则和通知配置保持不变。

## v4.11.1 — 2026-08-15

- 新增按设备自身历史基线计算的行为分析页，支持学习中、稳定、需观察、异常和高偏移状态。
- 行为分析采用 3 次批量 DuckDB 聚合、按需计算和默认 5 分钟缓存，复用统计排除规则。
- 新增中国家庭网络常见服务可读标签；未知域名保持中性，风险和行为偏移分开表达。
- 客户端备注新增儿童守护标记，支持守护时段、关注类别、自定义域名和可选 Telegram 通知。
- 行为详情提供查询变化原因、服务与新域名清单，并可下钻到对应原始日志。
- 抽离 `behavior-analytics.mjs` 与 `domain-intelligence.mjs`，降低 `server.mjs` 业务耦合。
- 删除不再使用的旧 ip2region 反馈和 LTS 样式，统一使用正式 Svelte 组件。
- 保持现有 DuckDB、Parquet、SQLite、ip2region 和 bind 数据目录兼容。

## v4.11.0 — 2026-08-11

### 异常事件聚合

- 新增 `/api/incidents`，按异常原因指纹及 10 分钟连续窗口聚合重复日志。
- 首页严重异常卡片同时展示原始次数和聚合事件数。
- 日志页新增“事件视图 / 原始记录”，事件可下钻到对应原始日志。
- 严重程度同时考虑重复次数、持续时间、影响客户端和影响域名；单次偶发事件不再天然标为严重。
- 普通 NXDOMAIN、客户端格式异常和失败缓存响应继续作为观察项，不计为新的严重故障事件。
- 仅解析原始日志中真实存在的上游和 SmartForwarding/分流字段，不推测缺失的上游或阶段耗时。

### ip2region 下载

- 新增可选下载镜像设置，支持 `https://mirror.example.com` 形式的前缀。
- 镜像请求失败会自动回落原始 GitHub/API 地址。
- 镜像、直连与代理下载均沿用 XDB 结构校验、真实 IPv4 查询验证和原子替换。

### 兼容性

- SQLite schema 标记为 411；保留已有 DuckDB、Parquet、SQLite 设置、备注、排除规则、Telegram 与 ip2region 数据库。
- 生产前端统一编译为 `app-v4.11.0.js/css`，不再依赖运行时补丁资源。

## v4.10.0 LTS — 2026-08-05

### 长期维护基线

- `4.10.x` 仅接收故障、安全和必要兼容修复；不再增加新页面或改变统计口径。
- API 固定为 v1，现有字段不改名、不删除；新能力只追加字段。
- SQLite schema 标记为 410，升级迁移可重复执行。

### 清理旧包袱

- 删除在线 IP API、多供应商选择、旧 IP 在线缓存表及废弃设置字段。
- 删除 QQWry 解析与更新链路，仅保留内置官方 `ip2region.js 3.1.8` IPv4 查询实现。
- 设置备份停止兼容 v1，仅支持 v2/v3；恢复前自动创建可下载快照。
- 统一前端资产和长期维护补丁命名，移除历史版本资源名。

### 稳定性

- 新增 DuckDB、统一日志视图、Parquet、SQLite、ip2region 和数据卷空间完整性检查。
- Parquet 归档前检查剩余磁盘空间；默认低于 512 MiB 时停止归档并报告错误。
- 启动时清理超过 24 小时的归档临时文件，避免半成品被误读。
- 设置恢复前在 `/data/backups` 原子写入快照，最多保留 10 个。
- 容器使用 `SIGTERM` 和 30 秒部署侧停止超时，降低 WAL 未完成写入风险。

### 统计与 API

- 冻结实际解析量、缓存命中率和拦截率口径。
- `/api/homepage` 加入缓存命中率、命中数、有效分母、递归数和转发数。
- `/healthz`、`/api/status`、`/api/runtime`、`/api/homepage` 返回应用、API 或 schema 版本。
- 所有 JSON 接口增加 `X-DNS-API-Version: 1` 响应头。
- 新增 `/api/integrity-check` 与设置快照读取接口。

### 界面

- 桌面展开、桌面折叠、手机侧栏和手机底部导航统一使用居中的 24×24 设置齿轮。
- 状态消息统一：成功自动隐藏，警告和错误可忽略，故障恢复后自动清理对应忽略记录。
- GeoIP 更新策略补齐定时检查、自动安装/仅提醒、周期和失败重试。
- 优化测试查询结果、状态卡、地址操作和更新策略的手机布局。

### 升级兼容

保留现有 DuckDB、Parquet、SQLite 设置、客户端备注、统计排除规则、Telegram 通道与 ip2region 数据库。旧 `/data/geoip/qqwry.dat` 不再读取，但不会自动删除。

## v4.11.27 DQI GitHub R2 — 私有行为分类数据拉取
- 从私有 `wstxwd007/dns-query-intelligence` 的 GitHub Actions 获取 `cn-priority` / `full` 候选库并缓存于 QNAP `/data`。
- 仅管理员显式开启 `DQI_GITHUB_EVIDENCE_PREVIEW=1` 才自动同步并在 Behavior 附加服务证据；不上传 DNS 数据。
- 保持统计、Guardian、风险评分、SQLite Schema 4111、现有采集和旧 DQI 隔离入口不变。
- 保持候选签名状态为 `false`、正式生产可信门槛禁止启用；附完整说明 `docs/DQI-GITHUB-R2.zh-CN.md`。
