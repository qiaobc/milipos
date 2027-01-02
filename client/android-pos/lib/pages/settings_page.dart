import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../api.dart';
import '../app_orientation.dart';
import '../app_version.dart';
import '../config.dart';
import '../ticket.dart';
import '../receipt_print.dart';

/// 系统设置页（布局对齐真机截图：左侧菜单 + 顶部 tab + 分组开关）
/// 保留真实逻辑：服务器地址、门店切换、账号信息、退出登录。
class SettingsPage extends StatefulWidget {
  final VoidCallback onLogout;
  /// 由收银主页提供统一退出前检查（断网单上传 / 交班）
  final VoidCallback? onRequestLogout;
  const SettingsPage({super.key, required this.onLogout, this.onRequestLogout});
  @override
  State<SettingsPage> createState() => _SettingsPageState();
}

class _SettingsPageState extends State<SettingsPage> with SingleTickerProviderStateMixin {
  final TextEditingController _serverCtrl = TextEditingController(text: AppConfig.server);
  List<dynamic> _stores = [];
  late TabController _tab;
  int _menuIndex = 0;

  // 商品&扫码 / 支付&结账 开关（v1.7.0：与后台 /api/pos/config 双向同步）
  bool _quickBuild = false;
  bool _fuzzyQuery = true;
  bool _qtyAccumulate = true;
  bool _scanOnly = false;
  bool _scalePriority = true;
  bool _sameGoodsTip = true;
  bool _autoPay = true;
  bool _defaultFull = true;
  bool _payVoice = false;
  bool _tipPrint = false;
  bool _bigKeypad = true;

  // 后台 13/18 位电子秤秤码规则（GET/PUT /api/pos/config + /api/product-settings）
  String _rule13 = '13_weight';
  String _rule18 = '18_amount_weight';
  String _scalePrefix = '22';
  String _scaleUnit = 'kg';
  bool _scaleCheck = false;
  bool _configSynced = false;

  static const Color _primary = Color(0xFF00695C);

  // ===== 小票打印（v1.9.1：后台模板 + 评价二维码） =====
  final TextEditingController _ipCtrl = TextEditingController(text: AppConfig.printerIp);
  final TextEditingController _portCtrl = TextEditingController(text: '${AppConfig.printerPort}');
  final TextEditingController _devNoCtrl = TextEditingController(text: AppConfig.deviceNo);
  List<TicketTpl> _tpls = [];
  String _tplKey = AppConfig.ticketTplKey;
  String _qrMode = 'ereceipt';
  String _qrReviewUrl = '';
  bool _tplLoading = false;
  String _tplErr = '';
  bool _paper80 = AppConfig.printerPaper == '80';
  bool _autoPrint = AppConfig.autoPrint;
  bool _printing = false;

  final List<String> _menus = const ['参数设置', '小票打印', '通讯秤', '钱箱&客显', '副屏', '个性化'];
  final List<String> _tabs = const ['收银', '商品分类', '会员', 'AI识别', '系统设置'];

  @override
  void initState() {
    super.initState();
    _tab = TabController(length: _tabs.length, vsync: this);
    _loadStores();
    _loadPrefs();
    _loadTicketTpls();
  }

  @override
  void dispose() {
    _tab.dispose();
    super.dispose();
  }

  void _loadPrefs() {
    final c = AppConfig.payConfig;
    setState(() {
      _fuzzyQuery = c['fuzzy_query'] != false;
      _qtyAccumulate = c['qty_accumulate'] != false;
      _scalePriority = c['scale_priority'] != false;
      _defaultFull = c['default_full'] != false;
      _autoPay = c['auto_pay'] != false;
      _quickBuild = c['quick_create'] == true;
      _bigKeypad = AppConfig.bigKeypad;
    });
    _loadBackendConfig();
  }

  /// 从后台拉取显示配置与 13/18 位秤码规则，覆盖本机展示
  Future<void> _loadBackendConfig() async {
    try {
      final d = await Api.posConfig();
      if (!mounted) return;
      final map = d['map'] is Map ? Map<String, dynamic>.from(d['map'] as Map) : <String, dynamic>{};
      bool flag(dynamic v, bool fallback) =>
          v == true || v == '1' || v == 'true' ? true : (v == false || v == '0' || v == 'false' ? false : fallback);
      setState(() {
        _fuzzyQuery = flag(map['fuzzy_query'], _fuzzyQuery);
        _qtyAccumulate = flag(map['qty_accumulate'], _qtyAccumulate);
        _scalePriority = flag(map['scale_priority'], _scalePriority);
        _defaultFull = flag(map['default_full'], _defaultFull);
        _autoPay = flag(map['auto_pay'], _autoPay);
        _quickBuild = flag(map['quick_create'], _quickBuild);
        _rule13 = '${map['scale_rule'] ?? _rule13}';
        _rule18 = '${map['scale_rule18'] ?? _rule18}';
        _scalePrefix = '${map['scale_prefix'] ?? _scalePrefix}';
        _scaleUnit = '${map['scale_unit'] ?? _scaleUnit}';
        _scaleCheck = flag(map['scale_check'], _scaleCheck);
        _configSynced = true;
      });
    } catch (_) {
      if (mounted) setState(() => _configSynced = false);
    }
  }

