import 'dart:async';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../api.dart';
import '../app_version.dart';
import '../main.dart' show selfUnknownResult;
import '../models.dart';
import '../self_api.dart';
import '../self_config.dart';
import '../self_theme.dart';

/// 十连击进入的隐藏设置页
class SelfSettingsPage extends StatefulWidget {
  const SelfSettingsPage({super.key});

  @override
  State<SelfSettingsPage> createState() => _SelfSettingsPageState();
}

class _SelfSettingsPageState extends State<SelfSettingsPage> {
  final _bagCtrl = TextEditingController(text: SelfConfig.bagCode);
  bool _busy = false;
  String? _msg;
  bool _bagTested = false;
  Product? _bagTestedProduct;
  List<Map<String, dynamic>> _stores = [];
  int? _selectedStore;
  Timer? _idleTimer;
  DateTime _lastAction = DateTime.now();
  bool _closing = false;

  @override
  void initState() {
    super.initState();
    _selectedStore = SelfConfig.storeId;
    _loadStores();
    _idleTimer = Timer.periodic(const Duration(seconds: 2), (_) {
      if (!mounted || _closing) return;
      if (DateTime.now().difference(_lastAction).inSeconds >= 120) {
        _closing = true;
        Navigator.of(context).pop();
      }
    });
  }

  @override
  void dispose() {
    _idleTimer?.cancel();
    _bagCtrl.dispose();
    super.dispose();
  }

  void _touch() => _lastAction = DateTime.now();

  Future<void> _loadStores() async {
    try {
      final list = await SelfApi.loadStores();
      if (mounted) setState(() => _stores = list);
    } catch (_) {}
  }

