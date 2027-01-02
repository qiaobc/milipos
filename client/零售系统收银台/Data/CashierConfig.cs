using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Text.Json;
using MiLiCashier.Payments;

namespace MiLiCashier.Data;

/// <summary>付款方式开关（官网后台「收银设置」控制）。关闭的方式在收银台上不显示。</summary>
public sealed class MethodSwitches
{
    public bool WeChat { get; set; } = true;
    public bool AliPay { get; set; } = true;
    public bool UnionPay { get; set; } = true;
    public bool Aggregate { get; set; } = true;
    public bool Balance { get; set; } = true;
    public bool Cash { get; set; } = true;

    public bool IsOn(PayMethod m) => m switch
    {
        PayMethod.WeChat => WeChat,
        PayMethod.AliPay => AliPay,
        PayMethod.UnionPay => UnionPay,
        PayMethod.Balance => Balance,
        PayMethod.Cash => Cash,
        _ => Aggregate
    };

    /// <summary>全关时兜底：后台配置读不到也不能把收银台弄成没法收款。</summary>
    public bool AnyOn => WeChat || AliPay || UnionPay || Aggregate || Balance || Cash;

    /// <summary>按字符串 key 判开关（v1.0.34：付款方式改成动态列表后，调用方手里往往只有 key）。</summary>
    public bool IsOnKey(string key) => (key ?? "") switch
    {
        "cash"      => Cash,
        "wechat"    => WeChat,
        "alipay"    => AliPay,
        "unionpay"  => UnionPay,
        "aggregate" => Aggregate,
        "balance"   => Balance,
        _           => true,   // 自定义方式（老后台下不下来）默认放行
    };

    /// <summary>
    /// 老后台（没下发 payMethods）时，用这组开关拼出默认的 6 个付款方式。
    /// 顺序和收银台一直以来的习惯一致：现金 / 聚合收款 / 微信 / 支付宝 / 银联 / 会员余额。
    /// </summary>
    public static List<PayChannel> Channels(MethodSwitches m)
    {
        m ??= new MethodSwitches();
        var all = new List<PayChannel>
        {
            new() { Key = "cash",      Name = "现金",       Kind = "cash",      Currency = "CNY", Symbol = "¥", Recharge = true },
            new() { Key = "aggregate", Name = "聚合收款",   Kind = "aggregate", Currency = "CNY", Symbol = "¥", Recharge = true },
            new() { Key = "wechat",    Name = "微信",       Kind = "other",     Currency = "CNY", Symbol = "¥", Recharge = true },
            new() { Key = "alipay",    Name = "支付宝",     Kind = "other",     Currency = "CNY", Symbol = "¥", Recharge = true },
            new() { Key = "unionpay",  Name = "银联云闪付", Kind = "other",     Currency = "CNY", Symbol = "¥", Recharge = true },
            new() { Key = "balance",   Name = "会员余额",   Kind = "balance",   Currency = "CNY", Symbol = "¥", Recharge = false },
        };
        var on = new List<PayChannel>();
        foreach (var c in all)
        {
            if (m.IsOnKey(c.Key)) on.Add(c);
        }
        return on.Count > 0 ? on : new List<PayChannel> { all[0] };
    }
}

/// <summary>
/// 一种付款方式（v1.0.34）。
///
/// 以前付款方式是 6 个写死的枚举 + 一组开关；现在由后台下发一个**有序列表**，
/// 收银台照这个列表铺格子 —— 名称、顺序、币种符号全由后台说了算，还能加自定义方式。
///
/// <see cref="Kind"/> 决定行为（**不要**按名字猜）：
///   cash      现金：算找零、参与店铺的现金取整
///   balance   会员余额：扣会员储值卡
///   aggregate 聚合收款：扫顾客码 / 被扫走巨彩付通道
///   other     其它：纯本地记账，不走任何支付通道（微信/支付宝/银行转账都算这类）
///
/// v1.0.35 多币种：<see cref="Rate"/> = 1 单位本币种值多少人民币（人民币恒 1）。
/// **账目一律人民币**，只在「显示」和「录入」两层折算 —— 报表 / 小票 / 交班 / 上报全不用改。
/// </summary>
public sealed class PayChannel
{
    /// <summary>唯一标识；内置的是 cash/wechat/alipay/unionpay/aggregate/balance，自定义的可能为空。</summary>
    public string Key { get; set; } = "";
    public string Name { get; set; } = "";
    public string Kind { get; set; } = "other";
    public string Currency { get; set; } = "CNY";
    public string Symbol { get; set; } = "¥";

