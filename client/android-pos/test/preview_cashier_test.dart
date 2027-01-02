// v2.1.0 界面渲染核验：模拟后台，渲染竖屏手机 / 手机横屏 / 平板横竖屏的收银首页、登录页、设置页，
// 检查布局无溢出并输出预览图（flutter test --update-goldens test/preview_cashier_test.dart）。
// 仅用于开发期核验，不参与打包。
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:retail_pos_app/config.dart';
import 'package:retail_pos_app/models.dart';
import 'package:retail_pos_app/pages/login_page.dart';
import 'package:retail_pos_app/pages/pos_page.dart';
import 'package:retail_pos_app/pages/settings_page.dart';
import 'package:retail_pos_app/widgets/brand_logo.dart';
import 'package:retail_pos_app/widgets/scan_icon.dart';
import 'package:retail_pos_app/widgets/product_placeholder.dart';

// ==================== 假后台 ====================

final List<Map<String, dynamic>> _products = [
  {'sku_id': 1, 'sku_code': 'P001', 'bar_code': '6901234567892', 'name': '农夫山泉 550ml', 'short_name': '农夫山泉', 'sale_price': 2.0, 'member_price': 1.8, 'unit': '瓶', 'spec': '550ml', 'category_name': '饮料', 'py_code': 'NFSQ', 'manage_type': 1, 'stock_qty': 200},
  {'sku_id': 2, 'sku_code': 'P002', 'bar_code': '6902345678901', 'name': '伊利纯牛奶 250ml×12', 'short_name': '伊利纯牛奶', 'sale_price': 59.9, 'member_price': 55.0, 'unit': '箱', 'spec': '250ml*12', 'category_name': '乳品', 'py_code': 'YLCNN', 'manage_type': 1, 'stock_qty': 50},
  {'sku_id': 3, 'sku_code': 'P003', 'bar_code': '6903456789012', 'name': '乐事薯片 原味 70g', 'short_name': '乐事薯片', 'sale_price': 6.5, 'member_price': 0, 'unit': '袋', 'spec': '70g', 'category_name': '休闲零食', 'py_code': 'LSSP', 'manage_type': 1, 'stock_qty': 80},
  {'sku_id': 4, 'sku_code': 'P004', 'bar_code': '6904567890123', 'name': '金龙鱼调和油 5L', 'short_name': '金龙鱼调和油', 'sale_price': 79.9, 'member_price': 75.9, 'unit': '桶', 'spec': '5L', 'category_name': '粮油', 'py_code': 'JLYTHY', 'manage_type': 1, 'stock_qty': 30},
  {'sku_id': 5, 'sku_code': 'P005', 'bar_code': '6905678901234', 'name': '红富士苹果 称重', 'short_name': '红富士苹果', 'sale_price': 8.8, 'member_price': 8.0, 'unit': 'kg', 'spec': '', 'category_name': '生鲜水果', 'py_code': 'HFSDG', 'manage_type': 2, 'stock_qty': 120},
  {'sku_id': 6, 'sku_code': 'P006', 'bar_code': '6906789012345', 'name': '海天生抽 500ml', 'short_name': '海天生抽', 'sale_price': 9.9, 'member_price': 9.0, 'unit': '瓶', 'spec': '500ml', 'category_name': '粮油', 'py_code': 'HTSC', 'manage_type': 1, 'stock_qty': 60},
  {'sku_id': 7, 'sku_code': 'P007', 'bar_code': '6907890123456', 'name': '康师傅红烧牛肉面', 'short_name': '康师傅牛肉面', 'sale_price': 4.5, 'member_price': 4.2, 'unit': '桶', 'spec': '105g', 'category_name': '方便食品', 'py_code': 'KSFHS', 'manage_type': 1, 'stock_qty': 90},
  {'sku_id': 8, 'sku_code': 'P008', 'bar_code': '6908901234567', 'name': '清风抽纸 3层100抽', 'short_name': '清风抽纸', 'sale_price': 3.5, 'member_price': 3.2, 'unit': '包', 'spec': '100抽', 'category_name': '日用百货', 'py_code': 'QFCZ', 'manage_type': 1, 'stock_qty': 150},
];

/// 最近一次 POST 请求体（用于核验 0 元出库 payments=[] 契约）
String lastRequestBody = '';
/// 结算接口可覆盖响应（用于测试 paid_ok=false / 网络异常状态机）
Map<String, dynamic>? checkoutOverride;
/// 登录接口可覆盖响应（v2.4.1：测试登录失败不标记「服务器已配置」）
Map<String, dynamic>? loginOverride;

Map<String, dynamic> _ok(dynamic data) => {'code': 0, 'data': data};

