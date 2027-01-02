using System;
using System.Collections.Generic;

namespace MiLiCashier;

/// <summary>一条快捷键：功能 id + 中文名 + 出厂默认键 + 当前生效的键。</summary>
public sealed class HotKeyItem
{
    public string Id { get; init; } = "";
    public string Name { get; init; } = "";
    public string DefaultKey { get; init; } = "";
    public string Key { get; init; } = "";
}

/// <summary>
/// 收银台快捷键表（v111 新增）。
///
/// 为什么单独抽一个类，而不是各处直接读 <see cref="UiSettings"/> 的字符串：
///   需求方的要求是「修改了快捷键，图标对应的字母也更改」—— 也就是说
///   **同一个字母会同时出现在四个地方**：① 真正的按键监听、② 底部功能条的徽标、
///   ③ 中间快捷键窄条、④ 设置窗里的列表。任何一处自己拼字母，
///   迟早出现「按键生效了但界面上还写着老字母」。
///   这里做成唯一的读取口，四处都调它，就不会打架。
///
/// ★ 铁律：字母类快捷键（会员/挂单/商品/工作台/兑奖）**必须互不相同**，
///   而且必须是 A~Z 单个字母 —— 单字母才好记、才好印在按钮上。
///   「结算」是特例：只允许 Enter / 空格，不参与字母去重。
/// </summary>
public static class HotKeys
{
    public const string Member = "member";
    public const string Hold   = "hold";
    public const string Goods  = "goods";
    public const string Work   = "work";
    public const string Prize  = "prize";
    public const string Settle = "settle";

    /// <summary>字母类快捷键的功能顺序（也是设置窗里的显示顺序）。</summary>
    private static readonly string[] LetterIds = { Member, Hold, Goods, Work, Prize };

    /// <summary>全部快捷键（按显示顺序），键值取自当前设置。</summary>
    public static List<HotKeyItem> All(UiSettings ui)
    {
        var list = new List<HotKeyItem>();
        foreach (var id in LetterIds)
            list.Add(new HotKeyItem { Id = id, Name = NameOf(id), DefaultKey = DefaultOf(id), Key = Get(ui, id) });
        list.Add(new HotKeyItem { Id = Settle, Name = NameOf(Settle), DefaultKey = "Enter", Key = Get(ui, Settle) });
        return list;
    }

    public static string NameOf(string id) => id switch
    {
        Member => "会员",
        Hold   => "挂单",
        Goods  => "商品查找",
        Work   => "工作台",
        Prize  => "兑奖",
        Settle => "结算",
        _      => id,
    };

    public static string DefaultOf(string id) => id switch
    {
        Member => "M",
        Hold   => "G",
        Goods  => "F",
        Work   => "W",
        Prize  => "H",
        Settle => "Enter",
        _      => "",
    };

    /// <summary>读某个功能当前生效的键。</summary>
    public static string Get(UiSettings ui, string id) => id switch
    {
        Member => ui.KeyMember,
        Hold   => ui.KeyHold,
        Goods  => ui.KeyGoods,
        Work   => ui.KeyWork,
        Prize  => ui.KeyPrize,
        Settle => ui.KeySettle,
        _      => "",
    };

    /// <summary>写回某个功能的键（调用方负责先过 <see cref="IsFree"/> 判重）。</summary>
    public static void Set(UiSettings ui, string id, string key)
    {
        switch (id)
        {
            case Member: ui.KeyMember = key; break;
            case Hold:   ui.KeyHold   = key; break;
            case Goods:  ui.KeyGoods  = key; break;
            case Work:   ui.KeyWork   = key; break;
            case Prize:  ui.KeyPrize  = key; break;
            case Settle: ui.KeySettle = key; break;
        }
    }

    /// <summary>
    /// 界面用的标签：会员键是 M 时返回「M 会员」；关了字母快捷键就只返回「会员」。
    /// （底部功能条、快捷键窄条都用这个，改键后自动跟着变。）
    /// </summary>
    public static string LabelOf(UiSettings ui, string id)
    {
        var cn = NameOf(id);
        if (!ui.LetterKeysOn) return cn;
        var k = Get(ui, id);
        return k.Length == 0 ? cn : k + " " + cn;
    }