    /// <summary>
    /// 汇率：1 单位本币种 = Rate 元人民币（后台「付款方式」里配，人民币恒 1）。
    /// 例：美元配 7.10 → 收 2 美元入账 14.20 元。非法值（≤0）一律当 1，绝不按 0 元入账。
    /// </summary>
    public decimal Rate { get; set; } = 1m;

    /// <summary>
    /// 是否允许用于会员充值收款（后台「付款方式 → 允许充值」控制）。
    /// 默认 true：老后台不下发该字段时（过渡期）照旧放行，避免充值弹窗变空。
    /// 新后台会显式下发，会员余额 / 代金券恒为 false。
    /// </summary>
    public bool Recharge { get; set; } = true;

    /// <summary>
    /// v1.2.3：这个方式现在**能不能真收到钱**。false = 通道没配好 / 没接入，
    /// 结算窗把它格子置灰、标「未配置」，点了只提示不计账（判据见 PayChannelGuard）。
    /// </summary>
    public bool Ready { get; set; } = true;

    /// <summary>
    /// v1.2.8：后台下发的原始就绪标记（channel_ready）。<see cref="Ready"/> 会被
    /// MainWindow.FilterChannelsLocal 按本机参数改写，改写后就分不清"后台说停用"和"本机参数没配"；
    /// 这里单独留一份后台原值，判据永远以它为准，本机参数改好后才能重新翻成可用。
    /// null = 没有后台值（本机内置 / 兜底现金）。
    /// </summary>
    public bool? ReadyFromBackend { get; set; }

    /// <summary>不能用的原因（直接念给收银员听的那句话）。空 = 没原因 / 可用。</summary>
    public string NotReadyWhy { get; set; } = "";

    public bool IsCash      => Kind == "cash";
    public bool IsBalance   => Kind == "balance";
    public bool IsAggregate => Kind == "aggregate";

    /// <summary>
    /// v1.0.118（2026-12-18）：太米积分——点中这一格不是「记一笔」，而是当场查该手机号的
    /// 太米积分、按 1 元 = 1 分整分抵扣，抵不完的部分留在待付，由现金/微信补收。
    /// </summary>
    public bool IsTaimi     => Kind == "taimi";

    /// <summary>有效汇率（兜底 1）。</summary>
    private decimal Fx => Rate > 0m ? Rate : 1m;

    /// <summary>是不是外币（非人民币且汇率不为 1）。</summary>
    public bool IsForeign =>
        Fx != 1m && !string.Equals((Currency ?? "").Trim(), "CNY", StringComparison.OrdinalIgnoreCase);

    /// <summary>外币金额 → 人民币入账金额（乘汇率，四舍五入到分）。</summary>
    public decimal ToCny(decimal foreign)
        => Math.Round(foreign * Fx, 2, MidpointRounding.AwayFromZero);

    /// <summary>人民币金额 → 该币种应付金额（除汇率，四舍五入到分）。</summary>
    public decimal FromCny(decimal cny)
        => Math.Round(cny / Fx, 2, MidpointRounding.AwayFromZero);

    /// <summary>格子左边的角标字（名字首个字符）。</summary>
    public string Badge => string.IsNullOrEmpty(Name) ? "?" : Name.Substring(0, 1);

    /// <summary>映射回内置枚举；自定义方式返回 null（只记账，不走支付通道）。</summary>
    public PayMethod? Builtin => Key switch
    {
        "cash"      => PayMethod.Cash,
        "balance"   => PayMethod.Balance,
        "aggregate" => PayMethod.Aggregate,
        "wechat"    => PayMethod.WeChat,
        "alipay"    => PayMethod.AliPay,
        "unionpay"  => PayMethod.UnionPay,
        _           => (PayMethod?)null,
    };

    /// <summary>金额显示（带上该方式的币种符号）。</summary>
    public string Money(decimal v) => (Symbol ?? "¥") + v.ToString("0.00");
}

/// <summary>
/// 登录页品牌配置（官网后台「站点设置 → 收银台登录页」维护）。
/// 改后台 → 收银台下次登录自动生效，不用重装程序（v79）。
/// </summary>
public sealed class BrandConfig
{
    /// <summary>
    /// 启动画面开关（v86，后台「参数设置 → 收银台启动画面」）。
    /// 程序打开先闪一屏品牌图再进登录页；后台可关。
    /// 老后台不返回该字段时按 true 处理（出厂就该有开机画面）。
    /// </summary>
    public bool SplashOn { get; set; } = true;

    /// <summary>启动画面展示秒数（后台限定 1~10，默认 3）。</summary>
    public int SplashSec { get; set; } = 3;

