# DQI 本地行为数据导出适配器 R1

状态：**QA 分支实现；默认关闭；未部署到 QNAP。**

## 作用

此适配器从 DNS Query UI 现有 DuckDB 的 all_logs 视图生成 DQI Python 行为分析器所需的本地预聚合 CSV。它复用 Behavior 页相同的统计排除规则，只导出 `response_type <> 'Blocked'` 且 `rcode = 'NoError'` 的成功 DNS 请求，并按设备、UTC 时间桶和归一化域名聚合。

CSV 严格匹配 DQI 输入契约：

~~~text
device_key,bucket_start,normalized_domain,query_count
~~~

导出过程中，原始 client_ip 只在服务端内存中用于 HMAC-SHA256；CSV 和 HTTP 响应不包含原始 IP/MAC。DNS 域名、时间桶和查询量仍属于本地 DNS 查询明细，文件必须留在本机，不得上传 GitHub、CI、公开镜像或第三方服务。

## 启用与安全

默认关闭。只有管理员明确设置环境变量 DQI_BEHAVIOR_EXPORT=1 后，服务端才开放 POST /api/behavior/dqi-export。该接口还要求配置 APP_USER / APP_PASSWORD、通过 UI Basic Auth、同源 JSON POST，并有 60 秒限流。导出通过现有日志 worker 排队执行只读查询，不直接改写 DNS 日志。

首次导出时在本机创建 32 字节随机 HMAC 密钥：

- 默认路径：/data/dqi-behavior-hmac.key
- 权限：0600；父目录若新建则使用 0700
- 可通过 DQI_BEHAVIOR_HMAC_KEY_PATH 指定仅用于本机的其他路径
- 密钥不进入 API 响应、CSV、仓库、CI 或 Unified Full
- 密钥丢失或更换会改变设备伪名，历史反馈将不再匹配；应将密钥作为本地敏感配置单独备份，不得上传

HMAC 输入使用固定用途域分隔符与规范化 IPv4/IPv6 地址；等价的 IPv6 展开/压缩形式得到相同伪名，输出为 64 位小写十六进制。模块拒绝非 IPv4/IPv6 标识，不会把 MAC 或任意设备名称当作设备键。 该伪名代表 DNS 客户端地址而非硬件身份：共享 NAT 地址可能合并多个终端，地址变化也可能把同一终端拆成不同伪名。

## API

行为页仅在导出功能已启用且配置了管理认证时显示“导出 DQI 行为数据”按钮。按钮生成 7 天、5 分钟时间桶 CSV。

服务端接口也支持手动调用：

~~~sh
curl --fail --silent --show-error \
  -u "$APP_USER:$APP_PASSWORD" \
  -H 'Content-Type: application/json' \
  -X POST \
  --data '{"windowDays":7,"bucketMinutes":5}' \
  http://127.0.0.1:8080/api/behavior/dqi-export \
  -o /data/dqi-device-behavior-7d.csv
~~~

允许的窗口为 7 或 30 天；时间桶为 5、15 或 60 分钟。服务端限制最多 500,000 行，超限拒绝整批，不截断后冒充完整数据。查询使用现有 statisticsExclusionFilter；Blocked、NXDOMAIN、SERVFAIL、REFUSED 等非 NoError 响应不进入导出数据。

## 接入 DQI Python 适配器

将 CSV 留在本机后，使用 DQI 项目的本地候选 Catalog 和相同 PSL 执行：

~~~sh
python -m dqi.behavior_pipeline --catalog-dir /path/to/local/dns-app-catalog --psl /path/to/public_suffix_list.dat --events-csv /data/dqi-device-behavior-7d.csv --window-days 7 --as-of 2026-11-23T10:00:00+08:00 --feedback-db /data/dqi-feedback.sqlite --output /data/dqi-device-behavior-report.json
~~~

报告、CSV、HMAC 密钥和本地反馈库均不得放入 Unified Full 或任何公开包。Python 适配器再次过滤本地/反向/不适用域名，并且只接受已审核的 high/medium dedicated DNS 证据；shared、infrastructure、candidate 与 low-confidence 不计为 App 使用。

## 验收边界

- 本分支的测试使用内存 DuckDB 和合成日志验证真实 all_logs SQL、时间桶、排除规则、HMAC 稳定性、IP 不出现在 CSV、密钥权限、认证和功能开关。
- 这不等于已在 QNAP 部署或验证真实设备精确率/召回率。
- 功能开关默认关闭；合并和部署均需另行明确授权。
