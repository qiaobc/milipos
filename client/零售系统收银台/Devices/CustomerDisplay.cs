using System;
using System.IO.Ports;
using System.Text;
using System.Threading;

namespace MiLiCashier.Devices;

/// <summary>
/// 串口客显（VFD / LCD 顾客显示屏，8 寸屏常见 2 行 × 20 字）。
///
/// 走 ESC/POS 客显指令集（市面上九成客显都兼容）：
///   ESC @      初始化
///   0x0C       清屏
///   ESC Q A    写第一行      ESC Q B  写第二行
///   ESC t n    选择码页（n=255 中文 GBK / n=0 PC437）
///
/// 收银员每敲一件商品都要刷新合计，串口写是阻塞的，所以：
///   · 指令合并到后台线程，界面只丢"最新一屏"过去（旧的直接覆盖，不排队）；
///   · 串口打不开就自动停用 30 秒再试，不在界面上弹任何东西。
/// </summary>
public static class CustomerDisplay
{
    private static SerialPort? _sp;
    private static readonly object _lock = new();
    private static DateTime _retryAfter = DateTime.MinValue;

    private static string _pending1 = "", _pending2 = "";
    private static bool _hasPending;
    private static Thread? _worker;

    public static string LastError { get; private set; } = "";

    /// <summary>主界面刷新合计时调用：第一行放店名/合计，第二行放找零/会员。</summary>
    public static void Show(string line1, string line2)
    {
        var cfg = HardwareConfig.Current;
        if (!cfg.DisplayEnabled || cfg.DisplayKind != "serial") return;

        lock (_lock)
        {
            _pending1 = line1 ?? "";
            _pending2 = line2 ?? "";
            _hasPending = true;
            if (_worker == null || !_worker.IsAlive)
            {
                _worker = new Thread(WorkerLoop) { IsBackground = true, Name = "MiLiCustDisplay" };
                _worker.Start();
            }
        }
    }

    /// <summary>结算完成时用：合计 + 找零，停 8 秒后回到欢迎语。</summary>
    public static void ShowSettled(decimal total, decimal paid, decimal change)
    {
        Show("合计 " + total.ToString("0.00"), "收 " + paid.ToString("0.00") + " 找 " + change.ToString("0.00"));
    }

    public static void ShowWelcome()
    {
        Show("欢迎光临", DateTime.Now.ToString("yyyy-MM-dd HH:mm"));
    }

    /// <summary>设置页「测试显示」用：同步发一屏并返回结果。</summary>
    public static (bool ok, string msg) Test(string line1, string line2)
    {
        var cfg = HardwareConfig.Current;
        if (cfg.DisplayKind != "serial") return (false, "当前客显类型是「第二块屏」，去收银界面的副屏看");
        try
        {
            using var sp = new SerialPort(cfg.DisplayPort, cfg.DisplayBaud, Parity.None, 8, StopBits.One)
            { WriteTimeout = 2000 };
            sp.Open();
            sp.Write(BuildFrame(cfg, line1, line2), 0, BuildFrame(cfg, line1, line2).Length);
            return (true, $"已发送到 {cfg.DisplayPort} {cfg.DisplayBaud}");
        }
        catch (Exception ex) { return (false, $"{cfg.DisplayPort} 打不开：{ex.Message}"); }
    }

    private static void WorkerLoop()
    {
        while (true)
        {
            string l1, l2;
            lock (_lock)
            {
                if (!_hasPending) { _worker = null; return; }
                l1 = _pending1; l2 = _pending2; _hasPending = false;
            }
            try { WriteFrame(l1, l2); }
            catch (Exception ex) { LastError = ex.Message; ClosePort(); _retryAfter = DateTime.Now.AddSeconds(30); }
        }
    }

    private static void WriteFrame(string line1, string line2)
    {
        var cfg = HardwareConfig.Current;
        if (DateTime.Now < _retryAfter) return;      // 刚失败过，先别硬怼
        if (!EnsureOpen(cfg)) return;

        var data = BuildFrame(cfg, line1, line2);
        lock (_lock)
        {
            _sp!.Write(data, 0, data.Length);
            _sp.BaseStream.Flush();
        }
    }

    /// <summary>两行屏指令帧（GBK 中文）。</summary>
    public static byte[] BuildFrame(HardwareConfig cfg, string line1, string line2)
    {
        var gbk = Encoding.GetEncoding(936);
        int cols = cfg.DisplayCols <= 0 ? 20 : cfg.DisplayCols;
        var ms = new System.IO.MemoryStream();
        void W(params byte[] b) => ms.Write(b, 0, b.Length);

        W(0x1B, 0x40);            // 初始化
        W(0x0C);                  // 清屏
        W(0x1B, 0x74, 0xFF);      // 中文码页
        W(0x1B, 0x51, 0x41);      // 光标到第一行
        var b1 = gbk.GetBytes(Fit(line1, cols)); W(b1);
        W(0x1B, 0x51, 0x42);      // 第二行
        var b2 = gbk.GetBytes(Fit(line2, cols)); W(b2);
        return ms.ToArray();
    }

    /// <summary>按显示宽度截断（中文算 2 格）。</summary>
    private static string Fit(string s, int cols)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new StringBuilder();
        int used = 0;
        foreach (var ch in s)
        {
            int w = ch > 0x7F ? 2 : 1;
            if (used + w > cols) break;
            sb.Append(ch);
            used += w;
        }
        return sb.ToString();
    }

    private static bool EnsureOpen(HardwareConfig cfg)
    {
        lock (_lock)
        {
            if (_sp != null && _sp.IsOpen) return true;
            try
            {
                _sp = new SerialPort(cfg.DisplayPort, cfg.DisplayBaud, Parity.None, 8, StopBits.One)
                { WriteTimeout = 1500, ReadTimeout = 500 };
                _sp.Open();
                _sp.Write(new byte[] { 0x1B, 0x40 }, 0, 2);
                return true;
            }
            catch (Exception ex)
            {
                LastError = ex.Message;
                ClosePort();
                return false;
            }
        }
    }

    private static void ClosePort()
    {
        try { _sp?.Close(); } catch { }
        try { _sp?.Dispose(); } catch { }
        _sp = null;
    }
}