    /// <summary>启动画面图片地址；空 = 沿用登录页图，再没有就用程序内置图。</summary>
    public string SplashImage { get; set; } = "";

    /// <summary>单张品牌图（老配置，兼容保留）。</summary>
    public string LoginImage { get; set; } = "";

    /// <summary>轮播图列表（v79）。填了它就以它为准。</summary>
    public List<string>? LoginImages { get; set; }

    /// <summary>底部版权主体（与官网页脚同源）。登录页与主界面共用。</summary>
    public string Copyright { get; set; } = "";

    /// <summary>ICP 备案号（可空）。</summary>
    public string Icp { get; set; } = "";

    /// <summary>技术支持电话（显示在「设置 → 关于本机」）。</summary>
    public string Support { get; set; } = "";

    /// <summary>
    /// 登录页「默认账号」提示文字（v80，后台维护）。
    /// 小微门店常常一台机一个账号，把默认工号密码印在登录界面上，收银员照着输就行。
    /// 空 = 用本机兜底文案。
    /// </summary>
    public string LoginHint { get; set; } = "";

    /// <summary>
    /// 二维码图片地址（v1.0.36，后台「系统 → 参数设置 → 二维码」维护）。
    /// 显示在「系统 → 关于本机」，方便顾客扫码找到我们。空 = 不显示该块。
    /// </summary>
    public string QrImage { get; set; } = "";

    /// <summary>二维码旁边的一句话说明（空 = 用前台兜底文案「微信扫一扫，加客服 / 看产品」）。</summary>
    public string QrTip { get; set; } = "";

    /// <summary>
    /// 取轮播用的图片地址：优先多图；没有就退化成单图；都没有返回空列表（调用方用本地兜底图）。
    /// </summary>
    public List<string> Slides()
    {
        var list = new List<string>();
        if (LoginImages != null)
        {
            foreach (var u in LoginImages)
            {
                if (!string.IsNullOrWhiteSpace(u)) list.Add(u.Trim());
            }
        }
        if (list.Count == 0 && !string.IsNullOrWhiteSpace(LoginImage))
        {
            list.Add(LoginImage.Trim());
        }
        return list;
    }

    /// <summary>
    /// 取启动画面用图：后台单独配了就用它，没配则回落到登录页第一张；都没有返回空
    /// （由 SplashWindow 用程序内置图兜底）。
    /// </summary>
    public string SplashOrLoginImage()
    {
        if (!string.IsNullOrWhiteSpace(SplashImage)) return SplashImage.Trim();
        var s = Slides();
        return s.Count > 0 ? s[0] : "";
    }
}

/// <summary>官网后台下发的收银台配置（付款方式开关 + 巨彩付参数 + 登录页品牌）。</summary>
public sealed class CashierConfig
{
    public bool Ok { get; set; }
    public string Msg { get; set; } = "";
    public MethodSwitches Methods { get; set; } = new();
    public JuCaiFuConfig? Jucaifu { get; set; }

    /// <summary>
    /// 付款方式列表（v1.0.34，后台「收银设置 / 支付配置」维护）。
    /// 老后台不下发这个字段时为 null —— 调用 <see cref="Channels"/> 会回退到开关拼一套。
    /// </summary>
    public List<PayChannel>? PayMethods { get; set; }

    /// <summary>小票模板（v1.0.34，后台可视化编排）。老后台为 null，收银台用内置三套版式。</summary>
    public List<TicketTpl>? TicketTpls { get; set; }

    /// <summary>登录页品牌（左侧图片轮播 + 底部版权）。老后台不返回该段时为 null。</summary>
    public BrandConfig? Brand { get; set; }

    /// <summary>
    /// 营业参数（v1.0.36 起前台真正接上了）。
    ///
    /// ★ 这里原来是个实打实的 bug：后台从 v1.0.15 起就在 api/cashier.php 里下发 biz 段
    ///   （discountMax / roundMode / autoPrint / allowNegative / ticketPrefix），
    ///   但前台 CashierConfig 里**根本没有这个字段** ——
    ///   JSON 反序列化时会**静默忽略**多余字段，所以后台改了「收款后自动打印小票」，
    ///   收银台一点反应都没有。需求方反复反馈的"小票打印没读取服务器参数"就是这个。
    ///   老后台不返回该段时为 null，调用方一律走本机设置兜底，行为与升级前一致。
    /// </summary>
    public BizConfig? Biz { get; set; }

