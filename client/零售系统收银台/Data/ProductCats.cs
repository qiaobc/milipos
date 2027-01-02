using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiCashier.Data;

/// <summary>
/// 本机保存的【商品类别】列表（扫码建档的下拉用）。
///
/// 来源两处，按优先级：
///   1. 同步商品时拉的 <c>GET /api/pos/categories</c>（全量，带分类码 code 和层级 parent_id）→ 存 Meta
///   2. 本机档案里出现过的类别（兜底：接口不在 / 断网 / 还没同步过）
///
/// ★ 为什么要存下来：建档必须选类别（需求方定的必填项），而收银台是**离线优先**的 ——
///   不能每次建档都去问后台"有哪些类别"。同步一次就落盘，之后断网也能建档。
/// </summary>
public static class ProductCats
{
    /// <summary>Meta 表里的键。</summary>
    public const string MetaKey = "product_cats";

    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    /// <summary>把后台下发的类别存起来（同步时调）。空列表不覆盖旧的 —— 宁可留着过期的也用得上。</summary>
    public static void Save(IEnumerable<CatOption> cats)
    {
        try
        {
            var list = (cats ?? Enumerable.Empty<CatOption>())
                .Where(c => c != null && c.Id > 0)
                .Select(c => new CatDto { Id = c.Id, Code = c.Code ?? "", Name = c.Name ?? "", Path = c.Path ?? "" })
                .ToList();
            if (list.Count == 0) return;
            AppDb.MetaSet(MetaKey, JsonSerializer.Serialize(list));
        }
        catch
        {
            // 存不下不影响收银：建档下拉退回"从本机档案推导"那条路
        }
    }

    /// <summary>取类别列表（后台存的那份优先，没有就从本机档案推导），按名称排序。</summary>
    public static List<CatOption> Load()
    {
        var list = LoadSaved();
        if (list.Count == 0) list = FromLocalProducts();

        return list
            .Where(c => c.Id > 0)
            .OrderBy(c => c.Code ?? "", StringComparer.Ordinal)
            .ThenBy(c => c.Name ?? "", StringComparer.CurrentCulture)
            .ToList();
    }

    /// <summary>只要同步下来的那份（诊断/测试用；不像 <see cref="Load"/> 那样兜底）。</summary>
    public static List<CatOption> LoadSaved()
    {
        var list = new List<CatOption>();
        try
        {
            var raw = AppDb.MetaGet(MetaKey, "");
            if (string.IsNullOrWhiteSpace(raw)) return list;
            var arr = JsonSerializer.Deserialize<List<CatDto>>(raw, Json);
            if (arr == null) return list;
            foreach (var d in arr)
            {
                if (d.Id <= 0) continue;
                list.Add(new CatOption
                {
                    Id = d.Id,
                    Code = (d.Code ?? "").Trim(),
                    Name = (d.Name ?? "").Trim(),
                    Path = (d.Path ?? "").Trim(),
                });
            }
        }
        catch
        {
            // 解析不了就当没有（下拉退回兜底），绝不让建档窗打不开
        }
        return list;
    }

    /// <summary>兜底：从本机商品档案里把出现过的类别收集出来（老机器没存过类别列表时用）。</summary>
    private static List<CatOption> FromLocalProducts()
    {
        var map = new Dictionary<int, CatOption>();
        void Take(IEnumerable<Models.Product> items)
        {
            foreach (var p in items)
            {
                if (p.CatId <= 0 || map.ContainsKey(p.CatId)) continue;
                var n = (p.CatName ?? "").Trim();
                if (n.Length == 0 || n == "已停售") continue;   // 禁售商品挂的是内部类别，不能拿来建档
                map[p.CatId] = new CatOption { Id = p.CatId, Code = "", Name = n };
            }
        }
        try
        {
            Take(AppDb.GetAllProducts());
            Take(AppDb.GetBlockedProducts());
        }
        catch
        {
            // 读不到就返回空列表，建档窗会提示"先到后台建分类"
        }
        return map.Values.ToList();
    }

    private sealed class CatDto
    {
        [JsonPropertyName("id")] public int Id { get; set; }
        [JsonPropertyName("code")] public string? Code { get; set; }
        [JsonPropertyName("name")] public string? Name { get; set; }
        /// <summary>层级显示路径（v1.0.99 新增；老存档没有这个 key → 空串，显示退回 Name）。</summary>
        [JsonPropertyName("path")] public string? Path { get; set; }
    }
}
