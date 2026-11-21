# R3.2 Dashboard R7 · 合并卡片专项

基线：R3.2 PC + Icons R6 源码。仅对 Dashboard 展示组件做修改。

## 本轮解决

- 图一、图二：`dashboard-status-overview`、`dashboard-core-metrics` 与 `DashboardPulse` 归为一个 `dashboard-unified-overview` 模块。保留健康率和点击日志入口；删除此前 DashboardPulse 中重复的热点 Top3 简表。
- 图三、图四：仅保留 `dashboard-hotspots-panel` 一套排行，三类榜单共用一个时间窗口。默认 Top3，按需展开 Top10，原 `openRanking` 仍能打开分页完整排名。条形长度相对本榜榜首，右侧百分比仍按原业务分母显示。
- 图五：趋势图与前两块共用卡片圆角、主题色、标题、边框与响应式栅格。增加“当前窗口查询、其中拦截、图表最高柱、当前分桶速率”四项真实摘要。原时间桶、图例筛选、缺口表示、点击跳日志保留。

## 不变项目

- Dashboard API 原字段与统计定义；`actual = total - blocked`。
- Technitium 采集、DuckDB Worker、Parquet、SQLite Schema 4111、儿童守护、DQI 数据库、归属决策与缓存。
- 原 Dockerfile 的 Node 24 双阶段前端构建和 `IMAGE_DUCKDB_NATIVE=PASS` 检查。
- 现有服务图标资源与设备行为页面。

## 测试边界

- Node22 `--experimental-strip-types` 定向测试 22/22 PASS，包括新 R7、R6 服务图标、UX-R3 和 Dashboard 状态回归。
- Chromium 加载真实项目 CSS 的独立夹具在 320,360,390,600,768,1024,1366,1440,1920px × 双主题共18组，水平溢出0。并不代表实际 Svelte 页面或 QNAP 真机截图。
- PostCSS 解析 PASS，`sh -n` QNAP 构建脚本 PASS。
- 当前环境没有 Node 24、未安装 npm 工程依赖，不能执行完整 `npm run build`、`npm test`、Docker 构建或 QNAP 真实验收；标记 NOT TESTED。源码包不含旧 public，正式 Docker 构建会重新生成并校验前端资产。

## QNAP 仅构建（不修改现有容器）

```sh
cd /share/Public
unzip -oq dns-query-ui-4.11.27-r32-dashboard-r7-source.zip
cd dns-query-ui-4.11.27-r32-dashboard-r7-source
sha256sum -c SOURCE-SHA256SUMS
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_IMAGE=dns-query-ui:4.11.27-r32-dashboard-r7-candidate
sh tools/qnap-dns-r32.sh build
```

预期镜像 `org.opencontainers.image.revision=r32-7470741bfec0`，DuckDB 原生检查 `IMAGE_DUCKDB_NATIVE=PASS`。成功后先核对实际前端 revision、生产 API / Dashboard、手机布局；升级需保留旧镜像、原 /data、macvlan 网络、原环境和配置，先完整备份，不重建快照。构建 PASS 不等于生产验收 PASS。
