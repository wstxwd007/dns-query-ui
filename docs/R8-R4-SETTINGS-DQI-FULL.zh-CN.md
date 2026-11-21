# R8-R4 — DQI 全量库与设置页拆分（Candidate）

基线：`dns-query-ui-4.11.27-r32-ui-r8-r3-dqi-source.zip`。仅实施针对性前后端更新。

## 改动

1. **DQI 默认来源：full**。GitHub 候选同步默认使用 `full`，保留旧 `cn-priority` 校验路径用于历史兼容；没有新建一份 CN 数据库或改写领域识别算法。
2. **分析与规则**下新增两个内层选项：设备与规则（默认）、数据源管理。原五个设置分区、行为页跳转（`analysis`）、统计排除规则与客户端备注入口保留。
3. DQI 数据源管理提供固定的 GitHub Actions API 地址、在线版本检测和手动下载/同步。在线检测仅读取当前配置的 `full` 产物元数据，**不自动发现或切换到其他 dataVersion**；数据库下载仍完全通过既有校验链，不支持任意第三方 URL。
4. 手动下载要求已配置 `APP_USER`、`APP_PASSWORD`，并遵守同源 JSON 请求与 60 秒节流；没有生产环境权限或 GitHub 候选开关时拒绝。
5. 客户端备注支持 `auto`、`phone`、`tablet`、`pc`、`router`、`nas`、`iot`、`other` 类型，SVG 图标本地渲染。旧备注默认 `auto`，有名称推断但支持手动覆盖。
6. 设备类型保存在 SQLite 现有 `app_settings.client_device_types_json` 中；既有 `client_notes` 表、`guardian_enabled`、SQLite Schema 4111 均不变，备份/恢复兼容旧格式。

## 部署约束

- GitHub DQI 候选功能仍需原 `DQI_GITHUB_EVIDENCE_PREVIEW=1` 及私有令牌文件 `/data/dqi-github.token`（权限 0600）；`DQI_GITHUB_DATA_VERSION` 继续使用已经发布的具体候选版本。
- 新增页面同步 API **仅限管理端登录后**使用；用户若没有配置 `APP_USER/APP_PASSWORD`，页面仍可查看 DQI 状态，但不能点按钮强制下载。
- 在线版本检测并不代表仓库中的新 App Catalog R1/R2 已被现有 DQI 读取器自动纳入。这些是不同数据库交付格式，尚需后续正式对接。
- 运行中不需要迁移 SQLite、不需要重建 DNS 快照，也不会修改 DuckDB/Parquet 数据。

## 验收边界

- Node 22 `--experimental-strip-types` 定向测试 22/22 PASS，`node --check` 核心模块通过。
- 源码内部 SHA-256 校验 PASS，shell 构建脚本语法通过（交付时再次检查）。
- 当前开发环境缺少 Node 24 和 Svelte npm 依赖，故完整 `npm run build` / QNAP 实机页面及下载路径 **NOT TESTED**。
