import 'package:flutter/material.dart';
import 'widgets/brand_logo.dart';

/// Phase 1 视觉规范：米粒自助收银台色板与通用组件
class SelfColors {
  static const brandInk = Color(0xFF0F1C22);
  static const brandRed = Color(0xFFE3211C); // 仅 logo
  static const onDark = Color(0xFFE6F2EF);
  static const onDarkSub = Color(0xFFA9C0BC);

  static const pageBg = Color(0xFFF2F6F5);
  static const card = Color(0xFFFFFFFF);
  static const line = Color(0xFFD9E4E2);
  static const lineSoft = Color(0xFFE8EFED);
  static const textMain = Color(0xFF1B2624);
  static const textSub = Color(0xFF33423F);
  static const textMuted = Color(0xFF5A6B68);

  static const cta = Color(0xFF00796B);
  static const ctaPressed = Color(0xFF00695C);
  static const amountRed = Color(0xFFC62828);
  static const success = Color(0xFF1B5E20);
  static const successBg = Color(0xFFE8F5E9);
  static const memberGold = Color(0xFFFFF8E1);
  static const disabled = Color(0xFFE9EEEC);
  static const mintChip = Color(0xFFE0F2F1);
}

class SelfText {
  /// 金额统一启用等宽数字，避免跳动
  static TextStyle money(double size, {Color color = SelfColors.amountRed, FontWeight weight = FontWeight.w700}) =>
      TextStyle(
        fontSize: size,
        fontWeight: weight,
        color: color,
        fontFeatures: const [FontFeature('tnum')],
      );

  static const label = TextStyle(fontSize: 14, color: SelfColors.textSub);
  static const body = TextStyle(fontSize: 16, color: SelfColors.textMain);
  static const hint = TextStyle(fontSize: 14, color: SelfColors.textMuted);
}

/// 统一 56dp 主按钮
class SelfPrimaryButton extends StatelessWidget {
  final String label;
  final VoidCallback? onPressed;
  final bool loading;
  const SelfPrimaryButton({
    super.key,
    required this.label,
    this.onPressed,
    this.loading = false,
  });

  @override
  Widget build(BuildContext context) {
    final enabled = onPressed != null && !loading;
    return SizedBox(
      height: 56,
      width: double.infinity,
      child: Material(
        color: enabled ? SelfColors.cta : SelfColors.disabled,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: enabled ? onPressed : null,
          child: Center(
            child: loading
                ? const SizedBox(
                    width: 22,
                    height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white),
                  )
                : Text(
                    label,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.w600,
                      color: Colors.white,
                    ),
                  ),
          ),
        ),
      ),
    );
  }
}

/// 统一 48dp 圆角输入框
class SelfTextField extends StatelessWidget {
  final TextEditingController controller;
  final String hint;
  final bool obscureText;
  final TextInputType keyboardType;
  final Widget? suffix;
  final ValueChanged<String>? onChanged;
  final ValueChanged<String>? onSubmitted;
  const SelfTextField({
    super.key,
    required this.controller,
    required this.hint,
    this.obscureText = false,
    this.keyboardType = TextInputType.text,
    this.suffix,
    this.onChanged,
    this.onSubmitted,
  });

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 48,
      child: TextField(
        controller: controller,
        obscureText: obscureText,
        keyboardType: keyboardType,
        onChanged: onChanged,
        onSubmitted: onSubmitted,
        style: const TextStyle(fontSize: 15, color: SelfColors.textMain),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: SelfText.hint,
          filled: true,
          fillColor: SelfColors.card,
          contentPadding: const EdgeInsets.symmetric(horizontal: 14),
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(12),
            borderSide: const BorderSide(color: SelfColors.line),
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(12),
            borderSide: const BorderSide(color: SelfColors.line),
          ),
          focusedBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(12),
            borderSide: const BorderSide(color: SelfColors.cta, width: 1.5),
          ),
          suffixIcon: suffix,
        ),
      ),
    );
  }
}

/// 品牌 logo（v1.2.0：透明底 mili 字标，按背景明暗自适应，不再需要圆角裁剪）
Widget selfLogo({double? width, double? height, bool onDark = true}) =>
    BrandLogo(onDark: onDark, width: width, height: height);

/// 金额文本（tnum 等宽数字）
Widget selfMoneyText(String text, double size,
        {Color color = SelfColors.amountRed, FontWeight weight = FontWeight.w700}) =>
    Text(text, style: SelfText.money(size, color: color, weight: weight));

/// 金额格式化（保留两位小数）
String yuan(num value) => '¥${(value is double ? value : value.toDouble()).toStringAsFixed(2)}';

/// 三段式错误文案：不暴露堆栈、HTTP 状态码与内部异常类
class SelfErrorText {
  static String of(Object error, {String scene = '连接'}) {
    final raw = error.toString();
    if (raw.contains('登录已过期')) {
      return '登录状态已失效\n请重新连接后台后继续\n联系工作人员协助处理';
    }
    if (raw.contains('账号或密码错误') || raw.contains('密码')) {
      return '工号或连接密码不正确\n请输入该工号在后台的登录密码\n核对后重试';
    }
    if (raw.contains('连接失败') || raw.contains('ClientException') ||
        raw.contains('SocketException') || raw.contains('TimeoutException') ||
        raw.contains('timed out') || raw.contains('请求失败')) {
      return '$scene失败：暂时连不上服务器\n请确认设备与后台在同一网络、后台正在运行\n检查服务器地址后重试';
    }
    if (raw.contains('不存在') || raw.contains('未找到')) {
      return '未找到对应信息\n请核对输入内容或联系工作人员\n确认后再试';
    }
    return '$scene失败：后台暂时无法处理\n请稍候再试或联系工作人员\n无需重复付款';
  }
}
