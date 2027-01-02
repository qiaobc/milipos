/**
 * 收银台来源识别（销售流水「来源」列、单据来源分析用）。
 *
 * 四条收银通道：
 *   Windows 收银台（本地 exe）、安卓收款机（横屏标准版 / 竖屏手机版，同一应用）、
 *   自助收款机（独立应用，无人值守，顾客自己结账）、Web 收银台（兜底）。
 *
 * ★ 安卓收款机与自助收款机都是 Flutter 写的，UA 都是「Dart/3.x (dart:io)」，
 *   连 X-Client-Source 头也都声明成 android，光看这两个分不开。
 *   唯一可靠的区别是设备标识 clientId：
 *     安卓收款机 = ANDROID_<时间戳>（config.dart 生成，落盘复用）
 *     自助收款机 = SELF_<时间戳>（self_config.dart 生成，每次初始化重建）
 *   登录时客户端把 clientId 传给后台，后台签进令牌（cid），之后每单都能拿到。
 *
 * 判定顺序：
 *  ① 请求头 X-Client-Source 显式声明（含 self/自助 判自助机）
 *  ② clientId 前缀（SELF_ → 自助机；ANDROID_ → 安卓收款机）
 *  ③ User-Agent：先判「浏览器」，再判「Dart/安卓」
 *  ④ 都识别不出，按接口入口给默认值（/orders 默认 Web，/pos/checkout 默认 Windows）
 *
 * ★ 1.51.2 修：手机浏览器跑网页收银台时，UA 里同样带 Android / iPhone / iOS，
 *   老代码一律判成安卓收款机，于是网页收银的单子在流水里显示成「安卓收款机」。
 *   现在浏览器标记（Mozilla/AppleWebKit/Chrome/Safari/Firefox/Edg）优先，命中即按网页入口判 WEB；
 *   安卓收款机与自助机的 UA 是 Flutter 的「Dart/3.x (dart:io)」，Windows 收银台是 WPF(.NET)、
 *   都不带浏览器标记，所以这条判断不会抢走真机的来源。
 *
 * 历史单：早期 source 是 'POS'（老数据没区分），统一按「收银台（旧数据）」展示，
 * 不猜也不改库；从 1.41.0 起安卓机与自助机各记各的。
 */
export type ClientSource = 'WEB' | 'ANDROID' | 'SELF' | 'WINDOWS' | 'MOBILE';

/** 来源 → 流水里显示的中文（后端与前端共用同一套口径） */
export const CLIENT_SOURCE_TEXT: Record<string, string> = {
  WEB: 'Web 收银台',
  ANDROID: '安卓收款机',
  SELF: '自助收款机',
  WINDOWS: 'Windows 收银台',
  MOBILE: '手机工作台',
  POS: '收银台（旧数据）',
  // 外卖收单（2026-12-28）：平台代收的单也进销售流水，来源要能一眼分出是哪家平台。
  // 不加这几行 clientSourceText() 会把 MEITUAN 这种英文原样吐到报表里，破坏「来源列用中文」的口径。
  MEITUAN: '美团外卖',
  DOUYIN: '抖音外卖',
  ELEME: '饿了么',
  TAKEAWAY: '外卖（其他）',
};

export function clientSourceText(src?: string | null): string {
  const key = String(src || '').trim().toUpperCase();
  if (!key) return '-';
  return CLIENT_SOURCE_TEXT[key] || String(src);
}

/** 设备标识是否自助机（SELF_ 前缀）—— 安卓收款机是 ANDROID_ 前缀，两者不会串 */
export function isSelfClientId(clientId?: string | null): boolean {
  return /^self[_-]|^self$/i.test(String(clientId || '').trim());
}

/**
 * UA 是不是「浏览器」（含手机浏览器、微信/支付宝内置浏览器）。
 * 只看内核标记：真机 App 发的是 Dart UA、Windows 收银台是 .NET UA，都没有这些标记。
 */
