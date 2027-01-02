import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../config.dart';
import 'brand_logo.dart';

/// 商品图片（v2.4.7）：后台 `product.image` 有值时加载图片，无图或加载失败时
/// 回退为灰色淡化的 mili 字标 [ProductPlaceholder]。
///
/// 后台返回的图片字段形如 `/uploads/product/xxx.jpg`（相对地址）或完整 http(s) 地址：
/// - 相对地址按当前服务器地址 [AppConfig.server] 拼成完整 URL（ `/uploads` 为后台静态目录）；
/// - 完整地址原样使用；
/// - 空字符串按无图处理。
class ProductImage extends StatelessWidget {
  const ProductImage({super.key, required this.image, this.placeholderWidth = 86});

  /// 后台商品图片字段（原始值，未拼域名）
  final String image;

  /// 回退占位字标宽度
  final double placeholderWidth;

  /// 把后台返回的图片路径解析成可加载的完整 URL；空串返回空串
  static String resolveUrl(String raw, {String? server}) {
    final s = raw.trim();
    if (s.isEmpty) return '';
    if (s.startsWith('http://') || s.startsWith('https://')) return s;
    final base = (server ?? AppConfig.server).trim().replaceAll(RegExp(r'/+$'), '');
    return s.startsWith('/') ? '$base$s' : '$base/$s';
  }

  @override
  Widget build(BuildContext context) {
    if (image.trim().isEmpty) {
      return ProductPlaceholder(width: placeholderWidth);
    }
    final url = resolveUrl(image);
    return LayoutBuilder(builder: (ctx, box) {
      final side = math.min(box.maxWidth, box.maxHeight);
      return ClipRRect(
        borderRadius: BorderRadius.circular(8),
        child: Image.network(
          url,
          width: side,
          height: side,
          fit: BoxFit.contain,
          filterQuality: FilterQuality.medium,
          // 图片加载中或失败（离线、404、文件被删）：统一回退灰色字标，不留白块
          loadingBuilder: (ctx, child, progress) =>
              progress == null ? child : ProductPlaceholder(width: placeholderWidth),
          errorBuilder: (ctx, err, stack) => ProductPlaceholder(width: placeholderWidth),
        ),
      );
    });
  }
}

/// 商品无图时的默认图：米粒 mili 字标，去饱和成浅灰水印效果。
///
/// 1. 用亮度矩阵把品牌红渐变字标转成中性灰（保留原有明暗渐变）；
/// 2. 再降低不透明度，得到「淡一点的灰色」效果，不抢商品名称和价格。
class ProductPlaceholder extends StatelessWidget {
  const ProductPlaceholder({super.key, this.width = 86});

  /// 占位字标宽度（高度按 2.45:1 字标比例自动计算）
  final double width;

  /// 去饱和矩阵：Rec.709 亮度权重，把任意彩色转成中性灰
  static const ColorFilter _greyscale = ColorFilter.matrix(<double>[
    0.2126, 0.7152, 0.0722, 0, 0,
    0.2126, 0.7152, 0.0722, 0, 0,
    0.2126, 0.7152, 0.0722, 0, 0,
    0, 0, 0, 1, 0,
  ]);

  @override
  Widget build(BuildContext context) {
    return Opacity(
      opacity: 0.42,
      child: ColorFiltered(
        colorFilter: _greyscale,
        child: Image.asset(
          BrandLogo.onLightAsset,
          width: width,
          fit: BoxFit.contain,
          filterQuality: FilterQuality.high,
          excludeFromSemantics: true,
        ),
      ),
    );
  }
}