  /// 保存显示参数：后台 /api/pos/config（权威）+ 本机备份
  Future<void> _savePrefs() async {
    final c = Map<String, dynamic>.from(AppConfig.payConfig);
    c['fuzzy_query'] = _fuzzyQuery;
    c['qty_accumulate'] = _qtyAccumulate;
    c['scale_priority'] = _scalePriority;
    c['default_full'] = _defaultFull;
    c['auto_pay'] = _autoPay;
    c['quick_create'] = _quickBuild;
    AppConfig.payConfig = c;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('payConfig', jsonEncode(c));
    try {
      await Api.savePosConfig([
        {'key': 'fuzzy_query', 'value': _fuzzyQuery},
        {'key': 'qty_accumulate', 'value': _qtyAccumulate},
        {'key': 'scale_priority', 'value': _scalePriority},
        {'key': 'default_full', 'value': _defaultFull},
        {'key': 'auto_pay', 'value': _autoPay},
        {'key': 'quick_create', 'value': _quickBuild},
      ]);
      _toast('参数已保存到后台并同步本机');
    } on ApiException catch (e) {
      _toast('本机已保存，后台同步失败：${e.message}');
    }
  }

  /// 保存 13/18 位秤码规则到后台商品设置（需 product:setting 权限）
  Future<void> _saveScaleRules() async {
    try {
      await Api.saveProductSettings({
        'productScaleBarcodeRule': _rule13,
        'productScale18Rule': _rule18,
        'productScaleBarcodePrefix': _scalePrefix,
        'productScaleWeightUnit': _scaleUnit,
        'productScaleBarcodeCheck': _scaleCheck,
      });
      _toast('13/18 位秤码规则已保存到后台，扫码立即生效');
    } on ApiException catch (e) {
      _toast('保存失败：${e.message}（需后台商品设置权限）');
    }
  }

