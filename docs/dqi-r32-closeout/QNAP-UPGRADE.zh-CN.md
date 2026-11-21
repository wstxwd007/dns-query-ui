# R3.2 收口交付：QNAP 原地升级/回滚

本轮仅交付代码，QNAP与Docker实机 **NOT TESTED**，没有远程部署。兼容版本仍v4.11.27、主Schema4111；新构建应为 `r32-fdf3f1439e9a`。现场版本以实际检查为准，不假设已经安装R3.2。

## 1. 本地构建，不需要宿主机装Node

在NAS私有目录解压完整应用源码，先在交付目录执行 `sha256sum -c SHA256SUMS.txt`，源码目录执行 `sha256sum -c SOURCE-SHA256SUMS`。沿用已有Docker与原编排：

```sh
export R32_CONTAINER=dns-query-ui
export R32_SERVICE=dns-query-ui
export R32_IMAGE=dns-query-ui:4.11.27-r32-closeout-20261104
sh tools/qnap-dns-r32.sh status
sh tools/qnap-dns-r32.sh build
```

build只构建本地新标签，不操作现有容器，不push。可在旧UI仍运行时先构建，镜像就绪再短时停止/备份/切换。源码中的Dockerfile是双阶段构建：Node24安装原锁定依赖、生成UI并复核源指纹，再复制生产资产；脚本从已交付public/build.json传revision参数，构建不一致会失败。本次前端与public已在开发环境核对，NAS无需额外安装Node/npm。实际Docker构建仍需在本机验收。

## 2. 停止UI并完整备份

保留原实际镜像和标签，用原Container Station/Compose方式停止 **UI容器**，不要改Technitium/DNS配置。设置新建备份路径，父目录须存在、目标不存在、不可位于原/data内：

```sh
export R32_BACKUP_DIR=/share/Backups/dns-query-ui-before-r32-closeout-20261104
sh tools/qnap-dns-r32.sh backup
```

脚本要求UI已经停止，备份完整原/data、私有inspect和实际镜像ID，成功才写COMPLETE与SHA。历史文件名 `r31-image-id` 记录的是**本次升级前实际镜像ID**，并不强制回退到R3.1。不要上传配置、令牌、inspect或data.tar；备份为0700/0600。保留SQLite、DuckDB、Parquet、Manifest、快照、备注、排除/守护/通知、候选缓存的完整一致副本。

## 3. 保持原编排，仅换镜像

如果已有Compose，填原文件实际路径：

```sh
export R32_COMPOSE_FILE=/share/Container/dns-query-ui/compose.yml
sh tools/qnap-dns-r32.sh upgrade
```

脚本要求完整备份、复核SHA、要求目标镜像已在本地，只加image/pull_policy覆盖，复用原环境、挂载/data、网络、IP、端口、用户及重启策略。没有原Compose时在Container Station保留原配置仅换镜像，不生成新的docker run或空/data。没有数据库迁移、归档重算或新DQI版本切换；本轮不修改profile/default/token。

## 4. NAS本地只读验收

容器本地健康检查：

```sh
docker exec dns-query-ui node -e 'fetch("http://127.0.0.1:"+(process.env.PORT||80)+"/healthz").then(r=>r.json()).then(x=>console.log(JSON.stringify(x)))'
docker exec -w /app dns-query-ui node release-assets.mjs
docker image inspect -f '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$R32_IMAGE"
```

核对version=v4.11.27、schemaVersion=4111、buildRevision=r32-fdf3f1439e9a、uiRevision=fdf3f1439e9a，与public/build.json/镜像label一致。检查采集时间与总量继续变化、历史可查、原排除/备注/Guardian/通知状态和实际解析口径正确。行为页6h/24h/3d/7d、服务、日志跳转和设备返回沿用R3.2。

在NAS本地可运行原只读 `node /app/tools/dqi-local-api-benchmark.mjs`，前后版本同机同负载分别记录；需现有APP_USER/APP_PASSWORD，Node非PID1时设置正确DQI_SERVER_PID。结果仅保存在NAS私有目录，不上传真实DNS/IP/设备资料。长时间运行和归档切换应验证新热日志可见、Parquet替换无重复/旧结果、内存不持续增长。性能门禁以当前PERFORMANCE报告及本机预算为准，合成对照不能直接当实网验收。

## 5. 直接回滚实际旧镜像

用原方式停止UI，再复用同一备份和原Compose：

```sh
sh tools/qnap-dns-r32.sh rollback
```

脚本用备份实际镜像ID，只换镜像，不覆盖现存业务数据。Container Station则恢复记录的实际旧镜像/原配置。继续原/data，不移动或删除原候选缓存。计划缓存在内存中，无回滚迁移；默认不需要恢复数据库。只有确认数据损坏并决定恢复时，在UI停止且已另保留故障副本后，使用完整一致快照恢复整个原/data及权限，避免单文件混拷。重新核对健康、采集、历史和原守护/排除配置。

真实首启、升级、回滚、Docker与架构兼容仍为 **NOT TESTED**。本轮没有执行上述任何NAS命令。


## 本轮同步诊断与本地性能报告

镜像就绪后可在NAS本地执行只读命令（本次均未在NAS执行）：

```sh
docker exec dns-query-ui node /app/tools/dqi-github-diagnose.mjs --online
docker exec dns-query-ui node /app/tools/dqi-local-api-benchmark.mjs
```

诊断命令使用现有只读令牌和DQI环境配置，临时下载并验证后清理，不替换缓存，不上传DNS。输出代理/额外CA是否配置的布尔值，不含秘密或下载URL；如TLS失败应校准系统时间与信任链，禁止关闭TLS校验。

若明确使用本次v041候选，原容器环境设置DQI_GITHUB_DATA_VERSION=0.4.1与所需profile，路径按既有版本隔离机制使用/data/dqi-github/v041；默认0.3.3不变。不会自动发布或触发GitHub工作流；没有真实可用artifact时在线诊断会如实失败，已验证缓存单独可用。候选没有签名，不能用于安全/Guardian决策。

性能工具输出v2报告，分别列refresh、reuse HIT、reuse MISS、未知及每次样本。refresh只绕过应用响应缓存；不等于磁盘冷启动。使用原APP_USER/APP_PASSWORD与正确的DQI_SERVER_PID；报告只存NAS私有目录。不要上传响应/聚合明细、客户端、设备或日志。
