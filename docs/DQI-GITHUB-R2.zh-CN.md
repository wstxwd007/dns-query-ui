# DNS Query UI v4.11.27 R2：直接接入 GitHub 域名/服务归属数据

## 目的

直接读取 **私有仓库** `wstxwd007/dns-query-intelligence` 的分类数据，增强 DNS Query UI 的 **设备行为 → 服务归属**；**不是**将 DNS Query UI 源码、镜像发布到 GitHub。

真实上游工作流：`.github/workflows/candidate.yml`（手工 workflow_dispatch）→ `dqi-v033-cn-priority-candidate-not-for-production` / `dqi-v033-full-candidate-not-for-production` GitHub Actions Artifact（保存 7 天）→ QNAP 本地 `/data/dqi-github` → 只读 DQI Worker → Behavior Web。

每次 DNS 查询不会去请求 GitHub；每 24 小时检查一次 Artifact，错误时维持本地旧数据或退回现有内置分类。不会将家庭 DNS、客户端 IP、备注、原始日志上传到 GitHub。首次启动在后台尝试同步，不阻塞 HTTP/采集服务。

## 重要限制

- v0.3.3 仓库生成的是 `candidate_only=true`、`signed=false`、`sample_data_only=true` 的 **候选包**，不是正式可信签名发布。这里提供的是**管理员明确同意的本地候选证据预览**，不冒充签名生产库，也不加入风险评分、Guardian、统计排除/实际解析、Dashboard。
- 运行时需 **主动设置 `DQI_GITHUB_EVIDENCE_PREVIEW=1`**，否则完全关闭。可信生产门槛 `DQI_TRUST_NOT_CONFIGURED` 依旧保持未放行。
- 加载器固定只接受 v0.3.3 已批准的两个 classification_id。未来 GitHub 生成不同规则版本时会拒绝自动启用，需要复核、更新固定身份并另行发布，不会无审查地接受任意代码或规则。
- 只拉取 `main` 上 **成功完成** 的指定 GitHub Actions 工作流产物；只使用固定 GitHub 仓库与 Workflow。限制 ZIP 16 MiB、解包总量 64 MiB、18 个严格文件、完整 SHA/语义身份证据。下载过程中 token 只发往 `api.github.com`，不会跟随跳转发给下载 CDN。
- 若 Artifact 已过 7 天有效期，需到 GitHub Actions 重新运行 `candidate.yml`，生成新的 cn-priority 或 full 产物。
- 私有仓库需要 **GitHub Fine-grained PAT**，只授权这个仓库、`Actions: Read`、`Metadata: Read`；不能使用写权限 Token，不要把 Token 发送到聊天或放入镜像、Git 仓库。

## QNAP 部署（现有容器直接升级，不创建隔离容器）

1. 将完整源码 ZIP 放到 NAS `/share/Public`，验证 SHA-256，解压后进入源码目录。执行：

   `docker build --pull=false -t wstxwd007/dns-query-ui:4.11.27-dqi-github-r2-candidate .`

   Dockerfile 在构建时重新 `npm run build && npm run verify:release`，确保新的 Svelte 代码确实进入生产 `public/`。无须将镜像发布到 GitHub。

2. 在现有容器上检查 `/data` 映射。只能对已有数据目录创建凭据文件，**不可创建新的空 `/data`**：

   `docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Type}} {{.Source}}{{end}}{{end}}' dns-query-ui`

   如果是 `bind`，在输出的宿主机目录写入名为 `dqi-github.token` 的文件，权限 `0600`，**仅一行只读 PAT**。如果是 `volume`，先使用 Docker volume 的受控管理方式写入，不要猜目录。`/data` 内既有数据不要修改。

3. 在 Portainer 的原 `dns-query-ui` 容器 Duplicate/Edit 中仅修改镜像、增加两个变量：

   - `DQI_GITHUB_EVIDENCE_PREVIEW=1`
   - `DQI_GITHUB_PROFILE=cn-priority` （可改为 `full`）

   `/data` 映射、macvlan 固定 IP、环境变量、端口、采集令牌、重启策略必须保持不变。保留旧镜像作为回退。

4. 首次启动后，在 **设置中心 → 分析与规则** 查看 GitHub 候选证据状态。仓库不可访问、PAT 无效或 Workflow Artifact 不存在时 DQI 仍关闭，不阻断原业务。若校验成功，进入 **设备行为 → 选择设备 → 服务**，会出现「DQI · 候选证据」关联信息。

5. 安全检查（不会输出 token 或域名）：

```sh
docker inspect -f 'IMAGE={{.Config.Image}} STATUS={{.State.Status}} HEALTH={{if .State.Health}}{{.State.Health.Status}}{{end}} RESTART={{.RestartCount}}' dns-query-ui
docker exec dns-query-ui node -e '
fetch("http://127.0.0.1:80/healthz").then(async r=>{console.log(r.status,await r.text())}).catch(e=>console.error(e.name))'
# 需要 APP_USER/APP_PASSWORD 的请在浏览器登录设置页面查看；不要把密码打印出来。
```

### GitHub 上必须有可用的数据 Artifact

当前 `candidate.yml` 的 Artifact 是**手工触发**，不是每次代码提交自动生成。去仓库 **Actions → V2Fly candidate database (manual review only) → Run workflow**，选择 `cn-priority` 或 `full`。保留固定的上游 commit `333d8a1810d04600bcb00870155a369954ed37f5`。

## 回退 / 安全停用

- 最快：在 Portainer 删除 `DQI_GITHUB_EVIDENCE_PREVIEW=1`（或改 0）并重部署原容器；原有分类立即接管。
- 或恢复旧镜像：`wstxwd007/dns-query-ui:4.11.27-dqi-integration-r1-candidate`。保持原 `/data`，无数据库迁移，SQLite Schema 4111 不变。
- Token 泄露时在 GitHub 撤销授权并轮换 NAS 本地 token 文件。日志中不会输出 token。私有库的候选资产不嵌入镜像、不公开分发。

## 验收范围

代码经过 `node --check` 静态语法检查和本地 ZIP 文件格式解析检查。**未连接用户私有 GitHub 仓库、未执行 QNAP 实机同步、未进行 Docker 镜像构建或生产验证**；需要用户在 NAS 端设置 GitHub Actions 只读 PAT 才能完成真实连接。这一版本可用于管理员明确授权的候选服务归属展示，但不能当作正式可信分类库的安全认证。
