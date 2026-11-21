# R3.2：QNAP 原地升级、候选验证与回滚

本说明供管理员在 NAS 本地执行。本轮没有连接 QNAP、修改生产、发布镜像/Release。QNAP、Docker/CPU 架构、真实 DNS、私有 GitHub 在线同步与真机视觉均 **NOT TESTED**。性能门禁为 **WARN**，请先本地隔离验收。主库 Schema 保持 **4111**，DQI 自身为 Schema 3；二者不可互换。

## 保留实际 R3.1 配置与完整数据

先在解压后的交付目录 `sha256sum -c SHA256SUMS.txt`，进入应用源码后 `sha256sum -c SOURCE-SHA256SUMS`。保留当前实际 R3.1 镜像，不覆盖原标签，不清理镜像。下例容器名、已有 Compose 路径和 NAS 备份路径必须换成现场实际值；不得新建空 `/data`。

```sh
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
sh tools/qnap-dns-r32.sh status
```

先用原 Container Station/Compose 方式停止 **UI 容器**，不要停止/修改 Technitium DNS。确认没有写入后做 QNAP 一致性快照或完整备份。脚本只在容器已停止时备份原 `/data` 全部内容与私有容器配置、实际旧镜像 ID：

```sh
export R32_BACKUP_DIR=/share/Backups/dns-query-ui-r31-before-r32-20261102
sh tools/qnap-dns-r32.sh backup
```

备份路径父目录须已存在，目标目录须不存在，不能在原 `/data` 内；完整备份成功才产生 COMPLETE。保留整个 settings.sqlite、DuckDB、Parquet、Manifest、快照、候选缓存、凭据和配置，不能只复制一个正在写入的 SQLite。备份目录 0700，文件受 umask 077 保护；`container.private.json`、data.tar 绝不可上传。实际空间和 NAS 快照一致性仍需管理员确认。

## 本地构建与原位替换

交付已有与源码匹配的 public。Node 24 开发环境可执行 `npm ci && npm test && npm run verify:release`。不主动升级锁定依赖。推荐脚本从 public/build.json 读取构建指纹并作为镜像标签元数据参数传入；Docker UI 构建阶段会复核指纹，不符即失败。

```sh
export R32_IMAGE=dns-query-ui:4.11.27-r32-local
sh tools/qnap-dns-r32.sh build
```

此操作只构建本机镜像，绝不 push。Dockerfile 继续 Node 24/Svelte 5/Vite，构建阶段重新生成生产资产；镜像 OCI revision、ui-revision 标签应等于 public/build.json 与 healthz。手动构建须传 `--build-arg DQI_BUILD_REVISION=r32-<实际12位指纹> --build-arg DQI_UI_REVISION=<同一12位指纹>`；不要照抄历史文档中无参数的构建命令。

有原 Compose 才可执行：

```sh
export R32_COMPOSE_FILE=/share/Container/dns-query-ui/compose.yml
sh tools/qnap-dns-r32.sh upgrade
```

脚本复核备份 SHA、要求镜像已在本地、只生成 image/pull_policy override，复用原服务所有环境、卷、网络、端口、用户和重启策略。没有原 Compose 时不要生成新的通用编排；在 Container Station 保留原配置，仅改镜像并启动。脚本 Docker 命令仅做 stub 合同测试，真实运行 **NOT TESTED**。

## 只读验收与回退条件

本机查看 `/healthz`：version=v4.11.27、schemaVersion=4111、candidate=R3.2-candidate，buildRevision/uiRevision 须与 `public/build.json` 和镜像标签一致。查看采集时间和累计量继续变化，原备注、排除规则、通知状态、Guardian 与历史归档仍在。核对 actual=total-blocked、原五页签/四日志入口/五设置分区/返回状态。六个导航块不是可相加的流量类别；DQI 只显示候选。

与实际 R3.1 同机、同负载分别运行只读 `node /app/tools/dqi-local-api-benchmark.mjs`，结果重定向到 NAS 私有文件；Node 不是 PID 1 时设 DQI_SERVER_PID。长窗口超时、RSS 超预算、采集延迟、误归属或明显回归都应停止候选试用/回滚，不因合成成绩跳过本机验收。不要清空数据库或重算全部归档。可在原设置中禁用外部候选；cn-priority/full 切换由管理员显式选择，本交付不更改默认。

## 可选安装 v0.4.1 未签名候选

先运行独立验证包 `node validate.mjs`。完整解压两个候选 ZIP 到原 `/data` 映射目录的 `dqi-github/v041/{cn-priority,full}`，candidate-bundle.json 直接位于各 profile 根；不要只复制 SQLite。目录 0700、文件 0600、所有权沿用原容器。保留 v033 和 v040 目录、managed 指针与缓存。

