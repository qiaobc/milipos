using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

namespace MiLiCashier.Data;

/// <summary>
/// 小票号（同时是上报后台的销售单号）：**纯数字 21 位**
///   日期时间 14 位 + 设备号 3 位 + 流水 4 位
///   例：2026 12 17 11 58 02 + 888 + 1234
///
/// 为什么不用 MT 前缀：需求方要求单号能直接念、能核，带字母既难念也容易被收银员抄错；
/// 流水按「天」自增并落本地文件，断网 / 重启 / 重装（数据目录保留）都不会回退重号。
/// </summary>
public static class TicketNo
{
    private static readonly string DataDir = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MiLiCashier");

    private static readonly string SeqFile = Path.Combine(DataDir, "ticket_seq.txt");
    private static readonly object Gate = new object();
    private static string _dev3 = "";

    /// <summary>
    /// 设备号 3 位：同一台机器永远是同一个号（按机器名散列），
    /// 多台收银机拼出来的单号不会挤在一起。
    /// </summary>
    public static string Device3
    {
        get
        {
            if (_dev3.Length == 3) return _dev3;
            var name = "";
            try { name = Environment.MachineName; } catch { /* 取不到就用兜底 */ }
            if (name.Length == 0) name = "POS";
            try
            {
                using var md5 = MD5.Create();
                var h = md5.ComputeHash(Encoding.UTF8.GetBytes(name));
                _dev3 = (BitConverter.ToUInt32(h, 0) % 1000).ToString("000");
            }
            catch { _dev3 = "888"; }
            return _dev3;
        }
    }

    /// <summary>生成一张小票的单号（21 位纯数字）。</summary>
    public static string Next()
    {
        var now = DateTime.Now;
        var ts = now.ToString("yyyyMMddHHmmss");
        var day = now.ToString("yyyyMMdd");
        int seq;
        lock (Gate) { seq = NextSeq(day); }
        return ts + Device3 + seq.ToString("0000");
    }

    private static int NextSeq(string day)
    {
        try
        {
            Directory.CreateDirectory(DataDir);
            var lastDay = "";
            var last = 0;
            if (File.Exists(SeqFile))
            {
                // 文件格式：20261217,12  —— 换天自动从 1 重新开始
                var parts = File.ReadAllText(SeqFile).Trim().Split(',');
                if (parts.Length == 2 && int.TryParse(parts[1], out var n)) { lastDay = parts[0]; last = n; }
            }
            var seq = (lastDay == day ? last : 0) + 1;
            File.WriteAllText(SeqFile, day + "," + seq);
            return seq;
        }
        catch
        {
            // 文件写不了（权限/只读盘）：退化成 4 位随机，绝不因为一个流水号卡住收款
            return (int)(DateTime.Now.Ticks % 9000) + 1000;
        }
    }
}
