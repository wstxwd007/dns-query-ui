# DNS Query UI v4.11.30 · 本地候选

状态与运行时共用 60 秒存储统计。仪表盘复用汇总计数，通过 Server-Timing 返回统计耗时。尚未部署。

## DNS Query UI v4.11.29 · 私用候选

本次仅调整统一库在线检查结果的颜色、状态文字和远端版本提示。候选标签为 `wstxwd007/dns-query-ui:v4.11.29-candidate`，保留原端口、卷和环境变量。Knowledge 默认关闭。所有者接受私用候选的已知浏览器性能偏差，V2.1 预验收原判定为 REJECT，另有 66 项 INCONCLUSIVE。升级前保留原镜像和停写后的一致备份。

## 历史验收记录

# Repository relationship and current engineering status

DNS Query UI is the application/runtime repository. DQI is its independently built, tested and released data-intelligence repository. They form one product system but have separate source trees, CI, artifacts and release authority. DQI data is consumed only through the application's explicit verification and compatibility contract.

**Current source baseline (2026-12-02):** main `7a253062a8a0190199efebad0a9dd8da3ab18abf`; application version `4.11.28`; SQLite Schema 4111. This is a development/acceptance candidate, not a declaration of production image acceptance. The current Docker Hub workflow builds `linux/amd64` only and publishes versioned candidate and commit-specific tags; it does not publish `latest`. The verified v4.11.28 candidate identity and its source delta are recorded in [the image identity record](docs/IMAGE-IDENTITY-2026-12-02.md).

**Phase 1.1-R2 DQI acceptance record:** DQI main `cbd353003c4f167520e30522459045d003ec0b04`, accepted Git Tree `dec7cf3e57e9a80fffe86a74b8005d670a98ecd1`; PR #48 merged. QA Run `46898867387`, QA Artifact `15612068172`, Preflight Run `46899090056`; Python 291 passed and Publisher Channel 5 passed. Production Release and Publisher Channel were unchanged by the merge. This records the DQI contract acceptance; it does not replace device-side UI/image acceptance.

See [current project status and roadmap](docs/PROJECT-STATUS.zh-CN.md), [security policy](SECURITY.md), and [contributor/agent instructions](AGENTS.md).

---

# DNS Query UI v4.11.28 · 开发验收候选

本轮唯一基线：R8-R8 R4。Schema 4111、DNS 采集链路、统计口径和儿童守护决策保留。发布者 Ed25519 验签与安全授权分离；未配置所有者公钥时仍为候选展示。真实 QNAP / Docker 镜像验收未完成，不宣称正式版验收通过。

本轮交付说明见 `docs/v41128/`。使用已有 QNAP Docker 参数与原 `/data`，仅替换镜像；先完整离线备份，保留原镜像。不要直接使用下方历史标签部署。

## 历史版本说明（不作为本轮升级步骤）

# 当前交付入口：R3.2 收口版（2026-11-04）

完整三端应用与生产资产，v4.11.27 / Schema4111，构建r32-fdf3f1439e9a。先读docs/dqi-r32-closeout/REPORT.zh-CN.md、ACCEPTANCE.zh-CN.md与QNAP-UPGRADE.zh-CN.md；旧章节保留作历史。性能WARN、真实QNAP/私有GitHub/真机与人工实网准确率NOT TESTED。未签名DQI仅补服务关联，保留正式安全决策。没有连接生产或发布镜像/Release。

> 当前增量为 **R3.2 查询性能优化候选（2026-11-03）**，构建 `r32-ad5196e1adf1`。先读 [当前报告](docs/dqi-r32-performance/REPORT.zh-CN.md)、[完整性能WARN](docs/dqi-r32-performance/PERFORMANCE.zh-CN.md) 与 [升级回滚](docs/dqi-r32-performance/QNAP-UPGRADE.zh-CN.md)。兼容版本仍v4.11.27；下方保留历史说明。

> 当前完整增量：R3.2-candidate / v4.11.27。请先阅读 [R3.2 中文报告](docs/dqi-r32/REPORT.zh-CN.md) 与 [升级回滚](docs/dqi-r32/QNAP-UPGRADE.zh-CN.md)。下文保留历史操作说明，新版构建须传入 build/UI revision；优先使用 `sh tools/qnap-dns-r32.sh build`。

