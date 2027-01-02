// v1.2.0 自助收银台品牌 logo 替换核验：渲染竖屏登录页（首次初始化 / 已配置 / 旧版登录页），
// 确认深色头部使用白字字标、浅色背景使用品牌红渐变字标，且无溢出。
// 仅用于开发期核验，不参与打包。
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:mili_self_pos_app/config.dart';
import 'package:mili_self_pos_app/pages/login_page.dart';
import 'package:mili_self_pos_app/pages/self_init_page.dart';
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

Future<void> _settle(WidgetTester tester, {int rounds = 8}) async {
  for (var i = 0; i < rounds; i++) {
    await tester.pump(const Duration(milliseconds: 100));
  }
  final e = tester.takeException();
  expect(e, isNull, reason: '界面渲染异常（含布局溢出）：$e');
}


/// 预热两张字标素材，避免 golden 截图时图片仍在异步解码导致空白
Future<void> _warmLogo(WidgetTester tester) async {
  await tester.runAsync(() async {
    final ctx = tester.element(find.byType(BrandLogo).first);
    await precacheImage(const AssetImage(BrandLogo.onDarkAsset), ctx);
    await precacheImage(const AssetImage(BrandLogo.onLightAsset), ctx);
  });
  await tester.pump();
  await tester.pump(const Duration(milliseconds: 100));
}

Future<void> _shot(String name) async {
  await expectLater(find.byKey(_rootKey), matchesGoldenFile('preview/$name.png'));
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUpAll(() async {
    await _loadFonts();
  });

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    SelfConfig.configured = false;
    SelfConfig.server = SelfConfig.defaultServer;
    SelfConfig.username = '';
    AppConfig.token = null;
    AppConfig.storeId = null;
    AppConfig.storeName = null;
  });

  testWidgets('首次初始化竖屏：深色品牌头部使用白字字标', (tester) async {
    await _setSize(tester, const Size(412, 915));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: SelfInitPage(firstSetup: true, onReady: () {}),
      ),
    ));
    await _settle(tester);
    final logo = tester.widget<Image>(find.descendant(
        of: find.byType(BrandLogo), matching: find.byType(Image)));
    expect((logo.image as AssetImage).assetName, BrandLogo.onDarkAsset);
    await _warmLogo(tester);
    await _settle(tester, rounds: 4);
    await _shot('self_init_portrait');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('已配置服务器竖屏登录：不显示 IP 录入，白字字标氛围一致', (tester) async {
    SharedPreferences.setMockInitialValues({'self_server': 'http://192.168.1.81:54619'});
    SelfConfig.configured = true;
    SelfConfig.server = 'http://192.168.1.81:54619';
    SelfConfig.username = '001';
    await _setSize(tester, const Size(412, 915));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: SelfInitPage(firstSetup: false, onReady: () {}),
      ),
    ));
    await _settle(tester);
    expect(find.text('服务器地址'), findsNothing);
    expect(find.text('收银员登录'), findsOneWidget);
    await _warmLogo(tester);
    await _settle(tester, rounds: 4);
    await _shot('self_login_configured_portrait');
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('旧版浅色登录页：背景自适应为品牌红渐变字标', (tester) async {
    await _setSize(tester, const Size(412, 915));
    await tester.pumpWidget(RepaintBoundary(
      key: _rootKey,
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: _theme,
        home: LoginPage(onSuccess: () {}),
      ),
    ));
    await _settle(tester);
    final logo = tester.widget<Image>(find.descendant(
        of: find.byType(BrandLogo), matching: find.byType(Image)));
    expect((logo.image as AssetImage).assetName, BrandLogo.onLightAsset);
    await _warmLogo(tester);
    await _settle(tester, rounds: 4);
    await _shot('self_legacy_login_portrait');
    await tester.pumpWidget(const SizedBox());
  });
}
