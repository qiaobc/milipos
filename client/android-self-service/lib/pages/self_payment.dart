import 'dart:async';
import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../api.dart';
import '../main.dart' show selfLifecycle, selfUnknownResult;
import '../models.dart';
import '../self_api.dart';
import '../self_theme.dart';

/// 自助机允许的非现金通道白名单（黑名单显式排除）
const Set<String> _qrChannels = {
  'JUCAI', 'WECHAT', 'ALIPAY', 'CONGMINGPAY', 'WECHAT_PAY', 'ALIPAY_PAY',
};
const Set<String> _excludedChannels = {
  'CASH', 'COUPON', 'POINTS', 'TAIMI', 'JINGYOUMI', 'USD',
};

List<PayMethod> selfAvailableMethods(List<PayMethod> all) {
  return all.where((m) {
    final c = m.code.toUpperCase();
    if (_excludedChannels.contains(c)) return false;
    return c == 'BALANCE' || _qrChannels.contains(c);
  }).toList();
}

/// 选择支付方式底部 sheet
Future<String?> showSelfMethodSheet(
  BuildContext context, {
  required List<PayMethod> methods,
  required Member? member,
  required double payable,
}) async {
  final available = selfAvailableMethods(methods);
  String? selected;
  for (final m in available) {
    if (m.code.toUpperCase() == 'JUCAI') {
      selected = m.code;
      break;
    }
  }
  selected ??= available.isNotEmpty ? available.first.code : null;

  return await showModalBottomSheet<String>(
    context: context,
    isScrollControlled: true,
    backgroundColor: SelfColors.card,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
    ),
    builder: (sheetCtx) => StatefulBuilder(
      builder: (ctx, setSheet) {
        return Padding(
          padding: EdgeInsets.only(
            left: 16, right: 16, top: 16,
            bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text('选择支付方式',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
              const SizedBox(height: 4),
              Text('应收 ${yuan(payable)} · 本设备仅支持线上支付',
                  style: SelfText.hint),
              const SizedBox(height: 12),
              if (available.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 24),
                  child: Text('暂无可用线上支付方式，请联系工作人员',
                      textAlign: TextAlign.center, style: SelfText.body),
                )
              else
                ...available.map((m) {
                  final isBalance = m.code.toUpperCase() == 'BALANCE';
                  final insufficient = isBalance && (member == null || member.balance < payable);
                  final disabled = insufficient || !m.channelReady;
                  final isSelected = selected == m.code;
                  String subtitle = '';
                  if (isBalance) {
                    subtitle = member == null
                        ? '请先识别会员卡'
                        : (insufficient ? '余额不足（当前 ${yuan(member.balance)}）' : '余额 ${yuan(member.balance)}');
                  }
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Material(
                      color: isSelected ? const Color(0xFFE8F5F3) : SelfColors.card,
                      borderRadius: BorderRadius.circular(12),
                      child: InkWell(
                        borderRadius: BorderRadius.circular(12),
                        onTap: disabled
                            ? null
                            : () => setSheet(() => selected = m.code),
                        child: Container(
                          height: 60,
                          padding: const EdgeInsets.symmetric(horizontal: 14),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(
                              color: isSelected ? SelfColors.cta : SelfColors.line,
                              width: isSelected ? 1.5 : 1,
                            ),
                          ),
                          child: Row(children: [
                            Icon(
                              isBalance ? Icons.account_balance_wallet_outlined : Icons.qr_code_2,
                              color: disabled ? SelfColors.textMuted : SelfColors.cta,
                            ),
                            const SizedBox(width: 12),
                            Expanded(child: Column(
                              mainAxisAlignment: MainAxisAlignment.center,
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(m.name.isEmpty ? m.code : m.name,
                                    style: TextStyle(
                                      fontSize: 16,
                                      fontWeight: FontWeight.w600,
                                      color: disabled ? SelfColors.textMuted : SelfColors.textMain,
                                    )),
                                if (subtitle.isNotEmpty)
                                  Text(subtitle, style: SelfText.hint),
                              ],
                            )),
                            if (isSelected)
                              const Icon(Icons.check_circle, color: SelfColors.cta, size: 22),
                          ]),
                        ),
                      ),
                    ),
                  );
                }),
              const SizedBox(height: 12),
              SelfPrimaryButton(
                label: '确认支付',
                onPressed: selected == null
                    ? null
                    : () => Navigator.of(ctx).pop(selected),
              ),
            ],
          ),
        );
      },
    ),
  );
}

