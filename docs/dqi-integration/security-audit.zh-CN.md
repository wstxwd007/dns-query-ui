# v4.11.27 Candidate R1 安全审查

审查时间：2026-10-31（当前开发环境）。范围：新增 DQI 加载、控制、证据 API 与前端、继承的 Docker 配置和锁定依赖。该文件记录实际结果和未完成项目，不等同正式生产安全认证。

## 已验证的限制

- 默认不开 DQI；生产路径不满足隔离路径门槛。候选包、样本包、未签名和未知 schema 均拒绝进入生产。可信发布者表冻结且为空，无 env/HTTP 公钥注入。
- Ed25519 验签函数已实现，但生产加载硬关闭。尚无已授权、已固定公钥和经过验证的正式签名包，因此不声称生产信任链已验收。
- 原 R1 loopback socket/Host、Basic、token、Origin/forwarding 拒绝、30 分钟门槛复用；新增候选 overlay 同样不能超出该会话时长。
- 数据库/伴随资产固定 17 项完整清单，单文件 32 MiB、总量 64 MiB；绝对/穿越路径、符号链接、硬链接、异常文件拒绝。来源只读校验后复制入私有 staging，再完整复验。按完整内容语义身份、profile、层级哈希复算 classification_id，另有批准 ID 固定，不能靠重写 unsigned 文件哈希伪造内容。
- SQLite 只读、query_only、trusted_schema=OFF、禁用扩展，拒绝 WAL/SHM/journal、异常 schema、view/trigger/生成列；固定 prepared lookup，无任意 SQL 接口。
- 只读查询独立 Worker、单个批次 500、整体 5,000，缓存最多 10,000；超量和超时不做部分可信分类。50,001 输入拒绝测试通过。Worker 超时终止，原业务结果保留。
- 状态/错误不回显路径或请求正文；Evidence 必须认证、已启用隔离候选、单域、60/min、100 evidence；细节按需读取。未将家庭 DNS、IP、备注、排除规则或完整日志送至外部服务。
- staging → rename → 原子 pointer，上一 release 保留；失败不暴露半套库。指针采用原子可见性，不宣称已完成断电 fsync/文件系统故障注入验证。

对应测试见 `dqi-adapter-reference.test.mjs`、`dqi-hardening.test.mjs`、`dqi-integration.test.mjs`、`dqi-oracle.test.mjs`、`dqi-ui.test.mjs`，测试中涉及的域名仅为公开规则或合成值。

## npm audit 实测

未执行 `npm audit fix`，没有升级无关依赖。与完整 v4.11.26 基线对照，package-lock 除版本元数据外完全相同，包含版本和完整性锁定信息。

| 包 | audit 等级 | 所在依赖范围 |
| --- | --- | --- |
| @sveltejs/vite-plugin-svelte | low | dev，直接 |
| @sveltejs/vite-plugin-svelte-inspector | low | dev，间接 |
| deepmerge | low | dev，间接 |
| devalue | high | dev，间接 |
| nanoid | high | dev，间接 |
| postcss | moderate | dev，间接 |
| source-map-js | high | dev，间接 |
| vite | high | dev，直接 |

`npm audit --json`：退出码 1，**8 项**（low 3 / moderate 1 / high 4 / critical 0），因此全依赖安全审计是 **FAIL / 有遗留风险**，不能列为“全安全通过”。

`npm audit --omit=dev --json`：退出码 0，当前生产依赖树 **0 项已知审计告警**。这只说明此次 registry audit 输出，不表示漏洞不存在，也不消除构建阶段 dev 依赖风险。原始 JSON 随验证包保存。

## Docker 遗留与未验证

原 Dockerfile 的 `ENV INGEST_TOKEN=[旧默认 Token 已移除]` 继续存在。该构建默认值可从源码/镜像元数据看到，会触发曾报告的 `SecretsUsedInArgOrEnv`，本轮未把它描述为已解决。服务端也继承该默认值，单独删 Docker ENV 不能完成迁移。后续应独立迁移到运行时秘密注入并轮换 token，评估兼容性；本轮不改生产配置。

本环境无 Docker 可执行程序，因此未实际运行本轮 Docker build/BuildKit lint，也未生成、推送或部署镜像。Dockerfile 已包含全部新增运行时模块，并在 UI build stage 重新构建/校验 public；仍需 QNAP 单独构建运行验收。

候选 source/license 中 `redistributable=false`、未签名等限制保留；未通过正式授权审查，不可拿候选包公开分发或用于生产自动更新。本交付不向 GitHub、CI 或镜像仓库上传规则或家庭数据。

## 剩余门槛

可信发布者/规范签名格式与正式加载器、来源授权、全量 Unicode/IDNA2003 等价证明、真实数据语义准确率和覆盖率、QNAP 首启/升级/旧数据、实际归档同机原版对照与高并发性能、浏览器布局验收均未由本轮完成。当前结论为：允许进行本地隔离预览验证，**禁止生产启用**。
