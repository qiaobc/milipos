import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

/// v2.1.0 收银台「摄像头扫码」页。
///
/// 用设备自带摄像头直接扫商品条码（无需扫码枪），识别成功后把条码通过
/// `Navigator.pop(code)` 回传给收银台，由收银台复用扫码框原有的 `_onScanSubmit`
/// 链路：13/18 位生鲜秤码、扫码快速建档、会员码/支付码、挂单等逻辑完全一致。
///
/// 权限被拒、设备无摄像头或相机被占用时给出明确提示，可重试或返回改用扫码枪/手动输入。
class ScanPage extends StatefulWidget {
  const ScanPage({super.key});

  static Future<String?> open(BuildContext context) {
    return Navigator.of(context).push<String>(
      MaterialPageRoute(builder: (_) => const ScanPage()),
    );
  }

  @override
  State<ScanPage> createState() => _ScanPageState();
}

class _ScanPageState extends State<ScanPage>
    with WidgetsBindingObserver, SingleTickerProviderStateMixin {
  MobileScannerController? _controller;
  late AnimationController _laser;
  int _seq = 0;
  bool _torchOn = false;
  bool _done = false;
  String? _lastCode;
  DateTime _lastAt = DateTime.fromMillisecondsSinceEpoch(0);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _laser = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    )..repeat(reverse: true);
    _createController();
  }

  void _createController() {
    // ML Kit 打包模型：离线可用、不依赖 Google Play 服务；13/18 位生鲜码为一维码，
    // 常见码制全部打开，另带二维码以兼容会员码/支付码。
    _controller = MobileScannerController(
      autoStart: true,
      facing: CameraFacing.back,
      detectionSpeed: DetectionSpeed.noDuplicates,
      torchEnabled: false,
      formats: const [
        BarcodeFormat.ean13,
        BarcodeFormat.ean8,
        BarcodeFormat.upcA,
        BarcodeFormat.upcE,
        BarcodeFormat.code128,
        BarcodeFormat.code39,
        BarcodeFormat.code93,
        BarcodeFormat.itf,
        BarcodeFormat.codabar,
        BarcodeFormat.qrCode,
        BarcodeFormat.dataMatrix,
      ],
    );
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _laser.dispose();
    final c = _controller;
    _controller = null;
    c?.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final c = _controller;
    if (c == null) return;
    switch (state) {
      case AppLifecycleState.resumed:
        // 从后台/系统设置回来恢复预览；权限被拒状态下 start 会直接返回，由页面提示引导重试
        unawaited(c.start().catchError((_) {}));
        break;
      case AppLifecycleState.inactive:
      case AppLifecycleState.paused:
      case AppLifecycleState.hidden:
        unawaited(c.stop().catchError((_) {}));
        break;
      case AppLifecycleState.detached:
        break;
    }
  }

  void _onDetect(BarcodeCapture capture) {
    if (_done || !mounted) return;
    for (final b in capture.barcodes) {
      final raw = (b.rawValue ?? b.displayValue ?? '').trim();
      if (raw.length < 3) continue;
      final now = DateTime.now();
      // 同一码 1.5 秒内只认一次，避免连续帧重复触发
      if (raw == _lastCode &&
          now.difference(_lastAt) < const Duration(milliseconds: 1500)) {
        continue;
      }
      _lastCode = raw;
      _lastAt = now;
      _done = true;
      HapticFeedback.mediumImpact();
      Navigator.of(context).pop(raw);
      return;
    }
  }

  Future<void> _toggleTorch() async {
    final c = _controller;
    if (c == null) return;
    if (!c.value.isRunning) return;
    if (c.value.torchState == TorchState.unavailable) {
      _toast('当前设备没有可用的闪光灯');
      return;
    }
    try {
      await c.toggleTorch();
      if (mounted) setState(() => _torchOn = !_torchOn);
    } catch (_) {
      _toast('闪光灯切换失败');
    }
  }

  /// 权限被拒 / 相机启动失败后重试：重建控制器重新申请权限
  Future<void> _retry() async {
    final old = _controller;
    setState(() {
      _controller = null;
      _torchOn = false;
      _done = false;
    });
    try {
      await old?.dispose();
    } catch (_) {}
    if (!mounted) return;
    setState(() {
      _seq++;
      _createController();
    });
  }

  void _toast(String msg) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  @override
  Widget build(BuildContext context) {
    final c = _controller;
    if (c == null) {
      return const Scaffold(
        backgroundColor: Colors.black,
        body: Center(child: CircularProgressIndicator(color: Colors.white70)),
      );
    }
    return Scaffold(
      backgroundColor: Colors.black,
      body: ValueListenableBuilder<MobileScannerState>(
        valueListenable: c,
        builder: (context, state, _) {
          final err = state.error;
          if (err != null) {
            return _buildError(err);
          }
          return Stack(children: [
            Positioned.fill(
              child: MobileScanner(
                key: ValueKey('scanner_$_seq'),
                controller: c,
                onDetect: _onDetect,
                fit: BoxFit.cover,
                placeholderBuilder: (_, __) => const ColoredBox(
                  color: Colors.black,
                  child: Center(
                    child: CircularProgressIndicator(color: Colors.white70),
                  ),
                ),
                errorBuilder: (_, e, __) => _buildError(e),
              ),
            ),
            // 取景框 + 扫描线（不拦截手势）
            Positioned.fill(
              child: IgnorePointer(
                child: AnimatedBuilder(
                  animation: _laser,
                  builder: (_, __) => CustomPaint(
                    painter: _ScanFramePainter(
                      anim: _laser.value,
                      portrait: MediaQuery.of(context).orientation ==
                          Orientation.portrait,
                    ),
                  ),
                ),
              ),
            ),
            SafeArea(
              child: Column(children: [
                _buildTopBar(),
                const Spacer(),
                _buildHint(),
              ]),
            ),
          ]);
        },
      ),
    );
  }

  Widget _buildTopBar() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(10, 8, 10, 0),
      child: Row(children: [
        _roundBtn(
          icon: Icons.arrow_back,
          tooltip: '返回（改用扫码枪或手输）',
          onTap: () => Navigator.of(context).pop(),
        ),
        const SizedBox(width: 10),
        const Expanded(
          child: Text(
            '扫一扫',
            style: TextStyle(
              color: Colors.white,
              fontSize: 18,
              fontWeight: FontWeight.bold,
            ),
          ),
        ),
        _roundBtn(
          icon: _torchOn ? Icons.flashlight_on : Icons.flashlight_off,
          tooltip: _torchOn ? '关闭手电筒' : '打开手电筒',
          active: _torchOn,
          onTap: _toggleTorch,
        ),
      ]),
    );
  }

  Widget _roundBtn({
    required IconData icon,
    required String tooltip,
    required VoidCallback onTap,
    bool active = false,
  }) {
    return Material(
      color: active
          ? const Color(0xFF00796B).withOpacity(0.92)
          : Colors.black.withOpacity(0.45),
      shape: const CircleBorder(),
      child: Tooltip(
        message: tooltip,
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          child: SizedBox(
            width: 44,
            height: 44,
            child: Icon(icon, color: Colors.white, size: 22),
          ),
        ),
      ),
    );
  }

  Widget _buildHint() {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 18),
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [
            Colors.black.withOpacity(0.0),
            Colors.black.withOpacity(0.72),
          ],
        ),
      ),
      child: const Column(mainAxisSize: MainAxisSize.min, children: [
        Text(
          '将商品条码对准取景框，识别后自动加入购物车',
          textAlign: TextAlign.center,
          style: TextStyle(
            color: Colors.white,
            fontSize: 15,
            fontWeight: FontWeight.w600,
          ),
        ),
        SizedBox(height: 5),
        Text(
          '支持 13 位 / 18 位生鲜秤码、EAN-13、Code128 等一维码与二维码',
          textAlign: TextAlign.center,
          style: TextStyle(color: Colors.white70, fontSize: 12),
        ),
      ]),
    );
  }

  Widget _buildError(MobileScannerException e) {
    final denied = e.errorCode == MobileScannerErrorCode.permissionDenied;
    final unsupported = e.errorCode == MobileScannerErrorCode.unsupported;
    final String title;
    final String message;
    final IconData icon;
    if (denied) {
      icon = Icons.no_photography_outlined;
      title = '未获得相机权限';
      message = '请点「重新授权」并在系统弹窗里选择「允许」。\n'
          '如果之前选了「禁止且不再询问」，请到手机「设置 → 应用 → 零售收银台 → 权限」中打开相机；\n'
          '也可以返回后继续用扫码枪或手动输入条码。';
    } else if (unsupported) {
      icon = Icons.videocam_off_outlined;
      title = '当前设备不支持摄像头扫码';
      message = '设备没有可用摄像头或系统相机不可用。\n请返回后使用扫码枪，或在顶部输入框手动输入条码。';
    } else {
      icon = Icons.error_outline;
      title = '相机启动失败';
      message = '摄像头可能被其他应用占用，请关闭占用相机的应用后重试；\n也可以返回后使用扫码枪或手动输入条码。';
    }
    return Container(
      color: Colors.black,
      alignment: Alignment.center,
      padding: const EdgeInsets.symmetric(horizontal: 24),
      child: SingleChildScrollView(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, color: Colors.white70, size: 64),
          const SizedBox(height: 14),
          Text(
            title,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 18,
              fontWeight: FontWeight.bold,
            ),
          ),
          const SizedBox(height: 10),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: Text(
              message,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white70, fontSize: 13, height: 1.5),
            ),
          ),
          const SizedBox(height: 20),
          Wrap(
            spacing: 12,
            runSpacing: 10,
            alignment: WrapAlignment.center,
            children: [
              ElevatedButton.icon(
                style: ElevatedButton.styleFrom(
                  backgroundColor: const Color(0xFF00796B),
                  foregroundColor: Colors.white,
                  minimumSize: const Size(132, 44),
                ),
                onPressed: _retry,
                icon: const Icon(Icons.refresh, size: 18),
                label: Text(denied ? '重新授权' : '重试'),
              ),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  side: const BorderSide(color: Colors.white54),
                  minimumSize: const Size(112, 44),
                ),
                onPressed: () => Navigator.of(context).pop(),
                icon: const Icon(Icons.keyboard, size: 18),
                label: const Text('返回手输'),
              ),
            ],
          ),
        ]),
      ),
    );
  }
}

