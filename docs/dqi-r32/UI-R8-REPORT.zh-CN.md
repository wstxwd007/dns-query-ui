# DNS Query UI v4.11.27 · R3.2 UI-R8 开发与验收报告

日期：2026-11-04  
基线：用户上传并校验通过的 Dashboard R7 完整源码 ZIP。  
性质：**五类界面的真实源码候选版**，不是预览图交付；尚不是 QNAP 生产验收版。

## 本轮实际完成

1. **DNS 运行总览（PC / 手机）**：保留 R7 的状态、四指标、统计趋势、三套热点排行和完整日志入口；将页面标题改为单行布局，运行状态、四个核心指标和请求结果分布压缩为同一模块，分布条改为紧凑横排，仍按原统计窗口使用 API 的实际数值。
2. **设备行为**：六类状态筛选（稳定、需观察、异常、高偏移、学习中、儿童守护）改为紧凑有色状态卡；保留可解释覆盖率、搜索、列表、详情跳转及时间范围切换。
3. **设备详情**：保留服务、基础设施、历史比较、新域名、异常判断、日志和候选归属证据；PC 画像与实际服务证据按条件双列展示；新增独立的儿童守护入口和真实守护摘要，保留原“异常”页面内完整判断证据与日志跳转。
4. **系统维护**：压缩健康状态、最近 15 分钟诊断指标和异常事件列表，保持原实时/历史分类、告警阈值、状态等级和统计排除入口。
5. **视觉与响应式**：统一圆角、边框、深蓝色层级、状态色以及响应式间距。兼容 PC/平板/手机，**不强制深色**，原明亮主题仍可用。

## 实际修改文件

- `src/main.ts`：引入最后加载的 `unified-r8.css`。
- `src/unified-r8.css`：集中维护 R8 页面级、响应式和主题样式。
- `src/components/DashboardPulse.svelte`：分布条横向汇总值，保留点击钻取和准确的分母。
- `src/components/Behavior.svelte`：状态图标及独立儿童守护详情入口；保留各项原有交互和证据。
- `tests/r32-unified-preview-r8.test.mjs`：本轮 5 项守护回归测试。
- `docs/dqi-r32/UI-R8-REPORT.zh-CN.md`：本报告。

## 数据/API/部署兼容性

- 后端 `.mjs`、REST API、Technitium Log Exporter、DuckDB、Parquet、SQLite **Schema 4111** 均未修改。
- 严格保留 **实际解析 = 总查询 − 策略拦截**；DNS 请求不等于应用时长，基础设施不充当网站访问。
- 原 DQI 候选归属、本机学习、服务图标、行为评分、儿童守护规则和缓存均保留，未将效果图数字写死。
- 与 R7 一样由 Dockerfile 的 **Node 24** 构建阶段生成最新 `public/`；源码包不包含 `public/` 旧资产。
- 不需要重建统计快照，不需要迁移数据库；当前 QNAP 生产环境未连接、未触碰。

## 本地可验证结果

- R8 新增与 R7/R6/UX-R3/画像/R4/响应式定向测试：**35/35 PASS**（Node 22 `--experimental-strip-types`，不是 Node 24 全工程测试）。
- Chromium 加载工程已有 CSS + R8 CSS 的独立静态夹具：Dashboard、Behavior、Maintenance，九个视口 × 深浅两主题 = **54/54 组无水平溢出**（夹具不是实际 Svelte 渲染）。
- QNAP 构建脚本 `sh -n tools/qnap-dns-r32.sh`：**PASS**。
- 源码指纹：`r32-65caeebd4868`。
- **Node 24 `npm ci`、`npm run build`、`npm test`、`npm run verify:release`：NOT TESTED**；当前环境只有 Node 22，依赖安装超时。
- **QNAP Docker 构建、DuckDB 原生验证、生产页面实测：NOT TESTED**。

## QNAP 仅构建（不会替换生产容器）

```sh
cd /share/Public
unzip -oq dns-query-ui-4.11.27-r32-ui-r8-source.zip
cd dns-query-ui-4.11.27-r32-ui-r8-source
sha256sum -c SOURCE-SHA256SUMS
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_IMAGE=dns-query-ui:4.11.27-r32-ui-r8-candidate
sh tools/qnap-dns-r32.sh build
```

构建完成需要同时核对镜像 `org.opencontainers.image.revision=r32-65caeebd4868`、构建的 `public/build.json` 与 `IMAGE_DUCKDB_NATIVE=PASS`。**仅构建不要运行 upgrade**。后续升级须按当前容器已有网络、环境、挂载与编排方式备份并保留旧镜像；未经 QNAP 真实验证不要替换生产环境。

## 遗留风险

- 真实组件样式层叠、Web 字体和 QNAP 实机触摸表现尚需在 Node 24 正式构建后的浏览器验证；CSS 静态夹具不能代替生产页面。
- 设备详情新增儿童守护页签仍要通过实际有/无启用设备验证数据显示和返回滚动焦点。
- 当前样式贴近预览图的布局与色系，但不应将 AI 设计效果图理解为可以逐像素复制的真实组件。