> 本包为 R3.1 定向修改交付，主版本 v4.11.27 / Schema 4111。最新说明见 [R3.1 开发报告](docs/dqi-r31/REPORT.zh-CN.md) 和 [QNAP 升级回滚](docs/dqi-r31/QNAP-UPGRADE.zh-CN.md)。以下保留原 R3 项目文档。

> 当前交付：**v4.11.27 GitHub DQI R3 Candidate**。基于完整 GitHub R2 源码，贯通服务/新域名/候选依据，修复移动深色控件，增加去重代表样本分母和独立同步状态。原采集、统计、评分、Guardian、Schema 4111 保持。部署/回滚请先读 [R3 QNAP 说明](docs/dqi-r3/QNAP-UPGRADE.zh-CN.md)；下方历史交付说明不作为 R3 升级步骤。

> 当前交付：**v4.11.27 DQI Intelligence Integration Candidate R1**。独立隔离镜像标签 `wstxwd007/dns-query-ui:4.11.27-dqi-integration-r1-candidate`；默认关闭，未签名库仅供隔离预览，生产 DQI 不能启用。部署、协议及回退说明见 `docs/dqi-integration/README.zh-CN.md`；下方旧版步骤仅作历史背景。

> 历史基线：**v4.11.26 DQI Coverage R1 隔离候选源码**，不提供生产升级。请阅读 [只读覆盖率说明](docs/dqi-coverage/README.zh-CN.md)。该历史基线的主程序及前端版本为 v4.11.26。

> **v4.11.26 Candidate:** 基于已验收的 v4.11.25 UI Fix R1。新增独立版本的慢查询峰值分钟级快照，完整区间复用全局/排除投影，时间边界和热库晚到记录仍走精确查询；新增投影行数完整性检查及规则变化回归测试。保留已有 Dashboard 长周期快照优化与桌面/移动端 UI 修复。上线前必须通过 Node 24 完整测试与 QNAP 实际数据对照。

# DNS 查询台 v4.11.27 Candidate R1

面向 Technitium DNS 日志的查询、统计、行为观察与异常诊断工具。运行时使用 Node.js 24、DuckDB、Parquet、SQLite 与 ip2region IPv4 XDB；日志、设置、备注、规则和归属库统一保存在 `/data`。

本轮完整源码包携带已核验的 `public/` 资产。`verify` 会先执行 `npm test`，由 Vite 重新生成并校验生产资产；Docker 多阶段构建也会再次编译，避免使用旧版前端文件。

## 本版重点

