# EM-0 范围与决策

- GitHub 远端 main 为 `2559052280a7afca9cea200c642a2281bf3bd3fb`。已验收 J2 仅在 `origin/qa/joint-j2-ui-20261203`，因此 EM 以 J2 为起点，Draft PR 以同一 QA 分支为基线，便于审阅独立 EM 差异。
- 现有 DNS 能力见 `build-fingerprint.mjs`、`release-assets.mjs`、`server.mjs`、`duck-log-store.mjs`、Docker 候选工作流及现有浏览器/行为性能工具。保留 settings-backup API 和 SQLite Schema 4111。设置 JSON 备份与完整数据副本分别使用各自的入口。
- EM-1 兼容现有版本化入口 URL。由实际产物 SHA-256 生成缓存键与 SRI，运行时拒绝旧键，保留无键调试入口并禁止其缓存。Git commit/tree、源构建指纹与产物 SHA 分别记录。
- EM-2 使用独立实验 Dockerfile 与专用分支工作流，按架构构建一次。OCI 仅在 CI artifact 和 runner 的回环地址流转。扫描或身份验证失败时阻断该镜像进入通过门禁的合成 index。
- DQI 的 J3 Platform Fix tree 已从本地 Git 对象库核对。J4 正式发布继续独立。生产验收沿用任务书中的用户证据。所有新演练使用合成数据。
