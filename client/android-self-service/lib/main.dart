import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'app_version.dart';
import 'pages/self_home.dart';
import 'pages/self_init_page.dart';
import 'self_config.dart';
import 'self_theme.dart';
import 'widgets/brand_logo.dart';

/// 自助机前后台生命周期通知（支付轮询暂停/回前台立即查）
final ValueNotifier<AppLifecycleState> selfLifecycle =
    ValueNotifier<AppLifecycleState>(AppLifecycleState.resumed);

/// 全局「结果未知」标记：出现后禁止重新初始化、自动重开单或清车
final ValueNotifier<bool> selfUnknownResult = ValueNotifier<bool>(false);

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // 自助机竖屏锁定
  await SystemChrome.setPreferredOrientations([
    DeviceOrientation.portraitUp,
    DeviceOrientation.portraitDown,
  ]);
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: SelfColors.brandInk,
    statusBarIconBrightness: Brightness.light,
    systemNavigationBarColor: SelfColors.pageBg,
    systemNavigationBarIconBrightness: Brightness.dark,
  ));
  await SelfConfig.load();
  runApp(const SelfPosApp());
}

class SelfPosApp extends StatefulWidget {
  const SelfPosApp({super.key});

  @override
  State<SelfPosApp> createState() => _SelfPosAppState();
}

class _SelfPosAppState extends State<SelfPosApp> with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    selfLifecycle.value = state;
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '米粒自助收银台',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: SelfColors.cta),
        useMaterial3: true,
        fontFamily: null, // 系统默认中文字体，兼容安卓 7
        scaffoldBackgroundColor: SelfColors.pageBg,
      ),
      home: const SelfSplashGate(),
    );
  }
}

/// Flutter 首帧与原生 launch_background 同色同构图，消除白→深闪烁
class SelfSplashGate extends StatefulWidget {
  const SelfSplashGate({super.key});
  @override
  State<SelfSplashGate> createState() => _SelfSplashGateState();
}

class _SelfSplashGateState extends State<SelfSplashGate> {
  bool _ready = false;

  @override
  void initState() {
    super.initState();
    Future.delayed(const Duration(milliseconds: 350), () {
      if (mounted) setState(() => _ready = true);
    });
  }

  @override
  Widget build(BuildContext context) {
    if (!_ready) {
      return Scaffold(
        backgroundColor: SelfColors.brandInk,
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              // v1.2.0：透明底 mili 字标（墨黑启动底用白字版）
              const BrandLogo(onDark: true, width: 188),
              const SizedBox(height: 28),
              const Text('米粒自助收银台',
                  style: TextStyle(fontSize: 16, color: SelfColors.onDark)),
              const SizedBox(height: 8),
              Text('V$appVersion',
                  style: const TextStyle(fontSize: 12, color: SelfColors.onDarkSub)),
            ],
          ),
        ),
      );
    }
    // 每次启动都必须重新登录：已配置过服务器地址则只要求账号密码（不显示 IP 录入），
    // 首次使用或设置里「重新配置」后才进入带服务器地址的初始化页
    if (!SelfConfig.configured || !SelfConfig.isReady) {
      return SelfInitPage(
        firstSetup: !SelfConfig.configured,
        onReady: () => _goHome(context),
      );
    }
    return SelfHome(onReinit: () => _goAuth(context));
  }

  void _goAuth(BuildContext context) {
    if (!mounted) return;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute(
        builder: (_) => SelfInitPage(
          firstSetup: !SelfConfig.configured,
          onReady: () => _goHome(context),
        ),
      ),
    );
  }

  void _goHome(BuildContext context) {
    if (!mounted) return;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute(builder: (_) => SelfHome(onReinit: () => _goAuth(context))),
    );
  }
}
