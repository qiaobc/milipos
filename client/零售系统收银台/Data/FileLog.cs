using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Threading;

namespace MiLiCashier.Data;

/// <summary>
/// 本机文件日志（v96 需求方需求）—— 在**软件安装目录**下按类别分文件夹记日志。
///
/// 为什么要有它（需求方的原话：降低服务器压力 + 防收银员作弊 + 出问题能查）：
///   · 收银台的动作和 SQLite 里的日志窗是两码事：日志窗是"给人看的历史"，文件日志是
///     **设备运行的全过程底账** —— 断网、后台挂了、机器蓝屏，安装目录下这几个 txt 还在；
///   · 出问题时，让客户/技术"把 log 文件夹发过来"就行，不用远程连库、不用等后台有网；
///   · 收银日志一份存本机、一份（开关打开时）才传后台 —— 后台不是每台机的全量镜像，
///     服务器压力小，老板要查时再让机器把包提交上来。
///
/// 目录结构（安装目录\log\ 下）：
///   cashier\   收银日志 —— 每个动到钱的动作一行（改价 / 删行 / 挂单 / 收款 …）
///   device\    设备日志 —— 启动退出、登录、同步、网络、支付通道、升级、心跳
///   error\     错误日志 —— 异常堆栈（崩了、卡了，第一时间看这个）
///   upload\    上传记录 —— 每轮日志上传 / 主动提交日志包的结果
///   pack\      主动提交时打好的 zip 包（提交完保留最近几份，方便再发一次）
///
/// 文件按天滚动：收银日志_20260921.log；单文件超 <see cref="MaxFileBytes"/> 自动换 _2、_3。
/// 保留天数由设置项「本机日志保留」控制（默认 30 天），过期自动清，不会把磁盘撑满。
///
/// 三条铁律（与 LogStore 一致）：
///   ① 绝不抛异常 —— 日志写不进去也绝不能影响收银；
///   ② 先落本机 —— 传不传后台是后话，本机这份必须有；
///   ③ 定位要说清 —— 安装目录不可写（比如装在 Program Files）时自动换到用户目录，
///      并把**实际用的目录**告诉设置页（别让人对着空文件夹找日志）。
/// </summary>
public static class FileLog
{
    // ---------------- 类别（同时是子文件夹名） ----------------
    public const string CashierDir = "cashier";
    public const string DeviceDir  = "device";
    public const string ErrorDir   = "error";
    public const string UploadDir  = "upload";
    public const string PackDir    = "pack";

    /// <summary>截图模式（--shot）下不打真实文件日志 —— 与 LogStore.Silent 一个道理。</summary>
    public static bool Silent;

    /// <summary>单个日志文件多大就换下一个（8MB）。收银日志再密，一天也难超。</summary>
    private const long MaxFileBytes = 8L * 1024 * 1024;

    /// <summary>收银日志每天最多滚动几份（超了就不再新建，避免异常刷屏把磁盘写满）。</summary>
    private const int MaxPerDay = 20;

    private static readonly object Lock = new();
    private static readonly List<string> Pending = new();      // 待写缓冲（攒一批一起写，减少 IO）
    private static Timer? _flushTimer;

    private static string _root = "";
    private static string _installRoot = "";
    private static bool _inited;

    // ==================================================================
    //  初始化 / 目录
    // ==================================================================

    /// <summary>实际在用的日志根目录（<安装目录>\log 或回退到用户目录）。没初始化时返回空串。</summary>
    public static string RootDir { get { Init(); return _root; } }

    /// <summary>true = 用的是安装目录（理想情况）；false = 安装目录不可写，回退到了用户目录。</summary>
    public static bool UsingInstallDir { get; private set; }

    /// <summary>为什么回退（给设置页显示，比如"安装目录不可写（装在 Program Files）"）。</summary>
    public static string FallbackReason { get; private set; } = "";