- Settings 分类导航以 App 状态为单一事实来源，修复组件已挂载后从其它分类进入“分析与规则”失效，并保留未保存修改确认与 Mobile 分类入口；
- Dashboard 总体 critical/warning 状态不再污染 DNS 健康率指标颜色；只有精确 100% 使用既有健康色，其他值保持中性，未新增阈值；
- Settings Desktop 主内容恢复 workspace 宽度，仅内部表单保留合理阅读宽度；数据库、API、统计口径与 Behavior 三查询均不变；
- 建立统一、克制、高信息密度的 DNS Query UI 设计语言：surface、边框、圆角、状态色、Panel、Table、Tabs、Button 与 Form 使用共享语义 Token；
- App Shell、Sidebar 和 workspace header 降低渐变、阴影与毛玻璃噪声，当前导航和键盘焦点仍清晰可辨；
- Dashboard 首屏改为状态优先结构，先给出运行结论和四项核心量，再展示对象、性能与诊断入口；原有统计、趋势、排行和全部下钻不减少；
- Behavior 保留 v4.11.19 已在 QNAP 验证的右侧 Inspector、五个 Tab、Back 与 Logs 返回链，仅减轻桌面遮罩和传统 Modal 感；
- Logs、Maintenance、Settings 不改业务结构，统一 Light、Dark、PC 与 Mobile 下的公共控件和信息层级；
- Behavior 详情在 PC 使用保留页面上下文的右侧 Inspector，手机使用全屏详情；固定 header、Tab 与调查 footer，中间正文独立滚动；
- 详情按概览、服务、新域名、异常、DNS 五个 Tab 重组，默认先展示行为结论、四项核心指标和少量 Top 活动，切换不新增 API 请求或 history layer；
- 服务代表域名降低常态按钮感，Guardian signal 与新域名分类继续限量并可独立展开；Logs 下钻、三次查询和缓存行为不变；
- `update1.linksys.com` 使用精确的 Linksys 固件更新基础设施规则，不把整个 `linksys.com` 粗略归为后台活动；
- Behavior 将网站与在线服务、系统与网络基础设施、广告与追踪、策略拦截和未识别域名分层展示，不再把后台请求混进主要网站列表；
- IPv4/IPv6 反向 DNS、NTP 与局域网发现使用稳定的内置基础设施标签，并补充 Linksys Smart WiFi 的稳定设备服务入口；PTR 仍可进入原始 Logs，但不参与普通新域名偏移或本机学习；
- 策略拦截继续只基于 Technitium 日志中可靠的 `Blocked` 结果，显示精确总数和代表项，不猜测不存在的拦截原因、规则名或威胁类别；
- Guardian 明确区分高风险类别的实际解析与已拦截请求；已拦截请求不表示成功访问，未知与拦截也不会自动升级为风险；
- Dashboard、Behavior、Guardian、通知和本机学习继续复用同一套统计排除规则；客户端备注继续统一显示为“备注 · IP”；
- “统计排除规则”和“客户端备注”管理卡统一标题、数量徽标、表单、搜索、列表、操作和分页密度，并改善手机端排列；
- 6 小时、24 小时、3 天、7 天及 Guardian 均继续固定执行 3 次 DuckDB 查询，无数据库迁移。
- Domain Intelligence v2 将服务 catalog、role/category 枚举与解析引擎分离，启动时编译 exact/suffix `Map`，域名查询不再顺序扫描整个 catalog；
- 识别结果增加稳定的服务 ID、厂商、role、来源、离散置信度和基础设施标记；自定义分类不会擦除既有服务身份；
- 补充高德地图及手机生态、社交、视频、地图、云/CDN 等第一批高价值家庭网络实体，同时避免把共享基础设施硬解释成具体 App；
- Local Learned Intelligence v1 在日志存储 ready 后低频后台运行，只学习 actual 活动与可信 anchor 的稳定关联，不进入 ingest，也不学习风险类别；
- 学习缓存位于 `/data/cache/domain-intelligence-learned.json`，使用原子替换，可删除重建；滚动证据 60 天，候选最多 1500、结果最多 1000；
- 设备行为提供 6 小时、24 小时、3 天、7 天标准窗口；6 小时与过去 7 天相同时段比较，3 天/7 天按同尺度日均等价量比较；
- 四个窗口均保持单次 3 次 DuckDB 查询，缓存按窗口隔离，Logs 下钻继承当前精确时间范围；
- Behavior 显示实际解析可解释覆盖率和本机学习贡献；Learned 结果明确标为“本机学习”，不会伪装成官方确认。

### 既有能力保留

