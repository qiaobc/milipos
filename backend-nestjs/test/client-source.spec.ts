/**
 * 收银来源口径测试（1.54.2）
 * 管的是：网页收银在手机浏览器上跑时，来源列要按机型叫出来
 *   —— 安卓手机 → Web 安卓收款机、苹果手机 → Web 苹果收款机
 *   —— 桌面浏览器仍显示「Web 收银台 · Windows Chrome」，系统与浏览器都保留
 *   —— 真机（安卓收款机 / 自助机 / Windows 收银台）不受影响
 */
import {
  clientSourceText,
  clientSourceFullText,
  webMachineLabel,
  detectClientSource,
  detectClientPlatform,
} from '../src/common/client-source';

const UA = {
  androidChrome:
    'Mozilla/5.0 (Linux; Android 13; SM-A5360) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  iosSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Mobile/15E148 Safari/604.1',
  androidWechat:
    'Mozilla/5.0 (Linux; Android 12) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/110.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.40',
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  darwin:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.1 Safari/605.1.15',
  dart: 'Dart/3.5 (dart:io)',
  // Windows 收银台（WPF）的 HttpClient 默认 UA 里没有浏览器标记，靠 fallback 落到 WINDOWS
  wpf: '.NET CLR 4.0.30319',
};

const req = (ua: string, extra: Record<string, string> = {}) => ({
  headers: { 'user-agent': ua, ...extra },
});

describe('网页收银的手机叫法', () => {
  test('安卓与苹果各自叫法，鸿蒙单列，桌面留空', () => {
    expect(webMachineLabel('安卓 Chrome')).toBe('安卓收款机');
    expect(webMachineLabel('安卓 微信内置')).toBe('安卓收款机');
    expect(webMachineLabel('iOS Safari')).toBe('苹果收款机');
    expect(webMachineLabel('iPad Safari')).toBe('苹果收款机');
    expect(webMachineLabel('鸿蒙 Chrome')).toBe('鸿蒙收款机');
    expect(webMachineLabel('Windows Chrome')).toBe('');
    expect(webMachineLabel('macOS Safari')).toBe('');
    expect(webMachineLabel('')).toBe('');
  });

  test('来源 + 平台合成：手机按机型叫，桌面保留系统与浏览器', () => {
    expect(clientSourceFullText('WEB', '安卓 Chrome')).toBe('Web 安卓收款机');
    expect(clientSourceFullText('WEB', 'iOS Safari')).toBe('Web 苹果收款机');
    expect(clientSourceFullText('WEB', 'iPad Safari')).toBe('Web 苹果收款机');
    expect(clientSourceFullText('WEB', '鸿蒙 Chrome')).toBe('Web 鸿蒙收款机');
    expect(clientSourceFullText('WEB', 'Windows Chrome')).toBe('Web 收银台 · Windows Chrome');
    expect(clientSourceFullText('WEB', '')).toBe('Web 收银台');
    // 真机本来就没有平台，文案不能被改写
    expect(clientSourceFullText('ANDROID', '')).toBe('安卓收款机');
    expect(clientSourceFullText('SELF', '')).toBe('自助收款机');
    expect(clientSourceFullText('WINDOWS', '')).toBe('Windows 收银台');
    // 非 Web 来源即使带了平台也照旧拼接，避免以后安卓端上报平台把叫法搞乱
    expect(clientSourceFullText('ANDROID', '安卓 Chrome')).toBe('安卓收款机 · 安卓 Chrome');
  });
});

describe('来源识别与细分平台', () => {
  test('手机浏览器跑网页收银判 WEB，不被 Android / iPhone 抢走', () => {
    expect(detectClientSource(req(UA.androidChrome), 'WINDOWS')).toBe('WEB');
    expect(detectClientSource(req(UA.iosSafari), 'WINDOWS')).toBe('WEB');
    expect(detectClientSource(req(UA.androidWechat), 'WINDOWS')).toBe('WEB');
  });

  test('真机 UA 仍按原口径：Dart 安卓收款机、.NET Windows 收银台、SELF_ 自助机', () => {
    expect(detectClientSource(req(UA.dart), 'WINDOWS')).toBe('ANDROID');
    expect(detectClientSource(req(UA.wpf), 'WINDOWS')).toBe('WINDOWS');
    expect(detectClientSource(req(UA.dart), 'WINDOWS', 'SELF_1700000000000')).toBe('SELF');
    expect(detectClientSource(req(UA.dart), 'WINDOWS', 'ANDROID_1700000000000')).toBe('ANDROID');
  });

  test('细分平台把系统和浏览器分开写', () => {
    expect(detectClientPlatform(req(UA.androidChrome))).toBe('安卓 Chrome');
    expect(detectClientPlatform(req(UA.androidWechat))).toBe('安卓 微信内置');
    expect(detectClientPlatform(req(UA.iosSafari))).toBe('iOS Safari');
    expect(detectClientPlatform(req(UA.windowsChrome))).toBe('Windows Chrome');
    expect(detectClientPlatform(req(UA.darwin))).toBe('macOS Safari');
    // 真机不是浏览器，不产生细分平台
    expect(detectClientPlatform(req(UA.dart))).toBe('');
  });

  test('来源中文口径不变', () => {
    expect(clientSourceText('WEB')).toBe('Web 收银台');
    expect(clientSourceText('MEITUAN')).toBe('美团外卖');
    expect(clientSourceText('')).toBe('-');
  });
});
