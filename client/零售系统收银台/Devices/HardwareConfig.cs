using System;
using System.IO;
using System.Text.Json;

namespace MiLiCashier.Devices;

/// <summary>
/// 收银台硬件外设配置（打印机/钱箱、客显、电子秤、扫码读卡）。
///
/// 存放：%LOCALAPPDATA%\MiLiCashier\hardware.json —— 与数据库同目录，升级/换发布目录不丢。
/// 原则同 UiSettings：**配置只为好用，读不到一律走默认值，绝不拦住收银**。
/// 打印走 Windows 驱动（ReceiptPrinter 已如此），这里只管「驱动之外」的事：
/// 钱箱脉冲、串口客显、秤取重、外设自检。
/// </summary>
public sealed class HardwareConfig
{
    // ---------------- 小票打印机 / 钱箱 ----------------
    /// <summary>小票打印机（Windows 打印机名）。空 = 用系统默认打印机。</summary>
    public string PrinterName { get; set; } = "";

    /// <summary>纸宽：58 / 80（毫米）。</summary>
    public int PaperWidth { get; set; } = 80;

    /// <summary>现金收款后自动弹钱箱。</summary>
    public bool DrawerEnabled { get; set; } = true;

    /// <summary>
    /// 钱箱怎么开：
    ///   driver —— 走小票打印机驱动发 ESC/POS 原始指令（钱箱插在打印机 RJ11 口，最常见）
    ///   port   —— 钱箱直连电脑（USB 虚拟串口 / 串口 / 网口盒子）
    /// </summary>
    public string DrawerMode { get; set; } = "driver";

    /// <summary>port 模式下的地址：COM3 / USB001 / 192.168.1.50:9100</summary>
    public string DrawerPort { get; set; } = "COM3";

    /// <summary>钱箱针脚：0 = 2 号针（默认），1 = 5 号针。</summary>
    public int DrawerPin { get; set; } = 0;

    /// <summary>脉冲通电时间（×10ms），一般 25 = 250ms。</summary>
    public int DrawerOn { get; set; } = 25;

    /// <summary>脉冲断电时间（×10ms），一般 250 = 2.5s。</summary>
    public int DrawerOff { get; set; } = 250;

    // ---------------- 客显 ----------------
    /// <summary>启用客显。</summary>
    public bool DisplayEnabled { get; set; } = false;

    /// <summary>serial = 串口 VFD/LCD 客显；screen = 用第二块屏（已有 CustomerScreenWindow）。</summary>
    public string DisplayKind { get; set; } = "serial";

    public string DisplayPort { get; set; } = "COM2";
    public int DisplayBaud { get; set; } = 9600;

    /// <summary>每行字数：常见 20 字（VFD 8 寸）/ 16 字（小屏）。</summary>
    public int DisplayCols { get; set; } = 20;

    // ---------------- 电子秤取重 ----------------
    /// <summary>启用电子秤取重（称重商品直接读秤上的重量）。</summary>
    public bool ScaleEnabled { get; set; } = false;

    /// <summary>
    /// v1.3.1：购物车「称重模式」开关。
    /// 打开后购物车合计上方常驻一条重量条，秤上有东西就实时跳数，
    /// 称重商品入车直接用这个重量；关掉就是原来的纯扫码收银，界面一像素不变。
    /// </summary>
    public bool ScaleModeOn { get; set; } = false;

    public string ScaleBrand { get; set; } = "大华";
    public string ScaleModel { get; set; } = "";

    /// <summary>serial = 串口/虚拟串口；net = 网口</summary>
    public string ScaleComm { get; set; } = "serial";

    public string ScalePort { get; set; } = "COM1";
    public int ScaleBaud { get; set; } = 9600;
    public string ScaleIp { get; set; } = "192.168.1.201";
    public int ScaleTcpPort { get; set; } = 5002;

    /// <summary>解释出的重量单位：kg / g（秤上显示 g 的按 1000 折 kg）。</summary>
    public string ScaleUnit { get; set; } = "kg";

    // ---------------- 扫码枪 / 读卡器 ----------------
    /// <summary>扫码枪读到条码时播「叮」。</summary>
    public bool ScanBeep { get; set; } = true;

    // ------------------------------------------------------------------
    private static string FilePath => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MiLiCashier", "hardware.json");

    private static HardwareConfig? _cur;
    private static readonly object _lock = new();

    /// <summary>当前配置（首次读盘；读失败给默认值，不抛）。</summary>
    public static HardwareConfig Current
    {
        get
        {
            lock (_lock)
            {
                if (_cur != null) return _cur;
                try
                {
                    if (File.Exists(FilePath))
                    {
                        var json = File.ReadAllText(FilePath);
                        _cur = JsonSerializer.Deserialize<HardwareConfig>(json) ?? new HardwareConfig();
                    }
                }
                catch { /* 配置坏了就按默认来，不能让收银起不来 */ }
                _cur ??= new HardwareConfig();
                return _cur;
            }
        }
    }

    public static void Save(HardwareConfig cfg)
    {
        lock (_lock)
        {
            _cur = cfg;
            try
            {
                var dir = Path.GetDirectoryName(FilePath)!;
                Directory.CreateDirectory(dir);
                File.WriteAllText(FilePath, JsonSerializer.Serialize(cfg, new JsonSerializerOptions { WriteIndented = true }));
            }
            catch { /* 写不了就算了，本次运行内仍生效 */ }
        }
    }

    public string DisplayAddressText => DisplayKind == "serial" ? $"{DisplayPort} {DisplayBaud}" : "第二块屏";

    public string ScaleAddressText => ScaleComm == "net" ? $"{ScaleIp}:{ScaleTcpPort}" : $"{ScalePort} {ScaleBaud}";
}