- 设备行为详情增加结构化“行为结论”，先说明主要活动、与自身历史的变化和真正值得关注的项目；
- Behavior 查询量变化、新域名评分与主要活动统一按实际解析统计，被拦截请求继续可观察但不再冒充设备实际活动；
- 服务和代表域名明确拆分请求、实际解析与策略拦截，并将仅拦截项目排在实际活动之后；
- 儿童守护时段外请求拆分实际解析与拦截，只有被拦截的请求不再制造设备使用时段变化结论；
- 主要网站与服务增加代表域名，并可直接带当前客户端和时间窗口进入 Logs；
- Behavior 搜索覆盖客户端、服务、分类、代表域名、新域名及根域名；新域名明确显示当前展示数量与准确总数；
- 客户端列表显示当前摘要卡筛选并可单独清除，搜索词保持不变；
- 新域名按“已识别服务 / 基础设施 / 未识别域名”分层，未知域名继续保持中性；
- 儿童守护增加可读摘要，明确区分视频、游戏、社交等关注类别与成人、博彩、诈骗、恶意软件等高风险类别；
- 允许时段外活动补充首次与末次时间，仍在现有客户端指标查询中完成；
- Behavior 普通设备和儿童守护设备均保持固定 3 次 DuckDB 聚合；
- 修复源码版本与预编译 `public/` 资产漂移；Vite 现在从 `package.json` 取得 production asset 版本；
- Docker 继续直接消费预编译 `public/`，并在构建时校验 package、index、JS/CSS 文件和 bundle 运行版本一致；
- 正式 production bundle 已重新生成，完整包含 v4.11.6 的 Behavior、儿童守护与域名情报收窄；
- Behavior 固定为 3 次批量 DuckDB 聚合；儿童守护完整域名候选合并进原有域名聚合，不再额外重复扫描当前窗口；
- 手动刷新仍会跳过已完成缓存，但同一 Behavior key 正在计算时会复用在途结果，避免重复排队；
- 收窄通用 CDN、静态资源和云服务域名的关注分类，避免把基础资源误判为视频、社交或购物；
- Maintenance 同时段历史基线的 P95 直接按七个原始 15 分钟窗口计算，不再加权平均五分钟桶内分位数；
- 儿童守护关注判断覆盖 top 60 展示域名之外达到阈值的候选，并显示可下钻日志的代表域名；
- 行为详情展示查询量、新域名、失败、NXDOMAIN 与慢查询的具体评分贡献；
- 收窄通用 `qq.com`、`163.com` 父域名分类，减少正常腾讯、网易服务被误报为社交或游戏；
- Logs 诊断 facet 统一使用共享 `diagnostic_class`；
- 客户端备注与统计排除规则改为独立加载、独立重试，不再把超时或读取失败显示成“0 个 / 0 条”；
- 读取失败时保留上次成功列表，只有接口真实返回空数组才显示为 0；切入“分析与规则”时会自动补读；
- 设备行为与儿童守护设置默认折叠，编辑时再展开，减少手机页面长度；
- 修复触控模式把儿童守护复选框放大为大色块的问题，压缩手机端表单、类别和管理卡排版；
- 保留轻量设置启动接口和附加接口独立超时机制，设置页不会被单项接口永久阻塞；
- 新增“设备行为”一级页面：最近窗口与设备自身历史基线比较，不使用全网统一阈值；
- 查询量、新域名、失败率、NXDOMAIN 和慢查询参与可解释偏移评分，缓存命中率只作画像；
- 历史样本不足的设备显示“学习中”，不会直接判为异常；
- 行为分析固定执行 3 次批量 DuckDB 聚合；守护设备的完整候选在同一域名聚合中按设备和阈值扩展，普通设备仍只保留 top 60，按需计算并默认缓存 5 分钟；
- 统计排除规则继续生效，已排除的客户端和域名不会重新进入行为异常；
- 客户端备注新增“儿童守护”，全局守护时段和关注类别位于“分析与规则”；
- 儿童守护通知默认关闭，显式开启后才复用现有 Telegram 渠道、去重和恢复机制；
- 内置中国家庭网络常见服务的可读标签；未知域名保持中性，不会仅因首次出现就判为高危；
- 行为分析与域名整形从 `server.mjs` 拆到独立模块，并清除不再使用的旧前端样式；
- v4.11.0 的聚合事件、IPv4 归属地、Telegram、归档和完整性检查全部保留。

升级不会迁移或删除现有 DuckDB、Parquet、SQLite 设置、客户端备注、统计排除规则、Telegram 渠道和 ip2region 数据库。

## 行为分析口径

行为页默认比较“最近 24 小时”与“此前 7 天”的同一客户端，也可切换 6 小时、3 天和 7 天。6 小时使用过去 7 天相同本地时段作参考；更长窗口使用标准化活动强度，避免总量天然放大。

DNS 日志只能证明设备查询过相关服务，不能证明已打开网页、观看内容或完成交易。“偏离自身基线”和“命中明确风险类别”分开显示，未知和新域名不会自动成为高危域名。

独立接口：

```text
GET /api/behavior
GET /api/behavior?window=6h|24h|3d|7d
GET /api/behavior/client/:ip
GET /api/behavior/settings
PUT /api/behavior/settings
GET /api/domain-intelligence/status
```

儿童守护需要先在“设置 → 分析与规则 → 客户端备注”中对指定设备启用。守护功能只观察 DNS 行为；真正的允许或阻止仍由 Technitium 规则负责。

## 固定统计口径

- 实际解析量：`总查询量 - 策略拦截量`
- `Recursive + Cached + Forwarded` 表示解析路径构成；缓存命中率为 `Cached ÷ (Recursive + Cached + Forwarded)`
- 拦截率：`Blocked ÷ 总查询量`
- 原始异常次数仍按日志记录统计，聚合事件数只用于诊断展示
- 分母为 0 时比例返回 `null`，不伪造为 `0%`

## v4.11.26 Candidate 镜像构建（通过 QNAP 测试后）

