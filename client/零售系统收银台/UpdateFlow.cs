using System;
using System.Threading;
using System.Threading.Tasks;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 收银台启动时的升级流程（v1.7.4，需求方口径：每次打开检测到升级版就提示是否升级，可设置不再提示）。
///
/// 优先级：
///   1. 本机已经下好的升级包（上次静默下载 / 上次没装）→ 比本机版本高就处理；
///   2. 没有本地包 → 用启动时后台发起的检测结果（<see cref="StartCheck"/>），有新版就提示；
/// 处理方式：
///   · 普通模式 → 弹 <see cref="UpdateDialog"/> 让操作员选（立即升级 / 暂不 / 忽略此版本）；
///   · 勾过「以后自动升级」→ 不弹窗，直接下载装好并自动重新打开（<see cref="AutoUpdateWindow"/> 显示进度）。
///
/// ★ 升级永远不能挡住收银：检测有超时，任何异常都当没有新版本处理，登录页照常起来。
/// </summary>
public static class UpdateFlow
{
    /// <summary>
    /// 启动时先发一次检测（不等待、不阻塞）。建议在闪屏之前调用，闪屏那几秒正好把网络请求跑完。
    /// </summary>
    public static Task<UpdateInfo?> StartCheck()
    {
        try
        {
            var cts = new CancellationTokenSource(TimeSpan.FromSeconds(12));
            return UpdateService.CheckAsync(cts.Token);
        }
        catch
        {
            return Task.FromResult<UpdateInfo?>(null);
        }
    }

    /// <summary>
    /// 走一遍升级判断。返回 true = 安装程序已接管，调用方必须 Shutdown 本进程。
    /// </summary>
    /// <param name="precheck">StartCheck() 起的后台任务；可为 null（那就现场同步查一次）。</param>
    public static bool OnStartup(Task<UpdateInfo?>? precheck = null)
    {
        try
        {
            UpdateService.CleanupStale();

            // 1) 本地已下好的包
            var pend = UpdateService.PendingUpdate();
            if (pend != null && UpdateService.CompareVersion(pend.Version, LoginConfig.ClientVersion) <= 0)
                pend = null;   // 版本已经不旧了（就是刚装完），不提示

            if (pend != null)
            {
                if (IsIgnored(pend.Version))
                {
                    UpdateService.ClearPending();
                    return false;
                }
                return Handle(pend);
            }

            // 2) 本地没有包：拿启动时的检测结果（还没回来就再等一会儿，总共不超过 4 秒）
            UpdateInfo? info = null;
            if (precheck != null)
            {
                try
                {
                    if (precheck.Wait(TimeSpan.FromSeconds(4))) info = precheck.Result;
                }
                catch { /* 检测失败 = 没新版本，不影响开机 */ }
            }

            if (info == null || !info.HasFile) return false;
            if (!info.HasUpdate || UpdateService.CompareVersion(info.Version, LoginConfig.ClientVersion) <= 0) return false;
            if (IsIgnored(info.Version)) return false;
            if (!info.HasPkgUrl && string.IsNullOrWhiteSpace(info.Filename)) return false;
            return Handle(info);
        }
        catch (Exception ex)
        {
            FileLog.ErrorLog("启动升级检查", ex);
            return false;
        }
    }

    private static bool Handle(UpdateInfo info)
    {
        var auto = (AppConfig.Update ?? new UpdatePref()).AutoUpdate;

        if (!auto)
        {
            var dlg = new UpdateDialog(info);
            dlg.ShowDialog();
            return dlg.QuitForUpdate;
        }

        // 勾过「以后自动升级」：不弹询问窗，直接把包装上并重新打开
        if (!string.IsNullOrWhiteSpace(info.FilePath) && System.IO.File.Exists(info.FilePath))
            return UpdateService.InstallAndRestart(info);

        return AutoInstall(info);
    }

    /// <summary>自动模式：包还没下好 → 进度小窗里下载，下完静默安装。</summary>
    private static bool AutoInstall(UpdateInfo info)
    {
        var win = new AutoUpdateWindow(info.Version);
        var installed = false;

        win.Loaded += async (_, _) =>
        {
            try
            {
                win.SetProgress(0, "正在下载 " + info.Version + " 安装包…");
                var progress = new Progress<double>(p => win.SetProgress(p, "正在下载 " + info.Version + " 安装包…"));

                var path = await UpdateService.DownloadAsync(info, progress);
                if (string.IsNullOrWhiteSpace(path))
                {
                    win.Fail("下载失败：" + (UpdateService.LastError.Length > 0 ? UpdateService.LastError : "网络不通"));
                    return;
                }

                info.FilePath = path;
                win.SetProgress(1, "下载完成，正在安装…");
                await Task.Delay(300);

                if (UpdateService.InstallAndRestart(info))
                {
                    installed = true;
                    win.Close();
                }
                else
                {
                    win.Fail("启动安装程序失败：" + UpdateService.LastError);
                }
            }
            catch (Exception ex)
            {
                FileLog.ErrorLog("自动升级", ex, "版本=" + info.Version);
                win.Fail("升级失败：" + ex.Message);
            }
        };

        win.ShowDialog();
        return installed;
    }

