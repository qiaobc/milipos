import 'package:flutter/material.dart';

/// 收银台通用数字键盘（登录 / 会员查询 / 营业员编码 复用）
/// 布局对齐真机截图：7 8 9 ⌫ / 4 5 6 清空 / 1 2 3 符号 / . 0 确定键
class NumPad extends StatelessWidget {
  /// 按下一个字符（数字或小数点）
  final void Function(String ch) onInput;
  /// 退格
  final VoidCallback onBackspace;
  /// 清空
  final VoidCallback onClear;
  /// 确定按钮（可空：为空时不显示确定键，尺寸给数字键）
  final VoidCallback? onDone;
  /// 确定按钮文字
  final String doneLabel;
  /// 主题色（青绿）
  final Color primary;
  /// 单个按键高度
  final double keyHeight;

  const NumPad({
    super.key,
    required this.onInput,
    required this.onBackspace,
    required this.onClear,
    this.onDone,
    this.doneLabel = '确定',
    this.primary = const Color(0xFF00897B),
    this.keyHeight = 44,
  });

  Widget _key(String label, VoidCallback onTap,
      {Color? bg, Color? fg, bool flex = false}) {
    return Expanded(
      flex: flex ? 2 : 1,
      child: Padding(
        padding: const EdgeInsets.all(3),
        child: SizedBox(
          height: keyHeight,
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: bg ?? Colors.white,
              foregroundColor: fg ?? const Color(0xFF222222),
              elevation: bg == null ? 0.5 : 0,
              padding: EdgeInsets.zero,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(4),
                side: bg == null
                    ? const BorderSide(color: Color(0xFFD9E4E2))
                    : BorderSide.none,
              ),
            ),
            onPressed: onTap,
            child: Text(label,
                style: TextStyle(
                    fontSize: 18,
                    fontWeight:
                        bg == null ? FontWeight.normal : FontWeight.bold)),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(children: [
      Row(children: [
        _key('7', () => onInput('7')),
        _key('8', () => onInput('8')),
        _key('9', () => onInput('9')),
        _key('⌫', onBackspace),
      ]),
      Row(children: [
        _key('4', () => onInput('4')),
        _key('5', () => onInput('5')),
        _key('6', () => onInput('6')),
        _key('清空', onClear, fg: primary),
      ]),
      Row(children: [
        _key('1', () => onInput('1')),
        _key('2', () => onInput('2')),
        _key('3', () => onInput('3')),
        _key('ABC', () {}, fg: Colors.grey),
      ]),
      Row(children: [
        _key('.', () => onInput('.')),
        _key('0', () => onInput('0')),
        _key('符号', () {}, fg: Colors.grey),
        if (onDone != null)
          _key(doneLabel, onDone!, bg: primary, fg: Colors.white, flex: true)
        else
          _key('00', () => onInput('00')),
      ]),
    ]);
  }
}