    /// <summary>本次要用的付款方式：优先后台下发的列表，没有就按开关拼一套。</summary>
    public List<PayChannel> Channels()
        => (PayMethods != null && PayMethods.Count > 0) ? PayMethods : MethodSwitches.Channels(Methods ?? new MethodSwitches());

    /// <summary>后台下发的默认小票模板（没有则返回 null，调用方用内置版式）。</summary>
    public TicketTpl? DefaultTicket()
    {
        if (TicketTpls == null || TicketTpls.Count == 0) return null;
        foreach (var t in TicketTpls)
        {
            if (t.IsDefault) return t;
        }
        return TicketTpls[0];
    }

    /// <summary>
    /// v1.0.41：按设置窗选的模板挑一套。key 存的是**模板名**（兼容模板 id）；
    /// 挑不到就回退默认模板 —— 老配置里存的是 simple/brand/detail，这里必然匹配不到，
    /// 于是走默认模板，行为与升级前完全一致。
    /// 后台没有模板时返回 null，调用方回退内置三套版式。
    /// </summary>
    public TicketTpl? FindTicket(string? key)
    {
        if (TicketTpls == null || TicketTpls.Count == 0) return null;
        var k = (key ?? "").Trim();
        if (k.Length > 0)
        {
            foreach (var t in TicketTpls)
            {
                if (string.Equals((t.Name ?? "").Trim(), k, StringComparison.OrdinalIgnoreCase)) return t;
                if (t.Id.ToString() == k) return t;
            }
        }
        return DefaultTicket();
    }
}

/// <summary>
/// 营业参数（后台「系统 → 参数设置 → 营业参数」维护，v1.0.36 起前台真正读取）。
///
/// 字段名与后台 api/cashier.php 的 biz 段一一对应（JSON 大小写不敏感，驼峰对得上）。
/// ★ 所有字段都给了「后台没配时」的安全默认，取值一律用 <see cref="CashierConfig.Biz"/> 判空后兜底。
/// </summary>
public sealed class BizConfig
{
    /// <summary>最低折扣（100 = 不限；90 = 最多 9 折）。</summary>
    public int DiscountMax { get; set; } = 100;

    /// <summary>抹零方式：none / fen / jiao / yuan。</summary>
    public string RoundMode { get; set; } = "none";

    /// <summary>收款后自动打印小票（后台营业参数）。</summary>
    public bool AutoPrint { get; set; }

    /// <summary>允许负库存销售。</summary>
    public bool AllowNegative { get; set; }

    /// <summary>小票号前缀。</summary>
    public string TicketPrefix { get; set; } = "MT";
}

/// <summary>
/// 后台「设置中心 → 零售设置 → 收银与结算 → 结算与抹零」下发的抹零规则。
/// mode：0 不设置 / 1 舍去分 / 2 舍去角 / 3 四舍五入到角 / 4 四舍五入到元 / 5 零头不足阈值舍去。
/// </summary>
public sealed class RoundRule
{
    public bool Enabled { get; set; }
    public int Mode { get; set; }
    public decimal FreeYuan { get; set; }
    public decimal FreeJiao { get; set; } = 5m;
    public decimal FreeFen { get; set; }
    public string Text { get; set; } = "";
    /// <summary>参与抹零的收款通道（cash/wechat/balance…）。Windows 收银台只有现金会取整，这里用来判断现金是否被允许取整。</summary>
    public List<string> ApplyMethods { get; set; } = new();

    /// <summary>零头阈值（元）：元 + 角/10 + 分/100</summary>
    public decimal Threshold => FreeYuan + FreeJiao / 10m + FreeFen / 100m;

    /// <summary>本机只有「现金」会取整，所以后台没勾现金时不取整</summary>
    public bool CashAllowed => ApplyMethods == null
        || ApplyMethods.Count == 0
        || ApplyMethods.Exists(x => string.Equals((x ?? "").Trim(), "cash", StringComparison.OrdinalIgnoreCase));

    /// <summary>映射到本机 <see cref="UiSettings.CashRounding"/> 的 0~5 档</summary>
    public int LocalCode => !Enabled || !CashAllowed ? 0 : Mode switch
    {
        1 => 1,   // 舍去分（到角）
        2 => 4,   // 舍去角（到元）
        3 => 2,   // 四舍五入到角
        4 => 3,   // 四舍五入到元
        5 => 5,   // 零头不足阈值舍去
        _ => 0,
    };
}

