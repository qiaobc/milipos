import 'api.dart';
import 'storage.dart';

/// 离线单同步结果。
/// 只有后台明确确认「已落正式销售单 + 扣库存」的单据才会从本机移除，
/// 其余一律保留并带失败原因，避免断网数据被误删造成丢账。
class OfflineSyncResult {
  final int synced;
  final int pending;
  final String? error;
  OfflineSyncResult({required this.synced, required this.pending, this.error});

  bool get ok => error == null;
}

class OfflineSync {
  static double _num(dynamic v) =>
      v == null ? 0 : (v is num ? v.toDouble() : double.tryParse('$v') ?? 0);

  /// 逐单上报 + 逐单触发落库，严格按后台返回判定成功与否。
  static Future<OfflineSyncResult> syncAll({
    String? onlyNo,
    void Function(String no, String? reason)? onProgress,
  }) async {
    final all = await LocalStore.getOffline();
    final list = onlyNo == null
        ? all
        : all.where((o) => '${o['externalNo'] ?? ''}' == onlyNo).toList();
    if (list.isEmpty) return OfflineSyncResult(synced: 0, pending: all.length);

    int synced = 0;
    final failures = <String>[];

    for (final order in list) {
      final no = '${order['externalNo'] ?? ''}';
      if (no.isEmpty) {
        failures.add('无单号离线单');
        continue;
      }
      try {
        onProgress?.call(no, null);
        // 1) 上报到后台 sync_offline_order 队列
        final push = await Api.pushOfflineOrders([order]);
        final accepted = _num(push?['accepted']).toInt();
        final duplicated = _num(push?['duplicated']).toInt();
        final pushFailed = _num(push?['failed']).toInt();
        if (accepted + duplicated <= 0) {
          final reason = '上报未接收（failed=$pushFailed）';
          await LocalStore.setOfflineError(no, reason);
          failures.add('$no：$reason');
          continue;
        }

        // 2) 触发队列处理：把离线单落成正式销售单 + 扣库存
        final proc = await Api.processOffline();
        final details = (proc?['details'] as List?) ?? [];
        Map<String, dynamic>? mine;
        for (final d in details) {
          final m = d is Map ? Map<String, dynamic>.from(d) : null;
          if (m != null && '${m['externalNo']}' == no) {
            mine = m;
            break;
          }
        }
        if (mine != null && '${mine['status']}' == 'failed') {
          final reason = '${mine['reason'] ?? '后台处理失败'}';
          await LocalStore.setOfflineError(no, reason);
          failures.add('$no：$reason');
          continue;
        }
        if (mine == null || '${mine['status']}' != 'synced') {
          // 队列单次最多处理 50 条，本单可能还没轮到；保留本机，下次继续
          final reason = '后台尚未确认落库，保留待重试';
          await LocalStore.setOfflineError(no, reason);
          failures.add('$no：$reason');
          continue;
        }

        // 3) 后台明确 synced，才删除本机离线单并清掉失败原因
        await LocalStore.setOfflineError(no, null);
        await LocalStore.removeOfflineByNo(no);
        synced++;
      } on ApiException catch (e) {
        final reason = e.code == 401 ? '登录已过期，请重新登录后重试' : e.message;
        await LocalStore.setOfflineError(no, reason);
        failures.add('$no：$reason');
        if (e.code == 401) break;
      } catch (e) {
        final reason = '连接失败：$e';
        await LocalStore.setOfflineError(no, reason);
        failures.add('$no：$reason');
        break; // 网络断开，后续单同理，停止重试
      }
    }

    final remaining = await LocalStore.getOffline();
    return OfflineSyncResult(
      synced: synced,
      pending: remaining.length,
      error: failures.isEmpty ? null : failures.join('；'),
    );
  }
}
