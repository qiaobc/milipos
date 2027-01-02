import 'package:shared_preferences/shared_preferences.dart';
import 'config.dart';

/// 自助机本地配置：服务器、工号、令牌、门店、购物袋编码。
/// 复用 api.dart（带 Bearer token、X-Client-Source: self 与 X-Client-Id 上报自助机身份），
/// 但存储键使用 self_ 前缀，两个独立 APK 的数据互不干扰。
///
/// 登录策略（v1.1.0）：
/// - 仅首次初始化（或设置里「重新配置」后）填写服务器地址，保存到 self_server；
/// - 每次启动都必须重新输入账号+密码，令牌只保存在内存、不落盘，
///   避免覆盖安装/重开后跳过登录或拿着旧令牌连旧地址报网络失败；
/// - 连接密码始终不落盘。
class SelfConfig {
  static const String defaultServer = 'http://192.168.1.81:54619';
  static const String _clientIdKey = 'self_client_id';

  static String server = defaultServer;
  /// 是否已完成过首次服务器地址配置（决定启动时显示「设备初始化」还是「登录」）
  static bool configured = false;
  static String username = '';
  static String? token;
  static int? storeId;
  static String? storeName;
  static String bagCode = '';

  /// 自助机设备标识：SELF_<首次生成时间戳>，落盘固定不变；
  /// 登录时作为 clientId 上传，后台据此把本机订单标为「自助收款机」。
  static String clientId = '';

  /// 本次会话是否已登录：令牌只存在内存（AppConfig.token 为唯一来源），进程结束/重开即失效
  static bool get isReady {
    final t = AppConfig.token;
    return configured && t != null && t.isNotEmpty && username.isNotEmpty;
  }

  /// 读取或生成固定的设备标识（首次生成后不再变化，退出登录/重新配置也不重置）
  static String _ensureClientId(SharedPreferences prefs) {
    var id = prefs.getString(_clientIdKey) ?? '';
    if (id.isEmpty) {
      id = 'SELF_${DateTime.now().millisecondsSinceEpoch}';
      prefs.setString(_clientIdKey, id);
    }
    return id;
  }

  /// 地址规范化：输入 192.168.1.81:54619 自动补 http://
  static String? normalizeServer(String input) {
    var s = input.trim().replaceAll(RegExp(r'/+$'), '');
    if (s.isEmpty) return null;
    if (!s.contains('://')) s = 'http://$s';
    final uri = Uri.tryParse(s);
    if (uri == null || !['http', 'https'].contains(uri.scheme) || uri.host.isEmpty) {
      return null;
    }
    return s;
  }

  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    final savedServer = prefs.getString('self_server') ?? '';
    configured = savedServer.trim().isNotEmpty;
    server = configured ? savedServer : defaultServer;
    username = prefs.getString('self_username') ?? '';
    // 令牌绝不持久化：清理旧版本可能残留的 self_token，每次启动都要求重新登录
    if (prefs.containsKey('self_token')) {
      await prefs.remove('self_token');
    }
    token = null;
    storeId = prefs.getInt('self_store_id');
    storeName = prefs.getString('self_store_name');
    bagCode = prefs.getString('self_bag_code') ?? '';
    clientId = _ensureClientId(prefs);

    // 同步给复用的 api.dart（token 置空强制重新登录）
    AppConfig.server = server;
    AppConfig.token = null;
    AppConfig.storeId = storeId;
    AppConfig.storeName = storeName;
    AppConfig.clientId = clientId;
  }

  /// 登录成功/连接配置保存：持久化服务器地址与工号，令牌只放内存不落盘
  static Future<void> saveConnection({
    required String server,
    required String user,
    required String tokenValue,
    int? newStoreId,
    String? newStoreName,
  }) async {
    SelfConfig.server = server;
    configured = true;
    username = user;
    token = tokenValue;
    if (newStoreId != null) storeId = newStoreId;
    if (newStoreName != null) storeName = newStoreName;

    final prefs = await SharedPreferences.getInstance();
    if (clientId.isEmpty) clientId = _ensureClientId(prefs);
    await prefs.setString('self_server', SelfConfig.server);
    await prefs.setString('self_username', username);
    // 明确清掉任何历史令牌，令牌不落盘
    if (prefs.containsKey('self_token')) await prefs.remove('self_token');
    final sid = storeId;
    if (sid != null) await prefs.setInt('self_store_id', sid);
    await prefs.setString('self_store_name', storeName ?? '');

    AppConfig.server = SelfConfig.server;
    AppConfig.token = token;
    AppConfig.storeId = storeId;
    AppConfig.storeName = storeName;
    AppConfig.clientId = clientId;
  }

  static Future<void> saveStore(int? id, String? name) async {
    storeId = id;
    storeName = name;
    final prefs = await SharedPreferences.getInstance();
    if (id == null) {
      await prefs.remove('self_store_id');
      await prefs.remove('self_store_name');
    } else {
      await prefs.setInt('self_store_id', id);
      await prefs.setString('self_store_name', name ?? '');
    }
    AppConfig.storeId = id;
    AppConfig.storeName = name;
  }

  static Future<void> saveBagCode(String code) async {
    bagCode = code.trim();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('self_bag_code', bagCode);
  }

  /// 退出登录：只清内存会话（保留服务器地址与工号，下次启动/返回登录页输入密码）
  static Future<void> clearSession() async {
    token = null;
    AppConfig.token = null;
    storeId = null;
    storeName = null;
    AppConfig.storeId = null;
    AppConfig.storeName = null;
    final prefs = await SharedPreferences.getInstance();
    if (prefs.containsKey('self_token')) await prefs.remove('self_token');
    await prefs.remove('self_store_id');
    await prefs.remove('self_store_name');
  }

  /// 设置里「重新配置」：清除服务器地址与账号，回到首次初始化页重新填写 IP
  /// 购物袋编码与设备标识保留（重新配置后可在设置里再调整）
  static Future<void> resetServer() async {
    await clearSession();
    configured = false;
    username = '';
    server = defaultServer;
    final prefs = await SharedPreferences.getInstance();
    clientId = _ensureClientId(prefs);
    await prefs.remove('self_server');
    await prefs.remove('self_username');
    if (prefs.containsKey('self_token')) await prefs.remove('self_token');

    AppConfig.server = defaultServer;
    AppConfig.token = null;
    AppConfig.storeId = null;
    AppConfig.storeName = null;
    AppConfig.clientId = clientId;
  }

  /// 兼容旧调用：完全清除（保留设备标识）
  static Future<void> clearAll() async {
    await resetServer();
    bagCode = '';
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('self_bag_code');
  }
}