enum _PayPhase { ordering, qr, syncing, success, terminalFail, unknown }

/// 二维码支付全流程：开单 → 生成二维码 → 状态轮询 → 记账 → 结果页
class SelfQrPaymentPage extends StatefulWidget {
  final String channel;
  final String channelName;
  final double clientPayable;
  final List<Map<String, dynamic>> items;
  final int? memberId;
  final int? memberPoints;
  final VoidCallback onDone;
  final VoidCallback onBackToCart;
  const SelfQrPaymentPage({
    super.key,
    required this.channel,
    required this.channelName,
    required this.clientPayable,
    required this.items,
    this.memberId,
    this.memberPoints,
    required this.onDone,
    required this.onBackToCart,
  });

  @override
  State<SelfQrPaymentPage> createState() => _SelfQrPaymentPageState();
}

class _SelfQrPaymentPageState extends State<SelfQrPaymentPage> {
  _PayPhase _phase = _PayPhase.ordering;
  String _statusText = '正在创建订单，请稍候…';
  CheckoutResult? _order;
  double _amount = 0;
  String _qrUrl = '';
  String _tradeNo = '';
  String? _channelTradeNo;
  int _expireSeconds = 120;
  DateTime? _qrCreatedAt;
  Timer? _timer;
  bool _orderLock = false;
  bool _polling = false;
  int _unchanged = 0;
  bool _paused = false;
  String? _failTitle;
  String? _failBody;

  @override
  void initState() {
    super.initState();
    selfLifecycle.addListener(_onLifecycle);
    _start();
  }

  @override
  void dispose() {
    selfLifecycle.removeListener(_onLifecycle);
    _timer?.cancel();
    super.dispose();
  }

  void _onLifecycle() {
    final isBg = selfLifecycle.value != AppLifecycleState.resumed;
    if (isBg) {
      _paused = true;
      _timer?.cancel();
      _timer = null;
    } else {
      _paused = false;
      if (_phase == _PayPhase.qr) {
        _timer?.cancel();
        _poll();
      } else if (_phase == _PayPhase.syncing) {
        _timer?.cancel();
        _retryRecordPay();
      }
    }
  }

  void _toUnknown() {
    selfUnknownResult.value = true;
    _timer?.cancel();
    if (!mounted) return;
    setState(() {
      _phase = _PayPhase.unknown;
      _statusText = '交易结果暂时无法确认，请勿重复付款。请联系工作人员核查。';
    });
  }

  static bool _isUncertainError(Object e) {
    final s = e.toString();
    return s.contains('连接失败') || s.contains('TimeoutException') ||
        s.contains('timed out') || s.contains('ClientException') ||
        s.contains('SocketException') || s.contains('5xx') ||
        s.contains('服务器内部') || s.contains('请求失败');
  }

