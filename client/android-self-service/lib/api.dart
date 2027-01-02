import 'dart:convert';
import 'package:http/http.dart' as http;
import 'config.dart';

/// 业务异常：后端 code != 0 或网络错误时抛出，页面层统一提示。
class ApiException implements Exception {
  final int code;
  final String message;
  ApiException(this.code, this.message);
  @override
  String toString() => message;
}

/// 网络层：统一拼接地址、带令牌、解析 {code,message,data} 结构。
class Api {
  static Duration timeout = const Duration(seconds: 15);

  static Map<String, String> get _headers => {
        'Content-Type': 'application/json; charset=utf-8',
        // 自助机显式声明 self：后台按 X-Client-Source 识别为「自助收款机」
        // （旧版后台不识别 self 时仍按 UA 兜底为安卓通道，不影响使用）
        'X-Client-Source': 'self',
        // 固定设备标识 SELF_<时间戳>：登录时写进令牌，后续开单按它把来源标为自助机
        if (AppConfig.clientId.isNotEmpty) 'X-Client-Id': AppConfig.clientId,
        if (AppConfig.token != null && AppConfig.token!.isNotEmpty)
          'Authorization': 'Bearer ${AppConfig.token}',
        // 总部账号收银时靠这个头指定当前门店，否则后台 currentStoreId() 会是 0 导致开单失败
        if (AppConfig.storeId != null) 'X-Store-Id': '${AppConfig.storeId}',
      };

  static Future<dynamic> _req(String method, String path,
      {Map<String, dynamic>? body, Map<String, String>? query}) async {
    final uri = Uri.parse('${AppConfig.apiBase}$path').replace(
      queryParameters: query == null ? null : query.map((k, v) => MapEntry(k, v.toString())),
    );
    try {
      late http.Response resp;
      if (method == 'GET') {
        resp = await http.get(uri, headers: _headers).timeout(timeout);
      } else if (method == 'POST') {
        resp = await http.post(uri, headers: _headers, body: jsonEncode(body ?? {})).timeout(timeout);
      } else if (method == 'PUT') {
        resp = await http.put(uri, headers: _headers, body: jsonEncode(body ?? {})).timeout(timeout);
      } else {
        resp = await http.delete(uri, headers: _headers).timeout(timeout);
      }
      final Map<String, dynamic> json;
      try {
        json = jsonDecode(utf8.decode(resp.bodyBytes)) as Map<String, dynamic>;
      } catch (_) {
        throw ApiException(-1, '服务器返回的不是有效数据（HTTP ${resp.statusCode}）');
      }
      final code = json['code'] is int ? json['code'] as int : int.tryParse('${json['code']}') ?? -1;
      if (code == 0) return json['data'];
      // 401 令牌过期
      if (code == 401 || resp.statusCode == 401) {
        await AppConfig.saveToken(null);
        throw ApiException(401, '登录已过期，请重新登录');
      }
      throw ApiException(code, '${json['message'] ?? json['msg'] ?? '请求失败'}');
    } on ApiException {
      rethrow;
    } on http.ClientException catch (e) {
      throw ApiException(-1, '连接失败：${e.message}。请检查手机与电脑是否同一WiFi、服务器地址是否正确');
    } catch (e) {
      throw ApiException(-1, '请求失败：$e');
    }
  }

  static Future<dynamic> get(String path, {Map<String, String>? query}) =>
      _req('GET', path, query: query);
  static Future<dynamic> post(String path, {Map<String, dynamic>? body}) =>
      _req('POST', path, body: body);
  static Future<dynamic> put(String path, {Map<String, dynamic>? body}) =>
      _req('PUT', path, body: body);

  /// 退出登记（后台清理登录会话；失败不影响本机退出）
  static Future<dynamic> logout() async => await post('/api/auth/logout');

  /// 登录。返回 data（含 token/user/config）。
  static Future<Map<String, dynamic>> login(String username, String password,
      {bool confirm = false}) async {
    final data = await post('/api/auth/login', body: {
      'username': username,
      'password': password,
      // 后台 V1.10.0：带 clientId 才识别为收银台，跳过 Web 重复登录确认，令牌 30 天
      'clientId': AppConfig.clientId,
      if (confirm) 'confirm': true,
    });
    return data as Map<String, dynamic>;
  }

