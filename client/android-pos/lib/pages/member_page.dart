import 'package:flutter/material.dart';
import '../api.dart';
import '../models.dart';
import '../numpad.dart';
import 'member_list_page.dart';

/// 会员管理页（搜索 + 数字键盘 + 会员信息卡）
/// v1.7.0：新增快速开卡（/api/member/quick）与会员充值（/api/member/recharge），
/// 支付方式按后台 pay-method/list 的 recharge_allowed 过滤。
class MemberPage extends StatefulWidget {
  const MemberPage({super.key});

  @override
  State<MemberPage> createState() => _MemberPageState();
}

class _MemberPageState extends State<MemberPage> {
  final _phoneCtrl = TextEditingController();
  final GlobalKey _resultCardKey = GlobalKey();
  final GlobalKey _actionRowKey = GlobalKey();
  Member? _member;
  bool _busy = false;
  bool _canRecharge = true;
  List<PayMethod> _rechargeMethods = [];
  static const Color _primary = Color(0xFF00695C);
  static const Color _cta = Color(0xFF00796B);
  static const Color _disabledBg = Color(0xFFE9EEEC);
  static const Color _line = Color(0xFFD9E4E2);
  static const Color _lineLight = Color(0xFFE8EFED);
  static const Color _textMain = Color(0xFF1B2624);
  static const Color _textAux = Color(0xFF5A6B68);
  static const Color _textWeak = Color(0xFF8A9996);

  @override
  void initState() {
    super.initState();
    _loadMeta();
  }

