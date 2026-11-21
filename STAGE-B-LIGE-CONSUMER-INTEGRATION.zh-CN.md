# Stage B：DQI Publisher Channel v1 / Lige 消费端兼容修正

- 日期：2026-11-20
- UI 版本：v4.11.28（Candidate R3）
- DQI 远端基线：`main` = `8043fd5c11b881b2c3002c64a39276f6f532f5be`
- DQI PR：#14 `feat(dqi): add Lige remote icon import and release validation`，已合并
- DQI Publisher Channel 文档 blob：`2f2032026a4124780ee2db522bd36f9583fcb0a8`
- DQI Unified Full workflow blob：`021eb2950992ea2c97bc2dafbcdbc7b98ddb6d13`

## 发现的问题

DQI `main` 的 Lige 导入链已在 `dqi/lige_icon_import.py`、`dqi/locked_brand_icons.py`、`dqi/private_icon_gate.py` 和 daily release workflow 中实现；但 UI 候选源码的 `dqi-unified-source.mjs` 图标来源/许可白名单没有 `lige47/lige_icon`，也没有验证 Lige provenance 与 App Catalog `app_id` / `icon_key` 的映射。因而发布端成功产出 Lige 图标并不意味着该 UI 消费端能接受它。

## 修正范围

1. 增加 Lige 固定来源与许可/图标类型组合：
   - repository：`lige47/lige_icon`
   - license：`NOASSERTION; attribution-required; private-use-only`
   - kind：`brand-mark-third-party-trademark`
2. 消费端复核 DQI `main` 产生的 Lige provenance：`catalog`、`key`、review flags、rights/attribution 文本、索引 URL、索引 commit 与 SHA-256、上游 commit 与 SHA-256、路径、文件名、映射 ID 和固定 raw URL。
3. Lige provenance 无论当前是否配置 Owner Publisher Key 都必须校验，不能因“未认证候选”而跳过来源/权利边界检查。
4. `dqi-app-catalog-reader.mjs` 增加只读 `getApp(appId)`，由 SQLite 查询实际 App Catalog，确认 `app_id` 存在且 `icon_key` 与图标键完全一致。
5. 更新 Publisher Channel 消费端说明和 Owner Actions，废止旧的 366 天签名指令，改为 Channel v1 的固定 Tag、72 小时工作流有效期、7 天协议上限和 GitHub Environment Secret/Variables 流程。

## 定向测试

新增 `tests/dqi-lige-private-icons.test.mjs`，覆盖：

- 合法 Lige 私有展示图标与 App Catalog 精确映射可通过；
- `app_id` / `icon_key` 不匹配拒绝；
- 不允许把 `redistribution_reviewed` 提升为 true；
- 上游 URL 必须绑定固定仓库、commit 与路径；
- 索引 commit 必须是完整 40 位 SHA。

Node 22.16.0 当前环境执行的定向回归：

- Lige 新测试：5/5 PASS
- Lige + OAF + Publisher Channel v1 + Unified Full R5/R7 相关测试合计：18/18 PASS
- 修改的三个 JavaScript 文件 `node --check`：PASS

上述只是 Node 22 定向测试，不替代项目要求的 Node 24 全量验收。

## 构建身份与未通过门禁

本次修改后的源码指纹为 `r41128-8359d9d8bfc8`。原 `public/` 资产仍属于 Stage A 的 `r41128-831bc5078127`，所以 `node release-assets.mjs` 正确地以“public 与实际源码指纹不一致”失败。不得手工改写 `public/build.json` 或把旧 bundle 冒充新构建；必须在 Node 24 环境重新执行正式 Vite build 和 release verification。

仍未完成：Node 24 `npm ci`、`npm run check`、全量 `npm test`、新 build / `verify:release`、Chromium 六主题/多视口、Docker x64/arm64、QNAP 隔离部署、真实 Lige 上游下载、真实 Publisher Channel 签名与 Release 回读。GitHub main 和工作流只读核对，不曾推送、创建分支或触发发布。

## 权利和安全边界

Lige 上游来源/应用映射经过结构性审查，不等于图像权利已独立确认。Lige 图标仍为 private-use-only、attribution-required，不允许由此推导公开再分发授权或官方品牌背书。Publisher Channel scope 仍仅为 `display` / `icons`；Guardian、风险评分、DNS 核心生产判定均未开放。