Map<String, dynamic> _route(Uri url) {
  switch (url.path) {
    case '/api/auth/login':
      if (loginOverride != null) return loginOverride!;
      return _ok({
        'token': 'test-token',
        'username': 'admin',
        'realName': '王小美',
        'isHeadquarters': false,
        'storeId': 1,
        'storeName': '米粒旗舰店',
      });
    case '/api/auth/logout':
      return _ok(null);
    case '/api/pos/products':
      return _ok({'list': _products, 'has_more': false});
    case '/api/pos/checkout':
      if (checkoutOverride != null) return checkoutOverride!;
      return _ok({
        'order_no': 'TEST202612290001',
        'paid_ok': true,
        'short': 0,
        'payable': 0,
        'paid': 0,
        'message': '',
      });
    case '/api/member/search':
      return _ok([
        {
          'id': 1001,
          'name': '张三',
          'phone': '13800001111',
          'balance': 128.50,
          'points': 320,
          'category_name': '银卡会员',
        }
      ]);
    case '/api/pay-method/list':
      return _ok([
        {'code': 'CASH', 'name': '现金'},
        {'code': 'WECHAT', 'name': '微信支付'},
        {'code': 'ALIPAY', 'name': '支付宝'},
        {'code': 'BANK', 'name': '银行卡'},
        {'code': 'JUCAI', 'name': '巨彩付'},
      ]);
    case '/api/pos/today':
      return _ok({'orders': 12, 'amount': 358.6});
    case '/api/pos/perms':
      return _ok({'perms': [], 'limits': {}});
    case '/api/pos/config':
      return _ok({'map': {}, 'list': []});
    case '/api/pos/shift/current':
      return _ok({'shift_no': '20261228-001'});
    case '/api/stores/options':
      return _ok([]);
    default:
      return _ok(null);
  }
}

class _FakeOverrides extends HttpOverrides {
  @override
  HttpClient createHttpClient(SecurityContext? context) => _FakeHttpClient();
}

class _FakeHttpClient implements HttpClient {
  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) =>
      Future.value(_FakeHttpRequest(method, url));

  @override
  void close({bool force = false}) {}

  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

class _FakeHttpRequest implements HttpClientRequest {
  final String method;
  final Uri url;
  final HttpHeaders headers = _FakeHeaders();

  _FakeHttpRequest(this.method, this.url);

  @override
  Future<void> addStream(Stream<List<int>> stream) async {
    final bytes = await stream.fold<List<int>>(<int>[], (a, b) => a..addAll(b));
    lastRequestBody = utf8.decode(bytes);
  }

