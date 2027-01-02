import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'app_orientation.dart';
import 'config.dart';
import 'pages/login_page.dart';
import 'pages/pos_page.dart';
import 'widgets/brand_logo.dart';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // v2.1.0 单包横竖屏：不再按手机/平板锁死方向。
  // 默认跟随系统自动旋转，收银台内可点击旋转按钮一键切横/竖屏并记住（见 AppOrientation）。
  await AppOrientation.load();
  await AppOrientation.apply();
  await AppConfig.load();
  // v2.3.0：默认系统栏样式与启动页/顶栏一致（透明状态栏 + 浅色图标）；
  // 各页 AnnotatedRegion 优先级更高，可为浅色 AppBar 单独覆写。
  SystemChrome.setSystemUIOverlayStyle(const SystemUiOverlayStyle(
    statusBarColor: Colors.transparent,
    systemStatusBarContrastEnforced: false,
    statusBarIconBrightness: Brightness.light,
    systemNavigationBarColor: Color(0xFFFFFFFF),
    systemNavigationBarIconBrightness: Brightness.dark,
  ));
  runApp(const PosApp());
}

class PosApp extends StatelessWidget {
  const PosApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '零售收银台',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: const Color(0xFF00695C)),
        useMaterial3: true,
        fontFamily: null, // 用系统默认中文字体，兼容安卓7
      ),
      home: const AuthGate(),
    );
  }
}

/// 根据登录状态决定进登录页还是收银主页
class AuthGate extends StatefulWidget {
  const AuthGate({super.key});
  @override
  State<AuthGate> createState() => _AuthGateState();
}

class _AuthGateState extends State<AuthGate> {
  bool _checking = true;
  bool _loggedIn = false;

  @override
  void initState() {
    super.initState();
    _check();
  }

  Future<void> _check() async {
    // 有令牌先进主页，token 失效由接口层拦截后回到登录页
    setState(() {
      _loggedIn = AppConfig.isLoggedIn;
      _checking = false;
    });
  }

  void _onLoginSuccess() => setState(() => _loggedIn = true);
  void _onLogout() => setState(() => _loggedIn = false);

  @override
  Widget build(BuildContext context) {
    if (_checking) {
      // 与原生启动画面同色同构图，消除白→深闪烁
      return Scaffold(
        backgroundColor: const Color(0xFF0F1C22),
        body: Center(
          child: BrandLogo(onDark: true, width: 188),
        ),
      );
    }
    return _loggedIn
        ? PosHome(onLogout: _onLogout)
        : LoginPage(onSuccess: _onLoginSuccess);
  }
}