```bash
cd /share/Public/dns-v41126-verify/dns-query-ui-4.11.26-source
DOCKER_BUILDKIT=0 docker build -t wstxwd007/dns-query-ui:4.11.26-candidate .
```

该镜像使用 Node 24 构建阶段重新编译 `src/` 为 `public/`；源码 ZIP 不携带旧版生成资产，避免 `public/` 版本漂移。v4.11.26 在 v4.11.25 的全局统计快照与排除规则投影基础上新增独立版本的慢查询峰值分钟级快照，规则变化只重建排除侧；Summary、Top 排名、Recent 和 Dashboard Incidents 优先使用可验证的历史聚合/候选投影，无法证明覆盖完整时回退原始精确查询。不会改变 SQLite schema 4111、Parquet 文件格式或 API 结构。

下面的 v4.11.22 / v4.11.23 Docker 命令属于旧版历史参考，不能直接用于部署 v4.11.26。

## QNAP 构建

QNAP 旧版 Docker/ZFS 环境继续关闭 BuildKit，不要添加 `--no-cache`：

```bash
cd /share/Container/docker/dns-query-ui

DOCKER_BUILDKIT=0 docker build \
  -t wstxwd007/dns-query-ui:4.11.22 \
  -t wstxwd007/dns-query-ui:latest \
  .
```

需要推送到 Docker Hub 时：

```bash
docker push wstxwd007/dns-query-ui:4.11.22
docker push wstxwd007/dns-query-ui:latest
```

旧构建器显示 `DEPRECATED: The legacy builder is deprecated` 属正常提示，不影响镜像。

## 使用现有 bind 数据目录升级

v4.11.22 Candidate 尚未实机验收。以下生产替换步骤仅留作验收通过后的运维说明；R2 本轮使用独立试验目录，保持当前 v4.11.21 生产容器。

先备份设置：

```bash
curl -fsS http://10.0.0.22/api/settings-backup \
  -o dns-query-ui-settings-before-4.11.22.json
```

保留已验证的 v4.11.21 镜像。停止容器后先做冷备份，再删除容器；下面操作不会删除宿主机 `/share/Container/docker/dns`：

```bash
docker stop dns-query-ui
tar -C /share/Container/docker -czf /share/Container/docker/dns-before-v4.11.22.tar.gz dns
docker rm dns-query-ui
```

沿用现有 bind 目录启动：

```bash
docker run -d \
  --name dns-query-ui \
  --restart unless-stopped \
  --stop-timeout 30 \
  -p 80:80 \
  -v /share/Container/docker/dns:/data \
  -e TZ=Asia/Shanghai \
  -e INGEST_TOKEN="${INGEST_TOKEN:?请先在当前 Shell 设置 INGEST_TOKEN}" \
  -e RETENTION_DAYS=365 \
  -e ARCHIVE_AFTER_DAYS=14 \
  -e MIN_ARCHIVE_FREE_BYTES=536870912 \
  --log-opt max-size=10m \
  --log-opt max-file=3 \
  wstxwd007/dns-query-ui:4.11.22
```

如果原容器使用不同 Token、端口或数据目录，请沿用原值。

## 异常事件视图

首页“严重异常”卡片同时显示原始次数与事件数。日志页可在“事件视图 / 原始记录”间切换；相同原因会在 10 分钟连续窗口内归并，并按次数、持续时间、客户端数和域名数分级。

普通 NXDOMAIN、失败缓存响应和客户端格式异常不会被当成新的严重故障事件。聚合事件只是查询结果，不生成第二份日志，也不改写原始记录。

## ip2region IPv4 归属库

默认数据库来自 ip2region 官方仓库，安装路径为：

```text
/data/geoip/ip2region_v4.xdb
```

“设置 → 分析与规则 → 应答 IP 归属信息”支持可选镜像前缀，例如：

```text
https://hg.19840228.top
```

镜像请求失败会回落原始地址。下载或上传后会先校验数据库结构并执行真实 IPv4 查询，再原子替换正式文件。支持 HTTP、HTTPS CONNECT、SOCKS5、SOCKS5H 代理、定时检查、自动安装或仅提醒，以及手动上传 `.xdb`。

## 首次升级检查

```bash
docker logs --tail 200 dns-query-ui
curl -fsS http://10.0.0.22/healthz
curl -fsS http://10.0.0.22/api/status
curl -fsS http://10.0.0.22/api/behavior/settings
curl -fsS -X POST 'http://10.0.0.22/api/integrity-check?full=1'
```

