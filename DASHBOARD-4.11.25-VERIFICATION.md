# DNS Query UI v4.11.25 Candidate — Dashboard 长周期性能专项

日期：2026-10-26  
基线：QNAP 实际运行 `wstxwd007/dns-query-ui:4.11.24-candidate`  
SQLite schema：4111（不变）

## 目标

在不改变统计口径、统计排除规则、REST API 字段和原始 Parquet 格式的前提下，降低长周期 Dashboard 对原始归档的重复扫描。

v4.11.24 QNAP 已测数据（cache MISS）：7d 2.034s、30d 6.654s、1y 14.459s。阶段日志显示 Trend / ResponseTypes 已命中历史快照，但 Summary 约 3.091s、Incidents 约 4.062s，Recent 约 1.248s，Top 排名合计约 3.93s，仍有明显原始扫描。

## v4.11.25 改动

1. **全局快照与排除快照分离**
   - `archive_stat_5m` 改为不应用统计排除规则的全局计数。
   - 新增 `archive_stat_excluded_5m` 与独立元数据；Trend / ResponseTypes 使用全局计数减去排除计数。
   - 新增 Summary 与实体分组快照；规则指纹变化只重建排除侧，全局聚合与异常候选投影继续复用。
   - 原 v4.11.24 规则过滤快照由版本指纹自动判为旧版本并重建，不会误用。

2. **Summary 聚合快照**
   - 历史 5 分钟桶保存可加计数、RTT sum/count、最大 RTT和首条有效时间。
   - 客户端、域名、慢客户端和失败事件通过实体值集合精确合并，避免对 DISTINCT 数量直接相减。
   - 统计排除规则在实体计数上按值扣减；同一记录命中多条规则只会被排除一次。

3. **Top 排名聚合**
   - TopClients / TopDomains / TopBlocked 使用按时间桶和实体值保存的计数。
   - 查询时合并 raw 部分与快照计数，再在 DuckDB 中统一排序取 Top 10，不合并每日 Top N 列表。

4. **Recent 分区裁剪**
   - 先查热库，再按归档最大时间倒序逐文件查找。
   - 找到 30 条结果，且下一个未扫描归档的最大时间早于第 30 条记录时，安全停止；未知边界的文件不会被提前跳过。

5. **Dashboard Incidents 候选投影**
   - 为归档分区生成独立的 actionable 候选表，预先应用同一 `DIAGNOSTIC_CLASS_SQL` / `ACTIONABLE_CLASS_SQL`。
   - Dashboard 的聚类窗口、fingerprint 和排除规则仍由原 SQL 执行；快照不承担近似聚类。
   - `/api/incidents` 详情接口不改变读取路径。

6. **失效与回退**
   - 归档文件变化时，全局、排除、实体、Summary 和异常候选对应分区一并失效。
   - 只变更统计排除规则时，全局与异常候选快照不失效，仅重建排除侧。
   - 元数据缺失、版本不匹配或快照查询失败时，回退原始查询。
   - 派生表不写回原始日志；SQLite schema 4111、Parquet 格式和 API 字段不变。

## 本地验证

- 全部 `.mjs` 文件 `node --check`：通过。
- 纯逻辑 / Trend / Snapshot / Release Asset 测试：10/10 通过。
- 新增 `tests/dashboard-v41125-aggregates.test.mjs`，覆盖 Summary、三类 Top、Recent、Incidents、全局总量以及规则变更只重建排除侧的精确对照。
- 当前执行环境无法安装完整 `@duckdb/node-api` 依赖，也不是 Node 24；因此**新增加的 DuckDB 集成测试尚未在本地执行**。不能宣称 Node 24 全量测试或 QNAP 实机验收通过。

## QNAP 首轮验证失败后的修正（2026-10-26）

QNAP 首次 Node 24 全量测试结果为 **93/99 PASS，6 FAIL**，脚本明确报告 `Production unchanged`，因此没有升级生产容器。失败分为两类：

- 统计正确性：ResponseTypes 快照把聚合为 0 的 `Blocked` / `Forwarded` 作为结果返回；Summary 快照合并后只返回热数据的内部 `_rtt_count` / `_rtt_sum` 与 `_slow_rtt_count` / `_slow_rtt_sum`。
- 测试契约过期：4 项前端/发布测试仍断言 v4.11.24 的版本或资源文件名，和 v4.11.25 当前版本不一致。

本次 Candidate 修正：

1. ResponseTypes 汇总增加 `HAVING SUM(count) > 0`，不再返回原始查询不存在的零计数类别。
2. Summary 合并全局历史快照时同步合并内部 RTT sum/count 字段；平均 RTT 使用合并后的总和与总计数计算。
3. 更新前端、发布镜像、production asset 与资源 revision 测试断言至 v4.11.25。
4. 增加纯逻辑回归断言，确保 ResponseTypes 快照不返回零计数类别。

修正后已完成涉及 `.mjs` 文件的语法检查，纯逻辑快照测试为 **2/2 PASS**。当前执行环境无法完成 Node 24 + DuckDB 全量集成验证；**本版仍未 ACCEPT**。必须使用更新后的 ZIP 重新执行配套脚本 `verify`，确认 99 项测试全部通过后，才允许升级。

## QNAP 升级前硬门槛

必须先执行配套脚本 `verify`：它在隔离的 Node 24 容器中执行 `npm ci && npm test`，包括重新构建 `public/`、发布资产校验和 DuckDB 集成测试。任一失败都不会替换生产容器。

## 首次升级影响与风险

- v4.11.25 的快照版本与 v4.11.24 不同，旧的规则过滤快照会失效并逐分区重建。按当前每轮最多 1 个归档分区的节奏，89 个分区至少约 89 分钟；实际时间取决于每个归档的大小和 Worker 负载。
- 新增 Summary、实体和 Incident 候选派生表，会增加 DuckDB 存储占用与首次回填工作量；回填使用磁盘可用空间保护，低于阈值时暂停，查询回退原始路径。
- Summary、Top 和 Incident 的性能收益必须用 QNAP `cache=MISS` 阶段日志确认。不得预先承诺具体秒数。
- 升级前后必须对同一时间范围、同一排除规则进行原始 SQL 与快照结果对照；重点核对 `total`、排除计数、DISTINCT、失败事件、RTT、Top 排名和 Incidents 结果。


## UI Fix R1（2026-10-27）

- 根因：`src/app.css` 的 `.workspace-tools button { display: inline-flex; }` 特异性高于 `.mobile-range-trigger { display: none; }`，导致桌面端意外显示移动端范围按钮。
- 修复：新增 `.workspace-tools .mobile-range-trigger { display: none; }`；原有 `@media (max-width: 700px)` 同特异性规则仍会将其设置为 `display: flex`。
- 增加前端回归断言，分别验证桌面隐藏和移动端显示。
- 本修订不改业务逻辑、API、数据库 schema、DuckDB 或 Parquet。完整 Node 24 测试需在 QNAP `verify` 阶段执行。