  Future<void> _loadStores() async {
    try {
      final d = await Api.storeOptions();
      if (!mounted) return;
      setState(() {
        _stores = d is List ? d : (d is Map ? (d['list'] ?? d['options'] ?? []) : []);
      });
    } catch (_) {}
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

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  /// 默认开班备用金（v1.9.3）：登录自动开班时带进钱箱的钱
  Future<void> _editBeginCash() async {
    final ctrl = TextEditingController(text: AppConfig.beginCash.toStringAsFixed(2));
    final v = await showDialog<double>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('开班备用金', style: TextStyle(fontSize: 17)),
        content: SizedBox(
          width: 320,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            TextField(
              controller: ctrl,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(labelText: '金额', prefixText: '¥', border: OutlineInputBorder()),
            ),
            const SizedBox(height: 8),
            const Text('收银员登录后自动开班，钱箱按这个金额起算；交班时用于核对实缴现金',
                style: TextStyle(fontSize: 12, color: Colors.grey)),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('取消')),
          ElevatedButton(
            onPressed: () => Navigator.of(ctx).pop(double.tryParse(ctrl.text.trim()) ?? 0),
            child: const Text('保存'),
          ),
        ],
      ),
    );
    if (v == null) return;
    await AppConfig.saveBeginCash(v);
    if (!mounted) return;
    setState(() {});
    _toast('开班备用金已设为 ¥${AppConfig.beginCash.toStringAsFixed(2)}');
  }

  Future<void> _saveServer() async {
    await AppConfig.saveServer(_serverCtrl.text);
    _toast('服务器地址已保存：${AppConfig.server}');
  }

  /// v2.4.1 重新配置：清掉「已配置」标记并退出登录，
  /// 回到登录页重新填写服务器地址（IP）与账号密码
  Future<void> _reconfigureServer() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('重新配置服务器地址？'),
        content: const Text('将退出当前登录，返回登录页重新填写服务器地址（IP）与账号密码。确定继续吗？'),
        actions: [
          TextButton(onPressed: () => Navigator.of(ctx).pop(false), child: const Text('取消')),
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('重新配置', style: TextStyle(color: Colors.red)),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    await AppConfig.clearServerConfigured();
    if (!mounted) return;
    // 收银主页内嵌的设置 tab：走统一退出前检查（离线单/交班）
    if (widget.onRequestLogout != null) {
      widget.onRequestLogout!();
      return;
    }
    try { await Api.logout(); } catch (_) {}
    await AppConfig.saveToken(null);
    await AppConfig.saveUser(null);
    if (!mounted) return;
    final nav = Navigator.of(context);
    if (nav.canPop()) nav.popUntil((r) => r.isFirst);
    widget.onLogout();
  }

  bool get _portrait => AppOrientation.isPortraitUi(context);

  Future<void> _setOrientation(String mode) async {
    await AppOrientation.setMode(mode);
    if (!mounted) return;
    setState(() {});
    _toast('屏幕方向：${AppOrientation.modeLabel}');
  }

  Widget _switch(String label, bool value, void Function(bool) onChanged) {
    return SizedBox(
      width: _portrait ? 160 : 260,
      child: Row(children: [
        Expanded(child: Text(label, style: const TextStyle(fontSize: 14))),
        Switch(value: value, activeColor: _primary, onChanged: onChanged),
      ]),
    );
  }

  Widget _dropdown(String label, List<String> options, String value) {
    return SizedBox(width: _portrait ? 160 : 260, child: DropdownButtonFormField<String>(
      value: value,
      isExpanded: true,
      decoration: InputDecoration(labelText: label, border: const OutlineInputBorder()),
      items: options.map((o) => DropdownMenuItem<String>(value: o, child: Text(o))).toList(),
      onChanged: (_) => _toast('该选项需在后台商品/支付设置中配置'),
    ));
  }

  Widget _dropdown2(String label, List<String> options, String value, void Function(String?) onChanged) {
    return SizedBox(width: _portrait ? 150 : 230, child: DropdownButtonFormField<String>(
      value: options.contains(value) ? value : options.first,
      isExpanded: true,
      decoration: InputDecoration(labelText: label, border: const OutlineInputBorder()),
      items: options.map((o) => DropdownMenuItem<String>(value: o, child: Text(o))).toList(),
      onChanged: onChanged,
    ));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        leading: IconButton(icon: const Icon(Icons.arrow_back),
          onPressed: () => Navigator.pop(context)),
        title: const Text('系统设置'),
        backgroundColor: _primary,
        foregroundColor: Colors.white,
        // v2.1.0 窄屏/竖屏下文字按钮挤爆 AppBar：改为图标按钮（长按/悬停有提示），宽屏保持原文字按钮
        actions: AppOrientation.isPortraitUi(context) || MediaQuery.of(context).size.width < 700
            ? [
                IconButton(
                  tooltip: _configSynced ? '已连后台' : '读取后台配置',
                  icon: const Icon(Icons.sync, color: Colors.white),
                  onPressed: _loadBackendConfig,
                ),
                IconButton(
                  tooltip: '参数备份与恢复',
                  icon: const Icon(Icons.backup, color: Colors.white),
                  onPressed: () => _toast('参数备份与恢复需后台支持'),
                ),
                IconButton(
                  tooltip: '保存',
                  icon: const Icon(Icons.save, color: Colors.white),
                  onPressed: _savePrefs,
                ),
              ]
            : [
                TextButton.icon(
                  onPressed: _loadBackendConfig,
                  icon: const Icon(Icons.sync, color: Colors.white),
                  label: Text(_configSynced ? '已连后台' : '读取后台配置',
                      style: const TextStyle(color: Colors.white)),
                ),
                TextButton.icon(
                  onPressed: () => _toast('参数备份与恢复需后台支持'),
                  icon: const Icon(Icons.backup, color: Colors.white),
                  label: const Text('参数备份与恢复', style: TextStyle(color: Colors.white)),
                ),
                TextButton.icon(
                  onPressed: _savePrefs,
                  icon: const Icon(Icons.save, color: Colors.white),
                  label: const Text('保存', style: TextStyle(color: Colors.white)),
                ),
              ],
      ),
      body: AppOrientation.isPortraitUi(context)
          ? Column(children: [
              SizedBox(height: 46,
                child: ListView.builder(
                  scrollDirection: Axis.horizontal,
                  itemCount: _menus.length,
                  itemBuilder: (ctx, i) => InkWell(
                    onTap: () => setState(() => _menuIndex = i),
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                      color: _menuIndex == i ? const Color(0xFFE0F2F1) : Colors.transparent,
                      alignment: Alignment.center,
                      child: Text(_menus[i], style: TextStyle(fontSize: 14,
                        color: _menuIndex == i ? _primary : Colors.black87,
                        fontWeight: _menuIndex == i ? FontWeight.bold : FontWeight.normal)),
                    ),
                  ),
                ),
              ),
              const Divider(height: 1),
              Expanded(child: _settingsContent()),
            ])
          : Row(children: [
              // 左侧菜单
              SizedBox(width: 150,
                child: ListView.builder(
                  itemCount: _menus.length,
                  itemBuilder: (ctx, i) => InkWell(
                    onTap: () => setState(() => _menuIndex = i),
                    child: Container(
                      height: 50,
                      color: _menuIndex == i ? const Color(0xFFE0F2F1) : Colors.transparent,
                      alignment: Alignment.centerLeft,
                      padding: const EdgeInsets.symmetric(horizontal: 14),
                      child: Text(_menus[i], style: TextStyle(fontSize: 14,
                        color: _menuIndex == i ? _primary : Colors.black87,
                        fontWeight: _menuIndex == i ? FontWeight.bold : FontWeight.normal)),
                    ),
                  ),
                ),
              ),
              // 右侧内容
              Expanded(child: _settingsContent()),
            ]),
    );
  }

  Widget _settingsContent() {
    return Column(children: [
      if (_menuIndex == 0)
        Builder(builder: (ctx) {
          // v2.1.0 竖屏窄屏：5 个 tab 均分会被截断（「商品分类」「系统设置」显示不全），改为可横向滚动
          final narrow = AppOrientation.isPortraitUi(ctx);
          return TabBar(
            controller: _tab,
            isScrollable: narrow,
            tabAlignment: narrow ? TabAlignment.start : null,
            labelPadding: narrow ? const EdgeInsets.symmetric(horizontal: 14) : null,
            labelColor: _primary,
            unselectedLabelColor: Colors.black54,
            indicatorColor: _primary,
            tabs: _tabs.map((t) => Tab(text: t)).toList(),
          );
        }),
      Expanded(child: _menuIndex == 1
          ? _buildTicketTab()
          : (_menuIndex != 0
              ? Center(child: Text('${_menus[_menuIndex]}：请在后台对应模块配置',
                  style: const TextStyle(color: Colors.grey)))
              : TabBarView(controller: _tab, children: [
                  // 收银 tab
                  _buildCashierTab(),
                  const Center(child: Text('商品分类：请在后台商品分类模块维护')),
                  const Center(child: Text('会员：请在后台会员模块维护')),
                  const Center(child: Text('AI识别：需后台开通对应能力')),
                  _buildSystemTab(),
                ]))),
    ]);
  }

  // ==================== 小票打印（v1.9.1） ====================

  Future<void> _loadTicketTpls() async {
    if (!mounted) return;
    setState(() {
      _tplLoading = true;
      _tplErr = '';
    });
    try {
      final r = await Api.ticketTemplates();
      final raw = (r['ticketTpls'] is List) ? r['ticketTpls'] as List : const [];
      final list = raw
          .whereType<Map>()
          .map((e) => TicketTpl.fromJson(Map<String, dynamic>.from(e)))
          .toList();
      final qr = (r['qr'] is Map) ? Map<String, dynamic>.from(r['qr'] as Map) : <String, dynamic>{};
      if (!mounted) return;
      setState(() {
        _tpls = list;
        _qrMode = '${qr['mode'] ?? 'ereceipt'}';
        _qrReviewUrl = '${qr['reviewUrl'] ?? ''}';
        _tplLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _tplLoading = false;
        _tplErr = '模板没拉到：$e';
      });
    }
  }

  TicketTpl? get _curTpl {
    if (_tpls.isEmpty) return null;
    if (_tplKey.isNotEmpty) {
      for (final t in _tpls) {
        if (t.key == _tplKey) return t;
      }
    }
    for (final t in _tpls) {
      if (t.isDefault) return t;
    }
    return _tpls.first;
  }

  int get _cols => _paper80 ? 48 : 32;
  String get _paper => _paper80 ? '80' : '58';

  /// 组票：模板渲染 + 本单评价二维码
  Future<List<TicketSeg>> _buildSegs(TicketData data) async {
    final tpl = _curTpl;
    final cols = _cols;
    var segs = tpl != null
        ? TicketLayout.render(tpl, data, qrMode: _qrMode, colsOverride: cols)
        : TicketLayout.fallback(data, cols: cols);
    final needQr = tpl == null || tpl.hasQr;
    var qrUrl = '';
    if (needQr) {
      try {
        final r = await Api.reviewUrl(data.meta['no'] ?? '');
        final url = '${r['url'] ?? ''}';
        if (url.isNotEmpty) qrUrl = ReceiptPrint.qrUrlFor(url);
      } catch (_) {
        qrUrl = '';
      }
      // 拿不到二维码图片时不硬留提示语，避免打出「请扫码」却没有码
      if (qrUrl.isEmpty && tpl != null && tpl.hasQr) {
        segs = TicketLayout.render(tpl, data, qrMode: _qrMode, colsOverride: cols, showQr: false);
      }
    }
    _lastQrUrl = qrUrl;
    return segs;
  }

  String _lastQrUrl = '';

  Future<void> _printTicket(TicketData data, {bool preview = false}) async {
    if (_printing) return;
    setState(() => _printing = true);
    try {
      final segs = await _buildSegs(data);
      if (preview) {
        final png = await ReceiptPrint.renderPng(
          segs: segs,
          paper: _paper,
          cols: _cols,
          qrImageUrl: _lastQrUrl.isEmpty ? null : _lastQrUrl,
        );
        if (!mounted) return;
        if (png == null) {
          _toast('票面预览生成失败');
          return;
        }
        showDialog(
          context: context,
          builder: (ctx) => Dialog(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
                child: Row(children: [
                  Text('票面预览 · $_paper mm', style: const TextStyle(fontWeight: FontWeight.bold)),
                  const Spacer(),
                  IconButton(icon: const Icon(Icons.close), onPressed: () => Navigator.of(ctx).pop()),
                ]),
              ),
              Flexible(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(12),
                  child: Image.memory(png, fit: BoxFit.contain),
                ),
              ),
            ]),
          ),
        );
        return;
      }
      final err = await ReceiptPrint.printSegs(
        segs: segs,
        paper: _paper,
        cols: _cols,
        qrImageUrl: _lastQrUrl.isEmpty ? null : _lastQrUrl,
      );
      _toast(err ?? '已发送到打印机 ${AppConfig.printerIp}:${AppConfig.printerPort}');
    } finally {
      if (mounted) setState(() => _printing = false);
    }
  }

  Future<void> _savePrinter() async {
    final ip = _ipCtrl.text.trim();
    final port = int.tryParse(_portCtrl.text.trim()) ?? 9100;
    await AppConfig.savePrinter(
      ip: ip,
      port: port,
      paper: _paper,
      auto: _autoPrint,
      tplKey: _tplKey,
      deviceNoValue: _devNoCtrl.text,
    );
    _toast(ip.isEmpty ? '已保存（未填打印机 IP，不会自动出票）' : '已保存：$ip:$port · $_paper mm');
  }

  Widget _buildTicketTab() {
    final tpl = _curTpl;
    final safeKey = _tpls.any((t) => t.key == _tplKey) ? _tplKey : '';
    return ListView(padding: const EdgeInsets.all(16), children: [
      Row(children: [
        const Text('小票打印', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
        const SizedBox(width: 12),
        const Expanded(
          child: Text('模板和二维码用途来自后台「零售管理 → 小票模板」，安卓机、Windows、Web 收银台出同一张票。',
              style: TextStyle(fontSize: 12, color: Colors.grey)),
        ),
        if (_tplLoading)
          const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)),
        IconButton(icon: const Icon(Icons.refresh), tooltip: '重新拉取模板', onPressed: _loadTicketTpls),
      ]),
      const SizedBox(height: 6),
      Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        _switch('结账成功后自动出票', _autoPrint, (v) async {
          setState(() => _autoPrint = v);
          await AppConfig.savePrinter(auto: v);
        }),
        const Text('纸宽', style: TextStyle(fontSize: 13)),
        ChoiceChip(
          label: const Text('58mm'),
          selected: !_paper80,
          onSelected: (_) async {
            setState(() => _paper80 = false);
            await AppConfig.savePrinter(paper: '58');
          },
        ),
        ChoiceChip(
          label: const Text('80mm'),
          selected: _paper80,
          onSelected: (_) async {
            setState(() => _paper80 = true);
            await AppConfig.savePrinter(paper: '80');
          },
        ),
      ]),
      const SizedBox(height: 14),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        SizedBox(
          width: _portrait ? 180 : 250,
          child: TextField(
            controller: _ipCtrl,
            decoration: const InputDecoration(
              labelText: '打印机 IP',
              hintText: '192.168.1.50',
              prefixIcon: Icon(Icons.print),
              border: OutlineInputBorder(),
              isDense: true,
            ),
          ),
        ),
        const SizedBox(width: 12),
        SizedBox(
          width: 120,
          child: TextField(
            controller: _portCtrl,
            keyboardType: TextInputType.number,
            decoration: const InputDecoration(
              labelText: '端口',
              hintText: '9100',
              border: OutlineInputBorder(),
              isDense: true,
            ),
          ),
        ),
        const SizedBox(width: 12),
        const Expanded(
          child: Text('网络接口热敏小票机（TCP 直连，通用端口 9100）。IP 可在打印机自检小票上查看，'
              '填完点「测试打印」能出票即表示通。',
              style: TextStyle(fontSize: 12, color: Colors.grey)),
        ),
      ]),
      const SizedBox(height: 14),
      Row(children: [
        const Text('收银机号', style: TextStyle(fontSize: 13)),
        const SizedBox(width: 10),
        SizedBox(
          width: 120,
          child: TextField(
            controller: _devNoCtrl,
            decoration: const InputDecoration(
              hintText: '01',
              border: OutlineInputBorder(),
              isDense: true,
            ),
          ),
        ),
        const SizedBox(width: 12),
        const Expanded(
          child: Text('打印在小票「收银机」一栏，多台机器建议分别填 01 / 02。',
              style: TextStyle(fontSize: 12, color: Colors.grey)),
        ),
      ]),
      const SizedBox(height: 14),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        const Text('小票模板', style: TextStyle(fontSize: 13)),
        SizedBox(
          width: _portrait ? 220 : 360,
          child: DropdownButtonFormField<String>(
            value: safeKey,
            isExpanded: true,
            decoration: const InputDecoration(border: OutlineInputBorder(), isDense: true),
            items: [
              const DropdownMenuItem(value: '', child: Text('跟随后台本店默认模板')),
              ..._tpls.map((t) => DropdownMenuItem(
                    value: t.key,
                    child: Text('${t.name}${t.isDefault ? '（后台默认）' : ''}'
                        '${t.hasQr ? ' · 带二维码' : ''}'),
                  )),
            ],
            onChanged: (v) async {
              setState(() => _tplKey = v ?? '');
              await AppConfig.savePrinter(tplKey: _tplKey);
            },
          ),
        ),
        if (tpl != null)
          Text('当前：${tpl.name} · 每行 ${tpl.paper == '80' ? 48 : 32} 字',
              style: const TextStyle(fontSize: 12, color: Colors.grey)),
      ]),
      const SizedBox(height: 10),
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: const Color(0xFFF1F8E9),
          borderRadius: BorderRadius.circular(6),
        ),
        child: Row(children: [
          const Icon(Icons.qr_code_2, size: 18, color: Color(0xFF00695C)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              '票尾二维码用途：${_qrMode == 'review' ? '评价系统（顾客扫码打分，后台「顾客评价」汇总）' : '电子小票（顾客扫码查看本单）'}'
              '，在后台小票模板页可一键切换。'
              '${_qrMode == 'review' && _qrReviewUrl.isNotEmpty ? ' 评价页：$_qrReviewUrl' : ''}',
              style: const TextStyle(fontSize: 12, color: Color(0xFF33691E)),
            ),
          ),
        ]),
      ),
      if (_tplErr.isNotEmpty)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Text(_tplErr, style: const TextStyle(fontSize: 12, color: Colors.orange)),
        ),
      const SizedBox(height: 16),
      Row(children: [
        ElevatedButton.icon(
          icon: const Icon(Icons.save),
          label: const Text('保存设置'),
          style: ElevatedButton.styleFrom(
              backgroundColor: _primary, foregroundColor: Colors.white),
          onPressed: _savePrinter,
        ),
        const SizedBox(width: 12),
        OutlinedButton.icon(
          icon: const Icon(Icons.print),
          label: Text(_printing ? '处理中…' : '测试打印'),
          style: OutlinedButton.styleFrom(
              foregroundColor: _primary, side: const BorderSide(color: _primary)),
          onPressed: _printing
              ? null
              : () => _printTicket(TicketData.sample(AppConfig.storeName ?? '')),
        ),
        const SizedBox(width: 12),
        OutlinedButton.icon(
          icon: const Icon(Icons.visibility),
          label: const Text('预览票面'),
          style: OutlinedButton.styleFrom(
              foregroundColor: _primary, side: const BorderSide(color: _primary)),
          onPressed: _printing
              ? null
              : () => _printTicket(TicketData.sample(AppConfig.storeName ?? ''), preview: true),
        ),
      ]),
      const SizedBox(height: 8),
      const Text('测试票用示例单号，二维码可扫但会提示无此单；正式结账后出票带本单真实单号与令牌。',
          style: TextStyle(fontSize: 12, color: Colors.grey)),
    ]);
  }

  Widget _buildCashierTab() {
    return ListView(padding: const EdgeInsets.all(16), children: [
      const Text('商品&扫码', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 10),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        _dropdown('商品出货仓', const ['默认零售仓'], '默认零售仓'),
        _switch('启用商品快速建档', _quickBuild, (v) => setState(() => _quickBuild = v)),
        _switch('启用商品模糊查询', _fuzzyQuery, (v) => setState(() => _fuzzyQuery = v)),
      ]),
      const SizedBox(height: 8),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        _dropdown('商品上屏提示', const ['提示音', '静音'], '提示音'),
        _switch('扫码商品数量累加', _qtyAccumulate, (v) => setState(() => _qtyAccumulate = v)),
        _switch('仅支持扫码录商品', _scanOnly, (v) => setState(() => _scanOnly = v)),
      ]),
      const SizedBox(height: 8),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        SizedBox(width: _portrait ? 160 : 260),
        _switch('扫码按条码优先上屏', _scalePriority, (v) => setState(() => _scalePriority = v)),
        _switch('相同称重商品提醒', _sameGoodsTip, (v) => setState(() => _sameGoodsTip = v)),
      ]),
      const Divider(height: 32),
      const Text('输入方式', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 10),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        _switch('启用大键数字键盘', _bigKeypad, (v) => setState(() {
          _bigKeypad = v;
          AppConfig.saveBigKeypad(v);
        })),
        const Text('关闭后数量/金额输入回落系统键盘',
            style: TextStyle(fontSize: 12, color: Colors.grey)),
      ]),
      const Divider(height: 32),
      const Text('开班与交班', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 10),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        Text('登录自动开班备用金：¥${AppConfig.beginCash.toStringAsFixed(2)}',
            style: const TextStyle(fontSize: 14)),
        OutlinedButton(onPressed: _editBeginCash, child: const Text('修改')),
        const Text('自动开班时带入钱箱，交班按此核对现金',
            style: TextStyle(fontSize: 12, color: Colors.grey)),
      ]),
      const Divider(height: 32),
      const Text('支付&结账', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 10),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        _dropdown('扫码自动支付', const ['启用', '关闭'], _autoPay ? '启用' : '关闭'),
        _switch('默认输入全款', _defaultFull, (v) => setState(() => _defaultFull = v)),
        _switch('匹配唯一促销时不提示', false, (_) => _toast('该选项需在后台促销设置中配置')),
      ]),
      const SizedBox(height: 8),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        _dropdown('支付语音播报', const ['关闭', '开启'], _payVoice ? '开启' : '关闭'),
        _switch('结账提示打印', _tipPrint, (v) => setState(() => _tipPrint = v)),
      ]),
      const Divider(height: 32),
      const Text('电子秤秤码规则（13 位 / 18 位同时支持）',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      const Text('按后台商品设置下发，13 位与 18 位各自独立解析，多电子秤可同时收款。',
          style: TextStyle(fontSize: 12, color: Colors.grey)),
      const SizedBox(height: 10),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        _dropdown2('13 位规则', const ['13_weight', '13_amount'], _rule13, (v) => setState(() => _rule13 = v ?? _rule13)),
        _dropdown2('18 位规则', const ['18_amount_weight', '18_weight_amount'], _rule18, (v) => setState(() => _rule18 = v ?? _rule18)),
      ]),
      const SizedBox(height: 8),
      Wrap(spacing: 10, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
        _dropdown2('店内码前缀', const ['20', '21', '22', '23', '24', '25', '26', '27', '28', '29'],
            _scalePrefix, (v) => setState(() => _scalePrefix = v ?? _scalePrefix)),
        _dropdown2('秤上重量单位', const ['kg', '500g', '100g', '50g', '10g', 'g'],
            _scaleUnit, (v) => setState(() => _scaleUnit = v ?? _scaleUnit)),
        _switch('校验位', _scaleCheck, (v) => setState(() => _scaleCheck = v)),
      ]),
      const SizedBox(height: 8),
      Align(alignment: Alignment.centerLeft, child: SizedBox(height: 40, child: OutlinedButton.icon(
        icon: const Icon(Icons.save),
        label: const Text('保存秤码规则到后台'),
        style: OutlinedButton.styleFrom(foregroundColor: _primary, side: const BorderSide(color: _primary)),
        onPressed: _saveScaleRules,
      ))),
      const Divider(height: 32),
      const Text('交班&挂单', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      const Text('交班对账已对接后台 /api/pos/shift/*，挂单恢复请在订单页使用。',
          style: TextStyle(fontSize: 12, color: Colors.grey)),
    ]);
  }

  Widget _buildSystemTab() {
    return ListView(padding: const EdgeInsets.all(16), children: [
      // v2.1.0 单包横竖屏：跟随系统自动旋转 / 锁定竖屏 / 锁定横屏
      const Text('屏幕方向', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      Wrap(spacing: 8, runSpacing: 8, children: [
        ChoiceChip(
          label: const Text('跟随系统自动旋转'),
          selected: AppOrientation.mode == AppOrientation.modeAuto,
          selectedColor: const Color(0xFFE0F2F1),
          onSelected: (_) => _setOrientation(AppOrientation.modeAuto),
        ),
        ChoiceChip(
          label: const Text('竖屏'),
          selected: AppOrientation.mode == AppOrientation.modePortrait,
          selectedColor: const Color(0xFFE0F2F1),
          onSelected: (_) => _setOrientation(AppOrientation.modePortrait),
        ),
        ChoiceChip(
          label: const Text('横屏'),
          selected: AppOrientation.mode == AppOrientation.modeLandscape,
          selectedColor: const Color(0xFFE0F2F1),
          onSelected: (_) => _setOrientation(AppOrientation.modeLandscape),
        ),
      ]),
      const SizedBox(height: 6),
      const Text(
        '跟随系统：手机开启「自动旋转屏幕」后，转动设备界面自动横竖切换；收银台顶栏旋转按钮可一键锁定相反方向。',
        style: TextStyle(fontSize: 12, color: Colors.grey),
      ),
      const Divider(height: 32),
      const Text('服务器设置', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      TextField(controller: _serverCtrl,
        decoration: const InputDecoration(
          labelText: '服务器地址（IP + 端口）',
          hintText: 'http://192.168.1.81:54619',
          prefixIcon: Icon(Icons.dns), border: OutlineInputBorder())),
      const SizedBox(height: 8),
      const Text('修改当前地址后点「保存服务器地址」即可；若整机要重新填写 IP，点「重新配置」退出登录。',
          style: TextStyle(fontSize: 12, color: Colors.orange)),
      const SizedBox(height: 8),
      ElevatedButton.icon(icon: const Icon(Icons.save), label: const Text('保存服务器地址'),
        style: ElevatedButton.styleFrom(backgroundColor: _primary, foregroundColor: Colors.white),
        onPressed: _saveServer),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        icon: const Icon(Icons.restart_alt),
        label: const Text('重新配置服务器地址'),
        onPressed: _reconfigureServer,
      ),
      const Divider(height: 32),
      const Text('当前门店', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      if (_stores.isNotEmpty)
        DropdownButtonFormField<int>(
          value: AppConfig.storeId,
          decoration: const InputDecoration(labelText: '收银门店', border: OutlineInputBorder()),
          items: _stores.map((s) {
            final id = _storeIdOf(s);
            return DropdownMenuItem<int>(value: id, child: Text(_storeNameOf(s)));
          }).toList(),
          onChanged: (v) async {
            if (v == null) return;
            await AppConfig.saveStore(v, _storeNameOf(_stores.firstWhere(
              (s) => _storeIdOf(s) == v, orElse: () => {'name': '门店'})));
            _toast('已切换门店，请重新进入收银页');
          },
        )
      else
        Text('当前：${AppConfig.storeName ?? "未设置"}'),
      const Divider(height: 32),
      const Text('账号信息', style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold)),
      const SizedBox(height: 8),
      ListTile(
        leading: const Icon(Icons.person),
        title: Text('${AppConfig.user?['realName'] ?? AppConfig.user?['username'] ?? ''}'),
        subtitle: Text('账号：${AppConfig.user?['username'] ?? ''}'),
      ),
      ListTile(
        leading: const Icon(Icons.info_outline),
        title: const Text('版本'),
        subtitle: Text('零售收银台 V$appVersion（兼容 Android 7.0+）'),
      ),
      const SizedBox(height: 24),
      SizedBox(width: double.infinity, height: 50, child: OutlinedButton.icon(
        icon: const Icon(Icons.logout, color: Colors.red),
        label: const Text('退出登录', style: TextStyle(color: Colors.red, fontSize: 16)),
        onPressed: () async {
          if (widget.onRequestLogout != null) {
            widget.onRequestLogout!();
            return;
          }
          try { await Api.logout(); } catch (_) {}
          await AppConfig.saveToken(null);
          await AppConfig.saveUser(null);
          widget.onLogout();
        },
      )),
    ]);
  }
}
