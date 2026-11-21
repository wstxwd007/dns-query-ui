# DNS Query UI R3.1：QNAP 原地升级与回滚

本交付只提供源码和未签名候选数据库，未连接、修改任何 QNAP，未构建或发布 Docker 镜像、GitHub Release。以下操作由 NAS 管理员在本地选择执行。真实 QNAP 验收：**NOT TESTED**。

## 1. 升级前

1. 在本地解压交付包，运行 `sha256sum -c SHA256SUMS`。源码基线为附件 R3，应用版本仍为 v4.11.27，R3.1 用资产 revision 区分。主库 Schema 仍为 **4111**；DQI v0.4.0 自身候选 SQLite Schema 3 不属于应用数据库迁移。
2. 记录当前容器实际镜像 ID/标签、原编排文件、`/data` 对应 NAS 目录、端口、网络、卷、重启策略和既有环境变量。记录只保存在 NAS 私有目录；不要对外发送完整 `docker inspect`、令牌或环境变量。
3. 保留原 R3 镜像，不删除、不覆盖其标签。确认空间足以保留完整 `/data`、备份及旧镜像。沿用原采集方式、DNS 服务与统计排除规则。
4. 通过原有容器管理方式停止 UI 容器，确认写入停止，再使用 QNAP 一致性快照或完整目录备份保存整个 `/data`（SQLite、热 DuckDB、Parquet 归档、候选缓存、令牌和配置全部保留）。不要复制正在写入的单个数据库文件作为备份。备份权限仅管理员可读。

## 2. 构建与原地替换

在解压后的应用源码目录执行（只在 NAS 本地创建镜像）：

```sh
docker build --pull=false -t dns-query-ui:4.11.27-r31-local .
```

若已有 Node 24 开发环境，可先执行 `npm ci`、`npm test`、`npm run verify:release`。本次交付已运行这三项；QNAP 上的 Docker 构建及架构兼容性 **NOT TESTED**。ARM/x86 不要混用不匹配的本地镜像。

在 Container Station 或原 Compose 编排中，只把镜像改为上述本地新标签，保留原容器的 `/data` 绑定、网络、端口、用户、权限、采集令牌、所有既有设置和原重启策略。使用原有方式重建/启动同一服务。不要采用一份新建空目录的通用 docker run 命令。此步骤不修改 DNS 配置，不导入配置库，不执行 Schema 变更。

## 3. 候选数据库可选安装

默认继续使用原 v0.3.3 设置与缓存。要验证新 v0.4.0，只在已接受“未签名候选、只读展示”限制后：

1. 在容器停止期间，将两个候选 ZIP 分别完整解压到 NAS 上原 `/data` 映射目录中的 `dqi-github/v040/cn-priority` 和 `dqi-github/v040/full`。`candidate-bundle.json` 应直接位于各 profile 根目录；禁止只复制 SQLite。目录 0700，文件 0600，所有权应与原 UI 容器一致。先使用独立验证包校验。
2. 保留原 `dqi-github/cn-priority`、`dqi-github/full` 和 `dqi-github/managed`。新版本只使用 `dqi-github/v040/managed`，不会改写旧受管缓存。
3. 沿用既有 `DQI_GITHUB_EVIDENCE_PREVIEW=1`，另设 `DQI_GITHUB_DATA_VERSION=0.4.0`；profile 仍由 `DQI_GITHUB_PROFILE=cn-priority` 或 `full` 决定。没有显式选择时默认 0.3.3。未签名候选永远不能启用正式安全分类。
4. 新工作流产物名为 `dqi-v040-<profile>-candidate-not-for-production`。本轮没有上传产物或发布，因此在线端不一定已有这些文件。失败时会尝试加载本地完整缓存；“本机已加载”与“在线尝试失败”是独立状态。没有可用缓存时内置分类照常运行。

GitHub 令牌仍放原 `/data/dqi-github.token`，0600，不进入环境变量或命令行输出。只需目标仓库 Actions 只读权限；私有仓库 404 不能直接推断仓库不存在。不要把令牌写入报告。下载校验成功不代表来源签名已验证。

