# R8-R8 · 设备类型、设置帮助、Unified Full 动态图标

## 本轮功能

- 设备类型增加 **监控设备**（IP 摄像头、NVR、DVR），替代需求列表中的“打印机”类别；游戏设备、电视/机顶盒也作为独立分类，老 `iot` 值仍被后端接纳。类型随原客户端备注 IP 写入已有 `app_settings`，SQLite schema 4111 不变。
- 行为列表、设备详情、备注列表共用 `DeviceGlyph` 和 `inferredDeviceType`。显式保存的设备类型优先，备注关键词推断仅用于图标提示，永远不会进入风险评分。
- 行为分析/儿童守护设置的解释文字改为字段标题旁可点击的 `?`，PC 可鼠标悬停、平板触摸、手机点击查看；小屏单列，无输入框下方说明占位。
- Unified Full 图标随同一 Release ZIP 被 SHA-256 校验并保存 `/data/dqi-unified/full/icons/`。服务页优先读取同源 `/api/dqi/unified/icon/<key>.png`，404 时回退旧本地 SVG 或文字标识。只允许经过 Manifest 校验的 PNG，不支持任意外链、HTML、SVG 脚本。
- 首批是 GitHub 仓库中创作的文字标识（包含地图服务），不是官方品牌 Logo。Github 图片版权与许可审核必须独立进行。

## 不变

不修改 API 统计、actual=total-blocked、Behavior 3 次查询、DuckDB/Parquet、SQLite Schema 4111、原 DNS 采集与儿童守护决策。旧不含图标的 R4 统一包仍能加载。

## 生产验收

1. QNAP 构建时确认 Node 24 成功、`public/` 最新、`IMAGE_RUNTIME_IMPORTS=PASS`、`IMAGE_DUCKDB_NATIVE=PASS`，不直接替换正在健康运行的容器。
2. GitHub R5 Release 发布后，在 UI 点击检查新版，再同步。`/api/dqi/unified/status` 的 `current.iconCount` 应为 44。
3. 检查 `/api/dqi/unified/icon/amap.png` HTTP 200 `image/png`；旧版无图标时返回 404 并显示 fallback。
4. 客户端备注类型选择监控设备、保存并在 Behavior 图标处验收。手机 PC 平板验收说明气泡及输入框对齐。
5. 同步失败、PNG 被篡改时旧缓存仍可用；不把候选 App 规则用于儿童守护与评分。
