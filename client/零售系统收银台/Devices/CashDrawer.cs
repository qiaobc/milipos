using System;
using System.IO.Ports;
using System.Net.Sockets;
using System.Threading.Tasks;

namespace MiLiCashier.Devices;

/// <summary>
/// 钱箱（现金抽屉）。
///
/// 两种接法：
///   driver —— 钱箱电话线插在小票打印机的 RJ11 口（99% 的门店这样）。给打印机发
///             ESC p m t1 t2 即可弹出，t1/t2 是通电/断电时间（×10ms）。
///   port   —— 钱箱走独立 USB 虚拟串口 / 串口 / 网口继电器盒，直接把同一条指令发到那个口。
///
/// 一切失败都只记日志，**绝不拦住收款流程**（钱箱弹不开，收银员还能手动按开抽屉）。
/// </summary>
public static class CashDrawer
{
    private static readonly object _lock = new();
    public static string LastError { get; private set; } = "";

    /// <summary>弹钱箱（按当前配置）。</summary>
    public static (bool ok, string msg) Kick()
    {
        lock (_lock)
        {
            var cfg = HardwareConfig.Current;
            var data = BuildPulse(cfg.DrawerPin, cfg.DrawerOn, cfg.DrawerOff);
            (bool ok, string msg) r;

            if (cfg.DrawerMode == "port") r = SendToPort(cfg.DrawerPort, data);
            else r = RawPrinter.Send(cfg.PrinterName, data);

            LastError = r.ok ? "" : r.msg;
            return r;
        }
    }

    /// <summary>现金收款的收尾动作：配置开了才弹，异步执行不挡界面。</summary>
    public static void KickIfCash()
    {
        var cfg = HardwareConfig.Current;
        if (!cfg.DrawerEnabled) return;
        Task.Run(() => { try { Kick(); } catch { } });
    }

    /// <summary>ESC p m t1 t2：m=0 表示 2 号针，m=1 表示 5 号针。</summary>
    public static byte[] BuildPulse(int pin, int onTime, int offTime) => new byte[]
    {
        0x1B, 0x70, (byte)(pin == 1 ? 1 : 0),
        (byte)Math.Clamp(onTime, 1, 255),
        (byte)Math.Clamp(offTime, 1, 255)
    };

    private static (bool ok, string msg) SendToPort(string addr, byte[] data)
    {
        if (string.IsNullOrWhiteSpace(addr)) return (false, "钱箱端口没填");

        // 网口继电器盒：IP:端口
        if (addr.Contains(':') && !addr.ToUpperInvariant().StartsWith("COM"))
        {
            var parts = addr.Split(':');
            if (int.TryParse(parts[1], out var port))
            {
                try
                {
                    using var c = new TcpClient();
                    var t = c.ConnectAsync(parts[0], port);
                    if (!t.Wait(1500)) return (false, $"连不上 {addr}（超时）");
                    using var s = c.GetStream();
                    s.Write(data, 0, data.Length);
                    s.Flush();
                    return (true, $"已发网口 {addr}");
                }
                catch (Exception ex) { return (false, "网口发送失败：" + ex.Message); }
            }
        }

        try
        {
            using var sp = new SerialPort(addr, 9600, Parity.None, 8, StopBits.One) { WriteTimeout = 1500 };
            sp.Open();
            sp.Write(data, 0, data.Length);
            return (true, $"已发串口 {addr}");
        }
        catch (Exception ex) { return (false, $"串口 {addr} 打不开：" + ex.Message); }
    }
}
