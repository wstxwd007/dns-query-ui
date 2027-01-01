# v4.11.22 Candidate R2 验证记录

结论：Candidate，未通过 QNAP 实机 ACCEPT。当前生产仍为已部署的 v4.11.21。

## 基线、环境与数据

- R1 SHA-256：`6f1a5b9aaf5f1a75e83b952af27b9d69b4dc26a1a2862ef3b31ce6fada1e8b0f`。
- Node v24.19.0 / npm 11.9.0，Linux x64，AMD EPYC 9V74；DuckDB 4 线程。这不是 QNAP TVS-675 硬件。
- 合成冻结样本 1,200,000 行：热表 400,000、四个 Parquet 分区 800,000，日期为时钟前 350/200/29/7/2/0 天，缺失日期不补日志。
- 样本为 80 个客户端、3,000 个域名，raw_json 为 `{}`；不能代表真实日志宽度、域名基数和异常指纹分布。
- 固定时钟 `2026-10-13T08:00:00.000Z`，相同数据、规则、环境，R1/R2 交替执行三轮。
- 冷请求是每个新进程内该范围 API cache MISS；未清空 OS 文件缓存，不能称为物理冷盘。暖请求是紧接着的 cache HIT。
- EXPLAIN 单独运行，其追加执行成本不用于接口对照；前端保留旧数据显示也不计作查询加速。

## 保留的修改与限制

Dashboard 按 archive_manifest 实际 min/max 时间边界绑定相关 Parquet。趋势仍用扩大窗口（7d=28天、30d=26周），保留所有原始 SQL 时间谓词、分类与排除规则。元数据缺失、时间不规范或文件大小不符时保守保留文件，refreshView 后重新选择；普通 all_logs 与其它页面不改。临时视图只在单 FIFO Worker 中使用，未并发共享连接。

JSON 多路径解析试验没有稳定收益，已撤回。Rollup 未用于 DISTINCT、事件聚类或不完整归档，schema 未改。长周期仍有九次明细查询，单个 SQL 执行期间 ingest 仍排队。本轮未实现队列隔离，也未证明长范围整体加速。

## 同快照三轮接口对照

单位 ms；格式为中位数 [最小–最大]。冷请求全部 MISS，暖请求全部 HIT。

| 范围 | R1 冷 | R2 冷 | R1 暖 | R2 暖 |
| --- | ---: | ---: | ---: | ---: |
| 1h | 164.1 [161.1–186.3] | 139.9 [134.5–205.1] | 3.3 [2.9–10.6] | 2.7 [1.8–2.8] |
| 24h | 245.4 [243.0–281.4] | 199.2 [198.7–211.6] | 3.6 [3.1–4.2] | 3.9 [2.7–4.8] |
| 7d | 505.9 [486.2–561.5] | 462.5 [460.3–524.7] | 2.8 [2.6–3.2] | 2.7 [2.4–2.7] |
| 30d | 670.7 [655.4–720.4] | 671.6 [658.7–759.6] | 3.4 [1.8–4.3] | 3.2 [3.0–5.0] |
| 1y | 823.3 [759.3–844.0] | 887.4 [765.1–982.7] | 2.5 [2.4–2.5] | 2.5 [2.5–4.3] |
| custom | 603.8 [568.3–660.6] | 651.4 [612.9–695.0] | 2.4 [2.3–2.4] | 2.5 [2.2–8.3] |

短范围中位数改善，30d 基本持平，1y/custom 中位数回退；不能替代 QNAP 数据或证明实机达标。

## 各子 SQL 的 Worker 执行中位数

单位 ms；不含 Worker 等待、HTTP 和结果传输。

| 范围 | 阶段 | R1 | R2 |
| --- | --- | ---: | ---: |
| 1h | summary | 21 | 20 |
| 1h | trend | 28 | 25 |
| 1h | responseTypes | 11 | 8 |
| 1h | slowPeak | 11 | 10 |
| 1h | recent | 18 | 13 |
| 1h | incidents | 33 | 23 |
| 1h | topClients | 10 | 8 |
| 1h | topDomains | 10 | 9 |
| 1h | topBlocked | 10 | 7 |
| 24h | summary | 36 | 29 |
| 24h | trend | 48 | 46 |
| 24h | responseTypes | 12 | 8 |
| 24h | slowPeak | 13 | 10 |
| 24h | recent | 26 | 22 |
| 24h | incidents | 65 | 52 |
| 24h | topClients | 13 | 8 |
| 24h | topDomains | 13 | 8 |
| 24h | topBlocked | 11 | 7 |
| 7d | summary | 74 | 75 |
| 7d | trend | 153 | 126 |
| 7d | responseTypes | 13 | 13 |
| 7d | slowPeak | 21 | 20 |
| 7d | recent | 47 | 40 |
| 7d | incidents | 151 | 138 |
| 7d | topClients | 16 | 15 |
| 7d | topDomains | 15 | 14 |
| 7d | topBlocked | 14 | 13 |
| 30d | summary | 93 | 119 |
| 30d | trend | 175 | 156 |
| 30d | responseTypes | 15 | 18 |
| 30d | slowPeak | 27 | 32 |
| 30d | recent | 63 | 54 |
| 30d | incidents | 253 | 241 |
| 30d | topClients | 24 | 26 |
| 30d | topDomains | 21 | 19 |
| 30d | topBlocked | 15 | 16 |
| 1y | summary | 124 | 146 |
| 1y | trend | 163 | 131 |
| 1y | responseTypes | 22 | 18 |
| 1y | slowPeak | 37 | 33 |
| 1y | recent | 54 | 75 |
| 1y | incidents | 333 | 347 |
| 1y | topClients | 25 | 36 |
| 1y | topDomains | 20 | 23 |
| 1y | topBlocked | 17 | 16 |
| custom | summary | 106 | 121 |
| custom | trend | 108 | 114 |
| custom | responseTypes | 18 | 19 |
| custom | slowPeak | 25 | 30 |
| custom | recent | 50 | 55 |
| custom | incidents | 221 | 245 |
| custom | topClients | 27 | 29 |
| custom | topDomains | 20 | 22 |
| custom | topBlocked | 17 | 17 |