  @override
  Future<HttpClientResponse> close() async {
    final body = utf8.encode(jsonEncode(_route(url)));
    return _FakeHttpResponse(body);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

class _FakeHeaders implements HttpHeaders {
  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {}

  @override
  void forEach(void Function(String name, List<String> values) action) {
    action('content-type', ['application/json; charset=utf-8']);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

class _FakeHttpResponse extends Stream<List<int>> implements HttpClientResponse {
  final List<int> body;

  _FakeHttpResponse(this.body);

  @override
  int get statusCode => 200;

  @override
  String get reasonPhrase => 'OK';

  @override
  int get contentLength => body.length;

  @override
  HttpHeaders get headers => _FakeHeaders();

  @override
  bool get isRedirect => false;

  @override
  bool get persistentConnection => false;

  @override
  List<RedirectInfo> get redirects => const [];

  @override
  HttpClientResponseCompressionState get compressionState =>
      HttpClientResponseCompressionState.decompressed;

  @override
  StreamSubscription<List<int>> listen(
    void Function(List<int> event)? onData, {
    Function? onError,
    void Function()? onDone,
    bool? cancelOnError,
  }) {
    return Stream<List<int>>.value(body).listen(
      onData,
      onError: onError,
      onDone: onDone,
      cancelOnError: cancelOnError,
    );
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

// ==================== 测试基础设施 ====================

final GlobalKey _rootKey = GlobalKey();

Future<void> _loadFonts() async {
  // 微软雅黑（覆盖 ¥ 与全部简体中文字形，避免 SimHei 缺字出现豆腐块）
  final yahei = File('C:/Windows/Fonts/msyh.ttc');
  final simhei = yahei.existsSync() ? yahei : File('C:/Windows/Fonts/simhei.ttf');
  if (simhei.existsSync()) {
    final loader = FontLoader('SimHei')
      ..addFont(Future.value(ByteData.sublistView(simhei.readAsBytesSync())));
    await loader.load();
  }
  final mat = File(
      'F:/workbuddy1/2026-12-16-17-25-19/tools/flutter/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf');
  if (mat.existsSync()) {
    final loader = FontLoader('MaterialIcons')
      ..addFont(Future.value(ByteData.sublistView(mat.readAsBytesSync())));
    await loader.load();
  }
}

ThemeData get _theme => ThemeData(
      colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF00695C)),
      useMaterial3: true,
      fontFamily: 'SimHei',
    );

Future<void> _setSize(WidgetTester tester, Size size) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

/// 模拟荣耀 Power2 叠加式状态栏：viewPadding.top≈36~40dp、padding.top=0（内容可延伸到状态栏下）
void _setOverlayStatusBar(WidgetTester tester, {double top = 38, double bottom = 0}) {
  tester.view.viewPadding = FakeViewPadding(top: top, bottom: bottom);
  tester.view.padding = FakeViewPadding(top: 0, bottom: bottom);
  addTearDown(tester.view.resetViewPadding);
  addTearDown(tester.view.resetPadding);
}

Future<void> _settle(WidgetTester tester, {int rounds = 10}) async {
  for (var i = 0; i < rounds; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  final e = tester.takeException();
  expect(e, isNull, reason: '界面渲染异常（含布局溢出）：$e');
}

Future<void> _shot(String name) async {
  await expectLater(find.byKey(_rootKey), matchesGoldenFile('preview/$name.png'));
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    HttpOverrides.global = _FakeOverrides();
    await _loadFonts();
    final prev = FlutterError.onError;
    FlutterError.onError = (FlutterErrorDetails details) {
      // ignore: avoid_print
      print('FLUTTER_ERROR_DETAIL >>> ${details.toString()}');
      prev?.call(details);
    };
  });

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    AppConfig.server = 'http://127.0.0.1:54619';
    AppConfig.token = 'test-token';
    AppConfig.storeId = 1;
    AppConfig.storeName = '米粒旗舰店';
    AppConfig.user = {'realName': '王小美', 'username': '001'};
    AppConfig.clientId = 'ANDROID_TEST';
    AppConfig.bigKeypad = true;
    AppConfig.serverConfigured = false;
    lastRequestBody = '';
    checkoutOverride = null;
    loginOverride = null;
  });

  Future<void> pumpCashier(WidgetTester tester, Size size) async {
    await _setSize(tester, size);
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: PosHome(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 12);
  }

  /// 进入「全赠品 → 0 元确认弹窗」状态
  Future<void> pumpGiftDialog(WidgetTester tester) async {
    await _setSize(tester, const Size(436, 960));
    _setOverlayStatusBar(tester, top: 38);
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: PosHome(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 12);
    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    await tester.tap(find.text('去购物车'));
    await _settle(tester, rounds: 6);
    await tester.tap(find.text('赠送'));
    await _settle(tester, rounds: 6);
    await tester.pump(const Duration(seconds: 4));
    await _settle(tester, rounds: 2);
    await tester.tap(find.text('确认赠送'));
    await _settle(tester, rounds: 6);
  }

  testWidgets('竖屏手机 390x844：商品选购 + 购物车', (tester) async {
    await pumpCashier(tester, const Size(390, 844));
    expect(find.text('商品选购'), findsOneWidget);
    await _shot('phone_portrait_products');

    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    expect(find.text('购物车'), findsOneWidget);
    await _shot('phone_portrait_cart');

    // 清掉 widget 树，取消时钟等定时器
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('手机横屏 844x390：横屏收银界面', (tester) async {
    await pumpCashier(tester, const Size(844, 390));
    expect(find.text('快捷支付'), findsOneWidget);
    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    await _shot('phone_landscape_844');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('小屏手机横屏 640x360：紧凑横屏界面', (tester) async {
    await pumpCashier(tester, const Size(640, 360));
    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    await _shot('phone_landscape_640');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('平板横屏 1280x800：原横屏收款机界面不回归', (tester) async {
    await pumpCashier(tester, const Size(1280, 800));
    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    await _shot('tablet_landscape_1280');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('平板竖屏 800x1280：竖屏单列界面', (tester) async {
    await pumpCashier(tester, const Size(800, 1280));
    expect(find.text('商品选购'), findsOneWidget);
    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    await _shot('tablet_portrait_800');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('横屏分类栏：只显示后台实际分类，点击切换商品列表（v2.2.0）', (tester) async {
    await pumpCashier(tester, const Size(1280, 800));
    // 后台没有商品的硬编码分类不再出现
    for (final empty in ['散称', '肉类', '调料', '生鲜', '办公用品']) {
      expect(find.text(empty), findsNothing);
    }
    expect(find.text('全部'), findsWidgets);
    // 点击「乳品」应只显示对应商品
    await tester.tap(find.text('乳品').first);
    await _settle(tester, rounds: 6);
    expect(find.text('伊利纯牛奶 250ml×12'), findsOneWidget);
    expect(find.text('农夫山泉 550ml'), findsNothing);
    await _shot('category_landscape_1280');
    // 切回「全部」恢复全部商品
    await tester.tap(find.text('全部').first);
    await _settle(tester, rounds: 6);
    expect(find.text('农夫山泉 550ml'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('登录页：竖屏与横屏（含右上角横竖屏切换按钮）', (tester) async {
    await _setSize(tester, const Size(390, 844));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: LoginPage(onSuccess: () {}),
      ),
    ));
    await _settle(tester, rounds: 4);
    expect(find.byIcon(Icons.screen_rotation), findsOneWidget);
    await _shot('login_portrait_390');

    tester.view.physicalSize = const Size(844, 390);
    await _settle(tester, rounds: 4);
    await _shot('login_landscape_844');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('设置页：系统设置的屏幕方向选项（竖屏 / 横屏）', (tester) async {
    await _setSize(tester, const Size(390, 844));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: SettingsPage(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 6);
    // 顶部 AppBar 标题也叫「系统设置」，这里点 TabBar 里的同名标签
    await tester.tap(find.descendant(
        of: find.byType(TabBar), matching: find.text('系统设置')));
    await _settle(tester, rounds: 8);
    expect(find.text('屏幕方向'), findsWidgets);
    expect(find.text('跟随系统自动旋转'), findsOneWidget);
    await _shot('settings_system_portrait_390');

    tester.view.physicalSize = const Size(844, 390);
    await _settle(tester, rounds: 4);
    await _shot('settings_system_landscape_844');
    await tester.pumpWidget(const SizedBox());
  });

  // ==================== v2.3.0 新增用例 ====================

  testWidgets('v2.3.0 状态栏安全区 436x960（topSafe=38）：标题不遮挡 + 主流程 Tab 与四键跟随操作条',
      (tester) async {
    await _setSize(tester, const Size(436, 960));
    _setOverlayStatusBar(tester, top: 38);
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: PosHome(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 12);

    // 顶栏总高 = topSafe + 54 = 92dp；标题完全落在状态栏之下
    final topBar = tester.widget<Container>(find.byWidgetPredicate((w) =>
        w is Container &&
        w.color == const Color(0xFF00695C) &&
        w.constraints?.maxHeight == 92 &&
        w.constraints?.minHeight == 92));
    expect(topBar.constraints!.maxHeight, 92);
    final titleRect = tester.getRect(find.text('零售收银台'));
    expect(titleRect.top, greaterThanOrEqualTo(38 + 4));
    expect(titleRect.bottom, lessThanOrEqualTo(38 + 54));
    await _shot('phone_portrait_436_statusbar');

    // Tab0 底部仅「去购物车」描边按钮，无快捷支付、无实心结算
    expect(find.text('去购物车'), findsOneWidget);
    expect(find.text('快捷支付'), findsNothing);
    expect(find.text('结算'), findsNothing);

    // 手动点击商品卡片加购：保持停在 Tab0
    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    expect(find.text('去购物车'), findsOneWidget);
    expect(find.text('快捷支付'), findsNothing);
    expect(find.text('结算'), findsNothing);

    // 点击「去购物车」只切到 Tab1，不弹收款窗
    await tester.tap(find.text('去购物车'));
    await _settle(tester, rounds: 6);
    expect(find.text('快捷支付'), findsOneWidget);
    expect(find.text('结算'), findsOneWidget);
    // v2.5.0：顶部左营业员录入、右会员录入；竖屏四键跟随操作条
    expect(find.text('营业员录入'), findsOneWidget);
    expect(find.text('会员录入'), findsOneWidget);
    expect(tester.getRect(find.text('营业员录入')).left,
        lessThan(tester.getRect(find.text('会员录入')).left));
    for (final key in ['赠送', '改价/打折', '数量', '删除']) {
      expect(find.text(key), findsOneWidget, reason: '四键跟随操作条应包含「$key」');
    }
    expect(find.text('单品折扣'), findsNothing);
    expect(find.text('清空商品'), findsNothing);
    expect(find.text('挂单'), findsNothing);
    await _shot('phone_portrait_436_cart_toolbar');

    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.3.0 0 元赠送出库弹窗：payments=[] 且 paid_ok=true 成功清车', (tester) async {
    await _setSize(tester, const Size(436, 960));
    _setOverlayStatusBar(tester, top: 38);
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: PosHome(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 12);

    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    await tester.tap(find.text('去购物车'));
    await _settle(tester, rounds: 6);
    // 设为赠品 → 应付 0.00
    await tester.tap(find.text('赠送'));
    await _settle(tester, rounds: 6);
    expect(find.text('确认赠送'), findsOneWidget);
    expect(find.text('赠送出库 · 应收'), findsOneWidget);
    expect(find.text('快捷支付'), findsNothing);

    // 等待「已设为赠品」SnackBar 自动收起，避免遮挡底部结算条
    await tester.pump(const Duration(seconds: 4));
    await _settle(tester, rounds: 2);
    await tester.tap(find.text('确认赠送'));
    await _settle(tester, rounds: 6);
    expect(find.text('赠送出库'), findsOneWidget);
    expect(find.text('无需收款'), findsOneWidget);
    expect(find.text('¥0.00'), findsWidgets);
    expect(find.text('确认赠送出库'), findsOneWidget);
    // 隐藏支付方式 / 实收 / 找零 / 交易单号
    expect(find.text('实收金额'), findsNothing);
    expect(find.text('找零'), findsNothing);
    expect(find.text('交易单号'), findsNothing);
    await _shot('phone_portrait_436_gift_dialog');

    await tester.tap(find.text('确认赠送出库'));
    await _settle(tester, rounds: 8);
    final body = jsonDecode(lastRequestBody) as Map<String, dynamic>;
    expect(body['payments'], isEmpty, reason: '0 元出库必须传 payments=[]，禁止 amount=0 支付行');
    expect(find.text('赠送出库成功'), findsOneWidget);
    await _shot('phone_portrait_436_gift_success');

    await tester.tap(find.text('完成'));
    await _settle(tester, rounds: 8);
    expect(find.text('商品选购'), findsOneWidget);
    expect(find.text('赠品'), findsNothing); // 已回 Tab0 且购物车已清空

    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.3.0 会员查询结果卡：并排「选择/充值」，AppBar 无「选择」', (tester) async {
    await _setSize(tester, const Size(436, 960));
    _setOverlayStatusBar(tester, top: 38);
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: PosHome(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 12);

    await tester.tap(find.text('会员录入'));
    await _settle(tester, rounds: 6);
    expect(find.text('会员列表'), findsOneWidget);
    expect(find.text('开卡'), findsOneWidget);
    expect(find.text('选择'), findsNothing); // 未查询态，AppBar 右上角不再有「选择」

    await tester.enterText(find.byType(TextField).first, '13800001111');
    await tester.tap(find.text('查询').first);
    await _settle(tester, rounds: 8);

    expect(find.text('张三'), findsOneWidget);
    expect(find.text('选择'), findsOneWidget);
    expect(find.text('充值'), findsOneWidget);
    expect(find.text('会员充值'), findsNothing); // 整行大充值按钮已移除

    final selectRect = tester.getRect(find.text('选择'));
    final rechargeRect = tester.getRect(find.text('充值'));
    expect(selectRect.right, lessThan(rechargeRect.left), reason: '「选择」应在左、「充值」在右');
    expect((selectRect.center.dy - rechargeRect.center.dy).abs(), lessThan(2),
        reason: '两按钮应并排同一水平线');
    await _shot('member_result_436');

    await tester.tap(find.text('选择'));
    await _settle(tester, rounds: 6);
    expect(find.text('张三'), findsOneWidget); // 回到 POS 会员入口显示姓名
    expect(find.text('已选择会员：张三'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.5.0 窄屏 360x640：四键跟随操作条 + 会员结果卡按钮不被 NumPad 遮挡', (tester) async {
    await _setSize(tester, const Size(360, 640));
    _setOverlayStatusBar(tester, top: 36);
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: PosHome(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 12);
    await tester.tap(find.text('农夫山泉 550ml').first);
    await _settle(tester, rounds: 6);
    await tester.tap(find.text('去购物车'));
    await _settle(tester, rounds: 6);
    expect(find.text('改价/打折'), findsOneWidget);
    expect(find.text('单品折扣'), findsNothing);
    await _shot('phone_portrait_360_narrow_toolbar');

    await tester.tap(find.text('会员录入'));
    await _settle(tester, rounds: 6);
    await tester.enterText(find.byType(TextField).first, '13800001111');
    await tester.tap(find.text('查询').first);
    await _settle(tester, rounds: 10);
    expect(find.text('选择'), findsOneWidget);
    expect(find.text('充值'), findsOneWidget);
    // 结果卡「选择/充值」应在 NumPad 上方可见
    expect(tester.getRect(find.text('选择')).bottom, lessThan(420));
    await _shot('member_result_360_narrow');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.3.0 0 元出库 paid_ok=false：保留购物车，重试复用 localOrderNo', (tester) async {
    checkoutOverride = {
      'code': 0,
      'data': {
        'order_no': 'TEST202612290002',
        'paid_ok': false,
        'short': 2.0,
        'payable': 2.0,
        'paid': 0,
        'message': '兑奖出库失败：库存不足，请重试',
      },
    };
    await pumpGiftDialog(tester);
    await tester.tap(find.text('确认赠送出库'));
    await _settle(tester, rounds: 8);
    final first = jsonDecode(lastRequestBody) as Map<String, dynamic>;
    expect(first['payments'], isEmpty);
    expect(find.text('赠送出库未完成'), findsOneWidget);
    expect(find.text('兑奖出库失败：库存不足，请重试'), findsOneWidget);
    expect(find.text('后台核算应收 ¥2.00，请返回修改后按正常收款'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);
    expect(find.text('返回修改'), findsOneWidget);
    await _shot('phone_portrait_436_gift_failed');

    checkoutOverride = {
      'code': 0,
      'data': {
        'order_no': 'TEST202612290003',
        'paid_ok': true,
        'short': 0,
        'payable': 0,
        'paid': 0,
        'message': '',
      },
    };
    await tester.tap(find.text('重试'));
    await _settle(tester, rounds: 8);
    final second = jsonDecode(lastRequestBody) as Map<String, dynamic>;
    expect(second['local_order_no'], first['local_order_no'], reason: '重试必须复用同一幂等键');
    expect(find.text('赠送出库成功'), findsOneWidget);
    await tester.tap(find.text('完成'));
    await _settle(tester, rounds: 8);
    expect(find.text('赠品'), findsNothing); // 购物车已清空
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.3.0 0 元出库断网：禁止离线单、保留购物车、提供挂单暂存', (tester) async {
    checkoutOverride = {'code': -1, 'message': '连接失败：请检查网络'};
    await pumpGiftDialog(tester);
    await tester.tap(find.text('确认赠送出库'));
    await _settle(tester, rounds: 8);
    expect(find.text('赠送出库未完成 · 网络异常'), findsOneWidget);
    expect(find.text('挂单暂存'), findsOneWidget);
    expect(find.text('返回修改'), findsOneWidget);
    expect(find.text('重试'), findsOneWidget);
    expect(find.text('已离线开单'), findsNothing);
    await _shot('phone_portrait_436_gift_network_error');

    await tester.tap(find.text('返回修改'));
    await _settle(tester, rounds: 6);
    expect(find.text('确认赠送'), findsOneWidget); // 购物车完整保留
    await tester.pumpWidget(const SizedBox());
  });

  // ==================== v2.4.0 新增用例 ====================

  testWidgets('v2.4.0 空购物车极简空态：只保留购物车图标 + 一行「请扫码加入购物车」', (tester) async {
    // 横屏空车
    await pumpCashier(tester, const Size(844, 390));
    expect(find.text('请扫码加入购物车'), findsOneWidget);
    expect(find.text('请扫描或添加商品'), findsNothing);
    expect(find.text('可用扫码枪、摄像头或点击右侧商品'), findsNothing);
    await _shot('v240_landscape_empty_cart');
    await tester.pumpWidget(const SizedBox());

    // 竖屏切到「购物车」Tab（空车）：不再出现「去选购商品」「取单」两个按钮与两行说明
    await pumpCashier(tester, const Size(390, 844));
    await tester.tap(find.text('购物车'));
    await _settle(tester, rounds: 6);
    expect(find.text('请扫码加入购物车'), findsOneWidget);
    expect(find.text('请扫码或点「商品选购」添加商品'), findsNothing);
    expect(find.text('去选购商品'), findsNothing);
    expect(find.text('取单'), findsNothing);
    await _shot('v240_portrait_empty_cart');
    await tester.pumpWidget(const SizedBox());
  });

  // ==================== v2.4.1 新增用例 ====================

  testWidgets('v2.4.1 仅首次登录显示服务器地址，登录成功后重新登录只留账号密码', (tester) async {
    var loggedIn = false;
    await _setSize(tester, const Size(390, 844));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: LoginPage(onSuccess: () => loggedIn = true),
      ),
    ));
    await _settle(tester, rounds: 4);

    // 首次安装（未配置过服务器）：显示服务器地址输入框，共 3 个输入框
    expect(AppConfig.serverConfigured, isFalse);
    expect(find.byIcon(Icons.dns), findsOneWidget);
    expect(find.byType(TextField), findsNWidgets(3));

    // 登录失败（如 IP 填错/密码错）：不能标「已配置」，IP 输入框必须保留
    loginOverride = {'code': 1, 'message': '账号或密码错误'};
    await tester.tap(find.text('登录'));
    await _settle(tester, rounds: 6);
    expect(loggedIn, isFalse);
    expect(AppConfig.serverConfigured, isFalse);
    expect(find.byIcon(Icons.dns), findsOneWidget);

    // 登录成功：标记已配置
    loginOverride = null;
    await tester.tap(find.text('登录'));
    await _settle(tester, rounds: 8);
    expect(loggedIn, isTrue);
    expect(AppConfig.serverConfigured, isTrue);

    // 退出后重新进入登录页（模拟重新登录）：只剩账号、密码两个输入框，不再出现 IP 设置
    await tester.pumpWidget(const SizedBox());
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: LoginPage(onSuccess: () {}),
      ),
    ));
    await _settle(tester, rounds: 4);
    expect(find.byIcon(Icons.dns), findsNothing);
    expect(find.byType(TextField), findsNWidgets(2));
    await _shot('v241_login_after_configured');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.4.1 设置页「重新配置服务器地址」：确认后清配置并退出登录', (tester) async {
    AppConfig.serverConfigured = true;
    var loggedOut = false;
    await _setSize(tester, const Size(390, 844));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: SettingsPage(onLogout: () => loggedOut = true),
      ),
    ));
    await _settle(tester, rounds: 6);
    await tester.tap(find.descendant(
        of: find.byType(TabBar), matching: find.text('系统设置')));
    await _settle(tester, rounds: 8);

    final reconfigure = find.text('重新配置服务器地址');
    await tester.scrollUntilVisible(reconfigure, 200,
        scrollable: find.byType(Scrollable).last);
    await _settle(tester, rounds: 2);
    await tester.tap(reconfigure);
    await _settle(tester, rounds: 4);
    expect(find.text('重新配置服务器地址？'), findsOneWidget);

    // 确认「重新配置」：清掉已配置标记并退出登录，下次登录页重新显示 IP 输入框
    await tester.tap(find.widgetWithText(TextButton, '重新配置'));
    await _settle(tester, rounds: 6);
    expect(AppConfig.serverConfigured, isFalse);
    expect(loggedOut, isTrue);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.4.2 新 mili 字标：按背景明暗自适应', (tester) async {
    // 浅色登录页 → 墨青字标版本
    AppConfig.serverConfigured = true;
    await _setSize(tester, const Size(390, 844));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: LoginPage(onSuccess: () {}),
      ),
    ));
    await _settle(tester, rounds: 6);
    final loginLogo = tester.widget<Image>(find.descendant(
        of: find.byType(BrandLogo), matching: find.byType(Image)));
    expect((loginLogo.image as AssetImage).assetName, BrandLogo.onLightAsset);
    await _shot('v242_login_logo_light');
    await tester.pumpWidget(const SizedBox());

    // 深色顶栏 → 白字薄荷点版本
    await _setSize(tester, const Size(1280, 800));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: PosHome(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 8);
    final topAssets = tester
        .widgetList<Image>(find.descendant(
            of: find.byType(BrandLogo), matching: find.byType(Image)))
        .map((i) => (i.image as AssetImage).assetName)
        .toList();
    expect(topAssets, contains(BrandLogo.onDarkAsset));
    expect(topAssets, isNot(contains(BrandLogo.onLightAsset)));
    await _shot('v242_landscape_logo_dark');
    await tester.pumpWidget(const SizedBox());

    // 竖屏顶栏同样用白字版字标
    await _setSize(tester, const Size(390, 844));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: PosHome(onLogout: () {}),
      ),
    ));
    await _settle(tester, rounds: 8);
    final portraitAssets = tester
        .widgetList<Image>(find.descendant(
            of: find.byType(BrandLogo), matching: find.byType(Image)))
        .map((i) => (i.image as AssetImage).assetName)
        .toList();
    expect(portraitAssets, contains(BrandLogo.onDarkAsset));
    await _shot('v242_portrait_logo_dark');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.4.5 扫一扫图标内嵌搜索框：无文字，点击区在输入框内', (tester) async {
    // 竖屏 390
    await pumpCashier(tester, const Size(390, 844));
    expect(find.text('扫一扫'), findsNothing);
    expect(find.byType(ScanIcon), findsOneWidget);
    expect(find.ancestor(of: find.byType(ScanIcon), matching: find.byType(TextField)), findsOneWidget);
    await _shot('v245_portrait_scan_in_field');
    await tester.pumpWidget(const SizedBox());

    // 竖屏窄屏 360：不挤压溢出
    await pumpCashier(tester, const Size(360, 640));
    expect(find.text('扫一扫'), findsNothing);
    expect(find.byType(ScanIcon), findsOneWidget);
    await _shot('v245_portrait_360_scan_in_field');
    await tester.pumpWidget(const SizedBox());

    // 横屏 844
    await pumpCashier(tester, const Size(844, 390));
    expect(find.text('扫一扫'), findsNothing);
    expect(find.byType(ScanIcon), findsOneWidget);
    expect(find.ancestor(of: find.byType(ScanIcon), matching: find.byType(TextField)), findsOneWidget);
    await _shot('v245_landscape_scan_in_field');
    await tester.pumpWidget(const SizedBox());

    // 横屏紧凑 640
    await pumpCashier(tester, const Size(640, 360));
    expect(find.text('扫一扫'), findsNothing);
    expect(find.byType(ScanIcon), findsOneWidget);
    await _shot('v245_landscape_640_scan_in_field');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.4.6 商品无图默认图：灰色淡化 mili 字标占位', (tester) async {
    await pumpCashier(tester, const Size(390, 844));
    expect(find.byType(ProductPlaceholder), findsWidgets);
    expect(find.byIcon(Icons.inventory_2_outlined), findsNothing);
    final ph = tester.widget<ProductPlaceholder>(find.byType(ProductPlaceholder).first);
    expect(ph.width, 86);
    await _shot('v246_portrait_product_placeholder');
    await tester.pumpWidget(const SizedBox());

    await pumpCashier(tester, const Size(844, 390));
    expect(find.byType(ProductPlaceholder), findsWidgets);
    expect(find.byIcon(Icons.inventory_2_outlined), findsNothing);
    await _shot('v246_landscape_product_placeholder');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.4.7 商品图片：有 image 走网络图，无图/加载失败回退灰色字标', (tester) async {
    AppConfig.server = 'http://192.168.1.81:54619';
    // 模型解析 image 字段（缺省为空串，向后兼容旧缓存数据）
    expect(Product.fromJson({'name': 'x', 'image': '/uploads/product/a.jpg'}).image, '/uploads/product/a.jpg');
    expect(Product.fromJson({'name': 'x'}).image, '');
    expect(Product(skuId: 1, skuCode: 's', barCode: 'b', name: 'n', shortName: 'n', salePrice: 1,
        memberPrice: 0, unit: '件', spec: '', categoryName: 'c', pyCode: 'p', manageType: 1,
        stockQty: 0, image: '/uploads/product/a.jpg').toJson()['image'], '/uploads/product/a.jpg');

    // 地址解析：相对路径拼服务器，绝对地址原样使用，空串视为无图
    expect(ProductImage.resolveUrl('/uploads/product/a.jpg'), 'http://192.168.1.81:54619/uploads/product/a.jpg');
    expect(ProductImage.resolveUrl('uploads/product/a.jpg'), 'http://192.168.1.81:54619/uploads/product/a.jpg');
    expect(ProductImage.resolveUrl('https://cdn.example.com/a.jpg'), 'https://cdn.example.com/a.jpg');
    expect(ProductImage.resolveUrl('  '), '');

    // 无图 → 灰色字标占位
    await tester.pumpWidget(const MaterialApp(
        home: Scaffold(body: Center(child: ProductImage(image: '')))));
    expect(find.byType(ProductPlaceholder), findsOneWidget);
    expect(find.byType(Image).evaluate().any((e) => (e.widget as Image).image is NetworkImage), isFalse);

    // 有图 → 用 NetworkImage 加载完整 URL
    await tester.pumpWidget(const MaterialApp(
        home: Scaffold(body: Center(child: ProductImage(image: '/uploads/product/a.jpg')))));
    final urls = tester.widgetList<Image>(find.byType(Image))
        .map((i) => i.image).whereType<NetworkImage>().map((n) => n.url).toList();
    expect(urls, contains('http://192.168.1.81:54619/uploads/product/a.jpg'));

    // 测试环境图片请求失败 → 自动回退灰色字标，不留白块
    await tester.pump(const Duration(milliseconds: 50));
    expect(find.byType(ProductPlaceholder), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('v2.5.0 竖屏四键跟随：商品超屏吸底 + 选中自动滚到操作栏上方', (tester) async {
    await pumpCashier(tester, const Size(390, 844));
    // 连续录入 8 个商品（走搜索框提交条码，与扫码枪同源）
    for (final p in _products) {
      await tester.enterText(find.byType(TextField).first, p['bar_code'] as String);
      await tester.testTextInput.receiveAction(TextInputAction.done);
      await _settle(tester, rounds: 3);
    }
    await _settle(tester, rounds: 6);
    expect(find.text('营业员录入'), findsOneWidget);
    expect(find.text('会员录入'), findsOneWidget);
    for (final key in ['赠送', '改价/打折', '数量', '删除']) {
      expect(find.text(key), findsOneWidget);
    }
    final barTop = tester.getRect(find.text('赠送')).top;
    expect(barTop, greaterThan(500), reason: '商品铺满屏幕时四键应吸在商品区最下方');
    expect(tester.getRect(find.text('赠送')).bottom,
        lessThan(tester.getRect(find.text('应收金额')).top));
    for (var k = 0; k < 14; k++) { await tester.pump(const Duration(seconds: 5)); } // 收起最后一条 SnackBar
    await _settle(tester, rounds: 2);
    await _shot('v250_portrait_follow_toolbar_many');

    // 滚回顶部后再次录入最后一行的商品：自动选中并滚到四键上方
    await tester.drag(find.byType(SingleChildScrollView).first, const Offset(0, 900));
    await _settle(tester, rounds: 4);
    final scrollRect = tester.getRect(find.byType(SingleChildScrollView).first);
    final before = tester.getRect(find.text('清风抽纸 3层100抽').first);
    expect(before.top, greaterThan(scrollRect.bottom), reason: '滚到顶部时最后一行应在视野外');

    await tester.enterText(find.byType(TextField).first, _products.last['bar_code'] as String);
    await tester.testTextInput.receiveAction(TextInputAction.done);
    await _settle(tester, rounds: 8);
    final rowRect = tester.getRect(find.text('清风抽纸 3层100抽').first);
    expect(rowRect.top, greaterThanOrEqualTo(scrollRect.top - 1));
    expect(rowRect.bottom, lessThanOrEqualTo(scrollRect.bottom + 1));
    expect((tester.getRect(find.text('赠送')).top - barTop).abs(), lessThan(2));
    for (var k = 0; k < 14; k++) { await tester.pump(const Duration(seconds: 5)); }
    await _shot('v250_portrait_follow_toolbar_selected');
    await tester.pumpWidget(const SizedBox());
  });
}