export function isBrowserUa(ua?: string | null): boolean {
  const s = String(ua || '');
  if (!s) return false;
  // Dart 是 Flutter 的 http 包 UA，先排掉，免得以后有人把 dart UA 里塞个 Mozilla 兼容串
  if (/dart:io|^dart\//i.test(s)) return false;
  return /mozilla\/|applewebkit\/|chrome\/|crios\/|fxios\/|safari\/|firefox\/|edg\/|edga\/|edgios\//i.test(s);
}

/**
 * 网页/手机端的「细分平台」（只做展示，不参与来源枚举与报表口径）。
 * 例如「安卓 Chrome」「iOS Safari」「鸿蒙浏览器」「Windows Edge」。
 * 判定不出或不是浏览器时返回空串，流水里就只显示「Web 收银台」。
 */
export function detectClientPlatform(req: any): string {
  const ua = String(req?.headers?.['user-agent'] || '');
  if (!isBrowserUa(ua)) return '';
  // 系统：先判鸿蒙（它的 UA 同时带 Android，要先抢），再 iOS / 安卓 / 桌面三档
  let os = '';
  if (/harmonyos|openharmony/i.test(ua)) os = '鸿蒙';
  else if (/iphone|ipod/i.test(ua)) os = 'iOS';
  else if (/ipad/i.test(ua) || (/macintosh/i.test(ua) && /mobile|touch/i.test(ua))) os = 'iPad';
  else if (/android/i.test(ua)) os = '安卓';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/macintosh|mac os x/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';
  // 浏览器：微信/支付宝内置要单独认出来（同样的 Chrome 内核，行为却不一样）
  let br = '';
  if (/micromessenger/i.test(ua)) br = '微信内置';
  else if (/alipayclient/i.test(ua)) br = '支付宝内置';
  else if (/edgios\/|edga\/|edg\//i.test(ua)) br = 'Edge';
  // Opera 的 UA 里同样带 Chrome/，必须排在 Chrome 前面
  else if (/opr\/|opera/i.test(ua)) br = 'Opera';
  else if (/crios\/|chrome\//i.test(ua)) br = 'Chrome';
  else if (/fxios\/|firefox\//i.test(ua)) br = 'Firefox';
  else if (/safari\//i.test(ua)) br = 'Safari';
  const label = [os, br].filter(Boolean).join(' ');
  return label.trim();
}

/**
 * 网页收银的「手机叫法」：谁拿手机开的单，来源列要一眼看出来是安卓还是苹果。
 * 安卓 → 安卓收款机、iOS / iPad → 苹果收款机、鸿蒙 → 鸿蒙收款机；
 * 桌面浏览器（Windows / macOS / Linux）返回空串，仍按「Web 收银台」展示。
 */
export function webMachineLabel(platform?: string | null): string {
  const p = String(platform || '');
  if (!p) return '';
  // 鸿蒙的 UA 同时带 Android，跟 detectClientPlatform 一样要先抢
  if (/鸿蒙|harmony/i.test(p)) return '鸿蒙收款机';
  if (/iOS|iPad/i.test(p)) return '苹果收款机';
  if (/安卓|android/i.test(p)) return '安卓收款机';
  return '';
}

/**
 * 来源 + 细分平台合成一句话（订单列表 / 订单详情 / 导出共用）。
 * 手机网页收银 → 「Web 安卓收款机」「Web 苹果收款机」（机型叫法，不再挂浏览器名）；
 * 桌面网页收银 → 「Web 收银台 · Windows Chrome」（系统 + 浏览器照旧）；
 * 真机（安卓收款机 / 自助机 / Windows 收银台）不带平台，原样返回。
 */
export function clientSourceFullText(src?: string | null, platform?: string | null): string {
  const base = clientSourceText(src);
  const p = String(platform || '').trim();
  if (!p) return base;
  if (String(src || '').trim().toUpperCase() === 'WEB') {
    const machine = webMachineLabel(p);
    if (machine) return 'Web ' + machine;
  }
  return base + ' · ' + p;
}

/**
 * 从请求里判定来源。
 * @param req        Nest 的 @Req() 请求对象（只用到 headers）
 * @param fallback   识别不出时的默认来源（按接口入口给）
 * @param clientId   本次请求对应的设备标识（优先用令牌里的 cid，其次 X-Client-Id 头）
 */
export function detectClientSource(req: any, fallback: ClientSource, clientId?: string): ClientSource {
  const headers = req?.headers || {};

  const declared = String(headers['x-client-source'] || '').trim().toLowerCase();
  if (declared) {
    // 自助机必须先判，否则会被下面的 android 判走
    if (declared.includes('self') || declared.includes('自助')) return 'SELF';
    if (declared.includes('mobile') || declared.includes('手机')) return 'MOBILE';
    if (declared.includes('android') || declared.includes('安卓')) return 'ANDROID';
    if (declared.includes('win')) return 'WINDOWS';
    if (declared.includes('web')) return 'WEB';
  }

  // 设备标识最准：SELF_ 是自助机、ANDROID_ 是安卓收款机
  const hint = String(clientId || headers['x-client-id'] || '').trim();
  if (hint) {
    if (isSelfClientId(hint)) return 'SELF';
    if (/^(android|pos_android)/i.test(hint)) return 'ANDROID';
  }

  const ua = String(headers['user-agent'] || '');
  // 自助机若以后自定义了 UA（含 mili_self / selfpos），直接认出来
  if (/mili[_-]?self|selfpos|自助/i.test(ua)) return 'SELF';
  // ★ 浏览器必须排在 android/iphone 之前：手机浏览器跑网页收银台也带 Android/iPhone，
  //   先判浏览器才不会把网页单子记成「安卓收款机」。
  //   这里不看 fallback：浏览器打开的一律是网页通道（/pos/checkout 只给真机用，真机 UA 不是浏览器）。
  if (isBrowserUa(ua)) return 'WEB';
  // 安卓收款机是 Flutter 写的，Dart 的 http 包默认 UA 是「Dart/3.x (dart:io)」，
  // 一个 android 字样都没有，会被下面的兜底判成 Windows 收银台（历史单就是这么标错的）。
  // Windows 收银台是 WPF(.NET)、Web 端是浏览器，都不会发 Dart UA，所以见到 Dart 必是安卓机。
  if (/dart:io|^dart\/|dart\/\d/i.test(ua)) return 'ANDROID';
  if (/android|okhttp|iphone|ipad|ios|harmonyos/i.test(ua)) return 'ANDROID';

  return fallback;
}
