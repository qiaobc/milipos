import 'dart:async';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../api.dart';
import '../app_orientation.dart';
import '../app_version.dart';
import '../config.dart';
import '../models.dart';
import '../offline_sync.dart';
import '../storage.dart';
import '../number_pad.dart';
import 'checkout_page.dart';
import 'gift_checkout_dialog.dart';
import 'held_orders_dialog.dart';
import 'orders_page.dart';
import 'scan_page.dart';
import 'settings_page.dart';
import 'member_page.dart';
import 'sync_page.dart';
import '../widgets/brand_logo.dart';
import '../widgets/product_placeholder.dart';
import '../widgets/cart_empty_view.dart';
import '../widgets/scan_icon.dart';

/// 收银主框架：顶部收银台 + 精简导航切换（订单/设置以抽屉入口呈现）
class PosHome extends StatefulWidget {
  final VoidCallback onLogout;
  const PosHome({super.key, required this.onLogout});

  @override
  State<PosHome> createState() => _PosHomeState();
}

class _PosHomeState extends State<PosHome> {
  int _tab = 0;
  final GlobalKey<CashierState> _cashierKey = GlobalKey<CashierState>();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: IndexedStack(
        index: _tab,
        children: [
          Cashier(key: _cashierKey, onLogout: widget.onLogout,
              onSwitchToCashier: () => setState(() => _tab = 0)),
          OrdersPage(
            onResumeHeld: (order) async {
              await _cashierKey.currentState?.restoreHeld(order);
              if (mounted) setState(() => _tab = 0);
            },
          ),
          SettingsPage(
            onLogout: widget.onLogout,
            onRequestLogout: () => _cashierKey.currentState?.confirmLogout(),
          ),
        ],
      ),
    );
  }
}

// ============================ 收银界面（横屏） ============================
class Cashier extends StatefulWidget {
  final VoidCallback onLogout;
  final VoidCallback? onSwitchToCashier;
  const Cashier({super.key, required this.onLogout, this.onSwitchToCashier});

  @override
  State<Cashier> createState() => CashierState();
}

class CashierState extends State<Cashier> {
  final TextEditingController _scanCtrl = TextEditingController();
  List<Product> _products = [];
  List<CartLine> _cart = [];
  List<PayMethod> _payMethods = [];
  Member? _member;
  Map<String, dynamic> _today = {'orders': 0, 'amount': 0};
  String _keyword = '';
  bool _loading = true;
  bool _syncing = false;
  int _offlineCount = 0;

  double _goodsAmount = 0;
  double _promoDiscount = 0;
  double _payable = 0;
  double _promoBalance = 0; // 后台促销试算结果（未扣整单折扣/抹零/积分）
  double _orderDiscountAmount = 0; // 整单打折减免金额（checkout discount_amount）
  int _usePoints = 0; // 积分抵现使用积分（checkout use_points）
  double _pointsAmount = 0; // 积分抵现金额（本地按后台规则估算）
  Map<String, dynamic>? _pointsDeduct; // /api/points/pos-context 返回的抵现规则
  double _roundOff = 0;
  String _remark = ''; // 订单备注（checkout remark）
  List<Map<String, dynamic>> _hits = [];

  // v1.7.0 后台权限、限价与显示配置
  Set<String> _perms = {};
  bool _permsLoaded = false;
  Map<String, dynamic> _limits = {};
  Map<String, dynamic> _posConfig = {};
  bool _quickBuild = false; // 后台 pos_quick_create 开关
  String _scaleRule = '13_weight';
  String _scaleRule18 = '18_amount_weight';
  String? _shiftNo;

  // 分类栏（第0项=全部，其余只按后台实际商品分类名动态生成，杜绝空分类点了没反应）
  static const String _allCategory = '全部';
  List<String> get _categories {
    final order = <String>[];
    for (final p in _products) {
      final c = p.categoryName.trim();
      if (c.isNotEmpty && !order.contains(c)) order.add(c);
    }
    return [_allCategory, ...order];
  }
  int _categoryCount(String c) => c == _allCategory
      ? _products.length
      : _products.where((p) => p.categoryName.trim() == c).length;
  String _selectedCategory = _allCategory;
  int? _selectedCartIndex;
  // v2.0.0 竖屏手机模式：0=商品选购，1=购物车/操作
  int _portraitTab = 0;

  // v1.5.0 青绿商务风（v1.1 亮色大按键触控风规范）
  static const Color _chrome = Color(0xFF00695C);      // 顶栏/底栏深青绿
  static const Color _primary = Color(0xFF00897B);     // 主操作青绿
  // v2.3.0：白字实心 CTA 由 #00A79D（2.99:1 不达 AA）改为 #00796B（5.32:1）；
  // #00A79D 仅保留作装饰色，不再用作白字按钮底。
  static const Color _cta = Color(0xFF00796B);         // 主CTA实心（AA 5.32:1）
  static const Color _ctaPressed = Color(0xFF00695C);  // 主CTA按下（AA 6.61:1）
  static const Color _amount = Color(0xFFD32F2F);      // 金额红（突出应收）
  static const Color _memberColor = Color(0xFFFFD54F); // 会员金黄（深底醒目）
  static const Color _accent = Color(0xFF00897B);      // 强调/搜索图标青绿
  static const Color _tileBg = Color(0xFFF2F6F5);      // 页面底（浅青灰）
  static const Color _selectedBg = Color(0xFFE0F2F1);  // 选中态浅青
  static const Color _line = Color(0xFFD9E4E2);        // 分隔线（浅青灰）
  static const Color _cardWhite = Color(0xFFFFFFFF);   // 卡片白
  static const Color _pressedBg = Color(0xFFE6EFED);   // 按压底
  static const Color _disabledBg = Color(0xFFE9EEEC);  // 禁用底
  static const Color _textMain = Color(0xFF1B2624);    // 主文字
  static const Color _textSub = Color(0xFF33423F);     // 次级文字
  static const Color _textAux = Color(0xFF5A6B68);     // 辅助/禁用文字
  static const Color _textWeak = Color(0xFF8A9996);    // 弱文字
  static const Color _lineLight = Color(0xFFE8EFED);   // 浅线（卡片描边）

  @override
  void initState() {
    super.initState();
    _boot();
  }

  @override
  /// v2.5.0 竖屏购物车滚动控制器 + 行键：商品超出屏幕时四键操作条吸底，
  /// 点选/新加商品自动滚到可见区，保证「选中行 + 四键」始终同屏。
  final ScrollController _cartScrollCtrl = ScrollController();
  final Map<int, GlobalKey> _portraitRowKeys = {};