## 4. 只读验收

在 NAS 本地检查 `/healthz` 返回 version v4.11.27、schemaVersion 4111；检查采集时间与累计量继续变化、原排除规则/备注/儿童守护配置仍在。打开设备行为，核对手机/平板/PC、五个页签、日志返回、深浅主题和隐私模式。环图 actual + blocked 必须等于 total；没有分时时间桶时不应显示伪造小时曲线。

在容器中可运行 `node /app/tools/dqi-local-api-benchmark.mjs`，输出只有四窗口性能、查询数、缓存状态与采样 RSS。默认 server PID 1；若 Node 不是 PID 1，使用 `DQI_SERVER_PID` 指定。其输出可在 NAS 重定向到私有文件，分别对原 R3 与 R3.1 同机测量。原 R3 没有该脚本，可通过 `docker exec -i -w /app <容器名> node --input-type=module < tools/dqi-local-api-benchmark.mjs` 从本地新源码输入脚本；不需要往旧容器写文件。

## 5. 真实 DNS 的一次性本地聚合

此入口与旧隔离探针不同，默认关闭。仅本地管理员可在 R3.1 环境暂设 `DQI_LOCAL_VALIDATION=1` 并按原方式重启；必须已设置真实 APP_USER/APP_PASSWORD。

在容器内创建私有输出目录并执行：

```sh
mkdir -p /data/dqi-validation
chmod 700 /data/dqi-validation
node /app/tools/dqi-local-export.mjs /data/dqi-validation/aggregate.json
```

脚本仅访问 `127.0.0.1`，使用容器内原 Basic Auth；自动建立 0600 随机令牌文件 `/data/dqi-validation.once`。服务端检查回环地址、Host、无 Origin/转发头、无请求体/查询参数、15 分钟有效期和文件权限，成功授权后先消费令牌；同一进程只能导出一次。503 繁忙时不要反复重试，选空闲时段；成功后重试将被拒绝。中断/超时不返回半份结果。

查询通过**现有 Worker 的 all_logs** 执行，沿用同一 `statisticsExclusionFilter(database)`，一次共享 7 天扫描形成相同截止时间的原始/排除后 24h 与 7d 计数。只导出 normalized_domain 与四个计数，不导出 IP、设备、单条时间线、答案或 raw_json。上限 50,000 域名，超限整份拒绝，超时 10 秒。计数是 DNS 请求，不是 actual=total-blocked。

`aggregate.json`、private-review.csv 和 private-human-labels.csv 即使已聚合，仍可能包含家庭域名，**必须留在 NAS，禁止上传**。本地填好独立验证包的 compare-config.example.json（使用绝对本地路径），执行 `node runtime/tools/dqi-local-compare.mjs compare-config.json`。同一个冻结聚合会同时比较旧/新两个 profile，并按原始/排除后、24h/7d、唯一域名/请求权重和具体 App/供应商/CDN/云等层级分别统计。父平台关联不会重复计权。

unknown/conflict Top 复核表与人工标注模板均为 0600。summary.json 不含域名，但仍仅建议留在 NAS。工具不会自动将人工准确率标为通过；独立标签必须由管理员复核并记录抽样、标签依据及 reviewer。结束后取消 `DQI_LOCAL_VALIDATION` 并重启原服务；保留 NAS 私有验收记录，不要发送真实 DNS 附件。

## 6. 回滚

停止 UI 容器，将原编排中的镜像改回步骤 1 记录的**实际 R3 镜像 ID/标签**；移除本轮新增的 `DQI_GITHUB_DATA_VERSION` 和 `DQI_LOCAL_VALIDATION`，恢复原环境值。继续挂载同一原 `/data`，使用旧 v0.3.3 缓存路径，启动服务并检查采集、4111 Schema、排除规则与 Guardian。

本轮不需要数据库降级或 SQL 回滚。若出现与升级无关的数据损坏，先停止写入，再由管理员恢复升级前**完整一致性快照**；不要只替换单个数据库或把备份叠加到运行目录。保留失败现场供本地排查，不上传原始日志。新 v040 目录可先保留供复核，无需删除旧数据。
