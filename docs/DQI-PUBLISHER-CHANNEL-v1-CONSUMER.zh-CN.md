# DNS Query UI v4.11.28 — DQI Publisher Channel v1 消费端（Candidate R3）

## 原因与适配范围

旧消费端通过 `releases/latest` 获取 ZIP，并把旧式 `publisher-signature.json` 作为内嵌签名检验；GitHub 现在发布的 v1 协议使用独立 `dqi-publisher-channel` prerelease、`dqi-publisher-channel.json`，与旧逻辑不兼容。

本版把统一库的默认在线来源改为 `releases/tags/dqi-publisher-channel`，在下载之前完成固定仓库、Owner 固定公钥、Ed25519、序号、时间窗口和授权范围检验；随后按签名 Tag 下载不可变 ZIP+Index，校验字节 SHA-256，再执行现有 Unified Full、SQLite、Logo、来源许可完整性检查。

Candidate R3 补齐 DQI `main` 已加入的 Lige 私有图标来源：消费端验证固定仓库 `lige47/lige_icon`、`ligeicon.json` 索引身份、完整 Git commit、源文件 SHA-256、路径、署名/权利状态，以及 `app_id` 与 DNS App Catalog `icon_key` 的一一对应。Lige 图标仅作为私有展示素材；`NOASSERTION; attribution-required; private-use-only` 不表示取得再分发许可，也不表示官方品牌背书。缺少或篡改上述 provenance 时必须拒绝整个 Unified Full 候选包。

**没有修改** Technitium ingest、DuckDB、Parquet、SQLite Schema 4111、实际解析量 `total - blocked`、Guardian 规则、自动风险评分、设备备注或其他 DQI 旧版候选入口。没有访问线上 QNAP、没有提交 GitHub，也没有替用户保存生产私钥。

## 服务端固定配置

- 保持现有 `DQI_GITHUB_EVIDENCE_PREVIEW=1` 启用条件和 `/data/dqi-github.token` GitHub 只读 PAT（私有仓库所需）。浏览器不接触 PAT。
- 预先在 QNAP 已挂载的容器 `/data` 中放置 `/data/dqi-publisher-trust.json`，这是 **公钥信任锚**，不是私钥。
- 信任锚 JSON：

```json
{
  "format": "dqi-publisher-trust-v1",
  "minimum_sequence": 1,
  "keys": [
    {
      "id": "dqi-owner-2026-01",
      "public_key": "这里填入你本地 dqi-publisher-public.pem 的完整 PEM 文本，用 JSON 转义换行"
    }
  ]
}
```

不要手工猜测 PEM 换行，可在 **Windows PowerShell** 本地生成文件：

```powershell
$pub = Get-Content -Raw -Encoding utf8 "$HOME\Documents\dqi-publisher-keys\dqi-publisher-public.pem"
$trust = [ordered]@{
  format = 'dqi-publisher-trust-v1'
  minimum_sequence = 1
  keys = @([ordered]@{id='dqi-owner-2026-01'; public_key=$pub})
}
$json = $trust | ConvertTo-Json -Depth 5
$out = "$HOME\Downloads\dqi-publisher-trust.json"
[System.IO.File]::WriteAllText($out, $json, (New-Object System.Text.UTF8Encoding($false)))
```

将 **公钥 JSON** 安装到容器真实 `/data` 挂载中；先通过 `docker inspect dns-query-ui` 核对 `/data` 对应的宿主卷。私钥严禁复制到 QNAP。升级前备份 `/data/dqi-unified/`、信任文件及原镜像。`minimum_sequence` 不应在正常更新中下调；首次从序号 1 开始，未来若已有已接受的序号，必须保留 `/data/dqi-unified/channel-accepted.json`。

## 在线协议

