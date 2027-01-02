import 'dart:math' as math;

/// 小票商品行（与后台 items 区块字段一致）
class TicketItem {
  final String name;
  final String barcode;
  final String price;
  final String qty;
  final String amount;
  TicketItem({
    required this.name,
    this.barcode = '',
    this.price = '',
    this.qty = '',
    this.amount = '',
  });
}

/// 小票数据（渲染时由收银台填充）
class TicketData {
  final String shop;
  final Map<String, String> meta; // no / time / cashier / device / member
  final List<TicketItem> items;
  final String payable;
  final String received;
  final String change;
  final String method;
  final List<String> parts;
  TicketData({
    required this.shop,
    required this.meta,
    required this.items,
    required this.payable,
    this.received = '',
    this.change = '',
    this.method = '',
    this.parts = const [],
  });

  /// 演示数据：后台预览/测试出票用
  factory TicketData.sample(String shop) => TicketData(
        shop: shop.isEmpty ? '示例生活超市罗庄店' : shop,
        meta: {
          'no': '202612191150093380002',
          'time': '2026-12-19 11:50:09',
          'cashier': '张小明',
          'device': '01',
          'member': '138****8888',
        },
        items: [
          TicketItem(name: '砀山梨', barcode: '29600', price: '3.18', qty: '1.158', amount: '3.66'),
          TicketItem(name: '秋月梨', barcode: '29573', price: '4.58', qty: '1.170', amount: '5.34'),
          TicketItem(name: '卫岗鲜淳风味发酵乳', barcode: '00085059', price: '9.90', qty: '1', amount: '9.93'),
        ],
        payable: '18.93',
        received: '20.00',
        change: '1.07',
        method: '现金',
        parts: const ['现金 20.00', '本笔积分 10.80'],
      );
}

/// 小票模板（后台「零售管理 → 小票模板」下发）
class TicketTpl {
  final String key;
  final String name;
  final String paper; // 58 / 80
  final int cols; // 32 / 48
  final List<Map<String, dynamic>> blocks;
  final bool isDefault;
  TicketTpl({
    required this.key,
    required this.name,
    required this.paper,
    required this.cols,
    required this.blocks,
    this.isDefault = false,
  });

  factory TicketTpl.fromJson(Map<String, dynamic> j) {
    final paper = '${j['paper'] ?? '58'}';
    final colsRaw = j['cols'];
    final cols = colsRaw is num ? colsRaw.toInt() : (paper == '80' ? 48 : 32);
    final layout = j['layout'];
    var blocks = <Map<String, dynamic>>[];
    if (layout is Map && layout['blocks'] is List) {
      blocks = (layout['blocks'] as List)
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    }
    return TicketTpl(
      key: '${j['key'] ?? ''}',
      name: '${j['name'] ?? '未命名模板'}',
      paper: paper,
      cols: cols <= 0 ? 32 : cols,
      blocks: blocks,
      isDefault: j['isDefault'] == true,
    );
  }

  bool get hasQr => blocks.any((b) => b['t'] == 'qr' && b['on'] != 0);
}

/// 一行票面：文字或二维码占位
class TicketSeg {
  final String type; // text / qr
  final String text; // 文字内容，qr 时为提示语（「扫码评价本次服务」）
  final double scale; // 1.0 常规；1.35 大字号（店名/标题）
  final bool bold;
  TicketSeg(this.type, this.text, {this.scale = 1.0, this.bold = false});
}

/// 排版引擎：与 Web 收银台 / Windows 收银台同一套字符宽度算法（中文算 2 格）
class TicketLayout {
  static int wid(String? s) {
    if (s == null || s.isEmpty) return 0;
    var w = 0;
    for (final r in s.runes) {
      w += r > 0x2E7F ? 2 : 1;
    }
    return w;
  }

  static String trimTo(String? s, int total) {
    s = s ?? '';
    if (wid(s) <= total) return s;
    final budget = math.max(0, total - 2);
    final sb = StringBuffer();
    var w = 0;
    for (final r in s.runes) {
      final cw = r > 0x2E7F ? 2 : 1;
      if (w + cw > budget) break;
      sb.writeCharCode(r);
      w += cw;
    }
    return '${sb.toString()}..';
  }

  static String center(String? s, int total) {
    s = s ?? '';
    final w = wid(s);
    if (w >= total) return trimTo(s, total);
    final left = (total - w) ~/ 2;
    final right = math.max(0, total - w - left);
    return '${' ' * left}$s${' ' * right}';
  }

