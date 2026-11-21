# R3.2 修改清单

完整逐文件清单见 changed-files.txt；文本代码差异见 app-r32.patch 与 dqi-v041.patch，生成 public、候选 fixture、oracle 与完整文档在源码 ZIP。补丁为审查用途，不能替代完整源码。

| 文件/目录 | 实际修改 |
|---|---|
| src/design-system.css、src/app.css、src/main.ts | 全局语义 tokens/深浅主题/字体间距/可读性/焦点/触控/容器/减少动画，按页面业务密度布局 |
| src/components/ui/* | 复用卡片、指标、标题、加载/空/错误状态、自建通用 SVG 图标 |
| App、Dashboard、Behavior、Logs、Settings、Maintenance | 实际页标题、指标、查询工作台/摘要/表单/加载反馈；保留导航、原五设置分区与所有原功能 |
| BehaviorVisual | 六分区默认服务/唯一主详情/正式聚合排行/独立基础设施/真历史/新域名/原Guardian与诊断/键盘交互 |
| RecognitionBasis、Behavior | 项目绑定、设备/窗口重置、默认关闭、无依据隐藏、请求取消、有界按日缓存、隐私保留 |
| build-fingerprint、vite.config、version、App、server、release-assets | 同版本 candidate 的 source/build/UI指纹、public/build.json/资产SHA、health/API/页脚、生产资产防陈旧 |
| Dockerfile、qnap-dns-r32.sh | Node24构建同源资产、传入并核对镜像revision；本地构建/完整停止备份/image-only升级/实际R31回滚；无发布动作 |
| dqi-readonly-adapter | v041批准pin、Schema2/3兼容、固定来源审计、流式hash/迭代校验/按需证据投影 |
| dqi-reader-worker | 最终完整不可变副本验证一次后切指针，失败清理未激活副本并保留旧reader |
| dqi-manager、github-source、server | v041独立路径/版本/artifact和精确version检查，保留默认033/v040/离线缓存/失败诊断 |
| dqi-comparison | 明确App中文别名，比较版本v2；母平台不等于App，仅影响候选展示 |
| dqi-local-labels、tools/dqi-local-compare | 四份库unique/query-weighted/层级/内置对照；私有独立标签输入/precision/FPR/新增误归属计算，默认NOT TESTED |
| tools/r32-*、tests/helpers/r32-* | 正式组件离线HTML、隔离全应用合成预览、原Worker全量合成验证、同机冻结性能脚本 |
| tests/*.test、fake-dom/helpers | 既有合同适配新UI、新oracle/指纹/主题/焦点/依据竞态/隐私工具测试；修正FakeDOM节点ownerDocument，不改变生产DOM |
| DQI inputs/v041 | 固定v040输入增量、16条净新增exact角色/根域名、4组限制与审核manifest；旧策略不变 |
| DQI reviewed_import/bundle/candidate | 每来源/每条新审核授权和exact门、默认041/旧系列显式支持、来源审核与语义身份绑定 |
| DQI oaf_feature_review、examples/r32-authorized | 自建/获授权文件的独立审查器与保留域名样本；非DNS条件拒绝，输出0600、audit_only，不导入真实OAF数据 |
| DQI workflow | 手工候选artifact改v041名称，未触发/上传/发布 |
| docs/dqi-r32、DQI docs/r32、README-R32 | 开工、覆盖/许可/SchemaAPI/性能/测试、中文升级回滚、人工验收与SHA说明 |

未改的关键业务文件逐字节SHA见 compatibility.json。没有变更主Schema4111、DNS采集/Worker/归档、actual口径、统计排除、内置风险/Guardian/通知决策，也未升级依赖或删除旧测试资料。
