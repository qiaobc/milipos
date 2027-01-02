import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../app_version.dart';
import '../main.dart' show selfLifecycle, selfUnknownResult;
import '../models.dart';
import '../self_api.dart';
import '../self_config.dart';
import '../self_models.dart';
import '../self_theme.dart';
import 'self_payment.dart';
import 'self_settings.dart';
import '../widgets/brand_logo.dart';
import '../widgets/scan_icon.dart';

/// 自助主界面（竖屏）：顶栏 + 扫码条 + 会员条 + 购物车 + 添加购物袋 + 底部结算栏
class SelfHome extends StatefulWidget {
  final VoidCallback onReinit;
  const SelfHome({super.key, required this.onReinit});

  @override
  State<SelfHome> createState() => _SelfHomeState();
}

class _SelfHomeState extends State<SelfHome> with WidgetsBindingObserver {
  final FocusNode _scanFocus = FocusNode(debugLabel: 'self_scan');
  final ValueNotifier<String> _scanText = ValueNotifier<String>('');
  final List<DateTime> _tapTimes = [];
  final Map<String, DateTime> _recentCodes = {};
  Timer? _highlightTimer;
  int? _highlightSku;

  List<Product> _products = [];
  List<PayMethod> _payMethods = [];
  bool _loadingProducts = true;
  bool _productsFailed = false;
  bool _modalOpen = false;
  bool _checkingOut = false;
  Member? _member;
  final List<SelfCartItem> _cart = [];

