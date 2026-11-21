# v4.11.27 Candidate R1：DQI 服务归属证据隔离预览

版本：`4.11.27`。本包从完整 `dns-query-ui-4.11.26-dqi-coverage-r1-source` 修改，保留原评分、Guardian、统计排除、Dashboard Snapshot、SQLite Schema 4111 和日志 Worker。DQI 默认关闭，仅在原 Behavior 结果完成后附加证据，未替换 `describeDomain()`。

当前可交付代码和隔离验证工具；**生产仍不可启用**。两份 v0.3.3 库均 unsigned、candidate_only、sample_data_only。签名验签函数已采用 Ed25519 和不可运行时注入的公钥表；当前公钥表为空，正式加载路径未放行，也未宣称已完成可用的发布者信任链。用户同意不能跳过签名、授权和真实数据性能门槛。

## 本地验证

需要 Node 24、Python 3.12；不额外安装 Python 第三方库。

```sh
npm ci
npm test
python -B -m unittest discover -s tools/tests -v
python -B tools/dqi-create-oracle.py
npm run build
npm run verify:release
node tools/dqi-local-acceptance.mjs
node tools/dqi-ui-example.mjs
```

`tests/fixtures/dqi-v033` 是原完整基线已有的公开规则候选包，用于隔离测试；不是家庭数据，也不能作为生产数据库。完整许可证/上游信息随原包保留，不代表已通过正式分发授权审查。`ui-example.html` 用实际 Svelte 组件构建，包含公开 `jd.com` 和合成未匹配/歧义情形；没有外部网络请求。可在本地浏览器打开、选择域名、展开依据、切换隐私和明暗主题。它是界面示例，不是浏览器视觉验收证据。

## QNAP 隔离构建与预览

以下命令由操作者在独立解压目录执行，不会停止、替换或升级生产容器，不包含镜像 push。`CN_ROOT` / `FULL_ROOT` 应替换成最新两份完整候选包的绝对目录，目录顶层含 `candidate-bundle.json`。**不要指向生产 `/data` 或其共享目录。** Docker 和基础镜像必须可用。

```sh
sh tools/qnap-dqi-integration.sh verify
sh tools/qnap-dqi-integration.sh build
sh tools/qnap-dqi-integration.sh start-synthetic /absolute/cn-priority /absolute/full
sh tools/qnap-dqi-integration.sh status
sh tools/qnap-dqi-integration.sh enable cn-priority
sh tools/qnap-dqi-integration.sh enable full
sh tools/qnap-dqi-integration.sh rollback
sh tools/qnap-dqi-integration.sh disable
sh tools/qnap-dqi-integration.sh benchmark
sh tools/qnap-dqi-integration.sh stop
sh tools/qnap-dqi-integration.sh resume
```

镜像只使用新标签 `wstxwd007/dns-query-ui:4.11.27-dqi-integration-r1-candidate`；容器名固定 `dns-query-ui-dqi-integration-isolated`。若容器已存在，启动脚本拒绝覆盖。默认网络 `none`，整个应用根只读，独立 `/tmp/dqi-isolated-host-integration-*` 数据目录可写，两份候选来源只读挂载。CPU/内存/进程数有界，不挂载生产 `/data`。合成初始化完成后写入私有 marker，停止/恢复不会重新灌入数据；恢复后 DQI 仍默认关闭，需再次显式启用。R1 30 分钟会话到期后证据停用，须重启隔离容器重新开始。

需要浏览器查看时，从**尚不存在该隔离容器**的状态使用：

```sh
sh tools/qnap-dqi-integration.sh start-preview /absolute/cn-priority /absolute/full
```

此选项使用隔离容器的 bridge 网络，仅发布 QNAP `127.0.0.1:18027`，不发布 LAN/WAN 端口。通过现有 SSH 连接做本机端口转发，例如 `ssh -L 18027:127.0.0.1:18027 YOUR_QNAP`，访问 `http://127.0.0.1:18027`。Basic 用户和随机密码只在脚本输出的私有 run 目录 `isolated.env` 中本机查看；不要分享该文件。候选启用/切换必须由 `docker exec` 内的本地命令完成，浏览器带 Origin 的控制请求仍会被 R1 拒绝。预览模式具备容器出站网络能力，但 DQI 不联网，harness 关闭学习自动更新和通知轮询。

原 Coverage R1 脚本及其标签保留原样，用于原有验证；本轮使用上述新脚本，避免误操作旧标签。

## 已有离线旧数据副本

只接受预先存在、干净停机生成且经操作者确认的独立一致性副本；脚本不会自动停生产、复制在线数据库或制造生产快照。沿用 R1 `CONSISTENT-COPY.json` 声明和逐文件哈希校验，最大 512 MiB。声明不能替代操作者的一致性责任。

```sh
sh tools/qnap-dqi-integration.sh start-copy /absolute/cn-priority /absolute/full /tmp/dqi-consistent-copy-EXAMPLE
```

先校验只读备份，再复制到新建的可丢弃隔离目录后复验。该选项不开放浏览器端口，可在容器内运行状态和 benchmark。大于预算的真实归档性能验收需要单独制定本地方案，本脚本不会擅自扩大访问生产数据。

## 禁用、证据回退与 UI 回退

- `disable` 关闭 Worker 和情报缓存，原 Behavior 缓存不清空；原字段继续工作。
- `rollback` 重新校验上一 release 并原子切换指针；不删当前或上一数据库。重启后不会自动启用 pointer 中的情报。
- 原容器/旧 UI 始终保留。要回到旧 UI，停止本隔离容器，使用原容器已有访问地址；本脚本不会重建或启动生产容器。未来正式升级需另行批准和验收，不在本任务中执行。
- 不删除 `/data`、备份或 private run 目录。`stop` 保留所有数据，不含强制清理命令。

## 数据、缓存和限额

仅对同一次 Behavior 响应中已经产生的服务/新域名代表样本去重处理，不逐原始 DNS 行查库。单个 reader 批次最多 500 个域名，整体附加预算 5,000；超限整体不附加，不能把截断结果当覆盖率。主分类缓存包含规范化域名、classification_id、本地规则/学习版本和 UTC 日期，最大 10,000。相同 Behavior 对象有派生缓存。只在首次启用/切换时校验和复制整库，查询复用专用 Worker 的只读连接。

匹配默认 1 秒、加载默认 5 秒超时，Worker 隔离并限制 V8 heap；失败停用外部证据，原结果继续返回。两个并发附加请求可能让后一个得到 `DQI_BUSY` 的中性不可用提示，避免排队拖慢旧业务。该实现未获得真实归档高并发性能通过结论。

原始依据接口单域名、每分钟最多 60 次、每域最多 100 条；所有实际匹配的 evidence 均保留在 reader 结果，超上限拒绝而非截断。没有任意 SQL、路径上传、在线更新或公钥注入接口。生产默认关闭时不创建 DQI Worker、不打开候选库、不改日志库或快照。

## 验收边界

本机代码/DOM/合成归档测试结果见 `development-report.zh-CN.md`、`test-results.json`、`local-benchmark.json`；安全问题见 `security-audit.zh-CN.md`。QNAP 镜像实际构建、首次启动、升级、旧数据、真实归档同机原版/候选 p50/p95 与浏览器布局/加载尚未由本轮环境验证。使用 `acceptance-template.json` 本机填验收结果；不得上传家庭域名、客户端 IP、备注、排除规则、私有 CSV/env、完整请求或未脱敏日志。
