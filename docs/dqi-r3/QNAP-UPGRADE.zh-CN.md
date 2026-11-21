# QNAP：从 GitHub R2 原地升级 R3 与回滚

本说明适用于交接包确认的 `dns-query-ui`：旧镜像 `wstxwd007/dns-query-ui:4.11.27-dqi-github-r2-candidate`，现有 `/data`、网络、环境变量、采集入口和 SQLite Schema 4111。R3 不迁移数据库，不要求删除或重建 Dashboard/Rollup 快照。原有启动维护任务仍按原配置执行。

本轮没有连接 QNAP、修改生产、推送镜像，也未在 QNAP 实际执行下列步骤。R2 的既有实机健康/24h 数据不是 R3 验收结果。

## 1. 核对与保留回退条件

将完整 R3 源码 ZIP 解压到独立构建目录，进入其根目录。先在 NAS 本机检查旧镜像和当前状态：

```sh
docker inspect -f 'IMAGE={{.Config.Image}} STATUS={{.State.Status}} HEALTH={{if .State.Health}}{{.State.Health.Status}}{{end}} RESTART={{.RestartCount}}' dns-query-ui
docker image inspect wstxwd007/dns-query-ui:4.11.27-dqi-github-r2-candidate >/dev/null
docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}DATA={{.Type}} {{.Source}} -> {{.Destination}}{{end}}{{end}}' dns-query-ui
```

保留 R2 镜像和当前部署配置。使用现有备份机制保留可恢复的数据副本；若手工复制数据库，必须在安排好的停机窗口形成一致副本，不能把在线复制的 SQLite/DuckDB 文件当一致备份。不要删除、初始化或改挂载为一个新的空 `/data`。无需重新获取 PAT，无需扩大 Token 权限。

## 2. 验证和构建新标签

```sh
sh tools/qnap-dqi-r3.sh verify
sh tools/qnap-dqi-r3.sh build
```

`verify` 仅在独立 Node 24 容器测试构建目录，不挂载生产 `/data`；`build` 仅构建新标签：

```sh
docker build --pull=false \
  -t wstxwd007/dns-query-ui:4.11.27-dqi-github-r3-candidate .
```

Dockerfile 的 UI 阶段重新构建并验证 `public/`；运行时显式复制 `dqi-comparison.mjs`、`dqi-sync-status.mjs` 等完整模块，不依赖源 ZIP 中旧的编译文件。构建失败就停在这里，现有容器不变。不得覆盖 R2 标签。

## 3. 在原部署配置中只替换镜像

在当前使用的 QNAP Container Station / Portainer 原容器编辑或 Duplicate/Edit 流程中，将镜像改为：

`wstxwd007/dns-query-ui:4.11.27-dqi-github-r3-candidate`

保持下列现有配置逐项相同：

- `/data` 的同一个 bind/volume；不要创建新空目录。
- 当前网络、固定 IP、MAC/网络别名、端口、DNS 及重启策略。
- 所有原环境变量，尤其 `INGEST_TOKEN`、`APP_USER`、`APP_PASSWORD`、`CONFIG_PATH`、`LOG_DATABASE_PATH`、`ARCHIVE_DIRECTORY`、时区和快照设置。
- 若 R2 已启用 GitHub 候选展示，原样保留 `DQI_GITHUB_EVIDENCE_PREVIEW=1`、`DQI_GITHUB_PROFILE=full` 或当前 profile，以及已有只读 token 文件。R3 不需要新凭据或新权限。

按原平台流程替换容器即可。短暂中断属于正常容器替换窗口；原采集端配置无需修改。不要手工另造一条带默认密码/默认令牌的 `docker run` 命令替换既有配置。

## 4. 升级后的本机只读检查

```sh
sh tools/qnap-dqi-r3.sh check
```

脚本仅读取本机容器和 loopback API，在进程内部使用已有 Basic 变量，不打印密码/Token、设备 IP、域名、备注或排除规则。输出仅有健康、版本/Schema、前端 revision、DQI 加载/同步状态，以及去重代表样本计数。由于应用兼容版本仍为 v4.11.27，须结合 **R3 镜像标签、uiAssetRevision 与 r3UiPresent=true** 确认替换成功，不能只看 healthz 的版本。

手机/PC 打开页面并刷新，按以下顺序验收：

1. 设备详情五个页签、关闭、浏览器返回及四个日志入口可用；移动端顶部和底部缩小，内容区域独立滚动。
2. 服务页首先是紧凑样本统计，域名列表默认折叠。展开后最多先显示 8 条，筛选未知候选、不同归属、歧义、未匹配等。
3. 同一代表域名在服务卡、新域名、证据面板显示同一候选服务及对照状态；正式原分类仍在，候选不替换评分或 Guardian。
4. 展开原始依据能看到 classificationId、规则、source_id、upstream_ref，日志入口使用同一设备/域名/时间范围；隐私模式不显示原域名根或引用。
5. 深/浅主题下按钮的默认、选中、焦点、禁用状态均清晰，长域名换行，不横向溢出。
6. GitHub 连接失败时，“本机数据库已加载（离线缓存）”与“最近在线尝试失败”独立显示；连接超时保留 `UND_ERR_CONNECT_TIMEOUT`，不误读为分类库全部不可用。
7. `sampledTotal = resolved + ambiguous + unmatched + invalid`；`resolved = agree + conflict + candidateOnly`。这些是去重代表域名样本，不是全量 DNS 覆盖率或准确率。

首次启动/无缓存时，GitHub 后台同步不阻塞 HTTP 与采集；候选不可用仍显示原分类。历史 R2 缓存没有同步成功 receipt 时，“上次在线成功”显示“未记录”，不编造历史同步时间；缓存经校验后仍可使用。

## 5. 回滚

若发现回归，在同一个原部署配置中把镜像改回：

`wstxwd007/dns-query-ui:4.11.27-dqi-github-r2-candidate`

保持同一个 `/data`、网络和全部环境变量，按原替换流程重启即可。R3 没有 Schema 迁移，也没有删除旧分类库或快照；新增的 DQI 同步元数据 JSON 不会被 R2 当作 SQLite 数据。R2 不识别的新状态字段消失是预期行为。

仅想关闭候选展示时，将现有 `DQI_GITHUB_EVIDENCE_PREVIEW` 改为 `0` 再按原流程替换容器；原内置分类继续，不清空日志或 Dashboard 历史快照。不要删除 `/data`、Parquet、DuckDB 或 settings.sqlite 来“修复”界面。

## 真正的验收边界

本轮已执行本机源码测试、组件交互/对比度检查、前端构建及生产资产校验。未执行 QNAP 实机升级、Docker 镜像运行、真实家庭归档性能或真实手机布局验收。使用 `acceptance-template.json` 在 NAS 本机记录通过/失败；不要上传私人域名、IP、完整响应、环境变量或 token 文件。
