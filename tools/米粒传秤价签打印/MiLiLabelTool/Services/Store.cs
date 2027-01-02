using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using MiLiLabelTool.Models;
using Microsoft.Data.Sqlite;

namespace MiLiLabelTool.Services
{
    /// <summary>本机数据（便携单目录）：exe 同级 data\label.db</summary>
    public static class Store
    {
        public static string DataDir { get; } = Path.Combine(AppContext.BaseDirectory, "data");
        public static string DbPath { get; } = Path.Combine(DataDir, "label.db");
        private static string Conn => "Data Source=" + DbPath;
        private static bool _ready;

        public static void Init()
        {
            if (_ready) return;
            Directory.CreateDirectory(DataDir);
            using var c = new SqliteConnection(Conn);
            c.Open();
            Exec(c, @"CREATE TABLE IF NOT EXISTS templates(id TEXT PRIMARY KEY, name TEXT, width REAL, height REAL, json TEXT, updated TEXT)");
            Exec(c, @"CREATE TABLE IF NOT EXISTS devices(id TEXT PRIMARY KEY, name TEXT, json TEXT)");
            Exec(c, @"CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, src TEXT, target TEXT, total INTEGER, ok INTEGER, fail INTEGER, user TEXT, started TEXT, ended TEXT, msg TEXT)");
            Exec(c, @"CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT)");
            Exec(c, @"CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY, data TEXT)");

            if (Count(c, "templates") == 0) SeedTemplates(c);
            if (Count(c, "products") == 0) SeedProducts(c);
            if (Count(c, "devices") == 0) SeedDevices(c);
            _ready = true;
        }

        private static void Exec(SqliteConnection c, string sql, params (string, object?)[] ps)
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = sql;
            foreach (var (k, v) in ps) cmd.Parameters.AddWithValue(k, v ?? DBNull.Value);
            cmd.ExecuteNonQuery();
        }

        private static long Count(SqliteConnection c, string table)
        {
            using var cmd = c.CreateCommand();
            cmd.CommandText = $"SELECT COUNT(*) FROM {table}";
            return (long)(cmd.ExecuteScalar() ?? 0L);
        }

