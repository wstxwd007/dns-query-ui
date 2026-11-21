# DNS Query UI v4.11.27 · R3.2 UI-R8-R1 配色一致性修复与验收

日期：2026-11-04

## 根因
R8 原先的 `cohesive-theme.css` 与 `unified-r8.css` 把所有核心指标卡片使用相似的 `--surface-2` 灰蓝底色，分类差异几乎只剩顶部边线。实际页面因此不符合此前深蓝 / 蓝 / 紫 / 绿统一预览稿，尤其「策略拦截」和「DNS 健康率」未拥有独立的紫色、绿色卡片。

## 修复
- 新增 `src/r8-preview-colors.css`，在 `src/main.ts` 最后导入，确保最终主题色覆盖原先无差别的表面色。
- Dashboard：通过现有四个 `UiMetric` 的真实数据 + 点击回调呈现蓝/蓝/紫/绿渐变卡片，增加 SVG 图标；运行状态与请求结果分布继续使用既有 API、分母和日志钻取。
- Behavior：稳定、需观察、异常、高偏移、学习中、儿童守护六种实时过滤器按语义染色；筛选、搜索、状态计算未改动。
- Device Detail：继续沿用已实现的服务归属、儿童守护与诊断展示，只对背景、页签及已有卡片加强一致性。
- Maintenance：健康、观察、告警、严重、样本不足状态分别保留原状态语义，不将所有情况误染为绿。
- 明亮主题和系统自动主题保留，不强制深色。PC 页面去除无必要的 `max-width`，依旧遵守 `app-shell` 的实际可用宽度。

## 修改文件
- `src/main.ts`
- `src/components/Dashboard.svelte`
- `src/components/ui/UiMetric.svelte`
- `src/r8-preview-colors.css`（新增）
- `tests/r32-preview-colors-r8-r1.test.mjs`（新增）
- `docs/dqi-r32/UI-R8-R1-COLOR-FIX.zh-CN.md`（新增）

## 数据与 API 兼容性
后端、REST API、Technitium 采集、DuckDB、Parquet、SQLite Schema 4111、DQI、儿童守护业务规则均无变更。

`actual = total - blocked` 不变，页面不使用静态示例数值作为真实统计。

## 验证结果
- Node 22 `--experimental-strip-types` 前端源码定向回归（R8-R1、R8、R7、R6、R5、R4、R3、响应式与设计守护）：**42/42 PASS**。
- PostCSS 风格的 CSS 解析（tinycss2 顶层规则）：**PASS**。
- `sh -n tools/qnap-dns-r32.sh`：**PASS**。
- Chromium 真实 CSS 夹具：四类页面（Dashboard、Behavior、Device Detail、Maintenance）× 九个宽度（320/360/390/600/768/1024/1366/1440/1920px）× 明暗主题，**72/72 组页面级水平溢出 0**。
- Chromium 已读取最终计算样式：Dashboard 总览边框亮蓝 `rgb(7,154,233)`；总查询卡蓝 `rgb(16,159,247)`；拦截卡紫 `rgb(162,100,237)`；健康卡绿 `rgb(8,200,140)`，并非仅设置尚未生效的 CSS 变量。
- **Node 24 完整 `npm ci` / `npm run build` / `npm test` / Docker 构建 / QNAP 实机页面：NOT TESTED**；当前容器只有 Node 22，未安装前端开发依赖。

**注意**：布局截图采用真实源码 CSS 的独立静态夹具与合成数据，不是完整 Svelte 生产页面；用于检查颜色层叠与不同宽度，而不是验证实际 API 或点击钻取。临时夹具不打包为生产页面。

## QNAP 仅构建
```sh
cd /share/Public
unzip -oq dns-query-ui-4.11.27-r32-ui-r8-r1-source.zip
cd dns-query-ui-4.11.27-r32-ui-r8-r1-source
sha256sum -c SOURCE-SHA256SUMS
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_IMAGE=dns-query-ui:4.11.27-r32-ui-r8-r1-candidate
sh tools/qnap-dns-r32.sh build
```

预期源码修复版本构建指纹：`r32-48836669ce91`。必须同时确认构建脚本输出 `IMAGE_DUCKDB_NATIVE=PASS`；仅构建不会替换生产容器。

## 遗留风险
完整 Svelte 编译以及 QNAP 真实页面颜色、组件交互、缓存刷新仍待本地正式镜像构建后的人工验收。若旧 CSS 缓存持续生效，应验证 `public/build.json` 与浏览器实际加载资产的 revision，并非仅刷新页面标题。
