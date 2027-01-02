import 'package:flutter/material.dart';
import '../api.dart';
import '../offline_sync.dart';
import '../storage.dart';
import 'held_orders_dialog.dart';

/// 订单页：挂单恢复、订单查询、整单退货、离线单管理
class OrdersPage extends StatefulWidget {
  /// 底部 Tab 模式传入：取单后把挂单交回收银页恢复并切回收银
  final Future<void> Function(Map<String, dynamic> order)? onResumeHeld;
  const OrdersPage({super.key, this.onResumeHeld});
  @override
  State<OrdersPage> createState() => _OrdersPageState();
}

class _OrdersPageState extends State<OrdersPage> with SingleTickerProviderStateMixin {
  late TabController _tab;
  List<Map<String, dynamic>> _held = [];
  List<Map<String, dynamic>> _offline = [];
  List<dynamic> _orders = [];
  final TextEditingController _searchCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    _tab = TabController(length: 3, vsync: this);
    _refreshHeld();
  }

  Future<void> _refreshHeld() async {
    final h = await LocalStore.getHeld();
    final o = await LocalStore.getOffline();
    if (mounted) setState(() { _held = h; _offline = o; });
  }

  Future<void> _search() async {
    final no = _searchCtrl.text.trim();
    if (no.isEmpty) {
      _toast('请输入单号或小票号');
      return;
    }
    try {
      final d = await Api.lookup(no);
      if (mounted) setState(() => _orders = (d as List?) ?? []);
      if ((d as List?)?.isEmpty ?? true) _toast('未查到订单');
    } on ApiException catch (e) {
      _toast(e.message);
    }
  }

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  Future<void> _returnOrder(int id) async {
    final reasonCtrl = TextEditingController(text: '收银台退货');
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('整单退货'),
        content: TextField(controller: reasonCtrl, decoration: const InputDecoration(labelText: '退货原因')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('确认')),
        ],
      ),
    );
    if (confirm != true) return;
    try {
      await Api.returnOrder(id, reasonCtrl.text);
      _toast('退货申请已提交');
      _search();
    } on ApiException catch (e) {
      _toast(e.message);
    }
  }

  Future<void> _resumeHeld(Map<String, dynamic> order) async {
    if (widget.onResumeHeld != null) {
      await widget.onResumeHeld!(order);
    } else if (mounted) {
      // Navigator.push 打开时把挂单返回给收银页
      Navigator.pop(context, order);
    }
  }

  Future<void> _syncOffline() async {
    final r = await OfflineSync.syncAll();
    await _refreshHeld();
    if (!mounted) return;
    final parts = <String>[];
    if (r.synced > 0) parts.add('已同步 ${r.synced} 笔');
    if (r.error != null) parts.add('未上传 ${r.pending} 笔：${r.error}');
    if (parts.isEmpty) parts.add('没有待同步的离线单');
    _toast(parts.join('；'));
  }

  Future<void> _deleteOffline(int index) async {
    final o = _offline[index];
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('删除离线单'),
        content: Text('确认删除 ${o['externalNo']}（¥${o['payable']}）？\n删除后本机将不再保留这笔未上传的收款记录。'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('取消')),
          TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('确认删除')),
        ],
      ),
    );
    if (ok != true) return;
    await LocalStore.removeOffline(index);
    await _refreshHeld();
    _toast('已删除离线单');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('订单 / 挂单'),
        bottom: TabBar(controller: _tab, tabs: [
          const Tab(text: '订单查询'),
          const Tab(text: '挂单'),
          Tab(text: _offline.isEmpty ? '离线单' : '离线单(${_offline.length})'),
        ]),
      ),
      body: TabBarView(controller: _tab, children: [
        // 订单查询
        Padding(
          padding: const EdgeInsets.all(12),
          child: Column(children: [
            Row(children: [
              Expanded(child: TextField(controller: _searchCtrl,
                  decoration: const InputDecoration(hintText: '输入单号/小票号',
                      border: OutlineInputBorder(),
                      contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 8)),
                  onSubmitted: (_) => _search())),
              const SizedBox(width: 8),
              ElevatedButton(onPressed: _search, child: const Text('查询')),
            ]),
            const SizedBox(height: 12),
            Expanded(child: _orders.isEmpty
                ? const Center(child: Text('输入单号查询订单', style: TextStyle(color: Colors.grey)))
                : ListView.builder(itemCount: _orders.length, itemBuilder: (ctx, i) {
                    final o = Map<String, dynamic>.from(_orders[i]);
                    final id = o['id'];
                    return Card(child: ListTile(
                      title: Text('单号：${o['order_no'] ?? ''}'),
                      subtitle: Text('应收 ¥${o['payable'] ?? 0}  实收 ¥${o['paid'] ?? 0}  状态 ${o['status']}'),
                      trailing: TextButton(onPressed: () => _returnOrder(id is int ? id : int.tryParse('$id') ?? 0),
                          child: const Text('退货', style: TextStyle(color: Colors.red))),
                    ));
                  })),
          ]),
        ),
        // 挂单：左侧单号/时间列表，右侧详情，直接取单到购物车
        HeldOrdersView(key: ValueKey('held_${_held.length}'), onResume: _resumeHeld),
        // 离线单
        Column(children: [
          if (_offline.isNotEmpty)
            Padding(padding: const EdgeInsets.all(8),
              child: ElevatedButton.icon(
                icon: const Icon(Icons.cloud_upload),
                label: Text('立即同步全部离线单（${_offline.length} 笔）'),
                onPressed: _syncOffline,
              )),
          Expanded(child: _offline.isEmpty
              ? const Center(child: Text('暂无离线单', style: TextStyle(color: Colors.grey)))
              : ListView.separated(
                  itemCount: _offline.length,
                  separatorBuilder: (_, __) => const Divider(height: 1),
                  itemBuilder: (ctx, i) {
                    final o = _offline[i];
                    final err = '${o['lastError'] ?? ''}';
                    return ListTile(
                      leading: Icon(Icons.cloud_off,
                          color: err.isEmpty ? Colors.orange : Colors.red),
                      title: Text('${o['externalNo']}',
                          style: const TextStyle(fontWeight: FontWeight.bold)),
                      subtitle: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text('¥${o['payable']} · ${o['createdAt'] ?? ''}'),
                          if (err.isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 4),
                              child: Text('未上传原因：$err',
                                  style: const TextStyle(color: Colors.red, fontSize: 12)),
                            ),
                        ],
                      ),
                      isThreeLine: err.isNotEmpty,
                      trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                        TextButton(onPressed: () async {
                          final r = await OfflineSync.syncAll(onlyNo: '${o['externalNo']}');
                          await _refreshHeld();
                          if (!mounted) return;
                          _toast(r.error != null ? '同步失败：${r.error}' :
                              (r.synced > 0 ? '已同步 ${r.synced} 笔' : '没有可同步的离线单'));
                        }, child: const Text('重传')),
                        IconButton(icon: const Icon(Icons.delete_outline, color: Colors.red),
                            tooltip: '删除', onPressed: () => _deleteOffline(i)),
                      ]),
                    );
                  })),
        ]),
      ]),
    );
  }
}
