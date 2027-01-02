import 'package:flutter/material.dart';
import '../api.dart';
import '../models.dart';
import '../storage.dart';

/// 商品同步页（布局对齐真机截图：品牌 + 圆形进度 + 商品条码百分比）
/// 拉取后台商品并缓存到本地，供收银页离线可用。
class SyncPage extends StatefulWidget {
  const SyncPage({super.key});

  @override
  State<SyncPage> createState() => _SyncPageState();
}

class _SyncPageState extends State<SyncPage> {
  double _progress = 0;
  String _status = '准备同步…';
  bool _done = false;
  static const Color _primary = Color(0xFF00897B);

  @override
  void initState() {
    super.initState();
    _sync();
  }

  Future<void> _sync() async {
    try {
      if (!mounted) return;
      setState(() => _status = '正在同步商品条码…');
      final all = <dynamic>[];
      int page = 1;
      const size = 200;
      while (true) {
        final data = await Api.products(page: page, size: size);
        final list = (data['list'] as List?) ?? [];
        all.addAll(list);
        if (mounted) {
          setState(() {
            _status = '正在同步商品条码… ${all.length} 项';
            _progress = data['has_more'] == true ? 0.5 : 0.9;
          });
        }
        if (data['has_more'] == true && page < 60) {
          page++;
        } else {
          break;
        }
      }
      final products = all.map((e) => Product.fromJson(
          Map<String, dynamic>.from(e as Map))).toList();
      await LocalStore.saveProducts(products);
      if (!mounted) return;
      setState(() {
        _progress = 1;
        _status = '同步完成，共 ${products.length} 个商品';
        _done = true;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _status = '同步失败：$e');
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xFFF2F8F7),
      body: Center(
        child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
          Row(mainAxisAlignment: MainAxisAlignment.center, children: [
            Container(width: 40, height: 40,
              decoration: BoxDecoration(color: _primary, borderRadius: BorderRadius.circular(8)),
              child: const Icon(Icons.point_of_sale, color: Colors.white, size: 24)),
            const SizedBox(width: 10),
            const Text('零售收银台', style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold)),
          ]),
          const SizedBox(height: 6),
          const Text('V1.9.0', style: TextStyle(fontSize: 12, color: Colors.grey)),
          const SizedBox(height: 60),
          SizedBox(
            width: 150, height: 150,
            child: CircularProgressIndicator(
              value: _done ? null : _progress,
              strokeWidth: 8,
              backgroundColor: Colors.white,
              valueColor: const AlwaysStoppedAnimation<Color>(_primary),
            ),
          ),
          const SizedBox(height: 20),
          const Text('商品条码', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
          const SizedBox(height: 6),
          Text(_done ? '100%' : '${(_progress * 100).round()}%',
              style: const TextStyle(fontSize: 20, color: _primary, fontWeight: FontWeight.bold)),
          const SizedBox(height: 12),
          Text(_status, style: const TextStyle(fontSize: 13, color: Colors.grey)),
          const SizedBox(height: 30),
          if (_done)
            ElevatedButton.icon(
              style: ElevatedButton.styleFrom(
                backgroundColor: _primary, foregroundColor: Colors.white),
              icon: const Icon(Icons.arrow_forward),
              label: const Text('进入收银'),
              onPressed: () => Navigator.pop(context, true),
            ),
        ]),
      ),
    );
  }
}