  static String fill(String? left, String? right, int total) {
    right = right ?? '';
    final rw = wid(right);
    final budget = math.max(0, total - rw - 1);
    left = trimTo(left, budget);
    final gap = math.max(1, total - wid(left) - rw);
    return '$left${'.' * gap}$right';
  }

  static String big(String? s, dynamic size) {
    s = s ?? '';
    final sz = '${size ?? 'md'}'.toLowerCase();
    if (sz != 'lg') return s;
    final sb = StringBuffer();
    for (final r in s.runes) {
      sb.writeCharCode(r);
      if (r != 0x20) sb.write(' ');
    }
    return sb.toString().replaceAll(RegExp(r'\s+$'), '');
  }

  static String line(String? s, int total, String? align) {
    s = s ?? '';
    if (wid(s) >= total) return trimTo(s, total);
    final a = '${align ?? 'left'}'.toLowerCase();
    if (a == 'center') return center(s, total);
    if (a == 'right') return '${' ' * (total - wid(s))}$s';
    return s;
  }

  static String _cell(String? s, int n, bool right) {
    final t = trimTo(s ?? '', n);
    final pad = math.max(0, n - wid(t));
    return right ? '${' ' * pad}$t' : '$t${' ' * pad}';
  }

  static String _v(dynamic m, String k) => '${m != null && m[k] != null ? m[k] : ''}';

  /// 按模板渲染成有序段列表（文字行 + 二维码段）
  static List<TicketSeg> render(
    TicketTpl tpl,
    TicketData d, {
    String qrMode = 'ereceipt', // review=评价系统，ereceipt=电子小票
    String? qrText,
    bool showQr = true,
    int? colsOverride, // 本机纸宽与模板纸宽不一致时以本机为准
  }) {
    final cols = colsOverride ?? (tpl.paper == '80' ? 48 : 32);
    final out = <TicketSeg>[];

    void push(String s, {double scale = 1.0, bool bold = false}) =>
        out.add(TicketSeg('text', s, scale: scale, bold: bold));

    for (final b in tpl.blocks) {
      if (b['on'] == 0 || b['on'] == false) continue;
      final t = '${b['t'] ?? ''}';
      final padRaw = b['pad'];
      final pad = padRaw is num ? padRaw.toInt() : 0;
      final w = (pad > 0 && pad < cols) ? pad : cols;
      final al = '${b['align'] ?? 'left'}';

      switch (t) {
        case 'shop':
          push(line(big(d.shop, b['size']), w, al), scale: 1.35, bold: true);
          break;
        case 'title':
          push(line(big(_v(b, 'text'), b['size']), w, al), scale: 1.2, bold: true);
          break;
        case 'sub':
          for (final l in _v(b, 'text').split('\n')) {
            push(line(big(l, b['size']), w, al));
          }
          break;
        case 'line':
          final ch = _v(b, 'char');
          push((ch.isEmpty ? '-' : ch) * w);
          break;
        case 'blank':
          final n = math.min(6, math.max(1, b['lines'] is num ? (b['lines'] as num).toInt() : 1));
          for (var k = 0; k < n; k++) {
            push('');
          }
          break;
        case 'meta':
          final items = (b['items'] is List) ? b['items'] as List : const [];
          for (final raw in items) {
            if (raw is! Map) continue;
            if (raw['on'] == 0 || raw['on'] == false) continue;
            final k = '${raw['k'] ?? ''}';
            final v = d.meta[k] ?? '';
            if (v.isEmpty) continue;
            final pRaw = raw['pad'];
            final p = pRaw is num ? pRaw.toInt() : 0;
            final pw = (p > 0 && p < w) ? p : w;
            push(line(big('${raw['label'] ?? ''}$v', raw['size']), pw, '${raw['align'] ?? 'left'}'));
          }
          break;
        case 'items':
          final cols4 = b['cols4'] == 1 || b['cols4'] == true;
          if (cols4) {
            final cw = cols >= 44 ? [20, 8, 9, 11] : [12, 6, 7, 7];
            push(_cell('商品', cw[0], false) +
                _cell('数量', cw[1], true) +
                _cell('单价', cw[2], true) +
                _cell('小计', cw[3], true));
            push('-' * cols);
            for (final it in d.items) {
              if ((b['barcode'] == 1 || b['barcode'] == true) && it.barcode.isNotEmpty) {
                push(trimTo(' ${it.barcode}', cols));
              }
              push(_cell(it.name, cw[0], false) +
                  _cell('x${it.qty}', cw[1], true) +
                  _cell(it.price, cw[2], true) +
                  _cell(it.amount, cw[3], true));
            }
          } else {
            final numbered = b['numbered'] == 1 || b['numbered'] == true;
            final subline = b['subline'] == 1 || b['subline'] == true;
            final barcode = b['barcode'] == 1 || b['barcode'] == true;
            for (var i = 0; i < d.items.length; i++) {
              final it = d.items[i];
              final label = numbered ? '${i + 1}. ' : '';
              push(fill('$label${it.name}', it.amount, cols));
              if (subline) push('  ${it.price} × ${it.qty}');
              if (barcode && it.barcode.isNotEmpty) push('  条码：${it.barcode}');
            }
          }
          break;
        case 'totals':
          push(fill('应收', d.payable, cols), bold: true);
          if (b['received'] == 1 || b['received'] == true) {
            push(fill('实收', d.received, cols));
            push(fill('找零', d.change, cols));
          }
          if (b['method'] == 1 || b['method'] == true) {
            push(fill('支付方式', d.method, cols));
          }
          break;
        case 'payparts':
          if (d.parts.isEmpty) break;
          push(center('付 款 明 细', cols));
          for (final p in d.parts) {
            push(trimTo('  $p', cols));
          }
          break;
        case 'member':
          final m = d.meta['member'] ?? '';
          if (m.isEmpty) break;
          push(center('【 会 员 专 享 】', cols));
          push(center(m, cols));
          break;
        case 'qr':
          if (!showQr) break;
          final hint = (qrText != null && qrText.isNotEmpty)
              ? qrText
              : (qrMode == 'review' ? '扫码评价本次服务' : '扫码查看电子小票');
          out.add(TicketSeg('qr', center(hint, cols)));
          break;
        case 'recommend':
          for (final l in _v(b, 'text').split('\n')) {
            push(line(big(l, b['size'] ?? 'sm'), w, al));
          }
          break;
        case 'footer':
          final txt = _v(b, 'text').isEmpty ? '谢谢惠顾，欢迎再次光临' : _v(b, 'text');
          for (final l in txt.split('\n')) {
            push(line(big(l, b['size'] ?? 'sm'), w, al));
          }
          break;
      }
    }
    return out;
  }

