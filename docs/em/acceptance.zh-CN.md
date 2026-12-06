# DNS Query UI EM-0/1/2 中文验收报告

最新结论为 **Conditional ACCEPT**。真实 QNAP 数据恢复及精确 J2 回滚已通过，WebKit 100 行 DOM P95 风险仍保留。冻结制品、浏览器、HTTP 与 QNAP 工具复核见下方 EM-2 Closeout 章节。

本次在 `engineering/em-0-2` 独立工作树实施。草稿以 J2 QA 分支为基线，只展示 EM 差异。GitHub 推送只触发独立实验工作流。现有 DNS 候选工作流和 DQI 发布工作流均保留，OCI 演练产物通过 Actions artifact 交付。 [Draft PR #15](https://github.com/wstxwd007/dns-query-ui/pull/15)

## EM-0 基线与参考审计

**通过。** 本地与 GitHub 均确认 J2 commit `2d588439767de3567b906b15d5dc2adf33e8e2e0`、tree `86f2eed2d09a6eee64f0c5984e506f2bb0bc11c2`。任务书记录已验收 Build Revision `r41128-9bc90d8e4062`、Schema 4111，以及 QNAP 镜像配置 ID `sha256:fabe46f783ab8646212285abbb448f9c9b3439ddde6446cdfc9779747413c520`。GitHub 的 J2 两条历史校验均为 success。远端 main 为 `2559052280a7afca9cea200c642a2281bf3bd3fb`，J2 仍存于 QA 分支。 [J2 Node CI](https://github.com/wstxwd007/dns-query-ui/actions/runs/47137874679) · [J2 Docker CI](https://github.com/wstxwd007/dns-query-ui/actions/runs/47361740398)

已读取 DNS UI、DQI 及参考仓库治理文件。SubtitleHub 固定 commit、许可证、工作流源码、运行日志、平台与 artifact 证据均已核对。参考侧正式提升仍待验证。现有 DNS 签名、Schema、设置备份、原生依赖及基准工具得到复用。 [参考映射](reference-map.md) · [机器可读基线](baseline.json) · [设计决策](decisions.zh-CN.md)

## EM-1 版本一致性与恢复

**功能验收通过。真实卷及已部署旧镜像回滚随后经 QNAP 实机通过。**

- HTTP 实测新入口资源字节与清单一致，错误 `rev`、错误内容 SHA、重复参数和旧 ETag 均无法取到新字节。健康和资产元数据禁止缓存。Linux 对已生成的全量资源校验通过。项目保留版本化入口文件名，缓存身份增加实际字节 SHA 与 SRI。
- Edge 158.0.4370.61，1440×900。在合成实例模拟服务端版本变化。设置页禁用应用内更新，未保存输入仍在；离线确认失败时零刷新；恢复连接后一次文档刷新取得原筛选；重复目标版本不再触发刷新。J2 已打开旧页面未包含更新提示逻辑，首次迁移须重新加载。
- Debian AMD64 Node 24.19.0 的 `npm run check`、生产构建、`npm run verify:release`、全量测试通过。已有的真实 DQI 候选渠道用例仍按其原条件跳过。签名拒绝、权限、隐私、排除规则、备注与 Guardian 相关回归实际通过。
- POSIX 合成冷备通过源目录字节核对、SQLite integrity_check/Schema 4111、DuckDB 读写、Parquet 列类型/分区/计数/边界核对。超预算、WAL 旁文件和篡改副本均被拒绝。恢复后继续写入并重启通过。相同冷备经精确 J2 源码运行后再次写入与重启也通过，保留 962 条热日志和 38 条归档记录作为该演练的初始状态。
- 本机 Windows 的 J2 全量运行暴露了 POSIX 权限和 pathname 相关失败。最终全量门禁使用 Debian 与 GitHub Linux 跑通。浏览器直接进入通知标签时另观察到 J2 已有的异步空状态错误，当前通过更新期间完整保留设置页避免应用内刷新打断编辑。 [冷备操作与回滚说明](cold-data.zh-CN.md)

## EM-2 原生构建与供应链

**通过。** 最终 Run `47539103926` 在北京时间 2026-12-06 00:03:32 完成。构建 commit `3e5d0c14582b9da3803ac3fdb7afeb42ab69c0dd`，tree `997d458e5fbbd4509cfcf9acbca64beda32afaf4`。Build Revision `r41128-ca0734cc0219`，两个平台的实际 UI 资产 SHA-256 同为 `6dba179fba689e6e2be91fdf8d348d4c763e32e50e53a9fe2923fafab4bf2e46`。 [最终运行](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926) · [镜像身份凭证](image-identity.json)

| 对象 | Digest |
|---|---|
| AMD64 运行 manifest | `sha256:16b4093f4090432899b6b0da9ee019d9ab7912f9b2879eea940b44b7669f61b9` |
| ARM64 运行 manifest | `sha256:c02dd51f3492e5c5df627ebc334ffde3c0e7bcbac5b6669d3151fdda04ae36c3` |
| 合成 OCI index | `sha256:e8f94b12c7df70d5bfe47acaa4935ef3547716b2bbadcb735024a11abdd816a7` |

- Web job 运行 Node 24 静态检查、`npm audit`、全量测试与生产构建，审计报告 0 项漏洞。一次构建后的 public artifact 按 ID 分发并验证 SHA-256。Node Alpine 基础 index 和两份基础子 manifest 均在凭证中固定。
- AMD64 记录 `X64 / x86_64`，ARM64 记录 `ARM64 / aarch64`。Docker daemon 与镜像运行架构匹配。两者分别安装各自锁定的 musl 依赖，容器内 Node v24.23.0、ABI 137、SQLite 3.54.1。实测 HTTP 上传、热库与归档查询、冷备、恢复后写入与重启、三次 SIGTERM 安全退出。
- 两种架构均对已按精确 manifest 装载的镜像执行 Trivy 0.70.0 漏洞、密钥与配置门禁。漏洞库 schema 为 2，更新时间北京时间 2026-12-05 21:13:38。OCI 校验核对 config、层、SPDX SBOM 与 SLSA v1 subject。合成 index 的运行平台恰为 AMD64 和 ARM64，保留两份绑定各自 manifest 的 attestation。
- 首轮 `47538508541` 保留失败证据。基础镜像自带 npm 的 `tar@7.5.22` 触发 HIGH 门禁，烟测因合成库初始化未设置采集令牌返回 401。修正移除实验运行镜像层中的 npm 和 Yarn，并为合成库设定令牌。第二轮 `47538974412` 验证通过，最终轮追加漏洞库元数据门禁后再次通过。 [首轮失败](https://github.com/wstxwd007/dns-query-ui/actions/runs/47538508541) · [中间复验](https://github.com/wstxwd007/dns-query-ui/actions/runs/47538974412)
- 最终各 job 时间为 web 97 秒，amd64 127 秒，arm64 99 秒，index 24 秒，作业合计 347 秒。首个 job 开始至最后一个完成共 256 秒，含两个原生 job 并行。大体积 OCI artifact 留存 1 天，平台证据和镜像身份凭证留存 90 天。

| Artifact | 字节 | GitHub ID |
|---|---:|---|
| `em-image-identity-1` | 1,072 | [15940562897](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940562897) |
| `em-oci-index-1` | 212,234,386 | [15940737279](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940737279) |
| `em-web-1` | 179,446 | [15939949614](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15939949614) |
| `evidence-amd64-1` | 8,804 | [15940816902](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940816902) |
| `evidence-arm64-1` | 8,793 | [15940279373](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940279373) |
| `native-amd64-1` | 108,344,956 | [15940767048](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940767048) |
| `native-arm64-1` | 103,885,951 | [15940907481](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940907481) |

## 合成性能复测

Windows 的分开采样出现较大尾延迟波动。随后在 Debian Node 24 固定合成输入与截止点，使用两个独立 Worker 交替执行 J2 与 EM。每个窗口 3 轮，每轮 2 次预热及 20 个 AB/BA 有效样本，业务摘要在全部配对中一致。首轮两个窗口超过 10%，三轮合并后各窗口的 P95 变化为 −6.34% 至 +6.20%。以下仅覆盖热状态下的进程内 Behavior，实际 HTTP、DOM、冷 OS 缓存与 QNAP 性能留待最终镜像验收。 [完整统计与输入摘要](performance-ab.json)

| 行数 | 窗口 | J2 P50 ms | EM P50 ms | J2 P95 ms | EM P95 ms | P95 变化 |
|---:|---|---:|---:|---:|---:|---:|
| 10,000 | 6h | 82.76 | 81.69 | 105.18 | 111.70 | +6.20% |
| 10,000 | 24h | 82.17 | 81.16 | 120.30 | 116.77 | -2.94% |
| 10,000 | 3d | 83.24 | 83.19 | 103.64 | 97.06 | -6.34% |
| 10,000 | 7d | 83.97 | 84.47 | 95.78 | 95.39 | -0.41% |
| 100,000 | 3d | 148.92 | 148.83 | 168.35 | 165.73 | -1.56% |
| 100,000 | 7d | 156.09 | 154.89 | 176.27 | 172.15 | -2.34% |

## 文件与 Commit 清单

| 阶段 | Checkpoint |
|---|---|
| EM-0 基线、参考映射 | `83c35a88f80195eab08ae5bee22dce1693780a03` |
| EM-1 身份与数据保护 | `5e566b7aa06177b8b01cdc5b954883915399a148` |
| EM-2 初始原生链 | `5861d86e2ce4c908e75251d24765c253cd03098e` |
| EM-2 运行时净化与合成采集修正 | `3af0f114f3667c09fda9304a2eafa77cb815ac5f` |
| EM-2 漏洞库证据 | `3e5d0c14582b9da3803ac3fdb7afeb42ab69c0dd` |

- 基线和治理文件包括 `docs/em/baseline.json`、`docs/em/reference-map.md`、`docs/em/decisions.zh-CN.md`、`docs/em/cold-data.zh-CN.md`、本报告、`docs/em/image-identity.json` 、`docs/em/performance-ab.json` 及 `SOURCE-SHA256SUMS`。
- 版本与资源文件包括 `.gitattributes`、`build-fingerprint.mjs`、`vite.config.ts`、`release-assets.mjs`、`public/build.json`、`public/index.html`、`public/assets/app-v4.11.28.js`、`src/App.svelte` 和 `src/components/Logs.svelte`。
- 服务与数据文件包括 `server.mjs`、`duck-log-store.mjs`、`log-worker-client.mjs`、`tools/cold-data.mjs`、`Dockerfile`、`tests/em-cold-data.test.mjs`、`tests/em-release-runtime.test.mjs`、`tests/frontend.test.mjs` 和 `tests/server.test.mjs`。
- 实验流水线文件包括 `.github/workflows/em-native.yml`、`Dockerfile.em-native`、`tools/em-load-oci.sh`、`tools/em-native-oci.py`、`tools/em-native-oci.LICENSE`、`tools/em-native-probe.mjs`、`tools/em-native-smoke.sh` 和 `tools/test-em-native-oci.py`。

## 未验项目与后续建议

- QNAP 使用真实冷备私有副本完成实机演练，生产保持原 J2，详见实机回执。
- EM-3 建议确认通知设置的异步空状态，再采集 100/500 行真实渲染与 Worker 时间。逐步处理导航、触控和虚拟列表，保留分页、筛选和详情语义。
- EM-4 建议在最终精确镜像执行 Chromium、Firefox、WebKit、冷热 HTTP 与 DOM A/B 及私有 NAS 恢复。应继续按签名数据库身份和业务 payload 验证 DQI。
- EM-5 建议将批准的 OCI index digest 提升流程独立设计与审查，核对目标 registry 子 manifest。当前 attestation 是构建绑定证据，签名与正式提升需另行验收。

## EM-2 Closeout 独立复核

**结论维持 Conditional ACCEPT。** 冻结 OCI、原门禁及本地功能矩阵的证据已闭合。真实 QNAP 数据恢复和原 J2 镜像回滚为 PASS，见下方实机回执。WebKit 100 行前端尾延迟有波动，保留实测差异。Closeout 使用原 artifact，后续提交只增加验收工具与记录。

### 源码、制品及留存

- 从 GitHub API 与本地 Git 分别核对 Run `47539103926` 的 `headSha` 为 `3e5d0c14582b9da3803ac3fdb7afeb42ab69c0dd`，tree 为 `997d458e5fbbd4509cfcf9acbca64beda32afaf4`。原报告 commit `fe5d12c3ce11e165f7e95e52c42b5412aa5ba5ea` 的父提交就是该构建 commit。差异只包括 `SOURCE-SHA256SUMS` 与三份 `docs/em/` 报告及凭证，业务、构建和工作流文件差异为零。Git 里的原镜像凭证与 Actions 文件逐字节相同。
- 通过 GitHub API 下载了最终 Run 的七份原始 ZIP，均匹配 API 提供的 SHA256 与字节数。留存目录为 `C:/codex/dns/qa-artifacts/em-2-closeout`，含 `SHA256SUMS.original-artifacts`、首轮扫描原件、原始镜像身份 JSON 和独立核验结果。最终 index ZIP `15940737279.zip` 的 SHA256 为 `732d3a04afe39faa81158a17f0adbbe165ed31df1e3763767ab85a6484781bd6`。OCI index 与架构 ZIP 的 GitHub 留存为 1 天，index 在北京时间 2026-12-07 00:03:25 到期。小型镜像身份与平台证据留存 90 天，API 显示于北京时间 2027-03-05 23:56:42 到期。 [最终 Run](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926) · [原始 index artifact](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940737279)
- 独立解析组合 index 和两份单平台 OCI，验证 descriptor size/digest、config、每架构 8 个压缩层和解压 diff ID、SPDX SBOM 与 SLSA v1 subject。每架构均解析到 28 个 SBOM 包，Provenance 的 builder 和锁定基础子 manifest 可与 Run 对应。两份单平台的核验结果和组合 index 一致。Web artifact 的 22 个资源通过实际 SHA256 检查。
- 原 AMD64 manifest 的 Config ID 为 `sha256:6e9b4b2cb236a701124a17bf58d32e7f138ca8cfed4a5fc40b07eceea91acafa`。本地从原 index 转出的 Docker-load tar SHA256 为 `9593294c2fed6e66f58f2f3c992ef148cdc4c54176515e42ab6d60b823aa266f`，导入后的 Docker image ID 与原 Config 完全相同。ARM64 Config ID 为 `sha256:e2a3fc3e12b794ad3de44e634b48a29590e96c3d95414593a6b5cf91e4704b84`。镜像 ID、平台 Manifest 和 index digest 分别核对。
- Provenance 内部声明绑定了精确制品，GitHub ZIP 摘要提供了从该 Run 下载后的字节校验。检查未覆盖独立平台签名验证、构建控制面的不可伪造性或平台硬化和隔离审计。本次不给出 SLSA 等级认定。 [SLSA Build 要求](https://slsa.dev/spec/v1.2/build-requirements) · [BuildKit Provenance 说明](https://docs.docker.com/build/metadata/attestations/slsa-provenance/)

### Trivy 门禁

首轮每架构 19 条 HIGH，均出自基础镜像自带 npm 的 `tar@7.5.22`。最终每架构 0 条所配置门禁的漏洞、密钥与配置发现。首次和最终的 Trivy 步骤逐字一致，保留同一固定 Action、`HIGH,CRITICAL`、`ignore-unfixed: false`、退出码 1 和三类扫描器。两个构建树均无 Trivy 忽略文件或配置覆盖。修复通过重新物化实验运行镜像文件系统移除了 npm/Yarn 工具及缓存，保留实际运行依赖。最终 Trivy 用 0.70.0 及 DB schema 2，JSON `ArtifactName` 与各原 manifest digest 一致。 [首轮 Run](https://github.com/wstxwd007/dns-query-ui/actions/runs/47538508541) · [最终 AMD64 报告](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940816902) · [最终 ARM64 报告](https://github.com/wstxwd007/dns-query-ui/actions/runs/47539103926/artifacts/15940279373)

### 三浏览器与既有通知设置缺陷

Playwright 1.65.2 通过仅转发 TCP 的回环连接访问最终 AMD64 容器。Chromium、Firefox、WebKit 在 1440 明亮、768 暗色和 390 暗色的 9 组中均通过日志筛选、第二页、详情打开关闭及筛选保留检查，页面无非预期横向溢出。每引擎、每档 20 组成对测量。下表时间从 HTTP 响应结束到可观测的 DOM 行更新完成，包含测试轮询调度，可与资源计时的 HTTP 部分分开观察。

| 浏览器 | 行数 | J2 DOM P50/P95 ms | EM DOM P50/P95 ms | EM DOM 节点 |
|---|---:|---:|---:|---:|
| chromium 159.0.8154.6 | 100 | 97.95 / 165.50 | 92.60 / 138.80 | 4699 |
| chromium 159.0.8154.6 | 500 | 506.40 / 630.40 | 516.00 / 625.50 | 18105 |
| firefox 159.0 | 100 | 119.50 / 179.00 | 118.00 / 170.00 | 4867 |
| firefox 159.0 | 500 | 605.00 / 900.00 | 584.00 / 790.00 | 18441 |
| webkit 27.2 | 100 | 118.50 / 154.00 | 122.50 / 180.00 | 4867 |
| webkit 27.2 | 500 | 810.00 / 1078.00 | 856.50 / 1045.00 | 18441 |

直接进入通知设置，延迟实际 `/api/notifications` 响应 350 ms，三引擎均在 J2 和 EM 上复现对空对象读取 `channels` 的异常。两版本的 `src/components/Settings.svelte` 完全相同。建议在设置表单依赖数据就绪前使用加载或失败重试状态，并补直达场景回归。本次仅记录。WebKit 100 行 DOM P95 从 154 ms 到 180 ms，应在专用安静环境复测，其他引擎和档位见表。

### HTTP 成对性能与业务结果

Debian WSL 上使用同一份合成 100,000 行输入，热库 96,191 行，归档 3,809 行。以冻结 AMD64 的原始 Config ID 运行 EM。J2 对照为 `2d588439767de3567b906b15d5dc2adf33e8e2e0` 的完整源码和提交内 UI 资产，运行于同一 Node/Alpine 环境，锁文件与 EM 一致。本机未取得生产 J2 Config ID，源码对照不会冒充该镜像。应用冷缓存用独立 dashboard 键与 Behavior refresh，热缓存要求真实 HIT。测试未清空宿主 OS 页缓存。三轮每档各 20 对、交替 AB/BA，两次预热，全部记录实际状态、字节数与业务投影摘要。

| 请求 | J2 P50/P95 ms | EM P50/P95 ms | P95 变化 | 业务投影完全一致 |
|---|---:|---:|---:|---:|
| health | 2.71 / 4.42 | 2.83 / 4.26 | -3.62% | 60/60 |
| query-hot-100 | 126.00 / 158.19 | 125.89 / 175.05 | +10.66% | 60/60 |
| query-hot-500 | 151.73 / 260.94 | 150.35 / 217.16 | -16.78% | 60/60 |
| query-archive-100 | 139.09 / 200.58 | 135.54 / 192.93 | -3.81% | 29/60 |
| dashboard-cold | 343.73 / 511.51 | 357.21 / 515.89 | +0.86% | 60/60 |
| dashboard-warm | 3.51 / 5.38 | 3.56 / 4.35 | -19.14% | 60/60 |
| behavior-cold | 275.89 / 359.95 | 275.68 / 337.14 | -6.34% | 60/60 |
| behavior-warm | 3.52 / 5.25 | 3.59 / 4.07 | -22.48% | 60/60 |

归档投影的顺序差异另做 20 对复核。两版本的记录成员、时间序列、统计及分页元数据 20/20 一致，变化仅出现在相同时间戳内的返回顺序。现有排序对时间并列没有第二排序键，本次保留该行为。热库 100 行在三轮合并观察到 P95 +10.66%。浏览器与恢复任务结束后再做 40 对，热库 100 行的 P50/P95 为 J2 98.78/113.73 ms、EM 100.13/122.27 ms，P95 +7.50%。同批冷 Behavior 40 对的 P50/P95 为 J2 240.49/331.99 ms、EM 242.12/316.66 ms，P95 −4.62%。两场景业务投影皆为 40/40 一致。

首轮串行 dashboard 各采集 207 个 Worker stage。J2 与 EM 的队列 P50/P95 都为 0/0 ms，执行 P50/P95 分别为 20/78 ms 和 19/79 ms。Node 峰值 RSS 为 358080/360848 KiB，采样后容器内存为 94.59/93.92 MiB，CPU 瞬时读数为 0.02%/0.00%。这些资源数值仅对应本地当前测量。真实 NAS 的 I/O、资源峰值与延迟仍待运行。

### QNAP 与交付

一次性包 `EM-2-QNAP-Closeout-47539103926.zip` 的 SHA256 为 `ece81c472abca72ea5d43e671ca8776aa43d22817468c9b1d5b6e8cfe1ac7abe`。与原始 OCI ZIP 分开传送，操作员在 QNAP 输入既有冷备目录及原 SHA256 清单。工具使用持久化私有目录，最初工具包默认 4 GiB 展开限制和按实际大小计算的可用空间校验。验收从原 archive 及 manifest 导入，核对 Config ID，以断网隔离容器查询、合成写入、SIGTERM、重启，随后用原 J2 精确镜像验证。 [QNAP 使用说明](closeout/README.zh-CN.md)

Debian 合成演练已从独立 tar 验证 SHA256，实际走完 EM 冷备恢复、查询、合成写入、两次安全退出和重启读取。错误 SHA 和过小预算均拒绝，原 tar 再核验通过。因本机无原 J2 镜像，按设计返回退出码 3 并显示 `EM_PASS J2_ROLLBACK_PENDING_EXACT_IMAGE_ABSENT`。上述 PENDING 仅是 Debian 演练当时的本机状态，真实 QNAP 结果已另行通过。 [机器可读复核摘要](closeout-evidence.json)

### QNAP 最终实机回执

**真实数据库恢复 PASS。精确 J2 镜像回滚 PASS。** 以下来自操作者提供的 NAS 终验回执，未读取 NAS 私有数据。

- 证据目录为 /share/ZFS18_DATA/Container/docker/em-2-closeout.XXfIWBXi
- BACKUP_LOGICAL_GIB=6.11，REQUIRED_DISK_GIB=19.32
- EM_PASS J2_ROLLBACK_PASS
- PRODUCTION_IDENTITY_UNCHANGED，CLOSEOUT_EXIT_CODE=0

生产容器仍使用原 J2 精确镜像。WebKit 100 行 DOM P95 +16.9% 的历史尾延迟信号继续记录，整体维持 Conditional ACCEPT。本次 QNAP 工具升级未替换已冻结的 EM-2 镜像。

QNAP v2 工具在 Debian 上通过宿主 Python、残缺 Python 模拟后的独立辅助容器，以及 Dry-run 演练。两条路径均从同一冻结 OCI 导入并通过合成数据恢复。新包 EM-2-QNAP-Closeout-47539103926-v2.zip 的 SHA256 为 `003dba749a725d6903972a7a8ca6b0ea8dd170eb7948d55f51a6c7bf87e861bf`。


EM-3 源码、三浏览器回归与成对性能结果见 [EM-3 中文验收报告](acceptance-em3.zh-CN.md)。
