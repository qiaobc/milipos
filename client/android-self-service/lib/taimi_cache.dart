import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

/// 太米积分本地快照（v1.9.4）
///
/// 太米积分与太米余额在太米平台，不在我们数据库里；这里只存「上次手动同步拿到的结果」，
/// 用于会员列表离线和弱网时显示参考值，交班/结算仍以服务端实时查询为准。
class TaimiCache {
  static Database? _db;

  static Future<Database> _open() async {
    if (_db != null) return _db!;
    final base = await getDatabasesPath();
    _db = await openDatabase(
      p.join(base, 'mili_pos_cache.db'),
      version: 1,
      onCreate: (db, v) async {
        await db.execute('''
          CREATE TABLE taimi_member(
            phone TEXT PRIMARY KEY,
            member_id TEXT,
            tm_name TEXT,
            points REAL,
            balance REAL,
            yuan REAL,
            ratio REAL,
            synced_at TEXT,
            error TEXT
          )
        ''');
      },
    );
    return _db!;
  }

  /// 保存一条同步结果；error 非空表示这次同步失败（保留上次成功的时间与数值）
  static Future<void> save({
    required String phone,
    String? memberId,
    String? tmName,
    double? points,
    double? balance,
    double? yuan,
    double? ratio,
    String? syncedAt,
    String? error,
  }) async {
    try {
      final db = await _open();
      final old = await get(phone);
      final row = <String, Object?>{
        'phone': phone,
        'member_id': memberId ?? old?['member_id'],
        'tm_name': tmName ?? old?['tm_name'],
        'points': points ?? old?['points'],
        'balance': balance ?? old?['balance'],
        'yuan': yuan ?? old?['yuan'],
        'ratio': ratio ?? old?['ratio'],
        // 失败时不覆盖上次成功时间，避免看起来像刚同步过
        'synced_at': (error == null || error.isEmpty) ? (syncedAt ?? DateTime.now().toString()) : old?['synced_at'],
        'error': error ?? '',
      };
      await db.insert('taimi_member', row, conflictAlgorithm: ConflictAlgorithm.replace);
    } catch (_) {
      // 本地缓存失败不影响收银，忽略
    }
  }

  static Future<Map<String, dynamic>?> get(String phone) async {
    try {
      final db = await _open();
      final rows = await db.query('taimi_member', where: 'phone=?', whereArgs: [phone], limit: 1);
      if (rows.isEmpty) return null;
      return Map<String, dynamic>.from(rows.first);
    } catch (_) {
      return null;
    }
  }

  /// 一次性读全表，列表页用内存 map 渲染，避免逐行查库
  static Future<Map<String, Map<String, dynamic>>> all() async {
    try {
      final db = await _open();
      final rows = await db.query('taimi_member');
      return {
        for (final r in rows) '${r['phone']}': Map<String, dynamic>.from(r),
      };
    } catch (_) {
      return {};
    }
  }

  static Future<void> clear() async {
    try {
      final db = await _open();
      await db.delete('taimi_member');
    } catch (_) {}
  }
}