  Future<bool> _confirmLeave() async {
    if (_bagCtrl.text.trim() == SelfConfig.bagCode) {
      return true;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('放弃未保存的修改？'),
        content: const Text('购物袋编码有未保存的修改，返回后这些修改将丢失。'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('继续编辑')),
          TextButton(onPressed: () => Navigator.of(ctx).pop(true), child: const Text('放弃并返回')),
        ],
      ),
    );
    return ok == true;
  }

  Future<void> _testBag() async {
    _touch();
    final code = _bagCtrl.text.trim();
    if (code.isEmpty) {
      setState(() {
        _bagTested = false;
        _bagTestedProduct = null;
        _msg = '请输入商品编码\n按 bar_code / sku_code 精确匹配\n测试读取成功后才能保存';
      });
      return;
    }
    setState(() => _busy = true);
    try {
      final p = await SelfApi.byCode(code);
      if (!mounted) return;
      setState(() {
        _bagTested = true;
        _bagTestedProduct = p;
        _msg = '测试成功：${p.name}（${yuan(p.salePrice)}）\n可点击「保存编码」生效';
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _bagTested = false;
        _bagTestedProduct = null;
        _msg = '测试读取失败：未找到该商品\n请核对 bar_code / sku_code 后重试\n测试成功前无法保存';
      });
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _clearCache() async {
    _touch();
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('self_cached_products');
    await prefs.remove('self_cached_pay_methods');
    if (!mounted) return;
    setState(() => _msg = '本地缓存已清除\n连接信息与购物车不受影响\n可继续使用');
  }

  /// 退出登录：保留服务器地址，返回登录页重新输入账号密码
  Future<void> _logout() async {
    _touch();
    if (selfUnknownResult.value) {
      setState(() => _msg = '当前存在结果未知的交易\n请先联系工作人员核查\n为保障资金安全，暂不可退出登录');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('退出登录？'),
        content: const Text('退出后需重新输入收银工号与密码登录，服务器地址会保留；当前购物车不会保存。确定退出？'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('取消')),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('退出登录', style: TextStyle(color: SelfColors.amountRed)),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await Api.logout();
    } catch (_) {
      // 后台退出失败不影响本机退出
    }
    await SelfConfig.clearSession();
    if (!mounted) return;
    Navigator.of(context).popUntil((route) => route.isFirst);
  }

  /// 重新配置：清除服务器地址与账号，返回首次初始化页重新填写 IP 地址
  Future<void> _reconfigure() async {
    _touch();
    if (selfUnknownResult.value) {
      setState(() => _msg = '当前存在结果未知的交易\n请先联系工作人员核查\n为保障资金安全，暂不可重新配置');
      return;
    }
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('重新配置服务器地址？'),
        content: const Text('将清除本机服务器地址与收银工号，返回初始化页重新填写 IP 地址、工号与密码；当前购物车不会保存。确定继续？'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('取消')),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('重新配置', style: TextStyle(color: SelfColors.amountRed)),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    try {
      await Api.logout();
    } catch (_) {
      // 后台退出失败不影响本机重新配置
    }
    await SelfConfig.resetServer();
    selfUnknownResult.value = false;
    if (!mounted) return;
    Navigator.of(context).popUntil((route) => route.isFirst);
  }

  @override
  Widget build(BuildContext context) {
    return Listener(
      onPointerDown: (_) => _touch(),
      child: Scaffold(
        backgroundColor: SelfColors.pageBg,
        appBar: AppBar(
          backgroundColor: SelfColors.brandInk,
          title: const Text('设备设置',
              style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600, color: SelfColors.onDark)),
          iconTheme: const IconThemeData(color: SelfColors.onDark),
          leading: BackButton(
            color: SelfColors.onDark,
            onPressed: () async {
              _touch();
              if (await _confirmLeave() && mounted) Navigator.of(context).pop();
            },
          ),
        ),
        body: SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                _card(title: '连接配置', children: [
                  _infoRow('服务器地址', SelfConfig.server),
                  const Divider(height: 1, color: SelfColors.lineSoft),
                  _infoRow('收银工号', SelfConfig.username.isEmpty ? '未登录' : SelfConfig.username),
                  if (_stores.isNotEmpty) ...[
                    const Divider(height: 1, color: SelfColors.lineSoft),
                    const SizedBox(height: 12),
                    const Text('切换门店', style: SelfText.label),
                    const SizedBox(height: 6),
                    Container(
                      height: 48,
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      decoration: BoxDecoration(
                        color: SelfColors.card,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: SelfColors.line),
                      ),
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<int?>(
                          isExpanded: true,
                          value: _selectedStore,
                          hint: const Text('选择收银门店', style: SelfText.hint),
                          items: [
                            const DropdownMenuItem<int?>(value: null, child: Text('跟随账号默认门店')),
                            ..._stores.map((s) {
                              final id = s['id'] ?? s['store_id'] ?? s['value'];
                              final int? iv = id is int ? id : int.tryParse('$id');
                              return DropdownMenuItem<int?>(
                                value: iv,
                                child: Text('${s['name'] ?? s['store_name'] ?? s['label'] ?? iv}'),
                              );
                            }),
                          ],
                          onChanged: (v) async {
                            _touch();
                            setState(() => _selectedStore = v);
                            await SelfConfig.saveStore(v, v == null ? null : '门店 $v');
                          },
                        ),
                      ),
                    ),
                    const SizedBox(height: 8),
                  ],
                  const Divider(height: 1, color: SelfColors.lineSoft),
                  _actionRow('重新配置', '重新填写服务器 IP 地址、收银工号与密码', _reconfigure),
                ]),
                const SizedBox(height: 12),
                _card(title: '购物袋配置', children: [
                  const Text('商品编码（bar_code / sku_code）', style: SelfText.label),
                  const SizedBox(height: 6),
                  SelfTextField(
                    controller: _bagCtrl,
                    hint: '留空则按名称自动匹配「购物袋」',
                    onChanged: (v) {
                      _touch();
                      setState(() {
                        _bagTested = false;
                        _bagTestedProduct = null;
                      });
                    },
                  ),
                  const SizedBox(height: 12),
                  Row(children: [
                    Expanded(
                      child: SizedBox(
                        height: 48,
                        child: OutlinedButton(
                          onPressed: _busy ? null : _testBag,
                          child: const Text('测试读取', style: SelfText.body),
                        ),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: SelfPrimaryButton(
                        label: '保存编码',
                        onPressed: _bagTested && _bagTestedProduct != null
                            ? () async {
                                _touch();
                                await SelfConfig.saveBagCode(_bagCtrl.text.trim());
                                if (mounted) setState(() => _msg = '购物袋编码已保存');
                              }
                            : null,
                      ),
                    ),
                  ]),
                  if (_bagTestedProduct != null) ...[
                    const SizedBox(height: 8),
                    Text('匹配：${_bagTestedProduct!.name} · ${yuan(_bagTestedProduct!.salePrice)}',
                        style: const TextStyle(fontSize: 14, color: SelfColors.success)),
                  ],
                  if (SelfConfig.bagCode.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    TextButton(
                      onPressed: () async {
                        _touch();
                        await SelfConfig.saveBagCode('');
                        _bagCtrl.clear();
                        setState(() => _bagTested = false);
                      },
                      child: const Text('恢复按名称自动匹配', style: SelfText.label),
                    ),
                  ],
                ]),
                const SizedBox(height: 12),
                _card(title: '设备与调试', children: [
                  _actionRow('版本号', 'V$appVersion', null),
                  _actionRow('清除缓存', '仅清本地商品/支付方式缓存', _clearCache),
                  _actionRow('退出登录', '退出当前收银员，保留服务器地址，需重新输入账号密码', _logout,
                      textColor: SelfColors.amountRed),
                ]),
                if (_msg != null) ...[
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: SelfColors.card,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(_msg!,
                        style: const TextStyle(fontSize: 14, color: SelfColors.textSub, height: 1.45)),
                  ),
                ],
                const SizedBox(height: 16),
                const Center(child: Text('120 秒无操作将自动返回主界面', style: SelfText.hint)),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _card({required String title, required List<Widget> children}) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: SelfColors.card,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: SelfColors.lineSoft),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(title,
              style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: SelfColors.textMain)),
          const SizedBox(height: 12),
          ...children,
        ],
      ),
    );
  }

  Widget _infoRow(String label, String value) {
    return Container(
      constraints: const BoxConstraints(minHeight: 48),
      child: Row(children: [
        Text(label, style: SelfText.label),
        const SizedBox(width: 16),
        Expanded(
          child: Text(
            value,
            textAlign: TextAlign.right,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(fontSize: 14, color: SelfColors.textMain, fontWeight: FontWeight.w600),
          ),
        ),
      ]),
    );
  }

  Widget _actionRow(String title, String subtitle, VoidCallback? onTap,
      {Color textColor = SelfColors.textMain}) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        onTap: onTap == null ? null : () {
              _touch();
              onTap();
            },
        child: Container(
          constraints: const BoxConstraints(minHeight: 56),
          child: Row(children: [
            Expanded(child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(title, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: textColor)),
                const SizedBox(height: 2),
                Text(subtitle, style: SelfText.hint),
              ],
            )),
            if (onTap != null) const Icon(Icons.chevron_right, color: SelfColors.textMuted),
          ]),
        ),
      ),
    );
  }
}
