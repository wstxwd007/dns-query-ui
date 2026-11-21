# DNS Query UI v4.11.28 联合开发验收报告

日期：2026-11-06（北京时间）。**交付身份：v4.11.28-candidate；不是正式版验收通过。** 已完成下述本地开发、测试、构建和交付；所有者信任锚、私有 GitHub 当前状态、部分真实 Logo 许可及 QNAP/Docker 实机验收仍未闭环。未连接生产、未推送仓库、未发布镜像或 GitHub Release。

## 1. 实际基线与调用链

唯一主程序基线为附件 `dns-query-ui-4.11.27-r8-r8-community-brands-r4-single-layer-icons-source.zip`，SHA-256：`05fc599593a063a8b2fec90f463117925929b4a3b20360a31f348051b825673e`；原清单 **480/480 文件哈希相符**。没有从较旧 R3/R3.2 代码继续改主程序。

私有 DQI 连接器返回 Unknown tool，本环境没有 gh，未能核实实时 HEAD/Release。使用已交付 R7 源码 + 热修 + R7.1 重建离线 DQI 基线，详见 DQI 包 `INTEGRATION-v41128.zh-CN.md`。状态 **REMOTE_NOT_VERIFIED**，不声称是用户先前测得的 `4bf90a3…` 或当前 main。腾讯地图两个补丁目标在源 ZIP 中已是补丁后字节，经哈希比对后跳过重复应用。

审查确认主链路仍为 Technitium → `/api/ingest` → 规范化 → Worker → DuckDB → Parquet → 现有 API → Svelte。DQI 发布读取路径为固定 GitHub Release/index → 限流限大小下载 → ZIP 清单/CRC → Unified manifest/双库/语义验证 → 暂存 → 原子切换 → 只读候选展示。真实 Dockerfile 已是 Node 24 Alpine 多阶段构建，保留源码编译与运行时导入闭包，没有沿用历史“不编译前端”的假设。

## 2. 根因与已实施改动

| 根因 | 修改 | 主要文件 |
|---|---|---|
| 哈希能检查损坏，不能确认发布者；包内 signed 标记无信任能力 | 新增固定所有者 Ed25519 公钥验签，覆盖完整 manifest 身份、仓库、序号、有效期和用途；未知密钥/篡改/过期/降级拒绝 | dqi-publisher-trust.mjs、dqi-unified-source.mjs、dqi-github-source.mjs |
| 启动恢复与立即同步存在竞态，按 Release 标签复用不足以验证内容 | 同步等待恢复、同时核对 unifiedId；复用前重验缓存；失败保留当前库；沿用统一网络/TLS错误分类 | dqi-unified-source.mjs |
| 图标只查 PNG 文件头，活跃页不会因数据库切换重新取图 | 增加分块 CRC、静态格式/尺寸/解压上限；每次读取复核哈希；全局共享版本号刷新 URL，保留本地优先及单层回退 | dqi-icon-validation.mjs、RemoteIcon.svelte、icon-revision.ts、App.svelte |
| 符号图被当作 Logo，未固定上游字节，部分来源权利不清 | 固定 14 个品牌原始输入及许可副本，离线构建；公共图标 API 不返回符号图或权利不明 IconLibrary 图；失败显示类别 | DQI locked_brand_icons.py、brand-icons.lock.json、品牌资源；server.mjs |
| 日志/首页/守护样本只有原域名，服务标签分散 | 复用既有 describeDomain，在现有结果中追加 serviceDisplay，统一 ServiceLabel；原域名/过滤/跳转和计数保留 | server.mjs、ServiceLabel.svelte、Logs/LogCard/Dashboard/Behavior |
| 守护门槛文案写成同类域名，与实际单域名逻辑不符 | 改为单域名门槛，明确风险按总请求、日常关注按实际解析；九类分为风险内容/日常关注 | Settings.svelte |
| 版本、构建身份与旧测试断言不一致，基线缺测试归档 | 全部当前运行身份 v4.11.28 / r41128-484624ee16f8；补回历史验证夹具，更新陈旧 UI/Docker 断言；冻结时钟消除窗口比较抖动 | 版本文件、Dockerfile、release-assets、相关 tests |
| 基线静态类型缺失，点击事件被传入维护页面参数 | 增加明确参数类型、空值守卫与回调封装，保持严格检查 | dqi-comparison.mjs、build-fingerprint、Dashboard/Logs/RecognitionBasis/BehaviorVisual |

