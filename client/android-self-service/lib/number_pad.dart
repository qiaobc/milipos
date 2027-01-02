import 'package:flutter/material.dart';
import 'config.dart';

/// 数字输入框：大键数字键盘（默认，键 ≥44）+ 可回落系统键盘。
/// 用于收银台的金额 / 数量 / 折扣 / 积分等弹窗输入。
class NumField extends StatefulWidget {
  final TextEditingController controller;
  final bool decimal;
  final String prefix;
  final String suffix;
  final String? label;
  final String? hint;
  final double width;

  const NumField({
    super.key,
    required this.controller,
    this.decimal = true,
    this.prefix = '',
    this.suffix = '',
    this.label,
    this.hint,
    this.width = 320,
  });

  @override
  State<NumField> createState() => _NumFieldState();
}

class _NumFieldState extends State<NumField> {
  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_refresh);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_refresh);
    super.dispose();
  }

  void _refresh() {
    if (mounted) setState(() {});
  }

  void _input(String ch) {
    final c = widget.controller;
    final s = c.text;
    if (ch == '.') {
      if (!widget.decimal || s.contains('.')) return;
      c.text = s.isEmpty ? '0.' : '$s.';
    } else {
      // 数字长度上限，防止误触输入超长
      if (s.replaceAll('.', '').length >= 12) return;
      c.text = '$s$ch';
    }
  }

  void _backspace() {
    final c = widget.controller;
    if (c.text.isNotEmpty) {
      c.text = c.text.substring(0, c.text.length - 1);
    }
  }

  void _clear() => widget.controller.clear();

  @override
  Widget build(BuildContext context) {
    if (!AppConfig.bigKeypad) {
      return TextField(
        controller: widget.controller,
        autofocus: true,
        keyboardType: TextInputType.numberWithOptions(decimal: widget.decimal),
        decoration: InputDecoration(
          labelText: widget.label,
          hintText: widget.hint,
          prefixText: widget.prefix.isEmpty ? null : widget.prefix,
          suffixText: widget.suffix.isEmpty ? null : widget.suffix,
          border: const OutlineInputBorder(),
        ),
      );
    }
    return SizedBox(
      width: widget.width,
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (widget.label != null) ...[
            Text(widget.label!,
                style: const TextStyle(fontSize: 13, color: Color(0xFF5A6B68))),
            const SizedBox(height: 6),
          ],
          Container(
            height: 48,
            padding: const EdgeInsets.symmetric(horizontal: 12),
            decoration: BoxDecoration(
              color: const Color(0xFFF2F6F5),
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: const Color(0xFFD9E4E2)),
            ),
            child: Row(children: [
              if (widget.prefix.isNotEmpty)
                Text(widget.prefix,
                    style: const TextStyle(fontSize: 18, color: Color(0xFF33423F))),
              Expanded(
                child: Text(
                  widget.controller.text.isEmpty
                      ? (widget.hint ?? '')
                      : widget.controller.text,
                  textAlign: TextAlign.right,
                  style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.bold,
                      color: Color(0xFF1B2624)),
                ),
              ),
              if (widget.suffix.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(left: 6),
                  child: Text(widget.suffix,
                      style: const TextStyle(fontSize: 16, color: Color(0xFF5A6B68))),
                ),
            ]),
          ),
          const SizedBox(height: 10),
          NumberPad(
            primary: const Color(0xFF00897B),
            onInput: _input,
            onBackspace: _backspace,
            onClear: _clear,
            decimal: widget.decimal,
          ),
        ],
      ),
    );
  }
}

/// 收银台大键数字键盘：7 8 9 ⌫ / 4 5 6 清空 / 1 2 3 00 / . 0 ⌫，单键 ≥44。
class NumberPad extends StatelessWidget {
  final void Function(String ch) onInput;
  final VoidCallback onBackspace;
  final VoidCallback onClear;
  final Color primary;
  final double keyHeight;
  final bool decimal;

  const NumberPad({
    super.key,
    required this.onInput,
    required this.onBackspace,
    required this.onClear,
    this.primary = const Color(0xFF00897B),
    this.keyHeight = 48,
    this.decimal = true,
  });

  Widget _key(String label, VoidCallback? onTap, {int flex = 1, bool active = true}) {
    return Expanded(
      flex: flex,
      child: Padding(
        padding: const EdgeInsets.all(3),
        child: SizedBox(
          height: keyHeight,
          child: Material(
            color: active ? Colors.white : const Color(0xFFE9EEEC),
            borderRadius: BorderRadius.circular(10),
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: active ? onTap : null,
              child: Container(
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(10),
                  border: active
                      ? Border.all(color: const Color(0xFFD9E4E2))
                      : null,
                ),
                child: Text(label,
                    style: TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.w600,
                        color: active
                            ? const Color(0xFF1B2624)
                            : const Color(0xFF8A9996))),
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Column(mainAxisSize: MainAxisSize.min, children: [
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
        _key('清空', onClear),
      ]),
      Row(children: [
        _key('1', () => onInput('1')),
        _key('2', () => onInput('2')),
        _key('3', () => onInput('3')),
        _key('00', () => onInput('00')),
      ]),
      Row(children: [
        _key('.', decimal ? () => onInput('.') : null, active: decimal),
        _key('0', () => onInput('0'), flex: 2),
        _key('⌫', onBackspace),
      ]),
    ]);
  }
}