  /// 登录后再取一次当前用户信息（角色、权限、门店）。
  static Future<Map<String, dynamic>> me() async {
    return (await get('/api/auth/me')) as Map<String, dynamic>;
  }

  /// 收银员按钮权限
  static Future<Map<String, dynamic>> perms() async =>
      (await get('/api/pos/perms')) as Map<String, dynamic>;

  /// 支付方式列表
  static Future<List<dynamic>> payMethods() async {
    final d = await get('/api/pay-method/list');
    return (d as List?) ?? [];
  }

  /// 今日汇总
  static Future<Map<String, dynamic>> today() async =>
      (await get('/api/pos/today')) as Map<String, dynamic>;

  /// 商品下发（分页）
  static Future<Map<String, dynamic>> products({int page = 1, int size = 60, String? keyword}) async {
    final q = <String, String>{'page': '$page', 'size': '$size'};
    if (keyword != null && keyword.isNotEmpty) q['keyword'] = keyword;
    return (await get('/api/pos/products', query: q)) as Map<String, dynamic>;
  }

  /// 扫码查商品
  static Future<dynamic> byCode(String code) async =>
      await get('/api/pos/product/by-code', query: {'code': code});

  /// 促销试算（服务端权威算价）
  static Future<Map<String, dynamic>> promotionCalc({
    required List<Map<String, dynamic>> items,
    int? memberId,
  }) async {
    return (await post('/api/pos/promotion/calc', body: {
      'member_id': memberId ?? 0,
      'items': items,
    })) as Map<String, dynamic>;
  }

  /// 开单收款。items: sku_id/qty/price/discount_rate；payments: pay_type/amount/trade_no
  static Future<Map<String, dynamic>> checkout({
    required List<Map<String, dynamic>> items,
    required List<Map<String, dynamic>> payments,
    String? localOrderNo,
    int? memberId,
    double discountAmount = 0,
    double roundOff = 0,
    int usePoints = 0,
    String? remark,
    String? cashierName,
    int? warehouseId,
    List<int>? couponIds,
  }) async {
    return (await post('/api/pos/checkout', body: {
      'local_order_no': localOrderNo,
      'warehouse_id': warehouseId,
      'member_id': memberId ?? 0,
      'items': items,
      'payments': payments,
      'discount_amount': discountAmount,
      'round_off': roundOff,
      'use_points': usePoints,
      'remark': remark ?? '',
      'cashier_name': cashierName ?? '',
      if (couponIds != null && couponIds.isNotEmpty) 'coupon_ids': couponIds,
    })) as Map<String, dynamic>;
  }

  /// 按单号/小票号查订单
  static Future<dynamic> lookup(String no) async =>
      await get('/api/pos/orders/lookup', query: {'no': no});

  /// 整单退货
  static Future<dynamic> returnOrder(int orderId, String reason) async =>
      await post('/api/pos/orders/$orderId/return', body: {'reason': reason});

  /// 会员识别（手机号/卡号）
  static Future<dynamic> identifyMember(String keyword) async =>
      await get('/api/members/identify/${Uri.encodeComponent(keyword)}');

  /// 批量上报离线订单
  static Future<dynamic> pushOfflineOrders(List<Map<String, dynamic>> orders) async =>
      await post('/api/sync/offline-orders', body: orders as dynamic);

  /// 触发后台处理离线队列（落正式单 + 扣库存）
  static Future<dynamic> processOffline({int limit = 50}) async =>
      await post('/api/sync/offline-orders/process', body: {'limit': limit});

  /// 门店下拉选项（总部账号需要先选门店）
  static Future<dynamic> storeOptions() async => await get('/api/stores/options');

  // ==================== v1.7.0：后台能力互通 ====================

  /// 收银台显示配置 + 13/18 位秤码规则（GET /api/pos/config → {map, list}）
  static Future<Map<String, dynamic>> posConfig() async =>
      (await get('/api/pos/config')) as Map<String, dynamic>;

  /// 保存收银台显示配置：items = [{key, value}]，key 不带 pos_ 前缀
  static Future<dynamic> savePosConfig(List<Map<String, dynamic>> items) async =>
      await put('/api/pos/config', body: {'items': items});

  /// 商品设置（秤码 13/18 位规则的定义与当前值）
  static Future<Map<String, dynamic>> productSettings() async =>
      (await get('/api/product-settings')) as Map<String, dynamic>;

