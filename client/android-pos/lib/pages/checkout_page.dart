import 'dart:math';
import 'package:flutter/material.dart';
import '../api.dart';
import '../config.dart';
import '../models.dart';
import '../receipt_print.dart';
import '../storage.dart';
import '../ticket.dart';

/// 结算弹窗：选支付方式 → 收款 → 开单。断网时自动存为离线单，联网后再同步。
/// v1.6.2：由整页改为居中矩形弹窗；支付方式最多显示 4 个，其余收进「其他」。
class CheckoutPage extends StatefulWidget {
  final List<CartLine> cart;
  final Member? member;
  final double payable;
  final List<PayMethod> payMethods;
  // v1.7.0：与后台 /api/pos/checkout 对齐的订单级字段
  final double discountAmount;
  final double roundOff;
  final int usePoints;
  final String remark;
  /// 快捷支付（现金）：点即收款、实收=应收、不找零，隐藏支付方式与找零输入。
  final bool quickCash;
  const CheckoutPage({
    super.key,
    required this.cart,
    required this.member,
    required this.payable,
    required this.payMethods,
    this.discountAmount = 0,
    this.roundOff = 0,
    this.usePoints = 0,
    this.remark = '',
    this.quickCash = false,
  });

  @override
  State<CheckoutPage> createState() => _CheckoutPageState();
}

class _CheckoutPageState extends State<CheckoutPage> {
  String _channel = 'CASH';
  String _channelName = '现金';
  final TextEditingController _paidCtrl = TextEditingController();
  final TextEditingController _tradeNoCtrl = TextEditingController();
  bool _paying = false;

  // 支付方式图标。聪明付款若后台已修复会返回 CONGMINGPAY 独立 code。
  static const _icons = {
    'CASH': Icons.money,
    'WECHAT': Icons.chat_bubble_outline,
    'ALIPAY': Icons.account_balance_wallet,
    'BALANCE': Icons.card_membership,
    'JUCAI': Icons.qr_code,
    'CONGMINGPAY': Icons.qr_code_2,
    'BANK': Icons.credit_card,
    'COUPON': Icons.confirmation_number,
    'POINTS': Icons.stars,
  };

  /// 后台未修复时，巨彩付/聪明付款都返回 code=JUCAI。用「code+name」做唯一键区分，
  /// 避免两个选项同时高亮；提交时聪明付款仍发 JUCAI（后台当前只认这个），修复后自动用新 code。
  String _key(String code, String name) => '$code|$name';
  String get _selectedKey => _key(_channel, _channelName);

  @override
  void initState() {
    super.initState();
    if (widget.quickCash) {
      // 快捷支付：固定现金通道，实收=应收，不找零
      _channel = 'CASH';
      _channelName = '现金';
    } else if (widget.payMethods.isNotEmpty) {
      // 默认现金，且预填应收金额
      _channel = widget.payMethods.first.code;
      _channelName = widget.payMethods.first.name;
    }
    _paidCtrl.text = widget.payable.toStringAsFixed(2);
  }

  double get _paid => double.tryParse(_paidCtrl.text) ?? 0;
  double get _change => _paid - widget.payable;

