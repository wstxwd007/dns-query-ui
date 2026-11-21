# R3.2 来源、OAF 格式与特征数据授权审计

复核日期：2026-11-02。结论：**未引入 OAF/FanchmWrt 真实特征库，也未下载/解包其特征发行包。** 候选库实际来源仍为随 R3.1 提供的 MIT V2Fly 固定提交；新增规则是对已有来源的精确复核，绝不以数据行数代替质量。

## 代码与特征数据分开

| 对象 | 本轮官方材料核查 | 决定 |
|---|---|---|
| destan19/OpenAppFilter 代码 | 官方 LICENSE 为 GPL-2.0；README 说明个人使用/衍生及保留来源，企业使用联系作者。部分代码页标 GPL-2.0-or-later。 | 不复用或捆绑上游实现；自行按公开格式写独立审查器。代码许可不能自动延伸为全部应用特征的再分发授权。 |
| OAF 应用特征发行包 | 官方下载页提供自定义教程和参考修改说明，未取得覆盖本项目候选库再分发的明确单独授权。 | 不下载真实特征库，不复制/转换后再分发，不宣称已接入 OAF 数据源。 |
| FanchmWrt | 官方 README 的较早公开版本明确区分特征文件版权、个人使用与商业限制；当前默认分支材料又列出家长控制个人用途限制，声明与版本存在差异。 | 不能以整个仓库 GPL 标签判断特征库授权。没有明确适用的授权文件及固定版本，阻断数据导入。 |

官方入口：

- https://github.com/destan19/OpenAppFilter
- https://github.com/destan19/OpenAppFilter/blob/master/LICENSE
- https://www.openappfilter.com/en/download.html
- https://github.com/fanchmwrt/fanchmwrt

本轮网页核查可读取上述官方材料；直接 GitHub API 请求返回 403，GitHub 文件连接工具不可用，无法取得 OAF/FanchmWrt 当前 HEAD 的精确 commit 与原始 README/LICENSE 字节哈希。这些字段在审计 JSON 明确为 null / NOT TESTED，不能填造。官方教程 HTML 原始字节已取得并记录 SHA-256；其哈希不是 feature.cfg 或仓库源码的哈希。搜索/网页缓存显示的分支版本不同，不据此冒认当前发行版本。由于这些来源均未获准导入，不影响本轮固定 V2Fly 构建的可重建性。

## feature.cfg 可用字段与拒绝规则

官方格式为 `id name:[proto;sport;dport;host;request;dict]`；同一行可能有多个特征。

| 字段 | DNS Query UI 的实际可用性 | 独立测试适配器行为 |
|---|---|---|
| id/name | 原应用签名编号/名字，不是 DNS 事实 | 必须有审查映射，不从名称猜具体 App |
| proto | tcp/udp 的流量条件 | 只允许已知格式；不宣称根据 DNS 检测 TCP/UDP 应用活动 |
| sport/dport | 本项目没有流量 5 元组 | 有端口条件的特征拒绝，不能抹掉条件后转 DNS suffix |
| host / HTTPS SNI | host 可能是关键词、子串或 SNI；不是天然 DNS 规则 | 仅白名单明确审核为 literal FQDN，且逐 App/逐 hostname 授权时，输出 exact；不自动产生 suffix |
| request | HTTP URL/URI 路径，本项目没有该内容 | 非空即拒绝；URL/前缀、通配和模糊词均不推导 DNS 归属 |
| dict | L7 十六进制偏移/负载签名 | 非空即拒绝，不虚称支持 DPI |

`dqi/oaf_feature_review.py` 不联网、不自动接入候选构建。首先核对整份文件 SHA、授权模式、许可、审查人/日期、来源、允许 profile；外部授权模式还需固定 commit、官方 URL、许可 URL 和授权主体。缺授权、仅 GPL-code-only 声明、文件变化、未许可 profile 均失败。输出仍 audit_only/candidate_only/signed=false，目的 unknown。自建样本只使用保留示例域名，不含真实上游规则。正规候选流水线继续固定只接受 V2Fly 来源，不能把适配器输出偷偷混入 artifact。

## 本轮可用数据与其他来源

实际 V2Fly 提交：`333d8a1810d04600bcb00870155a369954ed37f5`；源文件与 MIT notice 来自本轮附件 vendor，逐文件 tree/blob 和 SHA-256 验证。没有构建时下载最新规则。PSL 沿用完整固定副本，保留 MPL-2.0 声明。

v041 的 `include-overrides.json` 包含 source_review_manifest：source_id、commit、notice SHA、license、reviewer、日期、decision、allowed_profiles；8 个新精确域名审核及 4 个新受限组另有完整审查元数据。每条 SQLite provenance 仍有源文件 SHA、源行 SHA、origin_group。许可/来源/profile/taxonomy/语义身份互相绑定，候选生产再分发状态仍为 false。

| 其他来源 | 本轮核查及沿用决定 |
|---|---|
| MetaCubeX/meta-rules-dat | R3.1 记录为 GPL-3.0 多源聚合；本轮主页重查不能核定固定当前版本许可，未导入，不当作独立 V2Fly 投票。 |
| blackmatrix7/ios_rule_script | GPL-2.0 标签与额外转载/发布声明需并看，未导入或打包。 |
| anti-AD | MIT 仓库聚合多上游，未导入；将来可逐项审查广告/遥测辅助用途，不能当 App 或安全结论。 |
| dnsmasq-china-list | R3.1 已审查 WTFPL v2，本轮未导入；地域解析亲和不是 App 身份。 |
| Tracker Radar | R3.1 已审查 CC BY-NC-SA 4.0，本轮未导入。 |
| Loyalsoldier | R3.1 已审查 GPL-3.0 且与 V2Fly 重合，本轮未导入。 |

MetaCubeX、blackmatrix、anti-AD、V2Fly 的官方网页已重新查询；原始仓库最新提交/字节 SHA 获取受限，未将历史快照当作最新数据。dnsmasq/Tracker Radar/Loyalsoldier 仅保留 R3.1 审计结论并标明本轮没有重新引入。详见 source-audit.json 与上一轮许可审计。任何未来来源加入均须新审核、独立来源授权、固定输入、反例集与新分类 pin。
