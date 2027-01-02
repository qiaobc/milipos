import 'package:flutter/material.dart';
import '../api.dart';
import '../models.dart';
import '../taimi_cache.dart';

/// 会员列表 + 太米积分同步（v1.9.4）
///
/// 每一行会员右侧固定一个「太米同步」按钮：点一下按该会员手机号去太米查一次积分，
/// 结果写本地 SQLite 快照并立即刷新这一行。列表本身来自 /api/members，
/// 余额与 ERP 积分是服务器现查的权威值，太米那两列才是快照。
class MemberListPage extends StatefulWidget {
  const MemberListPage({super.key, this.pickMode = false});

  /// 从收银台进来选会员时置 true，点行直接回传 Member
  final bool pickMode;

  @override
  State<MemberListPage> createState() => _MemberListPageState();
}

class _MemberListPageState extends State<MemberListPage> {
  static const Color _primary = Color(0xFF00695C);
  static const int _pageSize = 50;

  final _kwCtrl = TextEditingController();
  final _scroll = ScrollController();

  final List<Member> _rows = [];
  Map<String, Map<String, dynamic>> _cache = {};
  final Set<int> _syncing = {};

  int _page = 1;
  int _total = 0;
  bool _loading = false;
  bool _loadingMore = false;
  Map<String, dynamic>? _pre;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (_scroll.position.pixels >= _scroll.position.maxScrollExtent - 200) _loadMore();
    });
    _boot();
  }

  @override
  void dispose() {
    _kwCtrl.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _boot() async {
    _cache = await TaimiCache.all();
    try {
      final pre = await Api.taimiPrecheck();
      if (mounted) setState(() => _pre = pre);
    } catch (_) {}
    await _load(reset: true);
  }

  Future<void> _load({bool reset = false}) async {
    if (_loading) return;
    setState(() {
      _loading = true;
      if (reset) {
        _page = 1;
        _rows.clear();
        _total = 0;
      }
    });
    try {
      final d = await Api.memberList(keyword: _kwCtrl.text.trim(), page: _page, size: _pageSize);
      final list = (d['records'] as List?) ?? [];
      setState(() {
        _rows.addAll(list.map((e) => Member.fromJson(Map<String, dynamic>.from(e as Map))));
        _total = (d['total'] is num) ? (d['total'] as num).toInt() : _rows.length;
        _page += 1;
      });
    } on ApiException catch (e) {
      _toast(e.message);
    } catch (e) {
      _toast('会员列表加载失败：$e');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadMore() async {
    if (_loading || _loadingMore) return;
    if (_rows.length >= _total) return;
    setState(() => _loadingMore = true);
    try {
      final d = await Api.memberList(keyword: _kwCtrl.text.trim(), page: _page, size: _pageSize);
      final list = (d['records'] as List?) ?? [];
      if (!mounted) return;
      setState(() {
        _rows.addAll(list.map((e) => Member.fromJson(Map<String, dynamic>.from(e as Map))));
        _page += 1;
      });
    } catch (_) {
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  /// 单会员太米同步：一人一次请求，失败只影响这一行
  Future<void> _syncTaimi(Member m) async {
    if (_syncing.contains(m.id)) return;
    final phone = m.phone.trim();
    if (phone.isEmpty) {
      _toast('${m.name.isEmpty ? '该会员' : m.name}没有手机号，太米按手机号查不到积分');
      return;
    }
    setState(() => _syncing.add(m.id));
    try {
      final r = await Api.taimiMember(phone);
      final points = _num(r['points']);
      final balance = _num(r['balance']);
      final ratio = _num(r['ratio']);
      final yuan = _num(r['yuanAvailable']);
      final at = DateTime.now();
      await TaimiCache.save(
        phone: phone,
        memberId: '${r['memberId'] ?? ''}',
        tmName: '${r['name'] ?? ''}',
        points: points,
        balance: balance,
        yuan: yuan,
        ratio: ratio,
        syncedAt: _fmt(at),
      );
      final row = await TaimiCache.get(phone);
      if (mounted) {
        setState(() => _cache[phone] = row ?? {});
        _toast('${m.name}：太米 ${points.toStringAsFixed(0)} 分，约抵 ¥${yuan.toStringAsFixed(2)}');
      }
    } on ApiException catch (e) {
      await TaimiCache.save(phone: phone, error: e.message);
      final row = await TaimiCache.get(phone);
      if (mounted) {
        setState(() => _cache[phone] = row ?? {});
        _toast('太米同步失败：${e.message}');
      }
    } catch (e) {
      await TaimiCache.save(phone: phone, error: '$e');
      final row = await TaimiCache.get(phone);
      if (mounted) {
        setState(() => _cache[phone] = row ?? {});
        _toast('太米同步失败：$e');
      }
    } finally {
      if (mounted) setState(() => _syncing.remove(m.id));
    }
  }

  double _num(dynamic v) => v == null ? 0 : (v is num ? v.toDouble() : double.tryParse('$v') ?? 0);

  String _fmt(DateTime d) =>
      '${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')} '
      '${d.hour.toString().padLeft(2, '0')}:${d.minute.toString().padLeft(2, '0')}';

  @override
  Widget build(BuildContext context) {
    final ready = _pre == null || _pre!['ready'] == true;
    return Scaffold(
      backgroundColor: const Color(0xFFF5F7F6),
      appBar: AppBar(
        backgroundColor: _primary,
        foregroundColor: Colors.white,
        title: const Text('会员信息'),
        actions: [
          IconButton(
            tooltip: '刷新列表',
            onPressed: _loading ? null : () => _load(reset: true),
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 12, 6),
          child: Row(children: [
            Expanded(child: SizedBox(height: 42, child: TextField(
              controller: _kwCtrl,
              textInputAction: TextInputAction.search,
              decoration: const InputDecoration(
                hintText: '姓名 / 手机号 / 卡号',
                prefixIcon: Icon(Icons.search, color: _primary),
                filled: true, fillColor: Colors.white,
                border: OutlineInputBorder(borderSide: BorderSide.none)),
              onSubmitted: (_) => _load(reset: true),
            ))),
            const SizedBox(width: 8),
            SizedBox(height: 42, child: ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: _primary, foregroundColor: Colors.white),
              onPressed: _loading ? null : () => _load(reset: true),
              child: const Text('查询'),
            )),
          ]),
        ),
        if (!ready)
          Container(
            width: double.infinity,
            color: const Color(0xFFFFF3E0),
            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
            child: Text(
              '太米未就绪：${_pre?['message'] ?? '请先到后台付款方式里登录太米'}',
              style: const TextStyle(fontSize: 12, color: Color(0xFF8D4E00)),
            ),
          ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
          child: Row(children: [
            Text('共 $_total 位会员', style: const TextStyle(fontSize: 12, color: Colors.grey)),
            const Spacer(),
            if (_pre != null && _pre!['ratio'] != null)
              Text('太米 1 元 = ${_num(_pre!['ratio']).toStringAsFixed(0)} 分',
                  style: const TextStyle(fontSize: 12, color: Colors.grey)),
          ]),
        ),
        Expanded(child: _rows.isEmpty
            ? Center(child: _loading
                ? const CircularProgressIndicator()
                : const Text('没有会员', style: TextStyle(color: Colors.grey)))
            : ListView.separated(
                controller: _scroll,
                padding: const EdgeInsets.fromLTRB(10, 4, 10, 12),
                itemCount: _rows.length + (_loadingMore ? 1 : 0),
                separatorBuilder: (_, __) => const SizedBox(height: 8),
                itemBuilder: (ctx, i) {
                  if (i >= _rows.length) {
                    return const Padding(
                      padding: EdgeInsets.symmetric(vertical: 12),
                      child: Center(child: SizedBox(width: 20, height: 20,
                          child: CircularProgressIndicator(strokeWidth: 2))),
                    );
                  }
                  return _rowCard(_rows[i]);
                },
              )),
      ]),
    );
  }

  Widget _rowCard(Member m) {
    final tm = _cache[m.phone.trim()];
    final hasTm = tm != null && tm['points'] != null;
    final err = '${tm?['error'] ?? ''}';
    final syncing = _syncing.contains(m.id);
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        borderRadius: BorderRadius.circular(10),
        onTap: widget.pickMode ? () => Navigator.pop(context, m) : () => _detail(m),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(12, 10, 8, 10),
          child: Row(children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Flexible(child: Text(m.name.isEmpty ? '未命名' : m.name,
                    style: const TextStyle(fontSize: 15, fontWeight: FontWeight.bold),
                    maxLines: 1, overflow: TextOverflow.ellipsis)),
                if (m.cardNo.isNotEmpty) ...[
                  const SizedBox(width: 6),
                  Text(m.cardNo, style: const TextStyle(fontSize: 11, color: Colors.grey)),
                ],
              ]),
              const SizedBox(height: 2),
              Text(m.phone.isEmpty ? '无手机号' : m.phone,
                  style: TextStyle(fontSize: 12, color: m.phone.isEmpty ? Colors.red : Colors.grey)),
              const SizedBox(height: 4),
              Wrap(spacing: 10, runSpacing: 2, children: [
                Text('余额 ¥${m.balance.toStringAsFixed(2)}',
                    style: const TextStyle(fontSize: 12, color: _primary, fontWeight: FontWeight.w600)),
                Text('积分 ${m.points}', style: const TextStyle(fontSize: 12, color: Colors.black54)),
              ]),
              const SizedBox(height: 2),
              if (hasTm)
                Text(
                  '太米 ${_num(tm['points']).toStringAsFixed(0)} 分 ≈ ¥${_num(tm['yuan']).toStringAsFixed(2)}'
                  '${'${tm['synced_at'] ?? ''}'.isEmpty ? '' : '　${tm['synced_at']}'}',
                  style: const TextStyle(fontSize: 12, color: Color(0xFF8D4E00)),
                )
              else
                const Text('太米积分未同步', style: TextStyle(fontSize: 12, color: Colors.grey)),
              if (err.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 2),
                  child: Text('上次失败：$err',
                      style: const TextStyle(fontSize: 11, color: Color(0xFFB71C1C)),
                      maxLines: 2, overflow: TextOverflow.ellipsis),
                ),
            ])),
            const SizedBox(width: 8),
            SizedBox(
              width: 88,
              height: 40,
              child: OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: _primary,
                  side: const BorderSide(color: _primary),
                  padding: EdgeInsets.zero,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
                ),
                onPressed: syncing ? null : () => _syncTaimi(m),
                child: syncing
                    ? const SizedBox(width: 16, height: 16,
                        child: CircularProgressIndicator(strokeWidth: 2, color: _primary))
                    : FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(hasTm ? '重新同步' : '太米同步',
                            style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600)),
                      ),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  /// 点行看详情（不开单据，只是把手机上的信息摊开）
  void _detail(Member m) {
    final tm = _cache[m.phone.trim()];
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(m.name.isEmpty ? '会员详情' : m.name, style: const TextStyle(fontSize: 17)),
        content: SizedBox(
          width: 340,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            _kv('手机号', m.phone.isEmpty ? '—' : m.phone),
            if (m.cardNo.isNotEmpty) _kv('卡号', m.cardNo),
            _kv('储值余额', '¥${m.balance.toStringAsFixed(2)}'),
            _kv('ERP 积分', '${m.points}'),
            const Divider(),
            _kv('太米积分', tm?['points'] == null ? '未同步' : _num(tm!['points']).toStringAsFixed(0)),
            _kv('太米可抵', tm?['yuan'] == null ? '—' : '¥${_num(tm!['yuan']).toStringAsFixed(2)}'),
            _kv('太米余额', tm?['balance'] == null ? '—' : '¥${_num(tm!['balance']).toStringAsFixed(2)}'),
            _kv('同步时间', '${tm?['synced_at'] ?? '—'}'),
            if ('${tm?['error'] ?? ''}'.isNotEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text('上次失败：${tm!['error']}',
                    style: const TextStyle(fontSize: 12, color: Color(0xFFB71C1C))),
              ),
          ]),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('关闭'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(backgroundColor: _primary, foregroundColor: Colors.white),
            onPressed: () {
              Navigator.pop(ctx);
              _syncTaimi(m);
            },
            child: const Text('太米同步'),
          ),
        ],
      ),
    );
  }

  Widget _kv(String k, String v) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 3),
        child: Row(children: [
          SizedBox(width: 84, child: Text(k, style: const TextStyle(fontSize: 13, color: Colors.grey))),
          Expanded(child: Text(v, style: const TextStyle(fontSize: 14))),
        ]),
      );
}
