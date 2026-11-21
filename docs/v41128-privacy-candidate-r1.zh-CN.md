# DNS Query UI v4.11.28 Candidate R1 — 隐私显示专项修正

日期：2026-11-06。

## 定位

这是基于 Work 交付 `dns-query-ui-4.11.28-source.zip` 的**针对性源码修正**。没有改变项目版本号 4.11.28、SQLite Schema 4111、DQI 发布/签名协议、API、`behavior-analytics.mjs`、`server.mjs`、DuckDB 或 Parquet，也没有推送 GitHub 或升级 QNAP。

## 已修复

原 Candidate 开启「隐私显示」时，`displayDomain` 可以隐藏域名，但新引入的 ServiceLabel 仍显示具体已知服务名称，ServiceIcon / AppCandidateEvidence 仍显示对应品牌 Logo。行为画像排行、设备摘要、DQI 归属对照、候选详情、规则说明等也可能泄露品牌名或相关供应商。

Candidate R1 统一这些**视觉展示点**的隐私处理：

- 服务 Logo 改为中性的 `?` 占位，不产生该组件的品牌图片请求；隐私关闭后恢复原本地优先、远端回退和单层加载逻辑。
- 已知 / 本机学习 / 候选服务名称统一显示「已隐藏服务」，设备摘要显示「主要服务：已隐藏」。
- DQI 详细证据的已知/候选服务名称、关联服务列表、分类标识、供应商及可能携带原文的审核说明按隐私模式隐藏。
- 保留 DNS 计数、类别信息、统计分母与日志钻取行为；不修改 API 响应内容。隐私开关是**前端遮蔽显示**，不是访问控制或加密；浏览器内存和 API 仍可持有真实数据。

## 修改文件

- `src/components/ui/ServiceLabel.svelte`
- `src/components/ui/ServiceIcon.svelte`
- `src/components/Behavior.svelte`
- `src/components/BehaviorVisual.svelte`
- `src/components/AppCandidateEvidence.svelte`
- `src/components/DqiAttribution.svelte`
- `src/components/DqiEvidence.svelte`
- `src/components/RecognitionBasis.svelte`
- `tests/v41128-privacy-r1.test.mjs`（新增）
- 本说明与源码 SHA-256 清单

## 目前真实测试

已在当前环境 Node 22（非项目要求的 Node 24）通过以下 **13/13** 项原生测试：

```sh
node --experimental-strip-types --test \
  tests/r32-service-icons-and-pc-r6.test.mjs \
  tests/r8-r8-single-layer-icon-r4.test.mjs \
  tests/v41128-privacy-r1.test.mjs
```

其中隐私专项为 5 项静态源码契约测试，单层图标 3 项，原有图标映射 5 项。**未运行 Svelte 编译器的生产 build、完整 306 项回归和 Chromium 实际渲染**，这三项必须在 Node 24 环境重跑。新增测试不能代替完整 UI 交互/无障碍审查。

## 发布限制（必须阅读）

这份源码包保留了原 Candidate 的 `public/`，**尚未生成对应 R1 源码的新前端资产**；`node release-assets.mjs` 当前正确报错：`public/ 与实际源码指纹不一致`。不得原样复制该目录下旧 `public/` 作为生产前端。

项目当前 Dockerfile **在 Docker 镜像构建阶段运行 `npm ci`、`npm run build`、`npm run verify:release`**，重新生成 `public/`。在具备完整 npm 源、Node 24、Docker 环境时应按实际项目指南执行：

```sh
npm ci
npm run check
npm test
npm run verify:release
# 本机 Docker 构建只构建新镜像，不改动正在运行的容器：
R32_IMAGE=dns-query-ui:4.11.28-candidate-r1-local sh tools/qnap-dns-r32.sh build
```

**构建后**检查 `public/build.json`、`/healthz` 与页面 UI 指纹一致、隐私开关在 PC/平板/手机明暗主题下的显示、图标回退、设备列表/日志/行为/DQI 候选等。未完成这些验收前仅称 Candidate R1，不称正式版。

## 仍由所有者或 Work 继续验证

1. 私有 DQI 仓库当前 `main` 的真实 HEAD 与集成补丁兼容性；本次没有远端访问、推送或发布。
2. 正式发布者公钥、真实签名 Release 与自动更新；不会把候选数据升级为安全/Guardian 决策。
3. Logo 资源覆盖率与授权缺口；本次只修隐私显示，不擅自引入资源。
4. QNAP Alpine/musl 原生绑定、生产数据备份/回滚、真实流量和性能；本次没有触碰 `/data`。
