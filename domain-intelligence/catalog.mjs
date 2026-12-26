export const CATALOG_VERSION = "2026.12-v2.5";

// 字符串表示后缀规则；{ domain, match: "exact" } 只匹配完整 hostname。
// 这里只维护归属清楚、适合家庭 DNS 可读性的实体，不用共享基础设施猜测具体 App。
export const SERVICE_CATALOG = Object.freeze([
  {
    id: "reverse-dns", name: "反向 DNS 查询", vendor: "", role: "reverse_dns", category: "network", infrastructure: true,
    domains: ["in-addr.arpa", "ip6.arpa"]
  },
  {
    id: "network-time", name: "网络时间同步", vendor: "", role: "ntp", category: "network", infrastructure: true,
    domains: ["ntp.org", { domain: "time.apple.com", match: "exact" }, { domain: "time.google.com", match: "exact" }, { domain: "time.windows.com", match: "exact" }, { domain: "time.cloudflare.com", match: "exact" }]
  },
  {
    id: "local-discovery", name: "局域网服务发现", vendor: "", role: "local_discovery", category: "network", infrastructure: true,
    domains: ["local", "home.arpa"]
  },
  {
    id: "douyin", name: "抖音", vendor: "字节跳动", role: "short_video", category: "video", infrastructure: false,
    domains: ["douyin.com", "amemv.com", "douyincdn.com", "douyinpic.com", "douyinvod.com", "douyinliving.com"]
  },
  {
    id: "bytedance-infra", name: "字节跳动相关基础设施", vendor: "字节跳动", role: "cdn", category: "general", infrastructure: true,
    domains: ["byteimg.com", "snssdk.com", "bytedance.com", "zjcdn.com", "volces.com"]
  },
  {
    id: "toutiao", name: "今日头条", vendor: "字节跳动", role: "general", category: "general", infrastructure: false,
    domains: ["toutiao.com"]
  },
  {
    id: "bilibili", name: "哔哩哔哩", vendor: "哔哩哔哩", role: "video", category: "video", infrastructure: false,
    domains: ["bilibili.com", "bilivideo.com", "hdslb.com"]
  },
  {
    id: "tencent-video", name: "腾讯视频", vendor: "腾讯", role: "video", category: "video", infrastructure: false,
    domains: [{ domain: "v.qq.com", match: "exact" }, "video.qq.com"]
  },
  {
    id: "iqiyi", name: "爱奇艺", vendor: "爱奇艺", role: "video", category: "video", infrastructure: false,
    domains: ["iqiyi.com", "qiyi.com", "qy.net"]
  },
  {
    id: "youku", name: "优酷", vendor: "阿里巴巴", role: "video", category: "video", infrastructure: false,
    domains: ["youku.com", "ykimg.com"]
  },
  {
    id: "kuaishou", name: "快手", vendor: "快手", role: "short_video", category: "video", infrastructure: false,
    domains: ["kuaishou.com", "kwai.com", "gifshow.com", "kwaicdn.com", "inkuai.com", "yximgs.com", "kwimgs.com"]
  },
  {
    id: "netflix", name: "Netflix", vendor: "Netflix", role: "video", category: "video", infrastructure: false,
    domains: ["netflix.com", "nflxvideo.net", "nflximg.net"]
  },
  {
    id: "youtube", name: "YouTube", vendor: "Google", role: "video", category: "video", infrastructure: false,
    domains: ["youtube.com", "googlevideo.com", "ytimg.com"]
  },
  {
    id: "wechat", name: "微信", vendor: "腾讯", role: "social", category: "social", infrastructure: false,
    domains: ["weixin.qq.com", "weixin.com", "wechat.com"]
  },
  {
    id: "qq", name: "QQ", vendor: "腾讯", role: "social", category: "social", infrastructure: false,
    domains: ["qzone.qq.com", "im.qq.com", "connect.qq.com"]
  },
  {
    id: "tencent-static", name: "腾讯静态资源", vendor: "腾讯", role: "cdn", category: "general", infrastructure: true,
    domains: ["qpic.cn", "qlogo.cn"]
  },
  {
    id: "weibo", name: "微博", vendor: "新浪", role: "social", category: "social", infrastructure: false,
    domains: ["weibo.com", "weibo.cn"]
  },
  {
    id: "sina-static", name: "新浪静态资源", vendor: "新浪", role: "cdn", category: "general", infrastructure: true,
    domains: ["sinaimg.cn"]
  },
  {
    id: "xiaohongshu", name: "小红书", vendor: "行吟信息科技", role: "social", category: "social", infrastructure: false,
    domains: ["xiaohongshu.com", "xhscdn.com"]
  },
  {
    id: "zhihu", name: "知乎", vendor: "知乎", role: "social", category: "social", infrastructure: false,
    domains: ["zhihu.com", "zhimg.com"]
  },
  {
    id: "amap", name: "高德地图", vendor: "阿里巴巴", role: "maps_location", category: "general", infrastructure: false,
    domains: ["amap.com"]
  },
  {
    id: "baidu-maps", name: "百度地图", vendor: "百度", role: "maps_location", category: "general", infrastructure: false,
    domains: ["map.baidu.com", "baidumap.com"]
  },
  {
    id: "tencent-maps", name: "腾讯地图", vendor: "腾讯", role: "maps_location", category: "general", infrastructure: false,
    domains: ["map.qq.com"]
  },
  {
    id: "apple-maps", name: "Apple 地图", vendor: "Apple", role: "maps_location", category: "general", infrastructure: false,
    domains: ["maps.apple.com", "ls.apple.com"]
  },
  {
    id: "google-maps", name: "Google 地图", vendor: "Google", role: "maps_location", category: "general", infrastructure: false,
    domains: ["maps.google.com", "maps.googleapis.com"]
  },
  {
    id: "steam", name: "Steam", vendor: "Valve", role: "game", category: "game", infrastructure: false,
    domains: ["steampowered.com", "steamcommunity.com", "steamstatic.com", "steamcontent.com"]
  },
  {
    id: "tencent-games", name: "腾讯游戏", vendor: "腾讯", role: "game", category: "game", infrastructure: false,
    domains: ["game.qq.com", "tencentgames.com", "wegame.com.cn"]
  },
  {
    id: "netease-games", name: "网易游戏", vendor: "网易", role: "game", category: "game", infrastructure: false,
    domains: ["game.163.com", "nie.163.com", "leihuo.163.com"]
  },
  {
    id: "mihoyo", name: "米哈游", vendor: "米哈游", role: "game", category: "game", infrastructure: false,
    domains: ["mihoyo.com", "hoyoverse.com", "yuanshen.com"]
  },
  {
    id: "epic-games", name: "Epic Games", vendor: "Epic Games", role: "game", category: "game", infrastructure: false,
    domains: ["epicgames.com", "unrealengine.com"]
  },
  {
    id: "playstation", name: "PlayStation", vendor: "Sony", role: "game", category: "game", infrastructure: false,
    domains: ["playstation.com", "playstation.net"]
  },
  {
    id: "xbox", name: "Xbox", vendor: "Microsoft", role: "game", category: "game", infrastructure: false,
    domains: ["xbox.com", "xboxlive.com"]
  },
  {
    id: "taobao-tmall", name: "淘宝 / 天猫", vendor: "阿里巴巴", role: "shopping", category: "shopping", infrastructure: false,
    domains: ["taobao.com", "tmall.com"]
  },
  {
    id: "jd", name: "京东", vendor: "京东", role: "shopping", category: "shopping", infrastructure: false,
    domains: ["jd.com"]
  },
  {
    id: "pinduoduo", name: "拼多多", vendor: "拼多多", role: "shopping", category: "shopping", infrastructure: false,
    domains: ["pinduoduo.com", "yangkeduo.com"]
  },
  {
    id: "alibaba-cdn", name: "阿里云 CDN", vendor: "阿里巴巴", role: "cdn", category: "cloud", infrastructure: true,
    domains: ["alicdn.com"]
  },
  {
    id: "aliyun", name: "阿里云", vendor: "阿里巴巴", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["aliyun.com", "aliyuncs.com", "alibabacloud.com"]
  },
  {
    id: "tencent-cloud", name: "腾讯云", vendor: "腾讯", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["tencentcloud.com", "myqcloud.com", "qcloud.com"]
  },
  {
    id: "baidu-cloud", name: "百度智能云", vendor: "百度", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["baidubce.com", "bcebos.com"]
  },
  {
    id: "huawei-cloud", name: "华为云", vendor: "华为", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["huaweicloud.com", "myhuaweicloud.com"]
  },
  {
    id: "volcengine", name: "火山引擎", vendor: "字节跳动", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["volcengine.com", "volccdn.com"]
  },
  {
    id: "jd-cloud", name: "京东云", vendor: "京东", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["jdcloud.com", "jcloudcs.com"]
  },
  {
    id: "cloudflare", name: "Cloudflare", vendor: "Cloudflare", role: "cdn", category: "cloud", infrastructure: true,
    domains: ["cloudflare.com", "cloudflare.net"]
  },
  {
    id: "aws", name: "Amazon Web Services", vendor: "Amazon", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["amazonaws.com", "awsstatic.com"]
  },
  {
    id: "azure", name: "Microsoft Azure", vendor: "Microsoft", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["windows.net", "azure.com", "azureedge.net"]
  },
  {
    id: "akamai", name: "Akamai", vendor: "Akamai", role: "cdn", category: "cloud", infrastructure: true,
    domains: ["akamai.net", "akamaiedge.net", "akamaized.net", "edgekey.net", "edgesuite.net"]
  },
  {
    id: "fastly", name: "Fastly", vendor: "Fastly", role: "cdn", category: "cloud", infrastructure: true,
    domains: ["fastly.net", "fastly-edge.com"]
  },
  {
    id: "microsoft", name: "Microsoft 服务", vendor: "Microsoft", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["microsoft.com", "windows.com", "office.com", "live.com"]
  },
  {
    id: "windows-update", name: "Windows 系统更新", vendor: "Microsoft", role: "system_update", category: "device", infrastructure: true,
    domains: [
      { domain: "download.windowsupdate.com", match: "exact" },
      { domain: "fe2.update.microsoft.com", match: "exact" },
      { domain: "fe3.delivery.mp.microsoft.com", match: "exact" }
    ]
  },
  {
    id: "google-infra", name: "Google 相关基础设施", vendor: "Google", role: "cloud", category: "cloud", infrastructure: true,
    domains: ["google.com", "googleapis.com", "gstatic.com", "googleusercontent.com", "turns.goog"]
  },
  {
    id: "apple-device", name: "Apple 设备服务", vendor: "Apple", role: "device_service", category: "device", infrastructure: false,
    domains: ["apple.com", "icloud.com", "mzstatic.com"]
  },
  {
    id: "apple-push", name: "Apple 推送通知", vendor: "Apple", role: "push", category: "device", infrastructure: true,
    domains: ["push.apple.com"]
  },
  {
    id: "getui-push", name: "个推消息推送", vendor: "个推", role: "push", category: "device", infrastructure: true,
    domains: [
      { domain: "sdk.open.talk.getui.net", match: "exact" },
      { domain: "sdk.open.talk.gepush.com", match: "exact" }
    ]
  },
  {
    id: "apple-update", name: "Apple 系统更新", vendor: "Apple", role: "system_update", category: "device", infrastructure: true,
    domains: [
      "swscan.apple.com", "mesu.apple.com",
      { domain: "appldnld.apple.com", match: "exact" },
      { domain: "configuration.apple.com", match: "exact" },
      { domain: "gdmf.apple.com", match: "exact" },
      { domain: "gg.apple.com", match: "exact" },
      { domain: "gs.apple.com", match: "exact" },
      { domain: "ig.apple.com", match: "exact" },
      { domain: "updates-http.cdn-apple.com", match: "exact" },
      { domain: "updates.cdn-apple.com", match: "exact" }
    ]
  },
  {
    id: "android-device", name: "Android / Google 设备服务", vendor: "Google", role: "device_service", category: "device", infrastructure: false,
    domains: ["android.com", "googleplay.com"]
  },
  {
    id: "google-connectivity", name: "Android 网络连接检测", vendor: "Google", role: "connectivity", category: "device", infrastructure: true,
    domains: [{ domain: "connectivitycheck.gstatic.com", match: "exact" }, { domain: "connectivitycheck.android.com", match: "exact" }]
  },
  {
    id: "xiaomi-device", name: "小米设备服务", vendor: "小米", role: "device_service", category: "device", infrastructure: false,
    domains: ["mi.com", "xiaomi.com", "xiaomi.net", "miui.com"]
  },
  {
    id: "huawei-device", name: "华为设备服务", vendor: "华为", role: "device_service", category: "device", infrastructure: false,
    domains: ["huawei.com", "dbankcloud.com", "hicloud.com"]
  },
  {
    id: "honor-device", name: "荣耀设备服务", vendor: "荣耀", role: "device_service", category: "device", infrastructure: false,
    domains: ["hihonor.com"]
  },
  {
    id: "vivo-device", name: "vivo 设备服务", vendor: "vivo", role: "device_service", category: "device", infrastructure: false,
    domains: ["vivo.com", "vivo.com.cn"]
  },
  {
    id: "oppo-oneplus-device", name: "OPPO / 一加设备服务", vendor: "OPPO", role: "device_service", category: "device", infrastructure: false,
    domains: ["oppo.com", "oppo.cn", "heytap.com", "oneplus.com"]
  },
  {
    id: "zte-device", name: "中兴设备服务", vendor: "中兴", role: "device_service", category: "device", infrastructure: false,
    domains: ["ztems.com"]
  },
  {
    id: "qnap", name: "QNAP", vendor: "QNAP", role: "device_service", category: "device", infrastructure: false,
    domains: ["myqnapcloud.com", "qnap.com"]
  },
  {
    id: "linksys-smart-wifi", name: "Linksys Smart WiFi", vendor: "Linksys", role: "general", category: "device", infrastructure: false,
    domains: ["linksyssmartwifi.com"]
  },
  {
    id: "linksys-firmware-update", name: "Linksys 固件更新", vendor: "Linksys", role: "system_update", category: "device", infrastructure: true,
    domains: [{ domain: "update1.linksys.com", match: "exact" }, { domain: "download.linksys.com", match: "exact" }]
  },
  {
    id: "belkin-linksys-connectivity", name: "Linksys / Belkin 连通性检测", vendor: "Belkin", role: "connectivity", category: "device", infrastructure: true,
    domains: [{ domain: "www.belkin.com", match: "exact" }, "heartbeat.belkin.com"]
  },
  {
    id: "mikrotik-ddns", name: "MikroTik Cloud DDNS", vendor: "MikroTik", role: "dns", category: "network", infrastructure: true,
    domains: ["sn.mynetname.net", "cloud2.mikrotik.com"]
  },
  {
    id: "chatgpt", name: "ChatGPT / OpenAI", vendor: "OpenAI", role: "general", category: "general", infrastructure: false,
    domains: ["chatgpt.com", "openai.com", "oaistatic.com", "oaiusercontent.com"]
  },
  {
    id: "github", name: "GitHub", vendor: "GitHub", role: "general", category: "general", infrastructure: false,
    domains: ["github.com", "githubusercontent.com", "githubassets.com"]
  },
  {
    id: "huorong", name: "火绒安全", vendor: "火绒", role: "system_update", category: "device", infrastructure: true,
    domains: ["huorong.cn"]
  },
  {
    id: "wangsu-cdn", name: "网宿科技 CDN", vendor: "网宿科技", role: "cdn", category: "cloud", infrastructure: true,
    domains: ["haplat.net", "wswebpic.com"]
  },
  {
    id: "iflytek-voice", name: "科大讯飞语音服务", vendor: "科大讯飞", role: "device_service", category: "device", infrastructure: true,
    domains: ["voicecloud.cn", "xfyun.cn"]
  },
  {
    id: "qweather", name: "和风天气", vendor: "和风天气", role: "general", category: "general", infrastructure: false,
    domains: ["qweather.com", "qweatherapi.com"]
  },
  {
    id: "synology", name: "Synology", vendor: "Synology", role: "device_service", category: "device", infrastructure: false,
    domains: ["synology.com", "quickconnect.to"]
  },
  {
    id: "baidu", name: "百度", vendor: "百度", role: "general", category: "general", infrastructure: false,
    domains: ["baidu.com", "bdstatic.com", "bdimg.com"]
  },
  {
    id: "alipan", name: "阿里云盘", vendor: "阿里巴巴", role: "cloud", category: "cloud", infrastructure: false,
    domains: ["alipan.com", "aliyundrive.com"]
  },
  {
    id: "pikpak", name: "PikPak", vendor: "PikPak", role: "cloud", category: "cloud", infrastructure: false,
    domains: ["mypikpak.com", "pikpak.me"]
  },
  {
    id: "bank-of-china", name: "中国银行", vendor: "中国银行", role: "general", category: "finance", infrastructure: false,
    domains: ["bankofchina.com", "boc.cn"]
  },
  {
    id: "cloudflare-dns", name: "Cloudflare DNS", vendor: "Cloudflare", role: "dns", category: "doh", infrastructure: false,
    domains: ["cloudflare-dns.com", "one.one.one.one"]
  },
  {
    id: "google-dns", name: "Google DNS", vendor: "Google", role: "dns", category: "doh", infrastructure: false,
    domains: ["dns.google"]
  },
  {
    id: "dnspod", name: "腾讯 DNSPod", vendor: "腾讯", role: "dns", category: "doh", infrastructure: false,
    domains: ["doh.pub", "dot.pub"]
  },
  {
    id: "alidns", name: "阿里公共 DNS", vendor: "阿里巴巴", role: "dns", category: "doh", infrastructure: false,
    domains: ["dns.alidns.com"]
  },
  {
    id: "remote-access", name: "远程连接 / 隧道", vendor: "", role: "remote_access", category: "vpn_proxy", infrastructure: false,
    domains: ["tailscale.com", "zerotier.com", "ngrok.com", "teamviewer.com", "anydesk.com"]
  },
  {
    id: "google-analytics", name: "Google Analytics", vendor: "Google", role: "analytics", category: "general", infrastructure: true,
    domains: ["google-analytics.com"]
  },
  {
    id: "google-ads", name: "Google 广告服务", vendor: "Google", role: "advertising", category: "general", infrastructure: true,
    domains: ["doubleclick.net", "googlesyndication.com"]
  },
  {
    id: "firebase-crashlytics", name: "Firebase 诊断服务", vendor: "Google", role: "telemetry", category: "cloud", infrastructure: true,
    domains: ["crashlytics.com", "app-measurement.com"]
  }
]);