  /// 保存商品设置（PUT /api/product-settings，需 product:setting 权限）
  static Future<dynamic> saveProductSettings(Map<String, dynamic> values) async =>
      await put('/api/product-settings', body: values);

  /// 收银台扫码快速建档
  static Future<dynamic> quickCreateGoods(Map<String, dynamic> body) async =>
      await post('/api/pos/goods/quick-create', body: body);

  /// 当前进行中的班次（没有返回 null）
  static Future<dynamic> shiftCurrent() async => await get('/api/pos/shift/current');

  /// 开班（幂等）
  static Future<dynamic> shiftOpen({double beginCash = 0}) async =>
      await post('/api/pos/shift/open', body: {'begin_cash': beginCash});

  /// 交班（单数/营业额由服务端重算）
  static Future<dynamic> shiftClose({double actualCash = 0, String remark = ''}) async =>
      await post('/api/pos/shift/close', body: {'actual_cash': actualCash, 'remark': remark});

  /// 修改自己的登录密码
  static Future<dynamic> changePassword(String oldPassword, String newPassword) async =>
      await put('/api/auth/password', body: {
        'oldPassword': oldPassword,
        'newPassword': newPassword,
      });

  /// 收银台敏感操作留痕（改价/改量/删行/清空/打折/抹零/挂单/撤销/退货/积分）
  static Future<dynamic> posLog(Map<String, dynamic> body) async =>
      await post('/api/system/pos-log', body: body);

  /// 会员检索（ERP 口径，支持手机号/卡号/会员号/姓名）
  static Future<dynamic> memberSearch(String kw) async =>
      await get('/api/member/search', query: {'kw': kw});

  /// 收银台快速开卡
  static Future<dynamic> memberQuick({required String mobile, String name = ''}) async =>
      await post('/api/member/quick', body: {'mobile': mobile, 'name': name});

  /// 收银台会员充值
  static Future<dynamic> memberRecharge({
    required int memberId,
    required double amount,
    String payType = 'CASH',
    String remark = '',
  }) async =>
      await post('/api/member/recharge', body: {
        'member_id': memberId,
        'amount': amount,
        'pay_type': payType,
        'remark': remark,
      });

  /// 收银台积分上下文（可用积分 / 抵现规则 / 会员日）
  static Future<dynamic> pointsContext(int memberId) async =>
      await get('/api/points/pos-context', query: {'memberId': '$memberId'});

  // ==================== v1.9.4：会员列表 + 太米积分同步 ====================

  /// 会员分页列表（GET /api/members → {records,total,page,size}）
  /// 返回 record 含 id/name/phone/cardNo/balance/points/storeName 等
  static Future<Map<String, dynamic>> memberList({
    String? keyword,
    int page = 1,
    int size = 50,
  }) async {
    final q = <String, String>{'page': '$page', 'size': '$size'};
    if (keyword != null && keyword.isNotEmpty) q['keyword'] = keyword;
    return (await get('/api/members', query: q)) as Map<String, dynamic>;
  }

  /// 太米通道是否就绪（GET /api/taimi/pos/precheck）
  /// → {enabled,mode,ratio,loggedIn,online,ready,reason,message}
  static Future<Map<String, dynamic>> taimiPrecheck() async =>
      (await get('/api/taimi/pos/precheck')) as Map<String, dynamic>;

  /// 按手机号查太米会员积分（GET /api/taimi/member?phone=）
  /// → {memberId,name,phone,points,balance,ratio,yuanAvailable,mode}
  static Future<Map<String, dynamic>> taimiMember(String phone) async =>
      (await get('/api/taimi/member', query: {'phone': phone})) as Map<String, dynamic>;

  // ==================== v1.9.1：小票模板 + 评价二维码 ====================

  /// 后台「零售管理 → 小票模板」下发的模板列表（含默认模板与二维码用途）
  /// 返回 { ticketTpls: [...], defaultKey: 'b:9010', qr: { mode, reviewUrl } }
  static Future<Map<String, dynamic>> ticketTemplates() async =>
      (await get('/api/pos/ticket-templates')) as Map<String, dynamic>;

  /// 按单号取带令牌的评价链接（令牌由后台按单号 HMAC 生成，伪造不了）
  static Future<Map<String, dynamic>> reviewUrl(String orderNo) async =>
      (await get('/api/pos/review-url', query: {'no': orderNo})) as Map<String, dynamic>;
}
