# DNS Query UI v4.11.27 GitHub R3 开发与验证报告

日期：2026-10-31。基于附件内完整 GitHub R2 源码完成针对性修改。本轮没有连接或修改 QNAP，没有使用真实 PAT/APP_PASSWORD，没有读取生产数据库，也没有推送镜像或上传手机视频里的家庭 DNS 信息。

## 根因与实际基线

交接包及其 SHA256SUMS 全部通过；嵌套源 ZIP SHA-256 为 `0a23618f4f79e1329beac94085320247e9a6f18d42aec027e61745f89ffa3739`，其 SOURCE-SHA256SUMS 也全部通过。实际源码是 4.11.27 GitHub R2，具有 GitHub 下载/离线恢复路径，未退回早期 R1 隔离版本。

核对 groupServices/activitySummary/buildInterpretation、overlay、前端与视频抽帧后，确认候选只附加在代表样本上，正式服务/新域名与独立候选面板之间缺乏共同对照口径。重复视图又使样本数量容易被误当命中率。移动深色按钮未显式指定完整主题属性，详情固定区较高。离线恢复状态把数据库可用性与在线连接错误混在一起。

R2 基线 npm test 实测 151/152；失败的是 settings 仍断言旧 R1 文案。R3 对该断言按当前候选边界更新，并增加实际设备详情交互与状态回归，未删除测试或放松信任门槛。

## 变更内容与文件

| 文件 | 具体改变 |
| --- | --- |
| dqi-comparison.mjs | 前后端共用的展示对照、明确别名、去重样本、质量分母、候选服务线索与核对排序 |
| dqi-behavior-overlay.mjs | 原 Behavior 完成后纯附加逐域 comparison、窗口/设备 quality、最多 4 个候选服务线索与 8 个核对域名 |
| src/lib/dqi.ts | 使用同一纯模块，避免前后端对照漂移；兼容旧 R2 没有 comparison/quality 的响应 |
| DqiAttribution.svelte / DqiServiceSummary.svelte | 正式服务卡、代表域名与新域名行就地展示候选身份和对照状态，正式服务继续保留 |
| Behavior.svelte | 独立候选小结、卡片核对入口、原时间窗口日志跳转、隐私模式根域名遮罩；五个页签/返回/四个日志入口保留 |
| DqiEvidence.svelte | 默认折叠、筛选、优先核对、每次 8 条、完整 classificationId、按需原始依据与日志跳转 |
| src/app.css | 显式深浅主题 default/hover/active/disabled/focus、候选文本对比度、长域名换行；移动详情紧凑头部和单排四个日志入口，页签/新增操作保持 44px 目标 |
| dqi-github-source.mjs / dqi-sync-status.mjs / dqi-manager.mjs | 在线尝试阶段/原网络错误码、可用库状态、缓存生成时间、历史在线成功 receipt 分开；私有元数据原子保存；关闭清理 DQI 定时器 |
| DqiSettings.svelte | 独立展示数据库、缓存、在线成功与失败阶段；分类记录不称服务数；签名限制和中性解释保留 |
| Dockerfile / vite.config.ts | UI build 与 runtime 均复制新增纯模块，runtime 含同步状态模块；前端 revision 包含新增组件/模块 |
| tests、tools、docs/dqi-r3 | 去重/信任边界、同步、实际组件交互/主题回归，离线合成示例，QNAP 构建/匿名检查及升级回滚说明 |

完整逐文件清单及全部 diff 见验证包 `changes/`；生成的 production public/ 和源码清单包含在完整 ZIP 中。

## API、数据与决策兼容性

`server.mjs`、behavior-analytics、domain-intelligence/catalog、domain-learning、diagnostic-rules、DuckDB/日志 Worker、Dashboard 查询/组件、导航、DQI reader/信任模块与 package-lock 未修改；16 项逐字节核对见 compatibility.json。应用/API 版本保持 v4.11.27，使用独立 R3 镜像标签和前端 revision 识别发布。SQLite Schema 保持 4111。

原 actual=total-blocked、统计排除、诊断、风险分、scoreBreakdown、Guardian、主服务排序和 Top 活动继续沿用旧代码。DQI 开关/离线缓存回退的原结果剥除新增字段后 deep equality，通过 6h/24h/3d/7d 三次查询回归。没有新增 DNS 全量扫描、逐日志查 SQLite、第二套采集链或强制快照重建。

候选对照只有展示作用。明确别名（如京东/JD）可判标签一致；provider/子应用或共享 CDN 不会自动视为同一服务。宽泛归属不推断实际打开网站、观看内容或发生支付。candidateOnly、conflict、ambiguous、unmatched、invalid 均不提升风险/健康率或触发守护/拦截。

质量统计只针对同一次有界 Behavior 的去重代表域名：sampledTotal=resolved+ambiguous+unmatched+invalid；resolved=agree+conflict+candidateOnly。窗口并集和单设备分母分开，跨视图重复不相加，enrichedDomains 仍为送入匹配的数量，绝不是全量 DNS 覆盖率或准确率。详见 API.zh-CN.md。

