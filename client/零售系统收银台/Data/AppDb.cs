using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.Data.Sqlite;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>
/// 本地数据库（SQLite，离线优先）。真实金额建议用 INTEGER 存"分"避免浮点误差，
/// demo 这里用 REAL 简化。第一次运行自动建表。
///
/// 关键：数据库固定存放在本机 %LOCALAPPDATA%\MiLiCashier，所有发布版本共用同一份，
/// 不会再因为换发布目录（publish / publish_new）而重建空库、丢失历史与退款所需的原单记录。
/// 首次运行时自动把旧目录里那份"有收款记录"的库迁移过来。
/// </summary>
public static class AppDb
{
    private static readonly string DataDir =
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MiLiCashier");
    private static readonly string DbPath = Path.Combine(DataDir, "mili_cashier.db");
    private static readonly string ConnStr = $"Data Source={DbPath}";

    /// <summary>最近一次「结构升级前自动备份」落地的文件路径（没有则为空）。界面用它提示收银员。</summary>
    public static string LastBackupPath { get; private set; } = "";

    public static void Init()
    {
        Directory.CreateDirectory(DataDir);
        MigrateLegacyIfNeeded();
        BackupBeforeSchemaUpgrade();

        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            CREATE TABLE IF NOT EXISTS Members (
                Id      INTEGER PRIMARY KEY AUTOINCREMENT,
                CardNo  TEXT NOT NULL UNIQUE,
                Name    TEXT,
                Balance REAL NOT NULL DEFAULT 0,
                Points  INTEGER NOT NULL DEFAULT 0
            );";
        cmd.ExecuteNonQuery();

        using var cmd2 = conn.CreateCommand();
        cmd2.CommandText = @"
            CREATE TABLE IF NOT EXISTS PaymentRecords (
                Id            INTEGER PRIMARY KEY AUTOINCREMENT,
                OrderNo       TEXT NOT NULL UNIQUE,
                TransactionId TEXT NOT NULL DEFAULT '',
                Amount        REAL NOT NULL DEFAULT 0,
                Method        TEXT NOT NULL DEFAULT '',
                Channel       TEXT NOT NULL DEFAULT '',
                Status        TEXT NOT NULL DEFAULT '',
                MemberCard    TEXT NOT NULL DEFAULT '',
                MemberName    TEXT NOT NULL DEFAULT '',
                CreatedAt     TEXT NOT NULL,
                UpdatedAt     TEXT NOT NULL DEFAULT '',
                Remark        TEXT NOT NULL DEFAULT '',
                SplitGroup    TEXT NOT NULL DEFAULT '',
                TicketNo      TEXT NOT NULL DEFAULT ''
            );";
        cmd2.ExecuteNonQuery();

        // 老库补列：拆分收款分组号（同一单分几次收时共用）。列已存在则跳过。
        EnsureColumn(conn, "PaymentRecords", "SplitGroup", "TEXT NOT NULL DEFAULT ''");
        // v72 老库补列：本单小票号（用于回查本单商品明细）
        EnsureColumn(conn, "PaymentRecords", "TicketNo", "TEXT NOT NULL DEFAULT ''");
        // v1.5.4 老库补列：已退金额（单品退按次累加，累计到等于本单金额才算整单退完）
        EnsureColumn(conn, "PaymentRecords", "RefundedAmt", "REAL NOT NULL DEFAULT 0");
        // v91 老库补列：生命周期态（淘汰/停用的商品也存本机，只为扫码时说清"为什么不能卖"）
        EnsureColumn(conn, "Products", "Life", "TEXT NOT NULL DEFAULT ''");
        // v114 老库补列：兑奖字段（后台商品档案下发，is_prize / prize_rule / prize_param）
        EnsureColumn(conn, "Products", "IsPrize", "INTEGER NOT NULL DEFAULT 0");
        EnsureColumn(conn, "Products", "PrizeRule", "TEXT NOT NULL DEFAULT ''");
        EnsureColumn(conn, "Products", "PrizeParam", "REAL NOT NULL DEFAULT 0");
        // v1.0.47 老库补列：会员价 + 产地（后台一直有 member_price，v1.0.26 加 origin；价签打印要用）
        EnsureColumn(conn, "Products", "MemberPrice", "REAL NOT NULL DEFAULT 0");
        EnsureColumn(conn, "Products", "Origin", "TEXT NOT NULL DEFAULT ''");
        // v1.0.48 老库补列：商品简称（后台 v1.0.27 起，收银/小票默认显示简称）
        EnsureColumn(conn, "Products", "ShortName", "TEXT NOT NULL DEFAULT ''");
        // v1.0.52 老库补列：品牌 + 助记码（照行业主流商品档案）。
        // ★ 只补这两列：前台主界面拿它们显示/搜索；其余新字段随上传队列的 JSON 直接上后台，
        //   不需要在本机落库（本地表加 17 列是白白增加读写和迁移风险）。
        EnsureColumn(conn, "Products", "Brand", "TEXT NOT NULL DEFAULT ''");
        EnsureColumn(conn, "Products", "Mnemonic", "TEXT NOT NULL DEFAULT ''");
        // v2 对接 SupermarketERP：商品主键 sku_id（结算上报 /api/pos/checkout 必填）。
        // 老库补列，避免已装机器升级后取不到 sku_id。
        EnsureColumn(conn, "Products", "SkuId", "INTEGER NOT NULL DEFAULT 0");
        // v3：补齐 ERP 已下发但此前未落库的字段（库存 / 改价 / 舍零权限 / 多条码）
        EnsureColumn(conn, "Products", "StockQty", "REAL NOT NULL DEFAULT 0");
        EnsureColumn(conn, "Products", "AllowPriceEdit", "INTEGER NOT NULL DEFAULT 1");
        EnsureColumn(conn, "Products", "FrontPriceEdit", "INTEGER NOT NULL DEFAULT 1");
        EnsureColumn(conn, "Products", "AllowRounding", "INTEGER NOT NULL DEFAULT 1");
        EnsureColumn(conn, "Products", "BarcodeCount", "INTEGER NOT NULL DEFAULT 0");

        // ---- v72：线下商品档案本地缓存 + 本单商品明细 + 通用配置 ----
        // Products 用 Sku 做主键：自编码本身就唯一，顺手拿到「按 sku upsert」的能力。
        using var cmd3 = conn.CreateCommand();
        cmd3.CommandText = @"
            CREATE TABLE IF NOT EXISTS Products (
                Sku       TEXT PRIMARY KEY,
                Barcode   TEXT NOT NULL DEFAULT '',
                Name      TEXT NOT NULL DEFAULT '',
                PriceSale REAL NOT NULL DEFAULT 0,
                PriceCost REAL NOT NULL DEFAULT 0,
                CatId     INTEGER NOT NULL DEFAULT 0,
                CatName   TEXT NOT NULL DEFAULT '',
                Supplier  TEXT NOT NULL DEFAULT '',
                Unit      TEXT NOT NULL DEFAULT '',
                Spec      TEXT NOT NULL DEFAULT '',
                UpdatedAt TEXT NOT NULL DEFAULT '',
                Life      TEXT NOT NULL DEFAULT '',
                IsPrize   INTEGER NOT NULL DEFAULT 0,
                PrizeRule TEXT NOT NULL DEFAULT '',
                PrizeParam REAL NOT NULL DEFAULT 0,
                MemberPrice REAL NOT NULL DEFAULT 0,
                Origin TEXT NOT NULL DEFAULT '',
                ShortName TEXT NOT NULL DEFAULT '',
                Brand TEXT NOT NULL DEFAULT '',
                Mnemonic TEXT NOT NULL DEFAULT '',
                SkuId INTEGER NOT NULL DEFAULT 0,
                StockQty REAL NOT NULL DEFAULT 0,
                AllowPriceEdit INTEGER NOT NULL DEFAULT 1,
                FrontPriceEdit INTEGER NOT NULL DEFAULT 1,
                AllowRounding INTEGER NOT NULL DEFAULT 1,
                BarcodeCount INTEGER NOT NULL DEFAULT 0
            );";
        cmd3.ExecuteNonQuery();

        using var cmd4 = conn.CreateCommand();
        cmd4.CommandText = "CREATE INDEX IF NOT EXISTS idx_products_barcode ON Products(Barcode);";
        cmd4.ExecuteNonQuery();

        using var cmd5 = conn.CreateCommand();
        cmd5.CommandText = @"
            CREATE TABLE IF NOT EXISTS SaleItems (
                Id        INTEGER PRIMARY KEY AUTOINCREMENT,
                OrderNo   TEXT NOT NULL DEFAULT '',
                Sku       TEXT NOT NULL DEFAULT '',
                Name      TEXT NOT NULL DEFAULT '',
                Price     REAL NOT NULL DEFAULT 0,
                Qty       REAL NOT NULL DEFAULT 0,
                Amount    REAL NOT NULL DEFAULT 0,
                Unit      TEXT NOT NULL DEFAULT '',
                CreatedAt TEXT NOT NULL DEFAULT ''
            );";
        cmd5.ExecuteNonQuery();

        using var cmd6 = conn.CreateCommand();
        cmd6.CommandText = "CREATE INDEX IF NOT EXISTS idx_saleitems_order ON SaleItems(OrderNo);";
        cmd6.ExecuteNonQuery();

        // v1.0.106 老库补列：本机小票明细的「赠送身份」（"manual"=手工赠送 / "promo"=促销赠送 / 空=正常）。
        // 收款记录窗要按它显示「赠」，本机重打小票也要靠它认出哪一行是送出去的。
        EnsureColumn(conn, "SaleItems", "GiftKind", "TEXT NOT NULL DEFAULT ''");

        using var cmd7 = conn.CreateCommand();
        cmd7.CommandText = "CREATE TABLE IF NOT EXISTS Meta (K TEXT PRIMARY KEY, V TEXT NOT NULL DEFAULT '');";
        cmd7.ExecuteNonQuery();

        // ---- v82：订单上报待传队列 ----
        // 收银台收完一单先写这里，再异步推给后台。断网/后台没起/密钥没配 都不丢单，
        // 联网后自动补传（后台按 order_no 幂等，重传多少次都只入一单）。
        using var cmd8 = conn.CreateCommand();
        cmd8.CommandText = @"
            CREATE TABLE IF NOT EXISTS UploadQueue (
                OrderNo   TEXT PRIMARY KEY,
                Payload   TEXT NOT NULL DEFAULT '',
                CreatedAt TEXT NOT NULL DEFAULT '',
                Tries     INTEGER NOT NULL DEFAULT 0,
                LastTryAt TEXT NOT NULL DEFAULT '',
                LastError TEXT NOT NULL DEFAULT ''
            );";
        cmd8.ExecuteNonQuery();

        // ---- v93：挂单（暂存单）----
        // 还没收钱的一整单先寄存在这儿，取单时原样还原（见 Models/HeldOrder、Data/HoldStore）。
        // ★ 落本机库而不是放内存：挂单恰恰发生在店里最忙的时候，这时候断电/死机最要命，
        //   内存里的单子一重启就没了，收银员只能凭记忆重录。整单快照存在 Payload（JSON）里。
        using var cmd9 = conn.CreateCommand();
        cmd9.CommandText = @"
            CREATE TABLE IF NOT EXISTS HeldOrders (
                Id         INTEGER PRIMARY KEY AUTOINCREMENT,
                HoldNo     TEXT NOT NULL UNIQUE,
                TicketNo   TEXT NOT NULL DEFAULT '',
                MemberCard TEXT NOT NULL DEFAULT '',
                MemberName TEXT NOT NULL DEFAULT '',
                ItemCount  REAL NOT NULL DEFAULT 0,
                Total      REAL NOT NULL DEFAULT 0,
                Payload    TEXT NOT NULL DEFAULT '',
                CreatedAt  TEXT NOT NULL DEFAULT '',
                Remark     TEXT NOT NULL DEFAULT ''
            );";
        cmd9.ExecuteNonQuery();

        using var cmd10 = conn.CreateCommand();
        cmd10.CommandText = "CREATE INDEX IF NOT EXISTS idx_held_created ON HeldOrders(CreatedAt);";
        cmd10.ExecuteNonQuery();

        // ---- v94：收银日志（防作弊）----
        // 每一次「挂单 / 取单 / 丢挂单 / 删行 / 改价 / 改数量 / 打折 / 清空本单 / 收款 / 会员变动」
        // 都在本机记一条，含改前改后值。联网后由 LogUploader 批量补传到后台 pos_cashier_log。
        // ★ 先落本机再上传：日志的意义在于"事后能查"，断网时更要记下来，绝不能因为传不上去就不记。
        using var cmd11 = conn.CreateCommand();
        cmd11.CommandText = @"
            CREATE TABLE IF NOT EXISTS CashierLogs (
                Id          INTEGER PRIMARY KEY AUTOINCREMENT,
                LogNo       TEXT NOT NULL UNIQUE,
                CashierCode TEXT NOT NULL DEFAULT '',
                CashierName TEXT NOT NULL DEFAULT '',
                DeviceNo    TEXT NOT NULL DEFAULT '',
                TicketNo    TEXT NOT NULL DEFAULT '',
                OrderNo     TEXT NOT NULL DEFAULT '',
                Type        TEXT NOT NULL DEFAULT '',
                Action      TEXT NOT NULL DEFAULT '',
                ActionName  TEXT NOT NULL DEFAULT '',
                Risk        INTEGER NOT NULL DEFAULT 0,
                Sku         TEXT NOT NULL DEFAULT '',
                Barcode     TEXT NOT NULL DEFAULT '',
                GoodsName   TEXT NOT NULL DEFAULT '',
                QtyBefore   REAL NOT NULL DEFAULT 0,
                QtyAfter    REAL NOT NULL DEFAULT 0,
                PriceBefore REAL NOT NULL DEFAULT 0,
                PriceAfter  REAL NOT NULL DEFAULT 0,
                TotalBefore REAL NOT NULL DEFAULT 0,
                TotalAfter  REAL NOT NULL DEFAULT 0,
                Diff        REAL NOT NULL DEFAULT 0,
                Detail      TEXT NOT NULL DEFAULT '',
                Extra       TEXT NOT NULL DEFAULT '',
                LogAt       TEXT NOT NULL DEFAULT '',
                Uploaded    INTEGER NOT NULL DEFAULT 0,
                Tries       INTEGER NOT NULL DEFAULT 0,
                LastTryAt   TEXT NOT NULL DEFAULT '',
                LastError   TEXT NOT NULL DEFAULT '',
                Payload     TEXT NOT NULL DEFAULT ''
            );";
        cmd11.ExecuteNonQuery();

        using var cmd12 = conn.CreateCommand();
        cmd12.CommandText = "CREATE INDEX IF NOT EXISTS idx_cashierlog_at ON CashierLogs(LogAt);";
        cmd12.ExecuteNonQuery();

        using var cmd13 = conn.CreateCommand();
        cmd13.CommandText = "CREATE INDEX IF NOT EXISTS idx_cashierlog_up ON CashierLogs(Uploaded);";
        cmd13.ExecuteNonQuery();

        // ---- v100：扫码建档的本机商品 → 后台上传队列 ----
        // 收银台现场给新货建档时，本机先落地（马上能卖），同时排一条到这里，
        // 由 ProductUploader 异步推给后台。断网/后台没升级都不丢，联网后自动补传。
        // ★ 键用 Sku（本机算出来的自编码）：后台若换码，客户端会把这条的键一起换掉。
        using var cmd14 = conn.CreateCommand();
        cmd14.CommandText = @"
            CREATE TABLE IF NOT EXISTS ProductQueue (
                Sku       TEXT PRIMARY KEY,
                Payload   TEXT NOT NULL DEFAULT '',
                CreatedAt TEXT NOT NULL DEFAULT '',
                Tries     INTEGER NOT NULL DEFAULT 0,
                LastTryAt TEXT NOT NULL DEFAULT '',
                LastError TEXT NOT NULL DEFAULT ''
            );";
        cmd14.ExecuteNonQuery();

        // ---- v100：出入库单本机落库（离线先落地，联网后由 BizUploader 补传）----
        // ★ 草稿/已审/上传态都在这张表里：Uploaded=是否同步过，DraftSynced=草稿是否传过
        //   （草稿传过后本机再审核，要改走 audit 而不是重新 submit）。明细 Lines 存 JSON 字符串。
        using var cmd15 = conn.CreateCommand();
        cmd15.CommandText = @"
            CREATE TABLE IF NOT EXISTS BizStock (
                No          TEXT PRIMARY KEY,
                Type        TEXT NOT NULL DEFAULT '',
                BizType     TEXT NOT NULL DEFAULT '',
                Remark      TEXT NOT NULL DEFAULT '',
                Operator    TEXT NOT NULL DEFAULT '',
                Status      TEXT NOT NULL DEFAULT 'draft',
                Lines       TEXT NOT NULL DEFAULT '',
                CreatedAt   TEXT NOT NULL DEFAULT '',
                AuditedAt   TEXT NOT NULL DEFAULT '',
                Uploaded    INTEGER NOT NULL DEFAULT 0,
                DraftSynced INTEGER NOT NULL DEFAULT 0,
                FailMsg     TEXT NOT NULL DEFAULT ''
            );";
        cmd15.ExecuteNonQuery();

        // ---- v100：收支流水本机落库（同上的离线优先 + 待传范式）----
        //   金额用 INTEGER 存"分"（AmountCents），照订单金额那套避免浮点误差。
        using var cmd16 = conn.CreateCommand();
        cmd16.CommandText = @"
            CREATE TABLE IF NOT EXISTS BizFinance (
                No          TEXT PRIMARY KEY,
                Direction   TEXT NOT NULL DEFAULT 'in',
                TypeId      INTEGER NOT NULL DEFAULT 0,
                TypeName    TEXT NOT NULL DEFAULT '',
                AmountCents INTEGER NOT NULL DEFAULT 0,
                Method      TEXT NOT NULL DEFAULT 'cash',
                MethodName  TEXT NOT NULL DEFAULT '现金',
                Remark      TEXT NOT NULL DEFAULT '',
                Operator    TEXT NOT NULL DEFAULT '',
                Status      TEXT NOT NULL DEFAULT 'done',
                BizDate     TEXT NOT NULL DEFAULT '',
                CreatedAt   TEXT NOT NULL DEFAULT '',
                Uploaded    INTEGER NOT NULL DEFAULT 0,
                FailMsg     TEXT NOT NULL DEFAULT ''
            );";
        cmd16.ExecuteNonQuery();
    }

