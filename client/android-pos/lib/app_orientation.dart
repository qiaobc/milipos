import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// 屏幕方向控制（v2.1.0）：一个安装包同时支持横屏收款机 / 平板与竖屏手机。
///
/// - [modeAuto]      跟随系统自动旋转：设备系统开启「自动旋转屏幕」后，转动设备界面自动横竖切换；
/// - [modePortrait]  锁定竖屏；
/// - [modeLandscape] 锁定横屏。
///
/// 选择持久化在本机，重启后仍生效；收银台顶栏按钮点击立即切到相反方向并锁定，长按恢复跟随系统；
/// 登录页右上角、系统设置「屏幕方向」也可切换。
class AppOrientation {
  AppOrientation._();

  static const String prefKey = 'orientation_mode';
  static const String modeAuto = 'auto';
  static const String modePortrait = 'portrait';
  static const String modeLandscape = 'landscape';

  static String mode = modeAuto;

  /// 启动时读取上次选择（需在 runApp 前调用）
  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    final v = prefs.getString(prefKey);
    if (v == modePortrait || v == modeLandscape || v == modeAuto) {
      mode = v!;
    }
  }

  /// 把当前模式应用到系统方向限制
  static Future<void> apply() async {
    switch (mode) {
      case modePortrait:
        await SystemChrome.setPreferredOrientations(const [
          DeviceOrientation.portraitUp,
          DeviceOrientation.portraitDown,
        ]);
        break;
      case modeLandscape:
        await SystemChrome.setPreferredOrientations(const [
          DeviceOrientation.landscapeLeft,
          DeviceOrientation.landscapeRight,
        ]);
        break;
      default:
        // 放开全部方向：由系统「自动旋转屏幕」开关决定是否随重力感应旋转
        await SystemChrome.setPreferredOrientations(const [
          DeviceOrientation.portraitUp,
          DeviceOrientation.portraitDown,
          DeviceOrientation.landscapeLeft,
          DeviceOrientation.landscapeRight,
        ]);
    }
  }

  /// 切换并持久化方向模式
  static Future<void> setMode(String m) async {
    mode = (m == modePortrait || m == modeLandscape) ? m : modeAuto;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(prefKey, mode);
    await apply();
  }

  static String get modeLabel {
    switch (mode) {
      case modePortrait:
        return '锁定竖屏';
      case modeLandscape:
        return '锁定横屏';
      default:
        return '跟随系统自动旋转';
    }
  }

  /// 当前实际显示是否为竖屏（高 > 宽）
  static bool isPortraitDisplay(BuildContext context) {
    final s = MediaQuery.of(context).size;
    return s.height > s.width;
  }

  /// 界面布局选型：
  /// - 真实竖屏（高 > 宽，含平板竖屏）或过窄窗口 → 竖屏单列布局；
  /// - 横屏（手机横屏、平板横屏、收款机）→ 横屏三栏布局。
  static bool isPortraitUi(BuildContext context) {
    final s = MediaQuery.of(context).size;
    return s.width < 600 || s.height > s.width;
  }

  /// 顶栏按钮：点击直接切到相反方向并锁定，返回切换后的方向中文名
  static Future<String> quickToggle(BuildContext context) async {
    final toPortrait = !isPortraitDisplay(context);
    await setMode(toPortrait ? modePortrait : modeLandscape);
    return toPortrait ? '竖屏' : '横屏';
  }

  /// 长按恢复跟随系统
  static Future<void> resetAuto() => setMode(modeAuto);
}
