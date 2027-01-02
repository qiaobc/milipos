import 'package:flutter/material.dart';
import '../app_orientation.dart';
import '../storage.dart';

/// 挂单 / 取单视图：左侧按单号排序的挂单列表（单号、时间、件数、金额），
/// 右侧显示所选挂单详情，底部「取单」直接恢复到购物车，可删除挂单。
/// 主界面空车点「取单」以弹窗形式打开；订单页「挂单」Tab 直接内嵌本视图。
class HeldOrdersView extends StatefulWidget {
  static const primary = Color(0xFF00695C);
  static const accent = Color(0xFF00897B);
  static const selectedBg = Color(0xFFE0F2F1);
  static const amount = Color(0xFFD32F2F);
  static const line = Color(0xFFD7E0DE);
  static const textMain = Color(0xFF1A1A1A);
  static const textAux = Color(0xFF6B7B78);

  /// 取单回调：把挂单数据交回收银页恢复到购物车，并由调用方删除该挂单
  final Future<void> Function(Map<String, dynamic> order) onResume;
  final bool compact;
  const HeldOrdersView({super.key, required this.onResume, this.compact = false});

  @override
  State<HeldOrdersView> createState() => _HeldOrdersViewState();
}

class _HeldOrdersViewState extends State<HeldOrdersView> {
  static const primary = HeldOrdersView.primary;
  static const accent = HeldOrdersView.accent;
  static const selectedBg = HeldOrdersView.selectedBg;
  static const amount = HeldOrdersView.amount;
  static const line = HeldOrdersView.line;
  static const textMain = HeldOrdersView.textMain;
  static const textAux = HeldOrdersView.textAux;

  List<Map<String, dynamic>> _held = [];
  int _selected = 0;

  @override
  void initState() {
    super.initState();
    _refresh();
  }

  Future<void> _refresh({String? selectNo}) async {
    final list = await LocalStore.getHeld();
    list.sort((a, b) => '${a['no'] ?? ''}'.compareTo('${b['no'] ?? ''}'));
    if (!mounted) return;
    int idx = 0;
    if (selectNo != null) {
      final found = list.indexWhere((h) => '${h['no']}' == selectNo);
      if (found >= 0) idx = found;
    } else if (_selected >= list.length && list.isNotEmpty) {
      idx = list.length - 1;
    }
    setState(() {
      _held = list;
      _selected = list.isEmpty ? 0 : idx;
    });
  }

  static double _num(dynamic v) =>
      v == null ? 0 : (v is num ? v.toDouble() : double.tryParse('$v') ?? 0);

  static double _lineAmount(Map<String, dynamic> it) {
    if (it['is_gift'] == true) return 0;
    final qty = _num(it['qty']);
    final price = _num(it['price']);
    final rate = it['discount_rate'] == null ? 100.0 : _num(it['discount_rate']);
    final promo = it['promo_price'] == null ? null : _num(it['promo_price']);
    return (promo ?? (price * rate / 100)) * qty;
  }

  static double _totalOf(Map<String, dynamic> h) {
    final items = (h['items'] as List?) ?? [];
    return items.fold<double>(0, (s, e) => s + _lineAmount(Map<String, dynamic>.from(e as Map)));
  }

  static String _timeText(String? iso) {
    if (iso == null || iso.isEmpty) return '';
    try {
      final dt = DateTime.parse(iso).toLocal();
      String two(int n) => n.toString().padLeft(2, '0');
      return '${two(dt.month)}-${two(dt.day)} ${two(dt.hour)}:${two(dt.minute)}';
    } catch (_) {
      return iso;
    }
  }

  static String _noOf(Map<String, dynamic> h) {
    final no = '${h['no'] ?? ''}';
    if (no.isNotEmpty) return no;
    return '${h['name'] ?? ''}';
  }