/// <summary>
/// 收银台配置拉取：对接 SupermarketERP —— GET /api/pay-method/list?scope=pos。
/// ERP 的付款方式（code/名称/行为类型/币种/汇率/启用/允许充值）与米里 PayChannel 一一对应：
///   behavior_type: CASH→cash(算找零)  MEMBER_BALANCE→balance(扣储值)  AGGREGATE→aggregate(扫码)  OTHER→other(记账)
/// 聚合渠道的密钥在 ERP 服务端管理，渠道没配好（channel_ready=false）时该按钮不下发。
/// 其余段（小票模板 / 登录页品牌 / 营业参数）ERP 暂无对应端点 → 保持 null，走本机内置兜底。
/// 断网时回退到本机缓存，两者都没有就沿用 appsettings.json。
/// 缓存位置：%LOCALAPPDATA%\MiLiCashier\paycfg.cache.json
/// </summary>
public static class CashierConfigStore
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(12) };
    private static readonly JsonSerializerOptions Json = new() { PropertyNameCaseInsensitive = true };

    private static string CacheDir =>
        Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MiLiCashier");

    private static string CachePath => Path.Combine(CacheDir, "paycfg.cache.json");

    /// <summary>
    /// 拉后台抹零（四舍五入）规则：GET /api/settings/rounding。
    /// 这是独立接口，不依赖 pay-method（那边的营业参数段老后台不一定有）。
    /// 失败返回 null，本机设置不动。
    /// </summary>
    public static RoundRule? FetchRounding()
    {
        if (!BackendAuth.Configured) return null;
        try
        {
            var url = BackendAuth.Api("settings/rounding");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return null;
            int code = root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt32() : -1;
            if (code != 0 || !root.TryGetProperty("data", out var d) || d.ValueKind != JsonValueKind.Object) return null;
            return new RoundRule
            {
                Enabled = d.TryGetProperty("enabled", out var e) && e.ValueKind == JsonValueKind.True,
                Mode = GetInt(d, "mode", 0),
                FreeYuan = GetInt(d, "freeYuan", 0),
                FreeJiao = GetInt(d, "freeJiao", 5),
                FreeFen = GetInt(d, "freeFen", 0),
                Text = GetStr(d, "text"),
                ApplyMethods = GetStrList(d, "applyMethods"),
            };
        }
        catch { return null; }
    }

    private static List<string> GetStrList(JsonElement o, string name)
    {
        var list = new List<string>();
        if (!o.TryGetProperty(name, out var v)) return list;
        if (v.ValueKind == JsonValueKind.Array)
        {
            foreach (var it in v.EnumerateArray())
                if (it.ValueKind == JsonValueKind.String) list.Add(it.GetString() ?? "");
        }
        else if (v.ValueKind == JsonValueKind.String)
        {
            list.AddRange((v.GetString() ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries));
        }
        return list;
    }

    private static int GetInt(JsonElement o, string name, int def)
        => o.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : def;

    /// <summary>拉服务器配置；失败（断网 / 鉴权失败 / 返回异常）返回 null。</summary>
    public static CashierConfig? Fetch()
    {
        if (!BackendAuth.Configured) return null;
        try
        {
            var url = BackendAuth.Api("pay-method/list?scope=pos");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return null;
            int code = root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt32() : -1;
            if (code != 0 || !root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array)
                return null;

            var channels = new List<PayChannel>();
            // 内置开关先全关，再按 ERP 实际下发的 code 打开 —— ERP 关掉的方式，收银台就不显示
            var m = new MethodSwitches { WeChat = false, AliPay = false, UnionPay = false, Aggregate = false, Balance = false, Cash = false };

            foreach (var it in data.EnumerateArray())
            {
                if (it.ValueKind != JsonValueKind.Object) continue;
                var pmCode = GetStr(it, "code").ToLowerInvariant();
                if (pmCode.Length == 0) continue;

                // 优惠券 / 积分是「抵扣」不是「收款」：抵扣走本窗的券区、积分区，
                // 这里再铺一格只会让收银员以为能收现金（点数/券面额），直接不铺。
                if (pmCode == "coupon" || pmCode == "points") continue;

                var behavior = GetStr(it, "behavior_type").Trim().ToUpperInvariant();
                // 老后台不返回 behavior_type 时按 code 兜底 —— 否则现金被当普通记账（找零丢）、
                // 会员卡不扣储值、太米积分点了不扣分。
                if (behavior.Length == 0)
                {
                    behavior = pmCode switch
                    {
                        "cash" => "CASH",
                        "balance" => "MEMBER_BALANCE",
                        "member_card" => "MEMBER_BALANCE",
                        "jucai" or "aggregate" or "congmingpay" => "AGGREGATE",
                        "taimi" => "TAIMI",
                        _ => "OTHER",
                    };
                }

                /* 聚合渠道没配好（密钥没填 / 渠道未启用）→ ERP 标记 channel_ready=false。
                   v1.2.3（需求方）：以前这里直接 continue 把方式抹掉，可 ERP 的 channel_ready
                   只认 config_json 里 enabled=false，出厂 demo 参数（mode=demo、商户号密钥为空）
                   照样算 ready —— 于是"没配好的通道"一路进到结算窗，点了就假成功。
                   现在改成**保留但标不可用**：收银员看得见这一格为什么用不了，点了得到提示，
                   而不是整格凭空消失让他以为系统缺功能。 */
                var channelReady = true;
                var readyWhy = "";
                if (behavior == "AGGREGATE"
                    && it.TryGetProperty("channel_ready", out var cr) && cr.ValueKind == JsonValueKind.False)
                {
                    channelReady = false;
                    readyWhy = $"「{GetStr(it, "name", pmCode)}」在后台被停用了（这条通道的配置里 enabled=false）："
                             + "请在后台「收银设置 → 付款方式」重新启用它，或换其他付款方式收款";
                }

                channels.Add(new PayChannel
                {
                    Key = pmCode,
                    Name = GetStr(it, "name", pmCode),
                    Kind = behavior switch
                    {
                        "CASH" => "cash",
                        "MEMBER_BALANCE" => "balance",
                        "AGGREGATE" => "aggregate",
                        // ★ v1.0.118：太米积分独立一类，点格子弹「查积分 → 整分抵扣」窗口
                        "TAIMI" => "taimi",
                        _ => "other",
                    },
                    Currency = GetStr(it, "currency_code", "CNY"),
                    Symbol = GetStr(it, "currency_symbol", "¥"),
                    Rate = it.TryGetProperty("exchange_rate", out var er) && er.ValueKind == JsonValueKind.Number
                        ? er.GetDecimal() : 1m,
                    Recharge = it.TryGetProperty("recharge_allowed", out var ra)
                        && ((ra.ValueKind == JsonValueKind.Number && ra.GetInt32() == 1)
                            || ra.ValueKind == JsonValueKind.True),
                    Ready = channelReady,
                    ReadyFromBackend = channelReady,   // v1.2.8：后台原值单独存一份，判据以它为准
                    NotReadyWhy = readyWhy,
                });

                // 内置开关同步推导（老调用方读 Methods.IsOn 依然正确）
                switch (pmCode)
                {
                    case "cash": m.Cash = true; break;
                    case "wechat": m.WeChat = true; break;
                    case "alipay": m.AliPay = true; break;
                    case "unionpay":
                    case "bank": m.UnionPay = true; break;
                    case "aggregate":
                    case "jucai": m.Aggregate = true; break;
                    case "balance": m.Balance = true; break;
                }
            }

            if (channels.Count == 0) return null;
            if (!m.AnyOn) m = new MethodSwitches();   // 全关兜底：宁可多显示也不能把收银台弄成没法收款

            var cfg = new CashierConfig { Ok = true, Msg = "", PayMethods = channels, Methods = m };
            // 小票模板：后台「零售管理 → 小票模板」编排好，这里同步下来；拉不到保持 null → 走内置三套版式
            cfg.TicketTpls = FetchTicketTpls();
            SaveCache(cfg);
            return cfg;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>
    /// 拉后台小票模板：GET /api/pos/ticket-templates（v1.0.13x 新增端点）。
    /// 返回 { ok, ticketTpls:[{key,id,name,paper,cols,isDefault,isBuiltin,layout:{blocks}}], defaultKey }。
    /// 任何异常/结构不认都返回 null，调用方回退内置三套版式，不影响出票。
    /// </summary>
    /// <summary>小票二维码用途（后台「小票模板 → 小票二维码」）：ereceipt 电子小票 / review 评价系统 / none 不打。</summary>
    public static string LastQrMode { get; internal set; } = "ereceipt";
    /// <summary>评价系统地址（店长自己填，可能带 {no} 占位单号）。</summary>
    public static string LastQrReviewUrl { get; internal set; } = "";

    /// <summary>
    /// 门店信息（票面底部用）：地址、电话取门店档案；营业时间、服务热线是门店设置；
    /// EarnRate = 每 1 元得几分（票面「本次积分」按它估算，0 = 不印）。
    /// 跟小票模板同一次请求下发，断网时保留上一次的值。
    /// </summary>
    public static StoreInfo LastStore { get; private set; } = new StoreInfo();

    private static List<TicketTpl>? FetchTicketTpls()
    {
        try
        {
            var url = BackendAuth.Api("pos/ticket-templates");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object) return null;
            int code = root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.Number ? c.GetInt32() : -1;
            if (code != 0) return null;
            if (!root.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Object) return null;
            if (!data.TryGetProperty("ticketTpls", out var arr) || arr.ValueKind != JsonValueKind.Array) return null;

            // 小票二维码用途（后台可切电子小票 / 评价系统 / 不打）
            if (data.TryGetProperty("qr", out var qrEl) && qrEl.ValueKind == JsonValueKind.Object)
            {
                LastQrMode = GetStr(qrEl, "mode", "ereceipt");
                LastQrReviewUrl = GetStr(qrEl, "reviewUrl", "");
            }

            // 门店信息（票面底部的地址/电话/营业时间/热线）
            if (data.TryGetProperty("store", out var stEl) && stEl.ValueKind == JsonValueKind.Object)
            {
                LastStore = new StoreInfo
                {
                    Name = GetStr(stEl, "name", ""),
                    Address = GetStr(stEl, "address", ""),
                    Phone = GetStr(stEl, "phone", ""),
                    Hours = GetStr(stEl, "hours", ""),
                    Hotline = GetStr(stEl, "hotline", ""),
                    EarnRate = stEl.TryGetProperty("earnRate", out var er) && er.ValueKind == JsonValueKind.Number
                        ? er.GetDecimal() : 0m,
                };
            }

            var list = new List<TicketTpl>();
            foreach (var it in arr.EnumerateArray())
            {
                if (it.ValueKind != JsonValueKind.Object) continue;
                TicketTpl? t;
                try { t = JsonSerializer.Deserialize<TicketTpl>(it.GetRawText(), Json); }
                catch { continue; }   // 单套模板坏了不影响其它套
                if (t == null || string.IsNullOrWhiteSpace(t.Name)) continue;
                if (t.Layout?.Blocks == null || t.Layout.Blocks.Count == 0) continue;   // 只有内置版式但没区块 → 跳过
                list.Add(t);
            }
            // 票头品牌图：同步模板时就下好缓存，打印线程只读本地文件（不在出票时联网）
            try
            {
                foreach (var t in list)
                {
                    foreach (var blk in t.Layout?.Blocks ?? new List<TicketTplBlock>())
                    {
                        if (!string.Equals((blk.T ?? "").Trim(), "logo", StringComparison.OrdinalIgnoreCase)) continue;
                        if (string.IsNullOrWhiteSpace(blk.Src)) continue;
                        LogoCache.Prefetch(blk.Src.Trim());
                    }
                }
            }
            catch { /* 图下不下来都不影响出票：票面会退回印品牌名 */ }

            return list.Count > 0 ? list : null;
        }
        catch
        {
            return null;
        }
    }

    /// <summary>Json 对象取字符串字段（缺失/类型不对返回默认值）。</summary>
    private static string GetStr(JsonElement e, string name, string def = "")
        => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? def : def;

    /// <summary>先拉服务器，拉不到用本机缓存。</summary>
    public static CashierConfig? FetchOrCached() => Fetch() ?? Cached();

    /// <summary>读本机缓存（上次成功拉到的配置）。</summary>
    public static CashierConfig? Cached()
    {
        try
        {
            if (!File.Exists(CachePath)) return null;
            var cfg = JsonSerializer.Deserialize<CashierConfig>(File.ReadAllText(CachePath), Json);
            return cfg != null && cfg.Ok ? cfg : null;
        }
        catch
        {
            return null;
        }
    }

    private static void SaveCache(CashierConfig cfg)
    {
        try
        {
            Directory.CreateDirectory(CacheDir);
            File.WriteAllText(CachePath, JsonSerializer.Serialize(cfg, new JsonSerializerOptions
            {
                WriteIndented = true,
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
            }));
        }
        catch
        {
            // 缓存失败不影响收款
        }
    }
}

