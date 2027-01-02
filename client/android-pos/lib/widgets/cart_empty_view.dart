import 'package:flutter/material.dart';

/// 购物车空态（v2.4.0）
///
/// 只保留两样东西：自绘的线框购物车图标 + 一行「请扫码加入购物车」。
/// 去掉原来的二维码图标、两行说明文字和空态按钮，避免收银台首屏显得杂乱。
class CartEmptyView extends StatelessWidget {
  const CartEmptyView({super.key, this.compact = false});

  /// 横屏矮屏（购物车可视高度 < 190dp）时收小图标与字号，避免纵向溢出
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final double glyph = compact ? 58 : 96;
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            SizedBox(
              width: glyph,
              height: glyph * 86 / 96,
              child: const CustomPaint(painter: _CartGlyphPainter()),
            ),
            SizedBox(height: compact ? 6 : 14),
            Text(
              '请扫码加入购物车',
              textAlign: TextAlign.center,
              style: TextStyle(
                fontSize: compact ? 13 : 15,
                height: 1.3,
                letterSpacing: 0.6,
                fontWeight: FontWeight.w500,
                color: const Color(0xFF7B8D89),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// 线框购物车：圆角粗线条 + 淡青绿车篮填充 + 三点货物格 + 两个实心轮子。
/// 坐标系 96×86，绘制时按可用尺寸等比缩放居中。
class _CartGlyphPainter extends CustomPainter {
  const _CartGlyphPainter();

  static const Color _brand = Color(0xFF00796B);
  static const Color _basketFill = Color(0xFFD9EFEA);
  static const Color _basketLine = Color(0xFF66B3A8);

  @override
  void paint(Canvas canvas, Size size) {
    const double vw = 96, vh = 86;
    final double s = (size.width / vw) < (size.height / vh) ? size.width / vw : size.height / vh;
    final double ox = (size.width - vw * s) / 2;
    final double oy = (size.height - vh * s) / 2;
    canvas.save();
    canvas.translate(ox, oy);
    canvas.scale(s);

    final fill = Paint()
      ..color = _basketFill
      ..style = PaintingStyle.fill
      ..isAntiAlias = true;
    final stroke = Paint()
      ..color = _brand
      ..style = PaintingStyle.stroke
      ..strokeWidth = 5.0
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..isAntiAlias = true;

    // 车篮：上宽下窄的圆角梯形
    final basket = Path()
      ..moveTo(30, 25)
      ..lineTo(89, 25)
      ..lineTo(81, 55.5)
      ..quadraticBezierTo(80.2, 58.5, 77, 58.5)
      ..lineTo(40, 58.5)
      ..quadraticBezierTo(36.8, 58.5, 36, 55.5)
      ..close();
    canvas.drawPath(basket, fill);
    canvas.drawPath(basket, stroke);

    // 篮内三条货物格线（细、浅，不抢主线条）
    final bar = Paint()
      ..color = _basketLine
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.6
      ..strokeCap = StrokeCap.round
      ..isAntiAlias = true;
    canvas.drawLine(const Offset(47.5, 34), const Offset(49.5, 51.5), bar);
    canvas.drawLine(const Offset(61, 34), const Offset(61, 51.5), bar);
    canvas.drawLine(const Offset(74.5, 34), const Offset(72, 51.5), bar);

    // 车把 + 车架
    final frame = Path()
      ..moveTo(7, 14)
      ..lineTo(20, 14)
      ..lineTo(31, 66)
      ..lineTo(80, 66);
    canvas.drawPath(frame, stroke);

    // 两个实心轮子
    final wheel = Paint()
      ..color = _brand
      ..style = PaintingStyle.fill
      ..isAntiAlias = true;
    canvas.drawCircle(const Offset(39, 76), 5.2, wheel);
    canvas.drawCircle(const Offset(77, 76), 5.2, wheel);

    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _CartGlyphPainter oldDelegate) => false;
}