  Future<void> _start() async {
    if (_orderLock) return;
    _orderLock = true;
    try {
      // 开单：payments: []
      final order = await SelfApi.checkout(
        items: widget.items,
        payments: const [],
        memberId: widget.memberId,
      );
      var amount = order.payable > 0 ? order.payable : widget.clientPayable;
      if ((amount - widget.clientPayable).abs() > 0.01) {
        if (!mounted) return;
        final ok = await showDialog<bool>(
          context: context,
          barrierDismissible: false,
          builder: (ctx) => AlertDialog(
            title: const Text('应付金额不一致'),
            content: Text('后台应付 ${yuan(amount)}，本机计算 ${yuan(widget.clientPayable)}。\n是否按后台金额继续？'),
            actions: [
              TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('取消')),
              TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('继续支付')),
            ],
          ),
        );
        if (ok != true) {
          if (mounted) widget.onBackToCart();
          return;
        }
      }
      if (!mounted) return;
      setState(() {
        _order = order;
        _amount = amount;
        _statusText = '正在生成收款码…';
      });
      await _createQr();
    } catch (e) {
      if (!mounted) return;
      if (_isUncertainError(e)) {
        _toUnknown();
        return;
      }
      setState(() {
        _phase = _PayPhase.terminalFail;
        _failTitle = '开单失败';
        _failBody = SelfErrorText.of(e, scene: '开单');
      });
    } finally {
      _orderLock = false;
    }
  }

  Future<void> _createQr() async {
    final order = _order;
    if (order == null || order.orderNo.isEmpty) {
      _toUnknown();
      return;
    }
    try {
      final qr = await SelfApi.createQr(
        channel: widget.channel.toLowerCase(),
        orderNo: order.orderNo,
        amount: _amount,
      );
      final url = '${qr['url']}';
      if (url.isEmpty) {
        throw ApiException(-1, '后台未返回收款码链接');
      }
      if (!mounted) return;
      setState(() {
        _qrUrl = url;
        _tradeNo = '${qr['tradeNo']}';
        _expireSeconds = (qr['expireSeconds'] as int?) ?? 120;
        _qrCreatedAt = DateTime.now();
        _phase = _PayPhase.qr;
        _unchanged = 0;
      });
      _scheduleNext(const Duration(seconds: 2));
    } catch (e) {
      if (!mounted) return;
      if (_isUncertainError(e)) {
        _toUnknown();
      } else {
        setState(() {
          _phase = _PayPhase.terminalFail;
          _failTitle = '收款码生成失败';
          _failBody = SelfErrorText.of(e, scene: '生成收款码');
        });
      }
    }
  }

  void _scheduleNext(Duration delay) {
    _timer?.cancel();
    if (_paused || !mounted) return;
    _timer = Timer(delay, _poll);
  }

  void _scheduleRetryRecord(Duration delay) {
    _timer?.cancel();
    if (_paused || !mounted) return;
    _timer = Timer(delay, _retryRecordPay);
  }

  Duration get _pollInterval {
    if (_unchanged == 0) return const Duration(seconds: 2);
    if (_unchanged < 5) return const Duration(seconds: 3);
    return const Duration(seconds: 5);
  }

  Future<void> _poll() async {
    if (_phase != _PayPhase.qr || _polling || _paused || _tradeNo.isEmpty || !mounted) return;
    _polling = true;
    try {
      final res = await SelfApi.queryPayment(
        channel: widget.channel.toLowerCase(),
        tradeNo: _tradeNo,
      );
      if (!mounted) return;
      final status = '${res['status']}';
      if (status == 'SUCCESS') {
        await _recordPay('${res['channelTradeNo']}', _amount);
        return;
      }
      if (status == 'CANCELLED' || status == 'FAILED') {
        _timer?.cancel();
        setState(() {
          _phase = _PayPhase.terminalFail;
          _failTitle = status == 'CANCELLED' ? '支付已取消' : '支付失败';
          _failBody = '${res['message']}'.isEmpty
              ? '本次交易未完成，请重新支付或更换方式'
              : '${res['message']}\n请重新支付或更换方式';
        });
        return;
      }
      // NOTFOUND / PAYING / 其他：10s 内继续轮询，30s 后阻断
      final elapsed = _qrCreatedAt == null
          ? 0
          : DateTime.now().difference(_qrCreatedAt!).inSeconds;
      if (status == 'NOTFOUND' && elapsed >= 30) {
        _toUnknown();
        return;
      }
      _unchanged++;
      _scheduleNext(_pollInterval);
    } catch (e) {
      if (!mounted) return;
      // 查询异常不直接判定失败：提交后网络/超时/5xx 一律进结果未知
      _toUnknown();
    } finally {
      _polling = false;
    }
  }

  /// 支付成功记账：失败不把成功改判失败，自动重试并提示「支付成功，正在同步订单」
  Future<void> _recordPay(String channelTradeNo, double paidAmount) async {
    _channelTradeNo = channelTradeNo;
    _timer?.cancel();
    setState(() {
      _phase = _PayPhase.syncing;
      _statusText = '支付成功，正在同步订单…';
    });
    await _retryRecordPay();
  }

  Future<void> _retryRecordPay() async {
    final order = _order;
    if (order == null) return;
    try {
      await SelfApi.recordOrderPay(
        orderId: order.orderId,
        channel: widget.channel.toLowerCase(),
        paidAmount: paidAmountValue(),
        channelTradeNo: _channelTradeNo ?? _tradeNo,
      );
      if (!mounted) return;
      _timer?.cancel();
      setState(() => _phase = _PayPhase.success);
    } catch (e) {
      if (!mounted) return;
      setState(() => _statusText = '支付成功，正在同步订单…');
      _scheduleRetryRecord(const Duration(seconds: 3));
    }
  }

  double paidAmountValue() => _amount > 0 ? _amount : widget.clientPayable;

  /// 二维码倒计时刷新：刷新前先查询旧 tradeNo，未确认成功前不换新码
  Future<void> _refreshQr() async {
    if (_polling || _tradeNo.isEmpty) return;
    _polling = true;
    _timer?.cancel();
    setState(() => _statusText = '正在确认当前收款码状态…');
    try {
      final res = await SelfApi.queryPayment(
        channel: widget.channel.toLowerCase(),
        tradeNo: _tradeNo,
      );
      if (!mounted) return;
      final status = '${res['status']}';
      if (status == 'SUCCESS') {
        await _recordPay('${res['channelTradeNo']}', _amount);
        return;
      }
      if (status == 'PAYING') {
        // 未确认成功前绝不换新码
        setState(() => _statusText = '正在确认支付结果，请稍候…');
        _scheduleNext(const Duration(seconds: 3));
        return;
      }
      await _createQr();
    } catch (e) {
      if (!mounted) return;
      _toUnknown();
    } finally {
      _polling = false;
    }
  }

  /// 重新支付：先查询旧交易确认未成功
  Future<void> _repay() async {
    if (_tradeNo.isEmpty) {
      await _createQr();
      return;
    }
    setState(() => _statusText = '正在核对上一笔交易…');
    try {
      final res = await SelfApi.queryPayment(
        channel: widget.channel.toLowerCase(),
        tradeNo: _tradeNo,
      );
      if (!mounted) return;
      final status = '${res['status']}';
      if (status == 'SUCCESS') {
        await _recordPay('${res['channelTradeNo']}', _amount);
      } else if (status == 'PAYING') {
        setState(() => _statusText = '正在确认支付结果，请勿重复付款…');
        _scheduleNext(const Duration(seconds: 3));
      } else {
        await _createQr();
      }
    } catch (e) {
      if (!mounted) return;
      _toUnknown();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: SelfColors.pageBg,
      appBar: AppBar(
        backgroundColor: SelfColors.brandInk,
        title: const Text('自助支付',
            style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: SelfColors.onDark)),
        iconTheme: const IconThemeData(color: SelfColors.onDark),
      ),
      body: SafeArea(
        child: switch (_phase) {
          _PayPhase.success => SelfSuccessView(
              amount: paidAmountValue(),
              methodName: widget.channelName,
              orderNo: _order?.orderNo ?? '',
              memberPoints: widget.memberPoints,
              onDone: widget.onDone,
            ),
          _PayPhase.unknown => SelfUnknownResultPage(onBack: widget.onBackToCart),
          _PayPhase.terminalFail => _TerminalView(
              title: _failTitle ?? '支付未完成',
              body: _failBody ?? '',
              onRepay: _repay,
              onChangeMethod: () => Navigator.of(context).pop(),
              onBackToCart: widget.onBackToCart,
            ),
          _ => _QrBody(
              amount: _amount > 0 ? _amount : widget.clientPayable,
              channelName: widget.channelName,
              qrUrl: _qrUrl,
              statusText: _statusText,
              syncing: _phase == _PayPhase.syncing,
              ordering: _phase == _PayPhase.ordering,
              expireSeconds: _expireSeconds,
              createdAt: _qrCreatedAt,
              onRefresh: _refreshQr,
              onBack: widget.onBackToCart,
            ),
        },
      ),
    );
  }
}

