using System;

namespace MiLiCashier.Data;

/// <summary>
/// 日志偏好（v96）：把「要不要上传 / 从什么时候开始上传 / 本机留多少天」
/// 缓存成静态属性，给日志上传器、文件日志、诊断摘要一起用。
///
/// 为什么不各处直接读 UiSettings：
///   · UiSettings.Load() 每次都读一次磁盘，而上传器 90 秒一轮、诊断摘要又常被调 ——
///     没必要反复读文件；
///   · 更要紧的是**起始时间点只该在一处产生**：开关「从关到开」的那一下记时间，
///     上传器只认这个值，两边各算各的必然出现"差了半分钟"这类对不上的情况。
///
/// 值只在两处变：启动时 <see cref="Load"/>、设置保存时 <see cref="Apply"/>。
/// </summary>
public static class LogPrefs
{
    /// <summary>收银日志是否上传服务器（默认关：只写本机）。</summary>
    public static bool UploadEnabled { get; private set; }

    /// <summary>从这一刻起的日志才上传（开关打开的时刻）。空 = 不限制。</summary>
    public static string UploadFrom { get; private set; } = "";

    /// <summary>本机文件日志保留天数。</summary>
    public static int KeepDays { get; private set; } = 30;

    /// <summary>启动时从设置文件读一次。</summary>
    public static void Load()
    {
        try
        {
            var s = UiSettings.Load();
            UploadEnabled = s.LogUploadEnabled;
            UploadFrom = (s.LogUploadFrom ?? "").Trim();
            KeepDays = s.LogKeepDays;
        }
        catch
        {
            // 读不到就按"关闭上传、留 30 天"，收银不受影响
        }
    }

    /// <summary>
    /// 套用一份设置（设置窗点保存时调）。
    /// **开关从关到开**的这一下：把起始时间设成"现在"，并写回传进来的这份设置（由调用方落盘），
    /// 之前积压的日志不上传（上传器会按起始时间过滤，并把更早的标成"仅本机留存"）。
    /// </summary>
    public static void Apply(UiSettings s)
    {
        if (s == null) return;
        var wasOn = UploadEnabled;

        UploadEnabled = s.LogUploadEnabled;
        KeepDays = s.LogKeepDays < 7 ? 7 : (s.LogKeepDays > 365 ? 365 : s.LogKeepDays);
        UploadFrom = (s.LogUploadFrom ?? "").Trim();

        if (UploadEnabled && !wasOn)
        {
            // 从「关」到「开」：重新记一个起始时间（每次打开都从当下开始，语义最清楚）
            UploadFrom = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
            s.LogUploadFrom = UploadFrom;
            FileLog.Device("日志上传已开启", "自 " + UploadFrom + " 起的日志自动上传后台；之前的只留本机，不再补传");
            FileLog.UploadLog("上传开关：关闭 → 开启（起始时间 " + UploadFrom + "）");
        }
        else if (!UploadEnabled && wasOn)
        {
            FileLog.Device("日志上传已关闭", "日志只写本机（安装目录 log 文件夹），不再上传后台");
            FileLog.UploadLog("上传开关：开启 → 关闭");
        }
    }

    /// <summary>设置页显示用：开关状态一句话。</summary>
    public static string StateText =>
        UploadEnabled
            ? "已开启：新日志自动上传后台（起始 " + (UploadFrom.Length == 0 ? "—" : UploadFrom) + "）"
            : "已关闭：日志只存本机，不上传服务器";
}