/* ============================================================
 * 小票模板（v1.0.34）
 *
 * 后台「系统设置 → 小票模板」里可视化编排好，收银台同步下来按同一份定义排版。
 * 区块 id 与后台 inc/ticket_tpl.php 的 ticket_block_catalog() **必须逐一对齐**
 * （改一边不改另一边 = 这边认不出那个区块，直接跳过不印）。
 * ============================================================ */

/// <summary>小票里的一个区块（对应后台编辑器里的一行）。</summary>
public sealed class TicketTplBlock
{
    /// <summary>区块 id：shop/title/line/meta/items/sub/totals/payparts/member/qr/footer/blank。</summary>
    public string T { get; set; } = "";
    public int On { get; set; }
    public string Align { get; set; } = "left";
    public string Size { get; set; } = "md";
    public int Bold { get; set; }

    /// <summary>宽度(字节)：0 = 整行宽（跟纸型）。后台票面编排里那一栏，超了截断。</summary>
    public int Pad { get; set; }

    /// <summary>品牌 LOGO 区的图片地址（logo 块）；空 = 只打品牌名 <see cref="Text"/>。</summary>
    public string Src { get; set; } = "";

    public string Text { get; set; } = "";      // title / sub / footer / logo(品牌名) / store(兜底文字)
    public string Fields { get; set; } = "";    // meta：no,time,cashier,...（老字段，仍兼容）
    /// <summary>meta 的逐项配置（v1.0.42）：一项一行，各自带标题/宽度/字号/对齐/是否打印。</summary>
    public List<TicketMetaItem>? Items { get; set; }
    public string Char { get; set; } = "-";     // line
    public int Lines { get; set; } = 1;         // blank
    public int Numbered { get; set; }           // items
    public int Barcode { get; set; }            // items
    public int Subline { get; set; } = 1;       // items
    /// <summary>items 四列版式：商品 / 数量 / 单价 / 小计（1 = 开）</summary>
    public int Cols4 { get; set; }
    /// <summary>items 折后价版式：第一行品名，第二行 零售价 / 折后价 / 数量 / 金额（1 = 开）</summary>
    public int Cols5 { get; set; }
    public int Received { get; set; } = 1;      // totals
    public int Method { get; set; } = 1;        // totals
    /// <summary>totals 额外三行：件数 / 订单总价 / 订单优惠（品牌小票版式）</summary>
    public int Count { get; set; }
    public int OrderTotal { get; set; }
    /// <summary>后台下发的键名是 discount（不是 discountRow），必须显式映射，否则这个开关永远是 0。</summary>
    [System.Text.Json.Serialization.JsonPropertyName("discount")]
    public int DiscountRow { get; set; }
    /// <summary>member 区细项：手机号 / 本次积分 / 会员积分（都不开时按老版式打会员串）</summary>
    public int Phone { get; set; }
    public int Earn { get; set; }
    public int Points { get; set; }
}