运行依赖与原有锁定依赖版本**没有升级**；只增加开发检查依赖 `@types/node@24.10.0` 和 `svelte-check@4.4.2` 及其传递依赖。逐包对照结果见 `dependency-lock-audit.json`。

## 3. 信任边界与兼容性

- Schema 仍为 **4111**；未改数据库结构、采集入口、统计排除方式、归档职责或原 API 版本。`serviceDisplay` 和 `current.publisher` 为附加展示字段，原字段保留。
- 实际解析仍为 `total - blocked`，没有用 Recursive/Cached/Forwarded 相加替换分母。Behavior 仍为 **3 次批量 DuckDB 查询**，服务标签只处理已有聚合/分页结果，没有逐域名外网请求。
- `behavior-analytics.mjs` 与 R4 基线字节一致。Guardian 开关、时间、九类、单域名门槛、customRules、notifyEnabled、设备 guardian_enabled、Telegram 去重/恢复保持原行为。新增标签在业务计算后追加。
- 发布者验签成功只代表 **display/icons** 来源认证。`securityEligible=false`、`guardianEligible=false`、`coreApproved=false`；候选语义状态不变。单纯服务/Logo 签名不能新增风险分类或改儿童守护结论。
- 未配置正式公钥时保留旧候选展示。配置公钥后缺失签名的新包拒绝；当前线上包是否兼容仍待所有者验证。签名私钥不在本包中，测试密钥临时生成并清理。
- 自动同步、缓存与整包切换保留；图标版本更新无需重建镜像。失败退避，完整旧库仍可回退。未实现跨所有者、任意第三方或安全分类签名自动信任。
- 没有新增/放宽域名匹配规则，原 exact/suffix/PSL/include 子组与冲突检查保留。未知、共享 CDN、广告、遥测不因图片或提供商名字自动升级为具体 App 或风险。

**未完成的正式整合：** 本轮没有真实所有者已签名且经过语义审核的数据库，所以不能验收正式可信分类激活，更没有启用新安全/Guardian 数据源。当前服务标签继续使用既有分类适配器，DQI 候选依据保持只读与默认折叠。这一缺口不得用“签名代码测试通过”代替。

## 4. Logo 覆盖与许可

固定 47 个显式服务 ID，每项 1 个样本：R4 仅本地资源 **15/47（31.9%）**，安装本轮锁定图标包后 **23/47（48.9%）**，增加 8 项。新图标包为 66 个 PNG，其中 14 个品牌、52 个原符号图；52 个不计覆盖率，也不通过品牌图标 API 展示。

这是资源覆盖测试，**不是生产前后覆盖率、DNS 加权命中率或分类准确率**。没有取得线上旧包，也没有真实家庭样本。14 个资源包含与本地 SVG 重复的品牌，所以不能把“新增资产数量”直接当“增加的服务覆盖数”。

高德/百度/腾讯地图、京东、拼多多等仍未取得可确认的新增真实 Logo 许可，使用类别回退。完整缺失清单、14 个输入的提交/哈希/URL和审计结论见独立《数据来源许可审计》与 `logo-coverage.json`。不把图库仓库许可证等同于所有品牌的商标授权。

## 5. 测试与构建结果

环境：Node **v24.22.1**，Linux x64；测试输入均为公开规则或合成数据。

