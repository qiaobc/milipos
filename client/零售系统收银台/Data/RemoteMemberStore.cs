using System.Collections.Generic;
using System;
using System.Net.Http;
using System.Text.Json;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>
/// 远程会员库：对接 SupermarketERP（/api/member/*），服务器为唯一数据源。
/// 金额口径：ERP 返回/接收的都是【元】（DOUBLE），与界面一致，不再做分换算。
///
/// 检索走 /member/search（手机号/卡号/姓名），选中后走 /member/lookup 取全量权益
///（还会顺带触发 ERP 的「每月赠券」惰性补发）；充值走 /member/recharge。
/// 余额扣款与消费入账**不再单独上报**：结算单带 member_id 上传 /pos/checkout 时，
/// ERP 服务端会自动扣储值、记积分和累计消费 —— 本地再报就是双记。
/// </summary>
public sealed class RemoteMemberStore : IMemberStore
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };

    /// <summary>会员服务器连通状态：true=在线，false=连不上，null=尚未探测。供前台 WiFi 图标显示。</summary>
    public static bool? ServerOnline { get; private set; } = null;

    public string Describe() => "服务器";

    /// <summary>探测服务器是否可达（发出一次请求，能收到 HTTP 响应即视为在线，与业务成败无关）。</summary>
    public bool Ping()
    {
        return CallGet("member/search?kw=__ping__") != null;
    }

    public MemberGetResult Get(string cardNo)
    {
        var kw = (cardNo ?? "").Trim();
        if (kw.Length == 0)
            return new MemberGetResult { Ok = false, Message = "请输入卡号或手机号" };

        // ① 检索：手机号/卡号精确匹配优先（ERP 的排序已保证精确匹配排最前）
        var root = CallGet("member/search?kw=" + Uri.EscapeDataString(kw));
        if (root == null)
        {
            // 断网兜底：用本机最近识别过的会员资料（余额/积分可能不是最新，仅展示用）
            var cached = Cached(kw);
            if (cached != null)
            {
                cached.Offline = true;
                return new MemberGetResult { Ok = true, Found = true, Member = cached,
                    Message = "（离线）已用本机缓存的会员资料，余额以服务器为准" };
            }
            return new MemberGetResult { Ok = false, Message = "连不上会员服务器（检查网络或后端地址）" };
        }
        if (!IsOk(root.Value, out var msg))
            return new MemberGetResult { Ok = false, Message = msg };

        if (!root.Value.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array)
            return new MemberGetResult { Ok = true, Found = false, Message = "未找到该会员卡" };

        JsonElement? hit = null;
        foreach (var el in data.EnumerateArray())
        {
            if (el.ValueKind != JsonValueKind.Object) continue;
            var card = Str(el, "card_no");
            var mobile = Str(el, "mobile");
            // 精确匹配卡号/手机号优先；都没有就取第一条（姓名模糊搜的场景）
            if (card == kw || mobile == kw) { hit = el; break; }
            hit ??= el;
        }
        if (hit == null)
            return new MemberGetResult { Ok = true, Found = false, Message = "未找到该会员卡" };

        var erpId = Num(hit.Value, "id");
        if (erpId <= 0)
            return new MemberGetResult { Ok = false, Message = "会员数据异常（缺少 id）" };

        // ② 取全量：权益参数 + 可用积分抵现额度；顺带触发 ERP 每月赠券的惰性补发。
        //    lookup 失败（冻结/注销等）会把 ERP 的人话错误带回来。
        var lk = CallGet("member/lookup?member_id=" + erpId);
        if (lk == null)
            // 检索都通了只是 lookup 断了：拿检索到的基本档回退，别让收银员白扫一次
            return new MemberGetResult { Ok = true, Found = true, Member = ParseMember(hit.Value), Message = "已识别会员" };
        if (!IsOk(lk.Value, out var lmsg))
            return new MemberGetResult { Ok = false, Message = lmsg };

        if (!lk.Value.TryGetProperty("data", out var ldata) || ldata.ValueKind != JsonValueKind.Object
            || !ldata.TryGetProperty("member", out var mem) || mem.ValueKind != JsonValueKind.Object)
            return new MemberGetResult { Ok = true, Found = true, Member = ParseMember(hit.Value), Message = "已识别会员" };

        return new MemberGetResult { Ok = true, Found = true, Member = ParseMember(mem), Message = "已识别会员" };
    }

    public MemberOpResult Create(string cardNo, string name, string phone)
    {
        // ERP 收银台快速开卡：按手机号建卡，卡号由服务端生成（传入的 cardNo 忽略）
        var root = CallPost("member/quick", new { mobile = (phone ?? "").Trim(), name = (name ?? "").Trim() });
        if (root == null)
            return new MemberOpResult { Ok = false, Message = "连不上会员服务器（检查网络或后端地址）" };
        if (!IsOk(root.Value, out var msg))
            return new MemberOpResult { Ok = false, Message = msg };
        return new MemberOpResult { Ok = true, Message = msg.Length > 0 ? msg : "会员已创建" };
    }

    /// <summary>
    /// 重置会员「顾客手机端」登录密码为 123456（后台 /members/:id/reset-password）。
    /// 柜台只有数字小键盘，所以不给顾客当场设密码，统一重置成初始密码，让顾客在手机上改。
    /// </summary>
    public MemberOpResult ResetMobilePwd(long erpId)
    {
        if (erpId <= 0)
            return new MemberOpResult { Ok = false, Message = "会员已过期，请重新识别会员" };

        var root = CallPost("members/" + erpId + "/reset-password", new { });
        if (root == null)
            return new MemberOpResult { Ok = false, Message = "连不上服务器（检查网络或后端地址）" };
        if (!IsOk(root.Value, out var msg))
            return new MemberOpResult { Ok = false, Message = msg };

        var pwd = "123456";
        if (root.Value.TryGetProperty("data", out var d) && d.ValueKind == JsonValueKind.Object
            && d.TryGetProperty("password", out var p) && p.ValueKind == JsonValueKind.String)
            pwd = p.GetString() ?? pwd;
        return new MemberOpResult { Ok = true, Message = "密码已重置为 " + pwd };
    }

    public MemberOpResult ChangeBalance(string cardNo, decimal amount, bool isRecharge, string orderNo, string remark)
    {
        if (isRecharge)
        {
            // 充值：ERP 按会员 id 充（member/recharge），服务端记账 + 生成充值单
            var id = ResolveId(cardNo);
            if (id <= 0)
                return new MemberOpResult { Ok = false, Message = "会员已过期，请重新识别会员" };

            var root = CallPost("member/recharge", new
            {
                member_id = id,
                amount = amount,          // 元，ERP 口径
                pay_type = "CASH",        // 收银台现金充值
                source = "pos",           // 充值来源：POS 收银台（ERP 充值记录按此区分）
                remark = remark ?? "收银台充值",
            });
            if (root == null)
                return new MemberOpResult { Ok = false, Message = "连不上会员服务器（检查网络或后端地址）" };
            if (!IsOk(root.Value, out var msg))
                return new MemberOpResult { Ok = false, Message = msg };

            var bal = BalanceOfMember(root.Value);
            return new MemberOpResult { Ok = true, Message = msg.Length > 0 ? msg : "充值成功", Balance = bal };
        }

        // 余额扣款：ERP 在结算单（pay_type=BALANCE + member_id）落账时由服务端扣，
        // 这里**不能**再扣一遍（会双扣），直接按成功放行。
        return new MemberOpResult { Ok = true, Message = "余额以结算扣款为准" };
    }

    /// <summary>消费入账：ERP 结算单落账时已按 member_id 自动记积分/累计消费，这里不再上报（双记）。</summary>
    public MemberOpResult RecordSpend(string cardNo, decimal amount, string orderNo, string remark)
    {
        return new MemberOpResult { Ok = true, Message = "消费已随结算单入账" };
    }

    /// <summary>查会员流水（余额变动），对应 ERP /member/wallet-logs。积分流水 ERP 在 point-logs，另接口。</summary>
    public List<TxnsRecord> GetTxns(string cardNo, int limit = 50, string? typeFilter = null)
    {
        var result = new List<TxnsRecord>();
        var id = ResolveId(cardNo);
        if (id <= 0) return result;

        var root = CallGet("member/wallet-logs?member_id=" + id + "&page=1&page_size=" + Math.Min(200, Math.Max(1, limit)));
        if (root == null) return result;
        if (!root.Value.TryGetProperty("data", out var data)
            || !data.TryGetProperty("list", out var arr) || arr.ValueKind != JsonValueKind.Array)
            return result;

        // ERP mem_wallet_log.change_type：1 充值 2 赠送 3 消费 4 退款 5 调整（后端 changeBalance 口径）
        var typeMap = new Dictionary<int, string>
        {
            [1] = "充值",
            [2] = "赠送",
            [3] = "消费",
            [4] = "退款",
            [5] = "调整",
        };

        foreach (var el in arr.EnumerateArray())
        {
            if (el.ValueKind != JsonValueKind.Object) continue;
            var ct = (int)Num(el, "change_type");
            var type = typeMap.TryGetValue(ct, out var lbl) ? lbl : "其他";
            var record = new TxnsRecord
            {
                Type = type,
                TypeLabel = type,
                PointsDelta = null,                       // 钱包流水不带积分，积分在 point-logs
                PointsAfter = 0,
                Amount = NumDec(el, "amount"),               // 元
                BalanceAfter = NumDec(el, "balance_after"),  // 元
                OrderNo = Str(el, "biz_no"),
                Remark = Str(el, "remark"),
                Operator = Str(el, "operator"),
                CreatedAt = Str(el, "created_at"),
            };
            if (typeFilter == null || typeFilter == type)
                result.Add(record);
        }
        return result;
    }

    // ---- 内部 ----

    /// <summary>按卡号/手机号反查 ERP 会员 id（充值等需要 id 的操作用）。</summary>
    private static long ResolveId(string cardNo)
    {
        var kw = (cardNo ?? "").Trim();
        if (kw.Length == 0) return 0;
        var root = CallGet("member/search?kw=" + Uri.EscapeDataString(kw));
        if (root == null || !IsOk(root.Value, out _)) return 0;
        if (!root.Value.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array) return 0;

        foreach (var el in data.EnumerateArray())
        {
            if (el.ValueKind != JsonValueKind.Object) continue;
            if (Str(el, "card_no") == kw || Str(el, "mobile") == kw) return Num(el, "id");
        }
        // 没精确命中：取第一条（与 Get 的兜底口径一致）
        foreach (var el in data.EnumerateArray())
            if (el.ValueKind == JsonValueKind.Object) return Num(el, "id");
        return 0;
    }

    /// <summary>从 {code,msg,data:{member:{...}}} 信封里取余额（元）。</summary>
    private static decimal BalanceOfMember(JsonElement root)
    {
        if (root.TryGetProperty("data", out var d) && d.ValueKind == JsonValueKind.Object
            && d.TryGetProperty("member", out var m) && m.ValueKind == JsonValueKind.Object)
            return NumDec(m, "balance");
        return 0m;
    }

    private static JsonElement? CallGet(string fileWithQuery)
    {
        if (!BackendAuth.Configured) { ServerOnline = false; return null; }
        string txt;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, BackendAuth.Api(fileWithQuery));
            BackendAuth.Apply(req);
            var resp = Http.Send(req);
            txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            ServerOnline = true;
        }
        catch { ServerOnline = false; return null; }
        return Parse(txt);
    }

    private static JsonElement? CallPost(string file, object payload)
    {
        if (!BackendAuth.Configured) { ServerOnline = false; return null; }
        string txt;
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Post, BackendAuth.Api(file));
            BackendAuth.Apply(req);
            req.Content = new StringContent(JsonSerializer.Serialize(payload), System.Text.Encoding.UTF8, "application/json");
            var resp = Http.Send(req);
            txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            ServerOnline = true;
        }
        catch { ServerOnline = false; return null; }
        return Parse(txt);
    }

    private static JsonElement? Parse(string txt)
    {
        try
        {
            using var doc = JsonDocument.Parse(txt);
            return doc.RootElement.Clone();
        }
        catch { return null; }
    }

    /// <summary>ERP 信封：code==0 成功，msg 人话提示。</summary>
    private static bool IsOk(JsonElement root, out string msg)
    {
        msg = "";
        if (root.ValueKind != JsonValueKind.Object) { msg = "服务器返回异常"; return false; }
        if (root.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.Number && c.GetInt64() == 0)
            return true;
        if (root.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String) msg = m.GetString() ?? "";
        if (string.IsNullOrEmpty(msg)) msg = "服务器返回失败";
        return false;
    }

    private static Member ParseMember(JsonElement mem)
    {
        var m = new Member
        {
            ErpId = Num(mem, "id"),
            CardNo = Str(mem, "card_no"),
            Name = Str(mem, "name"),
            Phone = Str(mem, "mobile"),
            Balance = NumDec(mem, "balance"),          // ERP 元口径，直接用
            Points = (int)Num(mem, "points"),
            Level = Str(mem, "category_name"),      // ERP 会员类别名当等级标签
            Status = Num(mem, "status", 1) == 1 ? 1 : 0,
            // v3：补齐 MEMBER_SELECT 已返回、此前未接的字段
            Gender = Str(mem, "gender"),
            Birthday = Str(mem, "birthday"),
            TotalPoints = (int)Num(mem, "total_points"),
            GiftBalance = NumDec(mem, "gift_balance"),
            TotalRecharge = NumDec(mem, "total_recharge"),
            TotalConsume = NumDec(mem, "total_consume"),
            ConsumeCount = (int)Num(mem, "consume_count"),
            LastConsumeAt = Str(mem, "last_consume_at"),
            BenPoint = Num(mem, "ben_point", 1) != 0,
            BenBalance = Num(mem, "ben_balance", 1) != 0,
            BenDiscount = Num(mem, "ben_discount", 1) != 0,
        };
        Cache(m);
        return m;
    }

    // ---- 断网兜底缓存：识别过的会员存在本机，断网时至少能显示最近信息 ----
    private static readonly Dictionary<string, Member> _memberCache = new(StringComparer.OrdinalIgnoreCase);

    private static void Cache(Member m)
    {
        if (m == null) return;
        if (!string.IsNullOrWhiteSpace(m.CardNo)) _memberCache[m.CardNo] = m;
        if (!string.IsNullOrWhiteSpace(m.Phone)) _memberCache[m.Phone] = m;
    }

    private static Member? Cached(string kw)
    {
        _memberCache.TryGetValue((kw ?? "").Trim(), out var m);
        return m;
    }

    private static string Str(JsonElement el, string name)
    {
        if (el.ValueKind == JsonValueKind.Object && el.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String)
            return v.GetString() ?? "";
        return "";
    }

    /// <summary>取数字；ERP 金额是 DOUBLE，直接收 decimal（分/元换算已废除）。</summary>
    private static decimal NumDec(JsonElement el, string name, decimal def = 0m)
    {
        if (el.ValueKind != JsonValueKind.Object || !el.TryGetProperty(name, out var v))
            return def;
        if (v.ValueKind == JsonValueKind.Number)
            return v.GetDecimal();
        if (v.ValueKind == JsonValueKind.String && decimal.TryParse(v.GetString(), out var s))
            return s;
        return def;
    }

    private static long Num(JsonElement el, string name, long def = 0)
    {
        if (el.ValueKind != JsonValueKind.Object || !el.TryGetProperty(name, out var v))
            return def;
        if (v.ValueKind == JsonValueKind.Number && v.TryGetInt64(out var n))
            return n;
        if (v.ValueKind == JsonValueKind.String && long.TryParse(v.GetString(), out var s))
            return s;
        return def;
    }
}
