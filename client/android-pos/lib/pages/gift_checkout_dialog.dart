import 'package:flutter/material.dart';
import '../api.dart';
import '../app_orientation.dart';
import '../config.dart';
import '../models.dart';

/// v2.3.0：0 元赠送 / 0 元出库确认弹窗。
///
/// 与正常收款的区别（体验规范 §2）：
/// - 上报 `payments: []`（空数组），由后台 pos-compat.service.ts 493/528-533 行补 0 元 cash
///   收款完成扣库存与出库流水；绝不传 amount=0 的支付行。
/// - 成功判据：HTTP 成功且 `paid_ok == true` 且 `short <= 0.004`。
/// - 网络异常（ApiException.code == -1）禁止写离线单、禁止显示成功、禁止清空购物车
///   （后台 sync.service.ts 354 行 payable<=0 硬性拒收）。
/// - 失败重试复用同一 `localOrderNo` 保证幂等。
class GiftCheckoutDialog extends StatefulWidget {
  final List<CartLine> cart;
  final Member? member;
  final String localOrderNo;
  final double discountAmount;
  final double roundOff;
  final int usePoints;
  final String remark;

  /// 幂等键由调用方生成，并在「重试」时保持不变。
  const GiftCheckoutDialog({
    super.key,
    required this.cart,
    required this.member,
    required this.localOrderNo,
    this.discountAmount = 0,
    this.roundOff = 0,
    this.usePoints = 0,
    this.remark = '',
  });

  @override
  State<GiftCheckoutDialog> createState() => _GiftCheckoutDialogState();
}

enum _GiftStatus { confirm, submitting, failed, networkFailed, success }

class _GiftCheckoutDialogState extends State<GiftCheckoutDialog> {
  static const Color _chrome = Color(0xFF00695C);
  static const Color _cta = Color(0xFF00796B);
  static const Color _primary = Color(0xFF00897B);
  static const Color _selectedBg = Color(0xFFE0F2F1);
  static const Color _line = Color(0xFFD9E4E2);
  static const Color _textMain = Color(0xFF1B2624);
  static const Color _textSub = Color(0xFF33423F);
  static const Color _textAux = Color(0xFF5A6B68);
  static const Color _danger = Color(0xFFD32F2F);
  static const Color _giftBg = Color(0xFFFFF8E1);
  static const Color _giftText = Color(0xFF8D6E00);

  _GiftStatus _status = _GiftStatus.confirm;
  String _message = '';
  String _orderNo = '';
  double _short = 0;

  bool get _allGift => widget.cart.isNotEmpty && widget.cart.every((c) => c.isGift);
  int get _giftCount => widget.cart.where((c) => c.isGift).length;
  double get _qtySum => widget.cart.fold<double>(0, (s, c) => s + c.qty);
  String get _qtyLabel {
    final q = _qtySum;
    if (q == q.roundToDouble()) return '${q.toInt()}';
    return q.toStringAsFixed(3).replaceAll(RegExp(r'0+$'), '').replaceAll(RegExp(r'\.$'), '');
  }

  String get _title => _allGift ? '赠送出库' : '0 元出库';
  String get _confirmLabel => _allGift ? '确认赠送出库' : '确认 0 元出库';
  String get _successTitle => _allGift ? '赠送出库成功' : '0 元出库成功';
  String get _failTitle => _allGift ? '赠送出库未完成' : '0 元出库未完成';

  double _num(dynamic v) =>
      v == null ? 0 : (v is num ? v.toDouble() : double.tryParse('$v') ?? 0);