无并发采集的三轮读取最大 Worker 等待：R1 0ms，R2 0ms。

## EXPLAIN ANALYZE 扫描证据

全部九个子查询执行 `EXPLAIN (ANALYZE, FORMAT JSON)`。下表为每个子查询的 `cumulative_rows_scanned` 原始报告值及 Parquet 扫描节点 `Total Files Read`。累计计数可能包含并行扫描任务累计，**不是唯一日志行数或磁盘实际读取行数**；输入唯一日志始终 1,200,000 行。九个阶段在每个范围的此项计数相同。

| 范围 | R1 报告计数 / 归档文件 | R2 报告计数 / 归档文件 |
| --- | ---: | ---: |
| 1h | 3,600,000 / 4 | 400,000 / 0 |
| 24h | 3,600,000 / 4 | 400,000 / 0 |
| 7d | 3,600,000 / 4 | 800,000 / 1 |
| 30d | 3,600,000 / 4 | 2,000,000 / 2 |
| 1y | 3,600,000 / 4 | 2,800,000 / 3 |
| custom | 3,600,000 / 4 | 2,000,000 / 2 |

计划仍包含趋势范围连接、事件 LAG/SUM 两个窗口及 DISTINCT 聚合；范围裁剪未消除这些成本。

## CPU / RSS

每个冷请求采样进程累计 CPU（包括 Worker/原生线程，非百分比）及峰值 RSS，三轮中位数。

| 范围 | R1 CPU ms / RSS MiB | R2 CPU ms / RSS MiB |
| --- | ---: | ---: |
| 1h | 384 / 240.4 | 357 / 242.5 |
| 24h | 519 / 277.3 | 456 / 279.1 |
| 7d | 1486 / 350.6 | 1350 / 349.3 |
| 30d | 2072 / 445.1 | 2112 / 443.0 |
| 1y | 2680 / 538.6 | 2791 / 551.5 |
| custom | 1794 / 531.9 | 1962 / 544.4 |

## 采集公平性：1y 查询期间

每轮使用同一快照的独立副本，发送 20 条新日志及 1 条重复。两版本三轮均为 accepted=20、duplicates=1、dropped=0，落库总数增量=20；归档仍为 4 文件、800,000 行，/api/health=connected、/healthz=ok。

| 指标 | R1 三轮 | R2 三轮 |
| --- | ---: | ---: |
| ingest P95 ms | 192.7 / 184.8 / 213 | 194 / 209.8 / 189.4 |
| 最大 ingest ms | 362.9 / 373.4 / 350.8 | 342.7 / 399.7 / 383.1 |
| 最大写入排队 ms | 306 / 317 / 280 | 278 / 331 / 316 |
| 最大读取排队 ms | 53 / 63 / 66 | 60 / 64 / 62 |
| 查询期间 /healthz ms | 2.7 / 2.2 / 2.9 | 2.9 / 2.7 / 2.7 |
| 进程累计 CPU ms | 5471 / 5323 / 5426 | 5356 / 5441 / 5561 |

当前样本未产生几十秒排队，不能证明 QNAP 无此问题。若实机仍严重等待，后续需验证独立只读连接与有界调度，并保护归档替换、清理和查询生命周期；本轮没有交付该隔离方案。

## 数据正确性与测试

- 三轮 R1/R2 每轮六种范围完整结构化响应严格一致，仅忽略 generatedAt/updatedAt。
- 完整响应回归覆盖热/冷/混合/空、缺失 Rollup、统计排除、上海跨日跨月（48 组），并发请求不同范围以保护临时视图绑定；保留 custom 与扩大趋势定义。
- 数量/客户端/域名分级阈值及 299/300 秒、600/601 秒边界通过完整事件接口等价回归。
- Node 24：npm ci、npm run build、npm run verify:release、npm test（88/88）通过；release-assets v4.11.22 通过。Docker 不可用，未构建镜像。
- SQLite=4111；DuckDB/Parquet/Rollup schema 不变；API 字段/类型不变；actual=total-blocked；Behavior/Guardian queryCount=3；无迁移。

