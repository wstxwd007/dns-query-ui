# DNS Query UI R3.2-candidate 中文开发报告

日期：2026-11-02。以附件 R3.1 完整源码和 DQI 0.4.0 为唯一增量基线，先校验外层/嵌套 SHA，再审查实际调用链并重跑旧基线。交付仍为 **v4.11.27 / R3.2-candidate**；精确 buildRevision/uiRevision 见 BUILD-IDENTITY.json。不是已发布版本，未连接或修改 QNAP，未发布 Docker 镜像、GitHub Release/Artifact。

## 根因

R3.1 的实际/拦截圆环占首屏，却不解释服务行为；正式服务、候选依据与基础设施层级缺少一处可操作的关系；换设备/项目时依据请求需主动失效。各页面已有响应式功能，但排版/状态/暗色语义缺少统一组件。DQI 23 个 include 子组修正早已完成；本轮剩余问题主要是具体 App 与母平台的精确域名复核不足，不能靠扩大 JD/NetEase 或 QQ 大域后缀解决。性能成本还来自完整文件读取、provenance 数组和重复副本校验。

## 实际修改

1. 新建全局深/浅语义 tokens、字体/间距/圆角/图表色板、焦点/触控/减少动画规则及 UiPanel/UiMetric/UiState/PageHeading/ProfileGlyph。实际改造 Dashboard、Behavior、Logs、Settings、Maintenance 与 App 壳；高密度表格和五设置分区保留。页面逐项矩阵见 UI-COVERAGE。
2. 行为概览取消主视觉圆环，四个原指标保留；六个可键盘选择的功能分区，默认网站服务，只更新一个主详情。原正式服务量/基础设施/历史窗口/新域名/守护/诊断分别显示原字段、单位和分母，不做伪 treemap 或无时序曲线。PC 有上下文侧栏，手机两列，组件按容器降列。保留五页签、四日志入口、设备选择与返回。
3. 识别依据无独立栏目，当前条目有具体样本/分类依据才显示小入口，默认完全关闭；换项目/设备/窗口清理旧状态与 AbortController，关闭也取消请求，缓存有界并区分分类身份/域名/日期；原隐私遮挡保留。DQI 候选身份、provider/基础设施与正式计数分开，未签名标识不消失。
4. DQI 0.4.1-candidate 保持 Schema 3 与 v033/v040 支持，新增 8 个 exact 角色审核与 4 个受限来源组的 8 个 exact 根域名，每 profile 净增 16 条。full=5,142，cn-priority=3,575。每条保留来源组/原文件与行 SHA，审核 manifest 绑定 commit/notice/license/reviewer/date/decision/profile。新审查缺授权或 exact 声明即失败；旧 JD/Meituan/iQIYI/NetEase 限制逐对象相等。
5. 新精确身份：alipay.com→Alipay、taobao.com→Taobao、tmall.com→Tmall、imqq.com→QQ、wechat.com→WeChat；servicewechat.com→服务平台；adash-c.m.taobao.com→遥测，ad.weixin.qq.com→广告。kuaishou.com/.cn→App，运营商 10086.cn/chinamobile.com、10010.com/chinaunicom.cn、189.cn/chinatelecom.com.cn→provider。均不外推所有子域/用户打开 App，purpose 仍 unknown。原 provider 证据保留，最强叶节点只计一次。
6. weixin.qq.com/map.qq.com 维持 Tencent/provider，music.163.com/api.m.jd.com/m.jd.com 维持 unmatched；现有固定来源没有足够经审核的具体主机证据，不按名称猜产品。华为/小米/OPPO/vivo、地图/音乐/游戏/办公沿用已有来源能力；未宣称本轮完成所有 App 或提高生产命中。没有真实生产 Top unknown。
7. OAF 代码与特征数据许可独立审计；FanchmWrt 特征版权限制未获适用授权，未下载/打包/转化真实库。提供完全独立授权门控 feature.cfg 审查器与自建示例，拒绝关键词/通配/SNI表达式/URL/端口/载荷，逐主机精确审核，输出 audit_only，不自动入库。实际采用仅附件固定 MIT V2Fly 与沿用 PSL；最新外部 commit/字节哈希无法取得处写 null/NOT TESTED，详见许可审计。
8. 保留 NAS 一次性回环全量聚合与原排除过滤器，扩展四份新旧库加权比较、主身份层级、distinct/query agreement 和可选本地独立人工标注计分。未提供独立人工标注时 precision/FPR/新增误归属均 null/NOT TESTED；所有含域名文件留 NAS，0600/0700，不上传。
9. v041 独立 artifact 名、pin、缓存/managed 根；默认仍 v033，旧 v040 缓存不覆盖。下载路径/版本需一致，校验完整副本后原子切指针；last-good 回退不阻断采集。artifact_list 阶段已有细分权限/限流/过期/run/重定向错误和本地缓存状态；当前 NAS 私有在线故障未验证，不能宣称修复。
10. 优化流式文件哈希、迭代 provenance、普通匹配字段投影与一次最终副本校验；原始 evidence 与快投影经跨语言 oracle 对齐。源指纹写入生产 JS/CSS URL/public/build.json、healthz/API/页脚；release 校验源码指纹及每项资产 SHA。Docker UI 阶段复制同一源码指纹输入、重新构建并核对传入 revision，镜像标签由本地脚本传入。