    /// <summary>只取字母那一部分（快捷键盘面用），关了字母键或不是字母键返回空串。</summary>
    public static string LetterOf(UiSettings ui, string id)
    {
        if (!ui.LetterKeysOn) return "";
        var k = Get(ui, id);
        return (k.Length == 1 && char.IsLetter(k[0])) ? k : "";
    }

    /// <summary>
    /// 这个功能要不要在按钮上显示键位提示（v1.0.36，需求方 2026-09-23）。
    ///
    /// 「不启用快捷键，按钮的提示文字就删除，比如 M 会员，不启用快捷键，就只有会员两个字。」
    /// → 字母类（会员/挂单/商品/工作台/兑奖）：关了字母键就整块不显示；
    /// → 结算：**跟着同一个开关走** —— 键位提示区是同一套 UI，
    ///   字母键关了却还杵一个「Enter」，用户看着就是"说好的不显示提示呢"。
    /// </summary>
    public static bool HasChipHint(UiSettings ui, string id)
    {
        if (!ui.LetterKeysOn) return false;
        var k = Get(ui, id);
        if (id == Settle) return k.Length > 0;              // Enter / Space 也算提示
        return k.Length == 1 && char.IsLetter(k[0]);
    }

    /// <summary>
    /// 某个字母归哪个功能；没被占用返回空串。
    /// 收银台的字母键监听走这里 —— 改键之后判定自动跟着变。
    /// </summary>
    public static string IdOfLetter(UiSettings ui, char letter)
    {
        if (!ui.LetterKeysOn) return "";
        if (!char.IsLetter(letter)) return "";
        var L = char.ToUpperInvariant(letter);
        foreach (var id in LetterIds)
        {
            var k = Get(ui, id);
            if (k.Length == 1 && char.ToUpperInvariant(k[0]) == L) return id;
        }
        return "";
    }

    /// <summary>这个字母能不能给 id 用（已被别的功能占用则 false；重复设成自己当前的键允许）。</summary>
    public static bool IsFree(UiSettings ui, string id, string letter)
    {
        var L = char.ToUpperInvariant(letter.Length > 0 ? letter[0] : ' ');
        foreach (var other in LetterIds)
        {
            if (other == id) continue;
            var k = Get(ui, other);
            if (k.Length == 1 && char.ToUpperInvariant(k[0]) == L) return false;
        }
        return true;
    }

    /// <summary>清洗一个键值：字母类只留单个 A~Z（大写）；结算键只留 Enter / Space。</summary>
    public static string Clean(string id, string? raw)
    {
        var s = (raw ?? "").Trim();
        if (id == Settle)
        {
            if (s.Equals("Space", StringComparison.OrdinalIgnoreCase) || s == "空格" || s == " ") return "Space";
            return "Enter";
        }
        if (s.Length == 0) return "";
        var c = s[0];
        if (!char.IsLetter(c)) return "";
        return char.ToUpperInvariant(c).ToString();
    }

    /// <summary>
    /// 把设置里的快捷键全部夹到合法状态：非法字符回默认、互相重复的挪到没被占用的字母。
    /// 每次 <see cref="UiSettings.Load"/> 都会跑一遍 —— 手改 JSON 写坏了也不会让按键失灵。
    /// </summary>
    public static void Normalize(UiSettings ui)
    {
        var used = new HashSet<string>(StringComparer.Ordinal);
        var picked = new List<KeyValuePair<string, string>>();

        foreach (var id in LetterIds)
        {
            var v = Clean(id, Get(ui, id));
            if (v.Length == 0 || used.Contains(v)) v = PickFree(used, DefaultOf(id));
            used.Add(v);
            picked.Add(new KeyValuePair<string, string>(id, v));
        }
        foreach (var kv in picked) Set(ui, kv.Key, kv.Value);

        ui.KeySettle = Clean(Settle, ui.KeySettle);
    }

    /// <summary>从默认字母开始找一个没被占用的字母（A~Z 兜底；都占满就回默认，实际不会发生）。</summary>
    private static string PickFree(HashSet<string> used, string prefer)
    {
        if (prefer.Length == 1 && !used.Contains(prefer)) return prefer;
        for (var c = 'A'; c <= 'Z'; c++)
        {
            var s = c.ToString();
            if (!used.Contains(s)) return s;
        }
        return prefer.Length == 1 ? prefer : "M";
    }
}