R2 管理员显式启用的 GitHub 候选展示模式保留；`production.enableAllowed=false`、候选/未签名身份和原访问门槛保留。未扩展 Token 权限或加入安全判断。新增 sync-state JSON 仅含白名单时间/产物/分类身份，不含凭据、URL 或 DNS，旧 R2 可忽略。

## 测试与实际验收范围

| 检查 | 实际结果 |
| --- | --- |
| npm test | **162/162 PASS**，0 failed / 0 skipped；包含原 Worker、API、快照、评分/守护、适配器、前端测试 |
| 新增 R3 对照/统计回归 | 3/3 PASS：别名/粒度边界、跨视图/跨设备去重、四状态与三个对照状态、零/无效/预算边界 |
| 新增 R3 同步回归 | 3/3 PASS：连接阶段错误码脱敏保留、receipt 原子读写、online/cache/off 与旧业务不变式；使用假网络和临时 reader，不访问 GitHub 私有仓库或 /data |
| 实际 Svelte DOM 交互 | 5/5 PASS：五页签、候选内联/折叠、原始依据缓存、日志/返回/Escape、隐私、旧响应无 DQI、离线状态 |
| 深浅主题静态对比度 | PASS：候选文本至少 4.5:1、焦点至少 3:1；新增移动操作/页签 44px。非截图布局验收 |
| Python 回归 / oracle 重建 | 6/6 PASS；原 Python match/resolve 与 Node 的 1,861 个公开/合成分层样本对照继续通过 |
| npm run build / npm run verify:release | PASS；重复构建 public/index/JS/CSS 哈希相同，见 release-assets.json |
| QNAP 脚本 sh -n / 帮助 | PASS；build/verify/check 的 Docker 实际执行未做 |
| 本机合成归档回归 | PASS：10,000 条公开/合成数据，实际 Parquet 归档路径、Schema 4111、四个窗口各 3 次查询 |
| Docker 构建/镜像运行 | NOT_RUN：当前环境无 Docker |
| 真实浏览器/手机布局 | NOT_COMPLETED：本地 Chromium 下载失败；云端浏览器无法访问本地 HTTP，本地文件协议被安全策略拒绝；未绕过策略 |
| QNAP 首启/升级/旧数据/回退 | NOT_RUN：本轮禁止连接生产 |
| 同机 R2/R3 真实归档性能 | NOT_RUN；不能宣称性能无退化 |

可交互 ui-example.html 使用实际组件和完全合成状态，包含刻意构造的冲突，适合本机检查主题/隐私/在线失败/关闭场景，不代表真实候选分类结果。交付不包含原视频或家庭数据抽帧。

## 本机合成成本记录

在同一 R3 版本按 off/cn-priority/full 固定顺序，每窗口每阶段 10 次 refresh MISS、10 次 warm HIT。含缓存/JIT/顺序影响，不是 R2 对照或并发压力测试。下表仅报告 full 的观测，不据此宣布生产不退化；完整三阶段数据见 local-benchmark.json。

| 窗口 | full refresh HTTP p50 / p95 ms | full warm HTTP p50 / p95 ms | 附加层 p50 / p95 ms |
| --- | --- | --- | --- |
| 6h | 66.855 / 89.984 | 1.506 / 2.657 | 0.17 / 1.8 |
| 24h | 66.044 / 73.362 | 1.405 / 1.808 | 0.21 / 0.37 |
| 3d | 73.821 / 102.256 | 1.454 / 2.059 | 0.2 / 0.42 |
| 7d | 62.663 / 70.226 | 1.428 / 5.619 | 0.21 / 0.34 |

该本机合成进程 RSS 采样峰值 472,182,784 bytes、日志 Worker pending 采样峰值 3。不是 QNAP 生产开销归因；HTTP 资源读取不等于浏览器布局/渲染。

## 遗留风险与下一步

本轮 npm audit 全依赖仍 **FAIL：8 项（4 high、1 moderate、3 low、0 critical）**；omit=dev 当前为 0。package-lock 逐字节相同，没有执行 audit fix 或升级依赖。继承的 Docker `ENV INGEST_TOKEN` 默认值/构建告警未在本专项修复，未将其标为通过。原始 audit JSON 随验证包交付。

候选数据未签名、授权与语义准确率/真实覆盖率没有在本轮获得新结论。对照 alias 是有限的显示等价表；标签或粒度不一致属于待核对，不能当分类错误率。

下一步值得做的是按 QNAP-UPGRADE.zh-CN.md 用独立 R3 标签原地替换，保留 R2 镜像与同一 /data，实际检查手机深浅主题、长域名/滚动/返回，以及真实归档四窗口的冷/热性能。使用 acceptance-template.json 记录数值；只分享匿名状态和总数，不需要发送凭据、设备 IP、家庭域名或生产数据库。无需因为这次 UI/附加层改动重建历史统计快照。
