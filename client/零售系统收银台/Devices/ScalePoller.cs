using System;
using System.IO.Ports;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace MiLiCashier.Devices;

/// <summary>
/// 电子秤常驻读数（v1.3.1，购物车「称重模式」专用）。
///
/// 和 <see cref="ScaleReader"/> 的区别：ScaleReader 是「读一次就关」，给设置页自检、单件取重用；
/// 这里是**把口打开一次、一直听**——称重模式要的是秤上东西一放，界面立刻跳数，
/// 每 300ms 开关一次串口既慢又容易把 USB 转串口驱动搞毛。
///
/// 用法：Start() 开始、Stop() 停；每次读到新值通过 <see cref="Changed"/> 抛出去（**后台线程**，
/// 界面自己 Dispatcher 回来）。读不到/口被占用只记 <see cref="Error"/>，绝不抛到界面上。
/// </summary>
public static class ScalePoller
{
    /// <summary>最近一次读数（没读到就是 null）。</summary>
    public static ScaleReader.Reading? Last { get; private set; }

    public static bool Running { get; private set; }

    /// <summary>
    /// 仅供截图 / 自检：塞一个假读数（本机没有真秤时也能把界面点亮）。
    /// 不上真机绝不调用 —— 正式流程里 Last 只由 Loop() 写。
    /// </summary>
    public static void Inject(ScaleReader.Reading r)
    {
        Last = r;
        try { Changed?.Invoke(r); } catch { }
    }

    /// <summary>连接/读失败的原因（连着是空的）。</summary>
    public static string Error { get; private set; } = "";

    /// <summary>读到一帧就抛一次（后台线程）。</summary>
    public static event Action<ScaleReader.Reading>? Changed;

    private static CancellationTokenSource? _cts;
    private static SerialPort? _liveSp;
    private static NetworkStream? _liveNs;
    private static readonly object _gate = new();

    public static void Start()
    {
        lock (_gate)
        {
            if (Running) return;
            Running = true;
            Error = "";
            _cts = new CancellationTokenSource();
            var ct = _cts.Token;
            Task.Run(() => Loop(ct));
        }
    }

    public static void Stop()
    {
        lock (_gate)
        {
            Running = false;
            try { _cts?.Cancel(); } catch { }
            _cts = null;
            Last = null;
        }
    }

    /// <summary>配置改了（换口 / 换波特率）之后调一次：重启轮询。</summary>
    public static void Restart()
    {
        Stop();
        Start();
    }

    /// <summary>
    /// 给秤发一条指令（去皮 T / 置零 Z，多数托利多、大华、顶尖都认这两个 ASCII 字母）。
    /// 返回 false 说明当前没连上（称重模式没开或口掉了）。
    /// </summary>
    public static bool Send(string cmd)
    {
        try
        {
            var data = Encoding.ASCII.GetBytes(cmd.EndsWith("\r\n") ? cmd : cmd + "\r\n");
            var sp = _liveSp;
            var ns = _liveNs;
            if (sp != null && sp.IsOpen)
            {
                sp.Write(data, 0, data.Length);
                return true;
            }
            if (ns != null)
            {
                ns.Write(data, 0, data.Length);
                ns.Flush();
                return true;
            }
        }
        catch (Exception ex) { Error = ex.Message; }
        return false;
    }
    private static void Loop(CancellationToken ct)
    {
        var cfg = HardwareConfig.Current;
        SerialPort? sp = null;
        TcpClient? tcp = null;
        NetworkStream? ns = null;

        try
        {
            if (cfg.ScaleComm == "net")
            {
                tcp = new TcpClient();
                if (!tcp.ConnectAsync(cfg.ScaleIp, cfg.ScaleTcpPort).Wait(2000))
                    throw new Exception($"连不上 {cfg.ScaleIp}:{cfg.ScaleTcpPort}（超时）");
                ns = tcp.GetStream();
                ns.ReadTimeout = 500;
            }
            else
            {
                if (string.IsNullOrWhiteSpace(cfg.ScalePort)) throw new Exception("秤的串口没设置");
                sp = new SerialPort(cfg.ScalePort, cfg.ScaleBaud, Parity.None, 8, StopBits.One)
                {
                    ReadTimeout = 300,
                    NewLine = "\r\n",
                };
                sp.Open();
            }

            _liveSp = sp;
            _liveNs = ns;
            Error = "";
            var buf = new StringBuilder();
            decimal lastVal = -1m;
            int sameCount = 0;
            var lastPush = DateTime.MinValue;

            while (!ct.IsCancellationRequested)
            {
                string chunk = "";
                try
                {
                    if (sp != null)
                    {
                        // 串口：有多少读多少，没有就等一会儿（不阻塞很久，Stop 要能及时退出）
                        int n = sp.BytesToRead;
                        if (n > 0)
                        {
                            var b = new byte[n];
                            n = sp.Read(b, 0, n);
                            chunk = Encoding.ASCII.GetString(b, 0, n);
                        }
                        else Thread.Sleep(80);
                    }
                    else if (ns != null)
                    {
                        var b = new byte[256];
                        int n = ns.Read(b, 0, b.Length);
                        if (n > 0) chunk = Encoding.ASCII.GetString(b, 0, n);
                    }
                }
                catch (TimeoutException) { /* 没数据，接着听 */ }
                catch (InvalidOperationException) { Thread.Sleep(200); }

                if (chunk.Length > 0)
                {
                    buf.Append(chunk);
                    if (buf.Length > 400) buf.Remove(0, buf.Length - 400);
                }

                if (buf.Length > 0)
                {
                    var r = ScaleReader.Parse(buf.ToString());
                    if (r.Ok)
                    {
                        // 同一个值连续两帧 → 认定「稳了」；变了就重新数
                        if (Math.Abs(r.Kg - lastVal) < 0.0005m) sameCount++;
                        else { sameCount = 0; lastVal = r.Kg; }
                        r.Stable = sameCount >= 1;

                        // 稳值 300ms 推一次就够；金属盘上晃的时候每帧都推，界面才跟手
                        var now = DateTime.UtcNow;
                        if (!r.Stable || (now - lastPush).TotalMilliseconds >= 300)
                        {
                            lastPush = now;
                            Last = r;
                            try { Changed?.Invoke(r); } catch { }
                        }
                    }
                }

                // 停一下，别把 CPU 打满（网口靠 ReadTimeout 天然节流）
                if (ns != null) Thread.Sleep(40);
            }
        }
        catch (Exception ex)
        {
            Error = ex.Message;
            Last = null;
            try { Changed?.Invoke(new ScaleReader.Reading { Ok = false, Error = ex.Message }); } catch { }
        }
        finally
        {
            _liveSp = null;
            _liveNs = null;
            try { sp?.Close(); sp?.Dispose(); } catch { }
            try { ns?.Dispose(); } catch { }
            try { tcp?.Close(); } catch { }
            Running = false;
        }
    }
}
