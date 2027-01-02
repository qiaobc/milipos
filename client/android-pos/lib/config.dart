import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

/// 全局配置：服务器地址、登录令牌、用户信息。
/// 安卓7真机访问电脑后台，必须用内网 IP，不能用 localhost。
class AppConfig {
  /// 默认服务器地址。装机后可在「设置」页修改，改完存本地。
  static const String defaultServer = 'http://192.168.1.81:54619';

  static String server = defaultServer;
  /// v2.4.1 服务器地址是否已配置过（仅首次登录显示 IP 输入框）
  /// - 首次安装：false，登录页显示服务器地址输入框
  /// - 首次登录成功：置 true，此后登录页只显示账号与密码
  /// - 老版本升级：只要本机存过 server 就按「已配置」处理，不再让收银员看到 IP
  /// - 设置页「重新配置服务器地址」：清回 false，重新登录时再次显示 IP 输入框
  static bool serverConfigured = false;
  /// 收银台设备标识：登录时传给后台 clientId，后台据此识别为收银台并跳过 Web 重复登录确认
  static String clientId = '';
  static String? token;
  /// 总部账号收银时必须指定门店（通过 X-Store-Id 请求头传给后台）。
  static int? storeId;
  static String? storeName;
  static Map<String, dynamic>? user;
  static Map<String, dynamic>? limits;
  static List<String> perms = [];
  static Map<String, dynamic> payConfig = {};

  /// 大键数字键盘开关（默认开启；关闭后数量/金额等输入回落系统键盘）
  static bool bigKeypad = true;

  /// 默认开班备用金（v1.9.3）：登录自动开班时带进钱箱，0 表示空钱箱开班
  static double beginCash = 0;

