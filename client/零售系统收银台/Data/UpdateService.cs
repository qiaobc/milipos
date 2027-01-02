using System;
using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace MiLiCashier.Data;

/// <summary>
/// 在线升级（v85 / 1.0.02）：登录成功后检测新版本 → 静默下载 → 下次启动提示升级。
///
/// 流程（需求方定的规矩）：
///   1. 收银台登录成功后，后台线程查一次 api/version.php（带设备令牌）；
///   2. 有新版本且服务器上有包 → 静默下载到 %LOCALAPPDATA%\MiLiCashier\update\，
///      完全不打扰收银（失败就当没这回事，下次登录再试）；
///   3. 下次打开程序，App 启动时发现已下载好的包 → 弹「发现新版本」：
///      立即升级（起安装包静默安装）/ 暂不升级（下次还提示）/ 忽略此版本（这个版本不再提示）。
///
/// 下载通道（2026-09-21 起有两条）：
///   · 后台登记了「安装包直链」→ 直接去那个地址拿（包在自家服务器 / 对象存储上，
///     服务器不中转、不占流量，后台也不用走 web 上传那种会卡死的大文件通道）；
///   · 没有直链 → 走后台中转 api/download.php（带令牌鉴权，服务器上存了一份包）。
/// 网盘链接仍然只能人工点（要登录、有验证码），程序下不了 —— 那种版本收银台只提示有新版本。
///
/// 刻意不依赖 WPF —— 测试台直接调。
/// </summary>
public static class UpdateService
{
    private static readonly HttpClient Http = new HttpClient
    {
        Timeout = TimeSpan.FromMinutes(10)   // 60MB 的包，慢网也要下得完
    };

    /// <summary>静默升级的下载目录（用户目录，Program Files 不可写也能存）。</summary>
    public static string UpdateDir
    {
        get
        {
            var dir = Path.Combine(AppConfig.UserConfigDirectory, "update");
            try { Directory.CreateDirectory(dir); } catch { }
            return dir;
        }
    }

    private static string MetaPath => Path.Combine(UpdateDir, "update_pending.json");

    /// <summary>最近一次检测/下载失败的原因（排障用；正常流程为空）。</summary>
    public static string LastError { get; private set; } = "";

    /* ---------------- 检测 ---------------- */

    /// <summary>查后台最新版本。网络/后台有任何问题都返回 null（升级是锦上添花，绝不能挡收银）。</summary>
    /// <param name="ct">启动检测时给个几秒的超时，别让点开程序卡在等网络上。</param>
    public static async Task<UpdateInfo?> CheckAsync(CancellationToken ct = default)
    {
        LastError = "";
        try
        {
            if (!BackendAuth.Configured) return null;

            using var req = new HttpRequestMessage(HttpMethod.Get,
                BackendAuth.Api("version.php") + "?v=" + Uri.EscapeDataString(LoginConfig.ClientVersion));
            BackendAuth.Apply(req);
            using var resp = await Http.SendAsync(req, ct);
            var body = await resp.Content.ReadAsStringAsync();
            if (string.IsNullOrWhiteSpace(body)) { LastError = "后台返回为空"; return null; }

            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;

            // ★ v1.7.4 修：后台已经把老 PHP 的扁平 {ok:...} 包成了 {code,message,data:{ok:...}}，
            //   这里原来直接在 root 上找 ok，永远找不到 → 每次检测都被判成"后台拒绝" →
            //   自动升级其实一直没生效过。统一先钻一层 data，兼容两种格式。
            var node = root;
            if (root.TryGetProperty("data", out var d) && d.ValueKind == JsonValueKind.Object) node = d;

            if (!node.TryGetProperty("ok", out var ok) || ok.ValueKind != JsonValueKind.True) { LastError = "后台拒绝"; return null; }

            var info = new UpdateInfo
            {
                Version  = JStr(node, "latest"),
                Notes    = JStr(node, "notes"),
                Size     = node.TryGetProperty("size", out var sz) && sz.ValueKind == JsonValueKind.Number ? sz.GetInt64() : 0,
                Sha256   = JStr(node, "sha256"),
                Filename = JStr(node, "filename"),
                HasFile  = node.TryGetProperty("has_file", out var hf) && hf.ValueKind == JsonValueKind.True,
                PkgUrl   = JStr(node, "pkg_url"),
                DiskUrl  = JStr(node, "disk_url"),
                DiskPwd  = JStr(node, "disk_pwd"),
            };
            info.HasUpdate = node.TryGetProperty("has_update", out var hu) && hu.ValueKind == JsonValueKind.True
                             && CompareVersion(info.Version, LoginConfig.ClientVersion) > 0;
            return info;
        }
        catch (Exception ex)
        {
            LastError = ex.Message;
            return null;
        }
    }

