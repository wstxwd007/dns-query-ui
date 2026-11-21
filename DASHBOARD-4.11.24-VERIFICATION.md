# DNS Query UI v4.11.24 Candidate — 统计排除规则兼容历史快照

## 根因

v4.11.23 的 `server.mjs` 在 `timedRead()` 中只在 `exclusionFilter.ruleCount === 0` 时向 Worker 传递 `snapshotPlan`。生产配置存在 12 条统计排除规则（7 条 `domain`、5 条 `raw_qname_exact`），所以历史快照虽完成 89 个分区的构建，Dashboard 的 Trend 和 ResponseTypes 仍全部走原始 Parquet 查询，日志表现为 `snapshotFilesUsed=0`。

## v4.11.24 Candidate 修改

1. Dashboard 的 Trend / ResponseTypes 始终传递当前统计排除谓词、参数和规则数给快照读取路径。
2. 历史快照生成时应用同一套排除谓词。分类列在快照过滤前按 `DIAGNOSTIC_CLASS_SQL` 重算，确保 `diagnostic` 类型规则与权威查询一致。
3. `archive_stat_meta.snapshot_version` 追加当前排除规则指纹。旧的无排除快照不会被错误用于有排除规则的查询；规则发生变化时，对应旧快照自动失效，后台逐分区重建。
4. ResponseTypes 的热数据、未快照归档和边界明细路径同样应用当前排除谓词；已过滤的完整 5 分钟快照直接参与合并。
5. 回填日志显示当前排除规则数量；保留快照异常/失效时回退原始 SQL 的安全路径。
6. 新增测试：规则指纹稳定性、规则变化失效、精确域名与通配域名过滤、诊断分类过滤，以及 Trend / ResponseTypes 在过滤快照下与原始查询逐字段一致。

## 兼容性

- SQLite schema 仍为 `4111`；API 字段和类型不变。
- Parquet 原始日志格式不变，原始 DNS 日志不会因统计排除而删除。
- 复用现有 DuckDB `archive_stat_5m` / `archive_stat_meta` 派生表，不需要数据库迁移。
- 统计规则变更后，旧规则快照不再命中；在后台逐分区重建期间，尚未重建的归档走权威原始查询，已重建的归档使用规则匹配的快照，结果保持精确。
- 当前生产 89 个未过滤快照在升级后将被视为规则指纹不匹配，并以当前 12 条规则重新构建。按每分钟最多一个分区估算，全量重建至少约 89 分钟；重建期间会逐步命中，不必等待全部结束才可能有收益。
- Summary 精确 DISTINCT、Incidents 跨区间聚类和 TopN 仍走权威明细查询，本版本不声称这些阶段已被快照加速。

## 本地验证与本次修正

- 首次 QNAP `verify` 已成功安装依赖并完成 Vite 构建，但 `verify:release` 因 `src/lib/version.ts` 和部分版本断言仍残留 `v4.11.23` 而正确失败；升级脚本随后停止，生产容器未被替换。
- 已修正运行版本常量、服务器版本断言、release-assets / frontend / settings-contract 测试中的当前资产版本、README 当前候选说明及 IP 数据源 User-Agent。
- 本地 Node.js 22.16.0：所有 `.mjs` 文件 `node --check` 通过；规则快照纯逻辑测试与 release asset 验证测试合计 5/5 PASS。
- 本地环境无可用 Node 24、Vite 和 `@duckdb/node-api` 完整依赖，且 npm 安装在本地环境超时，**尚未完成全量 `npm test`、DuckDB 集成测试或 Docker 构建**。必须重新上传修正版 ZIP 和匹配的 QNAP 脚本后，再运行 `verify`；只有 Node 24 全量测试通过才允许 `upgrade`。
- ZIP 中的 `public/` 仍是源包继承的旧构建产物。`npm test` 必须先重新构建 `public/` 并通过 `verify:release`；Docker 多阶段构建也会从 `src/` 重新生成生产前端资产。

## 部署建议

先执行 QNAP 脚本 `verify`。通过后再 `upgrade`。升级脚本保留当前 `4.11.23-candidate` 镜像和原 `/data`，只在镜像构建成功、源码测试通过后替换容器；健康检查失败会尝试回滚程序镜像。数据库离线备份只包含 SQLite / DuckDB 文件，不包含完整 Parquet 副本，因此不要把程序回滚视为完整数据时间点恢复。