  Future<void> _doCheckout() async {
    if (widget.cart.isEmpty) return;
    // 储值卡支付必须先识别会员，否则后台会拒绝（实测：1001 储值支付需要先识别会员）
    if (_channel == 'BALANCE' && widget.member == null) {
      _toast('会员卡支付请先识别会员（返回收银台点"点击选择会员"）');
      return;
    }
    if (_paid <= 0 && widget.payable > 0) {
      _toast('请填写实收金额');
      return;
    }
    setState(() => _paying = true);
    final localNo = 'POS-${DateTime.now().millisecondsSinceEpoch}-${Random().nextInt(1000)}';
    final items = widget.cart.map((c) => {
          'sku_id': c.product.skuId,
          'qty': c.qty,
          // 上报档案价/会员价或人工改价，促销由后台自行重算，避免被当改价拒单
          'price': c.reportPrice,
          'discount_rate': c.discountRate,
          if (c.isGift) 'source': 'gift',
          if (c.isGift) 'gift_kind': c.giftKind.isNotEmpty ? c.giftKind : 'manual',
        }).toList();
    // pay_type 直接采用后台支付列表返回的 code：
    //  后台未修复时聪明付款也返回 JUCAI（走巨彩付通道，能收能退）；
    //  按修复方案改好后自动返回 CONGMINGPAY，此处无需改动即走聪明付款通道。
    // 现金：把「实收」当支付金额上报，后台按 金额-应收 算出找零并写入 change_amount，
    //       否则实收 130/应收 126.10 这种单的 3.90 找零永远进不了库（历史 v1.8.0 及以前的问题）。
    // 其它通道（微信/支付宝/储值/太米/巨彩付）：实收必然等于应收，仍按应收上报，避免误填多收。
    final isCash = _channel.toUpperCase() == 'CASH';
    final payAmount = isCash && _paid > 0 ? _paid : widget.payable;
    final payments = [
      {'pay_type': _channel, 'amount': payAmount, 'trade_no': _tradeNoCtrl.text.trim()},
    ];

    try {
      final r = await Api.checkout(
        items: items,
        payments: payments,
        localOrderNo: localNo,
        memberId: widget.member?.id,
        discountAmount: widget.discountAmount,
        roundOff: widget.roundOff,
        usePoints: widget.usePoints,
        remark: widget.remark,
        cashierName: '${AppConfig.user?['realName'] ?? ''}',
        warehouseId: AppConfig.storeId,
      );
      if (!mounted) return;
      setState(() => _paying = false);
      _showResult(
        ok: true,
        orderNo: '${r['order_no'] ?? ''}',
        amount: _num(r['payable']),
        change: _change,
        message: '${r['message'] ?? ''}',
      );
    } on ApiException catch (e) {
      // 网络错误 → 存为离线单，保证收银不中断
      if (e.code == -1) {
        await LocalStore.addOffline({
          'externalNo': localNo,
          'memberId': widget.member?.id,
          'channel': _channel.toLowerCase(),
          'channelTradeNo': _tradeNoCtrl.text.trim(),
          'items': widget.cart.map((c) => {
            'productId': c.product.skuId,
            'qty': c.qty,
            'unitPrice': c.isGift ? 0 : c.reportPrice,
            'discountRate': c.discountRate,
            'isGift': c.isGift,
            'giftKind': c.giftKind,
          }).toList(),
          'discountAmount': widget.discountAmount,
          'roundingAmount': widget.roundOff,
          'pointsUsed': widget.usePoints,
          'payable': widget.payable,
          'source': 'ANDROID-OFFLINE',
          'remark': widget.remark.isNotEmpty ? widget.remark : '安卓离线单',
          'createdAt': DateTime.now().toIso8601String(),
        });
        if (!mounted) return;
        setState(() => _paying = false);
        _showResult(ok: true, offline: true, orderNo: localNo,
            amount: widget.payable, change: _change);
      } else {
        setState(() => _paying = false);
        _toast(e.message);
      }
    }
  }

  double _num(dynamic v) =>
      v == null ? 0 : (v is num ? v.toDouble() : double.tryParse('$v') ?? 0);

  // ==================== 小票打印（v1.9.1） ====================
  TicketTpl? _tpl;
  String _qrMode = 'ereceipt';
  bool _tplLoaded = false;