    /* ---------------- 静默下载 ---------------- */

    /// <summary>
    /// 登录后的完整动作：检测 → 该下就下。返回非 null 表示已下载好、下次启动该提示升级。
    /// 任何失败都静默吞掉（返回 null），绝不打扰收银。
    /// </summary>
    public static async Task<UpdateInfo?> CheckAndDownloadAsync()
    {
        var info = await CheckAsync();
        if (info == null || !info.HasUpdate) return null;

        // v96 设备日志：发现新版本（升级这条线出问题时，能看出"是哪天检测到的、下没下下来"）
        FileLog.Device("发现新版本",
            "本机 " + LoginConfig.ClientVersion + " → 新版本 " + info.Version
            + (info.HasFile
                ? (info.HasPkgUrl ? " | 有安装包直链，开始静默下载" : " | 服务器有安装包，开始静默下载")
                : " | 只有网盘链接，程序不静默下载"));

        // 收银员点过「忽略此版本」：这个版本不再自动下载，除非后台又发了更新的
        if (info.Version == AppConfig.Update.IgnoreVersion) return null;

        if (!info.HasFile)
        {
            // 服务器上没包（只填了网盘）：程序没法静默下，留给主界面/关于里看网盘链接
            LastError = "";
            return null;
        }

        var path = await DownloadAsync(info);
        return path != null ? info : null;
    }

    /// <summary>下载安装包到 update 目录并写留底记录。返回文件路径；失败返回 null。</summary>
    /// <param name="progress">0~1 的下载进度（升级窗口里画进度条用）；不传就照旧闷头下。</param>
    public static async Task<string?> DownloadAsync(UpdateInfo info, IProgress<double>? progress = null)
    {
        try
        {
            if (!BackendAuth.Configured || info.Version.Length == 0) return null;

            var final = Path.Combine(UpdateDir, "MiLiCashier_Setup_" + info.Version + ".exe");
            var part = final + ".part";

            // 两条下载通道（2026-09-21 需求方要求支持直链）：
            //   ① 后台登记了「安装包直链」→ 直接从源头拿，不占后台服务器流量，
            //      也不带我们的设备令牌（那是别人家的地址，不该把凭证送出去）；
            //   ② 没直链 → 走后台中转 api/download.php（带令牌鉴权，服务器存了一份包）。
            HttpResponseMessage resp;
            if (info.HasPkgUrl)
            {
                resp = await Http.GetAsync(info.PkgUrl.Trim(), HttpCompletionOption.ResponseHeadersRead);
            }
            else
            {
                using var req = new HttpRequestMessage(HttpMethod.Get,
                    BackendAuth.Api("download.php") + "?v=" + Uri.EscapeDataString(info.Version));
                BackendAuth.Apply(req);
                resp = await Http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
            }

            using (resp)
            {
                if (!resp.IsSuccessStatusCode) { LastError = "下载失败 HTTP " + (int)resp.StatusCode; return null; }

                // 先下 .part，校验通过再改名 —— 半截包绝不能被当成"已下载好"
                var total = resp.Content.Headers.ContentLength ?? info.Size;
                await using (var fs = new FileStream(part, FileMode.Create, FileAccess.Write, FileShare.None))
                await using (var src = await resp.Content.ReadAsStreamAsync())
                {
                    var buf = new byte[81920];
                    long got = 0;
                    int n;
                    while ((n = await src.ReadAsync(buf, 0, buf.Length)) > 0)
                    {
                        await fs.WriteAsync(buf, 0, n);
                        got += n;
                        if (progress != null && total > 0)
                            progress.Report(Math.Min(1.0, (double)got / total));
                    }
                }
                progress?.Report(1.0);
            }

            if (new FileInfo(part).Length <= 0) { LastError = "下载内容为空"; TryDelete(part); return null; }

            var want = (info.Sha256 ?? "").Trim().ToLowerInvariant();
            if (want.Length == 64)
            {
                var got = await Sha256Async(part);
                if (got != want)
                {
                    LastError = "校验和不一致（下载不完整？）";
                    TryDelete(part);
                    return null;
                }
            }

            TryDelete(final);                       // 旧的同版本残留
            File.Move(part, final);
            WritePending(new UpdateInfo
            {
                Version = info.Version,
                Notes = info.Notes,
                Size = new FileInfo(final).Length,
                Sha256 = want,
                Filename = Path.GetFileName(final),
                FilePath = final,
                DownloadedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            });

            // v96 设备日志：包下好了（下次启动会提示升级）
            FileLog.Device("升级包已下载",
                "版本=" + info.Version + " | 大小=" + FileLog.SizeText(new FileInfo(final).Length) + " | 文件=" + final);
            return final;
        }
        catch (Exception ex)
        {
            LastError = ex.Message;
            FileLog.ErrorLog("升级包下载", ex, "版本=" + (info?.Version ?? ""));
            return null;
        }
    }

