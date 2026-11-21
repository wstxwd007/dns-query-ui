# R3.1 修改清单

本清单对应附件 R3 和 DQI v0.3.3 的真实 diff；文件级列表见 changed-files.txt，核心文本补丁（大体积 fixture/vendor 见完整源码）见 app-r31.patch / dqi-v040.patch。生产 JS/CSS 在完整源码中提供，补丁不用于原地覆盖升级。

| 部分 | 主要修改 | 目的与验证 |
|---|---|---|
| Behavior.svelte、新 BehaviorVisual、app.css | actual/blocked 环图、4 指标、正式服务条形图、真实历史摘要、三端布局/桌面局部导航 | 不制造时序数据，保留原五页签与日志/Guardian；9 宽度 DOM + CSS/对比度合同 |
| 新 RecognitionBasis、DqiAttribution、DqiSettings | 当前项目默认折叠、懒加载依据、候选实体层级、中文同步诊断 | 没有独立证据栏目，隐私/中性未知/默认关闭测试 |
| dqi-readonly-adapter、reader-worker、manager、github-source | 兼容 Schema 2/3、身份和 provenance/许可/来源校验、v040 产物清单、新目录、详细故障原因 | 两版本/四库、跨运行时一致性、ZIP/故障注入/缓存回退；未启用生产信任 |
| 新 dqi-local-validation + server 小范围路由 | 默认关闭、真实 Basic Auth、回环/一次性 token、原 Worker 聚合 | 不复制排除规则，不建第二 DuckDB，拒绝远程/转发/body/重放；原 isolated 探针保持不变 |
| 新 local-export / local-compare / local-api-benchmark | NAS 本地聚合、冻结四库对照、私有复核模板、匿名 API 性能 | 全部输出留本地；不上传域名/客户端/设备；真实输入 NOT TESTED |
| DQI reviewed_import、inputs/v040、role/override 表 | 23 子组 + 6 明确域名复核，保留 include origin 和 provider 关联 | 原 import policy、匹配边界不变；黄金回归和所有来源行 hash |
| DQI builder/match/resolve/profile/bundle/verify/candidate/snapshot | provenance 语义身份、新 Schema 3、离线固定源码/PSL 重建、许可 inventory | v033 保持兼容；0.4 候选仍未签名、禁止 release-mode |
| Dockerfile、Vite revision、public/、源码 SHA 清单 | 新模块进入运行镜像构建，资产 revision 覆盖新组件，完整生产资产重建 | npm build + release 校验 + 两次构建 SHA 完全一致；Docker 实际构建 NOT TESTED |
| 测试/独立验证/文档 | 黄金合同、1,231 新版 oracle、两源码性能对照、许可审计、升级回滚 | 无真实家庭数据；所有未完成实网项明确 NOT TESTED |

未修改的核心文件及哈希见 compatibility.json；主要包括行为分析、DNS 采集/Worker/归档、内置分类及学习、诊断、通知、信任策略、旧隔离探针、package-lock。server 的差异限定在 DQI 配置和新本地一次性接口，主 Schema 保持 4111。
