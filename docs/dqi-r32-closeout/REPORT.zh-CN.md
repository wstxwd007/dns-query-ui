# DNS Query UI R3.2 收口开发交付

日期：2026-11-04（北京时间）。本轮以已交付完整源码 a9989cb 为起点，保留三端页面及DQI v0.4.1；版本v4.11.27，主Schema4111，最终构建 r32-fdf3f1439e9a。没有连接QNAP生产环境，没有发布镜像、Release或Artifact。

## 本轮实际结果

修复同步代码的具体诊断缺口：分页有界、API下载错误保留具体状态、CDN地址失效与PAT权限区分、TLS阶段/凭据错误单列、下载ID精确校验，页面按reasonCode展示中文建议。新增使用同一实际下载链路的NAS本地只读诊断命令；完整验证固定候选后清理临时文件，不切换缓存。同步失败不影响已有缓存、采集、正式分析或儿童守护。

本地性能工具将refresh、reuse HIT、reuse MISS、未知分开统计，不再把第二次请求自动称为热缓存；输出每次耗时、缓存状态、查询数及采样RSS，不保存响应中的域名/IP/设备资料。格式更新为dqi-local-api-performance-v2，仅此独立CLI报告改变，业务API不变。

三轮独立诊断为每格每版36个refresh样本，12组合正式字段逐对相同。新SQL与上一轮相同，本轮新对照P95均下降7.62%–40.93%，最大refresh265.71ms，未复现旧秒级长尾。**这不能证明旧长尾已修复**：上一轮全部不利原始数据仍保留，整体性能门禁继续WARN。当前能做的代码/回归已交付；真实QNAP运行、私有GitHub在线网络与真机视觉不能冒充完成。

## 测试

- 应用最终全量 **201/201 PASS**（0 skip），包含前端构建与release校验。
- DQI原源码重跑 **74/74 PASS**；本轮未改规则、来源、pin或候选数据库。
- 新同步测试以网络响应替身连接六份真实候选ZIP（033/040/041×两profile），走列表/工作流/重定向/下载/完整SQLite及来源身份校验；覆盖28个HTTP阶段/状态组合、分页上限、错误重定向/ID、损坏ZIP、TLS和默认关闭。不使用真实PAT，不访问私有仓库。
- 本机缓存与在线失败独立、候选禁用/回退、Guardian及正式字段不变的原有回归继续通过。
- 中文错误原因与底层错误码并列展示的真实Svelte DOM回归通过；不宣称真机视觉验收。
- 独立解压验证、public干净重建一致性、ZIP CRC/路径/逐文件SHA详见交付记录。

## 修改文件

运行时代码：dqi-github-source.mjs、dqi-sync-status.mjs、src/components/DqiSettings.svelte、Dockerfile（加入诊断CLI）。工具：新增tools/dqi-github-diagnose.mjs、tools/dqi-r32-http-diagnose.mjs，修正tools/dqi-local-api-benchmark.mjs。新增同步/本地性能测试及六份固定ZIP测试材料，补充页面测试。public已重建；具体改动与差异见changed-files.txt和closeout.patch。

主server、SQL、DuckDB、Worker、采集、排除规则、正式归属、风险规则、Guardian、依赖锁与DB fixture逐字节不变，compatibility.json列明哈希。主Schema4111、actual=total-blocked、所有业务API和安全决策保持兼容。新增的是独立只读CLI和内部错误原因码，不是第二套DNS查询链路。未签名DQI继续只补充服务关联线索。

## 交付与限制

完整包内含最新应用源码ZIP、public生产资产、DQI完整源码ZIP、两profile候选数据库ZIP、独立验证ZIP、中文报告/许可审计/升级回滚说明、SHA256。原R3.2及上一轮性能报告作为历史证据保留，当前说明以本文件及ACCEPTANCE为准。候选库/源码包保持原SHA，不以改名伪造新数据。

**NOT TESTED**：真实QNAP构建/升级/回滚/长期负载、实际Docker镜像运行、真实私有GitHub在线同步、真机视觉/触屏/旋转、独立人工实网准确率。真实DNS验证只在NAS本地聚合，禁止上传原始日志、IP、设备资料及域名明细文件。需要上线前验证这些项目，但当前开发交付不以获取生产权限为条件。
