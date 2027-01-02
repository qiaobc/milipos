using System;
using System.IO;
using System.Windows;
using Microsoft.Data.Sqlite;

namespace MiLiCashier.Data;

/// <summary>
/// 配置基线（v1.0.09）—— 收款记录只认「这台机配置正确之后」产生的收款。
///
/// 起因（需求方反馈）：「收款记录里还有历史记录，也不对，应该只有配置正确以后的才对。」
///   装机调试那几天，后台还没激活、门店还没绑、支付参数还是测试凭证，
///   期间随手收的每一笔都落进了本机 PaymentRecords，跟真账混在一起 ——
///   于是收款记录一打开就看到一堆不是真生意的数据，对账数字自然全不对。
///
/// 做法：给这台机记一个「配置基线」cfg_since（存本机 SQLite 的 Meta 表）：
///   · 程序发现配置齐全（后台地址 + 已激活 + 门店已绑）的那一刻 = 基线时刻；
///   · 换了门店（ShopCode 变了）等于重新配过一次 → 基线跟着推进，上一家店的账不该出现在这台机；
///   · 基线之前的收款 = 配置没调好时期的脏数据，收银员确认后一次清干净
///     （连带它们的小票明细 SaleItems、待补传队列 UploadQueue）；
///   · 动刀前先整库备份，真清错了还能还原；
///   · 收款记录列表本身也按基线过滤 —— 就算保留没删，界面上也不会再混进来。
///
/// 之后每一笔收款都晚于基线，账就是干净的。
/// 任何一步出错都吞掉：清理是"锦上添霜"，绝不能因为清数据把收银台挡在门外。
/// </summary>
public static class ConfigBaseline
{
    private const string KeySince = "cfg_since";        // 配置基线时刻
    private const string KeyShop  = "cfg_shop";         // 建立基线时绑定的门店编码（换店要重设）
    private const string KeySkip  = "cfg_purge_skip";   // 收银员对这个基线选了「保留」→ 别再问

    /// <summary>基线下方的那批历史脏数据。</summary>
    public sealed class Stale
    {
        public int Count;              // 收款记录笔数
        public decimal Amount;         // 合计金额
        public string First = "";      // 最早一笔时间
        public string Last = "";       // 最晚一笔时间
        public int Upload;             // 待补传队列里同样早于基线的订单数
        public int Held;               // 同样早于基线的挂单张数（v93：调试期挂下的单）
        public int Logs;               // 同样早于基线的收银操作日志条数（v94）
    }

    // ==================================================================
    //  判据与基线
    // ==================================================================

    /// <summary>
    /// 配置是否已经调正确：连着后台 + 已激活（有令牌/密钥）+ 门店已绑定。
    /// 「仅本机使用」不算 —— 那种状态下流水本来就无处可归。
    /// </summary>
    public static bool IsReady()
    {
        var b = AppConfig.Backend;
        if (b.Offline) return false;
        if (string.IsNullOrWhiteSpace(b.Url)) return false;
        if (string.IsNullOrWhiteSpace(b.Token) && string.IsNullOrWhiteSpace(b.ApiKey)) return false;
        if (string.IsNullOrWhiteSpace(b.ShopCode)) return false;   // 没绑店 = 流水不属于任何门店
        return true;
    }

    private static bool IsStamp(string s) => s.Length == 19 || s.Length == 16;

    /// <summary>当前基线（没建过 / 配置还没齐 = 空串，此时收款记录原样全显示）。</summary>
    public static string SinceIso()
    {
        var s = AppDb.MetaGet(KeySince, "");
        return IsStamp(s) ? s : "";
    }

    /// <summary>
    /// 确认基线存在：配置齐全且没建过基线 / 门店换过 → 基线推进到此刻并返回。
    /// 配置还没齐就返回空（什么都不该动）。
    /// </summary>
    public static string EnsureSince()
    {
        if (!IsReady()) return "";

        var code  = AppConfig.Backend.ShopCode.Trim();
        var since = AppDb.MetaGet(KeySince, "");
        var shop  = AppDb.MetaGet(KeyShop, "");
        if (IsStamp(since) && shop == code) return since;   // 已经在这个配置下跑着了

        // 第一次达到「配置齐全」，或门店换了一家 → 基线重设到此刻
        var now = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
        AppDb.MetaSet(KeySince, now);
        AppDb.MetaSet(KeyShop, code);
        AppDb.MetaSet(KeySkip, "");      // 换了基线，下次还得问一次
        return now;
    }

    // ==================================================================
    //  基线下的历史数据统计 / 清理
    // ==================================================================

