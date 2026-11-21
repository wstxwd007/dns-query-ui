# DNS Query UI v4.11.28 QNAP Docker 升级与回滚

**交付状态：开发验收候选，非正式版验收通过。QNAP_NOT_TESTED / DOCKER_NOT_TESTED。** 本次没有连接 QNAP、修改生产容器、推送镜像或创建 GitHub Release。不要直接覆盖现有运行目录。先在隔离副本验收。

## 保留项

SQLite Schema 4111 不迁移；保留原 `/data`、SQLite（含 WAL/SHM）、DuckDB、Parquet、设置、设备备注/guardian_enabled、统计排除、Telegram 状态。Technitium → `/api/ingest` → Worker → DuckDB → Parquet → 原 API 链路不变；实际解析 = 总查询 − 策略拦截。使用原容器环境变量、端口、网络、重启策略、用户和挂载路径，尤其是原采集令牌及认证配置，不从历史 README 复制默认值。

## 1. 本地记录与停机备份

以下命令由所有者在 QNAP 执行；`dns-query-ui` 必须替换成真实容器名，`BACKUP` 使用新建的本机私有目录且不能放在原 `/data` 里面。检查备份空间足够。

```sh
umask 077
DNS_UI_CONTAINER=dns-query-ui
BACKUP=/share/你的备份目录/dns-ui-before-41128-唯一时间戳
mkdir -m 700 "$BACKUP"
docker inspect "$DNS_UI_CONTAINER" > "$BACKUP/container.private.json"
docker inspect -f '{{.Image}}' "$DNS_UI_CONTAINER" > "$BACKUP/image-id.txt"
docker inspect -f '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$DNS_UI_CONTAINER"
```

人工确认最后一行是原数据路径，设置 `DNS_UI_DATA`，确认不是空值、根目录、源码目录或备份目录。记录原镜像，并确保其仍在本机（必要时 `docker image save` 保存）。`container.private.json` 含环境配置，可能有密码/令牌，严禁上传。

```sh
DNS_UI_DATA=/share/实际原数据目录
# 路径确认后，停止 UI 容器；本操作会造成采集暂停。
docker stop "$DNS_UI_CONTAINER"
# 确认输出 false 后才备份；不要热拷贝数据库。
docker inspect -f '{{.State.Running}}' "$DNS_UI_CONTAINER"
tar -cpf "$BACKUP/data.tar" -C "$DNS_UI_DATA" .
(cd "$BACKUP" && sha256sum data.tar container.private.json image-id.txt > SHA256SUMS)
(cd "$BACKUP" && sha256sum -c SHA256SUMS)
```

备份后可先按原配置启动旧容器，等待隔离验收完成再安排正式切换。不要删除旧镜像、旧备份、旧配置。日志采集是否补送取决于原 Exporter 设置，本次未更改也未假定补送能力。

## 2. 源码校验与本地构建

在电脑或 QNAP 解压源码 ZIP，先用外层 SHA256SUMS 验证 ZIP，再在源码目录运行 `sha256sum -c SOURCE-SHA256SUMS`。包内 `public/` 已重新构建并校验。实际 Dockerfile 使用 Node 24 Alpine 多阶段构建，会再次编译前端，运行验收和原生驱动导入验证，不沿用旧镜像的 UI。

若本机有 Node 24，可执行：

```sh
npm ci
npm run check
npm test
npm run verify:release
DNS_UI_META=$(node --input-type=module -e 'import {sourceFingerprint} from "./build-fingerprint.mjs"; const b=sourceFingerprint(process.cwd()); console.log(b.buildRevision+" "+b.uiRevision)')
DNS_UI_REV=${DNS_UI_META%% *}
DNS_UI_UI=${DNS_UI_META#* }
docker build --build-arg "DQI_BUILD_REVISION=$DNS_UI_REV" --build-arg "DQI_UI_REVISION=$DNS_UI_UI" -t dns-query-ui:4.11.28-candidate-local .
```

如果没有宿主 Node，用已有 `node:24-alpine` 容器只读挂载源码计算指纹，或使用包内 `sh tools/qnap-dns-r32.sh build`（保留旧文件名，内部已使用 v4.11.28 构建身份）。该 helper 的 build 只构建并进行无数据挂载的驱动检测；不要调用未核对的历史升级分支。

