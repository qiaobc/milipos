import 'package:flutter/material.dart';
import '../api.dart';
import '../app_version.dart';
import '../config.dart';
import '../self_api.dart';
import '../self_config.dart';
import '../self_theme.dart';

/// 首次初始化（可填服务器地址）/ 日常登录（不显示地址录入）页
/// - firstSetup = true ：首次使用或设置里「重新配置」后，填写服务器地址 + 工号 + 密码
/// - firstSetup = false：已配置过地址，每次启动只要求输入工号 + 密码，不显示 IP 录入
class SelfInitPage extends StatefulWidget {
  final VoidCallback onReady;
  final bool firstSetup;
  const SelfInitPage({super.key, required this.onReady, this.firstSetup = false});

  @override
  State<SelfInitPage> createState() => _SelfInitPageState();
}

class _SelfInitPageState extends State<SelfInitPage> {
  late bool _firstSetup;
  late final TextEditingController _serverCtrl;
  final _userCtrl = TextEditingController();
  final _passCtrl = TextEditingController();
  bool _showPass = false;
  bool _busy = false;
  DateTime? _lastSubmit;
  String? _error;

  @override
  void initState() {
    super.initState();
    _firstSetup = widget.firstSetup || !SelfConfig.configured;
    _serverCtrl = TextEditingController(
      text: _firstSetup ? (SelfConfig.configured ? SelfConfig.server : SelfConfig.defaultServer) : '',
    );
    // 记住上次登录工号，密码每次都必须重新输入
    _userCtrl.text = SelfConfig.username;
  }

  @override
  void dispose() {
    _serverCtrl.dispose();
    _userCtrl.dispose();
    _passCtrl.dispose();
    super.dispose();
  }