  @override
  void initState() {
    super.initState();
    selfLifecycle.addListener(_onLifecycle);
    _reloadData();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _scanFocus.requestFocus();
    });
  }

  @override
  void dispose() {
    selfLifecycle.removeListener(_onLifecycle);
    _highlightTimer?.cancel();
    _scanFocus.dispose();
    _scanText.dispose();
    super.dispose();
  }

  void _onLifecycle() {
    if (selfLifecycle.value == AppLifecycleState.resumed && mounted && !_modalOpen) {
      _scanFocus.requestFocus();
    }
  }

  double get _payable {
    final sum = _cart.fold<double>(0, (s, e) => s + e.amount);
    return double.parse(sum.toStringAsFixed(2));
  }

  Future<void> _reloadData() async {
    if (!mounted) return;
    setState(() {
      _loadingProducts = true;
      _productsFailed = false;
    });
    var failed = false;
    final fp = SelfApi.loadProducts()
        .then<List<Product>?>((v) => v)
        .catchError((Object e) {
      if ('$e'.contains('登录已过期')) failed = true;
      return null;
    });
    final fm = SelfApi.loadPayMethods()
        .then<List<PayMethod>?>((v) => v)
        .catchError((Object e) => null);
    final res = await Future.wait<Object?>([fp, fm]);
    if (!mounted) return;
    // 会话过期（401）或退出登录：回到登录页，避免停留在无法操作的主界面
    if (!SelfConfig.isReady) {
      widget.onReinit();
      return;
    }
    setState(() {
      _loadingProducts = false;
      _productsFailed = failed || res[0] == null;
      if (res[0] is List<Product>) _products = res[0] as List<Product>;
      if (res[1] is List<PayMethod>) _payMethods = res[1] as List<PayMethod>;
    });
  }

  // ==================== 扫码枪全局键盘接收 ====================
  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent) return KeyEventResult.ignored;
    if (_modalOpen || _checkingOut) return KeyEventResult.ignored;
    if (MediaQuery.of(context).viewInsets.bottom > 0) return KeyEventResult.ignored;

    final key = event.logicalKey;
    if (key == LogicalKeyboardKey.enter || key == LogicalKeyboardKey.numpadEnter) {
      final code = _scanText.value;
      _scanText.value = '';
      if (code.trim().isNotEmpty) {
        _submitCode(code.trim());
      }
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.backspace) {
      final cur = _scanText.value;
      if (cur.isNotEmpty) _scanText.value = cur.substring(0, cur.length - 1);
      return KeyEventResult.handled;
    }
    final ch = event.character;
    if (ch != null && ch.isNotEmpty && ch.codeUnitAt(0) >= 32) {
      // 全字符串处理，保留前导零；缓冲上限 128 字符
      final cur = _scanText.value;
      if (cur.length < 128) _scanText.value = '$cur$ch';
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  Future<void> _submitCode(String raw) async {
    final code = raw.trim();
    if (code.isEmpty) return;
    final now = DateTime.now();
    final last = _recentCodes[code];
    if (last != null && now.difference(last).inMilliseconds < 300) return;
    _recentCodes[code] = now;
    if (_recentCodes.length > 50) {
      _recentCodes.removeWhere((_, t) => now.difference(t).inMilliseconds > 60000);
    }
    try {
      // 13/18 位生鲜秤码按完整码提交
      final p = await SelfApi.byCode(code);
      if (!mounted) return;
      _addProduct(p, _qtyFromProduct(p));
    } catch (e) {
      // 未找到/禁售提示，但不打断连续扫码
      final s = e.toString();
      if (s.contains('禁售') || s.contains('已停用') || s.contains('下架')) {
        _toast('该商品已禁售，请选择其他商品');
      } else {
        _toast('未找到商品：$code');
      }
    }
  }

  double _qtyFromProduct(Product p) {
    if (p.scaleQty > 0) return double.parse(p.scaleQty.toStringAsFixed(3));
    return 1;
  }

  double _priceOf(Product p) {
    if (_member != null && p.memberPrice > 0) return p.memberPrice;
    return p.salePrice;
  }

  void _addProduct(Product p, double qty) {
    if (p.skuId <= 0) {
      _toast('商品信息不完整，请联系工作人员');
      return;
    }
    setState(() {
      final idx = _cart.indexWhere((e) => e.product.skuId == p.skuId);
      if (idx >= 0) {
        _cart[idx].qty += qty;
        _cart[idx].price = _priceOf(p);
      } else {
        _cart.add(SelfCartItem(product: p, qty: qty, price: _priceOf(p)));
      }
      _highlightSku = p.skuId;
    });
    _highlightTimer?.cancel();
    _highlightTimer = Timer(const Duration(milliseconds: 300), () {
      if (mounted) setState(() => _highlightSku = null);
    });
  }

  // ==================== 十连击隐藏设置 ====================
  /// 底部品牌条连续点击 10 次（4 秒内、每次间隔 <800ms）进入设备设置；
  /// 不用长按计时，收银员连续轻点即可，同时避免误触。
  void _onBrandTap() {
    if (_modalOpen || _checkingOut) return;
    if (MediaQuery.of(context).viewInsets.bottom > 0) return;

    final now = DateTime.now();
    if (_tapTimes.isNotEmpty &&
        (now.difference(_tapTimes.last).inMilliseconds > 800 ||
            now.difference(_tapTimes.first).inMilliseconds > 4000)) {
      _tapTimes.clear();
    }
    _tapTimes.add(now);
    if (_tapTimes.length >= 10) {
      _tapTimes.clear();
      _openSettings();
    }
  }

  Future<void> _openSettings() async {
    if (_modalOpen) return;
    _modalOpen = true;
    _scanFocus.unfocus();
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => const SelfSettingsPage()));
    _modalOpen = false;
    if (!mounted) return;
    if (!SelfConfig.isReady) {
      widget.onReinit();
      return;
    }
    _reloadData();
    _scanFocus.requestFocus();
  }

  // ==================== 会员识别 ====================
  Future<void> _openMemberSheet() async {
    if (_modalOpen || _checkingOut) return;
    _modalOpen = true;
    _scanFocus.unfocus();
    final ctrl = TextEditingController();
    bool busy = false;
    String? err;
    final m = await showModalBottomSheet<Member?>(
      context: context,
      isScrollControlled: true,
      backgroundColor: SelfColors.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (sheetCtx) {
        return StatefulBuilder(builder: (ctx, setSheet) {
          Future<void> submit() async {
            final kw = ctrl.text.trim();
            if (kw.isEmpty) {
              setSheet(() => err = '请输入会员卡号或手机号');
              return;
            }
            setSheet(() {
              busy = true;
              err = null;
            });
            try {
              final member = await SelfApi.identifyMember(kw);
              if (!ctx.mounted) return;
              if (member == null) {
                setSheet(() {
                  busy = false;
                  err = '未找到对应会员\n请核对卡号或手机号后重试';
                });
                return;
              }
              Navigator.of(ctx).pop(member);
            } catch (e) {
              if (!ctx.mounted) return;
              setSheet(() {
                busy = false;
                err = SelfErrorText.of(e, scene: '会员识别');
              });
            }
          }

          return Padding(
            padding: EdgeInsets.only(
              left: 16, right: 16, top: 16,
              bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text('识别会员',
                    style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
                const SizedBox(height: 4),
                const Text('输入会员卡号或手机号', style: SelfText.hint),
                const SizedBox(height: 12),
                SelfTextField(
                  controller: ctrl,
                  hint: '会员卡号 / 手机号',
                  keyboardType: TextInputType.text,
                  onSubmitted: (_) => submit(),
                ),
                if (err != null) ...[
                  const SizedBox(height: 10),
                  Text(err!, style: const TextStyle(fontSize: 13, color: SelfColors.amountRed, height: 1.45)),
                ],
                const SizedBox(height: 16),
                SelfPrimaryButton(label: '识别', loading: busy, onPressed: submit),
                if (_member != null) ...[
                  const SizedBox(height: 8),
                  SizedBox(
                    height: 48,
                    child: TextButton(
                      onPressed: () => Navigator.of(ctx).pop(Member(
                        id: -1, name: '', phone: '', balance: 0, points: 0,
                      )),
                      child: const Text('取消会员识别', style: SelfText.label),
                    ),
                  ),
                ],
              ],
            ),
          );
        });
      },
    );
    ctrl.dispose();
    _modalOpen = false;
    if (!mounted) return;
    if (m != null) {
      setState(() {
        _member = m.id == -1 ? null : m;
        // 会员价生效：重新计算已有行单价
        for (final item in _cart) {
          item.price = _priceOf(item.product);
        }
      });
    }
    _scanFocus.requestFocus();
  }

  String _maskName(String name) {
    if (name.isEmpty) return '会员';
    return '${name.substring(0, 1)}**';
  }

  // ==================== 购物袋动态匹配 ====================
  void _onBagTap() {
    final st = _bagState;
    if (st.product != null) {
      _addProduct(st.product!, 1);
      _toast('已添加购物袋 ${yuan(st.product!.salePrice)}');
    } else if (st.status == _BagStatusEnum.retry) {
      _reloadData();
    }
  }

  _BagState get _bagState {
    if (_loadingProducts) return const _BagState(_BagStatusEnum.loading);
    if (_productsFailed && _products.isEmpty) return const _BagState(_BagStatusEnum.retry);
    if (SelfConfig.bagCode.isNotEmpty) {
      final exact = _products
          .where((p) => p.barCode == SelfConfig.bagCode || p.skuCode == SelfConfig.bagCode)
          .toList();
      if (exact.length == 1) return _BagState(_BagStatusEnum.ready, product: exact.first);
      return const _BagState(_BagStatusEnum.unavailable);
    }
    final matches = _products
        .where((p) => p.name.contains('购物袋') || p.shortName.contains('购物袋'))
        .toList();
    if (matches.length == 1) return _BagState(_BagStatusEnum.ready, product: matches.first);
    if (matches.length > 1) return const _BagState(_BagStatusEnum.multiple);
    return const _BagState(_BagStatusEnum.unavailable);
  }

  // ==================== 购物车操作 ====================
  Future<void> _decrease(SelfCartItem item) async {
    if (_checkingOut) return;
    final step = item.product.scaleQty > 0 ? item.qty : 1.0;
    // 减到 0 时先确认移除
    if (item.qty - step <= 0.0001) {
      final ok = await _confirmRemove(item);
      if (ok && mounted) setState(() => _cart.remove(item));
      return;
    }
    setState(() => item.qty = item.qty - step);
  }

  Future<bool> _confirmRemove(SelfCartItem item) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('移除商品'),
        content: Text('确定从购物车移除「${item.product.name}」吗？'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('取消')),
          TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('移除')),
        ],
      ),
    );
    return ok == true;
  }

  Future<void> _clearCart() async {
    if (_checkingOut || _cart.isEmpty) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('清空购物车'),
        content: const Text('确定清空当前购物车中的所有商品吗？'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('取消')),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('清空', style: TextStyle(color: SelfColors.amountRed)),
          ),
        ],
      ),
    );
    if (ok == true && mounted) setState(() => _cart.clear());
  }

  // ==================== 结算 ====================
  Future<void> _checkout() async {
    if (_cart.isEmpty || _checkingOut) return;
    setState(() => _checkingOut = true);
    _modalOpen = true;
    _scanFocus.unfocus();
    try {
      final payable = _payable;
      final chosen = await showSelfMethodSheet(
        context,
        methods: _payMethods,
        member: _member,
        payable: payable,
      );
      if (chosen == null || !mounted) return;
      final items = _cart.map((e) => e.toCheckoutItem()).toList();
      final method = _payMethods.firstWhere(
        (e) => e.code == chosen,
        orElse: () => PayMethod(chosen, chosen),
      );
      final name = method.name.isEmpty ? chosen : method.name;
      if (chosen.toUpperCase() == 'BALANCE') {
        await _payByBalance(items, payable, name);
      } else {
        await Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => SelfQrPaymentPage(
            channel: chosen,
            channelName: name,
            clientPayable: payable,
            items: items,
            memberId: _member?.id,
            memberPoints: _member?.points,
            onDone: _finishSuccess,
            onBackToCart: () => Navigator.of(context).pop(),
          ),
        ));
      }
    } finally {
      if (mounted) setState(() => _checkingOut = false);
      _modalOpen = false;
      if (mounted) _scanFocus.requestFocus();
    }
  }

  void _finishSuccess() {
    if (!mounted) return;
    if (Navigator.of(context).canPop()) Navigator.of(context).pop();
    setState(() {
      _cart.clear();
      _member = null;
    });
  }

  Future<void> _payByBalance(
      List<Map<String, dynamic>> items, double payable, String methodName) async {
    final member = _member;
    if (member == null) {
      _toast('请先识别会员卡');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('会员卡支付'),
        content: Text('确认使用会员卡余额支付 ${yuan(payable)}？\n当前余额 ${yuan(member.balance)}'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('取消')),
          TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('确认支付')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      final order = await SelfApi.checkout(
        items: items,
        payments: [
          {'pay_type': 'BALANCE', 'amount': payable}
        ],
        memberId: member.id,
      );
      if (!mounted) return;
      final paid = order.payable > 0 ? order.payable : payable;
      await Navigator.of(context).push(MaterialPageRoute(
        builder: (_) => Scaffold(
          backgroundColor: SelfColors.pageBg,
          body: SafeArea(
            child: SelfSuccessView(
              amount: paid,
              methodName: methodName,
              orderNo: order.orderNo,
              memberPoints: member.points,
              onDone: _finishSuccess,
            ),
          ),
        ),
      ));
    } catch (e) {
      if (!mounted) return;
      final s = e.toString();
      if (s.contains('余额不足')) {
        _toast('会员卡余额不足，请更换支付方式');
        return;
      }
      if (s.contains('连接失败') ||
          s.contains('TimeoutException') ||
          s.contains('timed out') ||
          s.contains('ClientException') ||
          s.contains('SocketException') ||
          s.contains('请求失败')) {
        selfUnknownResult.value = true;
        await Navigator.of(context).push(MaterialPageRoute(
          builder: (_) => Scaffold(
            backgroundColor: SelfColors.pageBg,
            body: SafeArea(
              child: SelfUnknownResultPage(onBack: () => Navigator.of(context).pop()),
            ),
          ),
        ));
        return;
      }
      _toast(SelfErrorText.of(e, scene: '会员卡支付').split('\n').first);
    }
  }

  void _toast(String msg) {
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(SnackBar(
      content: Text(msg, style: const TextStyle(fontSize: 14)),
      behavior: SnackBarBehavior.floating,
      margin: const EdgeInsets.fromLTRB(16, 0, 16, 104),
      duration: const Duration(seconds: 2),
    ));
  }

  Future<void> _openManualInput() async {
    if (_modalOpen || _checkingOut) return;
    _modalOpen = true;
    _scanFocus.unfocus();
    final ctrl = TextEditingController();
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: SelfColors.card,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) => Padding(
        padding: EdgeInsets.only(
          left: 16, right: 16, top: 16,
          bottom: MediaQuery.of(ctx).viewInsets.bottom + 20,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('输入商品编号',
                style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
            const SizedBox(height: 4),
            const Text('支持商品条码、13/18 位生鲜秤码', style: SelfText.hint),
            const SizedBox(height: 12),
            SelfTextField(
              controller: ctrl,
              hint: '输入完整条码',
              keyboardType: TextInputType.number,
              onSubmitted: (v) {
                Navigator.of(ctx).pop();
                _submitCode(v);
              },
            ),
            const SizedBox(height: 16),
            SelfPrimaryButton(
              label: '加入购物车',
              onPressed: () {
                final v = ctrl.text.trim();
                Navigator.of(ctx).pop();
                if (v.isNotEmpty) _submitCode(v);
              },
            ),
          ],
        ),
      ),
    );
    ctrl.dispose();
    _modalOpen = false;
    if (mounted) _scanFocus.requestFocus();
  }

  // ==================== UI ====================
  @override
  Widget build(BuildContext context) {
    final topInset = MediaQuery.of(context).padding.top;
    final bottomInset = MediaQuery.of(context).padding.bottom;
    return Focus(
      focusNode: _scanFocus,
      autofocus: true,
      onKeyEvent: _onKey,
      child: Scaffold(
        backgroundColor: SelfColors.pageBg,
        resizeToAvoidBottomInset: true,
        body: Column(
          children: [
            _buildTopBar(topInset),
            if (_loadingProducts) const LinearProgressIndicator(minHeight: 2, color: SelfColors.cta),
            _buildScanBar(),
            _buildMemberBar(),
            Expanded(child: _buildCartArea()),
            _buildBagBar(),
            _buildBottomBar(),
            _buildFooterBrand(bottomInset),
          ],
        ),
      ),
    );
  }

  Widget _buildTopBar(double topInset) {
    return Container(
      color: SelfColors.brandInk,
      padding: EdgeInsets.only(top: topInset),
      child: SizedBox(
        height: 64,
        child: Row(children: [
          // 顶栏品牌展示（v1.2.5：十连击设置入口已迁移到底部长方形 logo 条）
          SizedBox(
            width: 200,
            height: 64,
            child: Row(children: [
              const SizedBox(width: 4),
              // v1.2.0：透明底 mili 字标（白字版），按原比例显示，不再需要光学校正
              selfLogo(height: 24),
              const SizedBox(width: 8),
              Column(
                mainAxisAlignment: MainAxisAlignment.center,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('米粒自助收银台',
                      style: TextStyle(
                          fontSize: 18,
                          fontWeight: FontWeight.w600,
                          color: SelfColors.onDark)),
                  const SizedBox(height: 2),
                  Text('V$appVersion',
                      style: const TextStyle(fontSize: 11, color: SelfColors.onDarkSub)),
                ],
              ),
            ]),
          ),
          const Spacer(),
          // 会员按钮 48×48dp
          Padding(
            padding: const EdgeInsets.only(right: 4),
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                borderRadius: BorderRadius.circular(24),
                onTap: _openMemberSheet,
                child: const SizedBox(
                  width: 48,
                  height: 48,
                  child: Icon(Icons.person_outline, color: SelfColors.onDark, size: 26),
                ),
              ),
            ),
          ),
        ]),
      ),
    );
  }

  Widget _buildScanBar() {
    return Container(
      height: 68,
      padding: const EdgeInsets.symmetric(horizontal: 16),
      color: SelfColors.pageBg,
      child: Row(children: [
        Expanded(
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: _openManualInput,
            child: Container(
              height: 48,
              padding: const EdgeInsets.symmetric(horizontal: 12),
              decoration: BoxDecoration(
                color: SelfColors.card,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: SelfColors.line),
              ),
              // v1.2.2 扫一扫图标移入搜索框内部左侧
              child: Row(children: [
                const ScanIcon(size: 24, color: SelfColors.cta),
                const SizedBox(width: 8),
                Expanded(
                  child: ValueListenableBuilder<String>(
                    valueListenable: _scanText,
                    builder: (_, value, __) => Text(
                      value.isEmpty ? '扫描商品条码 / 输入编号' : value,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: value.isEmpty
                          ? SelfText.hint
                          : const TextStyle(
                              fontSize: 16, color: SelfColors.textMain, fontWeight: FontWeight.w600),
                    ),
                  ),
                ),
              ]),
            ),
          ),
        ),
        const SizedBox(width: 8),
        SizedBox(
          width: 48,
          height: 48,
          child: IconButton(
            icon: const Icon(Icons.keyboard_outlined, color: SelfColors.textSub),
            onPressed: _openManualInput,
            tooltip: '输入编号',
          ),
        ),
      ]),
    );
  }

  Widget _buildMemberBar() {
    final recognized = _member != null;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: Material(
        color: recognized ? SelfColors.memberGold : SelfColors.mintChip,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: _openMemberSheet,
          child: SizedBox(
            height: 56,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(children: [
                Icon(recognized ? Icons.card_membership : Icons.person_add_alt_1,
                    color: recognized ? const Color(0xFF8D6E00) : SelfColors.cta, size: 22),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    recognized
                        ? '会员 ${_maskName(_member!.name)} · 储值 ${yuan(_member!.balance)}'
                        : '点击识别会员卡 / 输入手机号',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w600,
                      color: SelfColors.textMain,
                    ),
                  ),
                ),
                if (recognized)
                  const Text('切换', style: TextStyle(fontSize: 13, color: SelfColors.textMuted)),
                const Icon(Icons.chevron_right, color: SelfColors.textMuted, size: 20),
              ]),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildCartArea() {
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 8, 0),
          child: Row(children: [
            Text('已选商品 (${_cart.length})',
                style: const TextStyle(
                    fontSize: 16, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
            const Spacer(),
            SizedBox(
              height: 48,
              child: TextButton(
                onPressed: (_cart.isEmpty || _checkingOut) ? null : _clearCart,
                child: const Text('清空', style: TextStyle(fontSize: 14)),
              ),
            ),
          ]),
        ),
        Expanded(
          child: _cart.isEmpty
              ? const Center(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(Icons.shopping_cart_outlined, size: 56, color: Color(0xFFA9C0BC)),
                      SizedBox(height: 12),
                      Text('请扫描商品条码开始购物', style: SelfText.hint),
                    ],
                  ),
                )
              : ListView.separated(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                  itemCount: _cart.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 8),
                  itemBuilder: (_, i) => _cartRow(i, _cart[i]),
                ),
        ),
      ],
    );
  }

  Widget _cartRow(int index, SelfCartItem item) {
    final highlighted = _highlightSku == item.product.skuId;
    final unit = item.product.unit.isEmpty ? '件' : item.product.unit;
    return Container(
      height: 72,
      decoration: BoxDecoration(
        color: highlighted ? const Color(0xFFE8F5F3) : SelfColors.card,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: highlighted ? SelfColors.cta : SelfColors.lineSoft),
      ),
      child: Row(children: [
        SizedBox(
          width: 26,
          child: Center(
            child: Text('${index + 1}',
                style: const TextStyle(fontSize: 12, color: SelfColors.textMuted)),
          ),
        ),
        Expanded(
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(item.product.name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                      fontSize: 15, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
              const SizedBox(height: 2),
              Text('${yuan(item.price)}/$unit',
                  style: const TextStyle(fontSize: 12, color: SelfColors.textMuted)),
            ],
          ),
        ),
        Column(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Padding(
              padding: const EdgeInsets.only(right: 6),
              child: selfMoneyText(yuan(item.amount), 16),
            ),
            SizedBox(
              height: 48,
              child: Row(children: [
                _qtyButton(Icons.remove, () => _decrease(item)),
                SizedBox(
                  width: 40,
                  child: Center(
                    child: Text(_qtyText(item.qty),
                        style: const TextStyle(
                            fontSize: 15,
                            fontWeight: FontWeight.w600,
                            color: SelfColors.textMain)),
                  ),
                ),
                _qtyButton(Icons.add, () {
                  if (_checkingOut) return;
                  setState(() => item.qty += 1);
                }),
              ]),
            ),
          ],
        ),
        const SizedBox(width: 4),
      ]),
    );
  }

  String _qtyText(double qty) {
    if (qty == qty.roundToDouble()) return qty.toInt().toString();
    var s = qty.toStringAsFixed(3);
    s = s.replaceAll(RegExp(r'0+$'), '');
    s = s.replaceAll(RegExp(r'\.$'), '');
    return s;
  }

  Widget _qtyButton(IconData icon, VoidCallback onTap) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        onTap: onTap,
        child: SizedBox(
          width: 48,
          height: 48,
          child: Icon(icon, size: 22, color: SelfColors.cta),
        ),
      ),
    );
  }

  Widget _buildBagBar() {
    final st = _bagState;
    String label;
    bool enabled = false;
    if (st.status == _BagStatusEnum.ready) {
      label = '添加购物袋 ${yuan(st.product!.salePrice)}';
      enabled = true;
    } else if (st.status == _BagStatusEnum.multiple) {
      label = '购物袋待配置';
    } else if (st.status == _BagStatusEnum.retry) {
      label = '重新加载';
      enabled = true;
    } else if (st.status == _BagStatusEnum.loading) {
      label = '正在加载商品…';
    } else {
      label = '购物袋暂不可用';
    }
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
      child: Material(
        color: SelfColors.card,
        borderRadius: BorderRadius.circular(12),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: (!enabled || _checkingOut) ? null : _onBagTap,
          child: Container(
            height: 56,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: SelfColors.cta, width: 1.5),
            ),
            child: Text(
              label,
              style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w600,
                color: enabled ? SelfColors.cta : SelfColors.textMuted,
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildBottomBar() {
    final canPay = _cart.isNotEmpty && !_checkingOut;
    return Container(
      padding: const EdgeInsets.only(left: 16, right: 16, top: 12, bottom: 12),
      decoration: const BoxDecoration(
        color: SelfColors.card,
        border: Border(top: BorderSide(color: SelfColors.line)),
      ),
      child: Row(children: [
        Expanded(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('应收金额',
                  style: TextStyle(fontSize: 13, color: SelfColors.textMuted)),
              const SizedBox(height: 2),
              selfMoneyText(yuan(_payable), 26),
            ],
          ),
        ),
        SizedBox(
          width: 152,
          height: 56,
          child: Material(
            color: canPay ? SelfColors.cta : SelfColors.disabled,
            borderRadius: BorderRadius.circular(14),
            child: InkWell(
              borderRadius: BorderRadius.circular(14),
              onTap: canPay ? _checkout : null,
              child: Center(
                child: _checkingOut
                    ? const SizedBox(
                        width: 22,
                        height: 22,
                        child: CircularProgressIndicator(strokeWidth: 2.5, color: Colors.white),
                      )
                    : Text(
                        '去结算',
                        style: TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w600,
                          color: canPay ? Colors.white : SelfColors.textMuted,
                        ),
                      ),
              ),
            ),
          ),
        ),
      ]),
    );
  }

  /// v1.2.5：底部小尺寸长方形品牌条（mili 字标 + 文字），仅占 30dp 左右，
  /// 不抢结算栏空间；连续点击 10 次进入隐藏设备设置（十连击热区从顶栏迁移至此）。
  Widget _buildFooterBrand(double bottomInset) {
    return Container(
      color: SelfColors.pageBg,
      padding: EdgeInsets.only(bottom: bottomInset),
      child: Align(
        alignment: Alignment.center,
        child: Semantics(
          button: true,
          label: '米粒品牌，连续点击 10 次进入设备设置',
          child: GestureDetector(
            key: const Key('self_footer_brand'),
            behavior: HitTestBehavior.opaque,
            onTap: _onBrandTap,
            child: Container(
              height: 28,
              padding: const EdgeInsets.symmetric(horizontal: 10),
              decoration: BoxDecoration(
                color: SelfColors.card,
                borderRadius: BorderRadius.circular(7),
                border: Border.all(color: SelfColors.lineSoft),
              ),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                BrandLogo(onDark: false, height: 12),
                const SizedBox(width: 7),
                const Text('米粒自助收银',
                    style: TextStyle(fontSize: 11, color: SelfColors.textMuted)),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

enum _BagStatusEnum { ready, multiple, unavailable, retry, loading }

class _BagState {
  final _BagStatusEnum status;
  final Product? product;
  const _BagState(this.status, {this.product});
}
