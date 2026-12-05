# DNS Query UI EM-0/1/2 中文验收报告

本次在 `engineering/em-0-2` 独立工作树实施。草稿以 J2 QA 分支为基线，只展示 EM 差异。GitHub 推送只触发独立实验工作流。现有 DNS 候选工作流和 DQI 发布工作流均保留，OCI 演练产物通过 Actions artifact 交付。 [Draft PR #15](https://github.com/wstxwd007/dns-query-ui/pull/15)

## EM-0 基线与参考审计

**通过。** 本地与 GitHub 均确认 J2 commit `2d588439767de3567b906b15d5dc2adf33e8e2e0`、tree `86f2eed2d09a6eee64f0c5984e506f2bb0bc11c2`。任务书记录已验收 Build Revision `r41128-9bc90d8e4062`、Schema 4111，以及 QNAP 镜像配置 ID `sha256:fabe46f783ab8646212285abbb448f9c9b3439ddde6446cdfc9779747413c520`。GitHub 的 J2 两条历史校验均为 success。远端 main 为 `2559052280a7afca9cea200c642a2281bf3bd3fb`，J2 仍存于 QA 分支。 [J2 Node CI](https://github.com/wstxwd007/dns-query-ui/actions/runs/47137874679) · [J2 Docker CI](https://github.com/wstxwd007/dns-query-ui/actions/runs/47361740398)

已读取 DNS UI、DQI 及参考仓库治理文件。SubtitleHub 固定 commit、许可证、工作流源码、运行日志、平台与 artifact 证据均已核对。参考侧正式提升仍待验证。现有 DNS 签名、Schema、设置备份、原生依赖及基准工具得到复用。 [参考映射](reference-map.md) · [机器可读基线](baseline.json) · [设计决策](decisions.zh-CN.md)

## EM-1 版本一致性与恢复

**功能验收通过，真实卷与已部署旧镜像回滚待验。**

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

- QNAP 的真实私有冷备卷、实际已部署的 J2 镜像回滚，以及 NAS 权限与磁盘额度仍待单独授权后隔离验证。保留现有生产镜像和原卷，当前报告的恢复结论来自合成副本。
- EM-3 建议确认通知设置的异步空状态，再采集 100/500 行真实渲染与 Worker 时间。逐步处理导航、触控和虚拟列表，保留分页、筛选和详情语义。
- EM-4 建议在最终精确镜像执行 Chromium、Firefox、WebKit、冷热 HTTP 与 DOM A/B 及私有 NAS 恢复。应继续按签名数据库身份和业务 payload 验证 DQI。
- EM-5 建议将批准的 OCI index digest 提升流程独立设计与审查，核对目标 registry 子 manifest。当前 attestation 是构建绑定证据，签名与正式提升需另行验收。
