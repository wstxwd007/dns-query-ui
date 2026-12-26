/** Display-only classification for devices with no manually selected type. */
export const deviceTypes = [
  ['auto', '自动识别图标'], ['phone', '手机'], ['tablet', '平板'],
  ['pc', 'PC / 笔记本'], ['router', '路由器'], ['nas', 'NAS / 服务器'],
  ['game', '游戏设备'], ['tv', '电视 / 机顶盒'], ['monitor', '监控设备'],
  ['container', 'Docker / 容器'], ['wearable', '可穿戴设备'],
  ['smart_home', '智能家居'], ['iot', '其他网络设备（兼容）'], ['other', '其他网络设备']
] as const;
export type DeviceKind = typeof deviceTypes[number][0];
export function inferredDeviceType(note: {deviceType?:string;note?:string}|null|undefined): DeviceKind {
  const saved = note?.deviceType;
  if (saved && saved !== 'auto' && deviceTypes.some(([key]) => key === saved)) return saved as DeviceKind;
  const name = String(note?.note || '').toLowerCase();
  if (/路由|router|mikrotik|rb5009|rb450|rb750|ikuai|爱快|网关|\bap\b|mesh|交换机/.test(name)) return 'router';
  if (/平板|ipad|tablet|\bpad\b/.test(name)) return 'tablet';
  if (/docker|podman|kubernetes|k8s|container|lxc|容器|容器服务/.test(name)) return 'container';
  if (/智能手表|手表|手环|watch|wearable|fitbit|可穿戴/.test(name)) return 'wearable';
  if (/智能家居|home.?assistant|homekit|米家|智能门锁|扫地机器人|智能插座|智能灯|shelly|家居中枢/.test(name)) return 'smart_home';
  if (/监控|摄像头|摄像机|录像机|海康|大华|萤石|camera|webcam|ipcam|\bnvr\b|\bdvr\b|surveillance|cctv/.test(name)) return 'monitor';
  if (/游戏机|游戏主机|playstation|\bps[345]\b|xbox|switch游戏|任天堂/.test(name)) return 'game';
  if (/电视|机顶盒|电视盒|apple.?tv|smart.?tv|android.?tv|\btv\b/.test(name)) return 'tv';
  if (/nas|qnap|群晖|synology|server|服务器/.test(name)) return 'nas';
  if (/电脑|笔记本|\bpc\b|windows|macbook|desktop/.test(name)) return 'pc';
  if (/打印机|智能设备|物联网|插座|音箱|printer/.test(name)) return 'iot';
  if (/手机|iphone|android|pixel|荣耀|小米|红米|redmi|华为|vivo|oppo|一加|oneplus|真我|realme|iqoo|中兴|zte|远航|魅族|meizu|三星|samsung|努比亚|nubia/.test(name)) return 'phone';
  return 'other';
}