/// 取景框遮罩：框外压暗、四角高亮、上下往复扫描线
class _ScanFramePainter extends CustomPainter {
  final double anim;
  final bool portrait;

  _ScanFramePainter({required this.anim, required this.portrait});

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;
    // 竖屏：宽占 82%、高占 28%（一维条码横向摆放好扫）；横屏：宽 42%、高 40%
    final double cutW = portrait
        ? (w * 0.82).clamp(200.0, 520.0).toDouble()
        : (w * 0.42).clamp(260.0, 560.0).toDouble();
    final double cutH = portrait
        ? (h * 0.28).clamp(140.0, 280.0).toDouble()
        : (h * 0.40).clamp(120.0, 260.0).toDouble();
    final centerY = portrait ? h * 0.44 : h * 0.5;
    final cut = Rect.fromCenter(
      center: Offset(w / 2, centerY),
      width: cutW,
      height: cutH,
    );
    final rrect = RRect.fromRectAndRadius(cut, const Radius.circular(14));

    // 框外压暗
    final mask = Path()
      ..addRect(Offset.zero & size)
      ..addRRect(rrect)
      ..fillType = PathFillType.evenOdd;
    canvas.drawPath(mask, Paint()..color = Colors.black.withOpacity(0.46));

    // 四角 L 形角标
    final corner = Paint()
      ..color = const Color(0xFF4DD0C4)
      ..strokeWidth = 4
      ..style = PaintingStyle.stroke
      ..strokeCap = StrokeCap.round;
    const len = 22.0;
    void l(Offset o, double dx, double dy) {
      canvas.drawLine(o, o + Offset(len * dx, 0), corner);
      canvas.drawLine(o, o + Offset(0, len * dy), corner);
    }

    l(cut.topLeft, 1, 1);
    l(cut.topRight, -1, 1);
    l(cut.bottomLeft, 1, -1);
    l(cut.bottomRight, -1, -1);

    // 扫描线
    final y = cut.top + 12 + (cut.height - 24) * anim.clamp(0.0, 1.0);
    final linePaint = Paint()
      ..shader = LinearGradient(
        colors: [
          const Color(0x004DD0C4),
          const Color(0xFF4DD0C4),
          const Color(0x004DD0C4),
        ],
      ).createShader(Rect.fromLTWH(cut.left + 12, y - 1.5, cut.width - 24, 3))
      ..strokeWidth = 2.5
      ..strokeCap = StrokeCap.round;
    canvas.drawLine(
      Offset(cut.left + 12, y),
      Offset(cut.right - 12, y),
      linePaint,
    );
  }

  @override
  bool shouldRepaint(covariant _ScanFramePainter oldDelegate) =>
      oldDelegate.anim != anim || oldDelegate.portrait != portrait;
}