1. 检查本地信任锚存在、格式合法、Ed25519 Key ID 合法。
2. 使用固定 GitHub 私有仓库 API 读取固定 prerelease Tag 的 JSON；先验签、检查时间、Scope `['display','icons']`、`candidate_only=true`、Guardian/risk 均 false。
3. 使用签名中的内容 Tag 查询不可变 Release；校验 Index 原始字节 SHA-256、ZIP 大小和 SHA-256、统一身份一致；不会把 PAT 发送至 Github CDN。
4. 严格解压到 `/data/dqi-unified/.staging-*`；已有的双 SQLite/Logo 语义验证保持。
5. 把签名指针和 Index 作为**本地元数据**一起放在 `full` 目录，不往 ZIP 注入签名；只有验证后才将 staging 切换为 `full`，保留 `.previous-full`。
6. 在根目录保存最高接受序号及指针文件 SHA-256 (`channel-accepted.json`)。相同序号允许完全相同指针幂等校验，序号降低或相同序号出现不同指针必须拒绝。
7. 内容 Tag 未变化、序号递增时只复制本地已验签数据并更新指针元数据，不重复下载 ZIP。重启时复验已存指针、Index、数据库和本地接受记录；签名过期的**已验收离线缓存**可继续作为旧数据展示，过期的**远端指针**不能新接受。
8. 失败时保留当前有效库，按既有定时器退避重试；仅更新展示与图标，不授权 Guardian、风险评分。

## 对外状态和验证（部署后只读）

- `GET /api/dqi/unified/status`：`distribution=publisher-channel-v1`、`acceptedSequence`、`current.publisher.authenticated`、`keyId`、`sequence`、`expiresAt`、`expired`，以及原有 `loaded`、`current`、`lastAttempt`、`lastOnlineSuccess`。
- `GET /api/dqi/unified/remote-check`：返回远端 `publisher.sequence` 和 `pointerRefreshNeeded`；不返回原文指针、公钥、私钥或 PAT。
- `POST /api/dqi/unified/sync`：继续沿用原局域网同源 / 管理认证、CSRF 与 60 秒节流限制。

```sh
# 不修改生产内容的只读检查；如应用有管理 Basic 认证，需按既有机制认证。
docker exec dns-query-ui node -e 'fetch("http://127.0.0.1/api/dqi/unified/status").then(async r=>{console.log(r.status);console.log(JSON.stringify(await r.json(),null,2))}).catch(console.error)'
```

**验收门槛**：`loaded=true`、`current.publisher.authenticated=true`、`current.publisher.sequence>=1`、`current.corePreviewVerified=true`；进一步验证数据库未变时只刷新签名、不下载 ZIP，攻击性重放被拒绝，签名过期不能触发新安装。

## 版本与发布限制

源码版本仍为 v4.11.28，本次标记 **Candidate R3（Publisher Channel v1 + Lige 消费端适配）**。输入为用户已交付的 Candidate R1 源码，不是生产机在线文件的自动镜像。输出包中的 `public/` 为旧构建资产，**不能直接作为生产前端**。当前验证环境只有 Node 22.16.0，项目声明 Node `>=24`。本轮仅运行了针对 Publisher Channel、OAF 和 Lige provenance 的 Node 定向测试；Node 24 的 `npm ci` / `npm run check` / 全量 `npm test` / 正式构建仍未完成，因此不能宣称可直接上线。源代码变更后 `public/` 构建产物需要由 Node 24 重新生成，不能沿用旧资产。

实际生产构建使用源内 Dockerfile 的 Node 24 多阶段构建，它在镜像构建时运行 `npm ci`、`npm run build` 和 `npm run verify:release`，运行阶段还会校验 DuckDB musl 驱动。新镜像必须做 QNAP /data 原位保留、启动/升级/失败回滚的真实验收。无需迁移 SQLite 4111。

## 未包含的功能

- 自动密钥轮换或签名授权 Guardian / 风险评估。
- 反向认证、GitHub API PAT 自动创建、QNAP 容器配置变更。
- 与 QNAP 实际生产数据库的现场基准、真实 Docker 构建及 Chromium 多设备 UI 回归。
