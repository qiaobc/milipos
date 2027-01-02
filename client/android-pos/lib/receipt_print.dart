import 'dart:async';
import 'dart:io';
import 'dart:typed_data';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;

import 'config.dart';
import 'ticket.dart';

/// 小票出票：把票面画成位图 → ESC/POS 光栅指令 → 网络打印机（TCP 9100）。
///
/// 为什么整票走位图：
/// 1) ESC/POS 打中文要 GBK 码表，安卓端没有内置，容易打成乱码；
/// 2) 位图方案所见即所得，58/80mm、字号、对齐、二维码都和预览一模一样；
/// 3) 二维码直接用后台 /api/public/qr.png 画进去，不依赖打印机是否支持 GS ( k。
class ReceiptPrint {
  /// 58mm = 384 dots，80mm = 576 dots（203dpi 热敏机标准）
  static int dotsWidth(String paper) => paper == '80' ? 576 : 384;

  /// 票面渲染成一张图片
  static Future<ui.Image> renderImage({
    required List<TicketSeg> segs,
    required String paper,
    int cols = 32,
    String? qrImageUrl,
    double qrSizeMm = 30,
  }) async {
    final width = dotsWidth(paper);
    const margin = 10.0;
    final contentW = width - margin * 2;
    final cellW = contentW / (cols <= 0 ? 32 : cols);
    final baseFs = cellW * 1.86; // 中文字宽 ≈ 2 格
    final lineH = baseFs * 1.46;

    // 先算高度
    var y = 8.0;
    final qrPx = (qrSizeMm / 25.4 * 203).clamp(120.0, 420.0); // mm → dots
    for (final s in segs) {
      if (s.type == 'qr') {
        y += (qrImageUrl != null ? qrPx : baseFs * 3) + lineH * 0.6;
      } else {
        y += lineH * (s.scale > 1.2 ? 1.45 : 1.05);
      }
    }
    y += 40;
    final height = y.ceil().clamp(80, 4000);

    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    // 白底（热敏机按黑位打印，透明会被当黑）
    canvas.drawRect(
      Rect.fromLTWH(0, 0, width.toDouble(), height.toDouble()),
      Paint()..color = Colors.white,
    );

    final strut = StrutStyle(fontSize: baseFs, height: 1.2);

    double drawLine(String text, double top, double scale, bool bold) {
      if (text.trim().isEmpty) return top + lineH * scale;
      final fs = baseFs * scale;
      // 逐字符按格位绘制：空格也占格，所以居中/缩进/右对齐都天然正确
      var x = margin;
      final tp = TextPainter(textDirection: TextDirection.ltr, strutStyle: strut);
      for (final r in text.runes) {
        final ch = String.fromCharCode(r);
        final isWide = r > 0x2E7F;
        final targetW = cellW * (isWide ? 2 : 1) * scale;
        tp.text = TextSpan(
          text: ch,
          style: TextStyle(
            fontSize: fs,
            color: Colors.black,
            fontWeight: bold ? FontWeight.w700 : FontWeight.w500,
            height: 1.0,
          ),
        );
        tp.layout();
        final naturalW = tp.width == 0 ? 1.0 : tp.width;
        final sx = (targetW / naturalW).clamp(0.35, 2.2);
        canvas.save();
        canvas.translate(x, top);
        canvas.scale(sx, 1.0);
        tp.paint(canvas, Offset.zero);
        canvas.restore();
        x += targetW;
      }
      return top + lineH * scale;
    }

    for (final s in segs) {
      if (s.type == 'qr') {
        if (qrImageUrl != null) {
          final img = await _loadImage(qrImageUrl);
          if (img != null) {
            final left = (width - qrPx) / 2;
            final dst = Rect.fromLTWH(left, y, qrPx, qrPx);
            canvas.drawImageRect(
              img,
              Rect.fromLTWH(0, 0, img.width.toDouble(), img.height.toDouble()),
              dst,
              Paint()..filterQuality = FilterQuality.high,
            );
            y += qrPx + lineH * 0.2;
          }
        }
        y = drawLine(s.text, y, 1.0, false);
      } else {
        y = drawLine(s.text, y, s.scale, s.bold);
      }
    }

    final pic = recorder.endRecording();
    return pic.toImage(width, height);
  }

  static final Map<String, ui.Image> _imgCache = {};

  static Future<ui.Image?> _loadImage(String url) async {
    if (_imgCache.containsKey(url)) return _imgCache[url];
    try {
      final resp = await http.get(Uri.parse(url)).timeout(const Duration(seconds: 8));
      if (resp.statusCode != 200) return null;
      final img = await _decode(resp.bodyBytes);
      if (img != null) _imgCache[url] = img;
      return img;
    } catch (_) {
      return null;
    }
  }