必须确认构建日志出现前端 build、Release assets OK、DuckDB native binding ready、IMAGE_RUNTIME_IMPORTS=PASS。镜像运行期复制全部根目录 `.mjs`，避免缺失间接导入；x64/arm64 musl 原生包固定为 1.5.5-r.1。**本环境没有 Docker 引擎，不能据 Linux glibc 本地测试推断 musl 镜像已通过。**

## 3. 隔离验收与切换

先用备份恢复到独立目录，沿用原启动配置但换独立容器名、测试端口和隔离数据挂载。不要让两个容器同时写同一 DuckDB/SQLite；隔离环境应禁用真实通知，不能意外重复发送 Telegram。

检查 `/healthz` 与运行状态 API 显示 v4.11.28、`r41128-…` 指纹、Schema 4111；页面页脚指纹必须一致。核对历史/实时查询、设备备注、排除规则、九类守护设置、时间窗、分母、归档及采集恢复。确认原始查询名仍显示，服务标签只是附加字段。

通过后，在原 Docker 启动方式或 Container Station 中，仅把镜像换为 `dns-query-ui:4.11.28-candidate-local`，复用原参数和原 `/data`。直接 Docker 部署可复用原 `docker run` 命令，仅改镜像；不提供猜测端口、网络或密码的替代命令。

签名接入独立于主程序升级，详见 OWNER-ACTIONS。未建立所有者信任锚时继续候选展示，不能据此开启安全判定。自动同步仍受原 `DQI_GITHUB_EVIDENCE_PREVIEW=1` 开关控制，Token 留在本机；成功后 24 小时检测，失败按 10 分钟/30 分钟/2 小时/6 小时退避，整包验证失败保留旧库。图标更新随数据库切换，无需重建镜像，正常自动刷新时约 30 秒获知新版本；关闭自动刷新时手动刷新页面。

## 4. 回滚

先停止新容器，确认退出后，复用原参数换回备份记录的旧镜像 ID。不要拉取浮动 `latest` 替代旧镜像。本次没有 Schema 升级，通常可以保留现有数据，但仍需在隔离环境核实旧版兼容性。

若需恢复精确备份：确认新旧容器均停止，校验备份 SHA，把当前数据目录另行保留为“升级后数据”，新建原路径后恢复 `data.tar`，保持原所有者与权限，再启动旧镜像。不要向运行中的数据库解压，不要删除升级后数据；完整恢复备份会回退备份后的新日志和设置，须由所有者明确选择。DQI 缓存独立保存一份 `.previous-full`，它不是业务数据库备份，也不能代替 `/data` 备份。

## 真实 DNS 验证的边界

包内 `tools/dqi-local-export.mjs`、`dqi-local-compare.mjs` 等既有工具只能在 QNAP 本地按其说明使用。域名聚合、私有 review CSV、原始 DNS 日志、客户端 IP 和设备备注均留在本机；不要上传整个工具输出目录。本轮未运行真实 QNAP 验证，未验证生产 Telegram、NAS 峰值内存/时延、自动发布或真实流量识别准确率。

## 已有 Compose 部署的可选命令

仅适用于已经使用 Compose 的部署。先核对原文件路径、服务名及容器名；没有 Compose 时继续使用原 Docker / Container Station 配置，不创建新编排。

```sh
# 按前文完成离线测试后，在维护窗口停止原容器。
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_COMPOSE_FILE=/share/实际部署目录/compose.yml
export R32_BACKUP_DIR=/share/实际备份目录/升级前新目录
export R32_IMAGE=dns-query-ui:4.11.28-candidate-local
docker stop "$R32_CONTAINER"
sh tools/qnap-dns-r32.sh backup
sh tools/qnap-dns-r32.sh upgrade
sh tools/qnap-dns-r32.sh status
docker logs --tail 100 "$R32_CONTAINER"
# 需要回滚镜像时使用同一组变量；保留当前数据，不自动恢复旧数据。
sh tools/qnap-dns-r32.sh rollback
sh tools/qnap-dns-r32.sh status
```

不要把上面升级与回滚两段一起执行；回滚命令仅在需要时执行。原 Compose 如存在自动更新器或额外依赖，先核对其行为。日志仅在本机查看；不要分享可能包含设备和域名的原始日志。本节脚本路径沿用历史名称，交付版本的目标标签与指纹已更新。