/// <summary>
/// 票头信息里的一个打印项（v1.0.42）。后台「票面编排」把「单据信息」拆成逐项配置，
/// 每项有自己的标题文字 / 宽度(字节) / 字号 / 对齐方式 / 是否打印。
/// </summary>
public sealed class TicketMetaItem
{
    public string K { get; set; } = "";       // no / time / cashier / shop / member / device
    public int On { get; set; }
    public string Label { get; set; } = "";   // 标题文字，如「单  号：」
    public int Pad { get; set; }              // 宽度(字节)：0 = 整行
    public string Size { get; set; } = "sm";
    public string Align { get; set; } = "left";
}

/// <summary>模板的布局（区块有序列表）。</summary>
public sealed class TicketTplLayout
{
    public List<TicketTplBlock>? Blocks { get; set; }
}

/// <summary>后台下发的一套小票模板。</summary>
public sealed class TicketTpl
{
    public int Id { get; set; }
    public string Name { get; set; } = "";
    /// <summary>纸型："58" / "80" / "A4"。</summary>
    public string Paper { get; set; } = "58";
    /// <summary>一行能放几个半角字符（后台算好下发，这边兜底自己算）。</summary>
    public int Cols { get; set; }
    public bool IsDefault { get; set; }
    public bool IsBuiltin { get; set; }
    public TicketTplLayout? Layout { get; set; }

    /// <summary>取有效列数：后台没给就按纸型算（与 ReceiptTemplate.ColumnsFor 一致）。</summary>
    public int Columns() => Cols > 0 ? Cols : ReceiptTemplate.ColumnsFor(Paper);
}

/// <summary>
/// 门店信息（v1.0.1xx 新增）：小票底部的地址 / 电话 / 营业时间 / 服务热线。
/// 地址和电话就是门店档案里的，营业时间与服务热线是门店在小票模板页自己填的；
/// 随「/pos/ticket-templates」一次下发，收银台缓存着用，断网时用上一次的值。
/// </summary>
public sealed class StoreInfo
{
    public string Name { get; set; } = "";
    public string Address { get; set; } = "";
    public string Phone { get; set; } = "";
    public string Hours { get; set; } = "";
    public string Hotline { get; set; } = "";
    /// <summary>每 1 元得几分（积分规则里的系统比例）；0 = 票面不印「本次积分」。</summary>
    public decimal EarnRate { get; set; }
}
