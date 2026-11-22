# 本地 DQI 行为样本导出接口

当前 DNS Query UI 的本地服务提供一个只读导出接口：

- 7 天：`/api/dqi/behavior-sample?days=7`
- 30 天：`/api/dqi/behavior-sample?days=30`

使用浏览器打开对应地址即可下载 JSON。接口沿用 UI 的现有登录认证，并遵循已配置的统计排除规则。查询仅从本地 DuckDB/Parquet 日志中读取聚合数据，不更改原始日志、行为分析、Guardian 或风险评分。

## 隐私处理

- SQL 端先按 UTC 小时、客户端、域名聚合，只返回必要列。
- 服务端使用本机随机 32 字节密钥做 HMAC-SHA256，设备键截断为 128 bit。
- 默认密钥路径为 `/data/dqi-behavior-hmac.key`（当配置数据库为 `/data/settings.sqlite`）；可通过 `DQI_BEHAVIOR_KEY_PATH` 指定其他持久化路径。
- 密钥文件只在首次导出时生成，权限设置为 0600；容器重建时必须保留数据卷中的密钥文件，才能维持设备伪名稳定。
- 响应不包含原始客户端 IP、MAC、答案内容或密钥；仅包含 HMAC 伪名、域名、UTC 小时桶和成功查询次数。
- 仅纳入未拦截且 RCODE=NoError 的查询；遵循 UI 的统计排除规则。
- 最大 500,000 个聚合事件，查询预算 30 秒，超限时拒绝导出。

域名仍属于敏感浏览记录。下载后请先在本机检查样本，再自行决定是否分享。不要分享密钥文件，也不要把样本提交到 GitHub 仓库。
