# DNS Query UI 图标资源与使用边界

本候选版本内 `static/service-icons/*.svg` 为从 **Font Awesome Free v6.7.2** 的 SVG 品牌图标中选取的资产。版权人 Fonticons, Inc.；Font Awesome Free SVG 图标授权 **CC BY 4.0**：https://fontawesome.com/license/free ；源项目：https://github.com/FortAwesome/Font-Awesome 。每份 SVG 保留原项目许可与版权注释。所有品牌和商标归原权利人所有，本项目不代表与这些服务存在合作或认证关系。

图标随 UI 静态打包，在浏览器中通过 `/service-icons/*.svg` 本地加载，不请求第三方 favicon 或图标 CDN。使用的是人工登记的 **精确服务 ID** 与有限的已确认服务名称，不根据访问域名字符串、提供商、ASN、CDN 或规则关键词猜测应用。普通未知服务使用通用字母图标；`source=learned` 的候选归属仅在明确 `associationServiceId` 存在时可显示对应图标，并使用虚线边框与原“候选”提示，不产生新的分类或风险判断。

当前样本优先支持 YouTube、哔哩哔哩、微信、QQ、Steam、微博、Google / Microsoft / Apple 相关服务及明确的云供应商等；未收录的国内 App 仍使用统一回退图标。后续纳入更多图标前需要复核各品牌的具体图标许可、商标及使用规范，不以第三方图标作为服务真实归属证据。
