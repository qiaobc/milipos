using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;

namespace MiLiCashier.Data;

/// <summary>
/// 收银日志上传（v94）：把本机 CashierLogs 里没传上去的日志批量推给后台 api/log.php。
///
/// 与订单上报（<see cref="OrderUploader"/>）是同一套路子，分开放是因为两件事的失败处理不一样：
///   · 订单传不上去 → 后台没这笔账，必须尽快重试；
///   · 日志传不上去 → 只是后台少一份记录，本机底账还在，可以慢慢补。
/// 所以这里批量更大（一次 200 条）、频率更低（90 秒一轮），不去跟订单抢带宽。
///
/// 幂等由后台的 log_no 唯一索引保证：补传、重试都不会写重。
/// </summary>
public static class LogUploader
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };

    /// <summary>主动提交日志包用的（几 MB 的文件，15 秒不够）。</summary>
    private static readonly HttpClient HttpBig = new() { Timeout = TimeSpan.FromMinutes(3) };

    private static Timer? _timer;
    private static int _busy;   // 0=空闲 1=正在传

    /// <summary>
    /// 上次上传结果（诊断页/日志窗显示用）。
    /// ⚠️ 必须给初值：元组的 string 默认是 <c>null</c>，而调用方（设置页 / 诊断摘要）都写的是
    /// <c>Last.Msg.Length</c> —— 一旦在首次上传之前被读到（刚装好就点「上传日志包」、
    /// 截图模式没起上传器），就是空引用异常：设置页显示"日志目录信息读取失败"、
    /// 诊断摘要从这行起整段截断。给个空串，语义也对（"还没传过"）。
    /// </summary>
    public static (int Ok, int Dup, int Fail, string Msg) Last { get; private set; } = (0, 0, 0, "");

    /// <summary>上次成功上传的时刻。</summary>
    public static DateTime? LastOkAt { get; private set; }

    /// <summary>写日志后顺手打一次（不阻塞收银员）。</summary>
    public static void Kick()
    {
        try { ThreadPool.QueueUserWorkItem(_ => { try { Flush(); } catch { } }); }
        catch { }
    }

    /// <summary>启动：先补一次积压，之后每 90 秒一轮。</summary>
    public static void Start()
    {
        Stop();
        try
        {
            _timer = new Timer(_ => { try { Flush(); } catch { } },
                null, TimeSpan.FromSeconds(8), TimeSpan.FromSeconds(90));
        }
        catch { }
    }

    public static void Stop()
    {
        try { _timer?.Dispose(); } catch { }
        _timer = null;
    }

    /// <summary>待传条数（按当前上传口径：开关打开时只算起始时间之后的）。</summary>
    public static int Pending() => AppDb.LogPendingCount(LogPrefs.UploadFrom);

    /// <summary>已经标记过"开关打开前不补传"的那个起始时间（避免每轮都跑一次 UPDATE）。</summary>
    private static string _skippedFrom = "";

    /// <summary>
    /// 把待传日志推给后台（一次最多 200 条）。
    /// 失败的一条都不丢：留在本机队列里等下一轮（Tries 会累加，日志窗看得到失败原因）。
    ///
    /// v96 起有两道闸：
    ///   ① **上传开关**（设置里）关着就直接不发 —— 日志只写本机；
    ///   ② 开关打开时，只发"开启时刻之后"的日志；之前的标成"仅本机留存"，不补传。
    /// </summary>
    public static (int Ok, int Dup, int Fail, string Msg) Flush()
    {
        if (!LogPrefs.UploadEnabled) return Record(0, 0, 0, "日志上传已关闭（日志只存本机）", false);
        if (!BackendAuth.Configured) return Record(0, 0, 0, "后台地址或设备令牌没配，日志先存本机", false);
        if (Interlocked.CompareExchange(ref _busy, 1, 0) != 0) return (0, 0, 0, "上一轮还没结束");

        try
        {
            // 开关打开前的积压：标一次"仅本机留存"（不删、不传），之后不再重复处理
            var since = LogPrefs.UploadFrom;
            if (since.Length > 0 && since != _skippedFrom)
            {
                var skipped = AppDb.LogMarkLocalOnlyBefore(since);
                _skippedFrom = since;
                if (skipped > 0)
                    FileLog.UploadLog("上传开关打开前的 " + skipped + " 条日志标记为「仅本机留存」，不再补传");
            }

            var batch = AppDb.LogPendingPeek(200, since);
            if (batch.Count == 0) return (0, 0, 0, "");

            var sb = new StringBuilder("{\"action\":\"batch\",\"logs\":[");
            for (int i = 0; i < batch.Count; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append(batch[i].Value);
            }
            sb.Append("]}");

            var url = BackendAuth.Api("log.php");
            using var req = new HttpRequestMessage(HttpMethod.Post, url);
            BackendAuth.Apply(req);
            req.Content = new StringContent(sb.ToString(), Encoding.UTF8, "application/json");

            string body;
            try
            {
                using var resp = Http.Send(req);
                body = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            }
            catch (Exception ex)
            {
                foreach (var kv in batch) AppDb.LogMarkFail(kv.Key, "连不上后台：" + ex.Message);
                return Record(0, 0, batch.Count, "连不上后台：" + ex.Message);
            }

            Dictionary<string, JsonElement>? res = null;
            try { res = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(body); }
            catch { }

            if (res == null || !res.TryGetValue("ok", out var okEl) || okEl.ValueKind != JsonValueKind.True)
            {
                var em = res != null && res.TryGetValue("msg", out var mEl) && mEl.ValueKind == JsonValueKind.String
                    ? mEl.GetString() ?? "后台拒绝了这批日志"
                    : "后台返回异常：" + Truncate(body, 120);
                foreach (var kv in batch) AppDb.LogMarkFail(kv.Key, em);
                return Record(0, 0, batch.Count, em);
            }

            int ok = res.TryGetValue("created", out var cEl) && cEl.TryGetInt32(out var c) ? c : 0;
            int dup = res.TryGetValue("dup", out var dEl) && dEl.TryGetInt32(out var d) ? d : 0;

            var failedNos = new HashSet<string>(StringComparer.Ordinal);
            if (res.TryGetValue("failed", out var fEl) && fEl.ValueKind == JsonValueKind.Array)
            {
                foreach (var f in fEl.EnumerateArray())
                {
                    var no = f.TryGetProperty("log_no", out var nEl) && nEl.ValueKind == JsonValueKind.String ? nEl.GetString() ?? "" : "";
                    var msg = f.TryGetProperty("msg", out var smEl) && smEl.ValueKind == JsonValueKind.String ? smEl.GetString() ?? "" : "";
                    if (no.Length > 0)
                    {
                        failedNos.Add(no);
                        AppDb.LogMarkFail(no, msg);
                    }
                }
            }

            foreach (var kv in batch)
            {
                if (!failedNos.Contains(kv.Key)) AppDb.LogMarkDone(kv.Key);
            }

            return Record(ok, dup, failedNos.Count, "");
        }
        finally
        {
            Interlocked.Exchange(ref _busy, 0);
        }
    }

    private static (int Ok, int Dup, int Fail, string Msg) Record(int ok, int dup, int fail, string msg, bool write = true)
    {
        Last = (ok, dup, fail, msg);
        if (fail == 0 && msg.Length == 0) LastOkAt = DateTime.Now;

        // v96：真传了东西（成功/重复/失败）才写"上传记录"，空转与"开关关着"不写 ——
        // 否则 90 秒一条，上传日志会被刷得没法看。
        if (write && (ok > 0 || dup > 0 || fail > 0 || msg.Length > 0))
        {
            FileLog.UploadLog("自动上传：新增 " + ok + " 条 / 后台已有 " + dup + " 条 / 失败 " + fail + " 条"
                + (msg.Length > 0 ? "（" + msg + "）" : ""));
        }
        return Last;
    }

    // ==================================================================
    //  v96：主动提交日志包（「日志上传」按钮）
    // ==================================================================

    /// <summary>主动提交的结果（给界面显示）。</summary>
    public sealed class BundleResult
    {
        public bool Ok { get; set; }
        public string Msg { get; set; } = "";
        public long Bytes { get; set; }
        public int Files { get; set; }
        /// <summary>后台登记的包号（技术凭它去后台「系统设置 → 设备日志」里找）。</summary>
        public string FileNo { get; set; } = "";
        /// <summary>本机打好的包（提交失败时还留着，可再发一次）。</summary>
        public string PackPath { get; set; } = "";
    }

    /// <summary>
    /// 「日志上传」—— 主动把本机日志打包提交到服务器（需求方 v96 需求）。
    ///
    /// 什么时候用：机器出毛病、账对不上、怀疑收银员动手脚、技术远程说不清 ——
    /// 让现场的人点一下这个按钮，安装目录 log\ 下的日志（收银 / 设备 / 错误 / 上传记录）
    /// 连同"诊断摘要"打成一个 zip 传到后台，技术不用连机器就能看全过程。
    ///
    /// 与自动上传是两条路：**开关关着也能提交**（这是人工主动送一次），
    /// 所以日志开关只影响"平时的自动上传"，不影响这个按钮能不能用。
    /// </summary>
    public static BundleResult UploadBundle(int days = 0, string note = "")
    {
        var r = new BundleResult();
        try
        {
            FileLog.Device("主动提交日志包", "开始打包（范围：" + (days > 0 ? "最近 " + days + " 天" : "本机全部留存") + "）");

            // ① 开关开着的话，顺手把待传的日志先推完（后台那份和包里的内容对齐）
            try { if (LogPrefs.UploadEnabled) Flush(); } catch { }

            // ② 打包
            var pack = FileLog.Pack(days);
            r.PackPath = pack.Path;
            r.Bytes = pack.Bytes;
            r.Files = pack.Files;
            if (!pack.Ok)
            {
                r.Msg = pack.Msg;
                FileLog.UploadLog("主动提交失败（打包）：" + pack.Msg);
                return r;
            }

            if (!BackendAuth.Configured)
            {
                r.Msg = "这台机的后台地址 / 设备令牌还没配好，日志包已存在本机：" + pack.Path;
                FileLog.UploadLog("主动提交失败：后台未配置，" + pack.Msg);
                return r;
            }

            // ③ 传到后台（multipart；文件名用 ASCII，中文名走字段另传，免得个别服务器乱码）
            var url = BackendAuth.Api("syslog.php?action=upload");
            using var form = new MultipartFormDataContent();
            using (var fs = File.OpenRead(pack.Path))
            {
                var sc = new StreamContent(fs);
                sc.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/zip");
                form.Add(sc, "file", "syslog_" + DateTime.Now.ToString("yyyyMMdd_HHmmss") + ".zip");
                form.Add(new StringContent(OrderUploader.DeviceNo ?? "", Encoding.UTF8), "device_no");
                form.Add(new StringContent(AppConfig.Backend.ShopCode ?? "", Encoding.UTF8), "shop_code");
                form.Add(new StringContent(AppConfig.Backend.ShopName ?? "", Encoding.UTF8), "shop_name");
                form.Add(new StringContent(LoginConfig.ClientVersion ?? "", Encoding.UTF8), "version");
                form.Add(new StringContent((Session.Code ?? "") + " " + (Session.Display ?? ""), Encoding.UTF8), "cashier");
                form.Add(new StringContent(note ?? "", Encoding.UTF8), "note");
                form.Add(new StringContent(LogPrefs.UploadEnabled ? "1" : "0", Encoding.UTF8), "log_enabled");
                form.Add(new StringContent(LogPrefs.UploadFrom ?? "", Encoding.UTF8), "upload_from");
                form.Add(new StringContent(pack.Files.ToString(), Encoding.UTF8), "file_count");

                using var req = new HttpRequestMessage(HttpMethod.Post, url);
                BackendAuth.Apply(req);
                req.Content = form;

                string body;
                try
                {
                    using var resp = HttpBig.Send(req);
                    body = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
                }
                catch (Exception ex)
                {
                    r.Msg = "连不上后台，日志包已存在本机（可再点一次或手工发给技术）：" + ex.Message;
                    FileLog.UploadLog("主动提交失败：连不上后台 - " + ex.Message + "，包=" + pack.Path);
                    return r;
                }

                Dictionary<string, JsonElement>? res = null;
                try { res = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(body); } catch { }

                if (res == null || !res.TryGetValue("ok", out var okEl) || okEl.ValueKind != JsonValueKind.True)
                {
                    var em = res != null && res.TryGetValue("msg", out var mEl) && mEl.ValueKind == JsonValueKind.String
                        ? mEl.GetString() ?? "后台拒绝了日志包"
                        : "后台返回异常：" + Truncate(body, 120);
                    r.Msg = "提交失败：" + em;
                    FileLog.UploadLog("主动提交失败：" + em + "，包=" + pack.Path);
                    return r;
                }

                r.Ok = true;
                r.FileNo = res.TryGetValue("file_no", out var fEl) && fEl.ValueKind == JsonValueKind.String
                    ? fEl.GetString() ?? "" : "";
                r.Msg = "日志已提交到服务器（" + pack.Files + " 个文件，" + FileLog.SizeText(pack.Bytes) + "）"
                        + (r.FileNo.Length > 0 ? "，包号 " + r.FileNo : "");
                FileLog.UploadLog("主动提交成功：" + r.Msg + "，包=" + pack.Path);
                r.Msg += "。技术可在后台「系统设置 → 设备日志」里查看。";
                return r;
            }
        }
        catch (Exception ex)
        {
            FileLog.ErrorLog("主动提交日志包", ex);
            r.Msg = "提交出错：" + ex.Message;
            return r;
        }
    }

    /// <summary>后台日志接口连通性自检（「同步诊断」用）。</summary>
    public static (bool Ok, string Msg) Probe()    {
        try
        {
            var url = BackendAuth.Api("log.php?action=ping");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            var body = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            var res = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(body);
            if (res != null && res.TryGetValue("ok", out var o) && o.ValueKind == JsonValueKind.True)
            {
                var ready = res.TryGetValue("tables", out var t) && t.ValueKind == JsonValueKind.True;
                return (true, ready ? "后台收银日志表已就绪" : "后台还没建收银日志表（到后台点一次「检查并补建表结构」）");
            }
            return (false, "后台返回异常：" + Truncate(body, 120));
        }
        catch (Exception ex)
        {
            return (false, "连不上后台：" + ex.Message);
        }
    }

    private static string Truncate(string s, int n) =>
        string.IsNullOrEmpty(s) ? "" : (s.Length <= n ? s : s.Substring(0, n) + "…");
}
