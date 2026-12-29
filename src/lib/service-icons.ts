/** Explicit display-only service ID map. Never infer an app from domain text or vendor. */
export type ServiceIconDescriptor = {
  serviceId?:string; associationServiceId?:string; service?:string;
  source?:string; known?:boolean; infrastructure?:boolean; role?:string; category?:string;
};

// Keys must correspond to either vetted static SVGs or signed-inventory Unified Full PNGs.
// These are presentation aliases, not DNS evidence, and don't affect scoring.
export const BRAND_ICON_SLUGS = Object.freeze({
  youtube:'youtube', bilibili:'bilibili', wechat:'weixin', qq:'qq', weibo:'weibo',
  douyin:'douyin', 'tencent-video':'tencent-video', iqiyi:'iqiyi', youku:'youku',
  kuaishou:'kuaishou', netflix:'netflix', xiaohongshu:'xiaohongshu',
  'taobao-tmall':'taobao', jd:'jd', pinduoduo:'pinduoduo',
  amap:'amap', 'baidu-maps':'baidu-maps', 'tencent-maps':'tencent-maps',
  'netease-music':'netease-music', 'tencent-games':'tencent-games',
  'netease-games':'netease-games', 'mihoyo':'mihoyo', 'epic-games':'epic-games',
  baidu:'baidu', zhihu:'zhihu', toutiao:'toutiao',
  aliyun:'aliyun', 'tencent-cloud':'tencent-cloud',
  'baidu-cloud':'baidu-cloud', 'huawei-cloud':'huawei-cloud',
  'jd-cloud':'jd-cloud', volcengine:'volcengine',
  steam:'steam', spotify:'spotify', discord:'discord', instagram:'instagram',
  telegram:'telegram', plex:'plex', playstation:'playstation', xbox:'xbox',
  'google-infra':'google', 'google-dns':'google',
  'google-connectivity':'google', 'android-device':'android',
  'google-maps':'google', microsoft:'microsoft', azure:'microsoft',
  'windows-update':'windows', 'apple-device':'apple', 'apple-update':'apple',
  'apple-push':'apple', 'apple-maps':'apple',
  cloudflare:'cloudflare', 'cloudflare-dns':'cloudflare', aws:'amazon',
  github:'github', chatgpt:'chatgpt', huorong:'huorong',
  alipay:'alipay', tiktok:'tiktok',
  huoshan:'huoshan', 'league-of-legends':'league-of-legends', weishi:'weishi', yy:'yy'
} as const);

const SERVICE_NAME_IDS:Record<string,keyof typeof BRAND_ICON_SLUGS> = {
  'YouTube':'youtube', '哔哩哔哩':'bilibili', 'Bilibili':'bilibili',
  '微信':'wechat', 'WeChat':'wechat', 'QQ':'qq', '微博':'weibo',
  '抖音':'douyin', '腾讯视频':'tencent-video', '爱奇艺':'iqiyi', '优酷':'youku',
  '快手':'kuaishou', 'Netflix':'netflix', '小红书':'xiaohongshu',
  '淘宝 / 天猫':'taobao-tmall', '京东':'jd', '拼多多':'pinduoduo',
  '高德地图':'amap', '百度地图':'baidu-maps', '腾讯地图':'tencent-maps',
  '网易云音乐':'netease-music', '百度':'baidu', '知乎':'zhihu', '今日头条':'toutiao',
  '腾讯游戏':'tencent-games', '网易游戏':'netease-games',
  '米哈游':'mihoyo', 'Epic Games':'epic-games',
  '阿里云':'aliyun', '腾讯云':'tencent-cloud',
  '百度智能云':'baidu-cloud', '华为云':'huawei-cloud',
  '京东云':'jd-cloud', '火山引擎':'volcengine', 'Steam':'steam',
  'PlayStation':'playstation', 'Xbox':'xbox', 'Spotify':'spotify',
  'Discord':'discord', 'Instagram':'instagram', 'Telegram':'telegram', 'Plex':'plex',
  'Google 相关基础设施':'google-infra', 'Microsoft 服务':'microsoft',
  'Cloudflare':'cloudflare', 'Amazon Web Services':'aws',
  'GitHub':'github', 'ChatGPT / OpenAI':'chatgpt', '火绒安全':'huorong',
  'Alipay':'alipay', '支付宝':'alipay', 'OpenAI':'chatgpt',
  'Douyin':'douyin', 'Kuaishou':'kuaishou',
  'Alibaba Cloud':'aliyun', 'Tencent Cloud':'tencent-cloud',
  'Baidu':'baidu', 'Zhihu':'zhihu',
  'Taobao':'taobao-tmall', 'Tmall':'taobao-tmall', 'JD':'jd',
  'Apple':'apple-device', 'Google':'google-infra', 'Microsoft':'microsoft',
  'Amazon':'aws', 'TikTok':'tiktok', 'Youku':'youku', 'iQIYI':'iqiyi',
  'Tencent Video':'tencent-video', 'Amap':'amap',
  'Baidu Maps':'baidu-maps', 'Tencent Maps':'tencent-maps'
};

const ICONS = BRAND_ICON_SLUGS as Readonly<Record<string,string>>;

// Static SVGs are reviewed separately; don't replace their real brand glyphs
// with simpler remote candidate pictograms.
export const VETTED_LOCAL_ICON_SLUGS = Object.freeze(new Set([
  'youtube','bilibili','weixin','qq','weibo','steam','playstation','xbox',
  'google','android','microsoft','windows','apple','cloudflare','amazon',
  'alipay','github','tiktok'
]));

// Original local vector marks replacing text-only symbolic placeholder PNGs.
export const CUSTOM_LOCAL_ICON_SLUGS = Object.freeze(new Set([
  'amap','baidu-maps','tencent-maps','huoshan','league-of-legends','weishi','yy',
  'chatgpt','huorong'
]));

export function serviceIcon(descriptor:ServiceIconDescriptor|null|undefined):{slug:string;candidate:boolean}|null {
  if(!descriptor || typeof descriptor!=='object')return null;
  const learned=descriptor.source==='learned';
  if(learned){
    const id=String(descriptor.associationServiceId||'').trim();
    const slug=ICONS[id];return slug?{slug,candidate:true}:null;
  }
  if(descriptor.known!==true)return null;
  const id=String(descriptor.serviceId||'').trim();
  const key=id || SERVICE_NAME_IDS[String(descriptor.service||'').trim()] || '';
  const slug=ICONS[key];return slug?{slug,candidate:false}:null;
}

export function localIconFor(slug:string|null|undefined):string|null {
  return slug && VETTED_LOCAL_ICON_SLUGS.has(slug) ? slug : null;
}

export function customLocalIconFor(slug:string|null|undefined):string|null {
  return slug && CUSTOM_LOCAL_ICON_SLUGS.has(slug) ? slug : null;
}
