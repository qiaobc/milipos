import 'package:flutter/material.dart';

/// 米粒（mili）品牌标志（v1.2.0 同步收银台 v2.4.3 实心渐变广告版）
///
/// 字形为自绘几何圆角笔画（粗细 92 单位、圆头圆角的单层实心笔画，无管状白线、
/// 无分隔线），不依赖任何字体文件，因此没有商业字体授权问题。
/// 标志按**背景明暗自适应**选用素材：
/// - 深色背景（顶栏、启动页、初始化页头部）：纯白字标 → `assets/app_logo.png`
/// - 浅色背景（登录页、白底物料）：品牌红实心渐变字标（#FF5240 → #CC120C）
///   → `assets/app_logo_on_light.png`
///
/// 另有品牌红徽标：红底白字圆角方形（应用图标）、白底渐变细圆环 + 红字圆形徽章、
/// 白底红字方形徽标，供头像位与浅色物料使用。
class BrandLogo extends StatelessWidget {
  const BrandLogo({super.key, required this.onDark, this.height, this.width});

  /// 所在背景是否为深色；决定用浅色字标还是深色字标
  final bool onDark;

  /// 限高（按 2.45:1 原比例自动算宽）；与 [width] 同时给出时按 BoxFit.contain 适配
  final double? height;
  final double? width;

  static const String onDarkAsset = 'assets/app_logo.png';
  static const String onLightAsset = 'assets/app_logo_on_light.png';

  /// 字标墨迹宽高比，供外部预留布局尺寸
  static const double aspectRatio = 1200 / 490;

  String get assetName => onDark ? onDarkAsset : onLightAsset;

  @override
  Widget build(BuildContext context) {
    final double? h = height ?? (width == null ? null : width! / aspectRatio);
    final double? w = width ?? (height == null ? null : height! * aspectRatio);
    return Image.asset(
      assetName,
      height: h,
      width: w,
      fit: BoxFit.contain,
      filterQuality: FilterQuality.high,
      semanticLabel: '米粒 mili',
    );
  }
}