  /// 无模板时的兜底票面（后台不通也要能出票）
  static List<TicketSeg> fallback(TicketData d,
      {bool withQr = true, String qrHint = '扫码评价本次服务', int cols = 32}) {
    final out = <TicketSeg>[
      TicketSeg('text', center(d.shop, cols), scale: 1.35, bold: true),
      TicketSeg('text', center('销 售 小 票', cols), scale: 1.2, bold: true),
      TicketSeg('text', '-' * cols),
      TicketSeg('text', fill('单号', d.meta['no'] ?? '', cols)),
    ];
    if ((d.meta['time'] ?? '').isNotEmpty) {
      out.add(TicketSeg('text', fill('时间', d.meta['time']!, cols)));
    }
    if ((d.meta['cashier'] ?? '').isNotEmpty) {
      out.add(TicketSeg('text', fill('收银员', d.meta['cashier']!, cols)));
    }
    out.add(TicketSeg('text', '-' * cols));
    for (final it in d.items) {
      out.add(TicketSeg('text', fill(it.name, it.amount, cols)));
    }
    out.add(TicketSeg('text', '-' * cols));
    out.add(TicketSeg('text', fill('应收', d.payable, cols), bold: true));
    out.add(TicketSeg('text', fill('实收', d.received, cols)));
    out.add(TicketSeg('text', fill('找零', d.change, cols)));
    out.add(TicketSeg('text', fill('支付方式', d.method, cols)));
    if (withQr) out.add(TicketSeg('qr', center(qrHint, cols)));
    out.add(TicketSeg('text', '-' * cols));
    out.add(TicketSeg('text', center('谢谢惠顾，欢迎再次光临', cols)));
    return out;
  }

  /// 纯文本预览（设置页/无打印机时看版式）
  static String toText(List<TicketSeg> segs) {
    final sb = StringBuffer();
    for (final s in segs) {
      if (s.type == 'qr') {
        sb.writeln(s.text);
        sb.writeln('      [ 二维码 ]');
      } else {
        sb.writeln(s.text);
      }
    }
    return sb.toString();
  }
}
