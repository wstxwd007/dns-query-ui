# Stage A：v4.11.28 候选基线冻结记录

- 冻结日期：2026-11-20
- 基线目录：`source-icon-display-fix-r1-build-20261110-r2`
- 产品版本：`v4.11.28`
- 候选身份：`v4.11.28-candidate`
- UI 构建身份：`r41128-831bc5078127`
- 原始上传 ZIP SHA-256：`33fd93d589bf7e0ab4f77923d908b801bf2b7d44e6157f4c3f565d9905710824`

## 本阶段处理

1. 在隔离副本中重建 `SOURCE-SHA256SUMS`，覆盖除清单自身外的全部普通文件。
2. 修复原清单的 11 条摘要不匹配，并补入原清单遗漏的 `tests/dqi-oaf-private-icons-r6.test.mjs`。
3. 不修改应用运行代码、数据库结构、API、生产构建资产、DQI 远端仓库或 NAS。
4. 保留 `public/` 原有构建产物；其内部 `public/build.json` 的三项资产摘要与当前文件一致，构建身份仍为 `r41128-831bc5078127`。

## 冻结结果

- ZIP 内普通文件数（不含清单）：537
- `SOURCE-SHA256SUMS` 记录数：537
- 清单摘要匹配：537/537 PASS
- 清单覆盖：全部普通文件，PASS
- `public/build.json` 资产摘要：3/3 PASS
- UI 构建指纹：`r41128-831bc5078127`，与原包身份一致

## 尚未通过的门禁

- 本环境 Node 为 22.16.0；项目要求 Node >=24。Node 24 下的 `npm ci`、`npm run check`、完整 `npm test` 尚未执行。
- 尚未进行 Chromium 六主题/多视口验收、Docker x64/arm64 构建或 QNAP 隔离部署验收。
- 尚未用 NAS 只读健康接口确认运行实例的 `buildRevision` 是否等于 `r41128-831bc5078127`；因此本记录只冻结“用户上传的恢复候选包”，不声称它已被证明等同于 NAS 当前运行源码。
- `docs/v41128/OWNER-ACTIONS.zh-CN.md` 仍有旧签名命令和 366 天有效期文字，与 DQI Publisher Channel v1 当前协议门禁不一致；应在发布流程校订阶段更新，不能照旧命令执行正式签名。
- DQI 正式 Release、Publisher Channel 真实签名发布、Lige 远端下载与 NAS 同步仍未验收。

## 后续建议

进入 Stage B 前，先确认 NAS 只读 `buildRevision`。之后以 DQI GitHub `main` 当前基线为准推进 Publisher Channel v1 / Lige 集成，不重复应用已合并的 PR #14 补丁。所有构建、测试和部署继续在隔离副本执行。