## 文件列表

完整清单在 changed-files.txt 与 CHANGES.zh-CN.md，文本 diff 在 app-r32.patch / dqi-v041.patch。重点：`src/design-system.css`、`src/components/ui/*`、`BehaviorVisual.svelte`、`RecognitionBasis.svelte`、五个页面组件、`build-fingerprint.mjs`、Vite/release/Dockerfile、DQI adapter/reader/manager/github、本地 compare/labels、preview/benchmark/QNAP 工具，以及 DQI inputs/v041、reviewed_import/candidate/bundle/oaf_feature_review 与新测试。所有 source ZIP 包含完整原文件与新 public，不是补丁包；旧历史文档按历史保留，当前入口为 docs/dqi-r32 与 README-R32。

## 测试结果

旧基线重新运行：应用 174/174、DQI 66/66。最终新代码：应用 **188/188**、DQI **74/74**；npm build 与 verify:release 通过。新旧 six bundle 的 Node/Python 独立验证、旧 229/新 72 黄金与 1,861/1,231/1,331 oracle、离线重建身份、生产资产重建和打包后校验详见 TEST-RESULTS 与实际日志。

11 宽度×2 主题的实际 Svelte/FakeDOM 交互合同通过，六块选择/键盘/唯一面板/日志回调/默认关闭依据/请求竞态通过；FakeDOM 不计算真实布局。全应用回环 smoke 读取真实生产资产与合成 API，通过后清理临时数据。QNAP 脚本只执行了语法/help/stub 合同，未运行真实 Docker。

最终代码同机三轮 R3.1 对照：full3d cold P95 中位值下降约8.04%，但full7d上升10.05%；进程采样RSS中位值约498.2→447.7MiB。另有cn24h +33.59%、cn3d +13.07%、full24h +7.05%回归。长窗口性能修复目标仅部分达成，7d回归未解决；前一轮有利结果按历史保留，不能替代最终代码采样。性能门禁 **WARN**，不宣称整体性能 PASS；完整 cold/warm P50/P95、查询数/Worker/RSS/大小在 PERFORMANCE 与 JSON。真实 NAS 性能必须本机同负载复测。

公开合成全量聚合 11,100 条：raw24h/7d=7,216/11,100；排除后=4,046/6,343。刻意加入新角色样本验证框架，不能当家庭频率。新旧 full 排除后7d加权关联覆盖 61.88%→65.03%，cn55.53%→58.68%；不是独立准确率或实网收益，分层/状态/域名分母详见 COVERAGE。

## Schema/API 兼容性

主 Schema **4111**，无迁移；actual=total-blocked、统计排除/Guardian/评分/通知/备注/快照决策不变。Technitium→ingest→normalize→Worker→DuckDB/Parquet→原REST→Svelte 链路不变；正式行为聚合完成后才候选附加。compatibility.json 给出 18 个关键文件与 package-lock/API/privacy 的 R3.1 逐字节相等 SHA；server diff 仅构建元数据、v041 路径与既有本地导出附加身份。healthz/API 仅增加字段，不删改原字段，保留一次性导出旧协议标记。独立 DQI Schema 3/旧 Schema 2 仍可读，未签名候选不接入任何安全判断。

## 遗留风险与后续工作

- **NOT TESTED**：真实 QNAP 全量 24h/7d/独立人工 precision/FPR/新增误归属、实机性能预算、首启/升级/回滚、Docker build/运行/架构、真实浏览器截图/触控/旋转/屏幕阅读器、私有 GitHub 在线 artifact_list 根因。交付没有伪造通过或截图。
- 性能 WARN 保留，先在 NAS 隔离环境重跑并按预算决定；禁用候选/原 profile 与实际 R3.1 镜像回滚路径均保留。缺缓存、GitHub 失联或候选拒绝时正式采集/守护继续。
- 许可阻断来源须取得固定版本和特征数据再分发授权再考虑接入；不能用 GPL 代码许可替代数据授权。
- 真实高频未知与产品边界应由 NAS 本地独立人工 holdout 指导，优先补精确证据；不扩大 QQ/JD/NetEase 等父域来凑覆盖。继续补三端真实视觉验收及性能波动定位，不能依据本轮合成收益改生产默认。

完整操作命令见 QNAP-UPGRADE.zh-CN.md，回滚使用备份记录的**实际 R3.1 镜像 ID**与原配置，不重置 `/data`。