  /// 拉一次后台模板（失败静默：出票时走兜底样式）
  Future<void> _ensureTpl() async {
    if (_tplLoaded) return;
    _tplLoaded = true;
    try {
      final r = await Api.ticketTemplates();
      final raw = (r['ticketTpls'] is List) ? r['ticketTpls'] as List : const [];
      final list = raw
          .whereType<Map>()
          .map((e) => TicketTpl.fromJson(Map<String, dynamic>.from(e)))
          .toList();
      final qr = (r['qr'] is Map) ? Map<String, dynamic>.from(r['qr'] as Map) : <String, dynamic>{};
      _qrMode = '${qr['mode'] ?? 'ereceipt'}';
      final want = AppConfig.ticketTplKey;
      TicketTpl? picked;
      if (want.isNotEmpty) {
        for (final t in list) {
          if (t.key == want) picked = t;
        }
      }
      picked ??= list.where((t) => t.isDefault).isNotEmpty
          ? list.firstWhere((t) => t.isDefault)
          : (list.isNotEmpty ? list.first : null);
      _tpl = picked;
    } catch (_) {
      _tpl = null;
    }
  }

  String _two(int n) => n.toString().padLeft(2, '0');

  String _qtyText(double q) =>
      q == q.roundToDouble() ? '${q.toInt()}' : q.toStringAsFixed(2);

  String _maskPhone(String p) =>
      p.length >= 7 ? '${p.substring(0, 3)}****${p.substring(p.length - 4)}' : p;

  TicketData _ticketData(String orderNo, double amount, double change) {
    final now = DateTime.now();
    final time = '${now.year}-${_two(now.month)}-${_two(now.day)} '
        '${_two(now.hour)}:${_two(now.minute)}:${_two(now.second)}';
    final paid = widget.quickCash ? amount : (double.tryParse(_paidCtrl.text) ?? amount);
    final m = widget.member;
    final memberText = m == null
        ? ''
        : (m.phone.isNotEmpty ? _maskPhone(m.phone) : (m.name.isNotEmpty ? m.name : ''));
    return TicketData(
      shop: AppConfig.storeName ?? '',
      meta: {
        'no': orderNo,
        'time': time,
        'cashier': '${AppConfig.user?['realName'] ?? AppConfig.user?['username'] ?? ''}',
        'device': AppConfig.deviceNo,
        'member': memberText,
      },
      items: widget.cart
          .map((c) => TicketItem(
                name: c.product.shortName.isNotEmpty ? c.product.shortName : c.product.name,
                barcode: c.product.barCode,
                price: c.price.toStringAsFixed(2),
                qty: _qtyText(c.qty),
                amount: c.amount.toStringAsFixed(2),
              ))
          .toList(),
      payable: amount.toStringAsFixed(2),
      received: paid.toStringAsFixed(2),
      change: (change > 0 ? change : 0).toStringAsFixed(2),
      method: _channelName,
      parts: [
        '$_channelName ${paid.toStringAsFixed(2)}',
        if (widget.discountAmount > 0) '优惠 ${widget.discountAmount.toStringAsFixed(2)}',
        if (widget.usePoints > 0) '积分抵扣 ${widget.usePoints}',
      ],
    );
  }

