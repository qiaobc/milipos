import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import 'models.dart';

/// 本地存储：挂单、离线订单、商品缓存。用 SharedPreferences 存 JSON，安卓7完全支持。
class LocalStore {
  static const _keyHeld = 'held_orders';      // 挂单列表
  static const _keyOffline = 'offline_orders'; // 待同步离线单
  static const _keyProducts = 'product_cache'; // 商品缓存（离线可用）

  static Future<void> _write(String key, Object value) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(key, jsonEncode(value));
  }

  static Future<dynamic> _read(String key, dynamic fallback) async {
    final prefs = await SharedPreferences.getInstance();
    final s = prefs.getString(key);
    if (s == null || s.isEmpty) return fallback;
    try {
      return jsonDecode(s);
    } catch (_) {
      return fallback;
    }
  }

  // ---------- 挂单 ----------
  /// 挂单列表：始终按单号升序；兼容老数据（无 no 字段时按原顺序补号）
  static Future<List<Map<String, dynamic>>> getHeld() async {
    final d = await _read(_keyHeld, []);
    final list = ((d as List?) ?? []).map((e) => Map<String, dynamic>.from(e)).toList();
    for (int i = 0; i < list.length; i++) {
      if ('${list[i]['no'] ?? ''}'.isEmpty) {
        list[i]['no'] = (i + 1).toString().padLeft(3, '0');
      }
    }
    list.sort((a, b) => '${a['no']}'.compareTo('${b['no']}'));
    return list;
  }

  /// 生成下一个挂单号（001、002…，取现有最大号+1，删除后不重复）
  static Future<String> nextHeldNo() async {
    final list = await getHeld();
    int max = 0;
    for (final h in list) {
      final digits = '${h['no'] ?? ''}'.replaceAll(RegExp(r'\D'), '');
      final n = int.tryParse(digits) ?? 0;
      if (n > max) max = n;
    }
    return (max + 1).toString().padLeft(3, '0');
  }

  static Future<void> addHeld(Map<String, dynamic> order) async {
    final list = await getHeld();
    list.add(order);
    list.sort((a, b) => '${a['no']}'.compareTo('${b['no']}'));
    await _write(_keyHeld, list);
  }

  static Future<void> removeHeld(int index) async {
    final list = await getHeld();
    if (index >= 0 && index < list.length) list.removeAt(index);
    await _write(_keyHeld, list);
  }

  static Future<void> removeHeldByNo(String no) async {
    final list = await getHeld();
    list.removeWhere((h) => '${h['no']}' == no);
    await _write(_keyHeld, list);
  }

  // ---------- 离线订单 ----------
  static Future<List<Map<String, dynamic>>> getOffline() async {
    final d = await _read(_keyOffline, []);
    return ((d as List?) ?? []).map((e) => Map<String, dynamic>.from(e)).toList();
  }

  static Future<void> addOffline(Map<String, dynamic> order) async {
    final list = await getOffline();
    list.add(order);
    await _write(_keyOffline, list);
  }

  static Future<void> removeOffline(int index) async {
    final list = await getOffline();
    if (index >= 0 && index < list.length) list.removeAt(index);
    await _write(_keyOffline, list);
  }

  static Future<void> removeOfflineByNo(String no) async {
    final list = await getOffline();
    list.removeWhere((h) => '${h['externalNo'] ?? ''}' == no);
    await _write(_keyOffline, list);
  }

  /// 记录某笔离线单最近一次上传/落库失败原因，供订单页展示。
  static Future<void> setOfflineError(String no, String? error) async {
    final list = await getOffline();
    for (final item in list) {
      if ('${item['externalNo'] ?? ''}' == no) {
        if (error == null || error.isEmpty) {
          item.remove('lastError');
        } else {
          item['lastError'] = error;
        }
      }
    }
    await _write(_keyOffline, list);
  }

  // ---------- 商品缓存 ----------
  static Future<List<Product>> getProducts() async {
    final d = await _read(_keyProducts, []);
    return (d as List?)?.map((e) => Product.fromJson(Map<String, dynamic>.from(e))).toList() ?? [];
  }

  static Future<void> saveProducts(List<Product> products) async {
    await _write(_keyProducts, products.map((p) => p.toJson()).toList());
  }
}