    /// <summary>统计基线之前还留着多少脏数据（给收银员看的数字）。</summary>
    public static Stale StaleStats(string since)
    {
        var st = new Stale();
        if (since.Length == 0) return st;
        try
        {
            using var conn = AppDb.Open();
            conn.Open();

            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = "SELECT COUNT(*), COALESCE(SUM(Amount),0), COALESCE(MIN(CreatedAt),''), COALESCE(MAX(CreatedAt),'') FROM PaymentRecords WHERE CreatedAt < @s";
                cmd.Parameters.AddWithValue("@s", since);
                using var r = cmd.ExecuteReader();
                if (r.Read())
                {
                    st.Count  = r.GetInt32(0);
                    st.Amount = (decimal)r.GetDouble(1);
                    st.First  = r.GetString(2);
                    st.Last   = r.GetString(3);
                }
            }

            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = "SELECT COUNT(*) FROM UploadQueue WHERE CreatedAt < @s";
                cmd.Parameters.AddWithValue("@s", since);
                st.Upload = Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
            }
        }
        catch { /* 读不出来就当没有，不挡着开工 */ }
        return st;
    }

    /// <summary>
    /// 清掉基线之前的一切历史：收款记录 + 小票明细 + 待补传队列。
    /// 先整库备份再删（备份路径从 <paramref name="backupPath"/> 带回来）。
    /// 返回删掉的收款记录笔数。
    /// </summary>
    public static int Purge(string since, out string backupPath)
    {
        backupPath = "";
        if (since.Length == 0) return 0;
        try
        {
            backupPath = Backup();
            using var conn = AppDb.Open();
            conn.Open();
            using var tx = conn.BeginTransaction();

            int n = 0;
            Exec(conn, tx, "DELETE FROM PaymentRecords WHERE CreatedAt < @s", since, ref n);
            Exec(conn, tx, "DELETE FROM SaleItems WHERE CreatedAt < @s", since);
            Exec(conn, tx, "DELETE FROM UploadQueue WHERE CreatedAt < @s", since);
            // v93：挂单同样是"没调好配置时试出来的"，一起清（它本来就不算账，删掉无损失）
            Exec(conn, tx, "DELETE FROM HeldOrders WHERE CreatedAt < @s", since);
            // v94：操作日志也按 LogAt 清——清干净才叫"只有配置正确以后的账"
            Exec(conn, tx, "DELETE FROM CashierLogs WHERE LogAt < @s", since);

            tx.Commit();
            return n;
        }
        catch { return 0; }
    }

    private static void Exec(SqliteConnection conn, SqliteTransaction tx, string sql, string since)
    {
        int dummy = 0;
        Exec(conn, tx, sql, since, ref dummy);
    }

    private static void Exec(SqliteConnection conn, SqliteTransaction tx, string sql, string since, ref int affected)
    {
        try
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = sql;
            cmd.Parameters.AddWithValue("@s", since);
            affected = cmd.ExecuteNonQuery();
        }
        catch { affected = 0; }
    }

    /// <summary>
    /// 整库备份（文件名带时刻，不会互相覆盖）。
    /// 返回备份文件路径，写不出来返回空串。
    /// </summary>
    public static string Backup()
    {
        try
        {
            var src = AppDb.DatabasePath;
            if (string.IsNullOrEmpty(src) || !File.Exists(src)) return "";
            var dst = src + ".bak-" + DateTime.Now.ToString("yyyyMMddHHmmss");
            File.Copy(src, dst, true);
            return dst;
        }
        catch { return ""; }
    }

    // ==================================================================
    //  登录后的一次性征管
    // ==================================================================

    /// <summary>
    /// 登录成功后调一次：配置刚调好时，问一句要不要把基线前的历史收款记录清掉。
    ///
    /// · 同一条基线只问一次：收银员点了「否」就记 KeySkip，不再打扰；
    /// · 换门店 → 基线推进 → KeySkip 清空 → 会重新问（上一家店的账本来就该清）；
    /// · 全程包在 try 里：清理是锦上添花，出错绝不能把收银台挡在门外。
    /// </summary>
    /// <param name="force">true = 忽略「这次不再提示」的标记，照样问（收银台「清理历史数据」按钮走这条）。</param>
    public static void EnforceOnce(Window? owner, bool force = false)
    {
        try
        {
            var since = EnsureSince();
            if (since.Length == 0) return;

            var st = StaleStats(since);
            if (st.Count == 0 && st.Upload == 0)
            {
                // 已经在 entry 上点过才发现没东西可清，别让收银员白点一次
                if (force && owner != null)
                    MessageBox.Show(owner, "本机没有配置生效之前的历史收款记录，账是干净的。",
                        "清理历史收款记录", MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }
            if (!force && AppDb.MetaGet(KeySkip, "") == since) return;

            var b = AppConfig.Backend;
            var shop = b.ShopName.Trim().Length > 0 ? b.ShopName.Trim() : b.ShopCode.Trim();

            var body = $"这台收银台的配置已生效（门店：{shop}，生效时间：{since}）。\n\n"
                     + $"在那之前本机还留着 {st.Count} 笔收款记录";
            if (st.Count > 0 && st.First.Length > 0)
                body += $"（{st.First} ~ {st.Last}，合计 {st.Amount:0.00} 元）";
            body += "，多半是配置还没调好时收的测试单。\n";
            if (st.Upload > 0)
                body += $"其中 {st.Upload} 笔还排在待上传队列里，联网后会被补传到后台。\n";
            if (st.Held > 0)
                body += $"另外还有 {st.Held} 张调试期挂下的挂单会被一并清掉（挂单没收过钱，删掉不丢账）。\n";
            if (st.Logs > 0)
                body += $"以及 {st.Logs} 条调试期的收银操作日志（改价/删行等记录，只是留痕数据）。\n";
            body += "\n要清掉这些历史记录吗？\n\n"
                  + "· 是：只留下配置生效之后的收款记录（清理前自动备份本机数据库）\n"
                  + "· 否：留在库里备查，收款记录里不显示，这次不再提示";

            var ans = MessageBox.Show(owner, body, "清理历史收款记录",
                MessageBoxButton.YesNo, MessageBoxImage.Question);
            if (ans != MessageBoxResult.Yes)
            {
                AppDb.MetaSet(KeySkip, since);
                return;
            }

            var n = Purge(since, out var bak);
            var tail = bak.Length > 0 ? $"清理前的本机数据库已备份到：\n{bak}" : "（没能写出备份文件，请留意）";
            MessageBox.Show(owner,
                $"已清理 {n} 笔历史收款记录" + (st.Upload > 0 ? $"，{st.Upload} 条待上传订单一并丢弃" : "") + "。\n\n" + tail,
                "清理完成", MessageBoxButton.OK, MessageBoxImage.Information);
        }
        catch { }
    }
}