    /* ---------------- 留底记录 ---------------- */

    /// <summary>上次静默下载好的升级包（没有 / 记录坏了 / 文件被删 → null）。</summary>
    public static UpdateInfo? PendingUpdate()
    {
        try
        {
            var p = MetaPath;
            if (!File.Exists(p)) return null;
            using var doc = JsonDocument.Parse(File.ReadAllText(p));
            var root = doc.RootElement;
            var info = new UpdateInfo
            {
                Version      = JStr(root, "version"),
                Notes        = JStr(root, "notes"),
                Size         = root.TryGetProperty("size", out var sz) && sz.ValueKind == JsonValueKind.Number ? sz.GetInt64() : 0,
                Sha256       = JStr(root, "sha256"),
                Filename     = JStr(root, "filename"),
                FilePath     = JStr(root, "file"),
                DownloadedAt = JStr(root, "downloaded_at"),
            };
            if (info.Version.Length == 0 || info.FilePath.Length == 0 || !File.Exists(info.FilePath))
            {
                TryDelete(p);
                return null;
            }
            return info;
        }
        catch { return null; }
    }

    /// <summary>删掉留底记录（升级完成后 / 包已作废）。</summary>
    public static void ClearPending()
    {
        try
        {
            var info = PendingUpdate();
            if (info != null) TryDelete(info.FilePath);
            TryDelete(MetaPath);
        }
        catch { }
    }

    /// <summary>已经装上了的旧留底（版本 ≤ 当前）静默清掉。</summary>
    public static void CleanupStale()
    {
        var pend = PendingUpdate();
        if (pend != null && CompareVersion(pend.Version, LoginConfig.ClientVersion) <= 0)
            ClearPending();
    }

    /* ---------------- 安装并自动拉起（v1.7.4） ---------------- */

