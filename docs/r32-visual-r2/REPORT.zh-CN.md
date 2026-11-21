# DNS Query UI R3.2 Visual R2 — 针对 PC 无明显变化的可见视觉修正

## 根因
R1 只有局部响应式断点和微弱 CSS 样式变动，未改变 Dashboard、设备行为列表和设置页的显著视觉呈现。用户当前截图采用浅色主题，之前确认的深蓝效果图采用暗色主题，因此 R1 即使已构建，1440px PC 页面看起来仍与上一版相近。镜像标签本身不能证明浏览器已经加载最新的 CSS/JS。

## 修改范围
- `src/design-system.css`：基于 R1 原始全局样式做可见的视觉调整：画像六分区在深浅主题下均使用高对比深蓝/紫/青/金/玫瑰色块；选中高亮和hover状态；页面标题、面板、健康概况、仪表盘核心指标、行为列表、日志表格、设置面板的间距/视觉层级和色彩；系统深色主题采用统一深蓝面板和渐变背景。
- `tests/r32-visual-r2.test.mjs`：新增主题、图形分区和共用面板静态回归。
- 没有修改 DNS 业务、API、统计、Worker、DuckDB、Parquet、SQLite Schema 4111、儿童守护或 DQI 分类数据。
- 不更改用户已保存的明亮/暗色/随系统主题偏好。**要看到确认过的深蓝色整站风格，须从页面右上角主题按钮切换到“暗色”。** 无论系统采用哪种主题，六分区都已采用明显的高对比色块。

## 测试
- 浏览器 CSS 结构夹具：320/360/390/600/768/1024/1280/1440/1920px × 明亮/暗色，**18/18 PASS**，没有页面横向溢出，六分区背景和字体颜色正常。**不是实际 Svelte/API 真机验收。**
- Node 原生局部回归：**9/9 PASS**。
- `tinycss2` CSS 语法解析：PASS。
- `sh -n tools/qnap-dns-r32.sh`：PASS。
- Node 24 的 `npm ci` / Svelte 全量构建及 release assets：**NOT TESTED**，当前容器只有 Node 22 并且缺少可用的包依赖。NAS 的 Docker 构建必须执行此门禁。
- QNAP 生产、实网数据与三端真机：**NOT TESTED**。

## QNAP 构建与安全验收
本包不携带旧 `public/`，生产前端必须由双阶段 Dockerfile 在 Node 24 中重新编译。只构建镜像，不会替换容器。

```sh
cd /share/Public
unzip -oq dns-query-ui-4.11.27-r32-visual-r2-source.zip
cd dns-query-ui-4.11.27-r32-visual-r2-source
sha256sum -c SOURCE-SHA256SUMS
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_IMAGE=dns-query-ui:4.11.27-r32-visual-r2-candidate
sh tools/qnap-dns-r32.sh build
```

构建成功后，先查看目标镜像 label `org.opencontainers.image.revision`，再按原 Container Station / Compose 部署方式保留同一个 `/data`、网络、IP、环境变量、凭据、旧镜像和回滚入口，仅替换镜像；不得先删数据库/重建快照。升级后执行：

```sh
docker inspect -f '{{.Config.Image}}' dns-query-ui
docker exec dns-query-ui node -e 'fetch("http://127.0.0.1:"+(process.env.PORT||80)+"/healthz").then(r=>r.json()).then(console.log)'
docker exec -w /app dns-query-ui node release-assets.mjs
docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$R32_IMAGE"
```

核对 `healthz.buildRevision` 和镜像 label 与预期一致，再在 PC 浏览器用 Ctrl+F5 强制刷新页面并切换暗色主题。若仍显示旧外观，应该排查实际 public 资产、浏览器缓存/代理缓存，而不是再次猜测 CSS 是否生效。

**验收边界：** 这是全局视觉 R2 的 CSS 级可见修正，不是重做所有页面的信息架构；设置页保留表单布局，Logs 保留表格。不应声称达到参考效果图 1:1，也不能在没有 QNAP Node24 构建的情况下称为可直接发布的稳定版本。
