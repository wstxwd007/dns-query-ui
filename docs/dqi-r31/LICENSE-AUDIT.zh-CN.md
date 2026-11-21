# R3.1 数据来源和许可审计

审查日期：2026-11-01。审计对象是候选归属数据，不能据此作安全决策。本轮**没有导入任何新增外部来源**。实际数据库来源仍只有 V2Fly，来源名不同不等于独立证据，域名分流/广告清单不自动表示用户使用某 App。SHA-256 只能证明文件完整性，不能代替签名、许可审核或准确率。

| 来源 | 本次核对的许可/内容 | 本轮决定及用途限制 |
|---|---|---|
| V2Fly/domain-list-community | MIT；实际导入固定提交 333d8a1810d04600bcb00870155a369954ed37f5 | 保留原来源。仅导入复核的 50/40 根组及其受限 include；附 MIT 原声明。候选 sources 仍 redistributable=false，release-mode 继续拒绝；不宣称完成生产再分发授权。 |
| MetaCubeX/meta-rules-dat | 仓库 LICENSE 为 GPL-3.0，聚合多源 | 仅来源关系交叉参考，未拷贝规则；不能当成与 V2Fly 独立的投票来源。 |
| blackmatrix7/ios_rule_script | 当前 LICENSE 为 GPL-2.0；README 另有针对资源转载/发布的明确限制和不保证准确性声明 | 存在额外条款/兼容性不确定性，未导入、未打包、未作为唯一依据。不能只读 GitHub license 标签就判定可再分发。 |
| privacy-protection-tools/anti-AD | 仓库 MIT，但 README 明确聚合 hosts/adblock 等上游 | 未导入。若未来逐项审查上游许可，可考虑广告/遥测 purpose 辅助；不能当 App 身份或风险定论。 |
| felixonmars/dnsmasq-china-list | LICENSE 正文为 WTFPL v2；GitHub 元数据为 NOASSERTION | 未导入。清单主要用于大陆解析/路由亲和，不能作为具体 App 映射。 |
| duckduckgo/tracker-radar | 数据 LICENSE 为 CC BY-NC-SA 4.0，商标另除外 | 非商业/相同方式共享约束，未导入。 |
| Loyalsoldier/v2ray-rules-dat | GPL-3.0；复用包括 V2Fly 等上游 | 未导入，不计作独立来源；未来需检查完整传递许可。 |
| Public Suffix List | 原 PSL 文件带 MPL-2.0 声明 | 沿用附件固定完整 PSL，不更新边界数据；在候选包和可重建输入中保留原文件与声明，PSL SHA 与 R3 相同。 |

实际使用的 V2Fly 提交来自官方 GitHub TLS API/归档；完整归档逐文件核对 Git blob SHA-1 与 tree inventory，再记录 SHA-256。离线快照验证证明文件集合与给定 tree 一致，不是发布者签名认证。`vendor/v2fly`、`vendor/v2fly-tree.json` 和原 LICENSE 提供离线复核输入。归档 SHA-256：c646fa77fbec132c20260ce87db2f6480de69bd29f926af5b7dcd06102b4da3e。

详细仓库提交、检索时间、官方文件 URL、每份 README/LICENSE 的 SHA-256 见 license-audit.json。V2Fly 同时记录“当前观察提交”与“实际使用提交”，实际导入固定到上述旧提交，避免把最新观察值误写成构建来源。其他来源只保存审计哈希和 URL，本交付不再分发其 README/规则或 GPL/NC 数据。

新审查表 `inputs/v040/include-overrides.json` 对 23 个子组和 6 条明确域名规则记录原组、来源 URL/提交、源文件 SHA、日期、服务、实体层级和说明。每条导入记录另有 origin_group、source_sha256、rule_sha256；SQLite 来源行、profile、taxonomy、bundle 身份相互绑定。role 是归属层级，purpose 仍沿用严格审核规则：未知默认 unknown，子域不继承主动使用目的；广告分流标签不自动变成用户风险。

来源变化、include 文件内容变化、许可变化或 profile 变化均需要重新复核、生成新身份并更新应用的显式批准 pin。工作流仅生成候选 Actions artifact，不产生可信发布。本次未运行任何 GitHub 写入操作。
