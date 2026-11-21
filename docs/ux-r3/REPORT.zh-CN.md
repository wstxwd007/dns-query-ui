# DNS Query UI R3.2 UX-R3 — 交互与页面信息结构开发报告

**项目版本：** v4.11.27。基线：`dns-query-ui-4.11.27-r32-visual-r2-source.zip`；候选名称：`r32-ux-r3-candidate`。未连接 QNAP，未修改生产容器或 `/data`。

## 根因

此前 Responsive R1 / Visual R2 大多修改 CSS，未充分修改信息结构，导致 PC Dashboard、设备列表和 DQI 设置变化不明显。之前设备状态卡虽已具备筛选功能，但缺乏图形化比例反馈，DQI 状态常驻技术元数据过多，设备六区块选择后小屏详情可能落在可视区域之外。

## 本轮实际改动

1. `DashboardPulse.svelte`（新增）：以现有 Dashboard `summary.total`、`summary.actualQueries`、`summary.blocked` 绘制交互式请求结果图；根据现有 `topClients`、`topDomains` 展示当前窗口前 3 名的横向排行图，点击设备/域名跳转现有 DNS 日志筛选。比例条按对应列表最大项缩放，不能解读为网络流量、时长或 App 实际使用。极小占比时图例仍可点击。
2. `Dashboard.svelte`：将现有正式汇总和已有 `rankingLabel`（含隐私模式）提供给新组件，不增加 API，不更改统计及查询。
3. `Behavior.svelte`：现有六个设备状态筛选按钮添加“设备占比”图形条；儿童守护卡使用 `guardianAttention / guardianDevices`，不与状态分布相加；常驻长篇 DNS 口径说明折叠，筛选结果数量可朗读。
4. `BehaviorVisual.svelte`：点击六大分区后，当详情处于窗口下方时自动滚动至对应详情；新域名区块增加使用 API 既有新域名率的比例条，未生成伪造趋势时间点。原服务归属、DQI 附加证据、评分、Guardian 不变。
5. `DqiSettings.svelte`：上方显示候选版本 / 本地库 / 最近同步状态；在线失败原因保持可见；缓存时间线、数据来源边界、profile 哈希进入按需展开区。未修改后端同步或候选库。
6. `design-system.css`：图形卡片布局、色彩、深浅主题、手机/平板/PC 容器自适应、键盘焦点、极小占比入口以及降低动画效果。没有强制改变用户已保存主题。
7. `tests/r32-ux-r3.test.mjs`：新增数据绑定、筛选、比例分母、回跳、可信数据边界和自适应静态回归。

这次是实际 Svelte 组件内容与交互修改，不只是 CSS 微调；但**不是全站所有页面的信息架构重做**。Logs、Maintenance 等保留原结构。

## 本轮已经执行的检查

- Node 22 + `--experimental-strip-types`，针对本轮、历史视觉/响应式、Dashboard 状态、DQI 归属和 Settings 导航的筛选测试：**27/27 PASS**。
- Chromium 布局夹具：320、360、390、480、600、768、1024、1280、1440、1920px × 明/暗两主题，共 **20/20 PASS**，无横向溢出；操作图、筛选卡、折叠项目的示意交互通过。
- CSS tinycss2 语法解析：**309 条规则 / 0 error**（后续另有追加样式；以正式代码为准）；`sh -n tools/qnap-dns-r32.sh` PASS。
- 受保护的 20 个业务/数据库/API/安全相关文件相对于 Visual R2 **逐字节一致**。

### 未完成的测试（不能宣称通过）

- 本环境是 Node 22 且无法访问 npm Registry；`npm ci` 因 EAI_AGAIN 失败。**Node 24 Svelte 编译、npm test 全量、Docker 镜像构建与 `public/` 校验：NOT TESTED**。
- 部分原 `frontend.test.mjs` / `settings-contract.test.mjs` 依赖先执行 `npm run build` 生成的 `public/`，本轮不携带旧资源，因此直接运行报 `ENOENT public/index.html`。不能将此视为 Svelte 构建结果。Docker Node24 将重新生成 `public/`，失败则禁止升级。
- Chromium 使用真实 CSS，但 DOM 来自独立合成夹具，**不是已编译 Svelte 或生产 QNAP 实际页面**；真实手机、平板、PC 浏览器/屏幕旋转、GitHub 私有同步及 QNAP 性能均为 NOT TESTED。

## 数据及 API 兼容性

- SQLite Schema 4111、DuckDB/Parquet、统计排除、`actual=total-blocked`、设备备注、Guardian、风险分类、DQI 可信签名门槛完全沿用旧代码。
- 不修改数据采集、GitHub 候选配置、profile/default/token，不需要重建历史快照。
- 图表只依据现有 API 输入，并不根据 DNS 推断流量、时长或用户实际打开的 App。
- Svelte 展示层增加一个组件与多个按需展开区域，无 API 字段变更。

## QNAP 构建及原地验收（先只构建镜像）

```sh
cd /share/Public
unzip -oq dns-query-ui-4.11.27-r32-ux-r3-source.zip
cd dns-query-ui-4.11.27-r32-ux-r3-source
sha256sum -c SOURCE-SHA256SUMS
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_IMAGE=dns-query-ui:4.11.27-r32-ux-r3-candidate
sh tools/qnap-dns-r32.sh status
sh tools/qnap-dns-r32.sh build

docker image inspect "$R32_IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}'
```

仅构建新镜像，不替换当前生产 Visual R2。必须先看到 Node 24 Svelte build / verify release PASS 与正确 buildRevision，然后按现有 QNAP Container Station / Compose 原配置备份 `/data`，保持原网络、IP、环境变量和回滚镜像，才考虑原地升级。绝不重建数据目录。升级后应使用真机检查：Dashboard 图形数据、设备/域名点击日志、设备列表按状态筛选、新域名选区、DQI 状态折叠、深浅主题、360/390/768/1024/1440、缩放 150% 及无横向溢出。

## 遗留风险

1. 不能在当前环境验证 Svelte 编译；QNAP 镜像 build 是阻断门禁。任何编译报错都应先修源码，不能用旧 `public/` 绕过。
2. 本轮 CSS 布局测试不代替真实 UI/业务点击测试。
3. DQI 仍可能在 `artifact_list` 阶段同步失败，原有离线缓存回退保持；没有新增数据源。
4. Dockerfile 仍继承 `ENV INGEST_TOKEN` 的安全警告，下一专项独立处理，不擅改现有生产配置。

**当前源码计算的预期构建标识：** `r32-c3ca346dcf01`（Node24 Docker 应复算并核对）。
