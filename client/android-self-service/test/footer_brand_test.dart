// v1.2.5 自助竖屏底部长方形品牌条 + 十连击隐藏设置入口核验。
// 仅用于开发期核验，不参与打包。
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:mili_self_pos_app/config.dart';
import 'package:mili_self_pos_app/pages/self_home.dart';
import 'package:mili_self_pos_app/self_config.dart';
import 'package:mili_self_pos_app/self_theme.dart';
import 'package:mili_self_pos_app/widgets/brand_logo.dart';

final GlobalKey _rootKey = GlobalKey();

Future<void> _loadFonts() async {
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
      colorScheme: ColorScheme.fromSeed(seedColor: SelfColors.cta),
      useMaterial3: true,
      fontFamily: 'SimHei',
      scaffoldBackgroundColor: SelfColors.pageBg,
    );

Future<void> _setSize(WidgetTester tester, Size size) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
}

Future<void> _settle(WidgetTester tester, {int rounds = 6}) async {
  for (var i = 0; i < rounds; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  final e = tester.takeException();
  expect(e, isNull, reason: '界面渲染异常（含布局溢出）：$e');
}

/// 假后台：返回空商品/支付方式，让 SelfHome 稳定进入可截图状态
class _FakeOverrides extends HttpOverrides {
  @override
  HttpClient createHttpClient(SecurityContext? context) => _FakeClient();
}

class _FakeClient implements HttpClient {
  @override
  Future<HttpClientRequest> openUrl(String method, Uri url) =>
      Future.value(_FakeRequest(method, url));
  @override
  void close({bool force = false}) {}
  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

class _FakeRequest implements HttpClientRequest {
  final String method;
  final Uri url;
  final HttpHeaders headers = _FakeHeaders();
  _FakeRequest(this.method, this.url);
  @override
  Future<void> addStream(Stream<List<int>> stream) async {}
  @override
  Future<HttpClientResponse> close() async {
    final body = utf8.encode(jsonEncode({'list': [], 'total': 0, 'pages': 0}));
    return _FakeResponse(body);
  }
  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

class _FakeHeaders implements HttpHeaders {
  @override
  void set(String name, Object value, {bool preserveHeaderCase = false}) {}
  @override
  void forEach(void Function(String name, List<String> values) action) {}
  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

class _FakeResponse extends Stream<List<int>> implements HttpClientResponse {
  final List<int> body;
  _FakeResponse(this.body);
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
  StreamSubscription<List<int>> listen(void Function(List<int> event)? onData,
          {Function? onError, void Function()? onDone, bool? cancelOnError}) =>
      Stream<List<int>>.fromIterable([body]).listen(onData,
          onError: onError, onDone: onDone, cancelOnError: cancelOnError);
  @override
  dynamic noSuchMethod(Invocation invocation) => null;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    HttpOverrides.global = _FakeOverrides();
    await _loadFonts();
  });

  setUp(() {
    SharedPreferences.setMockInitialValues({'self_server': 'http://192.168.1.81:54619'});
    SelfConfig.configured = true;
    SelfConfig.server = 'http://192.168.1.81:54619';
    SelfConfig.username = '001';
    AppConfig.token = 'fake-token';
  });

  testWidgets('自助竖屏底部小长方形 logo + 连续点击 10 次进入设备设置', (tester) async {
    await _setSize(tester, const Size(412, 915));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: SelfHome(onReinit: () {}),
      ),
    ));
    await _settle(tester, rounds: 8);
    final ctx = tester.element(find.byType(BrandLogo).first);
    await tester.runAsync(() async {
      await precacheImage(const AssetImage(BrandLogo.onLightAsset), ctx);
    });
    await _settle(tester, rounds: 3);

    final brand = find.byKey(const Key('self_footer_brand'));
    expect(brand, findsOneWidget);
    expect(find.text('米粒自助收银'), findsOneWidget);
    final rect = tester.getRect(brand);
    expect(rect.height, lessThanOrEqualTo(32), reason: '底部 logo 条不应占用太多纵向空间');
    expect(rect.width, lessThan(220), reason: '应为小尺寸长方形，不是整行通栏大图标');
    final bottomBar = tester.getRect(find.text('去结算'));
    expect(rect.top, greaterThan(bottomBar.bottom), reason: '品牌条应位于底部结算栏之下');
    await expectLater(find.byKey(_rootKey), matchesGoldenFile('preview/self_home_footer_brand.png'));

    // 连续点击 10 次打开隐藏设置页
    for (var k = 0; k < 10; k++) {
      await tester.tap(brand);
      await tester.pump(const Duration(milliseconds: 50));
    }
    await _settle(tester, rounds: 6);
    expect(find.text('设备设置'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
