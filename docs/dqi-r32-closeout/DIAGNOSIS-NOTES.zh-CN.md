# R3.2 收口：GitHub 同步诊断

本轮以 a9989cb（上一轮完整源码）为起点，保留 v4.11.27、主 Schema 4111。当前原任务书要求无生产权限项明确 NOT TESTED，不要求为了取得验收结果访问生产环境。

## 已修复的代码缺口

- artifact_list 读取固定仓库、精确产物名，每页最多100条、最多3页；不信任 Link 提供的外部地址。
- 工作流核验仍要求原名称、main 与成功结论；每次最多核验10个候选，不放宽来源/分类 pin。
- API 下载重定向阶段保留401、403、404、410、429、5xx具体原因，不再全部归为下载失败。
- CDN 401/403/404/410 单列为下载地址不可用，不误导为 PAT 权限问题。CDN 请求始终不带 PAT。
- 下载 API 地址必须是已选 artifact ID 的精确 /zip 路径，拒绝查询串、其他 ID、端口或凭据信息。
- TLS 校验错误保留安全错误码与 tls 阶段；凭据缺失/不可读单列；不输出 token、URL、异常原文。
- 设置页使用 reasonCode 显示中文原因，同时保留底层网络码与实际失败操作。缓存是否已加载、上次在线成功、最近失败继续分别显示。
- 新增容器内 tools/dqi-github-diagnose.mjs --online，复用实际列表/工作流/重定向/下载链路。完整校验固定候选 ZIP/SQLite/来源/许可/身份后即删除私有临时目录，不替换缓存或启用候选。

## 本地诊断命令

在 NAS 上由操作人员本地执行（本次未执行）：

```sh
docker exec dns-query-ui node /app/tools/dqi-github-diagnose.mjs --online
```

使用现有容器的 DQI_GITHUB_EVIDENCE_PREVIEW、DQI_GITHUB_DATA_VERSION、DQI_GITHUB_PROFILE 与 /data/dqi-github.token（普通文件0600）。仅读取 GitHub，不上传 DNS 数据，不修改当前数据库/缓存。无 --online 参数只输出帮助。

如同步 v041，必须明确配置 DQI_GITHUB_DATA_VERSION=0.4.1；默认0.3.3保持兼容。交付 DQI 工作流生成 v041 名称、保留期7天，因此旧版本产物缺失、版本选择不一致、过期均可能导致找不到产物；这只是源码核对结论，**不能据此断言真实 NAS 的既有 artifact_list 故障根因**。本次未触发工作流、上传 Artifact 或创建 Release。

代理存在不代表当前 Node 的 fetch 已使用该代理。命令仅输出代理变量是否存在、NODE_USE_ENV_PROXY是否为1、是否配置额外CA的布尔值，不输出代理地址或CA路径。应按 NAS 的真实网络条件配置；不自动切换代理、不关闭 TLS 校验、不放大 PAT 权限。

官方参考（2026-11-04北京时间核对）：

- https://docs.github.com/en/rest/actions/artifacts
- https://nodejs.org/api/tls.html
- https://github.com/nodejs/node/blob/main/doc/api/cli.md

## 验证边界

网络响应替身与交付的六份真实候选 ZIP 验证通过，只能证明下载/校验代码对这些输入有效。真实私有 GitHub 权限、NAS 到 API/CDN 网络、PAT、真实产物存在及过期状态仍为 **NOT TESTED**。不得将离线缓存或网络替身测试标记为线上同步成功。
