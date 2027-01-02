import 'package:flutter/material.dart';

/// 「扫一扫」图标：上下取景框角标 + 中间一条横线（自绘矢量，任意尺寸清晰）。
/// 与系统/第三方字体图标库无关，安卓 7 也能稳定渲染。
class ScanIcon extends StatelessWidget {
  const ScanIcon({
    super.key,
    this.size = 22,
    this.color = Colors.white,
    this.strokeWidth = 2.1,
  });

  final double size;
  final Color color;

  /// 以 24dp 设计稿为基准的笔画粗细，随尺寸等比缩放
  final double strokeWidth;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: '扫一扫',
      child: SizedBox(
        width: size,
        height: size,
        child: CustomPaint(
          painter: _ScanIconPainter(color: color, strokeWidth: strokeWidth),
        ),
      ),
    );
  }
}

class _ScanIconPainter extends CustomPainter {
  const _ScanIconPainter({required this.color, required this.strokeWidth});

  final Color color;
  final double strokeWidth;

  @override
  void paint(Canvas canvas, Size size) {
    final s = size.width / 24.0;
    canvas.save();
    canvas.scale(s, s);
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = strokeWidth
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round
      ..isAntiAlias = true;

    // 四个角标：上下各一对 "[" "]" 取景框
    const inset = 3.0;
    const arm = 7.0;
    const r = 1.8;
    const far = 24.0 - inset;

    // 左上
    final tl = Path()
      ..moveTo(inset, inset + arm)
      ..lineTo(inset, inset + r)
      ..quadraticBezierTo(inset, inset, inset + r, inset)
      ..lineTo(inset + arm, inset);
    // 右上
    final tr = Path()
      ..moveTo(far - arm, inset)
      ..lineTo(far - r, inset)
      ..quadraticBezierTo(far, inset, far, inset + r)
      ..lineTo(far, inset + arm);
    // 左下
    final bl = Path()
      ..moveTo(inset, far - arm)
      ..lineTo(inset, far - r)
      ..quadraticBezierTo(inset, far, inset + r, far)
      ..lineTo(inset + arm, far);
    // 右下
    final br = Path()
      ..moveTo(far - arm, far)
      ..lineTo(far - r, far)
      ..quadraticBezierTo(far, far, far, far - r)
      ..lineTo(far, far - arm);

    canvas.drawPath(tl, paint);
    canvas.drawPath(tr, paint);
    canvas.drawPath(bl, paint);
    canvas.drawPath(br, paint);
    // 中间横线
    canvas.drawLine(const Offset(6.2, 12), const Offset(17.8, 12), paint);
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _ScanIconPainter oldDelegate) =>
      oldDelegate.color != color || oldDelegate.strokeWidth != strokeWidth;
}
