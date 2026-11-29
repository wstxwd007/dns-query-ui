# DQI 本地行为数据导出适配器 R2

状态：**已存在于 dns-query-ui 的 main 分支；默认关闭；未据此确认已部署或启用 QNAP。**

## 作用

Behavior 页面提供专用 DQI 行为数据导出。服务端从本地 DuckDB `all_logs` 视图按指定时间窗口读取成功 DNS 查询，按设备伪名、UTC 时间桶和规范化域名聚合，生成 DQI 本地分析器可读的 CSV。

不要把“日志查询”页面的“导出本页 CSV”当成全时间范围导出；它只代表当前页面数据。需要完整 7/30 天窗口时，使用 Behavior 页面专用 DQI 导出器。

## 当前 CSV 契约（六列）

```csv
device_key,bucket_start,normalized_domain,query_count,device_type,device_vendor
```

| 字段 | 说明 |
|---|---|
| `device_key` | 64 位小写十六进制的本地 HMAC-SHA256 伪名 |
| `bucket_start` | UTC 时间桶起点，格式为 ISO-8601 UTC |
| `normalized_domain` | 小写规范化域名，不带尾点 |
| `query_count` | 该设备、时间桶和域名的聚合查询数 |
| `device_type` | 粗粒度设备类型 allowlist；无手动类型时为 unknown |
| `device_vendor` | 从本地手动备注提取的厂商 allowlist；不会导出备注或型号 |

导出端和 DQI `dqi.behavior_pipeline` 均接受六列契约。DQI 还为旧版四列/五列本地 CSV 保留兼容读取，但新 UI 导出应始终使用六列。

## 查询口径与范围

- 只包含 `response_type <> 'Blocked'` 且 `rcode = 'NoError'` 的成功 DNS 查询。
- Blocked、NXDOMAIN、SERVFAIL、REFUSED 等失败/拦截记录不进入 App 行为归属 CSV。
- 复用 Behavior 页面当前的 `statisticsExclusionFilter`。
- 支持 7/30 天窗口，5/15/60 分钟桶；当前 Behavior 页面按钮默认请求最近 7 天、5 分钟桶。
- 最多 500,000 行；超限整批拒绝，不截断后冒充完整。
- 实际覆盖受本地日志保留期、采集连续性和所选窗口限制。

失败/拦截诊断若有需要，应作为独立的本地统计视图设计，不得混入 App 使用归属。

## 设备身份与隐私

- HMAC 密钥默认保存在 `/data/dqi-behavior-hmac.key`，32 字节随机密钥，权限 0600；父目录若新建则使用 0700。
- 手动备注客户端在本地维护随机 UUID，再用持久 HMAC 密钥派生设备伪名；通过 UI 备注编辑流程迁移客户端 IP 时可迁移 UUID。
- 未手动备注的客户端以规范化客户端 IP 为 HMAC 输入，IP 变化会改变伪名；共享 NAT 地址可能合并多个终端。
- 伪名不代表硬件身份。HMAC 密钥丢失/轮换会改变伪名并使历史反馈不再匹配。
- 原始 IP/MAC、备注文本、UUID、具体设备型号和 HMAC 密钥不会写入 CSV 或 HTTP 响应。
- CSV 仍含域名、时间桶和查询量，属于敏感 DNS 活动数据，只能留在受控本机。

## 启用条件

默认关闭。只有管理员明确配置：

- `DQI_BEHAVIOR_EXPORT=1`
- `APP_USER` / `APP_PASSWORD` 管理认证

服务端接口为同源 JSON POST：`/api/behavior/dqi-export`。接口要求管理认证、同源请求和 60 秒限流。功能启用后，Behavior 页面在非隐私模式下显示“导出 DQI 行为数据”按钮。

代码位于 main 分支并不意味着生产 QNAP 已部署此版本，也不意味着功能开关已开启。任何 QNAP 环境变量修改、部署、容器重启都应另行明确授权。

## 本地使用

从 Behavior 页面点击“导出 DQI 行为数据”，将文件保存到 QNAP 或其他受控本机目录。随后使用 DQI 仓库的本地 Catalog、匹配的生产 PSL 和 `dqi.behavior_pipeline` 执行分析。CSV、报告、HMAC 密钥和本地反馈 DB 均不得上传 GitHub、CI、公开镜像或第三方服务。

DQI 分析只允许 reviewed + high + dedicated 证据参与 App 归属；candidate、medium/low、shared、infrastructure 不产生唯一 App 归属。没有合格证据时，空 App 关联是正确的 fail-closed 结果。

## 验收边界

自动化测试使用合成日志和内存 DuckDB 验证 SQL、UTC 时间桶、排除规则、HMAC 稳定性、IP 不进入 CSV、密钥权限、认证与功能开关。它们不代表已在 QNAP 实际部署，也不证明真实设备识别的精确率/召回率。

本适配器不连接 Guardian、儿童守护、风险评分、自动封锁或生产 DNS 策略。
