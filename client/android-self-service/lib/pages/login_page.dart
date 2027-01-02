import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../api.dart';
import '../app_version.dart';
import '../config.dart';
import '../numpad.dart';
import '../widgets/brand_logo.dart';

class LoginPage extends StatefulWidget {
  final VoidCallback onSuccess;
  const LoginPage({super.key, required this.onSuccess});

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _serverCtrl = TextEditingController(text: AppConfig.server);
  final _userCtrl = TextEditingController(text: 'admin');
  final _passCtrl = TextEditingController(text: '123456');
  bool _busy = false;
  bool _showPass = false;
  List<dynamic> _stores = [];
  int? _selectedStore;
  bool _isHq = true;

  // v1.6.1 界面：记住密码 / 数字键盘
  bool _remember = true;

  @override
  void initState() {
    super.initState();
    _loadSavedAccount();
    _loadStores();
  }

  /// 记住账号密码：本机保存，下次自动填充
  Future<void> _loadSavedAccount() async {
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getBool('remember') == true) {
      final u = prefs.getString('savedUser');
      final p = prefs.getString('savedPass');
      if (u != null && u.isNotEmpty) setState(() => _userCtrl.text = u);
      if (p != null && p.isNotEmpty) setState(() => _passCtrl.text = p);
      if (mounted) setState(() => _remember = true);
    }
  }
  Future<void> _saveAccount() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('remember', _remember);
    if (_remember) {
      await prefs.setString('savedUser', _userCtrl.text.trim());
      await prefs.setString('savedPass', _passCtrl.text);
    } else {
      await prefs.remove('savedUser');
      await prefs.remove('savedPass');
    }
  }

  /// 拉取门店下拉。未登录时该接口可能 401，失败就用本地已存门店。
  Future<void> _loadStores() async {
    try {
      final data = await Api.storeOptions();
      List<dynamic> list = [];
      if (data is List) {
        list = data;
      } else if (data is Map) {
        list = data['list'] ?? data['options'] ?? [];
      }
      if (!mounted) return;
      setState(() {
        _stores = list;
        if (AppConfig.storeId != null) _selectedStore = AppConfig.storeId;
      });
    } catch (_) {
      // 登录前取不到门店不影响，登录成功后再取
    }
  }

  int _storeIdOf(dynamic s) {
    if (s is Map) {
      final v = s['id'] ?? s['store_id'] ?? s['value'];
      return v is int ? v : int.tryParse('$v') ?? 0;
    }
    return int.tryParse('$s') ?? 0;
  }

  String _storeNameOf(dynamic s) {
    if (s is Map) return '${s['name'] ?? s['store_name'] ?? s['label'] ?? ''}';
    return '$s';
  }

  Future<void> _login() async {
    if (_serverCtrl.text.trim().isEmpty ||
        _userCtrl.text.trim().isEmpty || _passCtrl.text.isEmpty) {
      _toast('请填写服务器地址、账号和密码');
      return;
    }
    setState(() => _busy = true);
    try {
      await AppConfig.saveServer(_serverCtrl.text);
      var data = await Api.login(_userCtrl.text.trim(), _passCtrl.text);
      if (data['needConfirm'] == true) {
        // 同账号在别处登录：收银台已由操作员本机发起，确认后继续，避免空令牌进入主界面
        _toast('该账号在其他位置有登录，已继续登录本机收银台');
        data = await Api.login(_userCtrl.text.trim(), _passCtrl.text, confirm: true);
      }
      final token = '${data['token'] ?? ''}';
      if (token.isEmpty) {
        throw ApiException(-1, '登录未返回有效令牌，请重试');
      }
      await AppConfig.saveToken(token);

      // 解析用户/权限/收银配置（持久化，重启后顶栏收银员姓名仍在）
      await AppConfig.saveUser(Map<String, dynamic>.from(data));
      _isHq = data['isHeadquarters'] == true;
      if (data['limits'] is Map) {
        AppConfig.limits = Map<String, dynamic>.from(data['limits']);
      }
      if (data['config'] is Map) {
        AppConfig.payConfig = Map<String, dynamic>.from(data['config']);
      }

      // 非总部账号：门店由账号决定，无需选择
      if (!_isHq) {
        _selectedStore = data['storeId'] is int ? data['storeId'] : null;
        await AppConfig.saveStore(_selectedStore, '${data['storeName'] ?? ''}');
      } else {
        // 总部账号：必须选一个门店才能收银
        await _loadStores();
        if (_selectedStore == null && _stores.isNotEmpty) {
          _selectedStore = _storeIdOf(_stores.first);
        }
        if (!mounted) return;
        setState(() => _busy = false);
        if (_selectedStore == null) {
          _toast('总部账号收银前请先选择门店');
          return;
        }
        await AppConfig.saveStore(
            _selectedStore, _storeNameOf(_stores.firstWhere(
              (s) => _storeIdOf(s) == _selectedStore,
              orElse: () => {'name': '门店'},
            )));
      }

      // 登录成功后拉一次权限（失败不阻断登录）
      try {
        final p = await Api.perms();
        if (p is Map) {
          final plist = (p['perms'] as List?)?.map((e) => '$e').toList() ?? [];
          await AppConfig.saveUser(AppConfig.user, perms: plist);
        }
      } catch (_) {}

      await _saveAccount();
      if (!mounted) return;
      widget.onSuccess();
    } on ApiException catch (e) {
      _toast(e.message);
    } catch (e) {
      _toast('登录失败：$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _toast(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Container(
        decoration: const BoxDecoration(
          gradient: LinearGradient(
            begin: Alignment.topCenter,
            end: Alignment.bottomCenter,
            colors: [Color(0xFFE8F5F3), Color(0xFFF7FAF9)],
          ),
        ),
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(mainAxisSize: MainAxisSize.min, children: [
                // v1.2.0：透明底 mili 字标，浅色渐变背景用品牌红实心渐变版
                const BrandLogo(onDark: false, width: 184),
                const SizedBox(height: 12),
                Text('V$appVersion',
                    style: const TextStyle(fontSize: 12, color: Color(0xFF5A6B68))),
                const SizedBox(height: 24),
                // 登录方式 tab（手机号登录需后台开通，账号登录为真实入口）
                Row(children: [
                  Expanded(child: InkWell(
                    onTap: () => _toast('本系统使用商户号+员工号登录，手机号登录需后台开通'),
                    child: const Padding(padding: EdgeInsets.symmetric(vertical: 10),
                      child: Text('手机号登录', textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 15, color: Colors.grey))),
                  )),
                  Expanded(child: Column(children: [
                    const Padding(padding: EdgeInsets.symmetric(vertical: 10),
                      child: Text('账号登录', style: TextStyle(fontSize: 16, color: _primary, fontWeight: FontWeight.bold))),
                    Container(height: 2, color: _primary),
                  ])),
                ]),
                const SizedBox(height: 16),
                // 三个输入框
                TextField(controller: _serverCtrl,
                  decoration: const InputDecoration(
                    hintText: '服务器地址（内网 IP）',
                    prefixIcon: Icon(Icons.dns, color: _primary),
                    filled: true, fillColor: Colors.white, border: OutlineInputBorder()),
                  onTap: () => _focus = 0),
                const SizedBox(height: 8),
                TextField(controller: _userCtrl,
                  decoration: const InputDecoration(
                    hintText: '请输入员工号',
                    prefixIcon: Icon(Icons.person, color: _primary),
                    filled: true, fillColor: Colors.white, border: OutlineInputBorder()),
                  onTap: () => _focus = 1),
                const SizedBox(height: 8),
                TextField(controller: _passCtrl, obscureText: !_showPass,
                  decoration: InputDecoration(
                    hintText: '请输入密码',
                    prefixIcon: const Icon(Icons.lock, color: _primary),
                    filled: true, fillColor: Colors.white, border: const OutlineInputBorder(),
                    suffixIcon: IconButton(
                      icon: Icon(_showPass ? Icons.visibility_off : Icons.visibility, color: Colors.grey),
                      onPressed: () => setState(() => _showPass = !_showPass))),
                  onTap: () => _focus = 2,
                  onSubmitted: (_) => _login()),
                const SizedBox(height: 8),
                Row(children: [
                  SizedBox(width: 120, child: CheckboxListTile(
                    dense: true, contentPadding: EdgeInsets.zero,
                    value: _remember,
                    onChanged: (v) => setState(() => _remember = v ?? false),
                    title: const Text('记住密码', style: TextStyle(fontSize: 12)))),
                  const SizedBox(width: 8),
                  SizedBox(width: 120, child: CheckboxListTile(
                    dense: true, contentPadding: EdgeInsets.zero,
                    value: false,
                    onChanged: (v) => _toast('自动登录需后台开通，暂不支持'),
                    title: const Text('自动登录', style: TextStyle(fontSize: 12)))),
                ]),
                if (_isHq && _stores.isNotEmpty) ...[
                  const SizedBox(height: 6),
                  DropdownButtonFormField<int>(
                    value: _selectedStore,
                    decoration: const InputDecoration(
                      hintText: '选择收银门店', prefixIcon: Icon(Icons.store, color: _primary),
                      filled: true, fillColor: Colors.white, border: OutlineInputBorder()),
                    items: _stores.map((s) {
                      final id = _storeIdOf(s);
                      return DropdownMenuItem<int>(value: id, child: Text(_storeNameOf(s)));
                    }).toList(),
                    onChanged: (v) => setState(() => _selectedStore = v),
                  ),
                ],
                const SizedBox(height: 10),
                // 数字键盘（布局对齐真机截图）
                NumPad(
                  primary: _primary,
                  onInput: _onPadInput,
                  onBackspace: _onPadBackspace,
                  onClear: _onPadClear,
                  onDone: _busy ? null : _login,
                  doneLabel: '登录',
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }

  // 当前聚焦的输入框：0 服务器 1 账号 2 密码
  int _focus = 2;
  TextEditingController get _focusCtrl =>
      _focus == 0 ? _serverCtrl : (_focus == 1 ? _userCtrl : _passCtrl);
  void _onPadInput(String ch) {
    final c = _focusCtrl;
    c.text = c.text + ch;
  }
  void _onPadBackspace() {
    final c = _focusCtrl;
    if (c.text.isNotEmpty) c.text = c.text.substring(0, c.text.length - 1);
  }
  void _onPadClear() => _focusCtrl.clear();

  static const Color _primary = Color(0xFF00897B);
}