    private static bool IsIgnored(string version)
    {
        var ig = (AppConfig.Update?.IgnoreVersion ?? "").Trim();
        return ig.Length > 0 && string.Equals(ig, (version ?? "").Trim(), StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// 自检用（--updplan=&lt;目录&gt;）：把「启动时会怎么处理」写成文字，不弹窗、不下载、不安装。
    /// 目的是让升级判断这条路在没有图形界面的机器上也能验：查后台、比版本、看自动升级开关、看忽略版本。
    /// </summary>
    public static async Task<string> DescribeAsync()
    {
        var sb = new System.Text.StringBuilder();
        var pref = AppConfig.Update ?? new UpdatePref();
        UpdateService.CleanupStale();

        sb.AppendLine("本机版本     = " + LoginConfig.ClientVersion);
        sb.AppendLine("AutoUpdate   = " + pref.AutoUpdate);
        sb.AppendLine("IgnoreVersion= " + (pref.IgnoreVersion.Length == 0 ? "(空)" : pref.IgnoreVersion));

        var pend = UpdateService.PendingUpdate();
        sb.AppendLine("本地已下载包 = " + (pend == null ? "(无)" : pend.Version + " | " + pend.FilePath));

        UpdateInfo? info = null;
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(8));
            info = await UpdateService.CheckAsync(cts.Token);
        }
        catch { }

        sb.AppendLine("后台最新     = " + (info == null
            ? "(查询失败：" + UpdateService.LastError + ")"
            : info.Version + " | has_file=" + info.HasFile + " | size=" + info.Size + " | " + info.Filename));

        // 结论（与 OnStartup 同一套判断，只写成文字）
        string action;
        var cand = pend;
        if (cand != null && UpdateService.CompareVersion(cand.Version, LoginConfig.ClientVersion) <= 0) cand = null;
        if (cand == null && info != null && info.HasUpdate && info.HasFile
            && UpdateService.CompareVersion(info.Version, LoginConfig.ClientVersion) > 0) cand = info;

        if (cand == null)
            action = "无更新：直接进登录页";
        else if (IsIgnored(cand.Version))
            action = "已忽略版本 " + cand.Version + "：不提示（并清掉本地留底）";
        else if (pref.AutoUpdate)
            action = "自动升级：" + (cand.FilePath.Length > 0 && System.IO.File.Exists(cand.FilePath)
                ? "本地已有包，直接静默安装并重新打开"
                : "先下载再装（显示自动升级进度窗），装完重新打开");
        else
            action = "弹升级提示（立即升级 / 暂不升级 / 忽略此版本，可勾「以后自动升级，不再询问」）";

        sb.AppendLine("启动动作     = " + action);
        return sb.ToString();
    }

    /// <summary>
    /// 自检用（--upddl=&lt;目录&gt;）：真的把安装包下下来并核对大小 + sha256 + 留底记录，**不安装**。
    /// 升不了级的机器最怕"下了一半当成功"，所以这条路必须能单独验。
    /// </summary>
    public static async Task<string> DownloadSelfTestAsync()
    {
        var sb = new System.Text.StringBuilder();
        try { UpdateService.CleanupStale(); } catch { }

        UpdateInfo? info = null;
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(20));
            info = await UpdateService.CheckAsync(cts.Token);
        }
        catch { }

        if (info == null) { sb.AppendLine("检测失败：" + UpdateService.LastError); return sb.ToString(); }
        sb.AppendLine("后台最新=" + info.Version + " | has_update=" + info.HasUpdate + " | has_file=" + info.HasFile + " | size=" + info.Size);
        if (!info.HasUpdate || !info.HasFile) { sb.AppendLine("无新版或服务器无安装包，不用下载"); return sb.ToString(); }

        var sw = System.Diagnostics.Stopwatch.StartNew();
        var path = await UpdateService.DownloadAsync(info);
        sw.Stop();
        sb.AppendLine("下载耗时=" + sw.Elapsed.TotalSeconds.ToString("0.0") + " 秒");

        if (string.IsNullOrWhiteSpace(path))
        {
            sb.AppendLine("下载失败：" + UpdateService.LastError);
            return sb.ToString();
        }

        var len = new System.IO.FileInfo(path).Length;
        sb.AppendLine("文件=" + path);
        sb.AppendLine("字节=" + len + " / 期望 " + info.Size + " → " + (len == info.Size ? "一致" : "不一致"));

        string sha = "";
        try
        {
            using var fs = System.IO.File.OpenRead(path);
            sha = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(fs)).ToLowerInvariant();
        }
        catch (Exception ex) { sb.AppendLine("算 sha256 失败：" + ex.Message); }
        sb.AppendLine("sha256=" + sha);
        sb.AppendLine("sha256 与后台一致=" + (sha.Length > 0 && string.Equals(sha, info.Sha256, StringComparison.OrdinalIgnoreCase)));

        var pend = UpdateService.PendingUpdate();
        sb.AppendLine("留底记录=" + (pend == null ? "(无)" : pend.Version + " | " + pend.FilePath + " | " + pend.DownloadedAt));
        return sb.ToString();
    }
}
