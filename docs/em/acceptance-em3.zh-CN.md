# EM-3 中文验收报告

本轮在 `engineering/em-0-2` 和 Draft PR #15 上独立记录。EM-2 的 QNAP 实机数据恢复、合成写入和精确 J2 镜像回滚为 PASS，冻结制品的 WebKit 100 行 DOM P95 +16.9% 历史结果保留。EM-2 整体仍为 Conditional ACCEPT。见 [EM-2 收口报告](acceptance.zh-CN.md)。

## 源码与制品身份

- EM-2 文档与 QNAP v2 工具 checkpoint 为 `d0c72298cb7651716ae8d112f670d9bb8b9d0fd9`，tree `e7c5e9127c09e4351b30785f9224294bd0ced9f6`。
- A 使用 Run `47539103926` 冻结 AMD64 镜像，源码 commit `3e5d0c14582b9da3803ac3fdb7afeb42ab69c0dd`、tree `997d458e5fbbd4509cfcf9acbca64beda32afaf4`、Config ID `sha256:6e9b4b2cb236a701124a17bf58d32e7f138ca8cfed4a5fc40b07eceea91acafa`，健康端点返回 `r41128-ca0734cc0219`，Schema 4111。 [冻结 Run](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926)
- B 在相同的 AMD64 镜像和独立的合成数据库副本上，以只读挂载运行本 checkpoint 的 `public/` 和 `server.mjs`。生产入口仍为 Node 服务。B 的健康端点返回 Schema 4111 和 `r41128-507ffdb004b9`，UI 资产 SHA256 `ad0387a337eed096040177273abc3db47969e3979389a1cce47d5c42bedce85f`。本地测试未构建 Docker 镜像。此处不赋予 B 独立 OCI digest。GitHub 分支检查以 PR 内该 checkpoint 的构建及扫描记录为准。 [Draft PR #15](https://github.com/wstxwd007/dns-query-ui/pull/15)

## 修改文件

| 范围 | 文件与行为 |
|---|---|
| Adaptive UI | `src/App.svelte`、`src/lib/viewport.ts` 共享宽度、横竖屏、细/粗指针监听，保留用户保存的侧栏偏好，键盘输入和触屏均可恢复各自的交互样式。 |
| Design System | `src/app.css`、`src/design-system.css`、`src/cohesive-theme.css` 统一侧栏宽度、动画时长和图表预留高度，通过共享主题变量维持现有配色。复用既有页面结构、组件与 CSS 分层。 |
| 查询日志 | `src/components/Logs.svelte`、`src/components/LogCard.svelte`、`src/lib/log-window.svelte.ts`、`src/lib/visible-log-window.ts` 按当前布局挂载可见行/卡片和缓冲区，实测行高，保持当前页可完整导出。键盘可逐条进入详情，提供显示整页以兼容浏览器查找。现有查询 API、分页档位、排序、DQI 展示字段继续使用。 |
| 图表和 Logo | `src/components/Dashboard.svelte`、`src/lib/near-viewport.ts` 延迟挂载趋势柱并预留高度，渲染和滚动定位在同一次布局更新后同步。 `src/components/ui/RemoteIcon.svelte`、`src/lib/icon-revision.ts`、`src/lib/logo-resource.ts` 复用当前版本同源 PNG 读取，在最后一个使用者离开后释放，重新挂载要求 HTTP 重验证。 `server.mjs` 对带 `v` 的图标请求校验当前版本，签名验证、可展示 allowlist、隐私及既有无版本路径沿用原机制。 |
| 通知和覆盖 | `src/components/Settings.svelte` 增加通知读取的加载、失败和重试状态。 `tests/` 补窗口边界、Logo 请求共享、版本切换、PNG 限制和适配既有行为断言。 |
| 资产和收据 | `public/index.html`、`public/build.json`、`public/assets/app-v4.11.28.{js,css}` 为 Node 24 验证过的产物。 `SOURCE-SHA256SUMS` 更新受 Git 跟踪的变化。 |

## 测试方法

在 Debian WSL 和 Playwright 1.65.2 上使用 Chromium、Firefox、WebKit。四视口为桌面 1440×900、平板 768×1024、手机 390×844 和横屏 844×390。平板和手机启用触控，功能场景另注入键盘。性能环境开启减少动效，桌面使用亮色，其他三个视口使用暗色。日志功能测试请求独立容器里的真实合成库，包含筛选、耗时排序、深滚、详情开关、分页和全部展开。

为隔离 DOM 成本，性能采样从真实合成库预取 50/100/200/500 行各一份完整的 `POST /api/query` 响应，由 Playwright 原样回放给 A 与 B。每视口每引擎每档进行两次预热并舍弃，随后 A/B 与 B/A 交替采样。DOM 值为 `PerformanceResourceTiming.responseEnd` 至首个视口内渲染项可查且查询加载提示消失，包含浏览器数据解码、渲染、布局及轮询。A、B 使用同一条件。P50 用中位数，P95 用 nearest-rank。夹具 HTTP 时间不代表后端查询性能，也不与 EM-2 的整页 DOM 测量直接合并。测试只使用合成日志。

## 实测结果

EM-3 源码 checkpoint 为 f4f4149ebd767409c8bf50013a57f5136e37b758，tree 为 7e6f78f0310dc786722e83f909fad3ba3a6f9e38。
三浏览器功能矩阵通过 12/12 组，形成 960 组成对 DOM 样本。普通档位超过 +10% 的组合 0 个，500 行未达到改善 30% 的组合 0 个。
500 行 DOM P95 改善 86.0% 至 94.8%。

### 三浏览器与代表性视口

| 浏览器 | 版本 | 桌面 | 平板 | 手机 | 横屏 |
|---|---|---|---|---|---|
| chromium | 159.0.8154.6 | PASS | PASS | PASS | PASS |
| firefox | 159.0 | PASS | PASS | PASS | PASS |
| webkit | 27.2 | PASS | PASS | PASS | PASS |

### 前端性能 A/B

| 浏览器 | 视口 | 行数 | 样本对 | EM-2 P50 / P95 ms | EM-3 P50 / P95 ms | P95 变化 | 门槛 |
|---|---|---:|---:|---:|---:|---:|---|
| chromium | desktop | 50 | 20 | 30.30 / 63.10 | 9.10 / 21.20 | -66.4% | PASS |
| chromium | desktop | 100 | 20 | 40.20 / 56.10 | 7.85 / 12.90 | -77.0% | PASS |
| chromium | desktop | 200 | 20 | 79.40 / 93.40 | 8.55 / 10.30 | -89.0% | PASS |
| chromium | desktop | 500 | 20 | 186.05 / 262.50 | 11.90 / 18.60 | -92.9% | PASS |
| chromium | tablet | 50 | 20 | 24.55 / 30.40 | 5.40 / 7.20 | -76.3% | PASS |
| chromium | tablet | 100 | 20 | 42.95 / 47.50 | 6.35 / 9.80 | -79.4% | PASS |
| chromium | tablet | 200 | 20 | 80.85 / 112.60 | 7.25 / 8.70 | -92.3% | PASS |
| chromium | tablet | 500 | 20 | 183.90 / 270.50 | 12.70 / 20.00 | -92.6% | PASS |
| chromium | phone | 50 | 20 | 25.60 / 37.30 | 5.85 / 9.70 | -74.0% | PASS |
| chromium | phone | 100 | 20 | 55.40 / 73.00 | 7.00 / 10.40 | -85.8% | PASS |
| chromium | phone | 200 | 20 | 86.65 / 111.60 | 8.05 / 11.70 | -89.5% | PASS |
| chromium | phone | 500 | 20 | 217.85 / 355.80 | 12.35 / 18.40 | -94.8% | PASS |
| chromium | landscape | 50 | 20 | 24.50 / 34.70 | 5.15 / 6.90 | -80.1% | PASS |
| chromium | landscape | 100 | 20 | 41.05 / 48.00 | 5.85 / 6.80 | -85.8% | PASS |
| chromium | landscape | 200 | 20 | 75.65 / 81.40 | 6.10 / 11.30 | -86.1% | PASS |
| chromium | landscape | 500 | 20 | 240.65 / 303.80 | 13.00 / 25.40 | -91.6% | PASS |
| firefox | desktop | 50 | 20 | 51.00 / 67.00 | 19.00 / 26.00 | -61.2% | PASS |
| firefox | desktop | 100 | 20 | 59.50 / 83.00 | 18.50 / 26.00 | -68.7% | PASS |
| firefox | desktop | 200 | 20 | 96.00 / 134.00 | 21.00 / 26.00 | -80.6% | PASS |
| firefox | desktop | 500 | 20 | 303.50 / 392.00 | 32.00 / 46.00 | -88.3% | PASS |
| firefox | tablet | 50 | 20 | 50.50 / 65.00 | 18.00 / 36.00 | -44.6% | PASS |
| firefox | tablet | 100 | 20 | 66.00 / 98.00 | 16.50 / 27.00 | -72.5% | PASS |
| firefox | tablet | 200 | 20 | 105.50 / 171.00 | 22.00 / 26.00 | -84.8% | PASS |
| firefox | tablet | 500 | 20 | 263.50 / 379.00 | 33.00 / 41.00 | -89.2% | PASS |
| firefox | phone | 50 | 20 | 49.50 / 64.00 | 17.00 / 36.00 | -43.8% | PASS |
| firefox | phone | 100 | 20 | 59.00 / 111.00 | 17.00 / 21.00 | -81.1% | PASS |
| firefox | phone | 200 | 20 | 96.00 / 175.00 | 19.50 / 28.00 | -84.0% | PASS |
| firefox | phone | 500 | 20 | 283.00 / 349.00 | 29.50 / 49.00 | -86.0% | PASS |
| firefox | landscape | 50 | 20 | 43.50 / 67.00 | 14.00 / 24.00 | -64.2% | PASS |
| firefox | landscape | 100 | 20 | 57.50 / 79.00 | 15.50 / 23.00 | -70.9% | PASS |
| firefox | landscape | 200 | 20 | 97.00 / 125.00 | 16.00 / 23.00 | -81.6% | PASS |
| firefox | landscape | 500 | 20 | 270.00 / 341.00 | 32.00 / 46.00 | -86.5% | PASS |
| webkit | desktop | 50 | 20 | 30.00 / 38.00 | 9.50 / 25.00 | -34.2% | PASS |
| webkit | desktop | 100 | 20 | 58.50 / 81.00 | 10.00 / 23.00 | -71.6% | PASS |
| webkit | desktop | 200 | 20 | 64.00 / 73.00 | 10.00 / 23.00 | -68.5% | PASS |
| webkit | desktop | 500 | 20 | 155.00 / 192.00 | 11.00 / 21.00 | -89.1% | PASS |
| webkit | tablet | 50 | 20 | 20.50 / 37.00 | 7.00 / 8.00 | -78.4% | PASS |
| webkit | tablet | 100 | 20 | 47.00 / 79.00 | 8.00 / 24.00 | -69.6% | PASS |
| webkit | tablet | 200 | 20 | 76.50 / 108.00 | 10.50 / 23.00 | -78.7% | PASS |
| webkit | tablet | 500 | 20 | 156.50 / 168.00 | 10.00 / 13.00 | -92.3% | PASS |
| webkit | phone | 50 | 20 | 24.50 / 34.00 | 7.00 / 19.00 | -44.1% | PASS |
| webkit | phone | 100 | 20 | 43.50 / 62.00 | 7.00 / 11.00 | -82.3% | PASS |
| webkit | phone | 200 | 20 | 84.50 / 116.00 | 9.50 / 22.00 | -81.0% | PASS |
| webkit | phone | 500 | 20 | 148.50 / 182.00 | 8.00 / 12.00 | -93.4% | PASS |
| webkit | landscape | 50 | 20 | 23.50 / 38.00 | 6.00 / 7.00 | -81.6% | PASS |
| webkit | landscape | 100 | 20 | 36.00 / 61.00 | 6.00 / 23.00 | -62.3% | PASS |
| webkit | landscape | 200 | 20 | 61.50 / 72.00 | 7.00 / 9.00 | -87.5% | PASS |
| webkit | landscape | 500 | 20 | 158.00 / 170.00 | 8.50 / 11.00 | -93.5% | PASS |

### 通知、图表和 Logo

- chromium 通知直达在冻结版复现空值异常，EM-3 延迟、失败及重试结果为 PASS。
- firefox 通知直达在冻结版复现空值异常，EM-3 延迟、失败及重试结果为 PASS。
- webkit 通知直达在冻结版复现空值异常，EM-3 延迟、失败及重试结果为 PASS。
- chromium 补充场景为 Logo 去重 PASS、隐私抑制 PASS、趋势延迟挂载和定位 PASS、跨布局滚动定位 PASS。
- firefox 补充场景为 Logo 去重 PASS、隐私抑制 PASS、趋势延迟挂载和定位 PASS、跨布局滚动定位 PASS。
- webkit 补充场景为 Logo 去重 PASS、隐私抑制 PASS、趋势延迟挂载和定位 PASS、跨布局滚动定位 PASS。

### Node 与源码校验

Node 24.19.0 执行 npm ci、npm run check、npm test 及 release asset 校验。最终测试摘要为 pass 352，fail 0，skipped 1。已跳过的用例为原有的真实 DQI 候选 opt-in 场景。

### 未通过项目与遗留风险

- 首次 Firefox 横屏功能测量在深滚后点击下一页时超时。复测等分页控件进入可点击位置再执行，未改变浏览器、容器或性能计时口径。原始回执由机器证据里的 SHA256 标识。
- 本轮采样通过所列功能和性能阈值。
- 本轮是可见日志 DOM 对照。EM-2 WebKit 整页 100 行 P95 +16.9% 继续保留，EM-3 联合容器及真实终端尚待 EM-4 精确制品复验。
- 合成数据覆盖当前窗、分页、排序及异常详情。大规模 DQI 图标集合、低内存实体手机及真实 NAS 上 EM-3 的 CPU、峰值内存和 I/O 压力尚待验证。
- AMD64 和 ARM64 的联合容器验收与现有 PR 的原生构建检查分别记录。当前本地浏览器结论来自 AMD64 对照环境。

原始成对样本 SHA256 为 ae483a5908a83859495e870dc521b00cf5108e548801f187b3438672022c507e。 [机器可读汇总](em3-evidence.json)

## EM-4 联合候选验收建议

- 将 PR 的源码、构建树、AMD64/ARM64 Manifest、Index、SBOM/Provenance 和检测回执冻结为一个明确候选。用精确候选容器复跑已记录的浏览器和 DQI 回归，并对新增的图标版本约束核对匹配、多版本切换和下载失败。
- 在独占主机复测本报告里超阈值的组合，保留相同响应大小、计时定义、成对采样及全部原始样本。另做真实 HTTP 与 Worker 队列测量，持续区分浏览器回归和后端波动。
- 在隔离 QNAP 上复用 SHA256 核验的冷备和原 J2 镜像。用同一份冷备副本验证 EM-4 的真实数据查询、资源峰值、停止重启和 J2 回滚。生产容器继续由操作者通过单独授权管理。