  Future<void> _connect() async {
    final now = DateTime.now();
    if (_busy || (_lastSubmit != null && now.difference(_lastSubmit!).inMilliseconds < 2000)) {
      return;
    }
    _lastSubmit = now;
    setState(() => _error = null);

    // 1) 服务器地址：仅首次初始化/重新配置时校验输入；日常登录沿用已保存地址
    final String server;
    if (_firstSetup) {
      final normalized = SelfConfig.normalizeServer(_serverCtrl.text);
      if (normalized == null) {
        setState(() => _error = '服务器地址格式不正确\n请输入内网地址，例如 192.168.1.81:54619\n检查后重新连接');
        return;
      }
      server = normalized;
    } else {
      server = SelfConfig.server;
    }

    final user = _userCtrl.text.trim();
    final pass = _passCtrl.text;
    if (user.isEmpty || pass.isEmpty) {
      setState(() => _error = '请填写收银工号与登录密码\n密码为该工号在后台的登录密码\n填写后点击登录');
      return;
    }

    setState(() => _busy = true);
    try {
      // 登录前只把地址/设备标识放进内存，不落盘；登录成功才保存配置
      AppConfig.server = server;
      AppConfig.clientId = SelfConfig.clientId;
      AppConfig.token = null;

      var data = await Api.login(user, pass);
      if (data['needConfirm'] == true) {
        data = await Api.login(user, pass, confirm: true);
      }
      final token = SelfApi.strOf(data['token']);
      if (token.isEmpty) {
        throw ApiException(-1, '登录未返回有效令牌');
      }
      final storeId = data['storeId'] is int ? data['storeId'] as int : null;
      final storeName = data['storeName'] != null ? '${data['storeName']}' : null;

      // 登录成功后才保存服务器地址与工号（令牌仅存内存，下次启动需重新登录）
      await SelfConfig.saveConnection(
        server: server,
        user: user,
        tokenValue: token,
        newStoreId: storeId,
        newStoreName: storeName,
      );

      // 预加载支付方式与商品，确保进主界面即可用
      await SelfApi.loadPayMethods();
      await SelfApi.loadProducts();

      if (!mounted) return;
      _passCtrl.clear();
      widget.onReady();
    } catch (e) {
      if (mounted) {
        setState(() => _error = SelfErrorText.of(e, scene: '登录'));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _switchToReconfigure() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('重新配置服务器地址'),
        content: const Text('将清除本机保存的服务器地址与收银工号，需要重新填写 IP 地址和账号密码。确定继续吗？'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('取消')),
          TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('重新配置')),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await SelfConfig.resetServer();
    if (!mounted) return;
    setState(() {
      _firstSetup = true;
      _error = null;
      _passCtrl.clear();
      _serverCtrl.text = SelfConfig.defaultServer;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: SelfColors.pageBg,
      body: Column(
        children: [
          // 顶部 180dp 品牌块
          Container(
            height: 180,
            color: SelfColors.brandInk,
            child: Center(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  selfLogo(height: 40),
                  const SizedBox(height: 10),
                  const Text('米粒自助收银台',
                      style: TextStyle(fontSize: 20, fontWeight: FontWeight.w600, color: SelfColors.onDark)),
                  const SizedBox(height: 6),
                  Text('V$appVersion',
                      style: const TextStyle(fontSize: 12, color: SelfColors.onDarkSub)),
                ],
              ),
            ),
          ),
          Expanded(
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
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(_firstSetup ? '设备初始化' : '收银员登录',
                        style: const TextStyle(
                            fontSize: 16, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
                    const SizedBox(height: 12),
                    if (_firstSetup) ...[
                      const Text('服务器地址', style: SelfText.label),
                      const SizedBox(height: 6),
                      SelfTextField(
                        controller: _serverCtrl,
                        hint: '例如 192.168.1.81:54619',
                        keyboardType: TextInputType.url,
                        onChanged: (v) {
                          // 输入 192.168.1.81:54619 自动补 http://
                          if (v.startsWith(RegExp(r'\d')) && !v.contains('://')) {
                            _serverCtrl.value = TextEditingValue(
                              text: 'http://$v',
                              selection: TextSelection.collapsed(offset: v.length + 7),
                            );
                          }
                        },
                      ),
                      const SizedBox(height: 12),
                    ] else ...[
                      // 已配置服务器：不再显示 IP 录入，仅只读展示当前连接地址
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(
                          color: SelfColors.pageBg,
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: SelfColors.lineSoft),
                        ),
                        child: Row(children: [
                          const Icon(Icons.dns_outlined, size: 18, color: SelfColors.textMuted),
                          const SizedBox(width: 8),
                          const Text('服务器', style: SelfText.hint),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              SelfConfig.server,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: const TextStyle(fontSize: 13, color: SelfColors.textSub),
                            ),
                          ),
                        ]),
                      ),
                      const SizedBox(height: 12),
                    ],
                    const Text('收银工号', style: SelfText.label),
                    const SizedBox(height: 6),
                    SelfTextField(
                      controller: _userCtrl,
                      hint: '后台可登录账号',
                      keyboardType: TextInputType.text,
                    ),
                    const SizedBox(height: 12),
                    const Text('登录密码（必填）', style: SelfText.label),
                    const SizedBox(height: 6),
                    SelfTextField(
                      controller: _passCtrl,
                      hint: '请输入登录密码',
                      obscureText: !_showPass,
                      keyboardType: TextInputType.visiblePassword,
                      onSubmitted: (_) => _connect(),
                      suffix: IconButton(
                        icon: Icon(_showPass ? Icons.visibility_off : Icons.visibility,
                            color: SelfColors.textMuted),
                        onPressed: () => setState(() => _showPass = !_showPass),
                      ),
                    ),
                    const SizedBox(height: 8),
                    const Text('请输入该工号在后台的登录密码', style: SelfText.hint),
                    if (_error != null) ...[
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: const Color(0xFFFFEBEE),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(_error!,
                            style: const TextStyle(
                                fontSize: 14, color: SelfColors.amountRed, height: 1.45)),
                      ),
                    ],
                    const SizedBox(height: 24),
                    SelfPrimaryButton(
                      label: _firstSetup ? '连接并进入' : '登录并进入',
                      loading: _busy,
                      onPressed: _connect,
                    ),
                    const SizedBox(height: 12),
                    const Center(
                      child: Text('密码仅用于本次登录，不会保存在本机；每次启动需重新输入',
                          textAlign: TextAlign.center, style: SelfText.hint),
                    ),
                    if (!_firstSetup) ...[
                      const SizedBox(height: 4),
                      Center(
                        child: TextButton(
                          onPressed: _busy ? null : _switchToReconfigure,
                          child: const Text('服务器地址如有变更，点此重新配置', style: SelfText.label),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