  // ==================== 小票打印（v1.9.1） ====================
  /// 网络小票机 IP（空=未配置，结账后不打票）
  static String printerIp = '';
  /// 小票机端口，通用热敏网口机默认 9100
  static int printerPort = 9100;
  /// 纸宽 58 / 80（58 为主，384 dots）
  static String printerPaper = '58';
  /// 结账成功后自动出票
  static bool autoPrint = true;
  /// 本机指定的小票模板 key（空=跟随后台本店默认模板）
  static String ticketTplKey = '';
  /// 收银机号（打印在小票「收银机」一栏，与 Web 端 pos_device_no 对应）
  static String deviceNo = '01';

  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    server = prefs.getString('server') ?? defaultServer;
    serverConfigured =
        prefs.getBool('server_configured') ?? prefs.containsKey('server');
    token = prefs.getString('token');
    storeId = prefs.getInt('storeId');
    storeName = prefs.getString('storeName');
    bigKeypad = prefs.getBool('big_keypad') ?? true;
    beginCash = prefs.getDouble('begin_cash') ?? 0;
    printerIp = prefs.getString('printer_ip') ?? '';
    printerPort = prefs.getInt('printer_port') ?? 9100;
    printerPaper = prefs.getString('printer_paper') ?? '58';
    autoPrint = prefs.getBool('printer_auto') ?? true;
    ticketTplKey = prefs.getString('ticket_tpl_key') ?? '';
    deviceNo = prefs.getString('device_no') ?? '01';
    clientId = prefs.getString('client_id') ?? '';
    if (clientId.isEmpty) {
      clientId = 'ANDROID_${DateTime.now().microsecondsSinceEpoch}';
      await prefs.setString('client_id', clientId);
    }
    final userStr = prefs.getString('user');
    if (userStr != null && userStr.isNotEmpty) {
      try {
        user = Map<String, dynamic>.from(jsonDecode(userStr));
      } catch (_) {}
    }
    final limitsStr = prefs.getString('limits');
    if (limitsStr != null && limitsStr.isNotEmpty) {
      try {
        limits = Map<String, dynamic>.from(jsonDecode(limitsStr));
      } catch (_) {}
    }
    final permsStr = prefs.getString('perms');
    if (permsStr != null && permsStr.isNotEmpty) {
      try {
        perms = List<String>.from(jsonDecode(permsStr));
      } catch (_) {}
    }
  }

  /// 保存登录用户信息（顶栏收银员姓名、权限等，重启后仍可显示）
  static Future<void> saveUser(Map<String, dynamic>? value,
      {Map<String, dynamic>? limits, List<String>? perms}) async {
    user = value;
    final prefs = await SharedPreferences.getInstance();
    if (value == null) {
      await prefs.remove('user');
    } else {
      await prefs.setString('user', jsonEncode(value));
    }
    if (limits != null) {
      AppConfig.limits = limits;
      await prefs.setString('limits', jsonEncode(limits));
    }
    if (perms != null) {
      AppConfig.perms = perms;
      await prefs.setString('perms', jsonEncode(perms));
    }
  }

  static Future<void> saveBigKeypad(bool value) async {
    bigKeypad = value;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('big_keypad', value);
  }

  static Future<void> saveBeginCash(double value) async {
    beginCash = value < 0 ? 0 : value;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setDouble('begin_cash', beginCash);
  }

  static Future<void> savePrinter({
    String? ip,
    int? port,
    String? paper,
    bool? auto,
    String? tplKey,
    String? deviceNoValue,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    if (deviceNoValue != null) {
      deviceNo = deviceNoValue.trim().isEmpty ? '01' : deviceNoValue.trim();
      await prefs.setString('device_no', deviceNo);
    }
    if (ip != null) {
      printerIp = ip.trim();
      await prefs.setString('printer_ip', printerIp);
    }
    if (port != null) {
      printerPort = port;
      await prefs.setInt('printer_port', printerPort);
    }
    if (paper != null) {
      printerPaper = paper;
      await prefs.setString('printer_paper', printerPaper);
    }
    if (auto != null) {
      autoPrint = auto;
      await prefs.setBool('printer_auto', autoPrint);
    }
    if (tplKey != null) {
      ticketTplKey = tplKey;
      await prefs.setString('ticket_tpl_key', ticketTplKey);
    }
  }

  static Future<void> saveStore(int? id, String? name) async {
    storeId = id;
    storeName = name;
    final prefs = await SharedPreferences.getInstance();
    if (id == null) {
      await prefs.remove('storeId');
      await prefs.remove('storeName');
    } else {
      await prefs.setInt('storeId', id);
      await prefs.setString('storeName', name ?? '');
    }
  }

  /// 保存服务器地址。默认同时标记「已配置」；登录页首次尝试登录时传
  /// markConfigured=false，只有登录成功才真正标记，避免 IP 填错后输入框消失。
  static Future<void> saveServer(String value, {bool markConfigured = true}) async {
    server = value.trim().replaceAll(RegExp(r'/+$'), '');
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('server', server);
    if (markConfigured) {
      serverConfigured = true;
      await prefs.setBool('server_configured', true);
    }
  }

  /// 标记服务器地址已配置（登录成功后调用）
  static Future<void> markServerConfigured() async {
    serverConfigured = true;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('server_configured', true);
  }

  /// 设置页「重新配置」：清掉已配置标记，保留当前地址供登录页输入框预填
  static Future<void> clearServerConfigured() async {
    serverConfigured = false;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool('server_configured', false);
  }

  static Future<void> saveToken(String? value) async {
    token = value;
    final prefs = await SharedPreferences.getInstance();
    if (value == null) {
      await prefs.remove('token');
    } else {
      await prefs.setString('token', value);
    }
  }

  static bool get isLoggedIn => token != null && token!.isNotEmpty;

  static String get apiBase => server;

  /// 权限判断：管理员 isSuper 直接放行。
  static bool can(String perm) {
    if (user?['isSuper'] == true) return true;
    return perms.contains(perm);
  }
}