    /// <summary>开一个新的库连接（调用方负责 using 释放）。</summary>
    public static SqliteConnection Open() => new(ConnStr);

    /// <summary>本机库文件路径（备份 / 排障用，见 ConfigBaseline）。</summary>
    public static string DatabasePath => DbPath;

    // ====================================================================
    // 订单上报待传队列
    // ====================================================================

    /// <summary>入队（同一单号重复入队时覆盖 —— 单号是幂等键，以最后一次为准）。</summary>
    public static void UploadEnqueue(string orderNo, string payload)
    {
        if (string.IsNullOrEmpty(orderNo)) return;
        using var conn = Open();
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"INSERT INTO UploadQueue (OrderNo,Payload,CreatedAt,Tries,LastTryAt,LastError)
                            VALUES (@o,@p,@t,0,'','')
                            ON CONFLICT(OrderNo) DO UPDATE SET Payload=@p, CreatedAt=@t";
        cmd.Parameters.AddWithValue("@o", orderNo);
        cmd.Parameters.AddWithValue("@p", payload ?? "");
        cmd.Parameters.AddWithValue("@t", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
        cmd.ExecuteNonQuery();
    }

    /// <summary>
    /// v1.0.20：重试次数上限。到顶的单不再自动重传，只留在库里备查
    /// （典型就是"商品不存在或已下架"这类改档案也救不回来的历史单，
    ///   以前每 60 秒重试一次、永远停在队列里，把状态栏一直刷成红色的"上传失败"）。
    /// </summary>
    public const int UploadMaxTries = 12;

    /// <summary>取最早入队的一批待传单（返回 单号 → 报文）。到重试上限的不再取。</summary>
    public static List<KeyValuePair<string, string>> UploadPeek(int max = 50)
    {
        var list = new List<KeyValuePair<string, string>>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT OrderNo,Payload FROM UploadQueue WHERE Tries < " + UploadMaxTries
                + " ORDER BY CreatedAt ASC, OrderNo ASC LIMIT " + Math.Max(1, max);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var no = r.IsDBNull(0) ? "" : r.GetString(0);
                var pl = r.IsDBNull(1) ? "" : r.GetString(1);
                if (no.Length > 0) list.Add(new KeyValuePair<string, string>(no, pl));
            }
        }
        catch { }
        return list;
    }

    /// <summary>上传成功（含"后台说这单已收过"）→ 出队。</summary>
    public static void UploadDone(string orderNo)
    {
        if (string.IsNullOrEmpty(orderNo)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM UploadQueue WHERE OrderNo=@o";
            cmd.Parameters.AddWithValue("@o", orderNo);
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>上传失败：累加次数并记最后一条错误（留在队列里等下次重试）。</summary>
    public static void UploadFail(string orderNo, string error)
    {
        if (string.IsNullOrEmpty(orderNo)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"UPDATE UploadQueue SET Tries=Tries+1, LastTryAt=@t, LastError=@e WHERE OrderNo=@o";
            cmd.Parameters.AddWithValue("@o", orderNo);
            cmd.Parameters.AddWithValue("@t", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            cmd.Parameters.AddWithValue("@e", (error ?? "").Length > 300 ? error!.Substring(0, 300) : (error ?? ""));
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>待传单数（界面上给收银员看"还有几单没传上去"）。到达重试上限的不算待传。</summary>
    public static int UploadPendingCount()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM UploadQueue WHERE Tries < " + UploadMaxTries;
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
        }
        catch { return 0; }
    }

    /// <summary>某一单是否还排在队里（v1.0.20：收款后判断"要不要再补打一次上传"）。</summary>
    public static bool UploadQueued(string orderNo)
    {
        if (string.IsNullOrEmpty(orderNo)) return false;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM UploadQueue WHERE OrderNo=@o";
            cmd.Parameters.AddWithValue("@o", orderNo);
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0) > 0;
        }
        catch { return false; }
    }

    /// <summary>已停传的单数（重试到顶，需要人工处理）。</summary>
    public static int UploadDeadCount()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM UploadQueue WHERE Tries >= " + UploadMaxTries;
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
        }
        catch { return 0; }
    }

    /// <summary>
    /// v1.0.20：遇到改档案也救不回来的错（商品已下架/已删除），直接停传，
    /// 不再每 60 秒重试一次地把状态栏刷红；单子仍留在库里备查。
    /// </summary>
    public static void UploadAbandon(string orderNo, string reason)
    {
        if (string.IsNullOrEmpty(orderNo)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"UPDATE UploadQueue SET Tries=" + UploadMaxTries
                + @", LastTryAt=@t, LastError=@e WHERE OrderNo=@o";
            cmd.Parameters.AddWithValue("@o", orderNo);
            cmd.Parameters.AddWithValue("@t", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            var e = "【已停传·需人工处理】" + (reason ?? "");
            cmd.Parameters.AddWithValue("@e", e.Length > 300 ? e.Substring(0, 300) : e);
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>队列最老一单的入队时间 + 最后错误（排障用）。</summary>
    public static (string OldestAt, string LastError) UploadQueueInfo()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT CreatedAt, LastError FROM UploadQueue ORDER BY CreatedAt ASC LIMIT 1";
            using var r = cmd.ExecuteReader();
            if (r.Read())
            {
                return (r.IsDBNull(0) ? "" : r.GetString(0), r.IsDBNull(1) ? "" : r.GetString(1));
            }
        }
        catch { }
        return ("", "");
    }

    // ====================================================================
    // 扫码建档：本机商品写入 + 待上传队列（v100）
    // ====================================================================

    /// <summary>写入/覆盖一条本机商品档案（按 Sku upsert）。建档那一刻就调它。</summary>
    public static bool UpsertProduct(Product p)
    {
        if (p == null || string.IsNullOrWhiteSpace(p.Sku)) return false;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO Products (Sku,Barcode,Name,PriceSale,PriceCost,CatId,CatName,Supplier,Unit,Spec,UpdatedAt,Life,IsPrize,PrizeRule,PrizeParam,MemberPrice,Origin,ShortName,Brand,Mnemonic,SkuId,StockQty,AllowPriceEdit,FrontPriceEdit,AllowRounding,BarcodeCount)
                VALUES (@s,@b,@n,@ps,@pc,@ci,@cn,@sp,@u,@spc,@ua,@lf,@ip,@pr,@pp,@pm,@og,@sn,@br,@mn,@skid,@stk,@ape,@fpe,@ar,@bc)
                ON CONFLICT(Sku) DO UPDATE SET
                    Barcode=@b, Name=@n, PriceSale=@ps, PriceCost=@pc, CatId=@ci, CatName=@cn,
                    Supplier=@sp, Unit=@u, Spec=@spc, UpdatedAt=@ua, Life=@lf,
                    IsPrize=@ip, PrizeRule=@pr, PrizeParam=@pp, MemberPrice=@pm, Origin=@og, ShortName=@sn,
                    Brand=@br, Mnemonic=@mn, SkuId=@skid,
                    StockQty=@stk, AllowPriceEdit=@ape, FrontPriceEdit=@fpe, AllowRounding=@ar, BarcodeCount=@bc";
            cmd.Parameters.AddWithValue("@s", p.Sku ?? "");
            cmd.Parameters.AddWithValue("@b", p.Barcode ?? "");
            cmd.Parameters.AddWithValue("@n", p.Name ?? "");
            cmd.Parameters.AddWithValue("@ps", (double)p.PriceSale);
            cmd.Parameters.AddWithValue("@pc", (double)p.PriceCost);
            cmd.Parameters.AddWithValue("@ci", p.CatId);
            cmd.Parameters.AddWithValue("@cn", p.CatName ?? "");
            cmd.Parameters.AddWithValue("@sp", p.Supplier ?? "");
            cmd.Parameters.AddWithValue("@u", p.Unit ?? "");
            cmd.Parameters.AddWithValue("@spc", p.Spec ?? "");
            cmd.Parameters.AddWithValue("@ua", p.UpdatedAt ?? "");
            cmd.Parameters.AddWithValue("@lf", p.Life ?? "");
            cmd.Parameters.AddWithValue("@ip", p.IsPrize ? 1 : 0);
            cmd.Parameters.AddWithValue("@pr", p.PrizeRule ?? "");
            cmd.Parameters.AddWithValue("@pp", (double)p.PrizeParam);
            cmd.Parameters.AddWithValue("@pm", (double)p.PriceMember);
            cmd.Parameters.AddWithValue("@og", p.Origin ?? "");
            cmd.Parameters.AddWithValue("@sn", p.ShortName ?? "");
            cmd.Parameters.AddWithValue("@br", p.Brand ?? "");
            cmd.Parameters.AddWithValue("@mn", p.Mnemonic ?? "");
            cmd.Parameters.AddWithValue("@skid", p.SkuId);
            cmd.Parameters.AddWithValue("@stk", (double)p.StockQty);
            cmd.Parameters.AddWithValue("@ape", p.AllowPriceEdit ? 1 : 0);
            cmd.Parameters.AddWithValue("@fpe", p.FrontPriceEdit ? 1 : 0);
            cmd.Parameters.AddWithValue("@ar", p.AllowRounding ? 1 : 0);
            cmd.Parameters.AddWithValue("@bc", p.BarcodeCount);
            cmd.ExecuteNonQuery();
            return true;
        }
        catch { return false; }
    }

    /// <summary>从读取器按固定列序（0..14）组装一个 Product（含兑奖三列）。所有商品查询共用，避免列序写错。</summary>
    private static Product ReadProductRow(SqliteDataReader r)
    {
        return new Product
        {
            Sku = r.IsDBNull(0) ? "" : r.GetString(0),
            Barcode = r.IsDBNull(1) ? "" : r.GetString(1),
            Name = r.IsDBNull(2) ? "" : r.GetString(2),
            PriceSale = r.IsDBNull(3) ? 0m : (decimal)r.GetDouble(3),
            PriceCost = r.IsDBNull(4) ? 0m : (decimal)r.GetDouble(4),
            CatId = r.IsDBNull(5) ? 0 : r.GetInt32(5),
            CatName = r.IsDBNull(6) ? "" : r.GetString(6),
            Supplier = r.IsDBNull(7) ? "" : r.GetString(7),
            Unit = r.IsDBNull(8) ? "" : r.GetString(8),
            Spec = r.IsDBNull(9) ? "" : r.GetString(9),
            UpdatedAt = r.IsDBNull(10) ? "" : r.GetString(10),
            Life = r.IsDBNull(11) ? "" : r.GetString(11),
            IsPrize = !r.IsDBNull(12) && r.GetInt32(12) != 0,
            PrizeRule = r.IsDBNull(13) ? "" : r.GetString(13),
            PrizeParam = r.IsDBNull(14) ? 0m : (decimal)r.GetDouble(14),
            PriceMember = r.IsDBNull(15) ? 0m : (decimal)r.GetDouble(15),
            Origin = r.IsDBNull(16) ? "" : r.GetString(16),
            ShortName = r.IsDBNull(17) ? "" : r.GetString(17),
            Brand = r.IsDBNull(18) ? "" : r.GetString(18),
            Mnemonic = r.IsDBNull(19) ? "" : r.GetString(19),
            SkuId = r.IsDBNull(20) ? 0L : r.GetInt64(20),
            StockQty = r.IsDBNull(21) ? 0m : (decimal)r.GetDouble(21),
            AllowPriceEdit = r.IsDBNull(22) ? true : r.GetInt32(22) != 0,
            FrontPriceEdit = r.IsDBNull(23) ? true : r.GetInt32(23) != 0,
            AllowRounding = r.IsDBNull(24) ? true : r.GetInt32(24) != 0,
            BarcodeCount = r.IsDBNull(25) ? 0 : r.GetInt32(25),
        };
    }

    /// <summary>按自编码取一条本机商品档案（没有返回 null）。</summary>
    public static Product? ProductGet(string sku)
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT Sku,Barcode,Name,PriceSale,PriceCost,CatId,CatName,Supplier,Unit,Spec,UpdatedAt,Life,IsPrize,PrizeRule,PrizeParam,MemberPrice,Origin,ShortName,Brand,Mnemonic,SkuId,StockQty,AllowPriceEdit,FrontPriceEdit,AllowRounding,BarcodeCount"
                            + " FROM Products WHERE Sku = @s LIMIT 1";
            cmd.Parameters.AddWithValue("@s", sku ?? "");
            using var r = cmd.ExecuteReader();
            if (!r.Read()) return null;
            return ReadProductRow(r);
        }
        catch { return null; }
    }

    /// <summary>本机全部自编码（含禁售）—— 建档时用来"留空自动生成"和撞码检查。</summary>
    public static List<string> AllProductSkus()
    {
        var list = new List<string>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT Sku FROM Products";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                if (!r.IsDBNull(0)) list.Add(r.GetString(0));
            }
        }
        catch { }
        return list;
    }

    /// <summary>
    /// 改自编码（后台把本机算的码换掉了，得跟着改）。
    /// 新码已被别的商品占用时返回 false —— 宁可不改也不能把两条档案合并成一条。
    /// </summary>
    public static bool RenameProductSku(string oldSku, string newSku)
    {
        if (string.IsNullOrWhiteSpace(oldSku) || string.IsNullOrWhiteSpace(newSku)) return false;
        if (string.Equals(oldSku, newSku, StringComparison.OrdinalIgnoreCase)) return true;
        try
        {
            using var conn = Open();
            conn.Open();
            using var chk = conn.CreateCommand();
            chk.CommandText = "SELECT COUNT(*) FROM Products WHERE Sku = @s";
            chk.Parameters.AddWithValue("@s", newSku);
            if (Convert.ToInt32(chk.ExecuteScalar() ?? 0) > 0) return false;

            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE Products SET Sku = @n WHERE Sku = @o";
            cmd.Parameters.AddWithValue("@n", newSku);
            cmd.Parameters.AddWithValue("@o", oldSku);
            return cmd.ExecuteNonQuery() > 0;
        }
        catch { return false; }
    }

    /// <summary>排一条「新建档的商品」进上传队列（同一自编码重复入队时覆盖）。</summary>
    public static void ProductEnqueue(string sku, string payload)
    {
        if (string.IsNullOrWhiteSpace(sku)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"INSERT INTO ProductQueue (Sku,Payload,CreatedAt,Tries,LastTryAt,LastError)
                                VALUES (@s,@p,@t,0,'','')
                                ON CONFLICT(Sku) DO UPDATE SET Payload=@p";
            cmd.Parameters.AddWithValue("@s", sku);
            cmd.Parameters.AddWithValue("@p", payload ?? "");
            cmd.Parameters.AddWithValue("@t", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>取最早入队的一批（返回 自编码 → 报文）。</summary>
    public static List<KeyValuePair<string, string>> ProductPeek(int max = 20)
    {
        var list = new List<KeyValuePair<string, string>>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT Sku,Payload FROM ProductQueue ORDER BY CreatedAt ASC, Sku ASC LIMIT " + Math.Max(1, max);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var s = r.IsDBNull(0) ? "" : r.GetString(0);
                var p = r.IsDBNull(1) ? "" : r.GetString(1);
                if (s.Length > 0) list.Add(new KeyValuePair<string, string>(s, p));
            }
        }
        catch { }
        return list;
    }

    /// <summary>出队（上传成功）。</summary>
    public static void ProductDone(string sku)
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM ProductQueue WHERE Sku = @s";
            cmd.Parameters.AddWithValue("@s", sku ?? "");
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>记一次失败，留在队列里下次再传。</summary>
    public static void ProductFail(string sku, string error)
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE ProductQueue SET Tries=Tries+1, LastTryAt=@t, LastError=@e WHERE Sku=@s";
            cmd.Parameters.AddWithValue("@t", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            cmd.Parameters.AddWithValue("@e", (error ?? "").Length > 300 ? error!.Substring(0, 300) : (error ?? ""));
            cmd.Parameters.AddWithValue("@s", sku ?? "");
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>换队列键（后台回了新的自编码）。</summary>
    public static void ProductRekey(string oldSku, string newSku, string payload)
    {
        if (string.IsNullOrWhiteSpace(newSku)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using (var del = conn.CreateCommand())
            {
                del.CommandText = "DELETE FROM ProductQueue WHERE Sku = @s";
                del.Parameters.AddWithValue("@s", oldSku ?? "");
                del.ExecuteNonQuery();
            }
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = @"INSERT INTO ProductQueue (Sku,Payload,CreatedAt,Tries,LastTryAt,LastError)
                                    VALUES (@s,@p,@t,0,'','')
                                    ON CONFLICT(Sku) DO UPDATE SET Payload=@p";
                cmd.Parameters.AddWithValue("@s", newSku);
                cmd.Parameters.AddWithValue("@p", payload ?? "");
                cmd.Parameters.AddWithValue("@t", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
                cmd.ExecuteNonQuery();
            }
        }
        catch { }
    }

    /// <summary>还有几条建档没传上后台。</summary>
    public static int ProductPendingCount()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM ProductQueue";
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
        }
        catch { return 0; }
    }

    /// <summary>队列最老一条的入队时间 + 最后错误（排障用）。</summary>
    public static (string OldestAt, string LastError) ProductQueueInfo()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT CreatedAt, LastError FROM ProductQueue ORDER BY CreatedAt ASC LIMIT 1";
            using var r = cmd.ExecuteReader();
            if (r.Read())
            {
                return (r.IsDBNull(0) ? "" : r.GetString(0), r.IsDBNull(1) ? "" : r.GetString(1));
            }
        }
        catch { }
        return ("", "");
    }

    /// <summary>
    /// 结构升级前自动备份。
    ///
    /// 为什么：升级只是一次覆盖安装，万一新结构有问题，收银员手上的历史收款记录不能丢。
    /// 判据是「库里有 PaymentRecords（老库）但还没有 Products（本次新加的表）」——
    /// 只有第一次跑到新版本时才会备份一次，之后 Products 已存在，不再重复占空间。
    /// 备份文件名带时间戳，放在同一个目录，可与主库一起拷走。
    /// </summary>
    private static void BackupBeforeSchemaUpgrade()
    {
        if (!File.Exists(DbPath)) return;

        try
        {
            using (var c = new SqliteConnection(ConnStr))
            {
                c.Open();
                using var hasProducts = c.CreateCommand();
                hasProducts.CommandText = "SELECT name FROM sqlite_master WHERE type='table' AND name='Products'";
                if (hasProducts.ExecuteScalar() != null) return;   // 已是新结构，无需备份
            }

            var dst = DbPath + ".bak-" + DateTime.Now.ToString("yyyyMMddHHmmss");
            File.Copy(DbPath, dst, false);
            LastBackupPath = dst;
        }
        catch
        {
            // 备份失败不阻断启动：主流程还有 CreateTable IF NOT EXISTS 兜着
        }
    }

    /// <summary>给已有表补一列（幂等）：用 PRAGMA 判断，缺才 ALTER，避免重复执行报错。</summary>
    private static void EnsureColumn(SqliteConnection conn, string table, string column, string definition)
    {
        try
        {
            var has = false;
            using (var check = conn.CreateCommand())
            {
                check.CommandText = $"PRAGMA table_info({table})";
                using var r = check.ExecuteReader();
                while (r.Read())
                {
                    if (string.Equals(r.GetString(1), column, StringComparison.OrdinalIgnoreCase))
                    {
                        has = true;
                        break;
                    }
                }
            }
            if (has) return;

            using var alter = conn.CreateCommand();
            alter.CommandText = $"ALTER TABLE {table} ADD COLUMN {column} {definition}";
            alter.ExecuteNonQuery();
        }
        catch { /* 补列失败不影响收银主流程（该列只用于对账分组展示） */ }
    }

    /// <summary>
    /// 首次运行时，把旧发布目录里那份"带收款记录"的库迁到固定位置，避免历史丢失。
    /// 仅当固定库尚不存在时执行；优先选择收款记录条数最多的旧库，并跳过没有 PaymentRecords 表的旧 schema。
    /// </summary>
    private static void MigrateLegacyIfNeeded()
    {
        if (File.Exists(DbPath)) return; // 已迁移 / 已存在，直接复用

        string? best = null;
        int bestCount = -1;
        foreach (var legacy in FindLegacyDatabases())
        {
            if (!HasPaymentRecordsTable(legacy)) continue; // 旧 schema（无此表）跳过
            var cnt = CountPaymentRecords(legacy);
            if (cnt > bestCount) { bestCount = cnt; best = legacy; }
        }

        if (best != null)
        {
            try { File.Copy(best, DbPath, false); }
            catch { /* 复制失败则退化为新建空库 */ }
        }
    }

    /// <summary>在 exe 目录及其上方若干层、以及当前工作目录中，收集所有名为 mili_cashier.db 的旧库。</summary>
    private static IEnumerable<string> FindLegacyDatabases()
    {
        var roots = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            Path.GetFullPath(AppContext.BaseDirectory),
            Path.GetFullPath(".")
        };
        var p = Directory.GetParent(AppContext.BaseDirectory);
        for (int i = 0; i < 4 && p != null; i++) { roots.Add(p.FullName); p = p.Parent; }

        var found = new List<string>();
        foreach (var root in roots)
        {
            if (!Directory.Exists(root)) continue;
            try
            {
                foreach (var f in Directory.EnumerateFiles(root, "mili_cashier.db", SearchOption.AllDirectories))
                    found.Add(f);
            }
            catch { /* 无权限或路径过深，忽略 */ }
        }
        return found.Distinct(StringComparer.OrdinalIgnoreCase);
    }

    private static bool HasPaymentRecordsTable(string path)
    {
        try
        {
            using var c = new SqliteConnection($"Data Source={path}");
            c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT name FROM sqlite_master WHERE type='table' AND name='PaymentRecords'";
            return cmd.ExecuteScalar() != null;
        }
        catch { return false; }
    }

    private static int CountPaymentRecords(string path)
    {
        try
        {
            using var c = new SqliteConnection($"Data Source={path}");
            c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM PaymentRecords";
            return Convert.ToInt32(cmd.ExecuteScalar());
        }
        catch { return 0; }
    }

    public static Member? GetMemberByCard(string cardNo)
    {
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id, CardNo, Name, Balance, Points FROM Members WHERE CardNo=@c";
        cmd.Parameters.AddWithValue("@c", cardNo);
        using var r = cmd.ExecuteReader();
        if (r.Read())
        {
            return new Member
            {
                Id = r.GetInt32(0),
                CardNo = r.GetString(1),
                Name = r.IsDBNull(2) ? "" : r.GetString(2),
                Balance = (decimal)r.GetDouble(3),
                Points = r.GetInt32(4)
            };
        }
        return null;
    }

    /// <summary>扣减会员余额（原子操作：余额不足或会员不存在则不影响记录并返回 false）。</summary>
    public static bool DeductBalance(int id, decimal amount)
    {
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "UPDATE Members SET Balance = Balance - @a WHERE Id=@id AND Balance >= @a";
        cmd.Parameters.AddWithValue("@a", (double)amount);
        cmd.Parameters.AddWithValue("@id", id);
        return cmd.ExecuteNonQuery() > 0;
    }

    /// <summary>按卡号把金额加回会员余额（退款用）。卡号不存在返回 false。</summary>
    public static bool AddBalanceByCard(string cardNo, decimal amount)
    {
        if (string.IsNullOrEmpty(cardNo) || amount <= 0) return false;
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "UPDATE Members SET Balance = Balance + @a WHERE CardNo=@c";
        cmd.Parameters.AddWithValue("@a", (double)amount);
        cmd.Parameters.AddWithValue("@c", cardNo);
        return cmd.ExecuteNonQuery() > 0;
    }

    /// <summary>新增会员（余额 0，已存在则返回 false）。本地离线库用。</summary>
    public static bool AddMember(string cardNo, string name)
    {
        if (string.IsNullOrWhiteSpace(cardNo)) return false;
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "INSERT OR IGNORE INTO Members (CardNo, Name, Balance, Points) VALUES (@c, @n, 0, 0)";
        cmd.Parameters.AddWithValue("@c", cardNo);
        cmd.Parameters.AddWithValue("@n", name ?? "");
        return cmd.ExecuteNonQuery() > 0;
    }

    // ---- 收款记录（对账 / 退款）----
    /// <summary>插入或更新一条收款记录（按 OrderNo 幂等）。</summary>
    public static void UpsertPaymentRecord(PaymentRecord r)
    {
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = @"
            INSERT INTO PaymentRecords (OrderNo, TransactionId, Amount, Method, Channel, Status, MemberCard, MemberName, CreatedAt, UpdatedAt, Remark, SplitGroup, TicketNo)
            VALUES (@o,@t,@a,@m,@c,@s,@mc,@mn,@ca,@ua,@r,@sg,@tk)
            ON CONFLICT(OrderNo) DO UPDATE SET
                TransactionId=@t, Amount=@a, Method=@m, Channel=@c, Status=@s,
                MemberCard=@mc, MemberName=@mn, UpdatedAt=@ua, Remark=@r, SplitGroup=@sg, TicketNo=@tk;";
        AddRecordParams(cmd, r);
        cmd.ExecuteNonQuery();
    }

    /// <summary>更新记录状态（及可选的渠道流水号 / 备注）。</summary>
    public static void UpdatePaymentRecord(string orderNo, string status, string? transactionId = null, string? remark = null)
    {
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        var now = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
        if (transactionId != null)
            cmd.CommandText = "UPDATE PaymentRecords SET Status=@s, TransactionId=@t, UpdatedAt=@u, Remark=COALESCE(@r,Remark) WHERE OrderNo=@o";
        else
            cmd.CommandText = "UPDATE PaymentRecords SET Status=@s, UpdatedAt=@u, Remark=COALESCE(@r,Remark) WHERE OrderNo=@o";
        cmd.Parameters.AddWithValue("@s", status);
        cmd.Parameters.AddWithValue("@u", now);
        cmd.Parameters.AddWithValue("@o", orderNo);
        cmd.Parameters.AddWithValue("@r", (object?)remark ?? DBNull.Value);
        if (transactionId != null) cmd.Parameters.AddWithValue("@t", transactionId);
        cmd.ExecuteNonQuery();
    }

    /// <summary>
    /// v1.5.4：累加已退金额（单品退按次记）。
    /// 退满（已退 ≥ 本单金额）→ 状态改「已退款」；没退满 → 「部分退款」，可以继续退剩下的。
    /// 返回更新后的记录，拿不到记录返回 null。
    /// </summary>
    public static PaymentRecord? AddRefunded(string orderNo, decimal amt, string remark)
    {
        if (string.IsNullOrEmpty(orderNo) || amt <= 0m) return null;
        try
        {
            var rec = GetRecordByOrderNo(orderNo);
            if (rec == null) return null;
            var total = Math.Round(rec.RefundedAmt + amt, 2);
            var full = total >= rec.Amount - 0.005m;
            var now = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE PaymentRecords SET RefundedAmt=@ra, Status=@s, UpdatedAt=@u, Remark=@r WHERE OrderNo=@o";
            cmd.Parameters.AddWithValue("@ra", (double)total);
            cmd.Parameters.AddWithValue("@s", full ? "已退款" : "部分退款");
            cmd.Parameters.AddWithValue("@u", now);
            cmd.Parameters.AddWithValue("@r", remark ?? "");
            cmd.Parameters.AddWithValue("@o", orderNo);
            cmd.ExecuteNonQuery();

            rec.RefundedAmt = total;
            rec.Status = full ? "已退款" : "部分退款";
            rec.UpdatedAt = now;
            if (remark != null) rec.Remark = remark;
            return rec;
        }
        catch { return null; }
    }

    /// <summary>v1.5.4：某一单的本机商品明细（单品退 / 补打小票用）。</summary>
    public static List<Models.SaleItemRow> GetSaleRows(string orderNo)
    {
        var list = new List<Models.SaleItemRow>();
        if (string.IsNullOrEmpty(orderNo)) return list;
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT Sku,Name,Price,Qty,Amount,Unit,GiftKind FROM SaleItems WHERE OrderNo=@o ORDER BY Id";
            cmd.Parameters.AddWithValue("@o", orderNo);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new Models.SaleItemRow
                {
                    Sku = r.IsDBNull(0) ? "" : r.GetString(0),
                    Name = r.IsDBNull(1) ? "" : r.GetString(1),
                    Price = (decimal)r.GetDouble(2),
                    Qty = (decimal)r.GetDouble(3),
                    Amount = (decimal)r.GetDouble(4),
                    Unit = r.IsDBNull(5) ? "" : r.GetString(5),
                    GiftKind = r.IsDBNull(6) ? "" : r.GetString(6),
                });
            }
        }
        catch { }
        return list;
    }

    /// <summary>
    /// 最近 N 条收款记录（倒序）。
    /// sinceIso 非空时只取「这个时刻之后」的记录 —— v1.0.09：设备完全配好之前收的钱
    /// 不算数，收款记录里不该出现（详见 ConfigBaseline）。
    /// </summary>
    public static List<PaymentRecord> GetRecentRecords(int n = 300, string sinceIso = "")
    {
        const string cols = "SELECT Id,OrderNo,TransactionId,Amount,Method,Channel,Status,MemberCard,MemberName,CreatedAt,UpdatedAt,Remark,SplitGroup,TicketNo,RefundedAmt FROM PaymentRecords ";
        var list = new List<PaymentRecord>();
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = sinceIso.Length > 0
            ? cols + "WHERE CreatedAt >= @s ORDER BY Id DESC LIMIT @n"
            : cols + "ORDER BY Id DESC LIMIT @n";
        if (sinceIso.Length > 0) cmd.Parameters.AddWithValue("@s", sinceIso);
        cmd.Parameters.AddWithValue("@n", n);
        using var r = cmd.ExecuteReader();
        while (r.Read())
            list.Add(MapRecord(r));
        return list;
    }

    public static PaymentRecord? GetRecordByOrderNo(string orderNo)
    {
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id,OrderNo,TransactionId,Amount,Method,Channel,Status,MemberCard,MemberName,CreatedAt,UpdatedAt,Remark,SplitGroup,TicketNo,RefundedAmt FROM PaymentRecords WHERE OrderNo=@o";
        cmd.Parameters.AddWithValue("@o", orderNo);
        using var r = cmd.ExecuteReader();
        return r.Read() ? MapRecord(r) : null;
    }

    private static void AddRecordParams(SqliteCommand cmd, PaymentRecord r)
    {
        cmd.Parameters.AddWithValue("@o", r.OrderNo);
        cmd.Parameters.AddWithValue("@t", r.TransactionId);
        cmd.Parameters.AddWithValue("@a", (double)r.Amount);
        cmd.Parameters.AddWithValue("@m", r.Method);
        cmd.Parameters.AddWithValue("@c", r.Channel);
        cmd.Parameters.AddWithValue("@s", r.Status);
        cmd.Parameters.AddWithValue("@mc", r.MemberCard);
        cmd.Parameters.AddWithValue("@mn", r.MemberName);
        cmd.Parameters.AddWithValue("@ca", r.CreatedAt);
        cmd.Parameters.AddWithValue("@ua", r.UpdatedAt);
        cmd.Parameters.AddWithValue("@r", r.Remark);
        cmd.Parameters.AddWithValue("@sg", r.SplitGroup);
        cmd.Parameters.AddWithValue("@tk", r.TicketNo);
    }

    private static PaymentRecord MapRecord(SqliteDataReader r)
    {
        string S(int i) => r.IsDBNull(i) ? "" : r.GetString(i);
        return new PaymentRecord
        {
            Id = r.GetInt32(0),
            OrderNo = S(1),
            TransactionId = S(2),
            Amount = (decimal)r.GetDouble(3),
            Method = S(4),
            Channel = S(5),
            Status = S(6),
            MemberCard = S(7),
            MemberName = S(8),
            CreatedAt = S(9),
            UpdatedAt = S(10),
            Remark = S(11),
            SplitGroup = S(12),
            TicketNo = S(13),
            RefundedAmt = r.FieldCount > 14 && !r.IsDBNull(14) ? (decimal)r.GetDouble(14) : 0m
        };
    }

    // ====================================================================
    // 线下商品档案本地缓存（后台「线下商品」→ api/products.php → 这里）
    // ====================================================================

    /// <summary>禁售（淘汰 / 停用）判定用的 SQL 片段：老库没有 Life 列时兜底为可售。</summary>
    private const string SqlSellable = "COALESCE(Life,'') NOT IN ('retire','closed')";

    /// <summary>
    /// 可售商品数（界面上显示"本地档案 N 个商品"）。
    /// ★ 只数能卖的：淘汰/停用的商品虽然也存本机（为了扫码时说清原因），但不能算进档案数，
    ///   否则会出现"本机 100 个商品，可左边只列出 96 个"的怪象。
    /// </summary>
    public static int ProductCount()
    {
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM Products WHERE " + SqlSellable;
            return Convert.ToInt32(cmd.ExecuteScalar());
        }
        catch { return 0; }
    }

    /// <summary>
    /// 取全部【可售】商品（按类别 id、名称排序，便于左侧按类别分组）。
    /// 淘汰 / 停用的不进这个列表（界面上不显示），但它们仍在库里 ——
    /// 要拿它们用 <see cref="GetBlockedProducts"/>。
    /// </summary>
    public static List<Product> GetAllProducts()
    {
        var list = new List<Product>();
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT Sku,Barcode,Name,PriceSale,PriceCost,CatId,CatName,Supplier,Unit,Spec,UpdatedAt,Life,IsPrize,PrizeRule,PrizeParam,MemberPrice,Origin,ShortName,Brand,Mnemonic,SkuId,StockQty,AllowPriceEdit,FrontPriceEdit,AllowRounding,BarcodeCount FROM Products"
                            + " WHERE " + SqlSellable + " ORDER BY CatId, Name, Sku";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(ReadProductRow(r));
            }
        }
        catch { /* 读不到就返回空：收银台仍能用手动金额收款 */ }
        return list;
    }

    /// <summary>
    /// 取【禁售】商品（后台标了「淘汰」或「停用」的）。
    ///
    /// 为什么后台要下发这些不能卖的货：只为了扫码时能给一句人话 ——
    /// 「可口可乐 已淘汰（禁止销售），请下架」，而不是「档案里没有这个码」。
    /// 收银员扫到一件后台刚停掉的货，如果只报"没有这个码"，他会以为建档漏了，
    /// 转头去后台补档，白折腾。
    /// </summary>
    public static List<Product> GetBlockedProducts()
    {
        var list = new List<Product>();
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT Sku,Barcode,Name,PriceSale,PriceCost,CatId,CatName,Supplier,Unit,Spec,UpdatedAt,Life,IsPrize,PrizeRule,PrizeParam,MemberPrice,Origin,ShortName,Brand,Mnemonic,SkuId,StockQty,AllowPriceEdit,FrontPriceEdit,AllowRounding,BarcodeCount FROM Products"
                            + " WHERE COALESCE(Life,'') IN ('retire','closed') ORDER BY Name, Sku";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(ReadProductRow(r));
            }
        }
        catch { /* 读不到就当没有禁售商品：不影响正常收银 */ }
        return list;
    }

    /// <summary>
    /// 按是否兑奖筛选本机可售商品（需求方需求：商品档案支持「只看兑奖 / 只看非兑奖 / 全部」）。
    /// onlyPrize = null 全部；true 只看兑奖；false 只看非兑奖。只返回可售商品。
    /// </summary>
    public static List<Product> ProductsByPrize(bool? onlyPrize)
    {
        var list = new List<Product>();
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            var where = SqlSellable;
            if (onlyPrize == true) where += " AND COALESCE(IsPrize,0)<>0";
            else if (onlyPrize == false) where += " AND COALESCE(IsPrize,0)=0";
            cmd.CommandText = "SELECT Sku,Barcode,Name,PriceSale,PriceCost,CatId,CatName,Supplier,Unit,Spec,UpdatedAt,Life,IsPrize,PrizeRule,PrizeParam,MemberPrice,Origin,ShortName,Brand,Mnemonic,SkuId,StockQty,AllowPriceEdit,FrontPriceEdit,AllowRounding,BarcodeCount FROM Products"
                            + " WHERE " + where + " ORDER BY CatId, Name, Sku";
            using var r = cmd.ExecuteReader();
            while (r.Read()) list.Add(ReadProductRow(r));
        }
        catch { /* 读不到就返回空，不影响收银 */ }
        return list;
    }

    /// <summary>
    /// 交接班用：统计 [from, to] 内「现金支付 + 支出 + 已生效(done)」的合计（元）。
    /// 只算现金、只算支出；无记录或异常返回 0（不抛）。需求方需求 5：现金支出自动从应交现金里扣掉。
    /// </summary>
    public static decimal BizFinanceCashExpense(DateTime from, DateTime to)
    {
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COALESCE(SUM(AmountCents),0) FROM BizFinance"
                            + " WHERE Direction='out' AND Status='done' AND (Method='cash' OR MethodName='现金')"
                            + " AND CreatedAt >= @f AND CreatedAt <= @t";
            cmd.Parameters.AddWithValue("@f", from.ToString("yyyy-MM-dd HH:mm:ss"));
            cmd.Parameters.AddWithValue("@t", to.ToString("yyyy-MM-dd HH:mm:ss"));
            var v = cmd.ExecuteScalar();
            if (v == null || v == DBNull.Value) return 0m;
            return Convert.ToInt64(v) / 100m;
        }
        catch { return 0m; }
    }

    /// <summary>
    /// 用后台下发的档案整体替换本地缓存（事务内先清后插）。
    ///
    /// 为什么整表替换而不是增量：线下档案通常几百条，一次重写几十毫秒；
    /// 增量同步要自己处理"后台删了商品/改了自编码"的残留，反而更容易出错。
    /// 用整体替换，本地库永远与后台一致。
    /// </summary>
    public static void ReplaceAllProducts(IEnumerable<Product> items)
    {
        using var conn = new SqliteConnection(ConnStr);
        conn.Open();
        using var tx = conn.BeginTransaction();

        using (var del = conn.CreateCommand())
        {
            del.Transaction = tx;
            del.CommandText = "DELETE FROM Products";
            del.ExecuteNonQuery();
        }

        using (var ins = conn.CreateCommand())
        {
            ins.Transaction = tx;
            ins.CommandText = @"INSERT INTO Products (Sku,Barcode,Name,PriceSale,PriceCost,CatId,CatName,Supplier,Unit,Spec,UpdatedAt,Life,IsPrize,PrizeRule,PrizeParam,MemberPrice,Origin,ShortName,Brand,Mnemonic,SkuId,StockQty,AllowPriceEdit,FrontPriceEdit,AllowRounding,BarcodeCount)
                                VALUES (@s,@b,@n,@ps,@pc,@ci,@cn,@sp,@u,@spc,@ua,@lf,@ip,@pr,@pp,@pm,@og,@sn,@br,@mn,@skid,@stk,@ape,@fpe,@ar,@bc)";
            var ps = ins.Parameters.Add("@s", SqliteType.Text);
            var pb = ins.Parameters.Add("@b", SqliteType.Text);
            var pn = ins.Parameters.Add("@n", SqliteType.Text);
            var pps = ins.Parameters.Add("@ps", SqliteType.Real);
            var ppc = ins.Parameters.Add("@pc", SqliteType.Real);
            var pci = ins.Parameters.Add("@ci", SqliteType.Integer);
            var pcn = ins.Parameters.Add("@cn", SqliteType.Text);
            var psp = ins.Parameters.Add("@sp", SqliteType.Text);
            var pu = ins.Parameters.Add("@u", SqliteType.Text);
            var pspc = ins.Parameters.Add("@spc", SqliteType.Text);
            var pua = ins.Parameters.Add("@ua", SqliteType.Text);
            var plf = ins.Parameters.Add("@lf", SqliteType.Text);
            var pip = ins.Parameters.Add("@ip", SqliteType.Integer);
            var ppr = ins.Parameters.Add("@pr", SqliteType.Text);
            var ppp = ins.Parameters.Add("@pp", SqliteType.Real);
            var pmm = ins.Parameters.Add("@pm", SqliteType.Real);
            var pog = ins.Parameters.Add("@og", SqliteType.Text);
            var psn = ins.Parameters.Add("@sn", SqliteType.Text);
            var pbr = ins.Parameters.Add("@br", SqliteType.Text);
            var pmn = ins.Parameters.Add("@mn", SqliteType.Text);
            var pskid = ins.Parameters.Add("@skid", SqliteType.Integer);
            var pstk = ins.Parameters.Add("@stk", SqliteType.Real);
            var pape = ins.Parameters.Add("@ape", SqliteType.Integer);
            var pfpe = ins.Parameters.Add("@fpe", SqliteType.Integer);
            var par = ins.Parameters.Add("@ar", SqliteType.Integer);
            var pbc = ins.Parameters.Add("@bc", SqliteType.Integer);

            foreach (var p in items)
            {
                ps.Value = p.Sku ?? "";
                pskid.Value = p.SkuId;
                pb.Value = p.Barcode ?? "";
                pn.Value = p.Name ?? "";
                pps.Value = (double)p.PriceSale;
                ppc.Value = (double)p.PriceCost;
                pci.Value = p.CatId;
                pcn.Value = p.CatName ?? "";
                psp.Value = p.Supplier ?? "";
                pu.Value = p.Unit ?? "";
                pspc.Value = p.Spec ?? "";
                pua.Value = p.UpdatedAt ?? "";
                plf.Value = p.Life ?? "";
                pip.Value = p.IsPrize ? 1 : 0;
                ppr.Value = p.PrizeRule ?? "";
                ppp.Value = (double)p.PrizeParam;
                pmm.Value = (double)p.PriceMember;
                pog.Value = p.Origin ?? "";
                psn.Value = p.ShortName ?? "";
                pbr.Value = p.Brand ?? "";
                pmn.Value = p.Mnemonic ?? "";
                pstk.Value = (double)p.StockQty;
                pape.Value = p.AllowPriceEdit ? 1 : 0;
                pfpe.Value = p.FrontPriceEdit ? 1 : 0;
                par.Value = p.AllowRounding ? 1 : 0;
                pbc.Value = p.BarcodeCount;
                ins.ExecuteNonQuery();
            }
        }

        tx.Commit();
    }

    // ---- 通用键值（存档案指纹等） ----

    public static string MetaGet(string key, string @default = "")
    {
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT V FROM Meta WHERE K=@k";
            cmd.Parameters.AddWithValue("@k", key);
            var v = cmd.ExecuteScalar();
            return v == null || v is DBNull ? @default : Convert.ToString(v) ?? @default;
        }
        catch { return @default; }
    }

    public static void MetaSet(string key, string value)
    {
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "INSERT INTO Meta (K,V) VALUES (@k,@v) ON CONFLICT(K) DO UPDATE SET V=@v";
            cmd.Parameters.AddWithValue("@k", key);
            cmd.Parameters.AddWithValue("@v", value ?? "");
            cmd.ExecuteNonQuery();
        }
        catch { /* 指纹写不进去只影响"下次是否跳过同步"，不影响功能 */ }
    }

    // ====================================================================
    // 本单商品明细（收款成功后落库，便于对账"这一单卖了什么"）
    // ====================================================================

    public static void AddSaleItems(string orderNo, IEnumerable<CartLine> lines)
    {
        if (string.IsNullOrEmpty(orderNo)) return;
        try
        {
            var now = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss");
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var tx = conn.BeginTransaction();
            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = @"INSERT INTO SaleItems (OrderNo,Sku,Name,Price,Qty,Amount,Unit,GiftKind,CreatedAt)
                                VALUES (@o,@s,@n,@p,@q,@a,@u,@g,@c)";
            var po = cmd.Parameters.Add("@o", SqliteType.Text);
            var ps = cmd.Parameters.Add("@s", SqliteType.Text);
            var pn = cmd.Parameters.Add("@n", SqliteType.Text);
            var pp = cmd.Parameters.Add("@p", SqliteType.Real);
            var pq = cmd.Parameters.Add("@q", SqliteType.Real);
            var pa = cmd.Parameters.Add("@a", SqliteType.Real);
            var pu = cmd.Parameters.Add("@u", SqliteType.Text);
            var pg = cmd.Parameters.Add("@g", SqliteType.Text);
            var pc = cmd.Parameters.Add("@c", SqliteType.Text);

            foreach (var l in lines)
            {
                po.Value = orderNo;
                ps.Value = l.Sku ?? "";
                pn.Value = l.Name ?? "";
                pp.Value = (double)l.Price;
                pq.Value = (double)l.Qty;
                pa.Value = (double)l.Amount;
                pu.Value = l.Unit ?? "";
                // 赠送身份（v1.0.106）：本机流水窗 + 重打小票要靠它区分"送的"和"卖的"
                pg.Value = l.IsManualGift ? "manual" : (l.IsGift ? "promo" : "");
                pc.Value = now;
                cmd.ExecuteNonQuery();
            }
            tx.Commit();
        }
        catch { /* 明细落库失败不影响收款本身 */ }
    }

    /// <summary>某一单的商品明细摘要（收款记录窗口展示用）。</summary>
    public static List<string> GetSaleItems(string orderNo)
    {
        var list = new List<string>();
        if (string.IsNullOrEmpty(orderNo)) return list;
        try
        {
            using var conn = new SqliteConnection(ConnStr);
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT Name,Price,Qty,Amount,Unit,GiftKind FROM SaleItems WHERE OrderNo=@o ORDER BY Id";
            cmd.Parameters.AddWithValue("@o", orderNo);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                var name = r.IsDBNull(0) ? "" : r.GetString(0);
                var price = (decimal)r.GetDouble(1);
                var qty = (decimal)r.GetDouble(2);
                var amt = (decimal)r.GetDouble(3);
                var unit = r.IsDBNull(4) ? "" : r.GetString(4);
                var gift = r.IsDBNull(5) ? "" : r.GetString(5);
                // 赠品行给个显眼后缀：本机流水窗一眼能看出这单送出去过东西
                var mark = gift == "manual" ? "〔赠〕" : (gift.Length > 0 ? "〔赠品〕" : "");
                list.Add($"{name}{mark}  {price:0.00}×{Num.Fmt(qty)}{(unit.Length > 0 ? unit : "")} = {amt:0.00}");
            }
        }
        catch { }
        return list;
    }

    // ====================================================================
    // 挂单（暂存单，v93）
    // ====================================================================
    //
    //  没有收款的一整单先寄存到这里，取单时原样还原。
    //  · 挂单号（HoldNo）就是幂等键：同号重复写只更新，不会出现两张一样的挂单；
    //  · 删单是真删 —— 挂单本身不算账，删掉不影响收款记录；
    //  · 任何一步出错都吞掉并返回空/0，绝不能让"挂单"这个动作把收银台卡住。

    /// <summary>把一单挂起来；返回挂单号（失败返回空串）。</summary>
    public static string HoldAdd(HeldOrder h)
    {
        if (h == null) return "";
        try
        {
            if (h.HoldNo.Length == 0)
                h.HoldNo = "HG" + DateTime.Now.ToString("yyyyMMddHHmmss") + new Random().Next(100, 999);

            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO HeldOrders (HoldNo,TicketNo,MemberCard,MemberName,ItemCount,Total,Payload,CreatedAt,Remark)
                VALUES (@h,@t,@mc,@mn,@ic,@tt,@p,@c,@r)
                ON CONFLICT(HoldNo) DO UPDATE SET
                    TicketNo=@t, MemberCard=@mc, MemberName=@mn, ItemCount=@ic,
                    Total=@tt, Payload=@p, CreatedAt=@c, Remark=@r";
            cmd.Parameters.AddWithValue("@h", h.HoldNo);
            cmd.Parameters.AddWithValue("@t", h.TicketNo ?? "");
            cmd.Parameters.AddWithValue("@mc", h.MemberCard ?? "");
            cmd.Parameters.AddWithValue("@mn", h.MemberName ?? "");
            cmd.Parameters.AddWithValue("@ic", (double)h.ItemCount);
            cmd.Parameters.AddWithValue("@tt", (double)h.Total);
            cmd.Parameters.AddWithValue("@p", h.Payload ?? "");
            cmd.Parameters.AddWithValue("@c", h.CreatedAt.Length > 0 ? h.CreatedAt : DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            cmd.Parameters.AddWithValue("@r", h.Remark ?? "");
            cmd.ExecuteNonQuery();
            return h.HoldNo;
        }
        catch { return ""; }
    }

    /// <summary>全部挂单，最近的排前面（取单列表用）。</summary>
    public static List<HeldOrder> HoldList()
    {
        var list = new List<HeldOrder>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"SELECT Id,HoldNo,TicketNo,MemberCard,MemberName,ItemCount,Total,Payload,CreatedAt,Remark
                                FROM HeldOrders ORDER BY CreatedAt DESC, Id DESC";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new HeldOrder
                {
                    Id = r.GetInt32(0),
                    HoldNo = r.IsDBNull(1) ? "" : r.GetString(1),
                    TicketNo = r.IsDBNull(2) ? "" : r.GetString(2),
                    MemberCard = r.IsDBNull(3) ? "" : r.GetString(3),
                    MemberName = r.IsDBNull(4) ? "" : r.GetString(4),
                    ItemCount = (decimal)r.GetDouble(5),
                    Total = (decimal)r.GetDouble(6),
                    Payload = r.IsDBNull(7) ? "" : r.GetString(7),
                    CreatedAt = r.IsDBNull(8) ? "" : r.GetString(8),
                    Remark = r.IsDBNull(9) ? "" : r.GetString(9),
                });
            }
        }
        catch { }
        return list;
    }

    /// <summary>挂单张数（底栏徽标用；一张都没有时不显示徽标）。</summary>
    public static int HoldCount()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM HeldOrders";
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
        }
        catch { return 0; }
    }

    /// <summary>删掉一张挂单（取单成功后调，或收银员手动丢弃）。</summary>
    public static bool HoldDelete(string holdNo)
    {
        if (string.IsNullOrEmpty(holdNo)) return false;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM HeldOrders WHERE HoldNo=@h";
            cmd.Parameters.AddWithValue("@h", holdNo);
            return cmd.ExecuteNonQuery() > 0;
        }
        catch { return false; }
    }

    /// <summary>某张挂单的原始行（按挂单号取，取单时用；找不到返回 null）。</summary>
    public static HeldOrder? HoldGet(string holdNo)
    {
        if (string.IsNullOrEmpty(holdNo)) return null;
        try
        {
            return HoldList().FirstOrDefault(h => h.HoldNo == holdNo);
        }
        catch { return null; }
    }

    /// <summary>清掉基线之前挂的（调试期脏数据），返回清掉的张数。</summary>
    public static int HoldPurgeBefore(string sinceIso)
    {
        if (string.IsNullOrEmpty(sinceIso)) return 0;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM HeldOrders WHERE CreatedAt < @s";
            cmd.Parameters.AddWithValue("@s", sinceIso);
            return cmd.ExecuteNonQuery();
        }
        catch { return 0; }
    }

    // ====================================================================
    //  v94 收银日志（本机底账 + 待传队列）
    // ====================================================================

    /// <summary>本机最多留多少条日志（超了就把【已上传】的最老的删掉；没传的一条都不删）。</summary>
    private const int LogKeep = 20000;

    /// <summary>记一条日志（连同待上传的报文一起落库）。返回日志号，失败返回空串。</summary>
    public static string LogAdd(CashierLog l, string payload)
    {
        if (l == null || l.LogNo.Length == 0) return "";
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO CashierLogs
                    (LogNo,CashierCode,CashierName,DeviceNo,TicketNo,OrderNo,Type,Action,ActionName,Risk,
                     Sku,Barcode,GoodsName,QtyBefore,QtyAfter,PriceBefore,PriceAfter,TotalBefore,TotalAfter,
                     Diff,Detail,Extra,LogAt,Uploaded,Tries,LastTryAt,LastError,Payload)
                VALUES
                    (@no,@cc,@cn,@dv,@tk,@on,@ty,@ac,@an,@rk,
                     @sk,@bc,@gn,@qb,@qa,@pb,@pa,@tb,@ta,
                     @df,@dt,@ex,@la,0,0,'','',@pl)
                ON CONFLICT(LogNo) DO NOTHING";
            cmd.Parameters.AddWithValue("@no", l.LogNo);
            cmd.Parameters.AddWithValue("@cc", l.CashierCode ?? "");
            cmd.Parameters.AddWithValue("@cn", l.CashierName ?? "");
            cmd.Parameters.AddWithValue("@dv", l.DeviceNo ?? "");
            cmd.Parameters.AddWithValue("@tk", l.TicketNo ?? "");
            cmd.Parameters.AddWithValue("@on", l.OrderNo ?? "");
            cmd.Parameters.AddWithValue("@ty", l.Type ?? "");
            cmd.Parameters.AddWithValue("@ac", l.Action ?? "");
            cmd.Parameters.AddWithValue("@an", l.ActionName ?? "");
            cmd.Parameters.AddWithValue("@rk", l.Risk);
            cmd.Parameters.AddWithValue("@sk", l.Sku ?? "");
            cmd.Parameters.AddWithValue("@bc", l.Barcode ?? "");
            cmd.Parameters.AddWithValue("@gn", l.GoodsName ?? "");
            cmd.Parameters.AddWithValue("@qb", (double)l.QtyBefore);
            cmd.Parameters.AddWithValue("@qa", (double)l.QtyAfter);
            cmd.Parameters.AddWithValue("@pb", (double)l.PriceBefore);
            cmd.Parameters.AddWithValue("@pa", (double)l.PriceAfter);
            cmd.Parameters.AddWithValue("@tb", (double)l.TotalBefore);
            cmd.Parameters.AddWithValue("@ta", (double)l.TotalAfter);
            cmd.Parameters.AddWithValue("@df", (double)l.Diff);
            cmd.Parameters.AddWithValue("@dt", l.Detail ?? "");
            cmd.Parameters.AddWithValue("@ex", l.Extra ?? "");
            cmd.Parameters.AddWithValue("@la", l.LogAt ?? "");
            cmd.Parameters.AddWithValue("@pl", payload ?? "");
            // ON CONFLICT DO NOTHING：同一个日志号重复写入影响 0 行 —— 这时要返回空串，
            // 让调用方知道"没写进去"，而不是以为写成功了（补传重传大量重复，容易被这点误导）
            if (cmd.ExecuteNonQuery() <= 0) return "";

            LogTrim(conn);
            return l.LogNo;
        }
        catch { return ""; }
    }

    /// <summary>日志表瘦身：只删「已经传上去」的老记录，没上传的一条都不动。</summary>
    private static void LogTrim(SqliteConnection conn)
    {
        try
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"DELETE FROM CashierLogs WHERE Uploaded = 1 AND Id <= (
                                    SELECT MAX(Id) FROM CashierLogs
                                ) - @keep";
            cmd.Parameters.AddWithValue("@keep", LogKeep);
            cmd.ExecuteNonQuery();
        }
        catch { /* 瘦身失败无所谓，不影响记日志 */ }
    }

    /// <summary>
    /// 取待上传的日志（最近优先，最多 <paramref name="max"/> 条）。
    /// v96：可传 <paramref name="sinceIso"/> 只取"这个时刻之后"的 —— 上传开关打开时
    /// 以开启时间为界，之前的日志不补传（见 LogUploader.Flush）。
    /// </summary>
    public static List<KeyValuePair<string, string>> LogPendingPeek(int max = 200, string sinceIso = "")
    {
        var list = new List<KeyValuePair<string, string>>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            var sql = @"SELECT LogNo, Payload FROM CashierLogs
                        WHERE Uploaded = 0 AND Payload <> ''";
            if (!string.IsNullOrEmpty(sinceIso))
            {
                sql += " AND LogAt >= @s";
                cmd.Parameters.AddWithValue("@s", sinceIso);
            }
            sql += " ORDER BY Id ASC LIMIT " + Math.Max(1, max);
            cmd.CommandText = sql;
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new KeyValuePair<string, string>(r.GetString(0), r.IsDBNull(1) ? "" : r.GetString(1)));
            }
        }
        catch { }
        return list;
    }

    /// <summary>
    /// v96：把「上传开关打开之前」积压的日志标成"仅本机留存"（Uploaded=2）。
    ///
    /// 为什么不是删掉：需求方要的是"之前的忽略"，不是"之前的毁掉" ——
    /// 这些日志在本机库里照旧能查、在安装目录的文本文件里也有，
    /// 只是**不再往服务器推**（服务器只收开关打开之后的新日志，省流量也省服务器）。
    /// 返回被标记的条数（幂等：再调一次就是 0）。
    /// </summary>
    public static int LogMarkLocalOnlyBefore(string sinceIso)
    {
        if (string.IsNullOrEmpty(sinceIso)) return 0;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"UPDATE CashierLogs
                                SET Uploaded = 2, LastError = '上传开关打开前的日志：仅本机留存'
                                WHERE Uploaded = 0 AND LogAt < @s";
            cmd.Parameters.AddWithValue("@s", sinceIso);
            return cmd.ExecuteNonQuery();
        }
        catch { return 0; }
    }

    /// <summary>标记上传成功。</summary>
    public static void LogMarkDone(string logNo)
    {
        if (string.IsNullOrEmpty(logNo)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE CashierLogs SET Uploaded=1, LastError='' WHERE LogNo=@n";
            cmd.Parameters.AddWithValue("@n", logNo);
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>上传失败：记账次数与原因，等下次再传（日志永远留在本机，不会因为传不上去被丢掉）。</summary>
    public static void LogMarkFail(string logNo, string error)
    {
        if (string.IsNullOrEmpty(logNo)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"UPDATE CashierLogs SET Tries=Tries+1, LastTryAt=@t, LastError=@e WHERE LogNo=@n";
            cmd.Parameters.AddWithValue("@t", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            cmd.Parameters.AddWithValue("@e", (error ?? "").Length > 200 ? error!.Substring(0, 200) : (error ?? ""));
            cmd.Parameters.AddWithValue("@n", logNo);
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>待上传条数（状态栏 / 日志窗用）。v96：可只统计"起始时间之后"的（与实际上传口径一致）。</summary>
    public static int LogPendingCount(string sinceIso = "")
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            var sql = "SELECT COUNT(*) FROM CashierLogs WHERE Uploaded = 0 AND Payload <> ''";
            if (!string.IsNullOrEmpty(sinceIso))
            {
                sql += " AND LogAt >= @s";
                cmd.Parameters.AddWithValue("@s", sinceIso);
            }
            cmd.CommandText = sql;
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
        }
        catch { return 0; }
    }

    /// <summary>
    /// 查本机日志（本地日志窗用）。
    /// </summary>
    /// <param name="sinceIso">只看这个时刻之后的（空 = 不限）</param>
    /// <param name="riskOnly">true = 只看关注及以上</param>
    /// <param name="keyword">匹配商品名 / 小票号 / 说明</param>
    public static List<CashierLog> LogQuery(string sinceIso = "", bool riskOnly = false, string keyword = "", int max = 500)
    {
        var list = new List<CashierLog>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            var sql = "SELECT * FROM CashierLogs WHERE 1=1";
            if (!string.IsNullOrEmpty(sinceIso))
            {
                sql += " AND LogAt >= @s";
                cmd.Parameters.AddWithValue("@s", sinceIso);
            }
            if (riskOnly) sql += " AND Risk >= 1";
            if (!string.IsNullOrEmpty(keyword))
            {
                sql += " AND (GoodsName LIKE @k OR TicketNo LIKE @k OR Detail LIKE @k OR Sku LIKE @k)";
                cmd.Parameters.AddWithValue("@k", "%" + keyword + "%");
            }
            sql += " ORDER BY Id DESC LIMIT " + Math.Max(1, max);
            cmd.CommandText = sql;

            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new CashierLog
                {
                    Id = r.GetInt32(r.GetOrdinal("Id")),
                    LogNo = Str(r, "LogNo"),
                    CashierCode = Str(r, "CashierCode"),
                    CashierName = Str(r, "CashierName"),
                    DeviceNo = Str(r, "DeviceNo"),
                    TicketNo = Str(r, "TicketNo"),
                    OrderNo = Str(r, "OrderNo"),
                    Type = Str(r, "Type"),
                    Action = Str(r, "Action"),
                    ActionName = Str(r, "ActionName"),
                    Risk = r.GetInt32(r.GetOrdinal("Risk")),
                    Sku = Str(r, "Sku"),
                    Barcode = Str(r, "Barcode"),
                    GoodsName = Str(r, "GoodsName"),
                    QtyBefore = (decimal)r.GetDouble(r.GetOrdinal("QtyBefore")),
                    QtyAfter = (decimal)r.GetDouble(r.GetOrdinal("QtyAfter")),
                    PriceBefore = (decimal)r.GetDouble(r.GetOrdinal("PriceBefore")),
                    PriceAfter = (decimal)r.GetDouble(r.GetOrdinal("PriceAfter")),
                    TotalBefore = (decimal)r.GetDouble(r.GetOrdinal("TotalBefore")),
                    TotalAfter = (decimal)r.GetDouble(r.GetOrdinal("TotalAfter")),
                    Diff = (decimal)r.GetDouble(r.GetOrdinal("Diff")),
                    Detail = Str(r, "Detail"),
                    Extra = Str(r, "Extra"),
                    LogAt = Str(r, "LogAt"),
                    Uploaded = r.GetInt32(r.GetOrdinal("Uploaded")),
                    Tries = r.GetInt32(r.GetOrdinal("Tries")),
                    LastError = Str(r, "LastError"),
                });
            }
        }
        catch { }
        return list;
    }

    private static string Str(SqliteDataReader r, string col)
    {
        var i = r.GetOrdinal(col);
        return r.IsDBNull(i) ? "" : r.GetString(i);
    }

    /// <summary>本机日志概况（日志窗顶部三行小字）。v96：Pending 只统计"起始时间之后"的（与上传口径一致）。</summary>
    public static (int Total, int Risk, int Pending) LogStats(string sinceIso = "")
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            var sql = @"SELECT COUNT(*),
                               COALESCE(SUM(CASE WHEN Risk >= 1 THEN 1 ELSE 0 END),0),
                               COALESCE(SUM(CASE WHEN Uploaded = 0 AND Payload <> ''";
            if (!string.IsNullOrEmpty(sinceIso))
            {
                sql += " AND LogAt >= @s";
                cmd.Parameters.AddWithValue("@s", sinceIso);
            }
            sql += @" THEN 1 ELSE 0 END),0)
                        FROM CashierLogs";
            cmd.CommandText = sql;
            using var r = cmd.ExecuteReader();
            if (r.Read())
                return (r.GetInt32(0), r.GetInt32(1), r.GetInt32(2));
        }
        catch { }
        return (0, 0, 0);
    }

    /// <summary>v96：被标记为"仅本机留存"的条数（上传开关打开之前的日志，不给服务器补传）。</summary>
    public static int LogLocalOnlyCount()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM CashierLogs WHERE Uploaded = 2";
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
        }
        catch { return 0; }
    }

    /// <summary>清掉某个时刻之前的日志（配置基线清理调试期脏数据用）。</summary>
    public static int LogPurgeBefore(string sinceIso)
    {
        if (string.IsNullOrEmpty(sinceIso)) return 0;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM CashierLogs WHERE LogAt < @s";
            cmd.Parameters.AddWithValue("@s", sinceIso);
            return cmd.ExecuteNonQuery();
        }
        catch { return 0; }
    }

    // ====================================================================
    //  v100 出入库单 / 收支流水（离线优先 + 待传队列，BizStore/BizUploader 调）
    // ====================================================================
    //
    //  · 收银台先落本机（马上能开单、能对账），上传交给 BizUploader 在后台线程补传；
    //  · 断网/后台没升级/密钥没配 都不丢单；
    //  · Save 用 upsert 但**刻意不覆盖 Uploaded/DraftSynced/FailMsg**：
    //    本机审核（草稿→done）会再存一次，若把已同步标记抹掉，单据会被当成"没传过"反复重推。
    //    上传态只由 Mark 方法改动，上传链路是唯一权威。

    /// <summary>保存/覆盖一张出入库单（按 No）。</summary>
    public static void BizStockSave(StockBizDoc d)
    {
        if (d == null || string.IsNullOrWhiteSpace(d.No)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO BizStock (No,Type,BizType,Remark,Operator,Status,Lines,CreatedAt,AuditedAt,Uploaded,DraftSynced,FailMsg)
                VALUES (@no,@ty,@bt,@rm,@op,@st,@ln,@ca,@ad,@up,@ds,@fm)
                ON CONFLICT(No) DO UPDATE SET
                    Type=@ty, BizType=@bt, Remark=@rm, Operator=@op, Status=@st,
                    Lines=@ln, CreatedAt=@ca, AuditedAt=@ad";
            // 注意：冲突时不更新 Uploaded/DraftSynced/FailMsg —— 上传态只由 Mark 方法改，
            // 否则本机审核再存一次会把"已同步"清掉，单据被反复重推。
            cmd.Parameters.AddWithValue("@no", d.No);
            cmd.Parameters.AddWithValue("@ty", d.Type ?? "");
            cmd.Parameters.AddWithValue("@bt", d.BizType ?? "");
            cmd.Parameters.AddWithValue("@rm", d.Remark ?? "");
            cmd.Parameters.AddWithValue("@op", d.Operator ?? "");
            cmd.Parameters.AddWithValue("@st", d.Status ?? "draft");
            cmd.Parameters.AddWithValue("@ln", BizStore.LinesToJson(d.Lines));
            cmd.Parameters.AddWithValue("@ca", d.CreatedAt ?? "");
            cmd.Parameters.AddWithValue("@ad", d.AuditedAt ?? "");
            cmd.Parameters.AddWithValue("@up", d.Uploaded ? 1 : 0);
            cmd.Parameters.AddWithValue("@ds", d.DraftSynced ? 1 : 0);
            cmd.Parameters.AddWithValue("@fm", d.FailMsg ?? "");
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>按单号取一张出入库单（含反序列化的明细）；没有返回 null。</summary>
    public static StockBizDoc? BizStockGet(string no)
    {
        if (string.IsNullOrEmpty(no)) return null;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT * FROM BizStock WHERE No=@n";
            cmd.Parameters.AddWithValue("@n", no);
            using var r = cmd.ExecuteReader();
            if (r.Read()) return BizStockFromReader(r);
        }
        catch { }
        return null;
    }

    /// <summary>出入库单列表（按 CreatedAt 倒序，最多 max 张）。</summary>
    public static List<StockBizDoc> BizStockList(int max = 300)
    {
        var list = new List<StockBizDoc>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT * FROM BizStock ORDER BY CreatedAt DESC, No DESC LIMIT " + Math.Max(1, max);
            using var r = cmd.ExecuteReader();
            while (r.Read()) list.Add(BizStockFromReader(r));
        }
        catch { }
        return list;
    }

    /// <summary>删本机一条出入库记录（调用方保证只对草稿调）。</summary>
    public static void BizStockDelete(string no)
    {
        if (string.IsNullOrEmpty(no)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "DELETE FROM BizStock WHERE No=@n";
            cmd.Parameters.AddWithValue("@n", no);
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>取待上传的出入库单（老单先传）。含两类：未传过的 + 草稿已传但已审核待补 audit 的。</summary>
    public static List<StockBizDoc> BizStockNeedPush(int max = 20)
    {
        var list = new List<StockBizDoc>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"SELECT * FROM BizStock
                                WHERE (Uploaded = 0) OR (Uploaded = 1 AND DraftSynced = 1 AND Status = 'done')
                                ORDER BY CreatedAt ASC, No ASC LIMIT " + Math.Max(1, max);
            using var r = cmd.ExecuteReader();
            while (r.Read()) list.Add(BizStockFromReader(r));
        }
        catch { }
        return list;
    }

    /// <summary>
    /// 标记一张出入库单已同步。
    /// 草稿提交成功传 true（保留 Status='draft'，等本机审核后走 audit）；
    /// 已审提交 / audit 成功传 true 但本机状态已是 'done' → 内部归位成终态（清 DraftSynced），
    /// 否则会被 BizStockNeedPush 当成"待审核补传"无限重推。
    /// </summary>
    public static void BizStockMarkUploaded(string no, bool draftSynced)
    {
        if (string.IsNullOrEmpty(no)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE BizStock SET Uploaded=1, DraftSynced=@ds, FailMsg='' WHERE No=@n";
            cmd.Parameters.AddWithValue("@ds", draftSynced ? 1 : 0);
            cmd.Parameters.AddWithValue("@n", no);
            cmd.ExecuteNonQuery();

            // 本机已审核（Status='done'）的单就是终态，必须清掉 DraftSynced
            using var fix = conn.CreateCommand();
            fix.CommandText = "UPDATE BizStock SET DraftSynced=0 WHERE No=@n AND Status='done'";
            fix.Parameters.AddWithValue("@n", no);
            fix.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>记一次出入库上传失败（留队列下次再试，FailMsg 给人看)。</summary>
    public static void BizStockMarkFail(string no, string msg)
    {
        if (string.IsNullOrEmpty(no)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE BizStock SET FailMsg=@e WHERE No=@n";
            cmd.Parameters.AddWithValue("@e", (msg ?? "").Length > 300 ? msg!.Substring(0, 300) : (msg ?? ""));
            cmd.Parameters.AddWithValue("@n", no);
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>出入库里还没同步上去的条数（含"草稿已传、待审核补传"的）。</summary>
    public static int BizStockPendingCount()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM BizStock WHERE (Uploaded = 0) OR (Uploaded = 1 AND DraftSynced = 1 AND Status = 'done')";
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
        }
        catch { return 0; }
    }

    /// <summary>保存/覆盖一笔收支流水（按 No）。</summary>
    public static void BizFinanceSave(FinanceEntry e)
    {
        if (e == null || string.IsNullOrWhiteSpace(e.No)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = @"
                INSERT INTO BizFinance (No,Direction,TypeId,TypeName,AmountCents,Method,MethodName,Remark,Operator,Status,BizDate,CreatedAt,Uploaded,FailMsg)
                VALUES (@no,@dir,@tid,@tnm,@amt,@mth,@mnm,@rm,@op,@st,@bd,@ca,@up,@fm)
                ON CONFLICT(No) DO UPDATE SET
                    Direction=@dir, TypeId=@tid, TypeName=@tnm, AmountCents=@amt, Method=@mth,
                    MethodName=@mnm, Remark=@rm, Operator=@op, Status=@st, BizDate=@bd, CreatedAt=@ca";
            // 同样：冲突时不覆盖 Uploaded/FailMsg（上传态只由 Mark 改）
            cmd.Parameters.AddWithValue("@no", e.No);
            cmd.Parameters.AddWithValue("@dir", e.Direction ?? "in");
            cmd.Parameters.AddWithValue("@tid", e.TypeId);
            cmd.Parameters.AddWithValue("@tnm", e.TypeName ?? "");
            cmd.Parameters.AddWithValue("@amt", e.AmountCents);
            cmd.Parameters.AddWithValue("@mth", e.Method ?? "cash");
            cmd.Parameters.AddWithValue("@mnm", e.MethodName ?? "现金");
            cmd.Parameters.AddWithValue("@rm", e.Remark ?? "");
            cmd.Parameters.AddWithValue("@op", e.Operator ?? "");
            cmd.Parameters.AddWithValue("@st", e.Status ?? "done");
            cmd.Parameters.AddWithValue("@bd", e.BizDate ?? "");
            cmd.Parameters.AddWithValue("@ca", e.CreatedAt ?? "");
            cmd.Parameters.AddWithValue("@up", e.Uploaded ? 1 : 0);
            cmd.Parameters.AddWithValue("@fm", e.FailMsg ?? "");
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>按单号取一笔收支流水；没有返回 null。</summary>
    public static FinanceEntry? BizFinanceGet(string no)
    {
        if (string.IsNullOrEmpty(no)) return null;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT * FROM BizFinance WHERE No=@n";
            cmd.Parameters.AddWithValue("@n", no);
            using var r = cmd.ExecuteReader();
            if (r.Read()) return BizFinanceFromReader(r);
        }
        catch { }
        return null;
    }

    /// <summary>收支流水列表（按 CreatedAt 倒序，最多 max 笔）。</summary>
    public static List<FinanceEntry> BizFinanceList(int max = 300)
    {
        var list = new List<FinanceEntry>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT * FROM BizFinance ORDER BY CreatedAt DESC, No DESC LIMIT " + Math.Max(1, max);
            using var r = cmd.ExecuteReader();
            while (r.Read()) list.Add(BizFinanceFromReader(r));
        }
        catch { }
        return list;
    }

    /// <summary>取待上传的收支（未传过的，老单先传）。</summary>
    public static List<FinanceEntry> BizFinanceNeedPush(int max = 20)
    {
        var list = new List<FinanceEntry>();
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT * FROM BizFinance WHERE Uploaded = 0 ORDER BY CreatedAt ASC, No ASC LIMIT " + Math.Max(1, max);
            using var r = cmd.ExecuteReader();
            while (r.Read()) list.Add(BizFinanceFromReader(r));
        }
        catch { }
        return list;
    }

    /// <summary>标记一笔收支已同步（清 FailMsg）。</summary>
    public static void BizFinanceMarkUploaded(string no)
    {
        if (string.IsNullOrEmpty(no)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE BizFinance SET Uploaded=1, FailMsg='' WHERE No=@n";
            cmd.Parameters.AddWithValue("@n", no);
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>记一次收支上传失败（留队列下次再试）。</summary>
    public static void BizFinanceMarkFail(string no, string msg)
    {
        if (string.IsNullOrEmpty(no)) return;
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE BizFinance SET FailMsg=@e WHERE No=@n";
            cmd.Parameters.AddWithValue("@e", (msg ?? "").Length > 300 ? msg!.Substring(0, 300) : (msg ?? ""));
            cmd.Parameters.AddWithValue("@n", no);
            cmd.ExecuteNonQuery();
        }
        catch { }
    }

    /// <summary>收支里还没同步上去的笔数。</summary>
    public static int BizFinancePendingCount()
    {
        try
        {
            using var conn = Open();
            conn.Open();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT COUNT(*) FROM BizFinance WHERE Uploaded = 0";
            return Convert.ToInt32(cmd.ExecuteScalar() ?? 0);
        }
        catch { return 0; }
    }

    // ---- 出入库单 / 收支 行映射（集中一处，读写出错只影响这一张单，绝不连坐）----

    private static StockBizDoc BizStockFromReader(SqliteDataReader r)
    {
        return new StockBizDoc
        {
            No = Str(r, "No"),
            Type = Str(r, "Type"),
            BizType = Str(r, "BizType"),
            Remark = Str(r, "Remark"),
            Operator = Str(r, "Operator"),
            Status = Str(r, "Status"),
            Lines = BizStore.LinesFromJson(Str(r, "Lines")),
            CreatedAt = Str(r, "CreatedAt"),
            AuditedAt = Str(r, "AuditedAt"),
            Uploaded = Int(r, "Uploaded") != 0,
            DraftSynced = Int(r, "DraftSynced") != 0,
            FailMsg = Str(r, "FailMsg"),
        };
    }

    private static FinanceEntry BizFinanceFromReader(SqliteDataReader r)
    {
        return new FinanceEntry
        {
            No = Str(r, "No"),
            Direction = Str(r, "Direction"),
            TypeId = Int(r, "TypeId"),
            TypeName = Str(r, "TypeName"),
            AmountCents = Int(r, "AmountCents"),
            Method = Str(r, "Method"),
            MethodName = Str(r, "MethodName"),
            Remark = Str(r, "Remark"),
            Operator = Str(r, "Operator"),
            Status = Str(r, "Status"),
            BizDate = Str(r, "BizDate"),
            CreatedAt = Str(r, "CreatedAt"),
            Uploaded = Int(r, "Uploaded") != 0,
            FailMsg = Str(r, "FailMsg"),
        };
    }

    /// <summary>读一个 INTEGER 列（null/DBNull → 0），映射 Uploaded/DraftSynced 用。</summary>
    private static int Int(SqliteDataReader r, string col)
    {
        var i = r.GetOrdinal(col);
        var v = r.GetValue(i);
        return (v == null || v is DBNull) ? 0 : Convert.ToInt32(v);
    }
}