| 命令/检查 | 退出码 | 结果 |
|---|---:|---|
| npm-ci | 0 | PASS |
| static-check | 0 | PASS |
| npm-test | 0 | PASS |
| release-verification | 0 | PASS |
| runtime-imports-linux-glibc | 0 | PASS |
| DQI Python unittest | 0 | 106/106 PASS，无 skip |

`npm test` 内含前端 build 和 verify:release，最终 **306/306 通过，0 失败/跳过**。R4 原包初测为 302 项、283 通过、19 失败；包括缺失 ZIP、旧版五标签断言、旧 Docker 文件清单假设、假 DOM 几何接口缺失。已修复夹具/断言并保留真实功能验证，没有通过跳过测试掩盖失败。

新增签名回归覆盖：正确签名但不授予安全权限、伪造签名、未知密钥、仓库错配、用途升级、过期、序号回退、manifest 篡改、缺失签名降级、旧库保留、读取后图标篡改、PNG CRC/截断/尾随内容。DQI 验证包括锁定图标可重复构建和实际 owner-side 签名随包交付，不包含私钥。

真实 Chromium **133.0.6943.0**，390/768/1440 三宽度 × light/dark 六组合：实际生产页面与真实 Svelte RemoteIcon，验证六行为分区/六标签、默认折叠依据、无横向溢出、本地优先/远端优先、透明 PNG 居中、单层显示、失败回退、版本切换。透明腾讯地图 PNG 只是 R4 测试资产，不计真实品牌覆盖。扩展页面验收结果以 `browser-final/result.json` 为准；截图仅用于本次本地检查；交付验证材料保留机器可读结果。最初浏览器官方下载不可用，后使用隔离安装的 Chromium 运行，未加入运行依赖。

生产构建：版本 **v4.11.28**，身份 **r41128-484624ee16f8**；`public/index.html` 只引用 app-v4.11.28.js/css 和同一 revision，源码指纹与资产 SHA-256 一致。旧 v4.11.27 资产清理，发布校验通过；打包后另行检查 ZIP CRC、清单和重新构建一致性。当前 Dockerfile 保留多阶段编译、musl 原生驱动加载与全部根 mjs 导入验证，但本地 glibc 成功不代表 Docker 镜像已经实际构建成功。

## 6. 同样本性能对照：WARN

10,000 条合成记录，含热数据/Parquet、统计排除、四窗口和三候选模式。计算级 AB/BA 每格 10 对采样，业务 JSON 一致、三查询不变；共享进程峰值 RSS 约 430.2 MiB，不能作为独立内存差值。时延波动存在，off/6h 中位值约 +16.8%，没有据此宣称零回退。

另在独立 R4 / v4.11.28 HTTP 进程运行同一输入，SHA-256 `eed517096d9d4297367c950bed42d02971dfe08d6889ba6b4757261b66ad4a28`，各格 15 次刷新 + 15 次缓存请求，输入 hash 一致、实际解析口径一致、queryCount 全部为 3。刷新请求 p50（ms）：

| 模式 / 窗口 | R4 | v4.11.28 | 变化 |
|---|---:|---:|---:|
| off / 6h | 84.32 | 73.97 | -12.3% |
| off / 24h | 81.55 | 70.03 | -14.1% |
| off / 3d | 70.07 | 72.86 | +4.0% |
| off / 7d | 70.77 | 73.04 | +3.2% |
| cn-priority / 6h | 80.05 | 79.17 | -1.1% |
| cn-priority / 24h | 77.78 | 76.61 | -1.5% |
| cn-priority / 3d | 75.13 | 74.89 | -0.3% |
| cn-priority / 7d | 83.95 | 91.81 | +9.4% |
| full / 6h | 83.96 | 83.10 | -1.0% |
| full / 24h | 88.28 | 88.19 | -0.1% |
| full / 3d | 80.44 | 91.40 | +13.6% |
| full / 7d | 83.17 | 94.81 | +14.0% |