## 复现与 QNAP 隔离试验

本地基准工具会维护数据副本，fairness 还会写入合成日志；不得指向在线 `/data`。固定时钟只用于对比。

```bash
DASHBOARD_BENCH_NOW=2026-10-13T08:00:00.000Z DASHBOARD_BENCH_ROWS_PER_DAY=200000 \
  node tools/dashboard-benchmark.mjs ./isolated-fixture seed
DASHBOARD_BENCH_NOW=2026-10-13T08:00:00.000Z DASHBOARD_PROFILE=1 \
  node tools/dashboard-benchmark.mjs ./isolated-fixture measure
# 对同一个冻结副本执行 explain；fairness 必须另用独立副本。
DASHBOARD_BENCH_NOW=2026-10-13T08:00:00.000Z DASHBOARD_PROFILE=1 \
  node tools/dashboard-benchmark.mjs ./isolated-fixture explain
DASHBOARD_BENCH_NOW=2026-10-13T08:00:00.000Z DASHBOARD_PROFILE=1 \
  node tools/dashboard-benchmark.mjs ./isolated-fairness-copy fairness
# 用同一基准驱动读取 R1 server（先安装 R1 原锁文件依赖）。
DASHBOARD_BENCH_SERVER=/absolute/r1-source/server.mjs \
  DASHBOARD_BENCH_NOW=2026-10-13T08:00:00.000Z DASHBOARD_PROFILE=1 \
  node tools/dashboard-benchmark.mjs ./isolated-fixture measure
node tools/dashboard-compare.mjs r1-results.json r2-results.json
```

生产 v4.11.21 先做只读接口测量。启用认证时在本机安全配置 curl 凭据；查看 X-DNS-Cache，第一请求若 HIT 不能记为冷请求。

```bash
BASE_URL=http://192.0.2.10
mkdir -p qnap-dashboard-readonly
for round in 1 2 3; do
  for range in 1h 24h 7d 30d 1y; do
    for state in cold warm; do
      curl -fsS -D "qnap-dashboard-readonly/${round}-${range}-${state}.headers" \
        -o "qnap-dashboard-readonly/${round}-${range}-${state}.json" \
        -w "${round} ${range} ${state} HTTP=%{http_code} total=%{time_total}\n" \
        "$BASE_URL/api/dashboard?range=$range"
    done
  done
  sleep 11
done
curl -fsS "$BASE_URL/healthz"
curl -fsS "$BASE_URL/api/health"
docker stats --no-stream dns-query-ui
docker logs --since 15m dns-query-ui > qnap-dashboard-readonly/production.log 2>&1
```

数据备份使用 QNAP 一致性快照或运维冷备份，不直接复制正在写入的 DuckDB/SQLite。以下冷备份只在已安排的停机窗口执行；完成后立即重启原容器。

```bash
docker inspect dns-query-ui > dns-query-ui-before-r2.inspect.json
docker stop dns-query-ui
tar -C /share/Container/docker -czf /share/Container/docker/dns-before-r2.tar.gz dns
docker start dns-query-ui
tar -tzf /share/Container/docker/dns-before-r2.tar.gz > dns-before-r2.contents.txt
# 恢复到全新的试验目录；不得覆盖在线数据目录。
mkdir -p /share/Container/docker/dns-r2-snapshot
tar -xzf /share/Container/docker/dns-before-r2.tar.gz \
  -C /share/Container/docker/dns-r2-snapshot --strip-components=1
# 在解压的 R2 源码目录构建，Docker 直接 COPY 已生成 public。
DOCKER_BUILDKIT=0 docker build -t wstxwd007/dns-query-ui:4.11.22-r2 .
docker run -d --name dns-query-ui-r2-trial --restart=no \
  -p 18080:80 -v /share/Container/docker/dns-r2-snapshot:/data \
  -e TZ=Asia/Shanghai -e DASHBOARD_PROFILE=1 \
  wstxwd007/dns-query-ui:4.11.22-r2
curl -fsS http://127.0.0.1:18080/healthz
docker logs --since 15m dns-query-ui-r2-trial > qnap-r2-trial-stages.log 2>&1
# 试验回滚：只移除 trial；生产 v4.11.21 未被替换。
docker stop dns-query-ui-r2-trial
docker rm dns-query-ui-r2-trial
```

QNAP 约 580 万行最终验收需在相同冻结副本、固定时钟、统计规则下，记录 v4.11.21/R1/R2 至少三轮各范围冷/暖、所有阶段、实际文件数、扫描报告计数，以及采集 P95/最大等待、落库与归档状态。模拟采集只写隔离副本。建议目标仍为 0.5/1/2/3/5 秒；本地测量不能替代实机验收。

## 发布资产

应用版本=4.11.22，public/index.html 引用 app-v4.11.22.js/css?rev=0029a620a921。前端业务源码未改，正式重建后的 JS/CSS 内容与 R1 一致。Dockerfile 保留 release-assets 校验并直接 COPY public，不在生产镜像编译 Svelte。源码 ZIP 不含依赖目录、实际数据库、Parquet、运行日志、缓存或 source map。
