# DNS Query UI R3.2 性能修正版候选开发报告

日期：2026-11-03（北京时间）。唯一代码起点为本对话已交付的 R3.2 完整源码，Git 基线 `88a4e67`，原构建 `r32-08f2720aef6f`。当前兼容版本仍是 v4.11.27 / R3.2-candidate；本次构建为 `r32-ad5196e1adf1`。没有退回旧 v4.11.3，也没有据历史聊天猜测当前代码。现场正在运行的镜像本轮未检查，升级/回滚按现场实际镜像 ID 记录。

## 根因

R3.2 原记录中稳定 DQI 附加耗时通常不到1毫秒，而正式分析三条SQL的执行和队列耗时占主要部分。域名查询原绑定约600个参数，历史域名与历史实际域名分别扫描同一范围。继续核对锁定的 @duckdb/node-api 实现，`runAndReadAll(sql, params)` 每次准备、绑定、执行并销毁语句，反复解析/准备也有成本。旧P95存在明显波动，不能仅凭某格百分比断言是DQI数据库导致。

本轮先做参数/扫描优化，再用独立原生语句试验验证复用计划收益，最后增加有界的只读计划缓存；两轮测量全部保留，最终结论只使用最终代码记录。前一轮参数优化仍有回归，没有被删除或改写成通过。

## 修改内容

- 原规则列表由数百个独立native参数改为绑定JSON数组，DuckDB读取同一 domain/exact 值；现有 exact 与 label suffix 判定表达式未改。保留原生UTF-8绑定对孤立UTF-16代理项的替换行为，异常Unicode和引号不能改变匹配或SQL结构。样本域名查询参数由598降至16，数量随原排除/守护配置变化。
- 历史域名按客户端/域名分组，同时记录是否有非拦截请求；历史实际域名从同一结果产生。原窗口、排除过滤器、空/无效域名口径、新域名率和实际解析分母均保留。
- 在原Log Worker/同一DuckDB连接内增加 `behaviorAll` 只读入口，最多保留12条原生执行计划。每次清空旧绑定、绑定新参数并重新读当前数据；不缓存查询结果。归档改写、视图刷新、保留期、重置、关闭时销毁计划，错误计划移除。普通Logs/Dashboard/Maintenance/ingest仍走原方法。
- 增加冻结旧实现、真实数据库逐字段对照、计划生命周期测试、同Worker交替AB/BA基准及独立源码HTTP基准。旧“并发refresh只扫描一次”的测试改为拦截新的只读入口，原单次扫描与HIT/MISS断言保留。
- 重新生成public资产与构建指纹。当前Dockerfile保留源码中已有的双阶段UI构建和revision校验，未更改依赖或部署结构。

## 修改文件

运行代码仅 `behavior-analytics.mjs`、`duck-log-store.mjs`、`log-worker-client.mjs`；验证代码为 `tests/behavior-performance.test.mjs`、`tests/server.test.mjs`、`tests/fixtures/r32-behavior-reference.*`、`tools/dqi-r321-*.mjs`。其余是生产资产、报告及入口说明。完整列表与代码差异在 changed-files.txt / performance-fix.patch。原R3.2源码和交付包保留。

## 测试结果

`npm test` **193/193 PASS**，无跳过，包含前端构建和release校验。新增5项测试覆盖：冻结R3.2源SHA；热库/Parquet、5种窗口、5类排除、学习分类及Guardian开关的40组完整业务JSON对照；同SQL改变自定义JSON规则和排除值、Unicode/NUL/引号/恶意相似后缀、空数据；计划12条上限、重新绑定/失败恢复/非SELECT拒绝、热写入、Parquet二次归档、部分保留与重置失效。

最终代码同Worker配对中，12个模式/窗口组合的配对耗时变化中位值均下降约19%–29%；full7d配对P95 894.465→789.265 ms（-11.76%）。受控交替HTTP full7d P95 557.249→475.767 ms（-14.62%），配对变化中位值 -25.17%。三轮独立HTTP进程采样RSS峰值中位数 415,358,976→405,647,360 bytes。

**整体性能验收仍为 WARN**：分开启动的HTTP对照仍有显著回归，同Worker配对及受控HTTP也有部分P95回归；完整正负结果全部保留，不能据某一方法的改善宣布全部修复。详见 PERFORMANCE.zh-CN.md 与 performance-summary.json。十万条扩展场景同样逐字段一致，结果单列，不冒充真实NAS。

新旧配对每次都校验完整业务结果，只有DQI耗时诊断字段不参加哈希；HTTP单独检查三条查询及actual=total-blocked。预热与reuse MISS均独立保留，不能将refresh称为磁盘冷启动。完整日志/原始样本/CPU与RSS解释、历史失败轮次及本地复现工具在独立验证包。

## 数据/API兼容性

主SQLite Schema **4111**，无迁移。Technitium→ingest→原Worker→DuckDB/Parquet→REST→Svelte主链路保留；统计排除只影响原统计，不删原始日志。actual=total-blocked、正式归属、评分、Guardian与备注/通知/快照决策保留。公开REST响应结构和行为查询数3不变；新增状态只供内部Worker测试/诊断使用，不新增外部接口。

DQI数据库仍为原0.4.1候选，Schema3/旧版兼容、classification pin、来源和许可、GitHub版本/profile/last-good缓存、默认禁用及未签名候选安全限制均未改。没有增加来源或放宽域名边界，没有把候选用于安全判断。兼容SHA审计见 compatibility.json。

## 遗留风险

真实QNAP性能/内存预算、生产升级回滚、Docker构建/运行/架构、私有GitHub在线同步根因、独立人工识别准确率均 **NOT TESTED**。本轮没有连接或修改QNAP，没有发布镜像、Release或Artifact。UI源代码沿用R3.2，真实浏览器/真机视觉仍不是本轮实测结果。

计划缓存依赖原Worker串行执行，归档/保留期等生命周期回归已覆盖；真实NAS仍须检查长时间运行、归档切换和内存预算。配对统计与HTTP测量用途不同，不合并成“整体加速率”，不做统计显著性保证。DQI关联问题可禁用候选；本轮查询/计划缓存问题应回滚实际旧镜像，不清空/data。

## 真正值得后续处理的问题

在NAS本地完成相同负载的24h/7d与归档切换验收；用原隐私保护工具在本地做真实全量覆盖和独立人工holdout；继续核对私有GitHub artifact_list/下载超时。现有证据不足的产品归属继续保持原provider/unmatched，不扩大规则来提高命中。具体升级与回滚命令见 QNAP-UPGRADE.zh-CN.md。

追加1,000条小样本发现原R3.2设备排序在状态、守护关注、评分、实际量和总量完全并列时没有最终排序键。旧新结果仅有这类设备的数组顺序差异；按客户端身份对齐后所有字段相同。验证工具仅在完全并列组内按clientIp归一，不改变运行时排序，不删除字段；计数或非并列排序变化仍会失败。已补真实数据库回归。已存性能记录当时严格JSON哈希一致，未为本次工具补强重写原始测量。
