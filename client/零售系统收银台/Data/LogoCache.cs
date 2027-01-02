using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;

namespace MiLiCashier.Data;

/// <summary>
/// 票头品牌图（logo 块）的本地缓存。
///
/// 为什么单独缓存一份、而不是打印时现下：
///   打印跑在后台线程上，收银员站在那儿等纸。**打印线程绝不联网** —— 网慢一点就是
///   「收完钱一分钟不出票」，比没图糟糕得多。所以图在同步小票模板时顺手下好，
///   打印时只读本地文件；下载失败 / 不是图片 → 返回空，票面自动退回印品牌名，绝不空白。
/// </summary>
public static class LogoCache
{
    private static readonly Dictionary<string, string> Map = new(StringComparer.OrdinalIgnoreCase);

    private static string Dir()
    {
        var d = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "MiLiCashier", "logo");
        Directory.CreateDirectory(d);
        return d;
    }

    /// <summary>按地址算一个稳定的文件名（同一张图换机器也同一个名，便于排查）。</summary>
    private static string PathOf(string url)
    {
        var hash = SHA1.HashData(Encoding.UTF8.GetBytes(url ?? ""));
        return Path.Combine(Dir(), Convert.ToHexString(hash).ToLowerInvariant() + ".img");
    }

    /// <summary>本机缓存路径；没有缓存返回空串（调用方退回印品牌名）。</summary>
    public static string Local(string url)
    {
        if (string.IsNullOrWhiteSpace(url)) return "";
        if (Map.TryGetValue(url, out var hit)) return hit;
        try
        {
            var p = PathOf(url);
            if (File.Exists(p) && new FileInfo(p).Length > 64) { Map[url] = p; return p; }
        }
        catch { /* 缓存目录不可写就当没有图 */ }
        return "";
    }

    /// <summary>同步下载一份（只在同步模板的后台线程里调）。返回本地路径或空串。</summary>
    public static string Prefetch(string url)
    {
        var local = Local(url);
        if (local.Length > 0) return local;
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(8) };
            var bytes = http.GetByteArrayAsync(Absolute(url)).GetAwaiter().GetResult();
            if (bytes == null || bytes.Length < 64) return "";
            var p = PathOf(url);
            File.WriteAllBytes(p, bytes);
            Map[url] = p;
            return p;
        }
        catch { return ""; }
    }

    /// <summary>
    /// 相对地址补成后台绝对地址（img/x.png → 后台域名 + 路径）。
    /// ⚠️ 这里**不能**用 BackendAuth.Api()：那个会补 /api/ 前缀，图片是静态资源，补了必然 404。
    /// </summary>
    public static string Absolute(string url)
    {
        url = (url ?? "").Trim();
        if (url.StartsWith("http://", StringComparison.OrdinalIgnoreCase)
            || url.StartsWith("https://", StringComparison.OrdinalIgnoreCase)) return url;
        try
        {
            var root = BackendAuth.BaseUrl;
            if (root.Length == 0) return url;
            return root + "/" + url.TrimStart('/');
        }
        catch { return url; }
    }
}