只有管理员选择试用时，在原编排中设置 `DQI_GITHUB_EVIDENCE_PREVIEW=1`、`DQI_GITHUB_DATA_VERSION=0.4.1`，profile 使用原 `DQI_GITHUB_PROFILE` 显式选择。新缓存根为 `/data/dqi-github/v041`，受管副本为其 managed；默认仍 0.3.3，v040 仍可读。应用内审批准许的 classification pin 见候选清单/报告。完整 hash/source/license/identity 验证成功后才原子切指针；未签名数据始终不能参与评分、拦截或儿童守护。

本轮没有上传 GitHub artifact，在线不一定存在 `dqi-v041-<profile>-candidate-not-for-production`。失联时 last-good 完整缓存仍可用；在线失败与本地加载必须分开看，无缓存时退回原内置分类。token 仍是原 `/data/dqi-github.token` 的 0600 文件，不写命令、环境或报告。

## artifact_list 本地排查

设置诊断显示阶段与安全错误码；只在 NAS 本地检查：仓库 Actions 只读权限、token 目标仓库/组织授权、工作流是否成功、artifact 名与版本/profile 一致、是否过期、创建时间是否回退、API 403 限流或权限、私有 404 访问权、下载重定向允许主机及超时。401=认证失败；403 分权限/限流；404=仓库不可访问；410=过期；缺产物与未验证 run 分别显示。不要把 signed 下载 URL、token、inspect 或域名放到外部工单。当前 NAS 根因 **NOT TESTED**，保留缓存回退不等于在线故障已修好。

## NAS 本地一次性真实全量比较

此步骤必须由管理员在 NAS 内运行，默认关闭；不使用隔离标志伪装生产授权。临时显式设置 `DQI_LOCAL_VALIDATION=1`，已有 APP_USER/APP_PASSWORD 不变，按原方式重启。进入容器本地：

```sh
mkdir -p /data/dqi-validation
chmod 700 /data/dqi-validation
node /app/tools/dqi-local-export.mjs /data/dqi-validation/aggregate.json
```

工具只访问回环服务，自动建立一次性 0600 token；服务端沿用现有 Worker/all_logs/原 statisticsExclusionFilter，一次共享 7d 扫描产生 raw/included 的完整 24h、7d 计数。只含归一域名与四计数，无 IP/设备/逐条日志。上限 50,000 域名、10 秒超时、忙/高 RSS 拒绝；超限或失败整份拒绝，不能用 Top 样本冒充全量。令牌有效期、权限、无代理/Origin/请求体等保护全部保留；进程成功消费后不可重用。旧 r31-local-validation-once 协议标记保留兼容，R3.2 额外附构建指纹。

将独立验证包解到 NAS 私有 `verification` 目录，复制 compare-config.example.json，填绝对本地 bundle/input/output 路径；output 必须不存在，配置 0600。执行：

```sh
node runtime/tools/dqi-local-compare.mjs /data/dqi-validation/compare-config.json
```

aggregate、private-review.csv、private-human-labels.csv/json 即使聚合仍含家庭域名，全部留 NAS，禁止上传。summary 含 unique/query-weighted、四窗口分母、实体层级、内置 agree/conflict/candidateOnly；不是 actual 口径，也不是准确率。可在 NAS 填独立人工 JSON 模板：只有人工确认独立样本、非规则辅助、非合成，填写每行 reviewer/source_reference/reviewed_at/expected_status 和 resolved 的 service/entity_type 后，才将顶层 independent_holdout=true、source_assisted=false、synthetic=false，并在配置 labelsPath 指向该私有文件；使用新 output 再运行。工具只计算操作员提供标注的 precision/FPR/新变化误归属率，不自动授予 PASS，不证明真实 QNAP 来源。未标注时全部 NOT TESTED。完成后移除本轮临时 DQI_LOCAL_VALIDATION 配置。

## 回滚实际 R3.1

用原方式停止 UI；保留本轮数据备份和候选目录，不删日志。已用脚本备份且有原 Compose 时：

```sh
sh tools/qnap-dns-r32.sh rollback
```

它恢复备份中**实际 R3.1 镜像 ID**，复用同一原 `/data`；不会自动覆盖现存业务数据。Container Station 则只换回记录的旧镜像，恢复原环境配置，包括本轮新增的 DQI 版本/本地验证参数。R3.1 原来使用 v040 就恢复 v040，不能擅自退到 v033 或改 profile。保留旧 v040 managed 指针，不将 v041 目录移动冒充旧缓存。因 Schema 4111 和业务字段未迁移，通常只需镜像回滚。只有数据损坏且管理员明确决定恢复时，在 UI 停止状态先保留故障目录，再以已验证的一致性完整快照恢复整个原 `/data`，沿用原权限；不要在线单文件混拷。重查 healthz、采集、历史、排除/备注/守护和原构建身份。真实首启/升级/回滚验收仍为 NOT TESTED。