  @override
  Widget build(BuildContext context) {
    final selected = _held.isNotEmpty && _selected < _held.length ? _held[_selected] : null;
    // 竖屏/平板竖屏/窄横屏（手机横屏 600~760 宽）用上下布局，宽横屏用左右布局
    final portrait = AppOrientation.isPortraitUi(context) ||
        MediaQuery.of(context).size.width < 760;
    final listPanel = _buildListPanel(portrait);
    final detailPanel = selected == null
        ? Center(child: Text(portrait ? '选择上方挂单查看明细' : '选择左侧挂单查看明细',
            style: const TextStyle(fontSize: 14, color: textAux)))
        : _detail(selected);
    return portrait
        ? Column(children: [
            listPanel,
            const Divider(height: 1, color: line),
            Expanded(child: detailPanel),
          ])
        : Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            listPanel,
            const VerticalDivider(width: 1, color: line),
            Expanded(child: detailPanel),
          ]);
  }

  Widget _buildListPanel(bool portrait) {
    return SizedBox(
        width: portrait ? double.maxFinite : (widget.compact ? 240 : 280),
        height: portrait ? 156 : null,
        child: Column(children: [
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            color: const Color(0xFFF2F7F6),
            child: Row(children: [
              const Icon(Icons.receipt_long, size: 18, color: primary),
              const SizedBox(width: 6),
              const Text('挂单列表', style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: textMain)),
              const Spacer(),
              Text('${_held.length} 单', style: const TextStyle(fontSize: 13, color: textAux)),
            ]),
          ),
          const Divider(height: 1, color: line),
          Expanded(child: _held.isEmpty
              ? const Center(child: Padding(
                  padding: EdgeInsets.all(16),
                  child: Text('暂无挂单\n购物车有商品时点「挂单」保存',
                      textAlign: TextAlign.center, style: TextStyle(fontSize: 13, color: textAux)),
                ))
              : ListView.separated(
                  itemCount: _held.length,
                  separatorBuilder: (_, __) => const Divider(height: 1, color: line, indent: 10, endIndent: 10),
                  itemBuilder: (_, i) {
                    final h = _held[i];
                    final items = (h['items'] as List?) ?? [];
                    final active = i == _selected;
                    final total = _totalOf(h);
                    final payable = h['payable'] != null ? _num(h['payable']) :
                        (total - _num(h['order_discount']) - _num(h['round_off'])).clamp(0, double.infinity);
                    return InkWell(
                      onTap: () => setState(() => _selected = i),
                      child: Container(
                        color: active ? selectedBg : Colors.white,
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        child: Row(children: [
                          Container(width: 4, height: 40,
                              decoration: BoxDecoration(
                                  color: active ? accent : Colors.transparent,
                                  borderRadius: BorderRadius.circular(2))),
                          const SizedBox(width: 10),
                          Expanded(child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(children: [
                                Text(_noOf(h), style: TextStyle(
                                    fontSize: 18, fontWeight: FontWeight.bold,
                                    color: active ? primary : textMain)),
                                const SizedBox(width: 8),
                                Text(_timeText('${h['time']}'),
                                    style: const TextStyle(fontSize: 12, color: textAux)),
                              ]),
                              const SizedBox(height: 3),
                              Text('${items.length} 种 · ¥${payable.toStringAsFixed(2)}',
                                  style: const TextStyle(fontSize: 13, color: textAux)),
                            ],
                          )),
                        ]),
                      ),
                    );
                  },
                )),
        ]),
    );
  }

  Widget _detail(Map<String, dynamic> h) {
    final portrait = AppOrientation.isPortraitUi(context) ||
        MediaQuery.of(context).size.width < 760;
    final wQty = portrait ? 48.0 : 56.0;
    final wUnit = portrait ? 64.0 : 74.0;
    final wAmt = portrait ? 72.0 : 84.0;
    final items = (h['items'] as List?) ?? [];
    final total = _totalOf(h);
    final discount = _num(h['order_discount']);
    final roundOff = _num(h['round_off']);
    final pointsAmt = _num(h['points_amount']);
    final payable = h['payable'] != null
        ? _num(h['payable'])
        : (total - discount - roundOff - pointsAmt).clamp(0, double.infinity);
    final memberName = h['member'] is Map
        ? '${(h['member'] as Map)['name'] ?? ''}'
        : '${h['member_name'] ?? ''}';
    final remark = '${h['remark'] ?? ''}';

    return Column(children: [
      Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
        color: const Color(0xFFF2F7F6),
        child: Row(children: [
          Text('挂单 ${_noOf(h)}', style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold, color: primary)),
          const SizedBox(width: 12),
          Text(_timeText('${h['time']}'), style: const TextStyle(fontSize: 13, color: textAux)),
          const Spacer(),
          Text('¥${payable.toStringAsFixed(2)}',
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.bold, color: amount)),
        ]),
      ),
      if (memberName.isNotEmpty || remark.isNotEmpty)
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 6),
          child: Wrap(spacing: 12, runSpacing: 4, children: [
            if (memberName.isNotEmpty)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(color: selectedBg, borderRadius: BorderRadius.circular(4)),
                child: Text('会员：$memberName', style: const TextStyle(fontSize: 12, color: primary)),
              ),
            if (remark.isNotEmpty) Text('备注：$remark', style: const TextStyle(fontSize: 12, color: textAux)),
          ]),
        ),
      // 明细表头
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        color: const Color(0xFFFAFCFB),
        child:         Row(children: [
          const Expanded(flex: 5, child: Text('商品', style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: textAux))),
          SizedBox(width: wQty, child: Text('数量', textAlign: TextAlign.right, style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: textAux))),
          SizedBox(width: wUnit, child: Text('单价', textAlign: TextAlign.right, style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: textAux))),
          SizedBox(width: wAmt, child: Text('金额', textAlign: TextAlign.right, style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold, color: textAux))),
        ]),
      ),
      const Divider(height: 1, color: line),
      Expanded(child: ListView.separated(
        padding: const EdgeInsets.symmetric(horizontal: 16),
        itemCount: items.length,
        separatorBuilder: (_, __) => const Divider(height: 1, color: Color(0xFFEDF2F1)),
        itemBuilder: (_, i) {
          final it = Map<String, dynamic>.from(items[i] as Map);
          final p = Map<String, dynamic>.from(it['product'] ?? {});
          final qty = _num(it['qty']);
          final amt = _lineAmount(it);
          final unit = qty > 0 ? amt / qty : _num(it['price']);
          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Row(children: [
              Expanded(flex: 5, child: Text(
                  '${it['is_gift'] == true ? '[赠] ' : ''}${p['name'] ?? ''}',
                  style: const TextStyle(fontSize: 14, color: textMain),
                  maxLines: 1, overflow: TextOverflow.ellipsis)),
              SizedBox(width: wQty, child: Text('×${qty.toStringAsFixed(qty == qty.roundToDouble() ? 0 : 2)}',
                  textAlign: TextAlign.right, style: const TextStyle(fontSize: 14, color: textMain))),
              SizedBox(width: wUnit, child: Text('¥${unit.toStringAsFixed(2)}',
                  textAlign: TextAlign.right, style: const TextStyle(fontSize: 14, color: textAux))),
              SizedBox(width: wAmt, child: Text('¥${amt.toStringAsFixed(2)}',
                  textAlign: TextAlign.right, style: const TextStyle(fontSize: 14, color: textMain))),
            ]),
          );
        },
      )),
      // 汇总
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
        decoration: const BoxDecoration(border: Border(top: BorderSide(color: line))),
        child: Wrap(spacing: 12, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
          Text('商品合计 ¥${total.toStringAsFixed(2)}', style: const TextStyle(fontSize: 13, color: textAux)),
          if (discount > 0)
            Text('整单优惠 -¥${discount.toStringAsFixed(2)}', style: const TextStyle(fontSize: 13, color: textAux)),
          if (roundOff > 0)
            Text('抹零 -¥${roundOff.toStringAsFixed(2)}', style: const TextStyle(fontSize: 13, color: textAux)),
          Text('应收 ¥${payable.toStringAsFixed(2)}',
              style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: amount)),
        ]),
      ),
      // 操作按钮
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
        child: Row(children: [
          OutlinedButton.icon(
            onPressed: () async {
              await LocalStore.removeHeldByNo('${h['no']}');
              await _refresh();
            },
            icon: const Icon(Icons.delete_outline, color: amount, size: 18),
            label: const Text('删除', style: TextStyle(color: amount, fontSize: 14)),
            style: OutlinedButton.styleFrom(
              side: const BorderSide(color: amount),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
            ),
          ),
          const SizedBox(width: 10),
          Expanded(child: ElevatedButton.icon(
            onPressed: () async {
              await widget.onResume(Map<String, dynamic>.from(h));
              await LocalStore.removeHeldByNo('${h['no']}');
              await _refresh();
            },
            icon: const Icon(Icons.playlist_play, size: 20),
            label: const Text('取单', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
            style: ElevatedButton.styleFrom(
              backgroundColor: accent,
              foregroundColor: Colors.white,
              minimumSize: const Size(0, 48),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
          )),
        ]),
      ),
    ]);
  }
}

