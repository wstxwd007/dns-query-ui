# DNS Query UI R8-R5 · DQI Unified Full R3 消费者候选实现

## 范围

以 R8-R4 Hotfix1 为开发基线，新增统一候选 Artifact `dqi-unified-full-r3-candidate-not-for-production` 的独立自动下载与读取入口。设置中心以 Unified Full 为主要展示和在线检测对象，旧版 v0.3.3 进入折叠兼容区。

- 默认只有原先显式设置 `DQI_GITHUB_EVIDENCE_PREVIEW=1` 时，才访问 GitHub 候选数据源。
- 通过固定仓库 + 固定 Artifact 名、GitHub 只读 Token、工作流成功状态、`main` 分支、HTTPS 限定重定向和不向 CDN 转发令牌进行下载。
- 对统一 ZIP 固定文件清单、大小、CRC、逐文件 SHA-256、统一身份及 App SQLite 的结构与语义哈希进行校验。
- 使用 `/data/dqi-unified/full` 保存最新候选库，前一份在 `/data/dqi-unified/.previous-full`；失败时旧缓存保留。
- `GET /api/dqi/unified/status`、`GET /api/dqi/unified/remote-check`、`GET /api/dqi/unified/apps?limit=100`、`GET /api/dqi/unified/match?domain=...`（明确标记候选，不代表真实使用）、需管理登录的 `POST /api/dqi/unified/sync`。
- 未配置 APP_USER/APP_PASSWORD 时不开放页面手动更新，但后台在启动后与每 24 小时会尝试同步。旧版 `dqi-v033-full` 不再默认在线刷新；旧缓存仍可作为过渡期补充线索，除非主动关闭。

## 关键保守边界

此轮实现**可以自动获得新版完整候选包并读取 App 目录，但不直接将新版 Core 分类替换已有活跃 DQI 读取器**。因为 Core 分类身份受固定审核清单约束，单纯 GitHub Action 成功与 SHA-256 匹配不足以批准新的来源和分类。当前 49 个 App / 15 条 DNS 证据全部处于候选状态，已审核 0 条，因此不会自动把这些 App 计入用户活动或儿童守护。

* 旧版核心 SQLite Schema 2 不变。
* 新 App SQLite Schema 1 不变。
* DNS Query UI SQLite Schema 4111 不变。
* `actual = total - blocked` 不变。
* 不上传 NAS DNS 日志到 GitHub。
* 不替换现有 `/data/dqi-github`，新缓存独立存放。

## 验证边界

已进行 Node 22 `--experimental-sqlite` 定向测试、Python 92 项生产者测试以及合成统一 ZIP 的跨语言读取与验证。完整 Node 24 `npm run build`、Docker / QNAP 实机、GitHub Unified R3 workflow、真实自动下载未验证。生产容器必须先备份，再按原配置升级。任何结果未通过前不建议替换当前健康运行的镜像。
