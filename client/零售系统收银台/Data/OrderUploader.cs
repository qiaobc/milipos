using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>
/// 订单上报：把收银台收完的每一单推给 SupermarketERP 的 /api/pos/checkout。
///
/// 为什么是这个流程（需求方 v82 定的，断网优先）：
///   **先落本机队列，再异步上传**。收款是收银台唯一不能失败的事，
///   所以上报绝不能拖住收款 —— 断网、后台没起、令牌没配齐，都只是"晚点再传"，
///   绝不出现"钱收了、单没了"。联网后队列自动补传，后台按订单号幂等，重传不会重复入账。
///
/// 订单号规则：**直接用小票号**（MT + 时间戳 + 随机 4 位，一单只生成一次）。
///
/// ★ v2 对接 SupermarketERP：上报目标从 order.php（批量）改为 /api/pos/checkout（每单一次）。
///   后端在 checkout 里**权威重算金额与促销**，前端只负责把购物车行（带 sku_id）和支付方式送上。
/// </summary>
public static class OrderUploader
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };

    /// <summary>
    /// 后台地址与凭证是否齐全（网址 + JWT 令牌）。
    /// 缺任一项就只入队不上传 —— 等初始化界面激活后自动补传，绝不丢单。
    /// </summary>
    public static bool Configured => BackendAuth.Configured;

    private static Timer? _timer;
    private static int _busy;   // 0=空闲 1=正在传（防止定时器与收款触发的两次上传打架）

    /// <summary>本机名，作为设备号上报（后台「门店与员工 → 收银设备」按它建档）。</summary>
    public static string DeviceNo
    {
        get
        {
            try { return Environment.MachineName; }
            catch { return "POS"; }
        }
    }

    // ==================================================================
    //  组装报文
    // ==================================================================

    /// <summary>本单的一笔收款。</summary>
    public sealed class PayPart
    {
        public string Method { get; set; } = "";
        public string Channel { get; set; } = "";
        public decimal Amount { get; set; }
        public string TradeNo { get; set; } = "";

        /// <summary>v1.0.118：太米积分那笔的顾客手机号（其他方式留空）。</summary>
        public string Phone { get; set; } = "";
    }

    /// <summary>
    /// 组装一单的上报报文（JSON 字符串，对应 SupermarketERP /api/pos/checkout 请求体）。
    /// 金额一律用【元】（decimal），与 ERP 的 DECIMAL 对齐，避免 0.1+0.2 这类浮点噪音。
    /// </summary>
    public static string BuildPayload(
        string orderNo,
        string ticketNo,
        IReadOnlyList<CartLine> lines,
        decimal payable,
        decimal received,
        decimal change,
        IReadOnlyList<PayPart> pays,
        string memberCard,
        string memberName,
        string remark,
        string couponCodes = "",
        decimal couponCut = 0m,
        long memberId = 0,
        System.Collections.Generic.IReadOnlyList<long>? couponIds = null,
        decimal roundOff = 0m,
        decimal usePoints = 0m,
        string memberPhone = "")  // v1.0.102：新增参数，透传会员手机号
    {
        // ---- 商品行：本地自编码(Sku) → ERP sku_id ----
        var items = new List<object>();
        foreach (var l in lines)
        {
            if (l.Qty == 0m) continue;

            // 手动金额行（无商品档案，Sku = Cart.ManualSku）：ERP 必须 sku_id，暂时无法上报，跳过。
            // （已知缺口：ERP 暂无「无码金额行」对应；后续若要支持，需后台加「临时商品」建档接口。）
            if (l.Sku == Cart.ManualSku) continue;

            // 断网还没同步到 / 本地没建档的商品：取不到 sku_id，跳过（联网同步后会补）。
            var prod = AppDb.ProductGet(l.Sku);
            long skuId = prod != null ? prod.SkuId : 0L;
            if (skuId <= 0) continue;

            // 折扣率：只把「收银员手工单品折扣」折进 discount_rate ——
            //   促销由 ERP 在 checkout 里权威重算，这里绝不能把本地 PromoCut 也折进去：
            //   以前用 l.Amount 算 rate，等于把促销减额先折一遍价，ERP 再在折过的价上
            //   打一次折（9 折变 8.1 折），后台应收比实收低一截，账对不上（v1.0.98 修）。
            var rate = l.LineDiscountPercent / 100m;
            if (rate <= 0m) rate = 1m;

            // ★ 赠品行判定（v1.0.105 修，v1.0.106 收敛到 CartLine.IsGiftRow）：
            //   促销自动赠送 = IsGift；手工赠送（BtnGift_Click / 改价填 0）只把单价清 0 +
            //   GiftKind="manual"，**故意不置 IsGift** —— 它仍是真实商品、要出库、也参与件数统计。
            //   但上报给 ERP 时必须带 source="gift"，否则后端按正常销售行用零售价重算，
            //   本单凭空多出应收 → 判「实收小于应收」拒收 → 线下送出去了、后台进不了账。
            //   以前只看 l.IsGift（那是促销赠品），手工赠送全被漏成 sale。
            var isGiftRow = l.IsGiftRow;

            items.Add(new Dictionary<string, object?>
            {
                ["sku_id"]       = skuId,
                ["qty"]          = (double)l.Qty,
                ["price"]        = l.Price,
                ["discount_rate"] = rate,
                // 兑奖行（v1.0.117）必须带 source="prize"：0 元兑奖（买一赠一）不带标识的话，
                //   后端按「price<=0 回退零售价」重算，本单凭空多出应收直接拒收。
                //   后端会按档案兑奖规则权威重算价格，这里报的 price 只作参考。
                ["source"]       = l.IsPrize ? "prize" : (isGiftRow ? "gift" : "sale"),
                // v1.0.102：手工赠送需标记 gift_kind=manual，ERP 据此校验 pos/gift 权限
                ["gift_kind"]    = l.GiftKind ?? (l.IsGift ? "promo" : null),
                ["sku_code"]     = prod?.Sku ?? "",
                ["bar_code"]     = prod?.Barcode ?? "",
                ["sku_name"]     = l.Name ?? "",
                ["unit"]         = l.Unit ?? "",
                ["spec"]         = prod?.Spec ?? "",
            });
        }

        // ---- 支付行：米粒支付方式名 → ERP pay_type 键 ----
        var payList = new List<object>();
        foreach (var p in pays ?? new List<PayPart>())
        {
            // 0 元单（全赠送 / 券积分抵光，payable=0）的支付行金额就是 0，恰恰要带上 ——
            // ERP 对空支付列表直接拒单（"请选择支付方式"），跳掉会把赠送单永久卡死在队列里。
            // 正常单（payable>0）里的 0 元废笔照旧跳过。
            if (p.Amount <= 0m && payable > 0m) continue;
            payList.Add(new Dictionary<string, object?>
            {
                ["pay_type"]    = MapPayType(p.Method),
                ["amount"]      = p.Amount,
                ["channel_code"] = p.Channel ?? "",
                ["trade_no"]    = p.TradeNo ?? "",
                // v1.0.118：太米积分必须带手机号，后台靠它找人扣分；没号后台直接拒收（不落假账）
                ["phone"]       = string.IsNullOrWhiteSpace(p.Phone) ? null : p.Phone.Trim(),
                ["remark"]      = "",
            });
        }

        // 会员：ERP 只按 member_id（数字）解析权益（会员价/储值扣款/积分都在服务端算）。
        // memberId 来自识别会员时 /member/search → /member/lookup 拿到的 ERP 主键（Member.ErpId）。
        // 本机会员（LocalMemberStore）没有 ErpId → 传 0，ERP 按散客处理，卡号姓名仅留痕。
        // member_phone 必须如实透传：ERP 按手机号建会员关联、对账检索全靠它，不能为空。
        var order = new Dictionary<string, object?>
        {
            ["warehouse_id"] = AppConfig.Backend.WarehouseId,
            // ★ v1.0.20：门店主键必须显式带来。
            //   不传时后台按「登录账号所在门店」记账：用总部账号登录收银台，整天的门店销售
            //   会被记到「总部 000」，门店仓不出库，门店账号在后台流水里按本店过滤一笔都看不到
            //   （2026-12-18 现场复现：8 笔测试单全挂总部 000）。装机检测拿到的 store_id 存本机。
            ["store_id"]     = AppConfig.Backend.StoreId > 0 ? AppConfig.Backend.StoreId : (object?)null,
            ["member_id"]    = memberId > 0 ? memberId : null,
            ["member_card"]  = memberCard ?? "",
            ["member_name"]  = memberName ?? "",
            ["member_phone"] = memberPhone ?? "",  // v1.0.102：补透传，之前硬编码 "" 导致手机号丢失
            ["items"]        = items,
            ["payments"]     = payList,
            // ★ v1.0.98：券按 id 传给 ERP —— 结算事务里算抵扣 + 原子核销（calcCoupons/writeOffCoupons）。
            ["coupon_ids"]   = (couponIds ?? new System.Collections.Generic.List<long>())
                                .Where(id => id > 0).ToList(),
            // discount_amount 交 ERP 自算（整单折扣/促销都在服务端），这里传 0 不重复打折
            ["discount_amount"] = 0m,
            // ★ v1.0.100：抹零额必须如实上报。ERP 校验「实收 ≥ 重算应收 − 抹零」，
            //   少传这几分钱，顾客按抹零后金额付款的每一单都会被 ERP 判「实收小于应收」
            //   永久卡在队列里（2026-10-12 实测：149.76 舍到 149.70，6 分差额没说清楚）。
            ["round_off"]    = roundOff > 0m ? decimal.Round(roundOff, 2, MidpointRounding.AwayFromZero) : 0m,
            // ★ v1.0.101：积分抵现（多少分）。ERP 结算事务里权威重算抵扣额，
            //   起抵门槛 / 可用积分 / 单笔上限三道闸都在服务端；传 0 = 本单不用积分。
            ["use_points"]   = usePoints > 0m ? Math.Floor(usePoints) : 0m,
            ["remark"]       = remark ?? "",
            // 以下字段 ERP 不认，仅本机留痕便于排查
            ["local_order_no"] = orderNo,
            ["ticket_no"]      = ticketNo,
            ["coupon_codes"]   = couponCodes ?? "",
            ["coupon_cut"]     = couponCut,
            ["cashier_code"]   = Session.Code,
            ["cashier_name"]   = Session.Display,
            ["received"]       = received,
            ["change"]         = change,
            ["device_no"]      = DeviceNo,
        };
        return JsonSerializer.Serialize(order, JsOpts);
    }

    private static readonly JsonSerializerOptions JsOpts = new()
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false,
    };

    /// <summary>
    /// 把队列里的**旧版 v1 报文**（v1.0.98 之前的 order.php 批量格式）迁移成 v2 报文。
    ///
    /// 为什么需要：升级前没收完的队列行还是老形状（<c>items[].price_cents</c> / <c>pays[]</c>，
    /// 没有 <c>warehouse_id</c>），直接 POST 到 /pos/checkout 会因「请选择出货仓库」被永久拒绝，
    /// 队列里那一单永远传不上去（2026-10-12 实测卡了两笔，其中一笔重试了 38 次）。
    /// 迁移是纯本地转换，不动已经成功上报的单。
    /// </summary>
    /// <returns>迁移后的 v2 报文；本来就是 v2（或认不出来）时返回 null。</returns>
    public static string? TryMigrateLegacy(string payload)
    {
        if (string.IsNullOrWhiteSpace(payload)) return null;
        JsonElement root;
        try { using var doc = JsonDocument.Parse(payload); root = doc.RootElement.Clone(); }
        catch { return null; }
        if (root.ValueKind != JsonValueKind.Object) return null;

        // v2 的判据：有 warehouse_id 且商品行带 sku_id / price（元）
        var hasV2 = root.TryGetProperty("warehouse_id", out var wh) && wh.ValueKind == JsonValueKind.Number;
        if (hasV2 && root.TryGetProperty("items", out var it0) && it0.ValueKind == JsonValueKind.Array
            && it0.GetArrayLength() > 0 && it0[0].TryGetProperty("sku_id", out _))
            return null;   // 已经是 v2，不用搬

        if (!root.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array)
            return null;

        var v2Items = new List<object?>();
        long goodsCents = 0;
        foreach (var l in items.EnumerateArray())
        {
            if (l.ValueKind != JsonValueKind.Object) continue;
            var sku = l.TryGetProperty("sku", out var s) ? s.GetString() ?? "" : "";
            var prod = AppDb.ProductGet(sku);
            long skuId = prod?.SkuId ?? 0L;
            if (skuId <= 0) return null;   // 本机找不到映射（未同步/未建档），搬不了，让调用方按失败处理
            long priceCents = l.TryGetProperty("price_cents", out var pc) ? pc.GetInt64() : 0L;
            long amountCents = l.TryGetProperty("amount_cents", out var ac) ? ac.GetInt64() : 0L;
            var qty = l.TryGetProperty("qty", out var q) ? q.GetDecimal() : 0m;
            goodsCents += amountCents;
            var denom = priceCents * (decimal)qty;
            var rate = denom > 0m ? decimal.Round(amountCents / denom, 6, MidpointRounding.AwayFromZero) : 1m;
            if (rate <= 0m) rate = 1m;
            v2Items.Add(new Dictionary<string, object?>
            {
                ["sku_id"]       = skuId,
                ["qty"]          = (double)qty,
                ["price"]        = priceCents / 100m,
                ["discount_rate"] = rate,
                ["source"]       = (l.TryGetProperty("is_gift", out var g) && g.ValueKind == JsonValueKind.True) ? "gift" : "sale",
                ["sku_code"]     = sku,
                ["bar_code"]     = l.TryGetProperty("barcode", out var bc) ? bc.GetString() ?? "" : "",
                ["sku_name"]     = l.TryGetProperty("name", out var nm) ? nm.GetString() ?? "" : "",
                ["unit"]         = l.TryGetProperty("unit", out var un) ? un.GetString() ?? "" : "",
                ["spec"]         = prod?.Spec ?? "",
            });
        }
        if (v2Items.Count == 0) return null;

        var v2Pays = new List<object?>();
        long paidCents = 0;
        if (root.TryGetProperty("pays", out var pays) && pays.ValueKind == JsonValueKind.Array)
        {
            foreach (var p in pays.EnumerateArray())
            {
                if (p.ValueKind != JsonValueKind.Object) continue;
                long cents = p.TryGetProperty("amount_cents", out var ac) ? ac.GetInt64() : 0L;
                if (cents <= 0) continue;
                paidCents += cents;
                v2Pays.Add(new Dictionary<string, object?>
                {
                    ["pay_type"]    = MapPayType(p.TryGetProperty("method", out var m) ? m.GetString() : ""),
                    ["amount"]      = cents / 100m,
                    ["channel_code"] = p.TryGetProperty("channel", out var ch) ? ch.GetString() ?? "" : "",
                    ["trade_no"]    = p.TryGetProperty("trade_no", out var tn) ? tn.GetString() ?? "" : "",
                    ["remark"]      = "",
                });
            }
        }

        // 抹零 / 旧版整单折扣的差额 → round_off：ERP 的 payable = 重算应收 − round_off，
        // 且要求实收 ≥ payable。旧报文把抹零记在 discount_amount_cents 里，v2 必须说成 round_off
        // 才会被认（discount_amount 现在由 ERP 按促销自算，传了也不重复打折）。
        var roundOff = Math.Max(0m, decimal.Round((goodsCents - paidCents) / 100m, 2, MidpointRounding.AwayFromZero));
        var orderNo = root.TryGetProperty("order_no", out var on) ? on.GetString() ?? "" : "";
        var ticketNo = root.TryGetProperty("ticket_no", out var tk) ? tk.GetString() ?? orderNo : orderNo;

        var v2 = new Dictionary<string, object?>
        {
            ["warehouse_id"] = AppConfig.Backend.WarehouseId,
            ["member_id"]    = null,
            ["member_card"]  = root.TryGetProperty("member_card", out var mc) ? mc.GetString() ?? "" : "",
            ["member_name"]  = root.TryGetProperty("member_name", out var mn) ? mn.GetString() ?? "" : "",
            ["member_phone"] = "",
            ["items"]        = v2Items,
            ["payments"]     = v2Pays,
            ["coupon_ids"]   = new List<long>(),
            ["discount_amount"] = 0m,
            ["round_off"]    = roundOff,
            ["remark"]       = "旧版队列报文迁移补传（原单 " + orderNo + "）",
            ["local_order_no"] = orderNo,
            ["ticket_no"]      = ticketNo,
            ["coupon_codes"]   = "",
            ["coupon_cut"]     = 0m,
            ["cashier_code"]   = root.TryGetProperty("cashier_code", out var cc) ? cc.GetString() ?? "" : "",
            ["cashier_name"]   = root.TryGetProperty("cashier_name", out var cn) ? cn.GetString() ?? "" : "",
            ["received"]       = paidCents / 100m,
            ["change"]         = 0m,
            ["device_no"]      = root.TryGetProperty("device_no", out var dn) ? dn.GetString() ?? "" : DeviceNo,
        };
        return JsonSerializer.Serialize(v2, JsOpts);
    }

    /// <summary>把米粒支付方式名映射成 SupermarketERP 的 pay_type 键（大写）。
    /// 米粒侧可能是中文（现金/微信/支付宝/银联/会员余额）或英文（CASH/WECHAT…），都兼容。
    /// 兜底回 CASH，避免整单因支付类型不对被后台拒。</summary>
    private static string MapPayType(string? method)
    {
        if (string.IsNullOrWhiteSpace(method)) return "CASH";
        var m = method.Trim();
        // pay_type 口径必须与 ERP pay_method 表的 code 一致（ERP 收到后统一 toUpperCase 落库）：
        //   扣储值的判定 = pay_method 里 behavior_type=MEMBER_BALANCE 的 code（内置 'BALANCE'）——
        //   写成 'MEMBER_BALANCE' 不在集合里，会员储值会变成普通记账（钱不扣）；
        //   银行卡/银联在 ERP 内置 code 是 'BANK'；聚合收款内置是 'JUCAI'。
        if (m.Contains("现金") || m.Equals("CASH", StringComparison.OrdinalIgnoreCase)) return "CASH";
        if (m.Contains("微信") || m.Equals("WECHAT", StringComparison.OrdinalIgnoreCase)) return "WECHAT";
        if (m.Contains("支付宝") || m.Equals("ALIPAY", StringComparison.OrdinalIgnoreCase)) return "ALIPAY";
        if (m.Contains("银联") || m.Contains("银行卡") || m.Contains("刷卡")
            || m.Equals("UNIONPAY", StringComparison.OrdinalIgnoreCase)
            || m.Equals("BANK", StringComparison.OrdinalIgnoreCase)) return "BANK";
        if (m.Contains("聚合") || m.Equals("JUCAI", StringComparison.OrdinalIgnoreCase)) return "JUCAI";
        if (m.Contains("余额") || m.Contains("会员")
            || m.Equals("MEMBER_BALANCE", StringComparison.OrdinalIgnoreCase)
            || m.Equals("BALANCE", StringComparison.OrdinalIgnoreCase)) return "BALANCE";
        // ★ v1.0.118：太米积分单独一个 pay_type。之前没这条，太米那笔按兜底走了 CASH ——
        //   后台把积分抵扣记成现金，钱没扣、账还平了（最坏的一种错账）。
        if (m.Contains("太米") || m.Equals("TAIMI", StringComparison.OrdinalIgnoreCase)) return "TAIMI";
        if (m.Contains("其他") || m.Equals("OTHER", StringComparison.OrdinalIgnoreCase)) return "OTHER";
        return "CASH";
    }

    // ==================================================================
    //  入队 / 上传
    // ==================================================================

    /// <summary>收款成功后调用：入队 + 立刻尝试上传一次（不阻塞收款，失败就留在队列里）。</summary>
    public static void Queue(string orderNo, string payload)
    {
        if (string.IsNullOrEmpty(orderNo) || string.IsNullOrEmpty(payload)) return;
        try { AppDb.UploadEnqueue(orderNo, payload); }
        catch { return; }

        // v96 设备日志：收款单入队（什么时候卖的、单号多少，本机也留一份）
        FileLog.Device("订单入队", "单号=" + orderNo + " | 待传=" + Pending());

        // 立刻打一次（大多数时候后台在线，这一下就传完了，收银员不用等定时器）
        // v1.0.20：如果正撞上上一轮上传还没结束，这一下会空手回来，而下一轮定时要等 60 秒——
        //   收银员收完钱马上到后台看，就会"有流水但看不见单"。所以这里两秒后再补一次。
        ThreadPool.QueueUserWorkItem(_ =>
        {
            try { Flush(); } catch { }
            try
            {
                if (AppDb.UploadQueued(orderNo))
                {
                    Thread.Sleep(2000);
                    Flush();
                }
            }
            catch { }
        });
    }

    /// <summary>启动时调用：起一个定时补传（每 60 秒一次），顺手先传一次历史积压。</summary>
    public static void Start()
    {
        Stop();
        _timer = new Timer(_ => { try { Flush(); } catch { } },
            null, TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(60));
    }

    public static void Stop()
    {
        try { _timer?.Dispose(); } catch { }
        _timer = null;
    }

    /// <summary>待传单数。</summary>
    public static int Pending() => AppDb.UploadPendingCount();

    /// <summary>上次上传的结果（含后台线程自动传的那次）。状态栏/诊断页直接读它，不必再自己发一次请求。</summary>
    public static (int Ok, int Dup, int Fail, string Msg) Last { get; private set; }

    /// <summary>上次成功上传的时刻；一次都没传成功则为 null。</summary>
    public static DateTime? LastOkAt { get; private set; }

    /// <summary>
    /// 把队列里的单子逐笔推给 SupermarketERP（/api/pos/checkout，每单一次）。
    /// 返回 (成功, 0, 失败, 说明)；失败的单留在队列里，下次再来。
    /// </summary>
    public static (int Ok, int Dup, int Fail, string Msg) Flush()
    {
        if (!Configured) return Record(0, 0, 0, "后台地址或接口密钥没配，稍后再传");
        if (Interlocked.CompareExchange(ref _busy, 1, 0) != 0) return (0, 0, 0, "上一次上传还没结束");

        try
        {
            var batch = AppDb.UploadPeek(50);
            if (batch.Count == 0) return (0, 0, 0, "");   // 队列空：不算一次上传，不刷新 Last

            // ★ v1.0.105 令牌自动续期：本地解 JWT 就知道过期了（不必先白跑一趟拿 401）。
            //   这一句修掉的正是 2026-10-14 那起"数据传不到后台"：
            //   令牌 12 小时过期后，原实现每60 秒拿同一把过期令牌重试，队列只增不减、永不自愈。
            if (BackendAuth.TokenExpired())
            {
                if (!BackendAuth.EnsureFreshTokenOn401())
                {
                    var why = BackendAuth.CanRenew
                        ? "后台令牌已过期且自动续期失败，本批稍后再试"
                        : "后台令牌已过期，请到「设置 → 后台连接」重新激活一次";
                    // 关键：**不逐单调 UploadFail**。认证类失败与单据内容无关，
                    //   50 单各刷一次重试计数只会把 Tries 刷爆，日志里全是无意义的"失败"。
                    //   原样留着（不 Tries+1），等下一轮续上令牌再整体重传。
                    return Record(0, 0, batch.Count, why);
                }
            }

            int ok = 0, fail = 0, dup = 0, authFail = 0, dead = 0;
            string authMsg = "";
            foreach (var kv in batch)
            {
                try
                {
                    // 旧版 v1 报文先迁移（升级前没收完的队列行）；迁移失败留原样，
                    // 让下面的 POST 把后台的人话错误带回来（比静默丢弃强）。
                    var bodyJson = kv.Value;
                    try { var migrated = TryMigrateLegacy(bodyJson); if (migrated != null) bodyJson = migrated; }
                    catch { /* 迁移出错就用原报文试，别把一单吞了 */ }

                    bool success = false, duplicated = false, isAuth = false;
                    string msg = "";

                    // 最多试两次：第一次若撞 401，续期后原样重放一次
                    //（checkout 按 local_order_no 幂等，重放安全，不会重复入账）。
                    for (int attempt = 0; attempt < 2 && !success; attempt++)
                    {
                        if (attempt > 0 && !BackendAuth.EnsureFreshTokenOn401()) break;

                        using var req = new HttpRequestMessage(HttpMethod.Post, BackendAuth.Api("pos/checkout"));
                        BackendAuth.Apply(req);
                        req.Content = new StringContent(bodyJson, Encoding.UTF8, "application/json");

                        using var resp = Http.Send(req);
                        var body = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();

                        if ((int)resp.StatusCode == 401)
                        {
                            isAuth = true;
                            msg = "未登录或登录已过期";
                            continue;               // 续期后重放
                        }

                        duplicated = false;
                        try
                        {
                            using var doc = JsonDocument.Parse(body);
                            var root = doc.RootElement;
                            success = resp.IsSuccessStatusCode
                                && root.ValueKind == JsonValueKind.Object
                                && root.TryGetProperty("code", out var c) && c.GetInt32() == 0;
                            if (success)
                            {
                                // ★ v1.0.101：ERP 幂等返回（data.duplicated=true）—— 这个本地单号
                                //   早就入过账（断网恢复后队列重放），本次没有重复出库/收款。
                                //   队列行照样清（单已入账，不用再传），但计数走 dup 不走 ok：
                                //   设备日志「后台已有 N」说的就是这种，对账时能看出重放过。
                                duplicated = root.TryGetProperty("data", out var dd)
                                    && dd.ValueKind == JsonValueKind.Object
                                    && dd.TryGetProperty("duplicated", out var du)
                                    && du.ValueKind == JsonValueKind.True;
                            }
                            if (!success)
                                msg = root.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String
                                    ? (m.GetString() ?? "后台拒绝了这次上传") : "后台返回异常：" + Truncate(body, 120);
                        }
                        catch
                        {
                            msg = "后台返回的数据解析不了：" + Truncate(body, 120);
                        }
                    }

                    if (success) { AppDb.UploadDone(kv.Key); if (duplicated) dup++; else ok++; }
                    else if (isAuth)
                    {
                        // 认证类失败同样不刷 Tries（见上面注释），只留一笔人话给排障
                        AppDb.UploadFail(kv.Key, msg);
                        authFail++; authMsg = msg;
                    }
                    else
                    {
                        // v1.0.20：商品已被删/下架这类单，重试一万次也不会成功——
                        //   以前它们永远留在队列里每 60 秒重试一次，状态栏一直红着"上传失败"，
                        //   真正的新单反倒被日志噪音淹没。改成一次判定 + 停传留档。
                        if (IsPermanentFailure(msg)) { AppDb.UploadAbandon(kv.Key, msg); dead++; }
                        else { AppDb.UploadFail(kv.Key, msg); fail++; }
                    }
                }
                catch (Exception ex)
                {
                    AppDb.UploadFail(kv.Key, "连不上后台：" + ex.Message);
                    fail++;
                }
            }

            // 整批都是认证问题 → 状态栏要给一句能照做的提示，而不是笼统的"部分失败"
            if (authFail > 0 && ok == 0 && dup == 0 && fail == 0)
                return Record(0, 0, authFail,
                    authMsg + "（请检查后台连接，或到「设置 → 后台连接」重新激活）");

            var tail = "";
            if (dead > 0) tail = dead + " 笔历史单已停传（商品已下架或删除，需后台处理后重收）";
            if (fail > 0) tail = (tail.Length > 0 ? tail + "；" : "") + "部分订单上传失败，稍后自动重试";
            return Record(ok, dup, fail, tail);
        }
        finally
        {
            Interlocked.Exchange(ref _busy, 0);
        }
    }

    /// <summary>记下这次上传的结果（供状态栏 / 诊断展示），原样返回。</summary>
    private static (int Ok, int Dup, int Fail, string Msg) Record(int ok, int dup, int fail, string msg)
    {
        Last = (ok, dup, fail, msg);
        if (fail == 0 && msg.Length == 0) LastOkAt = DateTime.Now;

        // v96 设备日志：只记"真发生了"的那几次 —— 订单是必须传上去的，
        // 哪天没传成功、后台说了什么，日志里要能对上账。
        if (ok > 0 || dup > 0 || fail > 0 || msg.Length > 0)
            FileLog.Device("订单上报", "新增 " + ok + " / 后台已有 " + dup + " / 失败 " + fail
                + (msg.Length > 0 ? "（" + msg + "）" : "") + " | 仍待传=" + Pending());
        return Last;
    }

    /// <summary>后台连通性自检（「同步诊断」用）。</summary>
    public static (bool Ok, string Msg) Probe()
    {
        try
        {
            // v1.0.105：先续期再探。否则令牌过期时诊断页永远报"未登录"，
            // 而用户看到的是一个他自己无法解决的结论（"网络不通"其实网络是通的）。
            if (BackendAuth.TokenExpired()) BackendAuth.EnsureFreshTokenOn401();

            var url = BackendAuth.Api("pos/config");
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            var body = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            if ((int)resp.StatusCode == 401)
                return (false, "后台令牌已过期，请在「设置 → 后台连接」重新激活一次");
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            if (root.ValueKind == JsonValueKind.Object
                && root.TryGetProperty("code", out var c) && c.GetInt32() == 0)
                return (true, "后台在线");
            return (false, "后台返回异常：" + Truncate(body, 120));
        }
        catch (Exception ex)
        {
            return (false, "连不上后台：" + ex.Message);
        }
    }

    private static string Truncate(string s, int n) =>
        string.IsNullOrEmpty(s) ? "" : (s.Length <= n ? s : s.Substring(0, n) + "…");

    /// <summary>
    /// v1.0.20：这条错是不是"改档案也没用"的死错（重试再多次都一样）。
    /// 只认后台 checkout 返回的那几句人话，别的（网络、超时、500、令牌）一律重试。
    /// </summary>
    private static bool IsPermanentFailure(string msg)
    {
        if (string.IsNullOrEmpty(msg)) return false;
        return msg.Contains("商品不存在")
            || msg.Contains("已下架")
            || msg.Contains("已删除")
            || msg.Contains("已被删除")
            || msg.Contains("规格不存在")
            || msg.Contains("门店不存在");
    }
}