  @override
  void dispose() {
    _phoneCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadMeta() async {
    try {
      final p = await Api.perms();
      if (!mounted) return;
      final list = (p['perms'] as List?) ?? [];
      if (list.isNotEmpty) {
        setState(() => _canRecharge = list.contains('member_recharge'));
      }
    } catch (_) {}
    try {
      final pm = await Api.payMethods();
      if (!mounted) return;
      setState(() {
        _rechargeMethods = pm
            .map((e) => PayMethod.fromJson(Map<String, dynamic>.from(e as Map)))
            .where((m) => m.rechargeAllowed && m.channelReady)
            .toList();
      });
    } catch (_) {}
  }

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  /// v1.9.4：进会员信息列表（每行右侧带「太米同步」），点行直接带回本页
  Future<void> _openMemberList() async {
    final picked = await Navigator.push<Member>(
      context,
      MaterialPageRoute(builder: (_) => const MemberListPage(pickMode: true)),
    );
    if (picked == null || !mounted) return;
    setState(() {
      _member = picked;
      _phoneCtrl.text = picked.phone.isNotEmpty ? picked.phone : picked.cardNo;
    });
    _ensureResultVisible();
  }

  Future<void> _identify() async {
    final kw = _phoneCtrl.text.trim();
    if (kw.isEmpty) {
      _toast('请输入手机号或卡号');
      return;
    }
    setState(() => _busy = true);
    try {
      // 先用 ERP 口径检索（支持手机号/卡号/会员号/姓名，返回余额与积分）
      final list = await Api.memberSearch(kw);
      if (list is List && list.isNotEmpty) {
        setState(() => _member = Member.fromJson(Map<String, dynamic>.from(list.first as Map)));
        _ensureResultVisible();
        return;
      }
      final d = await Api.identifyMember(kw);
      if (d is Map && d['id'] != null) {
        setState(() => _member = Member.fromJson(Map<String, dynamic>.from(d)));
        _ensureResultVisible();
      } else {
        setState(() => _member = null);
        _toast('未找到该会员');
      }
    } on ApiException catch (e) {
      _toast(e.message);
    } catch (e) {
      _toast('查询失败：$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  /// 窄屏（360×640dp）下查询成功后把结果卡的「选择/充值」按钮区滚动到可见位置
  void _ensureResultVisible() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final ctx = _actionRowKey.currentContext ?? _resultCardKey.currentContext;
      if (ctx != null) {
        Scrollable.ensureVisible(ctx,
          alignment: 0.9,
          duration: const Duration(milliseconds: 180),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> _refreshMember() async {
    final kw = _member?.phone;
    if (kw == null || kw.isEmpty) return;
    try {
      final list = await Api.memberSearch(kw);
      if (list is List && list.isNotEmpty && mounted) {
        setState(() => _member = Member.fromJson(Map<String, dynamic>.from(list.first as Map)));
      }
    } catch (_) {}
  }

  /// 快速开卡：POST /api/member/quick，手机号必填，姓名可选
  void _quickCardDialog() {
    if (!_canRecharge) {
      _toast('当前账号无「会员充值发卡」权限，请联系管理员在后台授权');
      return;
    }
    final mobileCtrl = TextEditingController(text: _phoneCtrl.text.trim());
    final nameCtrl = TextEditingController();
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('快速开卡', style: TextStyle(fontSize: 18)),
        content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextField(controller: mobileCtrl, autofocus: true,
              keyboardType: TextInputType.phone,
              decoration: const InputDecoration(labelText: '手机号', border: OutlineInputBorder())),
          const SizedBox(height: 10),
          TextField(controller: nameCtrl,
              decoration: const InputDecoration(labelText: '会员姓名（可留空，默认按手机号后四位命名）',
                  border: OutlineInputBorder())),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: _primary, foregroundColor: Colors.white),
            onPressed: () async {
              final mobile = mobileCtrl.text.trim();
              if (mobile.isEmpty) { _toast('请填写手机号'); return; }
              try {
                await Api.memberQuick(mobile: mobile, name: nameCtrl.text.trim());
                if (!mounted) return;
                Navigator.pop(ctx);
                _phoneCtrl.text = mobile;
                await _identify();
                _toast('开卡成功，已自动识别新会员');
              } on ApiException catch (e) {
                _toast(e.message);
              }
            },
            child: const Text('确认开卡'),
          ),
        ],
      ),
    );
  }

  /// 会员充值：POST /api/member/recharge，按后台允许充值方式选择通道
  void _rechargeDialog() {
    if (_member == null) return;
    if (!_canRecharge) {
      _toast('当前账号无「会员充值发卡」权限，请联系管理员在后台授权');
      return;
    }
    final amountCtrl = TextEditingController();
    final remarkCtrl = TextEditingController();
    final methods = _rechargeMethods.isEmpty
        ? [PayMethod('CASH', '现金')]
        : _rechargeMethods;
    String payType = methods.first.code;
    showDialog(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setS) => AlertDialog(
        title: Text('会员充值 · ${_member!.name}', style: const TextStyle(fontSize: 18)),
        content: SizedBox(width: double.maxFinite, child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text('当前余额：¥${_member!.balance.toStringAsFixed(2)}',
              style: const TextStyle(fontSize: 14, color: Colors.black54)),
          const SizedBox(height: 10),
          TextField(controller: amountCtrl, autofocus: true,
              keyboardType: const TextInputType.numberWithOptions(decimal: true),
              decoration: const InputDecoration(labelText: '充值金额', prefixText: '¥', border: OutlineInputBorder())),
          const SizedBox(height: 10),
          DropdownButtonFormField<String>(
            value: payType,
            decoration: const InputDecoration(labelText: '充值方式', border: OutlineInputBorder()),
            items: methods.map((m) => DropdownMenuItem<String>(value: m.code, child: Text(m.name))).toList(),
            onChanged: (v) => setS(() => payType = v ?? payType),
          ),
          const SizedBox(height: 10),
          TextField(controller: remarkCtrl,
              decoration: const InputDecoration(labelText: '备注（可留空）', border: OutlineInputBorder())),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('取消')),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: _primary, foregroundColor: Colors.white),
            onPressed: () async {
              final amount = double.tryParse(amountCtrl.text.trim()) ?? 0;
              if (amount <= 0) { _toast('请输入大于 0 的充值金额'); return; }
              try {
                await Api.memberRecharge(
                  memberId: _member!.id,
                  amount: amount,
                  payType: payType,
                  remark: remarkCtrl.text.trim(),
                );
                if (!mounted) return;
                Navigator.pop(ctx);
                await _refreshMember();
                _toast('充值成功 ¥${amount.toStringAsFixed(2)}');
              } on ApiException catch (e) {
                _toast(e.message);
              }
            },
            child: const Text('确认充值'),
          ),
        ],
      )),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('会员管理'),
        backgroundColor: _primary,
        foregroundColor: Colors.white,
        actions: [
          // v2.3.0：删除右上角「选择」，主操作置于结果卡内；仅保留「会员列表」「开卡」
          TextButton.icon(
            onPressed: _openMemberList,
            icon: const Icon(Icons.list_alt, color: Colors.white, size: 20),
            label: const Text('会员列表', style: TextStyle(color: Colors.white, fontSize: 13)),
            style: TextButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 8)),
          ),
          TextButton.icon(
            onPressed: _quickCardDialog,
            icon: const Icon(Icons.person_add, color: Colors.white, size: 20),
            label: const Text('开卡', style: TextStyle(color: Colors.white, fontSize: 13)),
            style: TextButton.styleFrom(padding: const EdgeInsets.symmetric(horizontal: 8)),
          ),
        ],
      ),
      body: Column(children: [
        // 顶部搜索栏
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
          child: Row(children: [
            Expanded(child: SizedBox(height: 42, child: TextField(
              controller: _phoneCtrl,
              decoration: const InputDecoration(
                hintText: '请输入手机号或卡号',
                prefixIcon: Icon(Icons.search, color: _primary),
                filled: true, fillColor: Color(0xFFF5F7F6),
                border: OutlineInputBorder(borderSide: BorderSide.none)),
              onSubmitted: (_) => _identify(),
            ))),
            const SizedBox(width: 8),
            SizedBox(height: 42, child: ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: _primary, foregroundColor: Colors.white),
              onPressed: _busy ? null : _identify,
              child: _busy
                  ? const SizedBox(width: 18, height: 18,
                      child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2))
                  : const Text('查询'),
            )),
          ]),
        ),
        // 会员信息 / 空态（可滚动，窄屏下保证「选择/充值」按钮不被 NumPad 遮挡）
        Expanded(child: _member == null
            ? Center(child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                Icon(Icons.person_search, size: 72, color: Colors.grey.shade300),
                const SizedBox(height: 12),
                const Text('输入手机号查询会员，或点右上角开卡',
                    style: TextStyle(fontSize: 13, color: _textAux)),
              ]))
            : SingleChildScrollView(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                child: _resultCard(),
              )),
        // 数字键盘
        Padding(
          padding: const EdgeInsets.fromLTRB(10, 4, 10, 10),
          child: NumPad(
            primary: _primary,
            onInput: (ch) => _phoneCtrl.text += ch,
            onBackspace: () {
              final t = _phoneCtrl.text;
              if (t.isNotEmpty) _phoneCtrl.text = t.substring(0, t.length - 1);
            },
            onClear: () => _phoneCtrl.clear(),
            onDone: _identify,
            doneLabel: '查询',
          ),
        ),
      ]),
    );
  }

  /// v2.3.0：会员结果卡，「选择」为主操作（实心 Expanded），「充值」为次操作（104dp 描边）
  Widget _resultCard() {
    final m = _member!;
    return Container(
      key: _resultCardKey,
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _lineLight),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          CircleAvatar(
            radius: 20,
            backgroundColor: const Color(0xFF00897B),
            child: Text(m.name.isNotEmpty ? m.name.substring(0, 1) : '会',
                style: const TextStyle(color: Colors.white, fontSize: 18)),
          ),
          const SizedBox(width: 12),
          Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(m.name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.bold, color: _textMain)),
            const SizedBox(height: 2),
            Text(m.phone, style: const TextStyle(fontSize: 13, color: _textAux)),
          ]),
        ]),
        const Padding(
          padding: EdgeInsets.symmetric(vertical: 12),
          child: Divider(height: 1, color: _line),
        ),
        Row(children: [
          _info('余额', '¥${m.balance.toStringAsFixed(2)}'),
          const SizedBox(width: 8),
          _info('积分', '${m.points}'),
          if (m.categoryName != null) ...[
            const SizedBox(width: 8),
            _info('等级', m.categoryName!),
          ],
        ]),
        // 按钮区：上间距 16dp、并排、高 44dp、间距 12dp
        Row(key: _actionRowKey, children: [
          Expanded(
            child: Semantics(
              button: true,
              label: '选择会员 ${m.name}',
              child: SizedBox(
                height: 44,
                child: ElevatedButton.icon(
                  icon: const Icon(Icons.check, size: 18),
                  label: const Text('选择',
                      style: TextStyle(fontSize: 15, fontWeight: FontWeight.bold)),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: _cta,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                  ),
                  onPressed: () => Navigator.pop(context, _member),
                ),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Semantics(
            button: true,
            enabled: _canRecharge,
            label: _canRecharge ? '会员充值' : '会员充值（无权限）',
            child: SizedBox(
              width: 104,
              height: 44,
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: _canRecharge ? _primary : _textWeak,
                  disabledForegroundColor: _textWeak,
                  backgroundColor: _canRecharge ? Colors.white : _disabledBg,
                  side: BorderSide(
                    color: _canRecharge ? _primary : _line,
                    width: _canRecharge ? 1.5 : 1,
                  ),
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                ),
                // 无权限时仍可点击给出权限说明，避免收银员误以为按钮故障
                onPressed: _canRecharge
                    ? _rechargeDialog
                    : () => _toast('当前账号无「会员充值发卡」权限，请联系管理员在后台授权'),
                child: const Text('充值',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
              ),
            ),
          ),
        ]),
      ]),
    );
  }

  Widget _info(String label, String value) {
    return Expanded(child: Column(children: [
      Text(label, style: const TextStyle(fontSize: 12, color: _textAux)),
      const SizedBox(height: 4),
      Text(value, style: const TextStyle(fontSize: 16, color: Color(0xFF00897B), fontWeight: FontWeight.bold)),
    ]));
  }
}