  /// 出票：手动点按钮时失败要提示，自动出票只在成功时轻提示
  Future<void> _printTicket(String orderNo, double amount, double change,
      {bool manual = false}) async {
    if (AppConfig.printerIp.trim().isEmpty) {
      if (manual) _toast('还没填打印机 IP：设置 → 小票打印');
      return;
    }
    try {
      await _ensureTpl();
      final data = _ticketData(orderNo, amount, change);
      final cols = AppConfig.printerPaper == '80' ? 48 : 32;
      var segs = _tpl != null
          ? TicketLayout.render(_tpl!, data, qrMode: _qrMode, colsOverride: cols)
          : TicketLayout.fallback(data, cols: cols);
      var qrUrl = '';
      if (_tpl == null || _tpl!.hasQr) {
        try {
          final r = await Api.reviewUrl(orderNo);
          final u = '${r['url'] ?? ''}';
          if (u.isNotEmpty) qrUrl = ReceiptPrint.qrUrlFor(u);
        } catch (_) {}
        if (qrUrl.isEmpty && _tpl != null && _tpl!.hasQr) {
          segs = TicketLayout.render(_tpl!, data,
              qrMode: _qrMode, colsOverride: cols, showQr: false);
        }
      }
      final err = await ReceiptPrint.printSegs(
        segs: segs,
        paper: AppConfig.printerPaper,
        cols: cols,
        qrImageUrl: qrUrl.isEmpty ? null : qrUrl,
      );
      if (err != null) {
        _toast('打印失败：$err');
      } else if (manual) {
        _toast('小票已打印');
      }
    } catch (e) {
      if (manual) _toast('打印失败：$e');
    }
  }

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  void _showResult({
    required bool ok,
    required String orderNo,
    required double amount,
    required double change,
    bool offline = false,
    String message = '',
  }) {
    // 自动出票（没配打印机 IP 时 _printTicket 直接跳过，不会打断收银）
    if (!offline && AppConfig.autoPrint) {
      _printTicket(orderNo, amount, change);
    }
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        title: Row(children: [
          Icon(offline ? Icons.cloud_off : Icons.check_circle,
              color: offline ? Colors.orange : const Color(0xFF00897B)),
          const SizedBox(width: 8),
          Text(offline ? '已离线开单' : '收款成功'),
        ]),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('单号：$orderNo'),
              Text('金额：¥${amount.toStringAsFixed(2)}'),
              if (!offline && change > 0)
                Text('找零：¥${change.toStringAsFixed(2)}',
                    style: const TextStyle(color: Colors.red, fontSize: 18)),
              if (!offline && message.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(message, style: const TextStyle(color: Colors.orange, fontSize: 13)),
                ),
              if (offline)
                const Padding(
                  padding: EdgeInsets.only(top: 10),
                  child: Text('当前网络不可用，订单已存本机（右上角红色云图标显示待传笔数）。'
                      '联网后点该图标上传；若上传失败，到「订单 → 离线单」查看原因并重试，切勿删除未上传的单据。',
                      style: TextStyle(fontSize: 12, color: Colors.orange)),
                ),
            ]),
        actions: [
          if (!offline)
            TextButton.icon(
              onPressed: () => _printTicket(orderNo, amount, change, manual: true),
              icon: const Icon(Icons.print, size: 18),
              label: const Text('打印小票'),
            ),
          TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('完成')),
        ],
      ),
    ).then((_) => Navigator.of(context).pop({'ok': true}));
  }

  @override
  Widget build(BuildContext context) {
    final mainMethods = widget.payMethods.take(4).toList();
    final otherMethods = widget.payMethods.skip(4).toList();
    final selectedInOthers =
        otherMethods.any((m) => _key(m.code, m.name) == _selectedKey);

    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      child: SizedBox(
        width: double.maxFinite,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 560, maxHeight: 680),
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(18),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(children: [
                  const Icon(Icons.point_of_sale,
                      size: 22, color: Color(0xFF00695C)),
                  const SizedBox(width: 8),
                  const Text('结算收款',
                      style: TextStyle(fontSize: 20, fontWeight: FontWeight.bold)),
                  const Spacer(),
                  IconButton(
                    tooltip: '关闭',
                    icon: const Icon(Icons.close),
                    onPressed:
                        _paying ? null : () => Navigator.of(context).pop(),
                  ),
                ]),
                const SizedBox(height: 4),
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  decoration: BoxDecoration(
                    color: const Color(0xFFFAFAFA),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: const Color(0xFFE0E0E0)),
                  ),
                  child: Column(children: [
                    const Text('应收金额',
                        style: TextStyle(fontSize: 14, color: Colors.grey)),
                    Text('¥${widget.payable.toStringAsFixed(2)}',
                        style: const TextStyle(
                            fontSize: 38,
                            color: Colors.red,
                            fontWeight: FontWeight.bold)),
                    if (widget.member != null)
                      Text('会员：${widget.member!.name}  积分：${widget.member!.points}',
                          style: const TextStyle(fontSize: 13, color: Colors.grey)),
                  ]),
                ),
                if (widget.quickCash) ...[
                  const SizedBox(height: 14),
                  Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                    decoration: BoxDecoration(
                      color: const Color(0xFFE0F2F1),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: const Row(children: [
                      Icon(Icons.bolt, color: Color(0xFF00897B), size: 20),
                      SizedBox(width: 8),
                      Expanded(
                        child: Text('快捷支付：现金收款，实收=应收，不找零',
                            style: TextStyle(
                                fontSize: 14,
                                color: Color(0xFF00695C),
                                fontWeight: FontWeight.bold)),
                      ),
                    ]),
                  ),
                ] else ...[
                  const SizedBox(height: 14),
                  const Text('选择支付方式',
                      style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 8),
                  if (mainMethods.isEmpty)
                    const Padding(
                      padding: EdgeInsets.only(bottom: 8),
                      child: Text('未获取到支付方式，请检查后台支付配置',
                          style: TextStyle(color: Colors.orange, fontSize: 13)),
                    ),
                  for (int i = 0; i < mainMethods.length; i += 2) ...[
                    Row(children: [
                      Expanded(
                        child: _payMethodButton(
                            mainMethods[i],
                            _key(mainMethods[i].code, mainMethods[i].name) ==
                                _selectedKey),
                      ),
                      const SizedBox(width: 10),
                      if (i + 1 < mainMethods.length)
                        Expanded(
                          child: _payMethodButton(
                              mainMethods[i + 1],
                              _key(mainMethods[i + 1].code,
                                      mainMethods[i + 1].name) ==
                                  _selectedKey),
                        )
                      else
                        const Spacer(),
                    ]),
                    if (i + 2 < mainMethods.length) const SizedBox(height: 10),
                  ],
                  if (otherMethods.isNotEmpty) ...[
                    const SizedBox(height: 10),
                    SizedBox(
                      height: 52,
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          foregroundColor:
                              selectedInOthers ? Colors.white : const Color(0xFF00897B),
                          backgroundColor:
                              selectedInOthers ? const Color(0xFF00897B) : Colors.white,
                          side: const BorderSide(
                              color: Color(0xFF00897B), width: 1.5),
                          textStyle: const TextStyle(
                              fontSize: 15, fontWeight: FontWeight.bold),
                          shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(8)),
                        ),
                        icon: Icon(selectedInOthers
                            ? Icons.check_circle
                            : Icons.more_horiz),
                        label: Text(selectedInOthers
                            ? '其他：$_channelName'
                            : '其他支付方式'),
                        onPressed: _showOtherPayMethods,
                      ),
                    ),
                  ],
                  if (_channel == 'BALANCE' && widget.member == null)
                    const Padding(
                      padding: EdgeInsets.only(top: 8),
                      child: Text('提示：会员卡支付需先在收银台识别会员',
                          style: TextStyle(color: Colors.orange, fontSize: 13)),
                    ),
                  if (_channel == 'POINTS' || _channel == 'COUPON')
                    const Padding(
                      padding: EdgeInsets.only(top: 8),
                      child: Text('提示：该方式需要后台开通对应通道，退货功能依赖后台配置',
                          style: TextStyle(color: Colors.orange, fontSize: 13)),
                    ),
                  const SizedBox(height: 14),
                  TextField(
                    controller: _paidCtrl,
                    keyboardType:
                        const TextInputType.numberWithOptions(decimal: true),
                    decoration: const InputDecoration(
                      labelText: '实收金额',
                      prefixText: '¥ ',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text('找零：¥${_change > 0 ? _change.toStringAsFixed(2) : "0.00"}',
                      style:
                          const TextStyle(fontSize: 16, color: Color(0xFF00897B))),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _tradeNoCtrl,
                    decoration: const InputDecoration(
                      labelText: '付款码/交易单号（扫码支付时填写，可留空）',
                      border: OutlineInputBorder(),
                    ),
                  ),
                ],
                const SizedBox(height: 16),
                SizedBox(
                  height: 62,
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFF00A79D),
                      foregroundColor: Colors.white,
                      textStyle:
                          const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
                      shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(8)),
                    ),
                    icon: _paying
                        ? const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(
                                color: Colors.white, strokeWidth: 2))
                        : const Icon(Icons.check, size: 24),
                    label: Text(_paying
                        ? '正在收款…'
                        : (widget.quickCash ? '确认收款（现金）' : '确 定 收 款')),
                    onPressed: _paying ? null : _doCheckout,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  /// 「其他」二级弹窗：只列出主框未展示的支付方式。
  void _showOtherPayMethods() {
    final others = widget.payMethods.skip(4).toList();
    if (others.isEmpty) return;
    showDialog(
      context: context,
      barrierDismissible: true,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.white,
        insetPadding: EdgeInsets.symmetric(
            horizontal: MediaQuery.of(context).size.width < 600 ? 12 : 24, vertical: 24),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 420),
          child: SizedBox(
            width: double.maxFinite,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(children: [
                  const Icon(Icons.more_horiz,
                      color: Color(0xFF00897B)),
                  const SizedBox(width: 8),
                  const Text('更多支付方式',
                      style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
                  const Spacer(),
                  IconButton(
                    tooltip: '关闭',
                    icon: const Icon(Icons.close),
                    onPressed: () => Navigator.of(ctx).pop(),
                  ),
                ]),
                const SizedBox(height: 6),
                SizedBox(
                  height: min(others.length * 56.0, 360),
                  child: ListView.builder(
                    shrinkWrap: true,
                    itemCount: others.length,
                    itemBuilder: (_, i) {
                      final m = others[i];
                      final selected = _key(m.code, m.name) == _selectedKey;
                      return ListTile(
                        leading: Icon(
                            _icons[m.code] ?? Icons.payment,
                            color: const Color(0xFF00897B)),
                        title: Text(m.name,
                            style: const TextStyle(
                                fontSize: 15, fontWeight: FontWeight.w500)),
                        trailing: selected
                            ? const Icon(Icons.check_circle,
                                color: Color(0xFF00897B))
                            : const Icon(Icons.chevron_right,
                                color: Colors.grey),
                        selected: selected,
                        selectedTileColor: const Color(0xFFE0F2F1),
                        onTap: () {
                          setState(() {
                            _channel = m.code;
                            _channelName = m.name;
                          });
                          Navigator.of(ctx).pop();
                        },
                      );
                    },
                  ),
                ),
                const SizedBox(height: 10),
                SizedBox(
                  height: 48,
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: const Color(0xFF00897B),
                      side: const BorderSide(color: Color(0xFF00897B)),
                      textStyle:
                          const TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
                    ),
                    onPressed: () => Navigator.of(ctx).pop(),
                    child: const Text('返回结算'),
                  ),
                ),
              ],
            ),
          ),
        ),
        ),
      ),
    );
  }

  /// 支付方式按钮：选中青绿底白字，未选中白底深灰边+深色字，高对比清晰可见。
  Widget _payMethodButton(PayMethod m, bool selected) {
    const primary = Color(0xFF00897B);
    const dark = Color(0xFF1A1A1A);
    const borderGray = Color(0xFF757575);
    return Material(
      color: selected ? primary : Colors.white,
      borderRadius: BorderRadius.circular(8),
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: () => setState(() {
          _channel = m.code;
          _channelName = m.name;
        }),
        child: Container(
          height: 54,
          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: selected ? primary : borderGray,
              width: selected ? 2 : 1.5,
            ),
          ),
          child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            Icon(_icons[m.code] ?? Icons.payment,
                size: 22, color: selected ? Colors.white : primary),
            const SizedBox(width: 6),
            Flexible(
              child: Text(m.name,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.bold,
                    color: selected ? Colors.white : dark,
                  )),
            ),
          ]),
        ),
      ),
    );
  }
}
