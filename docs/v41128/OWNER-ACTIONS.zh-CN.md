# v4.11.28 所有者待办（Publisher Channel v1 / Lige Candidate R3）

本包仍是验收候选，不是生产发布。以下操作尚未替所有者执行；不得把本文件当作已完成签名、真实 Release 或 QNAP 部署的证明。

1. **DQI 远端基线已核实，但真实发布状态仍待核实。** 截至 2026-11-20，私有仓库 `wstxwd007/dns-query-intelligence` 的 `main` 基线为 `8043fd5c11b881b2c3002c64a39276f6f532f5be`；PR #14 `feat(dqi): add Lige remote icon import and release validation` 已合并。`docs/PUBLISHER-CHANNEL-v1.zh-CN.md` 与 `.github/workflows/dqi-unified-full-release.yml` 已包含 Publisher Channel v1 和 Lige 发布门禁。不要把旧 R1 补丁重复应用到 main，也不要执行旧的 `git apply` 覆盖流程。当前文件审计只证明源码和工作流存在；不能据此推断 Environment Secret/Variables 已配置、正式 Release 已成功签名或 QNAP 已同步。
2. **在受控机器生成正式 Ed25519 密钥。** 按 DQI 仓库协议，在仓库目录以外使用 Node 24 运行：

   ```powershell
   node tools/generate-publisher-keypair.mjs "$HOME\Documents\dqi-publisher-keys"
   ```

   私钥 `dqi-publisher-private.pem` 只进入 GitHub Actions Environment `publisher` 的 Secret `DQI_PUBLISHER_PRIVATE_KEY_PEM`，绝不进入源码包、容器镜像、GitHub 仓库或 QNAP。公钥 `dqi-publisher-public.pem` 作为 Environment Variable `DQI_PUBLISHER_PUBLIC_KEY_PEM`，Key ID 作为 `DQI_PUBLISHER_KEY_ID`。建议 Key ID `dqi-owner-2026-01`。私钥需要离线备份；不要使用测试中临时生成的密钥。
3. **核对并启用 Publisher Environment。** 工作流要求 GitHub Environment 名为 `publisher`，配置上述一个 Secret 和两个 Variables；`main` 应启用分支保护，Environment 仅允许 `main` 部署。不要设置会阻塞每日 schedule 的人工审批。工作流先独立审核确切 ZIP，再在隔离的 `sign-channel` job 使用私钥签名，执行本地验签，上传固定 prerelease `dqi-publisher-channel`，并重新下载逐字节比较。首次发布序号为 1；后续必须验签旧指针并单调递增，不能因内容回滚而重置。
4. **遵循 Channel v1 的有效期和命令。** 固定发布指针资产为 `dqi-publisher-channel.json`，格式 `dqi-publisher-channel-v1`；签名 scope 固定为 `display`、`icons`，`candidate_only=true`，Guardian 和 risk 授权必须为 false。当前工作流使用 `node tools/sign-unified.mjs --index ... --asset ... --private-key ... --key-id ... --output ... --expires-in-hours 72 [--previous ...]`，默认签名有效期 72 小时；协议上限 7 天。**不要使用旧的 positional CLI，也不要使用旧文档中的 366 天有效期。**
5. **Lige 图标仅限私有展示。** 当前 allowlist 映射包含 `kuaishou -> kuaishou`、`tencent-video -> tengxunshipin`。DQI 工作流从固定仓库/commit 获取 Lige 索引和图像，记录索引与素材 SHA-256，并由 `private_icon_gate` 复核 App ID 与 icon key。Lige 声明 `NOASSERTION; attribution-required; private-use-only`，不代表获得再分发授权；公共分发必须排除这些素材。不能将其描述为官方 Logo 或品牌背书。
6. **只将公钥信任锚交给 QNAP。** 完整备份并在隔离容器验收后，才考虑将公钥 JSON 安装为 `/data/dqi-publisher-trust.json`（权限 0600）。格式如下，`public_key` 必须是正式公钥 PEM 的完整文本：

   ```json
   {"format":"dqi-publisher-trust-v1","minimum_sequence":1,"keys":[{"id":"dqi-owner-2026-01","public_key":"-----BEGIN PUBLIC KEY-----\n真实公钥内容\n-----END PUBLIC KEY-----\n"}]}
   ```

   私钥不进入 QNAP。`minimum_sequence` 不得在正常更新中降低；保留 `/data/dqi-unified/channel-accepted.json`。v1 不支持直接更换 Key ID 的自动密钥轮换，轮换需单独迁移。
7. **完成 Node 24、Docker 与真实 QNAP 验收。** 当前候选源代码修改后必须重新构建 `public/`，不可复用旧 build assets。依次完成 Node 24 `npm ci`、`npm run check`、`npm test`、`npm run verify:release`，再进行 Docker x64/arm64（Alpine musl）构建、隔离 QNAP `/data` 原位保留、启动/升级/失败回滚、采集、Telegram、资源占用和三查询约束验证。现场只读确认 `/healthz` 或状态 API 的 `buildRevision` 与新构建身份一致。上述未完成前不得部署到生产。

**安全边界：** Publisher Channel v1 仅授权 `display` 和 `icons`。签名证明发布者授权指针，不证明分类准确、图标权利已获许可，也不授予 Guardian 或自动风险评分权限。DNS 核心和 App Catalog 仍是候选只读证据；不得通过改 `signed`、公钥或 scope 来开启安全功能。
