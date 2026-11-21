# R3.2 开工审查记录

日期：2026-11-02。唯一基线为本轮附加交接包中的 R3.1 交付，未退回 R3 或 v0.3.3 重复开发。

- 外层交接 ZIP SHA-256：d4cefdc9723c1631ed5034aabbaf73b121523975e75f6a0812fee9f908e5e7e7。
- 嵌套 R3.1 交付 SHA-256：abceb4853e92ca44554499b4104e7e8bbe94a9284d54808d10577d001ce133ed。
- 交接包 SHA256SUMS.txt 和 R3.1 内部源码、候选库、验证包清单逐项核对通过。完整应用源码是 dns-query-ui-4.11.27-r31-source.zip，DQI 是 0.4.0-candidate-source。
- 重新运行 R3.1 基线：应用 174/174、DQI 66/66；不是直接引用旧报告。Node v24.22.1，原锁定依赖 npm ci 成功；未升级依赖。

## 实际调用链

Technitium Exporter → `/api/ingest` 身份检查 → parseIngestPayload/normalize → insertEntries → LogWorkerClient → Worker → DuckDB 热日志 / Parquet all_logs 视图 → 原 REST 聚合 → Svelte。行为分析的 statisticsExclusionFilter 和 behaviorAnalysis 先执行，正式 payload 完成后才调用 dqiManager.enrich；DQI 为独立 reader Worker/独立 SQLite，只附加候选字段，不向采集或 Guardian 回写。

逐项读取了 server、behavior-analytics、dqi-manager/overlay/readonly-adapter/local-validation、Behavior/BehaviorVisual/Dashboard/RecognitionBasis、CSS/API，以及相关回归。DQI 已有 Schema 3/provenance、23 include 审查、source/profile/taxonomy 绑定、v033/v040 兼容与本地一次性聚合；这些保留而非重做。

## UI 现状与增量边界

| 页面 | R3.1 已有能力 | R3.2 实际改造方向 |
|---|---|---|
| App 全局 | PC 侧栏、移动底栏、子菜单、返回状态、深浅主题 | 保留导航体系；统一排版/交互 token，构建指纹可见 |
| Dashboard | 真实分桶趋势、指标、排行抽屉、缺口标注 | 复用指标组件和页面层级，保留原 API/口径 |
| Behavior | 五页签、环图/正式服务、内联依据 | 六分区只切一个主详情；去首屏圆环，按容器布局 |
| 服务/新域名/Guardian/异常 | 分组、原统计/决策、日志入口 | 统一样式与状态；空依据隐藏，项目/请求绑定 |
| Logs | 桌面表格/移动卡片、筛选、CSV、设备行为返回 | 查询工作台与结果摘要层级；保留高密度数据操作 |
| Settings | 五设置分区、脏状态/保存反馈、通知子区 | 统一页面/表单/加载态和移动触控，不合并分区 |
| Maintenance | 当前/历史分开、真诊断与真实趋势 | 统一诊断卡、加载态、数值层次，保留原判断 |

## 环境边界

无当前 QNAP 访问授权，不连接 NAS、不上传 DNS、不发布镜像或 Release。当前执行环境未发现 Docker/本地 Chromium；真实 Docker build、三端浏览器截图/真机视觉、QNAP 实网及私有 GitHub 在线同步须标 NOT TESTED。公开源码的 GitHub API 直接请求返回 403，GitHub 连接工具不可用；官方网页仍可核对许可/格式，不能把这一现象推断为当前 NAS 的 artifact_list 根因。
