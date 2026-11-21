# v4.11.26 DQI Coverage R1：隔离候选只读验证

**状态：源码、本地真实 DuckDB/Parquet、合成输入和构建验证完成；QNAP/生产开销未验。仅允许隔离副本。** 不更新 DNS Query UI 生产容器，不接入自动情报更新，不修改 Schema 4111/2 或历史快照。

源码 ZIP 是完整验证入口；source.patch 供代码审查，省略体积较大的固定规则夹具和生成的 public，这些文件均在完整 ZIP 内并有逐文件 SHA-256。旧 v1 原型客户端与本轮 v2 协议不兼容，必须使用同包客户端。

## 基线与修改边界

完整基线 ZIP SHA-256：`0548177f039987112b51b4fae3b3c176ff7ed926ba1041687dd879c1ead64bbb`。六个 QNAP 运行文件与该完整源码逐字节相同；server/package 指纹与探针原型记录相同。原型补丁经过审查后重新集成，没有覆盖原文件。

源码版本、API 版本和前端版本保留 v4.11.26，隔离镜像单独命名 `dns-query-ui:4.11.26-dqi-probe-r1-candidate`，响应中有独立 candidate 标记。package/package-lock/duck-log-store/behavior-analytics/src 均保持原样。源码包附重建 public；其字节哈希与原版在同机生成的前端资产一致。

实际基线 Dockerfile 已是 Node24 多阶段显式 `npm run build && npm run verify:release`，本次保留这条链路，只补入探针运行文件。不会因历史说明而把源码中的真实构建流程改回旧模式。

## 调用与统计口径

`statisticsExclusionFilter(database)` → 单次捕获 where/params/ruleCount → `exportAggregate` 构造固定 SQL → 原有 `logs.all()` → 原 Worker/DuckLogStore.all/同一 all_logs → 聚合四组权重 → 本地 CSV → 原版 DQI v0.3.3 dqi.coverage.compare → 匿名报告。

没有分页遍历 `/api/query`，没有通用 SQL HTTP 接口，没有第二个生产 DuckDB 连接，没有写入情报库到系统 SQLite。只有现有排除过滤函数维护 domain/raw_qname_exact/client/qtype/diagnostic 规则；辅助工具不复制规则判断。

- 同一 UTC end，24h/7d 半开 `[start,end)`；一次七天扫描。
- 分组是 `COALESCE(lower(trim(qname)), '')`。保留空白/非法查询名的权重，后续由 DQI 单列排除/不适用，防止隐形改变覆盖率分母。
- raw 是时间范围内原始 DNS 请求，不是“实际解析量”。主产品 `actual=total-blocked` 完全未变。
- included 表示**已经应用统计排除**。调用 DQI CLI 时须使用 `--exclusions excluded`；原型 README 曾将 included CSV 对应成 `--exclusions included`，方向错误，本轮编排器已修正。
- 超过 50,000 个 SQL 聚合域名，整体 413 拒绝；SQL LIMIT 50001 仅用于检测超额，不输出部分覆盖率。
- 单行/总计必须为 0..2^53-1 的精确整数，超限拒绝，不转浮点近似。排除后 ≤ raw，24h ≤ 7d，排除量的 24h ≤ 7d；重复分组/异常结果拒绝。
- CSV 省略零权重行，避免把无此窗口流量的域名混入去重分母。DQI 继续执行大小写、尾点、IDN、PSL 和本地域名处理。

## 入口与预算

`POST /api/internal/dqi-coverage` 默认 404，必须同时满足：

1. `DQI_COVERAGE_PROBE=1`。
2. `DQI_COVERAGE_CANDIDATE=isolated-v1`，数据/config/archive 路径全部为无符号链接的 `/tmp/dqi-isolated-*/...`；生产 `/data` 路径直接拒绝。
3. 现有 APP_USER 和 APP_PASSWORD 都已配置并通过现有 Basic Auth；空认证配置即拒绝，不能继承旧 UI 的“未配置就放行”。
4. 至少 32 字符的 `DQI_COVERAGE_TOKEN`，请求头 `X-DQI-Probe-Token` 匹配；启动后有效期 30 分钟。
5. socket 是确切 loopback，Host 是 loopback 字面量；拒绝 Origin/Forwarded/X-Forwarded-*。
6. 固定方法/固定窗口，不接受 query/body/SQL/任意路径输入。

运行时：单请求互斥（409），启动间隔默认五分钟（429），Worker 忙/维护/快照正在运行/RSS 超 512 MiB 拒绝（503）。默认查询预算十秒；客户端断开或到时通过 Worker 控制消息调用同一连接的 `interrupt()`。**等 Worker 确认结束才释放锁**，防止“客户端超时但 SQL 仍跑”以及取消后误伤下一条查询。RSS 25ms 采样超限也取消。

10 秒不是硬实时保证，文件系统阻塞或原生层卡住可能延迟取消确认；本地测试已证明计算型查询可中断。这也是未允许生产执行的原因。RSS 是进程级采样，不是全系统内存审计。worker_pending_peak 由实际 pending 插入事件记录，采样字段另行保留。

所有内部失败响应只包含固定错误/代码，不回显域名、SQL、路径、密码或 Token。禁用/LAN/不合格路径下在 Basic Auth 前隐藏入口。

## 输入、对照与输出

`tools/dqi-probe-client.mjs` 仅在隔离容器 loopback 调用。使用新 `/tmp/dqi-coverage-private-*` 目录，目录 0700、四份 CSV 和 scope-report.json 发布后 0400；先完成校验并写到私有暂存目录，最后原子发布目录。出错不发布半套数据，已有目录不覆盖，不写 `/data`。未授权时不生成文件。