        // ---------------- 模板 ----------------
        public static List<LabelTemplate> LoadTemplates()
        {
            var list = new List<LabelTemplate>();
            using var c = new SqliteConnection(Conn); c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT json FROM templates ORDER BY updated DESC";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                try { list.Add(JsonSerializer.Deserialize<LabelTemplate>(r.GetString(0), LabelElement.JsonOpts)!); } catch { }
            }
            return list;
        }

        public static void SaveTemplate(LabelTemplate t)
        {
            using var c = new SqliteConnection(Conn); c.Open();
            Exec(c, "INSERT INTO templates(id,name,width,height,json,updated) VALUES($i,$n,$w,$h,$j,$u) " +
                    "ON CONFLICT(id) DO UPDATE SET name=$n,width=$w,height=$h,json=$j,updated=$u",
                ("$i", t.Id), ("$n", t.Name), ("$w", t.WidthMm), ("$h", t.HeightMm),
                ("$j", JsonSerializer.Serialize(t, LabelElement.JsonOpts)), ("$u", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")));
        }

        public static void DeleteTemplate(string id)
        {
            using var c = new SqliteConnection(Conn); c.Open();
            Exec(c, "DELETE FROM templates WHERE id=$i", ("$i", id));
        }

        // ---------------- 设备 ----------------
        public static List<ScaleDevice> LoadDevices()
        {
            var list = new List<ScaleDevice>();
            using var c = new SqliteConnection(Conn); c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT json FROM devices ORDER BY name";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                try { list.Add(JsonSerializer.Deserialize<ScaleDevice>(r.GetString(0), LabelElement.JsonOpts)!); } catch { }
            }
            return list;
        }

        public static void SaveDevice(ScaleDevice d)
        {
            using var c = new SqliteConnection(Conn); c.Open();
            Exec(c, "INSERT INTO devices(id,name,json) VALUES($i,$n,$j) ON CONFLICT(id) DO UPDATE SET name=$n,json=$j",
                ("$i", d.Id), ("$n", d.Name), ("$j", JsonSerializer.Serialize(d, LabelElement.JsonOpts)));
        }

        public static void DeleteDevice(string id)
        {
            using var c = new SqliteConnection(Conn); c.Open();
            Exec(c, "DELETE FROM devices WHERE id=$i", ("$i", id));
        }

        // ---------------- 商品缓存 ----------------
        public static List<LabelData> LoadProducts()
        {
            var list = new List<LabelData>();
            using var c = new SqliteConnection(Conn); c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT data FROM products";
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                try { list.Add(JsonSerializer.Deserialize<LabelData>(r.GetString(0), LabelElement.JsonOpts)!); } catch { }
            }
            return list;
        }

        /// <summary>整批替换本机商品缓存（从后台同步时用）</summary>
        public static void SaveProducts(IEnumerable<LabelData> items)
        {
            var list = items.Where(x => !string.IsNullOrWhiteSpace(x.条码)).GroupBy(x => x.条码).Select(g => g.First()).ToList();
            if (list.Count == 0) return;
            using var c = new SqliteConnection(Conn); c.Open();
            using var tx = c.BeginTransaction();
            Exec(c, "DELETE FROM products");
            foreach (var p in list)
            {
                Exec(c, "INSERT INTO products(id,data) VALUES($i,$d)",
                    ("$i", string.IsNullOrEmpty(p.货号) ? p.条码 : p.货号), ("$d", JsonSerializer.Serialize(p, LabelElement.JsonOpts)));
            }
            tx.Commit();
        }

        // ---------------- 任务 ----------------
        public static void AddTask(string kind, string src, string target, int total, int ok, int fail, string msg)
        {
            using var c = new SqliteConnection(Conn); c.Open();
            Exec(c, "INSERT INTO tasks(kind,src,target,total,ok,fail,user,started,ended,msg) VALUES($k,$s,$t,$n,$o,$f,$u,$st,$en,$m)",
                ("$k", kind), ("$s", src), ("$t", target), ("$n", total), ("$o", ok), ("$f", fail),
                ("$u", Environment.UserName), ("$st", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")),
                ("$en", DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss")), ("$m", msg));
        }

        public static List<string[]> LoadTasks(int limit = 200)
        {
            var list = new List<string[]>();
            using var c = new SqliteConnection(Conn); c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT kind,src,target,total,ok,fail,user,ended,msg FROM tasks ORDER BY id DESC LIMIT $l";
            cmd.Parameters.AddWithValue("$l", limit);
            using var r = cmd.ExecuteReader();
            while (r.Read())
            {
                list.Add(new[]
                {
                    r.IsDBNull(0)?"":r.GetString(0), r.IsDBNull(1)?"":r.GetString(1), r.IsDBNull(2)?"":r.GetString(2),
                    r.IsDBNull(3)?"0":r.GetInt32(3).ToString(), r.IsDBNull(4)?"0":r.GetInt32(4).ToString(),
                    r.IsDBNull(5)?"0":r.GetInt32(5).ToString(), r.IsDBNull(6)?"":r.GetString(6),
                    r.IsDBNull(7)?"":r.GetString(7), r.IsDBNull(8)?"":r.GetString(8)
                });
            }
            return list;
        }

        // ---------------- 设置 ----------------
        public static string Get(string key, string def = "")
        {
            Init();
            using var c = new SqliteConnection(Conn); c.Open();
            using var cmd = c.CreateCommand();
            cmd.CommandText = "SELECT value FROM settings WHERE key=$k";
            cmd.Parameters.AddWithValue("$k", key);
            var v = cmd.ExecuteScalar();
            return v?.ToString() ?? def;
        }

        public static void Set(string key, string value)
        {
            Init();
            using var c = new SqliteConnection(Conn); c.Open();
            Exec(c, "INSERT INTO settings(key,value) VALUES($k,$v) ON CONFLICT(key) DO UPDATE SET value=$v", ("$k", key), ("$v", value));
        }

        // ---------------- 种子数据 ----------------
        private static void SeedDevices(SqliteConnection c)
        {
            var ds = new List<ScaleDevice>
            {
                new() { Name="1号秤 · 水果区", Brand="大华", Model="TMA07", Protocol="大华 PLU 网口", Comm="网口", Ip="192.168.1.201", Port=5002 },
                new() { Name="2号秤 · 蔬菜区", Brand="托利多", Model="bPlus", Protocol="托利多 bPlus DLL", Comm="网口", Ip="192.168.1.202", Port=3001 }
            };
            foreach (var d in ds)
            {
                Exec(c, "INSERT INTO devices(id,name,json) VALUES($i,$n,$j)",
                    ("$i", d.Id), ("$n", d.Name), ("$j", JsonSerializer.Serialize(d, LabelElement.JsonOpts)));
            }
        }

        private static void SeedProducts(SqliteConnection c)
        {
            var ps = new List<LabelData>
            {
                new() { 商品名称="山东富士苹果 一级", 条码="2201234567890", 货号="SP0001", 规格="散装", 单位="kg", 产地="山东烟台", 零售价="12.80", 会员价="11.90", 按斤价="6.40", 原价="15.80", 拼音="SD FUSHI PINGGUO", 部门="生鲜 / 水果" },
                new() { 商品名称="海南香蕉", 条码="2201234567891", 货号="SP0002", 规格="散装", 单位="kg", 产地="海南", 零售价="7.98", 会员价="7.20", 按斤价="3.99", 原价="9.80", 拼音="HAINAN XIANGJIAO", 部门="生鲜 / 水果" },
                new() { 商品名称="本地小油菜", 条码="2201234567892", 货号="SP0003", 规格="散装", 单位="kg", 产地="山东临沂", 零售价="5.60", 会员价="5.20", 按斤价="2.80", 原价="6.80", 拼音="BENDI XIAOYOUCAI", 部门="生鲜 / 蔬菜" },
                new() { 商品名称="散装土鸡蛋", 条码="2201234567893", 货号="SP0004", 规格="散装", 单位="kg", 产地="山东沂南", 零售价="13.60", 会员价="12.80", 按斤价="6.80", 原价="15.00", 拼音="TUJIDAN", 部门="生鲜 / 蛋品" },
                new() { 商品名称="东北珍珠米 5kg", 条码="6901234567894", 货号="SP0005", 规格="5kg/袋", 单位="件", 产地="黑龙江", 零售价="39.90", 会员价="36.90", 按斤价="3.99", 原价="45.00", 拼音="DONGBEI ZHENZHUMI", 部门="粮油" }
            };
            foreach (var p in ps)
            {
                Exec(c, "INSERT INTO products(id,data) VALUES($i,$d)",
                    ("$i", p.货号), ("$d", JsonSerializer.Serialize(p, LabelElement.JsonOpts)));
            }
        }

        private static void SeedTemplates(SqliteConnection c)
        {
            var t1 = new LabelTemplate { Name = "60×40 生鲜价签（零售价+会员价）", WidthMm = 60, HeightMm = 40 };
            t1.Elements = new List<LabelElement>
            {
                new() { Type=ElementType.Text, Field="商品名称", X=3, Y=2.5, W=54, H=8, FontSizePt=13, Bold=true, Align=1, Z=1 },
                new() { Type=ElementType.Text, Field="规格", X=3, Y=10.5, W=26, H=4, FontSizePt=8, Align=0, Z=2 },
                new() { Type=ElementType.Text, Field="产地", X=31, Y=10.5, W=26, H=4, FontSizePt=8, Align=2, Z=3 },
                new() { Type=ElementType.Price, Text="{零售价}", X=3, Y=15, W=36, H=13, FontSizePt=30, Bold=true, Align=0, Z=4 },
                new() { Type=ElementType.Text, Text="元/500g", X=39, Y=21, W=18, H=5, FontSizePt=9, Align=2, Z=5 },
                new() { Type=ElementType.Text, Text="会员价 {会员价} 元", X=3, Y=28.5, W=54, H=5, FontSizePt=9, Bold=true, Align=0, Z=6 },
                new() { Type=ElementType.Barcode, Field="条码", X=3, Y=33.5, W=54, H=5, BarcodeKind="128", BarcodeHeight=5, ShowText=false, Z=7 }
            };
            Store.SaveTemplate(t1);
        }
    }
}