页面检查：

1. 左侧或手机底部出现“设备行为”，时间选择器可切换 6 小时 / 24 小时 / 3 天 / 7 天；
2. 新设备显示“学习中”，已有设备显示偏移原因和实际解析可解释覆盖；
3. 行为详情可进入设备、新域名、失败、NXDOMAIN 或慢查询日志；
4. 客户端备注可启用儿童守护，未启用设备不参与守护判断；
5. 严重异常仍可切换“事件视图 / 原始记录”；
6. 现有备注和排除规则显示真实数量；读取失败时显示重试，不显示假 0；
7. Telegram、近期日志和历史归档仍在。

## 数据保护

- Parquet 归档先写临时文件，再原子替换；
- 启动时清理超过 24 小时的归档临时文件；
- 归档前检查数据卷剩余空间，默认至少保留 512 MiB；
- 导入设置前自动生成 `/data/backups/settings-before-restore-*.json`；
- 自动保留最近 10 个导入前快照；
- v4.11.22 不新增用户数据迁移，不改写 DuckDB 原始日志、Parquet 归档、SQLite 设置或现有五分钟 Rollup schema。

## 主要环境变量

| 变量 | 默认值 | 用途 |
|---|---:|---|
| `PORT` | `80` | Web 与日志接收端口 |
| `CONFIG_PATH` | `/data/settings.sqlite` | 设置数据库 |
| `LOG_DATABASE_PATH` | `/data/dns-hot.duckdb` | 热日志数据库 |
| `ARCHIVE_DIRECTORY` | `/data/archive` | Parquet 归档目录 |
| `IP2REGION_XDB_PATH` | `/data/geoip/ip2region_v4.xdb` | IPv4 归属库 |
| `DOMAIN_LEARNING_CACHE_PATH` | `/data/cache/domain-intelligence-learned.json` | 可重建的本机域名关联缓存 |
| `RETENTION_DAYS` | `365` | 总保留天数 |
| `ARCHIVE_AFTER_DAYS` | `14` | 转入 Parquet 的日志年龄 |
| `MIN_ARCHIVE_FREE_BYTES` | `536870912` | 允许归档的最低剩余空间 |
| `INGEST_TOKEN` | 无（未设置时采集接口拒绝请求；可在 UI 中设置） | 首次初始化时写入设置库的日志接收 Token |
| `TZ` | `Asia/Shanghai` | 用户界面时间 |
| `DASHBOARD_PROFILE` | 关闭 | 设为 `1` 时输出不含 SQL 参数/域名的 Dashboard 阶段与 Worker 计时；短时采样后关闭 |

## v4.11.22 Dashboard 性能验收

Candidate R2 应用版本仍为 4.11.22，未通过 QNAP 性能 ACCEPT。当前生产保持已验证的 v4.11.21；本轮只在独立数据副本与端口运行 `wstxwd007/dns-query-ui:4.11.22-r2` 试验容器。完整三轮测量、兼容回归、只读 QNAP 测量及隔离备份/构建/回滚命令见 [DASHBOARD-R2-VERIFICATION.md](DASHBOARD-R2-VERIFICATION.md)。禁止将基准工具指向在线 `/data`。

在当前生产只读采样后，在一致性数据副本上记录 R1/R2 的 1h/24h/7d/30d/1y 冷/暖、各阶段 Worker 排队/执行时间、归档文件数、采集 P95/最大延迟、接收/重复/落库和 CPU/RSS。HTTP Abort 仅取消等待，不表示 DuckDB 查询已取消。通过同一 QNAP 冻结数据验收后，才考虑生产替换。

## 回滚

R2 隔离试验回滚只停止并删除 dns-query-ui-r2-trial，不修改生产 v4.11.21 与在线数据。以后若验收通过并升级生产，保留原容器配置与镜像，使用同一 bind 目录和原配置恢复 v4.11.21；如需恢复数据冷备份，应先停容器，不在运行中覆盖 DuckDB/Parquet。Behavior 交互、数据结构、统计口径和 API 格式继续兼容。


## v4.11.27 GitHub DQI R2

Details (Chinese): [`docs/DQI-GITHUB-R2.zh-CN.md`](docs/DQI-GITHUB-R2.zh-CN.md). The production Docker build recompiles `src/` into `public/`; checked-in `public/` is an R1 asset and must not be used outside a fresh build.