    /// <summary>
    /// 静默安装。返回 true = 安装程序已接管，调用方必须立刻退出本进程。
    ///
    /// 装完谁把收银台拉起来？**安装包自己**（v1.7.4 改）：
    ///   · 安装脚本的 [Run] 段原来带 <c>skipifsilent</c>，静默装完不启动程序；
    ///   · 早先的写法是客户端生成一个临时 .cmd 中转（等 → 装 → 再 start 程序），
    ///     实际很脆：无控制台的环境里 timeout / start /wait 都可能卡住，程序就再也起不来了；
    ///   · 现在直接去掉 skipifsilent，让 Inno 装完自己启动程序，客户端只管"起安装包 + 退出"。
    /// 装完后本机版本号已经变大，下次启动 CleanupStale 会清掉留底，不会反复提示。
    /// </summary>
    public static bool InstallAndRestart(UpdateInfo info)
    {
        try
        {
            if (info == null || string.IsNullOrWhiteSpace(info.FilePath) || !File.Exists(info.FilePath))
            {
                LastError = "安装包不存在，无法自动安装";
                return false;
            }

            Process.Start(new ProcessStartInfo
            {
                FileName = info.FilePath,
                // /SILENT 有进度条没按钮；/FORCECLOSEAPPLICATIONS 兜住"文件被占用"
                Arguments = "/SILENT /NORESTART /FORCECLOSEAPPLICATIONS",
                UseShellExecute = true,   // 走用户桌面上下文：安装包自己的进度窗才能正常显示
            });

            FileLog.Device("开始静默升级", "版本=" + info.Version + " | 包=" + info.FilePath);
            return true;
        }
        catch (Exception ex)
        {
            LastError = ex.Message;
            FileLog.ErrorLog("启动安装包", ex, "版本=" + (info?.Version ?? ""));
            return false;
        }
    }

    /* ---------------- 版本比较 ---------------- */

    /// <summary>比较 1.0.xx 三段式版本号：a&gt;b 返回 1，a&lt;b 返回 -1，相等 0。解析不了按 0 处理。</summary>
    public static int CompareVersion(string? a, string? b)
    {
        var va = ParseVer(a);
        var vb = ParseVer(b);
        for (var i = 0; i < 3; i++)
        {
            if (va[i] != vb[i]) return va[i] > vb[i] ? 1 : -1;
        }
        return 0;
    }

    private static int[] ParseVer(string? v)
    {
        var r = new int[3];
        if (string.IsNullOrWhiteSpace(v)) return r;
        var parts = v.Trim().TrimStart('v', 'V').Split('.');
        for (var i = 0; i < 3 && i < parts.Length; i++)
        {
            _ = int.TryParse(parts[i].Trim(), out r[i]);
        }
        return r;
    }

    /* ---------------- 杂项 ---------------- */

    private static async Task<string> Sha256Async(string file)
    {
        await using var fs = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.Read,
            1024 * 1024, FileOptions.Asynchronous | FileOptions.SequentialScan);
        using var sha = SHA256.Create();
        var hash = await sha.ComputeHashAsync(fs);
        return Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static void TryDelete(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }

    private static void WritePending(UpdateInfo info)
    {
        try
        {
            var obj = new
            {
                version = info.Version,
                notes = info.Notes,
                size = info.Size,
                sha256 = info.Sha256,
                filename = info.Filename,
                file = info.FilePath,
                downloaded_at = info.DownloadedAt,
            };
            File.WriteAllText(MetaPath, JsonSerializer.Serialize(obj, new JsonSerializerOptions
            {
                WriteIndented = true,
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
            }));
        }
        catch { /* 存不下记录 = 下次重新下载，无害 */ }
    }

    private static string JStr(JsonElement e, string name)
        => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
}

/// <summary>一个可升级的版本（检测接口的出参，或本机留底的待升级包）。</summary>
public class UpdateInfo
{
    public string Version { get; set; } = "";
    public bool HasUpdate { get; set; }
    public long Size { get; set; }
    public string Sha256 { get; set; } = "";
    public string Notes { get; set; } = "";
    public string Filename { get; set; } = "";
    public bool HasFile { get; set; }
    /// <summary>后台登记的「安装包直链」：包放在自己服务器/对象存储上时走它，服务器不中转流量。空=走后台中转下载。</summary>
    public string PkgUrl { get; set; } = "";

    /// <summary>直链能不能用（必须是完整 http/https 地址，后台没填或填错就当没有）。</summary>
    public bool HasPkgUrl
    {
        get
        {
            var u = (PkgUrl ?? "").Trim();
            return u.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
                || u.StartsWith("https://", StringComparison.OrdinalIgnoreCase);
        }
    }

    public string DiskUrl { get; set; } = "";
    public string DiskPwd { get; set; } = "";
    public string FilePath { get; set; } = "";
    public string DownloadedAt { get; set; } = "";

    public string SizeText => Size > 0 ? (Size / 1048576.0).ToString("0.0") + " MB" : "";
}
