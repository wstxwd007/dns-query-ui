export const DOMAIN_CATEGORY_LABELS = Object.freeze({
  general: "常规服务",
  network: "网络基础设施",
  cloud: "云服务",
  device: "设备服务",
  finance: "金融服务",
  education: "教育",
  game: "游戏",
  video: "视频",
  social: "社交",
  shopping: "购物",
  vpn_proxy: "代理与远程连接",
  doh: "加密 DNS",
  adult: "成人内容",
  gambling: "博彩",
  fraud: "诈骗风险",
  malware: "恶意软件"
});

export const DOMAIN_ROLE_LABELS = Object.freeze({
  device_service: "设备服务",
  connectivity: "网络连接检测",
  account_auth: "账号 / 登录",
  push: "推送通知",
  system_update: "系统更新",
  maps_location: "地图 / 定位",
  short_video: "短视频",
  video: "视频",
  social: "社交",
  game: "游戏",
  shopping: "购物",
  cloud: "云服务",
  cdn: "CDN / 内容分发",
  telemetry: "遥测 / 诊断",
  analytics: "统计分析",
  advertising: "广告服务",
  reverse_dns: "反向 DNS 查询",
  ntp: "网络时间同步",
  local_discovery: "局域网服务发现",
  dns: "DNS 服务",
  remote_access: "远程连接",
  general: "常规服务"
});

export const RISK_CATEGORIES = Object.freeze(["adult", "gambling", "fraud", "malware"]);

export const ADS_TRACKING_ROLES = Object.freeze(["advertising", "analytics", "telemetry"]);

export const SYSTEM_INFRASTRUCTURE_ROLES = Object.freeze([
  "device_service", "connectivity", "account_auth", "push", "system_update", "cdn",
  "telemetry", "reverse_dns", "ntp", "local_discovery"
]);
