# SubtitleHub Native-Fix5 参考映射

GitHub API 返回 commit `92ff9f94ee81593ce98289f944f0a7f0c6b347f5`，tree `3a0879f68635c7d6e647eb1e3cfaebb5b73afd85`。本机 SubtitleHub checkout 的 origin 已核对，指定对象通过 GitHub 固定 ref 读取。已查阅该提交的协作规范、架构、API、Docker 发布、备份及浏览器配置。表内路径均来自该提交。代码许可证为 MIT，版权归 SubtitleHub contributors。移植代码保留原版权和许可声明。

| 参考源路径（上述 commit） | DNS 目标 | 决策及差异 |
|---|---|---|
| `.github/workflows/native-build-rehearsal.yml` | `.github/workflows/em-native.yml` | 改写。一次 Web 构建、按 artifact ID 分发、Ubuntu 原生 runner、循环地址按 digest 装载、Trivy 三扫描器和本地 OCI index。固定 action SHA。DNS 独立 npm 构建，按架构验证 Node ABI 和锁文件，扫描保留 DB 元数据。 |
| `scripts/native-oci.py`、`scripts/test-native-oci.py` | `tools/em-native-oci.py` | 复用验证结构，适配 DNS OCI 标签、build/UI 与基础镜像身份。校验 blob、平台与 attestations 的 digest 绑定。验证器及 CI artifact 提供构建证据，外部签名和正式提升另审。 |
| `scripts/native-smoke.py`、`scripts/test-native-smoke.py` | `tools/em-native-smoke.sh` | 改写。借鉴就绪超时、exact digest、故障诊断及重启语义。DNS 使用自身 API、SQLite、DuckDB 与 Parquet，禁止外部网络和通知。 |
| `Dockerfile.native` | `Dockerfile.em-native` | 改写。沿用多阶段隔离、校验后的命名 Web context 和基础镜像 digest。Go、CGO、SQLite CLI、媒体盘权限和 Go 迁移均留在参考项目。 |
| `docs/SECURE_BACKUP.md`、`internal/store/sqlite_backup_test.go` | `tools/cold-data.mjs` | 借鉴私有权限、验证、空目录暂存与原子完成。DNS 必须整体捕获 SQLite、DuckDB、归档和本地 DQI 文件。保留 DNS 自身验签。 |
| `web/playwright.config.ts`、`web/e2e/adaptive.spec.ts` | 后续浏览器验收 | 参考三浏览器矩阵、失败 trace 和隔离产物。DNS 使用自身业务 fixture 及缓存升级场景。 |
| `web/src/components/AdaptiveNavigation.svelte`、`web/src/design/tokens.css` | 后续 UI 优化 | 参考职责划分。DNS 继续使用自己的导航历史、图标、隐私语义和 CSS token。 |
| `.github/workflows/docker-publish.yml`、`docs/DOCKER_HUB.md` | 后续正式发布设计 | 保留现有发布边界。Native-Fix5 的本地 index 演练与正式发布分离，同一 digest 的正式提升尚无本次验收证据。 |

[参考提交](https://github.com/wstxwd007/subtitlehub/commit/92ff9f94ee81593ce98289f944f0a7f0c6b347f5) · [参考运行 47526162114](https://github.com/wstxwd007/subtitlehub/actions/runs/47526162114)

## 实际运行证据

Run 的 head SHA 与参考提交一致，结论 success。Web job `145693068444`，AMD64 `145693211038`，ARM64 `145693211071`，index `145693841905`。日志记录每架构原生 runner、精确 manifest 烟测、Trivy 和 SPDX/SLSA subject。以下为参考项目 digest。

| 记录 | 值 |
|---|---|
| AMD64 manifest | `sha256:36a44e100154e0f40d4a1c031e29f8d69a26f9647ec7345bcf1bf3ba18748d00` |
| ARM64 manifest | `sha256:0fb4ea66da505be553eee1a86448ccc5bfc337a3cd397100c5ab01579c2d635c` |
| 本地 index.json | `sha256:21d0263f322749c73f7d172eabf9ca028cba9774016e4a0b8be85991cf09554e` |
| GitHub artifact ID | Web `15935420960`，AMD64 `15935466065`，ARM64 `15935461153`，index `15935830024` |

参考项目使用公开仓库，DNS 使用私有仓库。私有仓库的 ARM64 标准 runner 受账户额度和调度条件约束。DNS 的两个平台均需独立实际运行。 [GitHub runner 文档](https://docs.github.com/en/actions/how-tos/write-workflows/choose-where-workflows-run/choose-the-runner-for-a-job)