    /// <summary>
    /// 定位日志目录：
    ///   ① 安装目录\log —— 需求方要求的位置，装了就能在安装目录里看到；
    ///   ② 装到 Program Files / 只读盘时写不进去，回退 %LOCALAPPDATA%\MiLiCashier\log。
    /// 全程不抛异常：拿不到目录就静默降级（收银照跑，只是没有文件日志）。
    /// </summary>
    public static string Init()
    {
        /* v104：截图模式（Silent）下一个目录都不建。
           原来只挡了"写文件"，没挡"建目录骨架" —— 截图跑完安装目录里照样多出
           log\cashier\ log\device\ … 五个空壳，打包时又被裹进安装包，
           等于 v96 想避免的"在需求方机器上留演示痕迹"漏了一半。
           各写入入口（Cashier / Device / UploadLog / Write）本来就先判 Silent，
           这里返回空串不会让它们走到写盘。 */
        if (Silent) return _root;

        if (_inited) return _root;
        lock (Lock)
        {
            if (_inited) return _root;
            _inited = true;

            try
            {
                _installRoot = Path.Combine(AppContext.BaseDirectory ?? "", "log");
                if (CanWrite(_installRoot))
                {
                    _root = _installRoot;
                    UsingInstallDir = true;
                }
            }
            catch { }

            if (_root.Length == 0)
            {
                try
                {
                    var fb = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "MiLiCashier", "log");
                    Directory.CreateDirectory(fb);
                    _root = fb;
                    UsingInstallDir = false;
                    FallbackReason = "安装目录不可写（可能装在 Program Files / 只读盘），已改存到用户目录";
                }
                catch { _root = ""; }
            }

            if (_root.Length > 0)
            {
                try
                {
                    Directory.CreateDirectory(_root);
                    foreach (var d in new[] { CashierDir, DeviceDir, ErrorDir, UploadDir, PackDir })
                        Directory.CreateDirectory(Path.Combine(_root, d));
                }
                catch { }

                StartFlusher();
            }
            return _root;
        }
    }

    /// <summary>子目录绝对路径（如 log\cashier\）。</summary>
    public static string Dir(string category)
    {
        var r = Init();
        if (r.Length == 0) return "";
        return Path.Combine(r, category);
    }

    private static bool CanWrite(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            var probe = Path.Combine(dir, ".probe");
            using (var fs = new FileStream(probe, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                fs.WriteByte(0x31);
            }
            try { File.Delete(probe); } catch { }
            return true;
        }
        catch { return false; }
    }

    // ==================================================================
    //  写日志
    // ==================================================================

    /// <summary>收银日志一行（动作码 + 中文名 + 各字段）。参数与 LogStore.Write 一一对应，直接由它调用。</summary>
    public static void Cashier(string actionName, string actionCode, string cashierText, string deviceNo,
        string ticketNo, string goodsText, string priceText, string qtyText,
        string totalText, string diffText, string riskText, string detail, string extra = "")
    {
        if (Silent) return;
        var sb = new StringBuilder(256);
        sb.Append(actionName);
        if (actionCode.Length > 0) sb.Append("(").Append(actionCode).Append(")");
        sb.Append(" | 收银员=").Append(S(cashierText));
        sb.Append(" | 设备=").Append(S(deviceNo));
        if (ticketNo.Length > 0) sb.Append(" | 票号=").Append(S(ticketNo));
        if (goodsText.Length > 0) sb.Append(" | 商品=").Append(S(goodsText));
        if (priceText.Length > 0) sb.Append(" | ").Append(priceText);
        if (qtyText.Length > 0) sb.Append(" | ").Append(qtyText);
        if (totalText.Length > 0) sb.Append(" | ").Append(totalText);
        if (diffText.Length > 0) sb.Append(" | 影响金额=").Append(diffText);
        sb.Append(" | 风险=").Append(S(riskText));
        if (detail.Length > 0) sb.Append(" | 说明=").Append(S(detail));
        if (extra.Length > 0) sb.Append(" | 快照=").Append(extra);

        Write(CashierDir, sb.ToString());
    }

    /// <summary>设备日志一行（启动 / 登录 / 同步 / 网络 / 支付 / 升级 …）。</summary>
    public static void Device(string action, string detail = "")
    {
        if (Silent) return;
        Write(DeviceDir, S(action) + (detail.Length > 0 ? " | " + S(detail) : ""));
    }

    /// <summary>错误日志（异常堆栈写全，出问题第一眼看这个）。</summary>
    public static void ErrorLog(string where, Exception? ex, string extra = "")
    {
        try
        {
            var sb = new StringBuilder();
            sb.Append("[").Append(S(where)).Append("] ").Append(ex?.GetType().Name ?? "异常");
            sb.Append(": ").Append(ex?.Message ?? "(无异常对象)");
            if (extra.Length > 0) sb.Append(" | ").Append(S(extra));

            Write(ErrorDir, sb.ToString());

            // 堆栈另起几行（首行接上面一条，便于"扫描一行就看出哪里错了"，往下才是细节）
            var st = ex?.ToString() ?? "";
            if (st.Length > 0)
            {
                foreach (var line in st.Split('\n'))
                {
                    var t = line.TrimEnd('\r', ' ', '\t');
                    if (t.Trim().Length == 0) continue;
                    Write(ErrorDir, "    " + t);
                }
            }
        }
        catch { }
    }

    /// <summary>上传记录一行（每轮自动上传 / 主动提交日志包的结果）。</summary>
    public static void UploadLog(string detail)
    {
        if (Silent) return;
        Write(UploadDir, S(detail));
    }

    // ==================================================================
    //  实际写盘（缓冲 + 定时 flush；线程安全；绝不抛）
    // ==================================================================

    private static void Write(string category, string line)
    {
        try
        {
            var stamp = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff");
            var text = stamp + " | " + line + Environment.NewLine;
            lock (Lock) { Pending.Add(category + "\t" + text); }
        }
        catch { }
    }

    private static void StartFlusher()
    {
        try
        {
            _flushTimer = new Timer(_ => { try { Flush(); } catch { } },
                null, TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(2));
        }
        catch { }
    }

    /// <summary>把缓冲里的日志落到文件（退出前 / 定时 / 打包前都会调）。</summary>
    public static void Flush()
    {
        List<string> batch;
        lock (Lock)
        {
            if (Pending.Count == 0) return;
            batch = new List<string>(Pending);
            Pending.Clear();
        }

        // 按类别归堆，一次打开文件写一批（每行都开关文件在机械盘收银机上太费）
        var byCat = new Dictionary<string, StringBuilder>(StringComparer.Ordinal);
        foreach (var item in batch)
        {
            var i = item.IndexOf('\t');
            if (i <= 0) continue;
            var cat = item.Substring(0, i);
            var text = item.Substring(i + 1);
            if (!byCat.TryGetValue(cat, out var sb)) { sb = new StringBuilder(); byCat[cat] = sb; }
            sb.Append(text);
        }

        foreach (var kv in byCat)
        {
            try
            {
                var path = PathFor(kv.Key);
                if (path.Length == 0) continue;
                File.AppendAllText(path, kv.Value.ToString(), Utf8Bom);
            }
            catch
            {
                // 单类写失败（磁盘满 / 文件被占用）不影响其它类
            }
        }
    }

    /// <summary>当日文件路径；超过大小上限就换 _2 / _3…（到上限后不再新建，并退化为当文件写）。</summary>
    private static string PathFor(string category)
    {
        var dir = Dir(category);
        if (dir.Length == 0) return "";
        try { Directory.CreateDirectory(dir); } catch { }

        var day = DateTime.Now.ToString("yyyyMMdd");
        for (int n = 1; n <= MaxPerDay; n++)
        {
            var name = NameOf(category, day, n);
            var path = Path.Combine(dir, name);
            try
            {
                if (!File.Exists(path)) return path;
                var fi = new FileInfo(path);
                if (fi.Length < MaxFileBytes) return path;
            }
            catch { return path; }
        }
        return Path.Combine(dir, NameOf(category, day, MaxPerDay));
    }

    private static string NameOf(string category, string day, int seq)
    {
        var prefix = category switch
        {
            CashierDir => "收银日志",
            DeviceDir  => "设备日志",
            ErrorDir   => "错误日志",
            UploadDir  => "上传记录",
            _          => category,
        };
        var suffix = seq <= 1 ? "" : "_" + seq;
        return prefix + "_" + day + suffix + ".log";
    }

    private static readonly UTF8Encoding Utf8Bom = new(true);

    // ==================================================================
    //  清理 / 统计
    // ==================================================================

    /// <summary>
    /// 按保留天数清理（启动时 + 每 6 小时）。只删 .log 与 pack 下的 .zip，绝不动别的文件。
    /// 返回删掉的文件数。
    /// </summary>
    public static int Cleanup(int keepDays)
    {
        if (keepDays < 1) keepDays = 30;
        var root = Init();
        if (root.Length == 0) return 0;

        int removed = 0;
        var limit = DateTime.Now.AddDays(-keepDays);
        try
        {
            foreach (var f in Directory.GetFiles(root, "*.log", SearchOption.AllDirectories))
            {
                try
                {
                    if (File.GetLastWriteTime(f) < limit) { File.Delete(f); removed++; }
                }
                catch { }
            }

            // 打包文件单独留 10 天（占地方，但太短又没法"再发一次"）
            var packLimit = DateTime.Now.AddDays(-10);
            var pack = Path.Combine(root, PackDir);
            if (Directory.Exists(pack))
            {
                foreach (var f in Directory.GetFiles(pack, "*.zip"))
                {
                    try
                    {
                        if (File.GetLastWriteTime(f) < packLimit) { File.Delete(f); removed++; }
                    }
                    catch { }
                }
            }
        }
        catch { }
        return removed;
    }

    /// <summary>本机日志概况：文件数、总大小、最早一条的日期（设置页展示用）。</summary>
    public static (int Files, long Bytes, string Oldest) Stats()
    {
        var root = Init();
        if (root.Length == 0) return (0, 0, "");
        int n = 0; long bytes = 0; var oldest = DateTime.MaxValue;
        try
        {
            foreach (var f in Directory.GetFiles(root, "*.log", SearchOption.AllDirectories))
            {
                try
                {
                    var fi = new FileInfo(f);
                    n++; bytes += fi.Length;
                    if (fi.LastWriteTime < oldest) oldest = fi.LastWriteTime;
                }
                catch { }
            }
        }
        catch { }
        return (n, bytes, n > 0 ? oldest.ToString("yyyy-MM-dd") : "");
    }

    /// <summary>大小给人看（1.2 MB）。</summary>
    public static string SizeText(long bytes)
    {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return (bytes / 1024.0).ToString("0.0") + " KB";
        if (bytes < 1024L * 1024 * 1024) return (bytes / 1024.0 / 1024.0).ToString("0.0") + " MB";
        return (bytes / 1024.0 / 1024.0 / 1024.0).ToString("0.00") + " GB";
    }

    // ==================================================================
    //  打包（主动提交日志 / 技术排障）
    // ==================================================================

    /// <summary>打包结果。</summary>
    public sealed class PackResult
    {
        public bool Ok { get; set; }
        public string Path { get; set; } = "";
        public long Bytes { get; set; }
        public int Files { get; set; }
        public string Msg { get; set; } = "";
    }

    /// <summary>
    /// 把最近 <paramref name="days"/> 天的日志打成 zip（含一份"诊断摘要.txt"）。
    /// 传 0 = 全部。包放在 log\pack\ 下，返回路径与大小。
    /// </summary>
    public static PackResult Pack(int days = 0)
    {
        var res = new PackResult();
        try
        {
            Flush();
            var root = Init();
            if (root.Length == 0) { res.Msg = "本机没有可用的日志目录"; return res; }

            var packDir = Path.Combine(root, PackDir);
            Directory.CreateDirectory(packDir);

            var from = days > 0 ? DateTime.Now.AddDays(-days) : DateTime.MinValue;
            var files = new List<string>();
            foreach (var f in Directory.GetFiles(root, "*.log", SearchOption.AllDirectories))
            {
                try
                {
                    if (File.GetLastWriteTime(f) >= from) files.Add(f);
                }
                catch { }
            }
            if (files.Count == 0) { res.Msg = "本机还没有日志文件（这台机刚装？）"; return res; }

            var tag = DateTime.Now.ToString("yyyyMMdd_HHmmss");
            var safeDev = Safe(OrderUploader.DeviceNo);
            var zipPath = Path.Combine(packDir, "日志包_" + safeDev + "_" + tag + ".zip");

            // ⚠️ 单包上限 40MB：日志文件多到这种程度时只打最近的，避免上传超大文件把
            //    门店的上行带宽占满（收银台还要收款，网络不能堵）。
            const long MaxPack = 40L * 1024 * 1024;
            files.Sort((a, b) => File.GetLastWriteTime(b).CompareTo(File.GetLastWriteTime(a)));

            int added = 0; long bytes = 0;
            using (var zip = ZipFile.Open(zipPath, ZipArchiveMode.Create))
            {
                // ① 诊断摘要（技术第一眼看的就是它）
                try
                {
                    var e = zip.CreateEntry("诊断摘要.txt", CompressionLevel.Optimal);
                    using var w = new StreamWriter(e.Open(), new UTF8Encoding(true));
                    w.Write(DiagnosisText());
                }
                catch { }

                // ② 各类日志
                foreach (var f in files)
                {
                    if (bytes >= MaxPack) break;
                    try
                    {
                        var fi = new FileInfo(f);
                        var rel = Path.GetRelativePath(root, f).Replace('\\', '/');
                        zip.CreateEntryFromFile(f, rel, CompressionLevel.Optimal);
                        bytes += fi.Length;
                        added++;
                    }
                    catch { }
                }
            }

            var len = new FileInfo(zipPath).Length;
            res.Ok = true;
            res.Path = zipPath;
            res.Bytes = len;
            res.Files = added;
            res.Msg = "已打包 " + added + " 个日志文件（" + SizeText(len) + "）";
            return res;
        }
        catch (Exception ex)
        {
            ErrorLog("打包日志", ex);
            res.Msg = "打包失败：" + ex.Message;
            return res;
        }
    }

    /// <summary>删掉某个包（提交成功后按需清）。</summary>
    public static void DeletePack(string path)
    {
        try { if (path.Length > 0 && File.Exists(path)) File.Delete(path); } catch { }
    }

    /// <summary>
    /// 诊断摘要：这台机现在什么状态、日志开关开着没、待传多少、配置从哪儿读的。
    /// 技术拿到包先看这一段，比翻几千行日志快得多。
    /// </summary>
    public static string DiagnosisText()
    {
        var sb = new StringBuilder();
        try
        {
            sb.AppendLine("================ 米粒掌柜收银台 · 本机日志包 ================");
            sb.AppendLine("打包时间   ：" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            sb.AppendLine("软件版本   ：" + LoginConfig.ClientVersion + "（" + BuildInfo.AppName + "）");
            sb.AppendLine("设备号     ：" + OrderUploader.DeviceNo);
            sb.AppendLine("门店       ：" + Cfg(() => AppConfig.Backend.ShopName) + "　编码 " + Cfg(() => AppConfig.Backend.ShopCode));
            sb.AppendLine("收银员     ：" + Cfg(() => Session.Code) + " " + Cfg(() => Session.Display) + "（" + Cfg(() => Session.RoleName) + "）");
            sb.AppendLine("后台地址   ：" + Cfg(() => AppConfig.Backend.Url));
            sb.AppendLine("配置来源   ：" + Cfg(() => AppConfig.LoadedFrom));
            sb.AppendLine();
            sb.AppendLine("---- 本机与系统 ----");
            sb.AppendLine("机器名     ：" + Cfg(() => Environment.MachineName));
            sb.AppendLine("操作系统   ：" + Cfg(() => Environment.OSVersion.ToString()));
            sb.AppendLine("64 位系统  ：" + Cfg(() => Environment.Is64BitOperatingSystem ? "是" : "否"));
            sb.AppendLine("程序目录   ：" + Cfg(() => AppContext.BaseDirectory));
            sb.AppendLine("日志目录   ：" + RootDir + (UsingInstallDir ? "（安装目录）" : "（用户目录，" + FallbackReason + "）"));
            sb.AppendLine();
            sb.AppendLine("---- 日志与上传 ----");
            sb.AppendLine("上传开关   ：" + Cfg(() => UiSettings.Load().LogUploadEnabled ? "已开启（自动上传）" : "已关闭（只存本机）"));
            var from = Cfg(() => UiSettings.Load().LogUploadFrom);
            sb.AppendLine("开始上传于 ：" + (from.Length == 0 ? "—" : from));
            var st = LogStore.Stats();
            sb.AppendLine("本机收银日志：共 " + st.Total + " 条，其中风险 " + st.Risk + " 条，待上传 " + st.Pending + " 条");
            var lu = LogUploader.Last;
            sb.AppendLine("上次上传结果：" + (lu.Msg.Length > 0 ? lu.Msg : ("成功 " + lu.Ok + " 条 / 重复 " + lu.Dup + " 条 / 失败 " + lu.Fail + " 条")));
            sb.AppendLine("上次成功时刻：" + (LogUploader.LastOkAt?.ToString("yyyy-MM-dd HH:mm:ss") ?? "—"));
            sb.AppendLine();
            sb.AppendLine("---- 支付通道 ----");
            sb.AppendLine("巨彩付就绪 ：" + Cfg(() => AppConfig.JuCaiFuReady ? "是" : "否（缺商户号 / 密钥）"));
            sb.AppendLine("商户号     ：" + Cfg(() => AppConfig.JuCaiFu.MchNo));
            sb.AppendLine("网关口     ：" + Cfg(() => AppConfig.JuCaiFu.Gateway));
            sb.AppendLine("========================================================");
            sb.AppendLine();
        }
        catch { }
        return sb.ToString();
    }

    private static string Cfg(Func<string> f)
    {
        try { return f() ?? ""; } catch { return "(取不到)"; }
    }

    private static string Safe(string s)
    {
        s = (s ?? "").Trim();
        if (s.Length == 0) return "POS";
        var sb = new StringBuilder();
        foreach (var c in s)
            sb.Append(char.IsLetterOrDigit(c) || c == '-' || c == '_' ? c : '_');
        var t = sb.ToString();
        return t.Length > 24 ? t.Substring(0, 24) : t;
    }

    private static string S(string? s) => s ?? "";
}
