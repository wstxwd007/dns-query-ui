# DNS Query UI R3.2 — Cohesive R4 全局视觉一致性专项

**日期**：2026-11-04  
**开发基线**：`dns-query-ui-4.11.27-r32-ux-r3-duckdb-fix1-source.zip`（保持 DuckDB Fix1 Docker 守护）  
**目标镜像标签**：`dns-query-ui:4.11.27-r32-cohesive-r4-candidate`  
**范围**：仅 Svelte UI 入口、页面组件和样式；不修改 API、数据库、采集、Guardians 或 DQI 分类逻辑。

## 1. 对用户上传参考图和录屏的检查

录像中的 Dashboard 深色页面顶部浏览器外壳仍为白色；应用内则使用偏黑的底色，部分卡片是偏蓝色，统计面板、导航与服务画像的字级/边框/间距不一致。需要分开看待：

- 页面内部的样式割裂属于本项目可以处理的 UI 问题。
- 手机最上方浏览器标题/地址栏、底部浏览器按钮和系统状态栏不属于 DOM；可以通过 `theme-color` 提供兼容性提示，但不同浏览器是否采纳取决于浏览器，不能承诺完全消除白边。
- 先前的 KPI 卡片位于六大画像分区之前，使手机第一屏偏向“DNS 请求/策略拦截”，与已确认的行为画像效果图重点不一致。
- “有界正式分组”“原实际解析分母”等技术词汇暴露在主要视觉区，难以让用户直接理解服务。
- Dashboard 当用户把可视分类图例全部隐藏时，仍可能展示没有有意义柱体的趋势区。

## 2. 修改内容

| 文件 | 修改内容 |
| --- | --- |
| `src/cohesive-theme.css`（新增） | 全站统一的深浅色 token、导航背景、页头、统计卡、状态卡、Dashboard/Behavior/Logs/Maintenance/Settings 面板、六分区、信息层级、移动端尺寸；响应式依赖容器宽度，不强制覆盖用户的主题偏好 |
| `src/main.ts` | 最后加载 `cohesive-theme.css`，避免旧散落样式反向覆盖新设计 |
| `src/App.svelte` | 切换主题时同步 `meta[name=theme-color]`，改善支持该属性的 Android 浏览器外壳颜色，无法保证所有浏览器遵循 |
| `src/components/BehaviorVisual.svelte` | 六大真实行为分区置顶；原四个 DNS KPI 保留在默认折叠的“DNS 请求构成”中；首两区优先展示真实服务名而非技术性分组标签；减少异常/守护卡不必要的技术描述 |
| `src/components/Dashboard.svelte` | 可视趋势图没有可见系列时显示明确的选择/无数据提示，不绘制没有实际意义的空白柱图区 |
| `tests/r32-cohesive-r4.test.mjs` | 新增样式装载顺序、分区与数据边界、原生 DuckDB build guard、主题同步等静态回归 |
| `tools/cohesive-css-fixture.html` | 合成数据布局验证样板（不读取 QNAP，不参与镜像生产资产） |

## 3. 关键边界

- 设备画像分区实际使用现有 `client.current`、`client.serviceGroups`、历史对比、守护和异常数据，没有虚构真实数据。
- 六个语义区块的数量单位不同，区域尺寸**不表示 DNS 总查询占比**；点击后仍联动原有真实数据详情。
- 原 DQI 分类信任限制、客户端备注、统计排除、儿童守护风险判断不变；未知仍为中性，候选不参与风险决策。
- DuckDB Fix1 Dockerfile、`qnap-dns-r32.sh` 原生包构建校验及 Node 24 双阶段编译机制完全保留。
- SQLite Schema 4111 不变，DuckDB/Parquet 无数据库迁移，不要求重建历史快照。

## 4. 已完成的验证

- Node 22 环境内 `node --test` 静态/针对性回归：**23/23 PASS**。
- Chromium 内置 CSS+合成 DOM 结构验收：9 个屏宽（320、360、390、430、768、1024、1280、1440、1920px）×2 个主题；每组测试 Dashboard、Behavior、Settings，共 **54 次页面检验，无横向溢出**。
- `tinycss2` 新增样式规则解析：无顶层解析错误。
- 生产 Dockerfile 和后端核心文件（server.mjs、DuckDB 连接、Worker、DQI manager/overlay、package-lock 等）与 Fix1 ZIP 对照：**逐字节相同**。
- 主题和布局预览截图：`cohesive-390-dark/light.png`、`cohesive-768-dark/light.png`、`cohesive-1440-dark/light.png`，均来自加载项目真实 CSS 的合成结构测试，不是 Svelte 真实应用截图。

**无法完成**：本环境 Node 为 v22，缺少前端构建必需的 npm 离线依赖（`zimmerframe` 未缓存）；**Node 24 `npm run build`、`verify:release`、Docker build、QNAP 实际运行和真机触屏均 NOT TESTED**。不得将本轮结构测试视为正式浏览器页面验收。

## 5. QNAP 构建和验收

在 QNAP 管理员 SSH 将源码 ZIP 上传至 `/share/Public`，执行：

```sh
cd /share/Public
unzip -oq dns-query-ui-4.11.27-r32-cohesive-r4-source.zip
cd dns-query-ui-4.11.27-r32-cohesive-r4-source
sha256sum -c SOURCE-SHA256SUMS
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_IMAGE=dns-query-ui:4.11.27-r32-cohesive-r4-candidate
sh tools/qnap-dns-r32.sh build
```

构建成功必须出现 `IMAGE_DUCKDB_NATIVE=PASS`，且镜像 revision 必须等于源码 `build-fingerprint.mjs` 实际计算值。此操作只创建镜像，不修改当前容器。

切换之前，请通过原部署方式停止 UI 容器，完成 `/data` 一致性备份；保留旧镜像、原 IP、原环境变量和 `/data` bind。使用 Container Station 原配置或原 Compose 配置只替换镜像。升级后应检查 `/healthz`、DuckDB 内存查询、Dashboard/Behavior/Logs/Maintenance、数据采集时间和 DNS 排除统计口径。使用手机和平板横竖屏、PC 缩放、深浅两主题进行实际视觉验收；如果不符合预期，恢复原镜像即可，不需要重建快照。

## 6. 遗留风险

- 当前 CSS 仍与历史 `app.css` 和 `design-system.css` 叠加；本版建立了单一的最后覆盖入口，但仍需在完整 Svelte 构建和真实页面中确认各类状态、弹层、空状态、滚动位置。
- Android 外层浏览器白色状态栏/工具栏不一定能通过网页控制；必要时使用支持安装的 PWA/全屏体验（本轮没有新增 PWA）。
- 遗留 Dockerfile 的 `ENV INGEST_TOKEN` 警告仍存在；不是本次 UI 变更范围，不应因此泄露生产凭据。
- DQI GitHub `artifact_list` 同步问题和 v0.4.1 数据启用不属于本轮 UI 修复；不要将 UI 镜像升级误当作数据源升级。