HTTP 采样峰值 RSS：R4 430.0 MiB，v4.11.28 447.1 MiB（+4.0%）。最差刷新 p50 约 +14.0%；缓存请求最差比例约 +20.5%，对应约 1.93 → 2.32 ms。先旧后新、非 NAS 硬件、未隔离 CPU/页缓存，因此为 **WARN**；不是生产性能 SLA 或 QNAP 可接受性证明。原始采样、p95 和测量文件哈希已附。

## 7. 验收缺口与交付边界

| 项目 | 状态 | 原因/下一步 |
|---|---|---|
| 私有 DQI 当前 HEAD、当前 Release、真实 Actions artifact_list | REMOTE_NOT_VERIFIED | 连接器不可用；所有者核对后本地合并补丁 |
| 正式所有者公钥/私钥关系、真实签名发布、线上自动更新 | NOT TESTED / OWNER ACTION | 未提供/未建立真实信任锚；代码与合成密码学校验已通过 |
| 正式可信服务数据库激活及其准确率 | NOT ACCEPTED | 缺真实签名和语义审核输入；不开放安全决策 |
| 地图、京东/拼多多等全部真实 Logo | PARTIAL | 许可及资源仍有缺口，不以假图凑覆盖率 |
| Docker x64/arm64 Alpine musl 镜像实际构建与运行 | NOT TESTED | 本环境无 Docker 引擎；仅静态构建闭包和宿主原生导入通过 |
| QNAP 原地升级/回滚、持续采集、生产 Telegram、真实流量 | QNAP_NOT_TESTED | 遵守不连接/修改生产约束 |
| 性能正式门禁 | WARN | 本机样本有时延波动，真实 NAS 内存与时延需本地验收 |
| iOS Safari/Android 真机与长期运行 | NOT TESTED | 本轮是 Linux Chromium 视口测试 |

所有需所有者操作的内容集中在 OWNER-ACTIONS；升级、备份、隔离验收与回滚见独立 QNAP 文档。不得上传原始 DNS、客户端 IP、设备资料或私有 review CSV。

## 8. 交付与复验

- `dns-query-ui-4.11.28-source.zip`：完整 R4 增量源码、public、测试、锁文件、工具、当前报告和升级说明。
- `dns-query-intelligence-v41128-integration-source.zip` 与 `DQI-v4.11.28-integration.patch`：可本地检查的 DQI 完整树/二进制补丁，含固定品牌源字节及许可，不是未经验证的实时 GitHub 快照。
- `dqi-v41128-locked-icons.zip`：图标输出，须通过 Unified Full 重新合包；不是独立分类数据库，不能直接覆盖活跃库。
- `DNS-Query-UI-v4.11.28-验证材料.zip`：本轮验收命令退出码、完整成功日志、浏览器检查结果、输入/覆盖率/性能报告。没有真实家庭数据。
- 独立中文验收报告、数据来源许可审计、QNAP 升级回滚、OWNER-ACTIONS、SHA256SUMS。

源码根目录执行 `npm ci && npm run check && npm test`；详细本机验收可执行 `node tools/v41128-acceptance.mjs /本机新建结果目录`。浏览器脚本需要测试环境提供 Playwright/Chromium 和中文字体；这些不是生产依赖。DQI 依照其集成说明执行 Python tests 与锁定图标构建。覆盖率复验：`node tools/v41128-logo-coverage.mjs /图标输出目录/manifest.json /输出/logo-coverage.json`。浏览器复验通过 `QA_PLAYWRIGHT_MODULE` 指定 Playwright 模块文件、`QA_CHROMIUM` 指定浏览器、`QA_DQI_ROOT` 指定 DQI 源码目录；中文字体使用 `FONTCONFIG_PATH`。全部交付清单以外层 SHA256SUMS 和 ZIP 内 SOURCE-SHA256SUMS 为准。