class _QrBody extends StatefulWidget {
  final double amount;
  final String channelName;
  final String qrUrl;
  final String statusText;
  final bool syncing;
  final bool ordering;
  final int expireSeconds;
  final DateTime? createdAt;
  final VoidCallback onRefresh;
  final VoidCallback onBack;
  const _QrBody({
    required this.amount,
    required this.channelName,
    required this.qrUrl,
    required this.statusText,
    required this.syncing,
    required this.ordering,
    required this.expireSeconds,
    required this.createdAt,
    required this.onRefresh,
    required this.onBack,
  });

  @override
  State<_QrBody> createState() => _QrBodyState();
}

class _QrBodyState extends State<_QrBody> {
  Timer? _tick;
  int _remain = 120;

  @override
  void initState() {
    super.initState();
    _remain = widget.expireSeconds;
    _tick = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted || widget.createdAt == null) return;
      final elapsed = DateTime.now().difference(widget.createdAt!).inSeconds;
      final left = widget.expireSeconds - elapsed;
      if (left != _remain) setState(() => _remain = left > 0 ? left : 0);
    });
  }

  @override
  void didUpdateWidget(covariant _QrBody oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.createdAt != oldWidget.createdAt) {
      _remain = widget.expireSeconds;
    }
  }

  @override
  void dispose() {
    _tick?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final qrSize = MediaQuery.of(context).size.width < 320 ? 196.0 : 220.0;
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: SelfColors.card,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: SelfColors.lineSoft),
          ),
          child: Column(
            children: [
              Text('请使用${widget.channelName}扫码支付',
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
              const SizedBox(height: 8),
              selfMoneyText(yuan(widget.amount), 24),
              const SizedBox(height: 16),
              if (widget.ordering || widget.qrUrl.isEmpty)
                const SizedBox(
                  height: 220,
                  child: Center(child: CircularProgressIndicator(color: SelfColors.cta)),
                )
              else
                // 纯白底、纯黑码、12dp 静区；不叠 logo、不裁圆角、不加遮罩
                Container(
                  width: qrSize + 24,
                  height: qrSize + 24,
                  color: Colors.white,
                  child: QrImageView(
                    data: widget.qrUrl,
                    version: QrVersions.auto,
                    size: qrSize,
                    padding: const EdgeInsets.all(12),
                    backgroundColor: Colors.white,
                    errorStateBuilder: (ctx, err) => const Center(
                      child: Text('收款码暂不可用', style: SelfText.hint),
                    ),
                  ),
                ),
              const SizedBox(height: 16),
              Text(widget.statusText,
                  textAlign: TextAlign.center,
                  style: SelfText.label),
              const SizedBox(height: 8),
              Text(widget.syncing
                  ? '请勿关闭页面'
                  : (_remain > 0 ? '二维码 ${_remain} 秒后失效' : '二维码已过期，请刷新'),
                  style: SelfText.hint),
              if (_remain <= 0 && !widget.syncing && widget.qrUrl.isNotEmpty) ...[
                const SizedBox(height: 12),
                SelfPrimaryButton(label: '刷新二维码', onPressed: widget.onRefresh),
              ],
              const SizedBox(height: 12),
              SizedBox(
                height: 48,
                child: TextButton(
                  onPressed: widget.onBack,
                  child: const Text('返回购物车', style: SelfText.label),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class SelfUnknownResultPage extends StatelessWidget {
  final VoidCallback onBack;
  const SelfUnknownResultPage({required this.onBack});

  @override
  Widget build(BuildContext context) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: SelfColors.card,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.help_outline, size: 56, color: SelfColors.amountRed),
              const SizedBox(height: 12),
              const Text('交易结果待确认',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
              const SizedBox(height: 12),
              const Text('交易结果暂时无法确认，请勿重复付款。请联系工作人员核查。',
                  textAlign: TextAlign.center,
                  style: TextStyle(fontSize: 15, color: SelfColors.textSub, height: 1.5)),
              const SizedBox(height: 24),
              SelfPrimaryButton(label: '返回购物车', onPressed: onBack),
            ],
          ),
        ),
      ),
    );
  }
}

