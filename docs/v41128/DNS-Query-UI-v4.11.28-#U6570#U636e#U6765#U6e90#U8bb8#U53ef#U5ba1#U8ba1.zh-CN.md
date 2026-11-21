# v4.11.28 数据来源与许可审计

审计日期：2026-11-06。结论针对本次离线交付内容，不构成对所有品牌商标使用权的统一授权。

| 来源 | 本轮用途与固定方式 | 许可核对 | 处置 |
|---|---|---|---|
| 指定 R8-R8 R4 源码 ZIP | 主程序唯一基线，480 个清单文件逐项 SHA-256 | 沿用原项目文件及既有资源声明 | 保留原采集、数据库与正式决策 |
| 私有 wstxwd007/dns-query-intelligence | 已交付 R7 源码 + 热修 + R7.1，重建离线基线 | 当前私有 HEAD/Release 无法读取 | REMOTE_NOT_VERIFIED；不冒充用户曾测的 4bf90a3… 当前 HEAD |
| Font Awesome Free 6.7.2 | 沿用原 18 个本地 SVG，原 SVG 版权注释保留 | 图标 CC BY 4.0；品牌商标权另计 | 继续本地优先；详见原 docs/service-icon-attribution.zh-CN.md |
| homarr-labs/dashboard-icons | 11 个 PNG 输入，固定提交 `59f1e9a4108f4f510f41e9588f078631de1e1405` | 仓库 Apache-2.0；保留许可证副本、源 URL、输入 SHA-256 | 离线重编码为透明静态 PNG；只用于品牌识别展示，不暗示背书 |
| simple-icons/simple-icons | 3 个 SVG 输入（Baidu、Taobao、Bilibili），固定提交 `e451c581fccb01b56f47e1a77292bdd1fd95b1a4` | 集合 CC0-1.0；官方 DISCLAIMER 明确单个品牌可能有额外许可/规范 | 保留 LICENSE 与 DISCLAIMER；现有人工映射，仅品牌展示；不能宣称所有品牌权利已获授权 |
| sooyaaabo/IconLibrary | R7.1 曾使用的 Amap/BaiduMap/JingDong/PinDuoDuo 来源 | 未确认可再分发许可证，原说明为 rights reserved | 不加入本轮锁定资源；运行时不将该来源作为可展示品牌 Logo；旧候选格式兼容读取不等于权利批准 |
| FanchmWrt | 仅评估，不复制数据或图标 | 项目与功能/资源存在不同条款，仓库许可证不足以证明具体图标许可 | 本轮不纳入；不把全仓库当可自由分发图标库 |
| V2Fly、PSL、OAF 等原 DNS 数据来源 | 沿用 DQI 原导入器、固定语义清单、PSL、include 分组和许可门禁 | 详见随包原 `inputs/sources.json`、导入策略、许可 manifest 与各数据源原文 | 本轮不新增域名规则或放宽匹配；OAF 应用元信息不转成未经审查的 DNS 证据 |

本轮新增的 14 个品牌键：YouTube、Netflix、Spotify、Discord、Instagram、Steam、TikTok、Telegram、Plex、GitHub、Baidu、Taobao、Bilibili、QQ。完整逐文件源 URL、提交、原字节 SHA-256、许可声明、审核范围和取回日期在 DQI `inputs/brand-icons.lock.json`；原始字节在 `inputs/brand-assets/`，许可证原文在其 `licenses/`。

构建后的图标包共 66 个 PNG，其中 **14 个标记为真实品牌资产，52 个为原项目符号图**。符号图不计入 Logo 覆盖率；v4.11.28 的公开图标 API 对符号图返回缺失，由前端显示类别图形，不用字母/自绘牌子冒充品牌。消费者对签名品牌资产还要求固定仓库路径、40 位提交、输入哈希和单独再分发审核声明；所有者签名对声明负责，密码学不能替代法律与视觉审核。

47 个明确服务 ID 的固定样本中：R4 仅本地图标 15/47（31.9%），安装本轮图标包后可覆盖 23/47（48.9%），增加 8 个；这是**同样本资源覆盖评估**，不是 DNS 命中率或生产前后对比。没有取得 R4 当时线上 Unified Release，所以不能把该比较称为生产实际覆盖率提升。

仍缺真实 Logo 的样本：抖音、腾讯视频、爱奇艺、优酷、快手、小红书、京东、拼多多、高德地图、百度地图、腾讯地图、网易音乐、腾讯游戏、网易游戏、米哈游、Epic Games、知乎、今日头条、阿里云、腾讯云、百度云、华为云、京东云、火山引擎。提供商图标不自动扩散到其旗下具体 App；相似名字和共享 CDN 不作为归属证据。

核对的原始来源：

- [Font Awesome Free License](https://fontawesome.com/license/free)
- [Dashboard Icons LICENSE](https://github.com/homarr-labs/dashboard-icons/blob/59f1e9a4108f4f510f41e9588f078631de1e1405/LICENSE)
- [Simple Icons LICENSE](https://github.com/simple-icons/simple-icons/blob/e451c581fccb01b56f47e1a77292bdd1fd95b1a4/LICENSE.md)
- [Simple Icons DISCLAIMER](https://github.com/simple-icons/simple-icons/blob/e451c581fccb01b56f47e1a77292bdd1fd95b1a4/DISCLAIMER.md)
- [IconLibrary](https://github.com/sooyaaabo/IconLibrary)
- [FanchmWrt](https://github.com/fanchmwrt/fanchmwrt)

正式发布前仍需所有者复核各品牌的使用规范、来源声明和许可证变更。对于未确认许可的地图/购物图标，本轮选择明确缺失，未宣称审核通过。