  void dispose() {
    _scanCtrl.dispose();
    _cartScrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _boot() async {
    final cached = await LocalStore.getProducts();
    if (mounted) setState(() => _products = cached);
    await _loadProducts();
    await _loadMeta();
    await _loadPermsAndConfig();
    await _refreshOfflineCount();
    await _syncOffline();
  }

  Future<void> _refreshOfflineCount() async {
    final list = await LocalStore.getOffline();
    if (mounted) setState(() => _offlineCount = list.length);
  }

  /// 拉取后台按钮权限、改价/折扣限价、收银显示配置与 13/18 位秤码规则
  Future<void> _loadPermsAndConfig() async {
    try {
      final p = await Api.perms();
      if (!mounted) return;
      final list = (p['perms'] as List?) ?? [];
      setState(() {
        _perms = list.map((e) => '$e').toSet();
        _permsLoaded = true;
        _limits = p['limits'] is Map
            ? Map<String, dynamic>.from(p['limits'] as Map)
            : {};
      });
    } catch (_) {
      if (mounted) setState(() => _permsLoaded = true);
    }
    try {
      final c = await Api.posConfig();
      if (!mounted) return;
      final Map<String, dynamic> map =
          c['map'] is Map ? Map<String, dynamic>.from(c['map'] as Map) : <String, dynamic>{};
      setState(() {
        _posConfig = map;
        _quickBuild = map['quick_create'] == true || map['quick_create'] == '1';
        _scaleRule = '${map['scale_rule'] ?? _scaleRule}';
        _scaleRule18 = '${map['scale_rule18'] ?? _scaleRule18}';
      });
    } catch (_) {}
    try {
      final s = await Api.shiftCurrent();
      if (!mounted) return;
      if (s is Map) setState(() => _shiftNo = '${s['shift_no'] ?? ''}');
      // v1.9.3：收银员登录即开班，不再让他在结算时才发现"没开班"
      if (_shiftNo == null || _shiftNo!.isEmpty) await _autoOpenShift();
    } catch (_) {}
  }

  /// 登录自动开班：备用金取本机设置（默认 0）。后台开班接口幂等，已有班次不会重复开。
  Future<void> _autoOpenShift() async {
    try {
      final r = await Api.shiftOpen(beginCash: AppConfig.beginCash);
      if (!mounted) return;
      if (r is Map) {
        final no = '${r['shift_no'] ?? ''}';
        if (no.isNotEmpty) {
          setState(() => _shiftNo = no);
          _toast('已自动开班：$no');
        }
      }
    } catch (e) {
      if (mounted) _toast('自动开班失败：$e，可手动开班');
    }
  }

  /// 按钮权限检查：后台未下发时（接口失败）不阻断收银；下发后按权限逐项控制
  bool _can(String key) => !_permsLoaded || _perms.isEmpty || _perms.contains(key);

  /// 需要权限时先校验，无权直接提示并返回 false
  bool _require(String key, String label) {
    if (_can(key)) return true;
    _toast('当前账号无「$label」权限，请联系管理员在后台授权');
    return false;
  }

  /// 敏感操作留痕（后台 /api/system/pos-log，失败不影响收银）
  void _logAction(String action, {
    dynamic productId,
    String? productName,
    dynamic before,
    dynamic after,
    dynamic amount,
  }) {
    Api.posLog({
      'action': action,
      'label': _logLabel(action),
      if (productId != null) 'productId': productId,
      if (productName != null) 'productName': productName,
      if (before != null) 'before': '$before',
      if (after != null) 'after': '$after',
      if (amount != null) 'amount': amount,
      'cartTotal': _payable,
    }).catchError((_) => null);
  }

  String _logLabel(String action) => const {
        'change_price': '收银改价',
        'change_qty': '收银改数量',
        'delete_item': '收银删行',
        'clear_cart': '清空购物车',
        'discount': '收银打折',
        'rounding': '收银抹零',
        'hold': '收银挂单',
        'void': '收银作废',
        'refund': '收银退货',
        'points': '积分抵现',
      }[action] ?? action;

  double _limitNum(String key) =>
      _limits[key] == null ? 0 : (_limits[key] is num
          ? (_limits[key] as num).toDouble()
          : double.tryParse('${_limits[key]}') ?? 0);

  /// 折扣限价：maxDiscountRate 为允许的最低折扣百分比（0 表示未限制）
  bool _checkDiscountLimit(double pct, String label) {
    final minRate = _limitNum('maxDiscountRate');
    if (minRate > 0 && pct < minRate) {
      _toast('$label ${pct.toStringAsFixed(1)}% 低于角色允许的最低折扣 ${minRate.toStringAsFixed(1)}%');
      return false;
    }
    return true;
  }

  /// 改价限价：maxPriceChangeRate 为允许的最大改价幅度百分比（<=0 表示不允许改价）
  bool _checkPriceLimit(CartLine c, double newPrice) {
    final base = c.product.memberPrice > 0 && _member != null
        ? c.product.memberPrice
        : c.product.salePrice;
    final maxRate = _limitNum('maxPriceChangeRate');
    if (base <= 0 || (newPrice - base).abs() < 0.005) return true;
    if (maxRate <= 0) {
      _toast('当前角色不允许改价（后台限价 0%）');
      return false;
    }
    final diff = (newPrice - base).abs() / base * 100;
    if (diff > maxRate + 0.01) {
      _toast('改价幅度 ${diff.toStringAsFixed(1)}% 超过角色上限 ${maxRate.toStringAsFixed(1)}%');
      return false;
    }
    // 低于成本价由后台 OrderService 按 pos:price:below-cost 与 allowBelowCost 最终把关
    return true;
  }

  Future<void> _loadProducts() async {
    try {
      final all = <Product>[];
      int page = 1;
      const size = 200;
      while (true) {
        final data = await Api.products(page: page, size: size);
        final list = (data['list'] as List?) ?? [];
        all.addAll(list.map((e) => Product.fromJson(Map<String, dynamic>.from(e))));
        if (data['has_more'] == true && page < 60) {
          page++;
        } else {
          break;
        }
      }
      if (mounted) setState(() {
        _products = all;
        _syncSelectedCategory();
      });
      await LocalStore.saveProducts(all);
    } catch (_) {
      final cached = await LocalStore.getProducts();
      if (mounted) setState(() {
        _products = cached;
        _syncSelectedCategory();
      });
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// 商品刷新后，若已选分类不再存在则回到「全部」，避免停在无商品的分类上
  void _syncSelectedCategory() {
    if (_selectedCategory != _allCategory && !_categories.contains(_selectedCategory)) {
      _selectedCategory = _allCategory;
    }
  }

  Future<void> _loadMeta() async {
    try {
      final pm = await Api.payMethods();
      if (!mounted) return;
      setState(() {
        _payMethods = pm.map((e) => PayMethod.fromJson(Map<String, dynamic>.from(e))).toList();
      });
    } catch (e) {
      _toast('获取支付方式失败：$e');
    }
    try {
      final today = await Api.today();
      if (!mounted) return;
      setState(() => _today = today);
    } catch (_) {}
  }

  Future<void> _syncOffline() async {
    final list = await LocalStore.getOffline();
    if (list.isEmpty) return;
    setState(() => _syncing = true);
    final r = await OfflineSync.syncAll();
    if (!mounted) return;
    setState(() => _syncing = false);
    final parts = <String>[];
    if (r.synced > 0) parts.add('已同步 ${r.synced} 笔离线订单');
    if (r.error != null) parts.add('仍有 ${r.pending} 笔未上传：${r.error}');
    if (parts.isNotEmpty) _toast(parts.join('；'));
    await _refreshOfflineCount();
    if (r.synced > 0) await _loadMeta();
  }

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  /// v2.1.0 摄像头扫码：打开全屏扫码页，扫到的码回填扫码框并复用 _onScanSubmit 全链路
  /// （13/18 位生鲜秤码、扫码建档、会员码/支付码、挂单逻辑与扫码枪完全一致）
  Future<void> _openCameraScan() async {
    FocusScope.of(context).unfocus();
    final code = await ScanPage.open(context);
    if (!mounted) return;
    final c = (code ?? '').trim();
    if (c.isEmpty) return;
    _scanCtrl.text = c;
    _onScanSubmit(c);
  }

  /// v2.1.0 顶栏旋转按钮：点击切到相反方向并锁定；长按恢复跟随系统自动旋转
  Future<void> _toggleOrientation() async {
    final name = await AppOrientation.quickToggle(context);
    if (!mounted) return;
    _toast('已切换为$name（长按旋转按钮可恢复自动旋转）');
  }

  Future<void> _resetOrientationAuto() async {
    await AppOrientation.resetAuto();
    if (!mounted) return;
    _toast('屏幕方向：跟随系统自动旋转');
  }

  /// 顶栏统一风格的圆形半透明图标按钮（摄像头扫码 / 横竖屏切换）
  Widget _topBarIcon(IconData icon, String tooltip, VoidCallback onTap, {VoidCallback? onLongPress}) {
    return Material(
      color: Colors.white.withOpacity(0.12),
      borderRadius: BorderRadius.circular(10),
      child: Tooltip(
        message: tooltip,
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: onTap,
          onLongPress: onLongPress,
          child: SizedBox(
            width: 44,
            height: 44,
            child: Icon(icon, color: Colors.white, size: 22),
          ),
        ),
      ),
    );
  }

  void _onScanSubmit(String value) async {
    final code = value.trim();
    if (code.isEmpty) return;
    _scanCtrl.clear();
    final found = _products.where((p) => p.barCode == code || p.skuCode == code).toList();
    if (found.isNotEmpty) {
      _addToCart(found.first, fromScan: true);
      _toast('已扫码加入，请核对：${found.first.name}');
      return;
    }
    try {
      final d = await Api.byCode(code);
      if (d is Map && d['sku_id'] != null) {
        final prod = Product.fromJson(Map<String, dynamic>.from(d));
        _addToCart(prod, fromScan: true);
        if (prod.scaleQty > 0) {
          _toast('已加入 ${prod.name}　秤重 ${prod.scaleQty}kg');
        } else if (prod.scaleAmount > 0) {
          _toast('已加入 ${prod.name}　金额 ¥${prod.scaleAmount.toStringAsFixed(2)}');
        } else {
          _toast('已加入 ${prod.name}');
        }
        return;
      }
      _toast('未找到商品：$code');
    } on ApiException catch (e) {
      if (e.code == -1) {
        _toast(e.message);
        return;
      }
      // 后台已开通「扫码快速建档」时，扫到未建档条码直接弹建档窗
      if (_quickBuild && _require('goods_create', '扫码建档')) {
        _quickCreateDialog(code);
      } else {
        _toast('未找到商品：$code');
      }
    } catch (e) {
      _toast('查询失败：$e');
    }
  }

  /// 扫码快速建档：POST /api/pos/goods/quick-create，成功后回写本地档案并加入购物车
  void _quickCreateDialog(String barcode) {
    final nameCtrl = TextEditingController();
    final priceCtrl = TextEditingController(text: '0.00');
    final unitCtrl = TextEditingController(text: '件');
    bool weigh = false;
    bool busy = false;
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setS) => AlertDialog(
        title: Text('扫码建档', style: const TextStyle(fontSize: 17)),
        content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: nameCtrl, autofocus: true,
              decoration: InputDecoration(labelText: '商品名称', border: const OutlineInputBorder(),
                  prefixText: '条码 $barcode  ·  ')),
          const SizedBox(height: 10),
          Row(children: [
            SizedBox(width: 150, child: TextField(controller: priceCtrl,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(labelText: '零售价', prefixText: '¥', border: OutlineInputBorder()))),
            const SizedBox(width: 10),
            SizedBox(width: 110, child: TextField(controller: unitCtrl,
                decoration: const InputDecoration(labelText: '单位', border: OutlineInputBorder()))),
            const SizedBox(width: 10),
            Row(children: [
              Checkbox(value: weigh, onChanged: (v) => setS(() => weigh = v == true)),
              const Text('称重', style: TextStyle(fontSize: 13)),
            ]),
          ]),
        ])),
        actions: [
          TextButton(onPressed: busy ? null : () => Navigator.pop(ctx), child: const Text('取消')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: _primary, foregroundColor: Colors.white),
            onPressed: busy ? null : () async {
              final name = nameCtrl.text.trim();
              final price = double.tryParse(priceCtrl.text.trim()) ?? 0;
              if (name.isEmpty) { _toast('请填写商品名称'); return; }
              setS(() => busy = true);
              try {
                final r = await Api.quickCreateGoods({
                  'bar_code': barcode,
                  'name': name,
                  'sale_price': price,
                  'unit': unitCtrl.text.trim(),
                  'manage_type': weigh ? 2 : 1,
                  'store_id': AppConfig.storeId,
                });
                if (!mounted) return;
                Navigator.pop(ctx);
                await _loadProducts();
                final skuId = r is Map ? (r['sku_id'] is num ? (r['sku_id'] as num).toInt() : int.tryParse('${r['sku_id']}') ?? 0) : 0;
                final created = _products.firstWhere(
                  (p) => p.skuId == skuId || p.barCode == barcode,
                  orElse: () => Product(
                    skuId: skuId, skuCode: '${r is Map ? (r['sku_code'] ?? '') : ''}',
                    barCode: barcode, name: name, shortName: name,
                    salePrice: price, memberPrice: 0, unit: unitCtrl.text.trim(),
                    spec: '', categoryName: '临时类别', pyCode: '',
                    manageType: weigh ? 2 : 1, stockQty: 0,
                  ),
                );
                _addToCart(created, fromScan: true);
                _toast('已建档并加入购物车：${created.name}');
              } on ApiException catch (e) {
                setS(() => busy = false);
                _toast(e.message);
              }
            },
            child: busy ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2)) : const Text('建档并加入'),
          ),
        ],
      )),
    );
  }

  /// [fromScan] = true 仅用于扫码枪/摄像头路径，竖屏自动切 Tab1 核对；
  /// 手动点击商品卡片保持 Tab0「商品选购」，便于连续点选（v2.3.0 体验规范 §1.2）。
  void _addToCart(Product p, {bool fromScan = false}) {
    // 电子秤店内码：按秤上重量入单；纯金额码按金额÷单价反推重量；普通商品按 1 份
    double addQty = 1;
    if (p.scaleQty > 0) {
      addQty = p.scaleQty;
    } else if (p.scaleAmount > 0 && p.salePrice > 0) {
      addQty = (p.scaleAmount / p.salePrice * 1000).roundToDouble() / 1000;
    }
    final idx = _cart.indexWhere((c) => c.product.skuId == p.skuId);
    final int at;
    if (idx >= 0) {
      _cart[idx].qty += addQty;
      at = idx;
    } else {
      at = _cart.length;
      _cart.add(CartLine(
        clientId: DateTime.now().microsecondsSinceEpoch.toString(),
        product: p,
        qty: addQty,
        price: _member != null && p.memberPrice > 0 ? p.memberPrice : p.salePrice,
      ));
    }
    // v2.5.0：新录入/累加的商品自动选中，竖屏直接切到购物车时四键立即对准这一行
    final goCart = fromScan && mounted && AppOrientation.isPortraitUi(context);
    setState(() {
      _selectedCartIndex = at;
      if (goCart) _portraitTab = 1;
    });
    _recalc();
    if (mounted && AppOrientation.isPortraitUi(context)) {
      _scrollPortraitRowIntoView(at);
    }
  }

  /// 把指定购物车行滚到可见区（紧贴四键操作条上方），列表未溢出时无动作。
  void _scrollPortraitRowIntoView(int i) {
    if (!mounted || _portraitTab != 1) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || i >= _cart.length) return;
      if (!(_cartScrollCtrl.hasClients && _cartScrollCtrl.position.maxScrollExtent > 1)) return;
      final ctx = _portraitRowKeys[i]?.currentContext;
      if (ctx == null) return;
      Scrollable.ensureVisible(
        ctx,
        duration: const Duration(milliseconds: 180),
        curve: Curves.easeOut,
        alignment: 0.62,
      );
    });
  }

  Future<void> _recalc() async {
    if (_cart.isEmpty) {
      setState(() {
        _goodsAmount = 0; _promoDiscount = 0; _payable = 0;
        _promoBalance = 0; _hits = [];
      });
      return;
    }
    // promotionCalc 只按后台促销规则报价，不认客户端 price；
    // 因此人工改价/单品折扣/赠品由本地 CartLine 计价，未人工调整的行回贴促销价 promoPrice。
    final items = _cart.map((c) => {
          'client_id': c.clientId,
          'sku_id': c.product.skuId,
          'qty': c.qty,
        }).toList();
    bool isManual(CartLine c) =>
        c.isGift || c.discountRate != 100 ||
        (c.price - (c.product.memberPrice > 0 && _member != null
            ? c.product.memberPrice : c.product.salePrice)).abs() >= 0.005;
    try {
      final r = await Api.promotionCalc(items: items, memberId: _member?.id);
      if (!mounted) return;
      setState(() {
        _goodsAmount = _num(r['goods_amount']);
        final promoSave = _num(r['promo_save']);
        final orderLevelDiscount = _num(r['promo_discount']);
        _hits = (r['hits'] as List?)?.map((e) => Map<String, dynamic>.from(e)).toList() ?? [];
        for (final line in (r['lines'] as List?) ?? []) {
          final m = Map<String, dynamic>.from(line);
          final idx = _cart.indexWhere((c) => c.clientId == '${m['client_id']}');
          if (idx >= 0) {
            _cart[idx].stamp = isManual(_cart[idx]) ? '' : '${m['stamp'] ?? ''}';
            final fp = _num(m['final_price']);
            // 仅未人工调整的行回贴促销价，且不改上报单价 price（避免被后台当改价拒单）
            _cart[idx].promoPrice = (!isManual(_cart[idx]) && fp > 0) ? fp : null;
          }
        }
        double lineSum = 0;
        for (final c in _cart) lineSum += c.amount;
        final lineCut = lineSum - _cart.fold<double>(0,
            (s, c) => s + (c.isGift ? 0 : (c.product.memberPrice > 0 && _member != null
                ? c.product.memberPrice : c.product.salePrice) * c.qty));
        _promoDiscount = double.parse((orderLevelDiscount + (lineCut < 0 ? -lineCut : 0)).toStringAsFixed(2));
        if (_member != null && promoSave > _promoDiscount) _promoDiscount = promoSave;
        _promoBalance = double.parse((lineSum - orderLevelDiscount).clamp(0, 9999999).toStringAsFixed(2));
        _applyDeductions();
      });
    } catch (_) {
      double total = 0;
      for (final c in _cart) {
        c.promoPrice = null;
        total += c.amount;
      }
      if (mounted) {
        setState(() {
          _goodsAmount = total;
          _promoDiscount = 0;
          _promoBalance = total;
          _applyDeductions();
        });
      }
    }
  }

  /// 本地汇总：促销试算结果 - 整单折扣 - 积分抵现 - 抹零
  void _applyDeductions() {
    _payable = double.parse(
        (_promoBalance - _orderDiscountAmount - _pointsAmount - _roundOff)
            .clamp(0, 9999999).toStringAsFixed(2));
  }

  double _num(dynamic v) =>
      v == null ? 0 : (v is num ? v.toDouble() : double.tryParse('$v') ?? 0);

  /// 数量显示：整数不带小数点，小数最多 3 位（称重 kg）
  String _qtyText(double q) {
    if (q == q.roundToDouble()) return q.toStringAsFixed(0);
    return q.toStringAsFixed(3).replaceAll(RegExp(r'0+$'), '').replaceAll(RegExp(r'\.$'), '');
  }

  void _changeQty(int i, int delta) {
    if (!_require('qty_change', '修改数量')) return;
    final c = _cart[i];
    final step = c.product.manageType == 2 ? 0.1 : 1.0;
    final q = double.parse((c.qty + delta * step).toStringAsFixed(3));
    final removed = q <= 0;
    setState(() {
      if (removed) {
        _cart.removeAt(i);
        if (_selectedCartIndex == i) _selectedCartIndex = null;
      } else {
        _cart[i].qty = q;
      }
    });
    _logAction('change_qty', productId: c.product.skuId, productName: c.product.name,
        before: _qtyText(c.qty), after: _qtyText(q < 0 ? 0 : q));
    _recalc();
    if (removed) {
      _showUndoSnackbar(message: '已删除 ${c.product.name}', onUndo: () {
        final int at = i > _cart.length ? _cart.length : i;
        setState(() {
          _cart.insert(at, c);
          _selectedCartIndex = at;
        });
        _recalc();
      });
    }
  }

  void _removeLine(int i) {
    if (!_require('remove_item', '删除商品')) return;
    final c = _cart[i];
    setState(() {
      _cart.removeAt(i);
      // 删除后自动选中下一行；无下一行则选中前一行或清空选中
      if (_cart.isEmpty) {
        _selectedCartIndex = null;
      } else if (_selectedCartIndex != null && _selectedCartIndex! >= i) {
        _selectedCartIndex = i < _cart.length ? i : _cart.length - 1;
      }
    });
    _logAction('delete_item', productId: c.product.skuId, productName: c.product.name,
        before: _qtyText(c.qty), after: '0', amount: c.amount);
    _recalc();
    _showUndoSnackbar(message: '已删除 ${c.product.name}', onUndo: () {
      final int at = i > _cart.length ? _cart.length : i;
      setState(() {
        _cart.insert(at, c);
        _selectedCartIndex = at;
      });
      _recalc();
    });
  }

  /// 删除/减量到 0 后的撤销提示（5 秒，撤销恢复该行及价格数量）。
  void _showUndoSnackbar({required String message, required VoidCallback onUndo}) {
    if (!mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    messenger.hideCurrentSnackBar();
    messenger.showSnackBar(SnackBar(
      content: Text(message),
      duration: const Duration(seconds: 5),
      action: SnackBarAction(label: '撤销', textColor: const Color(0xFF80DEEA), onPressed: onUndo),
    ));
  }

  void _clearCart() {
    setState(() {
      _cart.clear();
      _member = null;
      _selectedCartIndex = null;
      _roundOff = 0;
      _orderDiscountAmount = 0;
      _usePoints = 0;
      _pointsAmount = 0;
      _pointsDeduct = null;
      _remark = '';
      _hits = [];
    });
    _recalc();
  }

  // ---------- 改价（后台权限 + 限价 + 留痕） ----------
  void _changePrice(int i) {
    if (!_require('price_change', '改价')) return;
    final c = _cart[i];
    final ctrl = TextEditingController(text: c.price.toStringAsFixed(2));
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('改价 · ${c.product.name}', style: const TextStyle(fontSize: 16)),
        content: NumField(controller: ctrl, decimal: true, label: '单价', prefix: '¥'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            final v = double.tryParse(ctrl.text.trim()) ?? c.price;
            final double nv = v < 0 ? 0.0 : double.parse(v.toStringAsFixed(2));
            if (!_checkPriceLimit(c, nv)) return;
            Navigator.pop(ctx);
            setState(() {
              _cart[i].price = nv;
              _cart[i].isGift = false;
              _cart[i].promoPrice = null;
            });
            _logAction('change_price', productId: c.product.skuId, productName: c.product.name,
                before: c.price.toStringAsFixed(2), after: nv.toStringAsFixed(2));
            _recalc();
          }, child: const Text('确定')),
        ],
      ),
    );
  }

  // ---------- 单品折扣（走后台 discount_rate，不改档案单价） ----------
  void _discountLine(int i) {
    if (!(_can('discount_item') || _can('discount'))) {
      _toast('当前账号无「单品折扣」权限，请联系管理员在后台授权');
      return;
    }
    final c = _cart[i];
    final ctrl = TextEditingController(text: (c.discountRate == 100 ? 100 : c.discountRate).toStringAsFixed(1));
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('单品折扣 · ${c.product.name}', style: const TextStyle(fontSize: 16)),
        content: NumField(controller: ctrl, decimal: true, label: '折扣率（如 88 表示 8.8 折）', suffix: '%'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            final pct = double.tryParse(ctrl.text.trim()) ?? 100;
            if (pct <= 0 || pct > 100) { _toast('折扣率须在 1~100 之间'); return; }
            if (!_checkDiscountLimit(pct, '单品折扣')) return;
            Navigator.pop(ctx);
            setState(() {
              _cart[i].discountRate = double.parse(pct.toStringAsFixed(2));
              _cart[i].isGift = false;
              _cart[i].promoPrice = null;
            });
            _logAction('discount', productId: c.product.skuId, productName: c.product.name,
                before: '100', after: pct.toStringAsFixed(1));
            _recalc();
          }, child: const Text('确定')),
        ],
      ),
    );
  }

  /// v2.5.0 竖屏「改价/打折」合并弹窗：一个入口同时改单价与单品折扣，
  /// 保留后台权限与限价校验，并分别写操作留痕。
  void _priceDiscountDialog(int i) {
    final c = _cart[i];
    final priceCtrl = TextEditingController(text: c.price.toStringAsFixed(2));
    final discCtrl = TextEditingController(text: c.discountRate.toStringAsFixed(1));
    final canPrice = _can('price_change');
    final canDisc = _can('discount_item') || _can('discount');
    showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setS) => AlertDialog(
        title: Text('改价 / 打折 · ${c.product.name}', style: const TextStyle(fontSize: 16)),
        content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (canPrice) ...[
            NumField(controller: priceCtrl, decimal: true, label: '单价', prefix: '¥'),
            const SizedBox(height: 10),
          ],
          if (canDisc) ...[
            NumField(controller: discCtrl, decimal: true, label: '折扣率（如 88 表示 8.8 折）', suffix: '%'),
            const SizedBox(height: 8),
            Wrap(spacing: 8, children: [
              for (final pct in [100.0, 90.0, 88.0, 80.0])
                ActionChip(
                  label: Text(pct == 100 ? '不打折' : '${(pct / 10).toStringAsFixed(1)}折',
                      style: const TextStyle(fontSize: 12)),
                  backgroundColor: double.tryParse(discCtrl.text.trim()) == pct
                      ? _selectedBg : _tileBg,
                  onPressed: () => setS(() => discCtrl.text = pct.toStringAsFixed(1)),
                ),
            ]),
          ],
          if (!canPrice && !canDisc)
            const Text('当前账号无改价或单品折扣权限，请联系管理员在后台授权',
                style: TextStyle(fontSize: 13, color: Colors.black54)),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            final oldPrice = c.price;
            final oldRate = c.discountRate;
            double newPrice = oldPrice;
            double newRate = oldRate;
            if (canPrice) {
              final v = double.tryParse(priceCtrl.text.trim()) ?? oldPrice;
              newPrice = v < 0 ? 0.0 : double.parse(v.toStringAsFixed(2));
              if (!_checkPriceLimit(c, newPrice)) return;
            }
            if (canDisc) {
              final pct = double.tryParse(discCtrl.text.trim()) ?? 100;
              if (pct <= 0 || pct > 100) { _toast('折扣率须在 1~100 之间'); return; }
              if (!_checkDiscountLimit(pct, '单品折扣')) return;
              newRate = double.parse(pct.toStringAsFixed(2));
            }
            Navigator.pop(ctx);
            setState(() {
              c.price = newPrice;
              c.discountRate = newRate;
              c.isGift = false;
              c.promoPrice = null;
            });
            if (newPrice != oldPrice) {
              _logAction('change_price', productId: c.product.skuId, productName: c.product.name,
                  before: oldPrice.toStringAsFixed(2), after: newPrice.toStringAsFixed(2));
            }
            if (newRate != oldRate) {
              _logAction('discount', productId: c.product.skuId, productName: c.product.name,
                  before: oldRate.toStringAsFixed(1), after: newRate.toStringAsFixed(1));
            }
            _recalc();
          }, child: const Text('确定')),
        ],
      )),
    );
  }

  // ---------- 更多（横屏侧边栏低频项；竖屏已收编到功能中心）----------
  void _morePanel() {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: _cardWhite,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) => SafeArea(
        bottom: true,
        top: false,
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.of(ctx).size.height * 0.6),
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const Padding(
                padding: EdgeInsets.symmetric(vertical: 12),
                child: Text('更多功能',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold, color: _textMain)),
              ),
              _moreItem(
                _cart.isEmpty ? Icons.playlist_play : Icons.bookmark_border,
                _cart.isEmpty ? '取单' : '挂单',
                () {
                  Navigator.pop(ctx);
                  _holdOrResume();
                },
                enabled: _cart.isEmpty || _can('hold'),
              ),
              _moreItem(Icons.percent, '整单打折', () {
                Navigator.pop(ctx);
                _wholeOrderDiscount();
              }, enabled: _cart.isNotEmpty && (_can('discount_order') || _can('discount'))),
              _moreItem(Icons.remove_circle_outline, '抹零', () {
                Navigator.pop(ctx);
                _roundOffDialog();
              }, enabled: _cart.isNotEmpty && _can('rounding')),
              _moreItem(Icons.stars, '积分抵现', () {
                Navigator.pop(ctx);
                _pointsDialog();
              }, enabled: _can('points_redeem') || _can('points')),
              if (_usePoints > 0 || _orderDiscountAmount > 0 || _roundOff > 0)
                _moreItem(Icons.cleaning_services, '清除优惠抹零', () {
                  Navigator.pop(ctx);
                  setState(() {
                    _roundOff = 0; _orderDiscountAmount = 0;
                    _usePoints = 0; _pointsAmount = 0;
                  });
                  _applyDeductions();
                }),
              _moreItem(Icons.note, '备注', () {
                Navigator.pop(ctx);
                _noteDialog();
              }),
              _moreItem(Icons.account_balance_wallet, '开钱箱', () {
                Navigator.pop(ctx);
                _toast('开钱箱需外接钱箱设备');
              }),
              _moreItem(Icons.assignment_return, '按单退货', () {
                Navigator.pop(ctx);
                _openOrders();
              }, enabled: _can('refund') || _can('records')),
              Container(
                margin: const EdgeInsets.symmetric(horizontal: 20, vertical: 4),
                height: 1,
                color: _lineLight,
              ),
              _moreItem(Icons.delete_sweep, '清空商品', () {
                Navigator.pop(ctx);
                _clearCartConfirm();
              }, enabled: _cart.isNotEmpty && _can('cart_clear'), danger: true),
              const SizedBox(height: 8),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _moreItem(IconData icon, String label, VoidCallback onTap,
      {bool enabled = true, bool danger = false}) {
    final fg = danger ? _amount : _primary;
    return Opacity(
      opacity: enabled ? 1.0 : 0.4,
      child: InkWell(
        onTap: enabled ? onTap : null,
        child: SizedBox(
          height: 48,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Row(children: [
              Icon(icon, size: 20, color: enabled ? fg : _textAux),
              const SizedBox(width: 12),
              Text(label,
                  style: TextStyle(fontSize: 15,
                      color: enabled ? (danger ? _amount : _textMain) : _textAux)),
            ]),
          ),
        ),
      ),
    );
  }

  void _roundOffDialog() {
    if (!_require('rounding', '抹零')) return;
    final ctrl = TextEditingController(text: _roundOff.toStringAsFixed(2));
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('抹零金额'),
        content: NumField(controller: ctrl, decimal: true, label: '输入要减去的金额', prefix: '¥'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            final v = double.tryParse(ctrl.text.trim()) ?? 0;
            final nv = double.parse((v < 0 ? 0 : v).toStringAsFixed(2));
            if (nv > _promoBalance) { _toast('抹零金额不能超过应收'); return; }
            Navigator.pop(ctx);
            setState(() => _roundOff = nv);
            _logAction('rounding', before: _roundOff.toStringAsFixed(2), after: nv.toStringAsFixed(2), amount: nv);
            _applyDeductions();
          }, child: const Text('确定')),
        ],
      ),
    );
  }

  void _noteDialog() {
    final ctrl = TextEditingController(text: _remark);
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('订单备注'),
        content: TextField(controller: ctrl, autofocus: true, maxLines: 3,
            decoration: const InputDecoration(labelText: '备注将随订单上报后台')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            Navigator.pop(ctx);
            setState(() => _remark = ctrl.text.trim());
            _toast(_remark.isEmpty ? '已清除备注' : '备注已保存，结算时上报后台');
          }, child: const Text('确定')),
        ],
      ),
    );
  }

  /// 积分抵现：读取 /api/points/pos-context 的抵现规则，按后台同口径估算并设置 use_points
  void _pointsDialog() async {
    if (!(_can('points_redeem') || _can('points'))) {
      _toast('当前账号无「积分抵现」权限，请联系管理员在后台授权');
      return;
    }
    if (_member == null) { _toast('请先识别会员再使用积分抵现'); return; }
    try {
      final ctxData = await Api.pointsContext(_member!.id);
      if (ctxData is Map) {
        setState(() => _pointsDeduct = ctxData['deduct'] is Map
            ? Map<String, dynamic>.from(ctxData['deduct'] as Map) : {});
      }
    } on ApiException catch (e) {
      _toast(e.message);
      return;
    }
    final deduct = _pointsDeduct ?? const {};
    final perYuan = (deduct['pointsPerYuan'] is num ? (deduct['pointsPerYuan'] as num).toInt() : 100);
    final minPoints = (deduct['minPoints'] is num ? (deduct['minPoints'] as num).toInt() : 0);
    final maxRatio = (deduct['maxRatio'] is num ? (deduct['maxRatio'] as num).toDouble() : 100.0);
    final maxAmount = (deduct['maxAmount'] is num ? (deduct['maxAmount'] as num).toDouble() : 0.0);
    final avail = _member!.points;
    if (avail < minPoints) { _toast('该会员积分不足 $minPoints 分，不满足起兑条件'); return; }
    var limit = (_promoBalance - _orderDiscountAmount - _roundOff) * maxRatio / 100;
    if (maxAmount > 0) limit = limit < maxAmount ? limit : maxAmount;
    final maxUse = (limit * perYuan).floor();
    final ctrl = TextEditingController(text: '$_usePoints');
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('积分抵现'),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('可用积分：$avail 分　$perYuan 分抵 ¥1', style: const TextStyle(fontSize: 13, color: Colors.black54)),
          Text('本单最多可用：$maxUse 分（约 ¥${(maxUse / perYuan).toStringAsFixed(2)}）',
              style: const TextStyle(fontSize: 13, color: Colors.black54)),
          const SizedBox(height: 10),
          NumField(controller: ctrl, decimal: false, label: '使用积分', suffix: '分', width: 300),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            var p = int.tryParse(ctrl.text.trim()) ?? 0;
            if (p < 0) p = 0;
            if (p > avail) p = avail;
            if (p > maxUse) p = maxUse;
            if (p > 0 && p < minPoints) { _toast('不足起兑积分 $minPoints 分'); return; }
            Navigator.pop(ctx);
            setState(() {
              _usePoints = p;
              _pointsAmount = double.parse((p / perYuan).toStringAsFixed(2));
            });
            _logAction('points', before: '0', after: '$p', amount: _pointsAmount);
            _applyDeductions();
          }, child: const Text('确定')),
        ],
      ),
    );
  }

  // ---------- 会员（v1.7.0：会员查询/充值/开卡页，复用识别接口） ----------
  void _memberInput() async {
    if (!_require('member_query', '会员查询')) return;
    final switched = _member != null && _member!.id != 0;
    final result = await Navigator.push<Member>(
      context, MaterialPageRoute(builder: (_) => const MemberPage()),
    );
    if (result == null || !mounted) return;
    final isSwitch = switched && _member?.id != result.id;
    setState(() {
      _member = result;
      for (final c in _cart) {
        // 仅把未人工改价的行切到会员价，避免覆盖已改价/已折扣行
        if (c.price == c.product.salePrice && c.product.memberPrice > 0) {
          c.price = c.product.memberPrice;
          c.promoPrice = null;
        }
      }
    });
    _toast('${isSwitch ? '已切换会员' : '已选择会员'}：${result.name}');
    _recalc();
  }

  // ---------- 同步页（v1.6.1：商品条码进度） ----------
  void _openSyncPage() async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => const SyncPage()));
    await _loadProducts();
    await _loadMeta();
  }

  // ---------- 挂单 / 取单（一个按钮：有商品=挂单，空购物车=取单） ----------
  void _holdOrResume() async {
    if (_cart.isNotEmpty) {
      await _holdOrder();
    } else {
      await showHeldOrdersDialog(context, onResume: restoreHeld);
    }
  }

  Future<void> _holdOrder() async {
    if (_cart.isEmpty) return;
    if (!_require('hold', '挂单')) return;
    final no = await LocalStore.nextHeldNo();
    await LocalStore.addHeld({
      'no': no,
      'name': '挂单$no',
      'time': DateTime.now().toIso8601String(),
      'items': _cart.map((c) => {
        'client_id': c.clientId,
        'product': c.product.toJson(),
        'qty': c.qty,
        'price': c.price,
        'discount_rate': c.discountRate,
        'stamp': c.stamp,
        'line_discount': c.lineDiscount,
        'member_discount': c.memberDiscount,
        'is_gift': c.isGift,
        'gift_kind': c.giftKind,
        'promo_price': c.promoPrice,
      }).toList(),
      'member': _member?.toJson(),
      'member_id': _member?.id,
      'remark': _remark,
      'round_off': _roundOff,
      'order_discount': _orderDiscountAmount,
      'use_points': _usePoints,
      'points_amount': _pointsAmount,
      'payable': _payable,
    });
    _logAction('hold', amount: _payable);
    _clearCart();
    _toast('已挂单：$no');
  }

  /// 取单：把挂单的商品、会员、折扣、抹零、备注完整恢复到购物车
  Future<void> restoreHeld(Map<String, dynamic> order) async {
    double n(dynamic v) => v == null ? 0 : (v is num ? v.toDouble() : double.tryParse('$v') ?? 0);
    final items = (order['items'] as List?) ?? [];
    final lines = items.map((e) {
      final m = Map<String, dynamic>.from(e as Map);
      final p = Product.fromJson(Map<String, dynamic>.from(m['product'] ?? {}));
      return CartLine(
        clientId: '${m['client_id'] ?? DateTime.now().microsecondsSinceEpoch}',
        product: p,
        qty: n(m['qty']),
        price: n(m['price']),
        discountRate: m['discount_rate'] == null ? 100 : n(m['discount_rate']),
        stamp: '${m['stamp'] ?? ''}',
        lineDiscount: n(m['line_discount']),
        memberDiscount: n(m['member_discount']),
        isGift: m['is_gift'] == true,
        giftKind: '${m['gift_kind'] ?? ''}',
        promoPrice: m['promo_price'] == null ? null : n(m['promo_price']),
      );
    }).toList();
    setState(() {
      _cart
        ..clear()
        ..addAll(lines);
      _member = order['member'] is Map
          ? Member.fromJson(Map<String, dynamic>.from(order['member'] as Map))
          : null;
      _selectedCartIndex = null;
      _roundOff = n(order['round_off']);
      _orderDiscountAmount = n(order['order_discount']);
      _usePoints = n(order['use_points']).toInt();
      _pointsAmount = n(order['points_amount']);
      _pointsDeduct = null;
      _remark = '${order['remark'] ?? ''}';
      _hits = [];
    });
    _recalc();
    if (mounted && AppOrientation.isPortraitUi(context)) {
      setState(() => _portraitTab = 1);
    }
    if (mounted) _toast('已取单：${order['no'] ?? order['name'] ?? ''}');
  }

  void _checkout({bool quickCash = false}) async {
    if (_cart.isEmpty) return;
    // v1.9.2：未开班不允许收款。后端班次是按交班时的 paid_at 窗口回填 shift_id，
    // 未开班收的单永远归不进任何班次，交班统计和日结会直接漏钱。
    // v2.3.0 D1：0 元赠送出库同样受开班约束，统一在此拦截。
    if (_shiftNo == null || _shiftNo!.isEmpty) {
      _toast('当前未开班，收款会漏统计，请先开班');
      _shiftDialog();
      return;
    }
    // v2.3.0 D2/D3：0 元单走独立赠送出库链路（payments=[]，禁离线单，paid_ok 判成功）
    if (_payable <= 0.005) {
      await _giftCheckout();
      return;
    }
    final topSafe = MediaQuery.viewPaddingOf(context).top;
    final bottomSafe = MediaQuery.viewPaddingOf(context).bottom;
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.transparent,
        elevation: 0,
        insetPadding: EdgeInsets.fromLTRB(16, topSafe + 16, 16, bottomSafe + 16),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
        child: CheckoutPage(
          cart: _cart,
          member: _member,
          payable: _payable,
          payMethods: _payMethods,
          discountAmount: _orderDiscountAmount,
          roundOff: _roundOff,
          usePoints: _usePoints,
          remark: _remark,
          quickCash: quickCash,
        ),
      ),
    );
    if (result == null || !mounted) return;
    if (result['ok'] == true) {
      await _onCheckoutSuccess();
    }
  }

  /// 0 元赠送 / 0 元出库确认弹窗。重试复用同一 localOrderNo 保证幂等。
  Future<void> _giftCheckout() async {
    if (_cart.isEmpty || _payable > 0.005) return;
    final localNo = 'POS-${DateTime.now().millisecondsSinceEpoch}-${Random().nextInt(1000)}';
    final result = await showDialog<Map<String, dynamic>>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => GiftCheckoutDialog(
        cart: _cart,
        member: _member,
        localOrderNo: localNo,
        discountAmount: _orderDiscountAmount,
        roundOff: _roundOff,
        usePoints: _usePoints,
        remark: _remark,
      ),
    );
    if (!mounted || result == null) return;
    if (result['hold'] == true) {
      await _holdOrder();
      return;
    }
    if (result['ok'] == true) {
      if (AppOrientation.isPortraitUi(context)) {
        setState(() => _portraitTab = 0);
      }
      await _onCheckoutSuccess();
    }
  }

  /// 正常收款 / 0 元出库成功后的统一刷新链路。
  Future<void> _onCheckoutSuccess() async {
    if (!mounted) return;
    _clearCart();
    await _loadMeta();
    await _refreshOfflineCount();
    await _syncOffline();
  }

  /// 快捷支付：现金快捷收款，实收=应收、不找零（走结算弹窗但跳过找零流程）。
  void _quickCheckout() {
    if (_cart.isEmpty) return;
    _checkout(quickCash: true);
  }

  // 顶部图标功能：订单/设置/同步/退出
  void _openOrders() async {
    final resumed = await Navigator.push<Map<String, dynamic>>(
        context, MaterialPageRoute(builder: (_) => const OrdersPage()));
    if (resumed != null && mounted) await restoreHeld(resumed);
  }

  void _openSettings() async {
    if (!_require('settings', '收银设置')) return;
    await Navigator.push(context, MaterialPageRoute(builder: (_) => SettingsPage(onLogout: widget.onLogout)));
    await _loadPermsAndConfig();
  }

  /// 开班 / 交班：对接 /api/pos/shift/*，单数与营业额由服务端重算
  void _shiftDialog() async {
    if (!_require('shift_report', '交班对账')) return;
    dynamic current;
    try {
      current = await Api.shiftCurrent();
    } on ApiException catch (e) {
      _toast(e.message);
      return;
    }
    if (!mounted) return;
    final hasShift = current is Map;
    final beginCtrl = TextEditingController(text: '0.00');
    final actualCtrl = TextEditingController(text: '0.00');
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        title: Text(hasShift ? '交班对账' : '开班', style: const TextStyle(fontSize: 18)),
        content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (hasShift) ...[
            Text('班次：${current['shift_no']}', style: const TextStyle(fontSize: 14)),
            Text('开班时间：${current['open_time']}', style: const TextStyle(fontSize: 13, color: Colors.black54)),
            Text('开班备用金：¥${_num(current['begin_cash']).toStringAsFixed(2)}',
                style: const TextStyle(fontSize: 13, color: Colors.black54)),
            const Divider(),
            TextField(controller: actualCtrl, autofocus: true,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(labelText: '实缴现金', prefixText: '¥', border: OutlineInputBorder())),
            const SizedBox(height: 8),
            const Text('交班后服务端按班次区间重算单数与营业额',
                style: TextStyle(fontSize: 12, color: Colors.grey)),
          ] else ...[
            const Text('当前没有进行中的班次，请先开班',
                style: TextStyle(fontSize: 14, color: Colors.black54)),
            const SizedBox(height: 10),
            TextField(controller: beginCtrl, autofocus: true,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: const InputDecoration(labelText: '开班备用金', prefixText: '¥', border: OutlineInputBorder())),
          ],
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: _primary, foregroundColor: Colors.white),
            onPressed: () async {
              try {
                if (hasShift) {
                  final r = await Api.shiftClose(
                    actualCash: double.tryParse(actualCtrl.text.trim()) ?? 0,
                    remark: '安卓收银台交班',
                  );
                  if (!mounted) return;
                  Navigator.pop(ctx);
                  setState(() => _shiftNo = null);
                  final m = r is Map ? r : <String, dynamic>{};
                  showDialog(context: context, builder: (_) => AlertDialog(
                    title: const Text('交班完成'),
                    content: Column(mainAxisSize: MainAxisSize.min, children: [
                      Text('班次：${m['shift_no'] ?? ''}'),
                      Text('单数：${m['order_count'] ?? 0} 单'),
                      Text('营业额：¥${_num(m['total_amount']).toStringAsFixed(2)}'),
                      Text('实缴现金：¥${_num(m['actual_cash']).toStringAsFixed(2)}'),
                    ]),
                    actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('知道了'))],
                  ));
                } else {
                  final r = await Api.shiftOpen(beginCash: double.tryParse(beginCtrl.text.trim()) ?? 0);
                  if (!mounted) return;
                  Navigator.pop(ctx);
                  setState(() => _shiftNo = r is Map ? '${r['shift_no'] ?? ''}' : null);
                  _toast('已开班：$_shiftNo');
                }
              } on ApiException catch (e) {
                _toast(e.message);
              }
            },
            child: Text(hasShift ? '确认交班' : '确认开班'),
          ),
        ],
      ),
    );
  }

  /// 修改登录密码：PUT /api/auth/password
  void _changePasswordDialog() {
    final oldCtrl = TextEditingController();
    final newCtrl = TextEditingController();
    final reCtrl = TextEditingController();
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('修改密码'),
        content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: oldCtrl, obscureText: true,
              decoration: const InputDecoration(labelText: '原密码', border: OutlineInputBorder())),
          const SizedBox(height: 10),
          TextField(controller: newCtrl, obscureText: true,
              decoration: const InputDecoration(labelText: '新密码', border: OutlineInputBorder())),
          const SizedBox(height: 10),
          TextField(controller: reCtrl, obscureText: true,
              decoration: const InputDecoration(labelText: '确认新密码', border: OutlineInputBorder())),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: _primary, foregroundColor: Colors.white),
            onPressed: () async {
              final o = oldCtrl.text.trim();
              final n = newCtrl.text.trim();
              if (o.isEmpty || n.isEmpty) { _toast('请填写原密码和新密码'); return; }
              if (n != reCtrl.text.trim()) { _toast('两次输入的新密码不一致'); return; }
              try {
                await Api.changePassword(o, n);
                if (!mounted) return;
                Navigator.pop(ctx);
                _toast('密码修改成功，请牢记新密码');
              } on ApiException catch (e) {
                _toast(e.message);
              }
            },
            child: const Text('保存'),
          ),
        ],
      ),
    );
  }

  void _openCashierPage() {
    // 顶部九宫格图标：占位为收银台信息
    _toast('收银台 · ${AppConfig.storeName ?? "未选择门店"}');
  }

  void _clearCartConfirm() {
    if (_cart.isEmpty) return;
    if (!_require('cart_clear', '清空购物车')) return;
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('清空购物车'),
        content: const Text('确定要清空当前购物车吗？'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            Navigator.pop(ctx);
            _logAction('clear_cart', amount: _payable);
            _clearCart();
          }, child: const Text('确定', style: TextStyle(color: _amount, fontWeight: FontWeight.bold))),
        ],
      ),
    );
  }


  @override
  Widget build(BuildContext context) {
    var list = _keyword.isEmpty
        ? _products
        : _products.where((p) =>
            p.name.contains(_keyword) ||
            p.barCode.contains(_keyword) ||
            p.skuCode.contains(_keyword) ||
            p.pyCode.toUpperCase().contains(_keyword.toUpperCase())).toList();
    // v2.2.0：按后台分类名精确筛选；不再因结果为空而静默退回全部商品
    if (_selectedCategory != _allCategory) {
      final cat = _selectedCategory;
      list = list.where((p) => p.categoryName.trim() == cat).toList();
    }

    final portrait = AppOrientation.isPortraitUi(context);
    // v2.3.0：透明状态栏 + 浅色图标；顶栏背景主动延伸进状态栏，由 viewPadding.top 下移内容
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: const SystemUiOverlayStyle(
        statusBarColor: Colors.transparent,
        systemStatusBarContrastEnforced: false,
        statusBarIconBrightness: Brightness.light,
        systemNavigationBarColor: Color(0xFFFFFFFF),
        systemNavigationBarIconBrightness: Brightness.dark,
      ),
      child: Scaffold(
        backgroundColor: _tileBg,
        body: portrait ? _buildPortraitBody(list) : _buildLandscapeBody(list),
      ),
    );
  }

  // ---------- 横屏收款机布局（v1.9.9 原样保留；v2.1.0 兼容手机横屏 600~900 宽） ----------
  Widget _buildLandscapeBody(List<Product> list) {
    final compact = MediaQuery.of(context).size.width < 900;
    return Column(children: [
      _buildTopBar(),
      _buildSubBar(),
      Expanded(child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        // 左：购物车（弹性，约 24-26%）
        SizedBox(width: _cartWidth(), child: _buildCartPanel()),
        // 中：竖排功能列
        SizedBox(width: compact ? 68 : 80, child: _buildActionRail()),
        // 右：商品区（分类条 + 宫格）
        Expanded(child: Column(children: [
          _buildCategoryStrip(),
          if (_hits.isNotEmpty) _buildPromoStrip(),
          Expanded(child: _loading
              ? const Center(child: CircularProgressIndicator())
              : _buildProductGrid(list)),
        ])),
      ])),
      _buildBottomBar(),
    ]);
  }

  // ---------- v2.0.0 竖屏手机布局 ----------
  Widget _buildPortraitBody(List<Product> list) {
    return Column(children: [
      _buildPortraitTopBar(),
      _portraitEntryBar(),
      _buildPortraitSearchBar(),
      _buildPortraitTabs(),
      Expanded(child: _portraitTab == 0
          ? Column(children: [
              _buildCategoryStrip(portrait: true),
              if (_hits.isNotEmpty) _buildPromoStrip(),
              Expanded(child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _buildProductGrid(list, portrait: true)),
            ])
          : _buildPortraitCart()),
      _buildPortraitBottomBar(),
    ]);
  }

  Widget _buildPortraitTopBar() {
    final realName = '${AppConfig.user?['realName'] ?? AppConfig.user?['username'] ?? ''}';
    final noShift = _shiftNo == null || _shiftNo!.isEmpty;
    // v2.3.0：运行时取 viewPadding.top（禁止写死 24/40dp），深青绿延伸进状态栏，
    // 与下方 52dp 搜索条同色无缝整块，标题与图标完全落在状态栏下方。
    final topSafe = MediaQuery.viewPaddingOf(context).top;
    return Container(
      height: topSafe + 54,
      color: _chrome,
      padding: EdgeInsets.fromLTRB(8, topSafe, 8, 0),
      child: Row(children: [
        // v2.4.2：竖屏顶栏同样使用 mili 字标（白字版），替代原店铺图标
        const BrandLogo(onDark: true, height: 23),
        const SizedBox(width: 8),
        Expanded(child: Column(mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('零售收银台', style: TextStyle(color: Colors.white, fontSize: 16, fontWeight: FontWeight.bold)),
          const SizedBox(height: 1),
          Row(children: [
            Flexible(child: Text('${AppConfig.storeName ?? '未选择门店'} · $realName',
                style: const TextStyle(color: Colors.white70, fontSize: 11),
                maxLines: 1, overflow: TextOverflow.ellipsis)),
            const SizedBox(width: 6),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
              decoration: BoxDecoration(
                color: noShift ? const Color(0xFFFFCDD2) : Colors.white.withOpacity(0.18),
                borderRadius: BorderRadius.circular(4),
              ),
              child: Text(noShift ? '未开班' : '已开班',
                  style: TextStyle(fontSize: 10, fontWeight: FontWeight.w600,
                      color: noShift ? const Color(0xFFB71C1C) : Colors.white)),
            ),
          ]),
        ])),
        const SizedBox(width: 4),
        _buildSyncIcon(),
        const SizedBox(width: 4),
        // v2.1.0 横竖屏切换（点击切换，长按恢复跟随系统）
        _topBarIcon(Icons.screen_rotation, '切换横竖屏（长按恢复自动旋转）',
            _toggleOrientation, onLongPress: _resetOrientationAuto),
        const SizedBox(width: 4),
        Material(
          color: Colors.white.withOpacity(0.12),
          borderRadius: BorderRadius.circular(10),
          child: InkWell(
            borderRadius: BorderRadius.circular(10),
            onTap: _functionCenter,
            child: const SizedBox(width: 44, height: 44,
                child: Icon(Icons.apps, color: Colors.white, size: 22)),
          ),
        ),
      ]),
    );
  }

  /// v2.5.0：竖屏顶部双录入条——左「营业员录入」、右「会员录入」，
  /// 替代原搜索框右侧单独会员按钮，两栏等宽、省高度且与竞品录入顺序一致。
  Widget _portraitEntryBar() {
    final realName = '${AppConfig.user?['realName'] ?? AppConfig.user?['username'] ?? ''}';
    return Container(
      height: 44,
      decoration: const BoxDecoration(
        color: _cardWhite,
        border: Border(bottom: BorderSide(color: _line)),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 8),
      child: Row(children: [
        Expanded(child: _portraitEntryChip(
          icon: Icons.badge_outlined,
          title: '营业员录入',
          value: realName,
          onTap: _cashierDialog,
        )),
        Container(width: 1, height: 24, color: _line),
        const SizedBox(width: 8),
        Expanded(child: _portraitEntryChip(
          icon: Icons.card_membership,
          title: '会员录入',
          value: _member?.name ?? '',
          active: _member != null,
          onTap: _memberInput,
        )),
      ]),
    );
  }

  Widget _portraitEntryChip({
    required IconData icon,
    required String title,
    required String value,
    required VoidCallback onTap,
    bool active = false,
  }) {
    return Semantics(
      button: true,
      label: value.isEmpty ? title : '$title：$value',
      child: Material(
        color: active ? _selectedBg : Colors.transparent,
        borderRadius: BorderRadius.circular(8),
        child: InkWell(
          borderRadius: BorderRadius.circular(8),
          highlightColor: _pressedBg,
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
            child: Row(children: [
              Icon(icon, size: 20, color: _primary),
              const SizedBox(width: 6),
              Expanded(child: Row(children: [
                Text(title, style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: _textMain)),
                if (value.isNotEmpty) ...[
                  const SizedBox(width: 6),
                  Flexible(child: Text(value,
                      style: const TextStyle(fontSize: 12, color: _textAux),
                      maxLines: 1, overflow: TextOverflow.ellipsis)),
                ],
              ])),
              const Icon(Icons.chevron_right, size: 16, color: _textWeak),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _buildPortraitSearchBar() {
    return Container(
      height: 52,
      color: _chrome,
      padding: const EdgeInsets.fromLTRB(8, 0, 8, 8),
      child: Row(children: [
        Expanded(child: SizedBox(height: 44, child: TextField(
          controller: _scanCtrl,
          decoration: InputDecoration(
            hintText: '条码 / 名称 / 简码',
            hintStyle: const TextStyle(fontSize: 13.5, color: Color(0xFF8A9A96)),
            prefixIcon: const Icon(Icons.search, color: _primary, size: 20),
            // v2.4.5 扫一扫图标内嵌在搜索框右侧（不再单独占按钮），点击调摄像头扫条码
            suffixIcon: IconButton(
              icon: ScanIcon(size: 20, color: _primary),
              tooltip: '扫一扫（摄像头扫码）',
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(minWidth: 40, minHeight: 40),
              onPressed: _openCameraScan,
            ),
            suffixIconConstraints: const BoxConstraints(minWidth: 40, minHeight: 40),
            filled: true, fillColor: Colors.white,
            contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: BorderSide.none),
          ),
          onSubmitted: _onScanSubmit,
          onChanged: (v) => setState(() => _keyword = v.trim()),
        ))),
      ]),
    );
  }

  Widget _buildPortraitTabs() {
    final cartCount = _cart.length;
    return Container(
      height: 46,
      decoration: const BoxDecoration(
        color: _cardWhite,
        border: Border(bottom: BorderSide(color: _line)),
      ),
      child: Row(children: [
        Expanded(child: InkWell(
          onTap: () => setState(() => _portraitTab = 0),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            Text('商品选购', style: TextStyle(fontSize: 15,
                fontWeight: _portraitTab == 0 ? FontWeight.bold : FontWeight.normal,
                color: _portraitTab == 0 ? _primary : _textAux)),
            const SizedBox(height: 3),
            Container(height: 3, width: 48,
                decoration: BoxDecoration(color: _portraitTab == 0 ? _primary : Colors.transparent,
                    borderRadius: BorderRadius.circular(2))),
          ]),
        )),
        Expanded(child: InkWell(
          onTap: () => setState(() => _portraitTab = 1),
          child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            Row(mainAxisSize: MainAxisSize.min, children: [
              Text('购物车', style: TextStyle(fontSize: 15,
                  fontWeight: _portraitTab == 1 ? FontWeight.bold : FontWeight.normal,
                  color: _portraitTab == 1 ? _primary : _textAux)),
              const SizedBox(width: 5),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                decoration: BoxDecoration(
                  color: cartCount > 0 ? _amount : _disabledBg,
                  borderRadius: BorderRadius.circular(9),
                ),
                child: Text('$cartCount', style: const TextStyle(fontSize: 11,
                    fontWeight: FontWeight.bold, color: Colors.white)),
              ),
            ]),
            const SizedBox(height: 3),
            Container(height: 3, width: 48,
                decoration: BoxDecoration(color: _portraitTab == 1 ? _primary : Colors.transparent,
                    borderRadius: BorderRadius.circular(2))),
          ]),
        )),
      ]),
    );
  }

  /// v2.5.0：参考竞品「四键跟随商品」购物车。
  /// Flexible + SingleChildScrollView：商品少时四键紧贴最后一行；商品铺满屏幕时
  /// 列表在上方上下滑动、四键始终吸在商品区最下方；点选/新录入商品自动滚到可见区。
  Widget _buildPortraitCart() {
    return Column(children: [
      Flexible(
        child: _cart.isEmpty
            // v2.4.0 极简空态：只有购物车图标 + 一行「请扫码加入购物车」，
            // 不再放按钮和说明文字；空车取单入口仍在功能中心
            ? const CartEmptyView()
            : SingleChildScrollView(
                controller: _cartScrollCtrl,
                child: Column(children: [
                  const SizedBox(height: 4),
                  for (int i = 0; i < _cart.length; i++) ...[
                    if (i > 0) const Divider(height: 1, indent: 8, endIndent: 8),
                    _portraitCartRow(i, _cart[i]),
                  ],
                  const SizedBox(height: 4),
                ]),
              ),
      ),
      if (_cart.isNotEmpty) _buildPortraitFollowBar(),
      // 汇总条（44dp，金额 22dp 700；0 元用 #00796B 不显红）
      if (_cart.isNotEmpty) _buildPortraitSummaryBar(),
    ]);
  }

  Widget _buildPortraitSummaryBar() {
    return Semantics(
      label: '应收金额 ¥${_payable.toStringAsFixed(2)}${_payable <= 0.005 ? "，无需收款" : ""}',
      child: Container(
        height: 44,
        color: const Color(0xFFF0F5F3),
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(children: [
          Text('件数 ${_qtyText(_cart.fold<double>(0, (s, c) => s + c.qty))}',
              style: const TextStyle(fontSize: 12, color: _textAux)),
          const SizedBox(width: 8),
          Text('优惠 ${(_promoDiscount + _orderDiscountAmount + _pointsAmount + _roundOff).toStringAsFixed(2)}',
              style: const TextStyle(fontSize: 12, color: _textAux)),
          const Spacer(),
          if (_remark.isNotEmpty) ...[
            const Icon(Icons.note, size: 13, color: _textAux),
            const SizedBox(width: 6),
          ],
          Text('¥${_payable.toStringAsFixed(2)}',
              style: TextStyle(
                  fontSize: 22,
                  color: _payable <= 0.005 ? _cta : _amount,
                  fontWeight: FontWeight.bold,
                  fontFeatures: const [FontFeature.tabularFigures()])),
        ]),
      ),
    );
  }

  /// 竖屏四键跟随操作条：赠送 / 改价·打折 / 数量 / 删除。
  /// 仅在录入商品后出现，始终位于商品列表正下方（超屏吸底）。
  Widget _buildPortraitFollowBar() {
    final narrow = MediaQuery.of(context).size.width <= 400;
    final gap = narrow ? 5.0 : 7.0;
    final hasSel = _selectedCartIndex != null && _selectedCartIndex! < _cart.length;
    final isGift = hasSel && _cart[_selectedCartIndex!].isGift;
    return Semantics(
      label: '商品操作栏：赠送、改价打折、数量、删除',
      child: Container(
        decoration: const BoxDecoration(color: _tileBg, border: Border(top: BorderSide(color: _line))),
        padding: const EdgeInsets.fromLTRB(8, 8, 8, 6),
        child: Row(children: [
          Expanded(child: _followToolButton(
            isGift ? '取消赠送' : '赠送', Icons.card_giftcard,
            () => _selectedIndex((i) => _giftLine(i)),
            enabled: hasSel && _can('gift'),
            disabledReason: hasSel ? '当前账号无赠品权限' : '请先点选一行商品',
            active: isGift,
          )),
          SizedBox(width: gap),
          Expanded(child: _followToolButton(
            '改价/打折', Icons.edit_note,
            () => _selectedIndex((i) => _priceDiscountDialog(i)),
            enabled: hasSel && (_can('price_change') || _can('discount_item') || _can('discount')),
            disabledReason: hasSel ? '当前账号无改价/折扣权限' : '请先点选一行商品',
          )),
          SizedBox(width: gap),
          Expanded(child: _followToolButton(
            '数量', Icons.numbers,
            () => _selectedIndex((i) => _qtyDialog(i)),
            enabled: hasSel && _can('qty_change'),
            disabledReason: hasSel ? '当前账号无改数量权限' : '请先点选一行商品',
          )),
          SizedBox(width: gap),
          Expanded(child: _followToolButton(
            '删除', Icons.delete_outline, () => _selectedIndex((i) => _removeLine(i)),
            enabled: hasSel && _can('remove_item'),
            disabledReason: hasSel ? '当前账号无删除权限' : '请先点选一行商品',
          )),
        ]),
      ),
    );
  }

  Widget _followToolButton(
    String label,
    IconData icon,
    VoidCallback onTap, {
    bool enabled = true,
    bool active = false,
    String? disabledReason,
  }) {
    final fg = active ? const Color(0xFF8D6E00) : _chrome;
    return Semantics(
      button: true,
      enabled: enabled,
      label: enabled ? label : '$label（${disabledReason ?? '当前不可用'}）',
      child: Tooltip(
        message: enabled ? label : (disabledReason ?? '当前不可用'),
        child: Opacity(
          opacity: enabled ? 1.0 : 0.4,
          child: Material(
            color: active ? const Color(0xFFFFF3CD) : _selectedBg,
            borderRadius: BorderRadius.circular(10),
            child: InkWell(
              borderRadius: BorderRadius.circular(10),
              highlightColor: _pressedBg,
              onTap: enabled ? onTap : () => _toast(disabledReason ?? '当前不可用'),
              child: Container(
                height: 48,
                alignment: Alignment.center,
                child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                  Icon(icon, size: 18, color: enabled ? fg : _textAux),
                  const SizedBox(height: 2),
                  Text(label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontSize: 11.5, fontWeight: FontWeight.w600,
                          color: enabled ? fg : _textAux)),
                ]),
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// v2.3.0：底部结算条按 `_portraitTab × _cart.isEmpty × _payable` 渲染。
  /// Tab0 仅「去购物车」描边按钮（点击只切 Tab，绝不弹收款窗）；Tab1 才出现结算入口。
  Widget _buildPortraitBottomBar() {
    final isTab0 = _portraitTab == 0;
    final empty = _cart.isEmpty;
    final zero = !empty && _payable <= 0.005;
    final allGift = _cart.isNotEmpty && _cart.every((c) => c.isGift);
    final mainLabel = isTab0
        ? '去购物车'
        : (empty ? '结算' : (zero ? (allGift ? '确认赠送' : '确认 0 元出库') : '结算'));
    final a11y = isTab0
        ? '去购物车，共${_cart.length}行商品'
        : (empty ? '结算，购物车为空'
            : (zero ? '$mainLabel，无需收款' : '结算，应收¥${_payable.toStringAsFixed(2)}'));
    return Container(
      height: 68,
      decoration: const BoxDecoration(color: _cardWhite, border: Border(top: BorderSide(color: _line))),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
      child: Row(children: [
        Expanded(child: Semantics(
          label: '${zero || empty ? "应收金额" : "赠送出库 · 应收"} ¥${_payable.toStringAsFixed(2)}'
              '${zero ? "，无需收款" : ""}',
          child: Column(mainAxisAlignment: MainAxisAlignment.center,
              crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(zero ? '赠送出库 · 应收' : '应收金额',
                style: const TextStyle(fontSize: 11, color: _textAux)),
            Text('¥${_payable.toStringAsFixed(2)}',
                style: TextStyle(
                    fontSize: 22,
                    color: zero ? _cta : _amount,
                    fontWeight: FontWeight.bold,
                    fontFeatures: const [FontFeature.tabularFigures()])),
          ]),
        )),
        const SizedBox(width: 6),
        if (!isTab0 && !empty && !zero) ...[
          Semantics(
            button: true,
            label: '快捷支付，现金实收等于应收',
            child: SizedBox(
              width: 78,
              height: 48,
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: _chrome,
                  side: const BorderSide(color: _chrome, width: 1.5),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                ),
                onPressed: _quickCheckout,
                child: const Text('快捷支付',
                    style: TextStyle(fontSize: 13, fontWeight: FontWeight.bold)),
              ),
            ),
          ),
          const SizedBox(width: 6),
        ],
        Semantics(
          button: true,
          enabled: !empty,
          label: a11y,
          child: Tooltip(
            message: empty ? '请先添加商品' : a11y,
            child: SizedBox(
              width: isTab0 ? 120 : 108,
              height: 48,
              child: isTab0
                  ? OutlinedButton(
                      style: OutlinedButton.styleFrom(
                        foregroundColor: _chrome,
                        disabledForegroundColor: _textWeak,
                        side: const BorderSide(color: _chrome, width: 1.5),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                        padding: const EdgeInsets.symmetric(horizontal: 8),
                      ),
                      // 唯一行为：切到 Tab1，不做任何业务校验或弹窗
                      onPressed: empty ? null : () => setState(() => _portraitTab = 1),
                      child: const Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                        Text('去购物车',
                            style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                        SizedBox(width: 2),
                        Icon(Icons.chevron_right, size: 18),
                      ]),
                    )
                  : ElevatedButton(
                      style: ButtonStyle(
                        backgroundColor: WidgetStateProperty.resolveWith((states) {
                          if (states.contains(WidgetState.disabled)) return _disabledBg;
                          if (states.contains(WidgetState.pressed)) return _ctaPressed;
                          return zero ? _chrome : _cta;
                        }),
                        foregroundColor: WidgetStateProperty.resolveWith((states) =>
                            states.contains(WidgetState.disabled) ? _textWeak : Colors.white),
                        elevation: WidgetStateProperty.all(1),
                        shape: WidgetStateProperty.all(
                            RoundedRectangleBorder(borderRadius: BorderRadius.circular(10))),
                        padding: WidgetStateProperty.all(const EdgeInsets.symmetric(horizontal: 4)),
                      ),
                      onPressed: empty ? null : _checkout,
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(mainLabel,
                            maxLines: 1,
                            style: TextStyle(
                                fontSize: mainLabel.length > 4 ? 15 : 18,
                                fontWeight: FontWeight.bold,
                                color: empty ? _textWeak : Colors.white)),
                      ),
                    ),
            ),
          ),
        ),
      ]),
    );
  }

  double _cartWidth() {
    final w = MediaQuery.of(context).size.width;
    // 手机横屏（宽 < 900）压缩购物车宽度，给商品区留出足够空间
    if (w < 900) return (w * 0.42).clamp(260.0, 300.0);
    if (w < 1200) return 300;
    return (w * 0.24).clamp(300.0, 360.0);
  }

  // ---------- 顶栏：门店/收银员 + 搜索 + 同步图标 + 时钟（v1.1；v2.1.0 加相机扫码、横竖屏切换与窄横屏适配） ----------
  Widget _buildTopBar() {
    final realName = '${AppConfig.user?['realName'] ?? AppConfig.user?['username'] ?? ''}';
    final account = '${AppConfig.user?['username'] ?? ''}';
    final w = MediaQuery.of(context).size.width;
    // 手机横屏空间紧：收窄左侧店名区、隐藏商品同步按钮（功能中心仍可进入）、时钟只留时间
    final compact = w < 900;
    final topSafe = MediaQuery.viewPaddingOf(context).top;
    return Container(
      height: topSafe + (compact ? 60 : 64),
      color: _chrome,
      padding: EdgeInsets.fromLTRB(12, topSafe, 12, 0),
      child: Row(children: [
        SizedBox(width: compact ? 200 : 280, child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(children: [
              // v2.4.2：新 mili 品牌字标（深色顶栏用白字版，自适应背景）。
              // 去掉店铺图标，给字标和标题让出空间，左区更干净。
              BrandLogo(onDark: true, height: compact ? 27 : 31),
              const SizedBox(width: 9),
              Container(width: 1, height: compact ? 16 : 18, color: Colors.white24),
              const SizedBox(width: 9),
              Text('零售收银台',
                  style: TextStyle(color: Colors.white, fontSize: compact ? 18 : 20, fontWeight: FontWeight.bold)),
            ]),
            const SizedBox(height: 2),
            Row(children: [
              Flexible(child: Text('${AppConfig.storeName ?? '未选择门店'}  |  $realName$account',
                  style: TextStyle(color: Colors.white70, fontSize: compact ? 12 : 13),
                  maxLines: 1, overflow: TextOverflow.ellipsis)),
              const SizedBox(width: 8),
              // 班次状态：未开班标红（v1.9.2）。收银员一眼能看出能不能收款
              Tooltip(
                message: (_shiftNo == null || _shiftNo!.isEmpty) ? '当前未开班' : '当前班次：$_shiftNo',
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1),
                  decoration: BoxDecoration(
                    color: (_shiftNo == null || _shiftNo!.isEmpty)
                        ? const Color(0xFFFFCDD2)
                        : Colors.white.withOpacity(0.18),
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: Text(
                    (_shiftNo == null || _shiftNo!.isEmpty)
                        ? '未开班'
                        : '班次 ${_shiftNo!.length > 6 ? _shiftNo!.substring(_shiftNo!.length - 6) : _shiftNo}',
                    style: TextStyle(
                      fontSize: 11,
                      height: 1.2,
                      fontWeight: FontWeight.w600,
                      color: (_shiftNo == null || _shiftNo!.isEmpty)
                          ? const Color(0xFFB71C1C)
                          : Colors.white,
                    ),
                  ),
                ),
              ),
            ]),
          ],
        )),
        SizedBox(width: compact ? 8 : 10),
        // 中间：扫码/搜索框
        Expanded(child: SizedBox(height: 44, child: TextField(
          controller: _scanCtrl,
          decoration: InputDecoration(
            hintText: compact ? '条码/简码' : '商品条码 / 拼音简码',
            hintStyle: TextStyle(fontSize: compact ? 13 : 14, color: const Color(0xFF8A9A96)),
            prefixIcon: const Icon(Icons.search, color: _primary, size: 20),
            // v2.4.5 扫一扫图标内嵌在搜索框右侧（不再单独占按钮），点击调摄像头扫条码
            suffixIcon: IconButton(
              icon: ScanIcon(size: 20, color: _primary),
              tooltip: '扫一扫（摄像头扫码）',
              padding: EdgeInsets.zero,
              constraints: const BoxConstraints(minWidth: 40, minHeight: 40),
              onPressed: _openCameraScan,
            ),
            suffixIconConstraints: const BoxConstraints(minWidth: 40, minHeight: 40),
            filled: true, fillColor: Colors.white,
            contentPadding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
            border: OutlineInputBorder(borderRadius: BorderRadius.circular(10), borderSide: BorderSide.none),
          ),
          onSubmitted: _onScanSubmit,
          onChanged: (v) => setState(() => _keyword = v.trim()),
        ))),
        SizedBox(width: compact ? 6 : 10),
        // 右侧：离线单上传（带待传角标）+ 商品同步 + 横竖屏切换 + 时钟
        _buildSyncIcon(),
        if (!compact) ...[
          const SizedBox(width: 8),
          _buildProductSyncIcon(),
        ],
        SizedBox(width: compact ? 6 : 10),
        _topBarIcon(Icons.screen_rotation, '切换横竖屏（长按恢复自动旋转）',
            _toggleOrientation, onLongPress: _resetOrientationAuto),
        SizedBox(width: compact ? 6 : 10),
        _ClockWidget(showDate: !compact),
      ]),
    );
  }

  /// 右上角云上传按钮：上传断网离线单（有未传单据时显示红色角标）
  Widget _buildSyncIcon() {
    return Material(
      color: _offlineCount > 0 ? const Color(0xFFD32F2F) : Colors.white.withOpacity(0.12),
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: _offlineCount > 0 ? _syncOffline : () {
          _toast('暂无待上传的离线单');
          _openOrders();
        },
        child: Stack(alignment: Alignment.center, children: [
          const SizedBox(width: 44, height: 44,
              child: Icon(Icons.cloud_upload, color: Colors.white, size: 24)),
          if (_offlineCount > 0)
            Positioned(right: 1, top: 1,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(8)),
                child: Text('$_offlineCount',
                    style: const TextStyle(fontSize: 10, fontWeight: FontWeight.bold,
                        color: Color(0xFFD32F2F))),
              )),
        ]),
      ),
    );
  }

  /// 商品条码同步入口（原右上角图标功能保留）
  Widget _buildProductSyncIcon() {
    return Material(
      color: Colors.white.withOpacity(0.12),
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: _openSyncPage,
        child: const SizedBox(
          width: 44,
          height: 44,
          child: Icon(Icons.sync, color: Colors.white, size: 22),
        ),
      ),
    );
  }

  // ---------- 第二行：营业员 / 选会员（白底圆角 chip） ----------
  Widget _buildSubBar() {
    final realName = '${AppConfig.user?['realName'] ?? AppConfig.user?['username'] ?? ''}';
    return Container(
      height: 44,
      decoration: const BoxDecoration(color: _tileBg, border: Border(bottom: BorderSide(color: _line))),
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Row(children: [
        _subChip(
          icon: Icons.person_outline,
          label: '营业员：$realName',
          onTap: _cashierDialog,
        ),
        const SizedBox(width: 10),
        _subChip(
          icon: Icons.card_membership,
          label: _member == null ? '选会员' : '会员:${_member!.name}',
          active: _member != null,
          onTap: _memberInput,
        ),
        const Spacer(),
        Text('今日 ${_today['orders'] ?? 0} 单  ¥${_num(_today['amount']).toStringAsFixed(2)}',
            style: const TextStyle(fontSize: 14, color: _primary, fontWeight: FontWeight.bold)),
      ]),
    );
  }

  Widget _subChip({
    required IconData icon,
    required String label,
    required VoidCallback onTap,
    bool active = false,
  }) {
    return Material(
      color: active ? _selectedBg : _cardWhite,
      borderRadius: BorderRadius.circular(8),
      child: InkWell(
        borderRadius: BorderRadius.circular(8),
        highlightColor: _pressedBg,
        onTap: onTap,
        child: Container(
          height: 30,
          padding: const EdgeInsets.symmetric(horizontal: 10),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: active ? _primary : _line),
          ),
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 18, color: _primary),
            const SizedBox(width: 4),
            Text(label,
                style: const TextStyle(fontSize: 14, color: _textMain, fontWeight: FontWeight.w500)),
            const SizedBox(width: 2),
            const Icon(Icons.chevron_right, size: 16, color: _textAux),
          ]),
        ),
      ),
    );
  }

  // ---------- 商品区顶部二级分类条（选中：青绿字 + 3px 青绿条 + 浅青底块） ----------
  Widget _buildCategoryStrip({bool portrait = false}) {
    return Container(
      height: 44,
      alignment: Alignment.centerLeft,
      padding: EdgeInsets.symmetric(horizontal: portrait ? 6 : 12),
      decoration: const BoxDecoration(color: _cardWhite, border: Border(bottom: BorderSide(color: _line))),
      child: Row(children: [
        if (!portrait) ...[
          const Text('全部子分类', style: TextStyle(fontSize: 14, color: _primary, fontWeight: FontWeight.bold)),
          const SizedBox(width: 12),
          Text(_selectedCategory == _allCategory ? '' : '$_selectedCategory ${_categoryCount(_selectedCategory)}件',
              style: const TextStyle(fontSize: 13, color: _textAux)),
          const SizedBox(width: 12),
        ],
        Expanded(child: ListView.separated(
          scrollDirection: Axis.horizontal,
          itemCount: _categories.length,
          separatorBuilder: (_, __) => const SizedBox(width: 6),
          itemBuilder: (ctx, i) {
            final c = _categories[i];
            final selected = c == _selectedCategory;
            final count = _categoryCount(c);
            return InkWell(
              borderRadius: BorderRadius.circular(8),
              onTap: () => setState(() => _selectedCategory = c),
              child: Container(
                height: 44,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: selected ? _selectedBg : Colors.transparent,
                  borderRadius: BorderRadius.circular(8),
                  border: Border(
                    bottom: BorderSide(color: selected ? _primary : Colors.transparent, width: 3),
                  ),
                ),
                child: Row(mainAxisSize: MainAxisSize.min, children: [
                  Text(c, style: TextStyle(fontSize: 14,
                      color: selected ? _primary : _textAux,
                      fontWeight: selected ? FontWeight.bold : FontWeight.normal)),
                  const SizedBox(width: 5),
                  Text('$count', style: TextStyle(fontSize: 11,
                      color: selected ? _primary : _textWeak,
                      fontWeight: selected ? FontWeight.bold : FontWeight.normal)),
                ]),
              ),
            );
          },
        )),
      ]),
    );
  }

  Widget _buildPromoStrip() {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10),
      child: SingleChildScrollView(scrollDirection: Axis.horizontal, child: Row(children: [
        const Icon(Icons.local_offer, color: Colors.red, size: 15),
        const SizedBox(width: 4),
        ..._hits.map((h) => Padding(
          padding: const EdgeInsets.only(right: 10),
          child: Text('${h['name']} -¥${h['discount']}',
              style: const TextStyle(color: Colors.red, fontSize: 12)),
        )),
      ])),
    );
  }

  Widget _buildProductGrid(List<Product> list, {bool portrait = false}) {
    if (list.isEmpty) {
      final filtered = _selectedCategory != _allCategory || _keyword.isNotEmpty;
      final label = _selectedCategory != _allCategory ? _selectedCategory : _keyword;
      return Center(child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        const ProductPlaceholder(width: 104),
        const SizedBox(height: 8),
        Text(filtered ? '「$label」暂无商品' : '暂无商品',
            style: const TextStyle(color: Colors.grey)),
        if (filtered)
          TextButton(onPressed: () => setState(() {
            _selectedCategory = _allCategory;
            _keyword = '';
            _scanCtrl.clear();
          }), child: const Text('查看全部商品'))
        else
          TextButton(onPressed: _loadProducts, child: const Text('重新加载商品')),
      ]));
    }
    return GridView.builder(
      padding: const EdgeInsets.fromLTRB(8, 6, 8, 10),
      gridDelegate: portrait
          ? const SliverGridDelegateWithMaxCrossAxisExtent(
              maxCrossAxisExtent: 220, childAspectRatio: 0.92,
              crossAxisSpacing: 8, mainAxisSpacing: 8)
          : const SliverGridDelegateWithMaxCrossAxisExtent(
              maxCrossAxisExtent: 168, childAspectRatio: 0.86,
              crossAxisSpacing: 10, mainAxisSpacing: 10),
      itemCount: list.length,
      itemBuilder: (ctx, i) {
        final p = list[i];
        final price = _member != null && p.memberPrice > 0 ? p.memberPrice : p.salePrice;
        return InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () => _addToCart(p),
          child: Container(
            decoration: BoxDecoration(
              color: _cardWhite,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: _lineLight),
              boxShadow: [
                BoxShadow(
                  color: Colors.black.withOpacity(0.06),
                  blurRadius: 5,
                  offset: const Offset(0, 2),
                ),
              ],
            ),
            padding: const EdgeInsets.all(8),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              // v2.4.7 有商品图片显示图片；无图/加载失败回退灰色淡化的 mili 字标
              Expanded(child: Center(child: ProductImage(image: p.image))),
              Text(p.name, maxLines: 2, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 16, color: _textMain, fontWeight: FontWeight.w600, height: 1.2)),
              const SizedBox(height: 2),
              Text(p.barCode.isNotEmpty ? p.barCode : p.skuCode,
                  maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12, color: _textAux)),
              const SizedBox(height: 3),
              Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text('¥${price.toStringAsFixed(2)}',
                    style: const TextStyle(fontSize: 18, color: _amount, fontWeight: FontWeight.bold)),
                const SizedBox(width: 4),
                Expanded(child: Text(_specTag(p),
                    textAlign: TextAlign.right,
                    maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 12, color: _textAux))),
              ]),
            ]),
          ),
        );
      },
    );
  }

  String _specTag(Product p) {
    if (p.spec.isNotEmpty) return '/${p.spec}';
    return p.manageType == 2 ? '/斤' : '/瓶';
  }

  // ---------- 中间竖排功能列（三段分组：行操作 / 整单 / 更多） ----------
  Widget _buildActionRail() {
    return Container(
      decoration: const BoxDecoration(color: _tileBg, border: Border(right: BorderSide(color: _line))),
      child: SingleChildScrollView(child: Column(children: [
        _railAction('数量', Icons.numbers, _qtyDialog, enabled: _cart.isNotEmpty && _can('qty_change')),
        _railAction('删除', Icons.delete_outline, () => _selectedIndex((i) => _removeLine(i)),
            enabled: _selectedCartIndex != null && _can('remove_item')),
        _railAction('改价', Icons.edit, () => _selectedIndex((i) => _changePrice(i)),
            enabled: _cart.isNotEmpty && _can('price_change')),
        _railAction('单品折扣', Icons.local_offer, () => _selectedIndex((i) => _discountLine(i)),
            enabled: _cart.isNotEmpty && (_can('discount_item') || _can('discount'))),
        _railAction('赠品', Icons.card_giftcard, _giftLine,
            enabled: _cart.isNotEmpty && _can('gift')),
        const Divider(height: 1, indent: 10, endIndent: 10),
        _railAction(_cart.isEmpty ? '取单' : '挂单',
            _cart.isEmpty ? Icons.playlist_play : Icons.bookmark_border,
            _holdOrResume,
            enabled: _cart.isNotEmpty ? _can('hold') : true),
        _railAction('整单打折', Icons.percent, _wholeOrderDiscount,
            enabled: _cart.isNotEmpty && (_can('discount_order') || _can('discount'))),
        _railAction('抹零', Icons.remove_circle_outline, _roundOffDialog,
            enabled: _cart.isNotEmpty && _can('rounding')),
        _railAction('清空商品', Icons.delete_sweep, _clearCartConfirm,
            enabled: _cart.isNotEmpty && _can('cart_clear'), danger: true),
        const Divider(height: 1, indent: 10, endIndent: 10),
        _railAction('更多▸', Icons.more_horiz, _morePanel),
      ])),
    );
  }

  Widget _railAction(String label, IconData icon, VoidCallback onTap, {bool enabled = true, bool danger = false}) {
    final Color fg = danger ? _amount : _primary;
    return Opacity(
      opacity: enabled ? 1.0 : 0.4,
      child: InkWell(
        onTap: enabled ? onTap : null,
        highlightColor: _pressedBg,
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Container(
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: enabled ? _selectedBg : _disabledBg,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(icon, size: 22, color: enabled ? fg : _textAux),
            ),
            const SizedBox(height: 3),
            Text(label, style: TextStyle(fontSize: 13,
                color: enabled ? _textMain : _textAux, height: 1.1)),
          ]),
        ),
      ),
    );
  }

  // ---------- 购物车 ----------
  Widget _buildCartPanel() {
    return Container(
      decoration: const BoxDecoration(color: _cardWhite, border: Border(right: BorderSide(color: _line))),
      child: Column(children: [
        Expanded(child: _cart.isEmpty
            ? LayoutBuilder(builder: (ctx, box) {
                // 手机横屏商品区矮：空车占位缩小图标与字号，避免纵向溢出
                final tight = box.maxHeight < 190;
                return CartEmptyView(compact: tight);
              })
            : ListView.separated(
                padding: const EdgeInsets.only(top: 4),
                itemCount: _cart.length,
                separatorBuilder: (_, __) => const Divider(height: 1, indent: 8, endIndent: 8),
                itemBuilder: (ctx, i) => _cartRow(i, _cart[i]),
              )),
        // 汇总条
        Container(
          height: 68,
          color: const Color(0xFFF0F5F3),
          padding: const EdgeInsets.symmetric(horizontal: 12),
          child: Row(crossAxisAlignment: CrossAxisAlignment.center, children: [
            Text('件数 ${_qtyText(_cart.fold<double>(0, (s, c) => s + c.qty))}',
                style: const TextStyle(fontSize: 13, color: _textAux)),
            const SizedBox(width: 8),
            Text('优惠 ${(_promoDiscount + _orderDiscountAmount + _pointsAmount + _roundOff).toStringAsFixed(2)}',
                style: const TextStyle(fontSize: 13, color: _textAux)),
            if (_remark.isNotEmpty) ...[
              const SizedBox(width: 6),
              const Icon(Icons.note, size: 13, color: _textAux),
            ],
            const Spacer(),
            Text('¥${_payable.toStringAsFixed(2)}',
                style: const TextStyle(fontSize: 32, color: _amount, fontWeight: FontWeight.bold)),
          ]),
        ),
      ]),
    );
  }

  void _selectedIndex(void Function(int idx) action) {
    if (_cart.isEmpty) return;
    final idx = _selectedCartIndex ?? 0;
    action(idx >= _cart.length ? 0 : idx);
  }

  /// 竖屏行包装：绑定行键，点选后自动滚到四键操作条上方（列表未溢出则无动作）。
  Widget _portraitCartRow(int i, CartLine c) {
    final key = _portraitRowKeys.putIfAbsent(i, () => GlobalKey());
    return KeyedSubtree(
      key: key,
      child: _cartRow(i, c, onRowTap: () {
        final wasSelected = _selectedCartIndex == i;
        setState(() => _selectedCartIndex = wasSelected ? null : i);
        if (!wasSelected) _scrollPortraitRowIntoView(i);
      }),
    );
  }

  Widget _cartRow(int i, CartLine c, {VoidCallback? onRowTap}) {
    final selected = _selectedCartIndex == i;
    return Semantics(
      selected: selected,
      label: '第${i + 1}行，${c.product.name}，单价¥${c.isGift ? "0.00" : c.price.toStringAsFixed(2)}，'
          '数量${_qtyText(c.qty)}，小计¥${c.amount.toStringAsFixed(2)}${c.isGift ? "，赠品" : ""}',
      child: InkWell(
        onTap: onRowTap ?? () => setState(() => _selectedCartIndex = selected ? null : i),
        child: Container(
          constraints: const BoxConstraints(minHeight: 76),
          decoration: BoxDecoration(
            color: selected ? _selectedBg : _cardWhite,
            border: Border(
              left: BorderSide(color: selected ? _primary : Colors.transparent, width: 3),
            ),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              SizedBox(width: 24,
                  child: Text('${(i + 1).toString().padLeft(2, '0')}',
                      style: TextStyle(fontSize: 11,
                          color: selected ? _primary : _textWeak,
                          fontWeight: FontWeight.w500))),
              Expanded(child: Row(children: [
                if (c.isGift) ...[
                  Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                      decoration: BoxDecoration(
                          color: const Color(0xFFFFF8E1), borderRadius: BorderRadius.circular(4)),
                      child: const Text('赠品',
                          style: TextStyle(fontSize: 11,
                              fontWeight: FontWeight.w600, color: Color(0xFF8D6E00)))),
                  const SizedBox(width: 4),
                ],
                if (c.discountRate != 100) ...[
                  Container(padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 1),
                      decoration: BoxDecoration(color: _selectedBg, borderRadius: BorderRadius.circular(3)),
                      child: Text('${(c.discountRate / 10).toStringAsFixed(1)}折',
                          style: const TextStyle(fontSize: 10, color: _chrome))),
                  const SizedBox(width: 4),
                ],
                Expanded(child: Text(c.product.name,
                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: _textMain),
                    maxLines: 1, overflow: TextOverflow.ellipsis)),
              ])),
              _qtyBox(i, c),
            ]),
            const SizedBox(height: 6),
            Row(children: [
              Text('¥${c.isGift ? "0.00" : c.price.toStringAsFixed(2)}${c.product.manageType == 2 ? '/kg' : ''}'
                  '${c.product.spec.isNotEmpty ? " · ${c.product.spec}" : ""}',
                  style: const TextStyle(fontSize: 12, color: _textAux)),
              const Spacer(),
              if (c.isGift) ...[
                Container(padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                    decoration: BoxDecoration(
                        color: const Color(0xFFFFF8E1), borderRadius: BorderRadius.circular(4)),
                    child: const Text('赠品',
                        style: TextStyle(fontSize: 11,
                            fontWeight: FontWeight.w600, color: Color(0xFF8D6E00)))),
                const SizedBox(width: 6),
                const Text('¥0.00', style: TextStyle(fontSize: 12, color: _textWeak)),
              ] else
                Text('¥${c.amount.toStringAsFixed(2)}',
                    style: const TextStyle(fontSize: 16,
                        color: _amount,
                        fontWeight: FontWeight.bold,
                        fontFeatures: [FontFeature.tabularFigures()])),
            ]),
          ]),
        ),
      ),
    );
  }

  Widget _qtyBox(int i, CartLine c) {
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Semantics(button: true, label: '减少数量', child: _qtyBtn('−', () => _changeQty(i, -1))),
      const SizedBox(width: 8),
      Container(
        width: 40,
        height: 40,
        alignment: Alignment.center,
        decoration: BoxDecoration(
          color: _tileBg,
          borderRadius: BorderRadius.circular(8),
          border: Border.all(color: _line),
        ),
        child: Text(_qtyText(c.qty),
            style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: _textMain)),
      ),
      const SizedBox(width: 8),
      Semantics(button: true, label: '增加数量', child: _qtyBtn('+', () => _changeQty(i, 1))),
    ]);
  }

  /// 数量加减键：视觉 40×40，命中区 44×44（规格要求）。
  Widget _qtyBtn(String label, VoidCallback onTap) {
    return SizedBox(
      width: 44,
      height: 44,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: onTap,
          child: Center(
            child: Container(
              width: 40,
              height: 40,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: _cardWhite,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: _line),
              ),
              child: Text(label,
                  style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: _textMain)),
            ),
          ),
        ),
      ),
    );
  }

  // ---------- 底栏：功能图标 + 快捷支付/结算（v2.1.0 兼容手机横屏紧凑宽度） ----------
  Widget _buildBottomBar() {
    final compact = MediaQuery.of(context).size.width < 900;
    return Container(
      height: compact ? 68 : 76,
      decoration: const BoxDecoration(color: _tileBg, border: Border(top: BorderSide(color: _line))),
      padding: EdgeInsets.symmetric(horizontal: compact ? 8 : 12, vertical: 6),
      child: Row(children: [
        _bottomIcon(Icons.receipt_long, '交易查询', const Color(0xFF1976D2), _openOrders, compact: compact),
        SizedBox(width: compact ? 4 : 10),
        _bottomIcon(Icons.card_membership, '会员管理', const Color(0xFF388E3C), _memberInput, compact: compact),
        SizedBox(width: compact ? 4 : 10),
        _bottomIcon(Icons.swap_horiz, '交班', const Color(0xFFF57C00), _shiftDialog, compact: compact),
        SizedBox(width: compact ? 4 : 10),
        _bottomIcon(Icons.apps, '功能', const Color(0xFF7B1FA2), _functionCenter, compact: compact),
        const Spacer(),
        SizedBox(
          width: compact ? 88 : null,
          height: compact ? 48 : 56,
          child: OutlinedButton(
            style: OutlinedButton.styleFrom(
              foregroundColor: _chrome,
              side: const BorderSide(color: _chrome),
              padding: EdgeInsets.symmetric(horizontal: compact ? 4 : 12),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
              textStyle: TextStyle(fontSize: compact ? 14 : 15, fontWeight: FontWeight.bold),
            ),
            onPressed: _cart.isEmpty ? null : _quickCheckout,
            child: const FittedBox(fit: BoxFit.scaleDown, child: Text('快捷支付')),
          ),
        ),
        SizedBox(width: compact ? 8 : 10),
        SizedBox(
          width: compact ? 150 : 200,
          height: compact ? 52 : 62,
          child: ElevatedButton(
          style: ButtonStyle(
            backgroundColor: WidgetStateProperty.resolveWith((states) {
              if (states.contains(WidgetState.pressed)) return _ctaPressed;
              return _cta;
            }),
            foregroundColor: WidgetStateProperty.all(Colors.white),
            elevation: WidgetStateProperty.all(2),
            shape: WidgetStateProperty.all(
              RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
            ),
            padding: WidgetStateProperty.all(const EdgeInsets.symmetric(horizontal: 12)),
          ),
          onPressed: _cart.isEmpty ? null : _checkout,
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text('结算 ¥${_payable.toStringAsFixed(2)}',
                style: const TextStyle(fontSize: 40, fontWeight: FontWeight.bold, color: Colors.white)),
          ),
        )),
      ]),
    );
  }

  Widget _bottomIcon(IconData icon, String label, Color color, VoidCallback onTap, {bool compact = false}) {
    return InkWell(
      borderRadius: BorderRadius.circular(10),
      highlightColor: _pressedBg,
      onTap: onTap,
      child: SizedBox(
        width: compact ? 54 : 66,
        height: compact ? 52 : 60,
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Container(
            width: compact ? 34 : 40,
            height: compact ? 34 : 40,
            decoration: BoxDecoration(
              color: color.withOpacity(0.12),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(icon, size: compact ? 21 : 24, color: color),
          ),
          const SizedBox(height: 2),
          Text(label, style: TextStyle(fontSize: compact ? 11 : 12, color: _textSub, height: 1.1)),
        ]),
      ),
    );
  }

  // ---------- 功能中心（所有可用功能集中展示，含退出前要用到的交班/同步/查询） ----------
  void _functionCenter() {
    final size = MediaQuery.of(context).size;
    final portrait = AppOrientation.isPortraitUi(context);
    final g1 = _funcGroup('收银操作', [
      _funcTile(Icons.bookmark_border, _cart.isEmpty ? '取单' : '挂单',
          _cart.isEmpty ? '空车取单' : '挂起当前 ${_cart.length} 件商品',
          _holdOrResume, enabled: _cart.isNotEmpty ? _can('hold') : true),
      _funcTile(Icons.assignment_return, '按单退货', '查单后整单退货',
          _openOrders, enabled: _can('refund') || _can('records')),
      _funcTile(Icons.stars, '积分抵现', '会员积分抵扣',
          _pointsDialog, enabled: _can('points_redeem') || _can('points')),
      _funcTile(Icons.note, '订单备注', '给当前单加备注', _noteDialog),
      // v2.5.0 竖屏四键收编：整单打折 / 抹零 / 清空商品统一收进功能中心
      _funcTile(Icons.percent, '整单打折', '对整单金额打折', _wholeOrderDiscount,
          enabled: _cart.isNotEmpty && (_can('discount_order') || _can('discount'))),
      _funcTile(Icons.remove_circle_outline, '抹零', '对整单尾数抹零', _roundOffDialog,
          enabled: _cart.isNotEmpty && _can('rounding')),
      _funcTile(Icons.cleaning_services, '清除优惠抹零', '重置整单优惠与积分', () {
        setState(() {
          _roundOff = 0; _orderDiscountAmount = 0;
          _usePoints = 0; _pointsAmount = 0;
        });
        _applyDeductions();
        _toast('已清除优惠抹零');
      }, enabled: _usePoints > 0 || _orderDiscountAmount > 0 || _roundOff > 0),
      _funcTile(Icons.account_balance_wallet, '开钱箱', '外接钱箱设备',
          () => _toast('开钱箱需外接钱箱设备')),
      _funcTile(Icons.delete_sweep, '清空商品', '清空当前购物车（需二次确认）',
          _clearCartConfirm, enabled: _cart.isNotEmpty && _can('cart_clear'), color: _amount),
    ], scroll: !portrait);
    final g2 = _funcGroup('查询与同步', [
      _funcTile(Icons.receipt_long, '交易查询', '查单号 / 离线单 / 退货', _openOrders),
      _funcTile(Icons.card_membership, '会员管理', '识别 / 充值 / 开卡', _memberInput),
      _funcTile(Icons.cloud_upload, '离线单上传',
          _offlineCount > 0 ? '$_offlineCount 笔待上传（退出前务必处理）' : '暂无待上传离线单',
          _syncOffline, badge: _offlineCount > 0 ? '$_offlineCount' : null,
          color: _offlineCount > 0 ? _amount : _primary),
      _funcTile(Icons.sync, '商品条码同步', '拉取后台商品档案', _openSyncPage),
      _funcTile(Icons.summarize, '今日汇总', '今日单数与营业额',
          () async { await _loadMeta(); _toast('今日 ${_today['orders'] ?? 0} 单 ￥${_num(_today['amount']).toStringAsFixed(2)}'); }),
    ], scroll: !portrait);
    final g3 = _funcGroup('班次与系统', [
      _funcTile(Icons.swap_horiz,
          (_shiftNo == null || _shiftNo!.isEmpty) ? '开班' : '交班',
          (_shiftNo == null || _shiftNo!.isEmpty) ? '开班后才能收款' : '退出前建议先交班对账',
          _shiftDialog, enabled: _can('shift_report')),
      _funcTile(Icons.settings, '系统设置', '秤码规则 / 打印 / 门店',
          _openSettings, enabled: _can('settings')),
      _funcTile(Icons.screen_rotation, '切换横竖屏',
          AppOrientation.isPortraitDisplay(context)
              ? '当前竖屏 · 点击切到横屏（长按顶栏按钮恢复自动）'
              : '当前横屏 · 点击切到竖屏（长按顶栏按钮恢复自动）',
          _toggleOrientation),
      _funcTile(Icons.lock_outline, '修改密码', '修改本人登录密码', _changePasswordDialog),
      _funcTile(Icons.info_outline, '版本信息', '零售收银台 V$appVersion',
          () => _toast('零售收银台 V$appVersion（兼容 Android 7.0+）')),
      _funcTile(Icons.logout, '退出系统', '退出前检查离线单与交班',
          confirmLogout, color: _amount),
    ], scroll: !portrait);
    showDialog<void>(
      context: context,
      builder: (ctx) => Dialog(
        backgroundColor: Colors.white,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
        insetPadding: EdgeInsets.symmetric(horizontal: portrait ? 12 : 32, vertical: 24),
        child: SizedBox(
          width: portrait ? size.width - 24 : (size.width - 64).clamp(720.0, 1020.0),
          height: portrait ? size.height - 48 : (size.height - 48).clamp(420.0, 600.0),
          child: Column(children: [
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
              decoration: const BoxDecoration(
                  color: _chrome, borderRadius: BorderRadius.vertical(top: Radius.circular(14))),
              child: Row(children: [
                const Icon(Icons.apps, color: Colors.white, size: 22),
                const SizedBox(width: 10),
                const Text('功能', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: Colors.white)),
                const Spacer(),
                Text(portrait
                    ? '离线 $_offlineCount 笔'
                    : '${AppConfig.user?['realName'] ?? AppConfig.user?['username'] ?? ''}'
                        '　${(_shiftNo == null || _shiftNo!.isEmpty) ? '未开班' : '已开班'}'
                        '　离线单 $_offlineCount 笔',
                    style: TextStyle(fontSize: portrait ? 12 : 13, color: Colors.white70)),
                IconButton(icon: const Icon(Icons.close, color: Colors.white),
                    tooltip: '关闭', onPressed: () => Navigator.pop(ctx)),
              ]),
            ),
            Expanded(child: Padding(
              padding: const EdgeInsets.all(12),
              child: portrait
                  ? ListView(children: [
                      g1, const SizedBox(height: 14), g2,
                      const SizedBox(height: 14), g3,
                    ])
                  : Row(children: [
                      Expanded(child: g1),
                      const SizedBox(width: 10),
                      Expanded(child: g2),
                      const SizedBox(width: 10),
                      Expanded(child: g3),
                    ]),
            )),
          ]),
        ),
      ),
    );
  }

  Widget _funcGroup(String title, List<Widget> tiles, {bool scroll = true}) {
    final body = scroll
        ? Expanded(child: ListView.separated(
            itemCount: tiles.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (_, i) => tiles[i],
          ))
        : Column(mainAxisSize: MainAxisSize.min, children: [
            for (int i = 0; i < tiles.length; i++) ...[
              if (i > 0) const SizedBox(height: 8),
              tiles[i],
            ],
          ]);
    return Column(
        mainAxisSize: scroll ? MainAxisSize.max : MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Padding(padding: const EdgeInsets.fromLTRB(6, 2, 6, 8),
          child: Text(title, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: _chrome))),
      const Divider(height: 1, color: _line),
      const SizedBox(height: 6),
      body,
    ]);
  }

  Widget _funcTile(IconData icon, String label, String sub, VoidCallback onTap,
      {bool enabled = true, String? badge, Color? color}) {
    final c = color ?? _primary;
    return Material(
      color: enabled ? const Color(0xFFF5F8F7) : const Color(0xFFEFEFEF),
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: enabled ? () { Navigator.pop(context); onTap(); } : null,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(children: [
            Container(width: 40, height: 40,
                decoration: BoxDecoration(
                    color: (enabled ? c : Colors.grey).withOpacity(0.12),
                    borderRadius: BorderRadius.circular(9)),
                child: Icon(icon, size: 22, color: enabled ? c : Colors.grey)),
            const SizedBox(width: 10),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold,
                  color: enabled ? _textMain : Colors.grey)),
              const SizedBox(height: 2),
              Text(sub, maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontSize: 12, color: enabled ? _textSub : Colors.grey)),
            ])),
            if (badge != null)
              Container(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(color: _amount, borderRadius: BorderRadius.circular(10)),
                  child: Text(badge, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.bold, color: Colors.white))),
          ]),
        ),
      ),
    );
  }

  // ---------- 退出系统：先列出退出前需要用到的功能，避免断网单/班次丢失 ----------
  Future<void> confirmLogout() async {
    int offline = (await LocalStore.getOffline()).length;
    final hasShift = _shiftNo != null && _shiftNo!.isEmpty == false;
    if (offline == 0 && !hasShift) {
      await _doLogout();
      return;
    }
    if (!mounted) return;
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setS) {
        return AlertDialog(
          title: Row(children: [
            const Icon(Icons.logout, color: _amount),
            const SizedBox(width: 8),
            const Text('退出前检查', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
          ]),
          content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
            const Text('以下事项尚未处理，退出前请确认：', style: TextStyle(fontSize: 14, color: _textSub)),
            const SizedBox(height: 12),
            if (offline > 0) Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: const Color(0xFFFFEBEE), borderRadius: BorderRadius.circular(8)),
              child: Row(children: [
                const Icon(Icons.cloud_off, color: _amount),
                const SizedBox(width: 10),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('$offline 笔断网订单未上传',
                      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: _amount)),
                  const Text('退出后数据仍在本机，但需联网上传才会入账',
                      style: TextStyle(fontSize: 12, color: _textSub)),
                ])),
                TextButton(onPressed: () async {
                  final r = await OfflineSync.syncAll();
                  offline = (await LocalStore.getOffline()).length;
                  setS(() {});
                  if (mounted) _toast(r.error != null ? '上传未全部成功：${r.error}' : '已同步 ${r.synced} 笔');
                }, child: const Text('立即上传')),
              ]),
            ),
            if (offline > 0 && hasShift) const SizedBox(height: 8),
            if (hasShift) Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(color: const Color(0xFFFFF3E0), borderRadius: BorderRadius.circular(8)),
              child: Row(children: [
                const Icon(Icons.swap_horiz, color: Color(0xFFF57C00)),
                const SizedBox(width: 10),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('当前班次未交班',
                      style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold, color: Color(0xFFE65100))),
                  Text('班次 $_shiftNo，退出前建议先交班对账',
                      style: const TextStyle(fontSize: 12, color: _textSub)),
                ])),
                TextButton(onPressed: () {
                  Navigator.pop(ctx);
                  widget.onSwitchToCashier?.call();
                  _shiftDialog();
                }, child: const Text('去交班')),
              ]),
            ),
          ])),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
            ElevatedButton.icon(
              style: ElevatedButton.styleFrom(backgroundColor: _amount, foregroundColor: Colors.white),
              icon: const Icon(Icons.logout, size: 18),
              label: const Text('仍要退出'),
              onPressed: () async { Navigator.pop(ctx); await _doLogout(); },
            ),
          ],
        );
      }),
    );
  }

  Future<void> _doLogout() async {
    try { await Api.logout(); } catch (_) {}
    await AppConfig.saveToken(null);
    await AppConfig.saveUser(null);
    if (mounted) widget.onLogout();
  }

  // ---------- 营业员弹窗（关联范围 + 当前真实登录收银员） ----------
  void _cashierDialog() {
    final realName = '${AppConfig.user?['realName'] ?? AppConfig.user?['username'] ?? ''}';
    final account = '${AppConfig.user?['username'] ?? ''}';
    showDialog(
      context: context,
      builder: (ctx) {
        String scope = '整单';
        return StatefulBuilder(builder: (ctx, setS) => AlertDialog(
          title: const Text('选择营业员', style: TextStyle(fontSize: 17)),
          content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
            Row(children: [
              const Text('关联范围：', style: TextStyle(fontSize: 14)),
              ...['整单', '单品', '单品连续'].map((s) => Row(children: [
                Radio<String>(value: s, groupValue: scope,
                  onChanged: (v) => setS(() => scope = v ?? '整单')),
                Text(s, style: const TextStyle(fontSize: 13)),
              ])),
            ]),
            const Divider(),
            ListTile(
              leading: CircleAvatar(child: Icon(Icons.person, size: 18)),
              title: Text(realName, style: const TextStyle(fontWeight: FontWeight.bold)),
              subtitle: Text('账号：$account（当前登录收银员）'),
              selected: true,
              selectedTileColor: _selectedBg,
            ),
            const SizedBox(height: 6),
            const Text('营业员以当前登录账号为准，不做虚构人员',
                style: TextStyle(fontSize: 12, color: Colors.grey)),
          ])),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
            TextButton(onPressed: () {
              Navigator.pop(ctx);
              _toast('已关联营业员：$realName（$scope）');
            }, child: const Text('确定')),
          ],
        ));
      },
    );
  }

  // ---------- 数量弹窗（竖排功能列与竖屏四键共用） ----------
  void _qtyDialog([int? idxArg]) {
    if (_cart.isEmpty) return;
    final raw = idxArg ?? _selectedCartIndex ?? 0;
    final idx = raw >= _cart.length ? 0 : raw;
    final ctrl = TextEditingController(text: _qtyText(_cart[idx].qty));
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('数量 · ${_cart[idx].product.name}', style: const TextStyle(fontSize: 16)),
        content: NumField(controller: ctrl, decimal: true, label: '数量（称重商品可填小数）'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            final v = double.tryParse(ctrl.text.trim()) ?? _cart[idx].qty;
            final double nv = v < 0 ? 0.0 : double.parse(v.toStringAsFixed(3));
            if (!_require('qty_change', '修改数量')) return;
            Navigator.pop(ctx);
            final c = _cart[idx];
            setState(() => _cart[idx].qty = nv);
            _logAction('change_qty', productId: c.product.skuId, productName: c.product.name,
                before: _qtyText(c.qty), after: _qtyText(nv));
            _recalc();
          }, child: const Text('确定')),
        ],
      ),
    );
  }

  // ---------- 赠品（isGift 上报 source='gift'，后台按 0 元入账并照常出库） ----------
  void _giftLine([int? idxArg]) {
    if (_cart.isEmpty) return;
    if (!_require('gift', '赠品')) return;
    final raw = idxArg ?? _selectedCartIndex ?? 0;
    final idx = raw >= _cart.length ? 0 : raw;
    setState(() {
      _cart[idx].isGift = !_cart[idx].isGift;
      _cart[idx].giftKind = _cart[idx].isGift ? 'manual' : '';
      _cart[idx].promoPrice = null;
    });
    _recalc();
    _toast(_cart[idx].isGift
        ? '已设为赠品：${_cart[idx].product.name}（后台按赠送入账）'
        : '已取消赠品：${_cart[idx].product.name}');
  }

  // ---------- 整单打折（走后台 discount_amount，不再逐行改单价） ----------
  void _wholeOrderDiscount() {
    if (_cart.isEmpty) return;
    if (!(_can('discount_order') || _can('discount'))) {
      _toast('当前账号无「整单打折」权限，请联系管理员在后台授权');
      return;
    }
    final ctrl = TextEditingController(text: '100');
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('整单打折', style: TextStyle(fontSize: 16)),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          NumField(controller: ctrl, decimal: true, label: '折扣率（如 88 表示 8.8 折）', suffix: '%', width: 300),
          const SizedBox(height: 8),
          Text('当前应收 ¥${_promoBalance.toStringAsFixed(2)}',
              style: const TextStyle(fontSize: 12, color: Colors.black54)),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          TextButton(onPressed: () {
            final pct = double.tryParse(ctrl.text.trim()) ?? 100;
            if (pct <= 0 || pct > 100) { _toast('折扣率须在 1~100 之间'); return; }
            if (!_checkDiscountLimit(pct, '整单折扣')) return;
            final cut = double.parse((_promoBalance * (100 - pct) / 100).toStringAsFixed(2));
            Navigator.pop(ctx);
            setState(() => _orderDiscountAmount = cut);
            _logAction('discount', before: '0', after: pct.toStringAsFixed(1), amount: cut);
            _applyDeductions();
          }, child: const Text('确定')),
        ],
      ),
    );
  }
}

/// 顶栏时钟：独立 StatefulWidget，自行每秒刷新，避免主收银页整页重建掉帧。
class _ClockWidget extends StatefulWidget {
  final bool showDate;
  const _ClockWidget({this.showDate = true});

  @override
  State<_ClockWidget> createState() => _ClockWidgetState();
}

class _ClockWidgetState extends State<_ClockWidget> {
  late DateTime _now;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _now = DateTime.now();
    _timer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() => _now = DateTime.now());
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final time =
        '${_now.hour.toString().padLeft(2, '0')}:${_now.minute.toString().padLeft(2, '0')}:${_now.second.toString().padLeft(2, '0')}';
    final date =
        '${_now.year}-${_now.month.toString().padLeft(2, '0')}-${_now.day.toString().padLeft(2, '0')}';
    return Row(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
      Text(time,
          style: TextStyle(color: Colors.white, fontSize: widget.showDate ? 20 : 17, fontWeight: FontWeight.bold)),
      if (widget.showDate) ...[
        const SizedBox(width: 8),
        Text(date, style: const TextStyle(color: Colors.white70, fontSize: 12)),
      ],
    ]);
  }
}