  static Future<ui.Image?> _decode(Uint8List bytes) {
    final c = Completer<ui.Image?>();
    ui.decodeImageFromList(bytes, (img) => c.complete(img));
    return c.future.timeout(const Duration(seconds: 8), onTimeout: () => null);
  }

  /// 位图转 ESC/POS 光栅指令（GS v 0）
  static Future<Uint8List> toEscPosRaster(ui.Image img) async {
    final w = img.width;
    final h = img.height;
    final byteData = await img.toByteData(format: ui.ImageByteFormat.rawRgba);
    if (byteData == null) throw Exception('票面图片读取失败');
    final rgba = byteData.buffer.asUint8List();

    final bytesPerRow = (w + 7) ~/ 8;
    final out = BytesBuilder();
    out.add([0x1B, 0x40]); // ESC @ 初始化
    out.add([0x1B, 0x33, 0x00]); // 行间距 0，让位图连续
    final xL = bytesPerRow & 0xFF;
    final xH = (bytesPerRow >> 8) & 0xFF;
    // 分块发送，单条指令不超过 400 行，避免打印机缓冲溢出
    const chunk = 400;
    for (var top = 0; top < h; top += chunk) {
      final rows = (h - top) < chunk ? (h - top) : chunk;
      out.add([0x1D, 0x76, 0x30, 0x00, xL, xH, rows & 0xFF, (rows >> 8) & 0xFF]);
      for (var y = 0; y < rows; y++) {
        final row = top + y;
        for (var bx = 0; bx < bytesPerRow; bx++) {
          var b = 0;
          for (var bit = 0; bit < 8; bit++) {
            final x = bx * 8 + bit;
            if (x >= w) continue;
            final idx = (row * w + x) * 4;
            final r = rgba[idx];
            final g = rgba[idx + 1];
            final bl = rgba[idx + 2];
            final a = rgba[idx + 3];
            // 亮度阈值：透明按白处理；灰阶边缘按偏黑阈值，保证字迹实
            final lum = a < 40 ? 255 : (r * 0.299 + g * 0.587 + bl * 0.114);
            if (lum < 165) b |= (0x80 >> bit);
          }
          out.addByte(b);
        }
      }
    }
    out.add([0x1B, 0x32]); // 恢复默认行距
    out.add([0x0A, 0x0A, 0x0A]); // 走纸
    out.add([0x1D, 0x56, 0x42, 0x00]); // 半切（不支持的机型会忽略）
    return out.toBytes();
  }

  /// 打印一张票。返回 null 表示成功，否则返回错误说明。
  static Future<String?> printSegs({
    required List<TicketSeg> segs,
    required String paper,
    int cols = 32,
    String? qrImageUrl,
    String? ip,
    int? port,
  }) async {
    final host = (ip ?? AppConfig.printerIp).trim();
    final p = port ?? AppConfig.printerPort;
    if (host.isEmpty) return '未配置打印机 IP，请在「设置 → 小票打印」填写';
    Socket? sock;
    try {
      final img = await renderImage(
        segs: segs,
        paper: paper,
        cols: cols,
        qrImageUrl: qrImageUrl,
      );
      final data = await toEscPosRaster(img);
      sock = await Socket.connect(host, p, timeout: const Duration(seconds: 6));
      sock.add(data);
      await sock.flush();
      await Future.delayed(const Duration(milliseconds: 150));
      return null;
    } on SocketException catch (e) {
      return '连不上打印机 $host:$p（${e.osError?.message ?? e.message}）';
    } catch (e) {
      return '打印失败：$e';
    } finally {
      try {
        await sock?.close();
        sock?.destroy();
      } catch (_) {}
    }
  }

  /// 把票面画成 PNG，供屏幕预览（无打印机也能看效果）
  static Future<Uint8List?> renderPng({
    required List<TicketSeg> segs,
    required String paper,
    int cols = 32,
    String? qrImageUrl,
  }) async {
    final img = await renderImage(
      segs: segs,
      paper: paper,
      cols: cols,
      qrImageUrl: qrImageUrl,
    );
    final bd = await img.toByteData(format: ui.ImageByteFormat.png);
    return bd?.buffer.asUint8List();
  }

  /// 二维码图片地址（后台生成，含单号与令牌）
  static String qrUrlFor(String reviewUrl, {int px = 520}) =>
      '${AppConfig.apiBase}/api/public/qr.png?d=${Uri.encodeComponent(reviewUrl)}&s=$px';
}
