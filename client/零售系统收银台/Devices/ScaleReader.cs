using System;
using System.Globalization;
using System.IO.Ports;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace MiLiCashier.Devices;

/// <summary>
/// 电子秤取重：把秤上当前重量读到收银台（称重商品不必手输重量）。
///
/// 覆盖两种最常见输出方式：
///   · 串口 / USB 虚拟串口：连续发送 ASCII，例如托利多 "ST,GS,+  1.234kg"、
///     大华 "ST,NT,+1.234kg"、通用 "   1.234kg"；
///   · 网口：秤开放 TCP 端口（大华默认 5002），同样吐 ASCII 行。
///
/// 解析策略：读到一段字节就找最后一个「数字 + 单位」，同时看 ST/US 判断稳定位。
/// 不猜各家的私有二进制帧——那需要厂家头文件，宁可先支持通用的 ASCII 连续输出。
/// </summary>
public static class ScaleReader
{
    private static readonly Regex WeightRx = new(
        @"(?<num>[-+]?\s*\d+(?:\.\d+)?)\s*(?<unit>kg|KG|g|G)\b",
        RegexOptions.Compiled);

    public sealed class Reading
    {
        public bool Ok { get; set; }
        public decimal Kg { get; set; }
        public bool Stable { get; set; } = true;
        public string Raw { get; set; } = "";
        public string Error { get; set; } = "";
        public string Text => Ok ? $"{Kg:0.000} kg{(Stable ? "" : "（晃动中）")}" : "无读数";
    }

    /// <summary>读一次重量（阻塞直到读到数字或超时）。</summary>
    public static Reading ReadOnce(int timeoutMs = 2500)
    {
        var cfg = HardwareConfig.Current;
        return cfg.ScaleComm == "net" ? ReadNet(cfg, timeoutMs) : ReadSerial(cfg, timeoutMs);
    }

    public static Task<Reading> ReadOnceAsync(int timeoutMs = 2500) => Task.Run(() => ReadOnce(timeoutMs));

    private static Reading ReadSerial(HardwareConfig cfg, int timeoutMs)
    {
        try
        {
            using var sp = new SerialPort(cfg.ScalePort, cfg.ScaleBaud, Parity.None, 8, StopBits.One)
            { ReadTimeout = 300, WriteTimeout = 500 };
            sp.Open();
            var sb = new StringBuilder();
            var sw = System.Diagnostics.Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                try
                {
                    var chunk = sp.ReadExisting();
                    if (!string.IsNullOrEmpty(chunk)) sb.Append(chunk);
                }
                catch (TimeoutException) { }
                var r = Parse(sb.ToString());
                if (r.Ok && r.Stable) return r;
                Thread.Sleep(60);
            }
            var last = Parse(sb.ToString());
            if (last.Ok) return last;
            return new Reading { Ok = false, Error = $"{cfg.ScalePort} 无有效重量（检查波特率/秤是否在连续发送）", Raw = sb.ToString() };
        }
        catch (Exception ex)
        {
            return new Reading { Ok = false, Error = $"串口 {cfg.ScalePort} 打不开：{ex.Message}" };
        }
    }

    private static Reading ReadNet(HardwareConfig cfg, int timeoutMs)
    {
        try
        {
            using var c = new TcpClient();
            var t = c.ConnectAsync(cfg.ScaleIp, cfg.ScaleTcpPort);
            if (!t.Wait(1500)) return new Reading { Ok = false, Error = $"连不上 {cfg.ScaleIp}:{cfg.ScaleTcpPort}" };
            using var s = c.GetStream();
            s.ReadTimeout = 400;
            var buf = new byte[1024];
            var sb = new StringBuilder();
            var sw = System.Diagnostics.Stopwatch.StartNew();
            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                try
                {
                    int n = s.Read(buf, 0, buf.Length);
                    if (n > 0) sb.Append(Encoding.ASCII.GetString(buf, 0, n));
                }
                catch (System.IO.IOException) { }
                var r = Parse(sb.ToString());
                if (r.Ok && r.Stable) return r;
            }
            var last = Parse(sb.ToString());
            if (last.Ok) return last;
            return new Reading { Ok = false, Error = $"{cfg.ScaleIp}:{cfg.ScaleTcpPort} 无有效重量", Raw = sb.ToString() };
        }
        catch (Exception ex)
        {
            return new Reading { Ok = false, Error = $"网口 {cfg.ScaleIp}:{cfg.ScaleTcpPort} 连接失败：{ex.Message}" };
        }
    }

    /// <summary>从一段 ASCII 里取最后一个带单位的重量。</summary>
    public static Reading Parse(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return new Reading { Ok = false, Raw = raw ?? "" };
        var ms = WeightRx.Matches(raw);
        if (ms.Count == 0) return new Reading { Ok = false, Raw = raw };
        var m = ms[ms.Count - 1];
        var numText = m.Groups["num"].Value.Replace(" ", "");
        if (!decimal.TryParse(numText, NumberStyles.Any, CultureInfo.InvariantCulture, out var v))
            return new Reading { Ok = false, Raw = raw };

        var unit = m.Groups["unit"].Value.ToLowerInvariant();
        var kg = unit == "g" ? v / 1000m : v;

        // ST = 稳定，US = 不稳（托利多/大华/多数国产秤一致）
        bool unstable = raw.Contains("US", StringComparison.OrdinalIgnoreCase);
        return new Reading { Ok = true, Kg = kg, Stable = !unstable, Raw = raw };
    }
}