  Future<void> _submit() async {
    if (_status == _GiftStatus.submitting || _status == _GiftStatus.success) return;
    setState(() {
      _status = _GiftStatus.submitting;
      _message = '';
      _short = 0;
    });
    final items = widget.cart.map((c) => {
          'sku_id': c.product.skuId,
          'qty': c.qty,
          'price': c.reportPrice,
          'discount_rate': c.discountRate,
          if (c.isGift) 'source': 'gift',
          if (c.isGift) 'gift_kind': c.giftKind.isNotEmpty ? c.giftKind : 'manual',
        }).toList();
    try {
      // ★ 关键契约：payments 必须传空数组，绝不传 amount=0 的支付行
      final r = await Api.checkout(
        items: items,
        payments: const <Map<String, dynamic>>[],
        localOrderNo: widget.localOrderNo,
        memberId: widget.member?.id,
        discountAmount: widget.discountAmount,
        roundOff: widget.roundOff,
        usePoints: widget.usePoints,
        remark: widget.remark,
        cashierName: '${AppConfig.user?['realName'] ?? ''}',
        warehouseId: AppConfig.storeId,
      );
      if (!mounted) return;
      final map = Map<String, dynamic>.from(r as Map);
      final paidOk = map['paid_ok'] == true;
      final short = _num(map['short']);
      if (paidOk && short <= 0.004) {
        setState(() {
          _status = _GiftStatus.success;
          _orderNo = '${map['order_no'] ?? ''}';
        });
      } else {
        final msg = '${map['message'] ?? ''}';
        setState(() {
          _status = _GiftStatus.failed;
          _short = short;
          _message = msg.isNotEmpty ? msg : '后台未完成出库，请重试';
        });
      }
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _status = e.code == -1 ? _GiftStatus.networkFailed : _GiftStatus.failed;
        _message = e.message;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _status = _GiftStatus.networkFailed;
        _message = '请求失败：$e';
      });
    }
  }

  void _pop([dynamic result]) => Navigator.of(context).pop(result);

  @override
  Widget build(BuildContext context) {
    final topSafe = MediaQuery.viewPaddingOf(context).top;
    final bottomSafe = MediaQuery.viewPaddingOf(context).bottom;
    final busy = _status == _GiftStatus.submitting;
    final portrait = AppOrientation.isPortraitUi(context);
    return Dialog(
      backgroundColor: Colors.transparent,
      elevation: 0,
      insetPadding: EdgeInsets.fromLTRB(16, topSafe + 16, 16, bottomSafe + 16),
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 404, maxHeight: 360),
        child: Container(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
          ),
          padding: const EdgeInsets.all(20),
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              _header(busy),
              const SizedBox(height: 12),
              if (_status == _GiftStatus.confirm) ...[
                _infoBlock(),
                const SizedBox(height: 12),
                _preview(),
                const SizedBox(height: 16),
                _confirmButtons(portrait),
              ] else if (_status == _GiftStatus.submitting) ...[
                _infoBlock(),
                const SizedBox(height: 16),
                const SizedBox(
                  height: 44,
                  child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                    const SizedBox(width: 20, height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2.5, color: _cta)),
                    SizedBox(width: 12),
                    Text('正在提交出库…', style: TextStyle(fontSize: 14, color: _textSub)),
                  ]),
                ),
              ] else if (_status == _GiftStatus.success) ...[
                _successBlock(),
                const SizedBox(height: 16),
                SizedBox(
                  width: double.infinity,
                  height: 44,
                  child: ElevatedButton(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: _cta,
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                    onPressed: () => _pop({'ok': true, 'orderNo': _orderNo}),
                    child: const Text('完成',
                        style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                  ),
                ),
              ] else ...[
                _errorBlock(),
                const SizedBox(height: 16),
                _errorButtons(),
              ],
            ]),
          ),
        ),
      ),
    );
  }

  Widget _header(bool busy) {
    final isSuccess = _status == _GiftStatus.success;
    final isError = _status == _GiftStatus.failed || _status == _GiftStatus.networkFailed;
    final isNetwork = _status == _GiftStatus.networkFailed;
    final title = isSuccess
        ? _successTitle
        : (isNetwork ? '$_failTitle · 网络异常' : (isError ? _failTitle : _title));
    final icon = isSuccess
        ? Icons.check_circle
        : (isError ? Icons.error_outline : Icons.card_giftcard);
    final iconColor = isError ? _danger : _primary;
    return Row(children: [
      Icon(icon, size: 24, color: iconColor),
      const SizedBox(width: 8),
      Expanded(child: Text(title,
          style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: _textMain))),
      Semantics(
        button: true,
        label: '关闭',
        enabled: !busy,
        child: SizedBox(
          width: 40,
          height: 40,
          child: Material(
            color: Colors.transparent,
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              onTap: busy ? null : () => _pop(),
              child: const Icon(Icons.close, size: 20, color: _textAux),
            ),
          ),
        ),
      ),
    ]);
  }

  Widget _infoBlock() {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: _selectedBg, borderRadius: BorderRadius.circular(12)),
      child: Column(children: [
        Text(_allGift ? '无需收款' : '0 元出库 · 无需收款',
            style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: _chrome)),
        const SizedBox(height: 4),
        Text('¥0.00',
            style: const TextStyle(
              fontSize: 32,
              fontWeight: FontWeight.bold,
              color: _chrome,
              fontFeatures: [FontFeature.tabularFigures()],
            )),
        const SizedBox(height: 4),
        Text(
          _allGift
              ? '共 $_qtyLabel 件商品，其中赠品 $_giftCount 件'
              : ( _giftCount > 0
                  ? '本单含全额优惠，按 0 元结算；其中赠品 $_giftCount 件'
                  : '本单含全额优惠，按 0 元结算'),
          textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 12, color: _textAux),
        ),
      ]),
    );
  }

  Widget _preview() {
    final rows = widget.cart.take(3).toList();
    return Semantics(
      label: '出库明细预览，共 ${widget.cart.length} 行',
      child: Column(children: [
        ...rows.map((c) => SizedBox(
              height: 32,
              child: Row(children: [
                Expanded(child: Text(c.product.name,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 13, color: _textSub))),
                const SizedBox(width: 8),
                if (c.isGift) ...[
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(color: _giftBg, borderRadius: BorderRadius.circular(4)),
                    child: const Text('赠品',
                        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: _giftText)),
                  ),
                  const SizedBox(width: 6),
                ],
                Text('×${_qtyText(c.qty)}',
                    style: const TextStyle(fontSize: 13, color: _textAux)),
              ]),
            )),
        if (widget.cart.length > 3)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Align(
              alignment: Alignment.centerLeft,
              child: Text('等 ${widget.cart.length} 件商品',
                  style: const TextStyle(fontSize: 12, color: _textAux)),
            ),
          ),
      ]),
    );
  }

  String _qtyText(double q) => q == q.roundToDouble()
      ? '${q.toInt()}'
      : q.toStringAsFixed(3).replaceAll(RegExp(r'0+$'), '').replaceAll(RegExp(r'\.$'), '');

  Widget _successBlock() {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: _selectedBg, borderRadius: BorderRadius.circular(12)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('单号：$_orderNo', style: const TextStyle(fontSize: 14, color: _textSub)),
        const SizedBox(height: 6),
        Text('共 $_qtyLabel 件商品，无需收款',
            style: const TextStyle(fontSize: 14, color: _textSub)),
      ]),
    );
  }

  Widget _errorBlock() {
    final isNetwork = _status == _GiftStatus.networkFailed;
    final body = isNetwork
        ? '0 元出库需联网确认扣库存，本机无法暂存。请检查网络后重试，或先挂单暂存'
        : _message;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: isNetwork ? const Color(0xFFFFF8E1) : const Color(0xFFFFEBEE),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(body, style: const TextStyle(fontSize: 13, color: _textSub)),
        if (_short > 0.004) ...[
          const SizedBox(height: 8),
          Text('后台核算应收 ¥${_short.toStringAsFixed(2)}，请返回修改后按正常收款',
              style: const TextStyle(fontSize: 12, color: _danger)),
        ],
      ]),
    );
  }

  Widget _confirmButtons(bool portrait) {
    return Row(children: [
      SizedBox(
        width: 104,
        height: 44,
        child: OutlinedButton(
          style: OutlinedButton.styleFrom(
            foregroundColor: _textSub,
            side: const BorderSide(color: _line),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
          ),
          onPressed: () => _pop(),
          child: const Text('返回修改',
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
        ),
      ),
      const SizedBox(width: 12),
      Expanded(
        child: SizedBox(
          height: 44,
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: _cta,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            ),
            onPressed: _submit,
            child: Text(_confirmLabel,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: portrait ? 15 : 14, fontWeight: FontWeight.bold)),
          ),
        ),
      ),
    ]);
  }

  Widget _errorButtons() {
    final isNetwork = _status == _GiftStatus.networkFailed;
    if (isNetwork) {
      return Row(children: [
        SizedBox(
          width: 84,
          height: 44,
          child: OutlinedButton(
            style: OutlinedButton.styleFrom(
              foregroundColor: _textSub,
              side: const BorderSide(color: _line),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              padding: const EdgeInsets.symmetric(horizontal: 4),
            ),
            onPressed: () => _pop(),
            child: const Text('返回修改',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
          ),
        ),
        const SizedBox(width: 8),
        SizedBox(
          width: 96,
          height: 44,
          child: OutlinedButton(
            style: OutlinedButton.styleFrom(
              foregroundColor: _chrome,
              side: const BorderSide(color: _chrome),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              padding: const EdgeInsets.symmetric(horizontal: 4),
            ),
            onPressed: () => _pop({'hold': true}),
            child: const Text('挂单暂存',
                style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
          ),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: SizedBox(
            height: 44,
            child: ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: _cta,
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
              ),
              onPressed: _submit,
              child: const Text('重试',
                  style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
            ),
          ),
        ),
      ]);
    }
    return Row(children: [
      SizedBox(
        width: 104,
        height: 44,
        child: OutlinedButton(
          style: OutlinedButton.styleFrom(
            foregroundColor: _textSub,
            side: const BorderSide(color: _line),
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
          ),
          onPressed: () => _pop(),
          child: const Text('返回修改',
              style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
        ),
      ),
      const SizedBox(width: 12),
      Expanded(
        child: SizedBox(
          height: 44,
          child: ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: _cta,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
            ),
            onPressed: _submit,
            child: const Text('重试',
                style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
          ),
        ),
      ),
    ]);
  }
}
