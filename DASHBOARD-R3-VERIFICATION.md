# DNS Query UI v4.11.22 Candidate R3 — Dashboard 查询性能专项

**验证状态：BLOCKED / QNAP_PENDING。仅为可检验源码候选，不是完成发布验收的镜像。**

日期：2026-10-23；实际运行 QNAP 版本按 2026-10-17 交接仍为 v4.11.22 R2（本环境未重新登录核验）。

## 1. 权威基线

- 输入文件：`dns-query-ui-4.11.22-candidate-r2-source.zip`。
- R2 输入 SHA-256：`ba1613b3eec99348ef491fe2e65d320ff20dbf2920db2a230213f4bda7617ad3`（本次重新校验 PASS）。
- 生产参考：QNAP TVS-675，R2 30d HTTP MISS 约 12.720 秒，Trend 6.564 秒；1y HTTP MISS 约 21.3–21.6 秒，Trend 5.456–5.866 秒，Summary 3.669–3.965 秒，Incidents 3.838–4.470 秒。不同时间段结果不是严格冻结快照 A/B。

## 2. 本版改动与理由

1. `dashboard-trend-query.mjs`（新增）/ `server.mjs`：Trend 事件 `WHERE timestamp >= ? AND timestamp < ?` 先限定参考窗，再使用基于现有桶的**平衡 CASE 时间决策树**确定唯一桶，按桶一次聚合，最后左连接 0..N-1 桶序号补零。单事件桶判定的 SQL 分支层数约 O(log N)。将事件表作为聚合输入，不再以所有事件参与时间范围 `LEFT JOIN`。保留 R2 的诊断分类列、过滤条件、全部 `total/normal/latency_observe/client_format_error/cached_failure_response/blocked/nxdomain/warning_slow/severe/dns_failure` 字段、同样的 `[start,end)` 边界、上海日/周/月桶和 7d/30d 扩大参考窗。
2. `server.mjs`：`incidentData` 的 `dashboardSummary` 快路径仅对 fingerprint 可能使用上游/路由的 `dns_service_failure/protocol_error/refused/upstream_resolution_failure` 执行 JSON 提取。其他类别的 fingerprint 不依赖这两个字段。未改变完整事件列表路径、分簇、严重程度、精确去重。
3. `Dockerfile`：新增模块必须在当前明确列出的 `COPY` 清单中，否则 QNAP 镜像启动会发生模块缺失。本版已纳入。
4. `tools/dashboard-benchmark.mjs`：原 R2 基准分类器只能识别 `WITH buckets`，现在同时识别 `WITH events` 的 R3 Trend，不改变基准指标或数据生成。
5. 新增两个测试：纯 Node 的 CASE 边界与字段/参数结构测试，以及真实 DuckDB 上 R2 SQL/R3 SQL 在冷热、跨日期、统计排除情况下的精确计数比较。

**明确未改：** Summary DISTINCT、Worker FIFO、DuckDB/Parquet/SQLite 数据结构、采集入库、其他页面、缓存 TTL、行为分析、统计排除规则生成函数、前端 Svelte、`public/` 构建资产、依赖和版本号（应用仍 v4.11.22）。

## 3. 本次实际执行的验证

| 检查项 | 结果 |
| --- | --- |
| R2 ZIP SHA-256 | PASS |
| Node `--check`：server、新 SQL 模块、基准工具、新测试 | PASS |
| 纯 Node 结构 + release assets + Svelte 模板测试 | 8/8 PASS，Node v22.16.0 |
| `node release-assets.mjs` 检查 public index/JS/CSS | PASS（仍是 v4.11.22，未修改前端） |
| 随机 8,000 行，26 桶、10 指标 + client/qtype 排除的旧/新 SQL 执行结果 | PASS，使用 SQLite 兼容 SQL 对照；**非 DuckDB 性能证据** |
| `npm ci --offline` | BLOCKED：Node 22 不满足项目 Node >=24，且本环境未缓存 zimmerframe 依赖包 |
| Node 24 `npm ci`、`npm run build`、`npm run verify:release`、全量 `npm test` | **未执行 / PENDING** |
| 新 `tests/dashboard-trend-duckdb.test.mjs` | **未执行 / PENDING**，需 Node24 + @duckdb/node-api |
| `EXPLAIN (ANALYZE, FORMAT JSON)` 的 DuckDB 物理计划与性能数据 | **未执行 / PENDING** |
| QNAP 同快照 R2/R3 全 JSON 以及 30d/1y HTTP cache MISS 对比 | **未执行 / PENDING** |
| QNAP 持续采集压力下 HTTP ingest、入库和 Worker FIFO 公平性 | **未执行 / PENDING** |

**不能据此声称 30d 或 1y 已加速，也不能将现有 8 个测试当成 Node 24 全量测试。** R3 的 SQL 形态有可能在 DuckDB 的具体优化器/Parquet 物理计划中不优于原始范围 JOIN；若无稳定收益，应撤回查询替换并继续使用 R2。

## 4. 生产安全和语义边界

- `actualQueries = total - blocked`、统计排除、诊断规则及实际/历史归档查询均保留。
- 现有 Rollup 仅以 `dns_logs` 热表刷新，不足以无损覆盖已归档历史及全部精确 DISTINCT/事件聚类；本版不以 Rollup 替代权威查询。
- 旧的 `dashboardRead()` 按 manifest 选文件逻辑、缺失/失效元数据时的保守回退、单 Worker 查询与写入、QNAP `/data` 均未修改；schema 4111 不迁移。
- 新趋势模块需要进入 Docker COPY，已处理；涉及任何后续修改仍应检查镜像真的包含新模块与 public 资产。
- 可能的遗留风险：1y Summary/Incidents 精确聚合仍慢；同一个 Worker 内单次大 SQL 仍可能影响入库尾延迟；新 SQL 未实测 DuckDB 算子资源消耗；迟到日志更新旧 Rollup 的历史完整性仍需独立处理。

## 5. 需要在 Node 24 隔离环境执行的发布关口

```bash
node --version                   # 必须 >= v24
npm ci                          # 按锁文件，不升级依赖
npm run build                   # 生产 public/ 刷新（虽本版前端未修改）
npm run verify:release
npm test
node --test tests/dashboard-trend-duckdb.test.mjs
```

R2/R3 使用**同一冻结数据副本**（绝不指向在线 `/data`），分别运行 `tools/dashboard-benchmark.mjs` 的 `measure/explain/fairness` 测试及 `tools/dashboard-compare.mjs` 完整结果对照。固定时钟、线程数、规则与归档文件，记录 1h/24h/7d/30d/1y/custom 的 MISS/HIT、阶段耗时、CPU/RSS 与实际归档数，并校验 `/api/incidents`、统计排除变更与持续入库负载。

只有满足 Node24 全量构建与测试、严格 JSON 统计等价、无数据丢失/采集退化、QNAP 30d/1y 在多轮对照中有稳定实质收益，才能将 Candidate 升级为 R3_ACCEPT。建议使用独立镜像标签 `wstxwd007/dns-query-ui:4.11.22-r3`；不要覆盖现行 R2 或未经批准直接替换生产容器。当前结论仅为 **BLOCKED / QNAP_PENDING**。
