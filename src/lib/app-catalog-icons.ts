/** Explicit whitelist of local, bundled visual assets. No remote URLs or guessed vendor ownership. */
const assets:Record<string,string> = {
  alipay:'alipay', bilibili:'bilibili', youtube:'youtube', wechat:'weixin', weixin:'weixin',
  qq:'qq', weibo:'weibo', steam:'steam', amazon:'amazon', android:'android', apple:'apple',
  google:'google', microsoft:'microsoft', windows:'windows', cloudflare:'cloudflare',
  github:'github', playstation:'playstation', xbox:'xbox', tiktok:'tiktok'
};
export function appCatalogIcon(iconKey:unknown):string|null {
  if (typeof iconKey !== 'string' || !/^[a-z0-9-]{1,48}$/.test(iconKey)) return null;
  return Object.hasOwn(assets, iconKey) ? assets[iconKey] : null;
}
const categories:Record<string,string> = {
  video:'视频', shopping:'购物', social:'社交', gaming:'游戏',
  messaging:'即时通信', music:'音乐', payment:'支付', productivity:'办公'
};
export function appCategoryLabel(value:unknown):string {
  return typeof value==='string' && Object.hasOwn(categories,value) ? categories[value] : '其他应用';
}
