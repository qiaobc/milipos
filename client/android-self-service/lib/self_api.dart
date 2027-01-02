import 'api.dart';
import 'models.dart';

/// 自助机专用接口封装：复用 api.dart 的鉴权头与错误处理，兼容后台多种字段名。
class SelfApi {
  static double numOf(dynamic v) => v == null
      ? 0
      : (v is num ? v : num.tryParse('$v') ?? 0).toDouble();

  static String strOf(dynamic v, [String fallback = '']) =>
      v == null ? fallback : '$v';

  static Map<String, dynamic> mapOf(dynamic v) =>
      v is Map<String, dynamic> ? v : (v is Map ? Map<String, dynamic>.from(v) : <String, dynamic>{});

  static List<dynamic> listOf(dynamic v) {
    if (v is List) return v;
    final m = mapOf(v);
    for (final k in ['records', 'list', 'items', 'rows', 'data']) {
      if (m[k] is List) return m[k] as List;
    }
    return [];
  }

  static String firstStr(Map<String, dynamic> m, List<String> keys, [String fallback = '']) {
    for (final k in keys) {
      final v = m[k];
      if (v != null && '$v'.isNotEmpty) return '$v';
    }
    return fallback;
  }

  /// 商品列表（page=1&size=300）
  static Future<List<Product>> loadProducts() async {
    final raw = await Api.products(page: 1, size: 300);
    return listOf(raw).whereType<Map>().map((e) => Product.fromJson(Map<String, dynamic>.from(e))).toList();
  }

  /// 扫码查商品：13/18 位生鲜秤码均按完整字符串提交
  static Future<Product> byCode(String code) async {
    final raw = await Api.byCode(code);
    final m = mapOf(raw);
    if (m.isEmpty) {
      // 有些接口直接返回商品平铺字段
      throw ApiException(-1, '未找到对应商品');
    }
    return Product.fromJson(m);
  }

  /// 支付方式列表
  static Future<List<PayMethod>> loadPayMethods() async {
    final raw = await Api.payMethods();
    return raw.whereType<Map>().map((e) => PayMethod.fromJson(Map<String, dynamic>.from(e))).toList();
  }

  /// 门店选项
  static Future<List<Map<String, dynamic>>> loadStores() async {
    final raw = await Api.storeOptions();
    return listOf(raw).whereType<Map>().map((e) => Map<String, dynamic>.from(e)).toList();
  }

  /// 会员识别：优先 /api/members/identify/{keyword}，失败回退 /api/member/search?kw=
  static Future<Member?> identifyMember(String keyword) async {
    try {
      final raw = await Api.identifyMember(keyword);
      final m = mapOf(raw);
      if (m.isNotEmpty && (m['id'] != null || m['member_id'] != null || m['name'] != null)) {
        return Member.fromJson(m);
      }
    } catch (_) {
      // 回退 ERP 口径检索
    }
    final raw = await Api.memberSearch(keyword);
    final list = listOf(raw);
    if (list.isEmpty) return null;
    final first = list.whereType<Map>().first;
    return Member.fromJson(Map<String, dynamic>.from(first));
  }

  /// 开单：payments 为空用于线上二维码；会员卡支付时传入 BALANCE
  static Future<CheckoutResult> checkout({
    required List<Map<String, dynamic>> items,
    required List<Map<String, dynamic>> payments,
    int? memberId,
  }) async {
    final raw = await Api.checkout(items: items, payments: payments, memberId: memberId);
    final m = mapOf(raw);
    return CheckoutResult(
      orderId: m['order_id'] != null
          ? numOf(m['order_id']).toInt()
          : numOf(m['id']).toInt(),
      orderNo: firstStr(m, ['order_no', 'orderNo', 'no']),
      payable: numOf(m['payable'] ?? m['payable_amount'] ?? m['amount']),
      paid: numOf(m['paid'] ?? m['paid_amount']),
      localOrderNo: firstStr(m, ['local_order_no', 'localOrderNo']),
    );
  }

  /// 生成巨彩付/微信/支付宝收款二维码
  static Future<Map<String, dynamic>> createQr({
    required String channel,
    required String orderNo,
    required double amount,
  }) async {
    final raw = await Api.post('/api/payments/qr', body: {
      'channel': channel,
      'orderNo': orderNo,
      'amount': amount,
    });
    final m = mapOf(raw);
    final url = firstStr(m, [
      'url', 'qrUrl', 'qr_url', 'payUrl', 'pay_url', 'code_url', 'codeUrl',
      'qrCode', 'qrcode', 'content', 'qr_content', 'link',
    ]);
    return {
      'url': url,
      'tradeNo': firstStr(m, ['tradeNo', 'trade_no', 'transactionId', 'transaction_id', 'out_trade_no', 'id']),
      'expireSeconds': numOf(m['expireSeconds'] ?? m['expire_seconds'] ?? 120).toInt(),
      'raw': m,
    };
  }

  /// 查询支付状态
  static Future<Map<String, dynamic>> queryPayment({
    required String channel,
    required String tradeNo,
  }) async {
    final raw = await Api.get('/api/payments/query', query: {
      'channel': channel,
      'tradeNo': tradeNo,
    });
    final m = mapOf(raw);
    return {
      'status': firstStr(m, ['status', 'payStatus', 'state'], 'NOTFOUND').toUpperCase(),
      'channelTradeNo': firstStr(m, ['channelTradeNo', 'channel_trade_no', 'tradeNo', 'trade_no']),
      'paidAmount': numOf(m['paidAmount'] ?? m['paid_amount'] ?? m['amount']),
      'message': firstStr(m, ['message', 'msg']),
    };
  }

  /// 支付成功后记账
  static Future<dynamic> recordOrderPay({
    required int orderId,
    required String channel,
    required double paidAmount,
    required String channelTradeNo,
    String wallet = '',
  }) async {
    return await Api.post('/api/orders/pay', body: {
      'orderId': orderId,
      'channel': channel,
      'paidAmount': paidAmount,
      'channelTradeNo': channelTradeNo,
      'wallet': wallet,
    });
  }
}