class _TerminalView extends StatelessWidget {
  final String title;
  final String body;
  final VoidCallback onRepay;
  final VoidCallback onChangeMethod;
  final VoidCallback onBackToCart;
  const _TerminalView({
    required this.title,
    required this.body,
    required this.onRepay,
    required this.onChangeMethod,
    required this.onBackToCart,
  });

  @override
  Widget build(BuildContext context) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: SelfColors.card,
            borderRadius: BorderRadius.circular(12),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.error_outline, size: 56, color: SelfColors.amountRed),
              const SizedBox(height: 12),
              Text(title,
                  style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
              const SizedBox(height: 8),
              Text(body,
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontSize: 14, color: SelfColors.textSub, height: 1.5)),
              const SizedBox(height: 24),
              SelfPrimaryButton(label: '重新支付', onPressed: onRepay),
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: OutlinedButton(
                  onPressed: onChangeMethod,
                  child: const Text('更换方式', style: SelfText.body),
                ),
              ),
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                height: 48,
                child: TextButton(
                  onPressed: onBackToCart,
                  child: const Text('返回购物车', style: SelfText.label),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// 支付成功页（含 10 秒自动返回首页）
class SelfSuccessView extends StatefulWidget {
  final double amount;
  final String methodName;
  final String orderNo;
  final int? memberPoints;
  final VoidCallback onDone;
  const SelfSuccessView({
    super.key,
    required this.amount,
    required this.methodName,
    required this.orderNo,
    this.memberPoints,
    required this.onDone,
  });

  @override
  State<SelfSuccessView> createState() => _SelfSuccessViewState();
}

class _SelfSuccessViewState extends State<SelfSuccessView> {
  int _countdown = 10;
  Timer? _timer;
  bool _done = false;

  @override
  void initState() {
    super.initState();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted || _done) return;
      setState(() => _countdown--);
      if (_countdown <= 0) _finish();
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _finish() {
    if (_done) return;
    _done = true;
    _timer?.cancel();
    widget.onDone();
  }

  @override
  Widget build(BuildContext context) {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Container(
              width: 96,
              height: 96,
              decoration: const BoxDecoration(color: SelfColors.success, shape: BoxShape.circle),
              child: const Icon(Icons.check, color: Colors.white, size: 56),
            ),
            const SizedBox(height: 16),
            const Text('支付成功',
                style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600, color: SelfColors.success)),
            const SizedBox(height: 8),
            selfMoneyText(yuan(widget.amount), 36,
                color: SelfColors.success),
            const SizedBox(height: 24),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: SelfColors.card,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: SelfColors.lineSoft),
              ),
              child: Column(children: [
                _row('支付方式', widget.methodName),
                _row('订单号', widget.orderNo.isEmpty ? '—' : widget.orderNo),
                _row('支付时间', _timeText()),
                if (widget.memberPoints != null) _row('会员积分', '${widget.memberPoints} 分'),
              ]),
            ),
            const SizedBox(height: 24),
            SelfPrimaryButton(label: '完成，返回首页', onPressed: _finish),
            const SizedBox(height: 12),
            Text('$_countdown 秒后自动返回首页', style: SelfText.hint),
          ],
        ),
      ),
    );
  }

  Widget _row(String label, String value) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Row(children: [
          SizedBox(width: 76, child: Text(label, style: SelfText.hint)),
          Expanded(child: Text(value,
              textAlign: TextAlign.right,
              style: const TextStyle(fontSize: 14, color: SelfColors.textMain))),
        ]),
      );

  String _timeText() {
    final n = DateTime.now();
    return '${n.year}-${n.month.toString().padLeft(2, '0')}-${n.day.toString().padLeft(2, '0')} '
        '${n.hour.toString().padLeft(2, '0')}:${n.minute.toString().padLeft(2, '0')}:${n.second.toString().padLeft(2, '0')}';
  }
}
