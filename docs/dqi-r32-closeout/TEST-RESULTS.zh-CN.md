# 测试结果

- 应用 `npm test`：**201/201 PASS，0 skip**，含 `npm run build` 和 `npm run verify:release`。
- DQI `python3 -m unittest discover -s tests -v`：**74/74 PASS**。
- 干净副本构建+release：PASS，public全部文件与交付源码构建产物逐字节相同。
- 新同步测试：六份033/040/041候选ZIP；28种HTTP阶段/状态组合；分页上限、精确artifact ID、禁止PAT转发、TLS/凭据、损坏ZIP和默认关闭。
- 原离线缓存/在线失败/禁用与业务字段完整回归通过；本轮未改manager及主服务。
- 新本地性能报告测试：HIT/MISS/未知分列、配置/请求/查询计数变化拒绝、输出无域名/IP/设备字段。
- 真实Svelte DOM：中文原因、底层错误码、缓存独立状态；既有三端/主题/键盘/证据懒加载回归继续通过。
- 三轮HTTP诊断：每格每版36个refresh样本，12格正式字段一致；原不利性能记录保留，整体WARN。
- 独立解压后执行六bundle/黄金/oracle及新增只读同步/性能工具测试；结果见 archive-verification.json 与 evidence 日志。

无真实QNAP、Docker镜像构建/运行、私有GitHub在线、浏览器真机、人工实网准确率测试：**NOT TESTED**。测试使用公开/保留域名合成数据和虚拟PAT；没有上传真实DNS数据、IP或设备信息。