`tools/dqi-compare.py` 使用**未修改**的 DQI v0.3.3 模块，选取必需模块放在 tools/dqi-local。SOURCE-SHA256.json 可复算；没有第二个分类器。它校验：

- 两包 bundle v2 的每个文件、SQLite 语义身份、各自 profile/层级哈希；
- 两个 profile 是 cn-priority 和 full；v0.3.3 候选标志、相同上游 commit/PSL/来源版本；
- 与本轮批准逻辑身份表 dqi-approved-v033.json 一致（不以 SQLite 文件时间戳区分同内容重构）；
- 两套 taxonomy/profile 哈希本来可以不同，不能错误要求相等；
- 输入目录/文件为私有、常规无链接文件，CSV 哈希与 scope 一致，四组权重与总数一致。

报告分别给 raw/after_exclusions、24h/7d 的去重域名和查询权重覆盖率、resolved/ambiguous/unmatched、有效/排除/不适用分母以及本地 DNS 名称占比。包含规则数/过滤 SQL 的 SHA-256、起止时间、两个分类身份、耗时、Worker 峰值及 RSS。类别标签可能重叠，不求和成查询量；多服务标签不重复计权重。覆盖率不是准确率、安全性、带宽或使用时长。

**只分享 coverage-report.json 等匿名报告。四份 CSV、scope-report.json、数据副本和 probe.env 始终留在 QNAP，不发送聊天/Work/GitHub。** scope 也留本地，防止未来字段增加后被误分享。

## QNAP 最少操作

以下全部针对**新隔离容器** `dns-query-ui-dqi-isolated`，不停止或替换现有 `dns-query-ui`。先解压源码并进入目录：

```sh
sh tools/qnap-dqi-coverage.sh verify
sh tools/qnap-dqi-coverage.sh build
sh tools/qnap-dqi-coverage.sh start-synthetic
```

待 `docker logs dns-query-ui-dqi-isolated` 显示 `ready:true` 后：

```sh
sh tools/qnap-dqi-coverage.sh export
sh tools/qnap-dqi-coverage.sh compare /absolute/path/to/cn-priority /absolute/path/to/full
sh tools/qnap-dqi-coverage.sh stop
```

compare 仅挂载两个情报候选库与 CSV，均 readonly、network none；临时 Python 容器运行完退出，没有常驻第二套服务或生产 DuckDB 挂载。verify/build 仅在准备阶段联网获取锁定依赖/基础镜像；分析运行不联网。Token/Basic 密码由脚本本机随机生成，保存在 0700 临时根目录内 0600 env 文件中，不输入聊天或终端命令行。

可选 benchmark 动作用同一启动间隔预算，不能在 export 后立即再扫。至少等五分钟，或在单独一次隔离验证中运行；它会记录 cache 状态，不能把缓存 HIT 当成冷查询性能证明。stop 后保留私有输入供本机核查；如需另开验证，确认已 stop 后删除**这个隔离容器**（`docker rm -v dns-query-ui-dqi-isolated`），不要删生产容器。私有临时目录何时清理由所有者决定。

### 已有一致冷备的隔离验证

```sh
sh tools/qnap-dqi-coverage.sh start-copy /tmp/dqi-consistent-copy-UNIQUE
```

该目录必须是**另行取得并确认的 clean shutdown 副本**，包含 settings.sqlite、dns-hot.duckdb、archive（如有）和 `CONSISTENT-COPY.json`。声明须有：format=`dqi-consistent-copy-v1`、method=`clean-shutdown-copy`、source_state=`stopped`、captured_at=实际 UTC、file_sha256=所有普通数据文件（不含声明自身）的真实 SHA-256 完整清单。

脚本不创建快照、不停止生产、不从生产 `/data` 拷贝；声明**不能把运行中直接 cp 出来的活库变成一致副本**。校验器拒绝 WAL/SHM、符号链接/硬链接、缺失或未列文件、超过 512 MiB/20,000 文件。复制前后复核清单，然后只在另一份可丢弃副本内启动原服务。独立冷备材料缺失时，本轮只能做合成验证；不要降低这个门槛。

普通服务启动仍会初始化/维护**隔离副本**；只读是指探针 SELECT 与分类过程，绝不是声称 createAppServer.init 在原生产库上无写入。启动副本禁用学习、通知、Geo 自动更新和统计快照后台构建。实际一致性声明来自操作者，本工具只核验清单与入口前提，不能证明操作者确实停过服务。

## 本地结果与未验项目

Node24 原版 100 项全部通过；本轮完整测试与日志见交付报告。真实 DuckDB+Parquet、五种规则、无规则/空窗、归档与时间边界、大小写/非法名、50001 域名整体拒绝、取消后的可用性、权限与私密失败均已测。

本地 10,000 条合成数据：24h raw=6666、排除后=3496；7d raw=10000、排除后=5243。数据范围内存在本地/非法名字，不能直接以 raw 总量当“有效域名覆盖率”分母；JSON 显示所有分母。**这不是 QNAP 实网数据。**

QNAP 实际 24h/7d 覆盖率、生产与候选的冷查询/并发延迟对比、原设备 Worker 排队/RSS/磁盘实测、Docker 镜像构建和脚本在 QNAP 执行：NOT TESTED。当前环境没有 Docker/QNAP 连接。没有推送镜像；不能标记生产放行。