/// 空车点「取单」时弹出的居中矩形框
Future<void> showHeldOrdersDialog(
  BuildContext context, {
  required Future<void> Function(Map<String, dynamic> order) onResume,
}) async {
  final size = MediaQuery.of(context).size;
  final portrait = AppOrientation.isPortraitUi(context) || size.width < 760;
  await showDialog<void>(
    context: context,
    builder: (ctx) => Dialog(
      backgroundColor: Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      insetPadding: EdgeInsets.symmetric(horizontal: portrait ? 12 : 40, vertical: 24),
      child: SizedBox(
        width: portrait ? size.width - 24 : (size.width - 80).clamp(560.0, 1020.0),
        height: portrait ? size.height - 48 : (size.height - 64).clamp(360.0, 640.0),
        child: Column(children: [
          Container(
            width: double.infinity,
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
            decoration: const BoxDecoration(
              color: HeldOrdersView.primary,
              borderRadius: BorderRadius.vertical(top: Radius.circular(12)),
            ),
            child: Row(children: [
              const Icon(Icons.bookmark_border, color: Colors.white, size: 22),
              const SizedBox(width: 10),
              const Text('取单', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: Colors.white)),
              const Spacer(),
              IconButton(
                icon: const Icon(Icons.close, color: Colors.white),
                tooltip: '关闭',
                onPressed: () => Navigator.pop(ctx),
              ),
            ]),
          ),
          Expanded(child: HeldOrdersView(onResume: (order) async {
            await onResume(order);
            if (ctx.mounted) Navigator.pop(ctx);
          })),
        ]),
      ),
    ),
  );
}
