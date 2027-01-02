using System;

namespace MiLiCashier.Models;

/// <summary>
/// 收银台动作码表（v94）。
///
/// 为什么要用「码」而不是直接写中文：
///   ① 后台按码统计（改价几次、删行几次），改文案不影响历史数据；
///   ② 客户端 / 后台 / 以后的小程序各写各的界面，码是唯一的，中文名只是展示；
///   ③ 风险等级绑在码上，新增动作只要在这里登记一次，前端判定、后台展示都对得上。
///
/// ⚠️ 已经上线的码**只增不改**：改了码，后台历史日志就对不上了（老数据还在库里）。
/// </summary>
public static class LogAct
{
    // ---- 单内动作 ----
    public const string GoodsAdd     = "goods.add";      // 录入商品（扫码 / 点选 / 查找窗）
    public const string GoodsMiss    = "goods.miss";     // 扫到本机没有档案的条码
    public const string GoodsBlocked = "goods.blocked";  // 扫到淘汰 / 停用商品（被拦下）
    /// <summary>扫码建档：当场把新货登记成商品档案（v100）。</summary>
    public const string GoodsCreate  = "goods.create";

    /// <summary>
    /// 未定价商品（档案零售价 = 0）录入本单时，收银员现场录了一次售价（v1.0.53）。
    ///
    /// 为什么要单独留痕：这类商品**没有档案价可以对**，事后复核时"这一单卖的价"
    /// 只存在于这条日志里 —— 与「改价」区分开，才不会把正常业务当成可疑单子查。
    /// </summary>
    public const string GoodsPriceAsk = "goods.priceask";
    public const string LineRemove   = "line.remove";    // 删除商品行
    public const string LinePrice    = "line.price";     // 改价
    public const string LineQty      = "line.qty";       // 改数量
    public const string LineDiscount = "line.discount";  // 单品打折

    /// <summary>手工赠送：收银员把选中商品标为赠品（价格归零，gift_kind=manual）（v1.0.102）。</summary>
    public const string LineGift = "line.gift";
    public const string BillDiscount = "bill.discount";  // 整单打折
    public const string BillManual   = "bill.manual";    // 手动金额
    public const string BillClear    = "bill.clear";     // 清空 / 结束本单（有货未收款）

    // ---- 挂单 ----
    public const string HoldCreate = "hold.create";      // 挂单
    public const string HoldRecall = "hold.recall";      // 取单
    public const string HoldDelete = "hold.delete";      // 丢弃挂单

    /// <summary>取单时发现商品调过价，商户选了按哪个价结算（v95）</summary>
    public const string HoldPriceChoice = "hold.pricechoice";

    // ---- 收付款 ----
    public const string PaySettle  = "pay.settle";       // 收款结清
    public const string PayPartial = "pay.partial";      // 部分收款（拆分）
    public const string PayFail    = "pay.fail";         // 收款失败
    public const string PayRefund  = "pay.refund";       // 退款
    public const string TicketPrint = "ticket.print";     // 补打小票（v1.5.4）

    // ---- 会员 ----
    public const string MemberBind  = "member.bind";     // 绑定会员
    public const string MemberClear = "member.clear";    // 清除会员

    // ---- 账号 / 班次 ----
    public const string UserLogin  = "user.login";
    public const string UserLogout = "user.logout";
    public const string ShiftClose = "shift.close";

    /// <summary>权限授权放行（2026-12-15）：无权限/超金额红线时，由店长输账号密码或授权码放行。
    /// 必须单独留痕 —— 事后查"这单为什么 3 折卖出去了"，要能看到是谁授权的。</summary>
    public const string PermAuth   = "perm.auth";

    /// <summary>动作码 → 中文名（本地日志列表与上传报文都用它）</summary>
    public static string Name(string code) => code switch
    {
        GoodsAdd     => "录入商品",
        GoodsMiss    => "扫到无档案商品",
        GoodsBlocked => "扫到禁售商品",
        GoodsCreate  => "扫码建档（新建商品档案）",
        GoodsPriceAsk => "未定价商品录入售价",
        LineRemove   => "删除商品行",
        LinePrice    => "改价",
        LineQty      => "改数量",
        LineDiscount => "单品打折",
        LineGift     => "手工赠送",
        BillDiscount => "整单打折",
        BillManual   => "手动金额",
        BillClear    => "清空/结束本单",
        HoldCreate   => "挂单",
        HoldRecall   => "取单",
        HoldDelete   => "丢弃挂单",
        HoldPriceChoice => "取单价差处理",
        PaySettle    => "收款结清",
        PayPartial   => "部分收款",
        PayFail      => "收款失败",
        PayRefund    => "退款",
        MemberBind   => "绑定会员",
        MemberClear  => "清除会员",
        UserLogin    => "登录",
        UserLogout   => "退出",
        ShiftClose   => "交班",
        PermAuth     => "权限授权放行",
        _            => code,
    };

    /// <summary>动作码 → 大类（后台列表按大类筛）</summary>
    public static string Type(string code) => code switch
    {
        HoldCreate or HoldRecall or HoldDelete or HoldPriceChoice => "hold",
        PaySettle or PayPartial or PayFail or PayRefund => "pay",
        MemberBind or MemberClear => "member",
        UserLogin or UserLogout => "user",
        ShiftClose => "shift",
        PermAuth => "auth",
        _ => "bill",
    };
}

/// <summary>
/// 一条收银日志。
///
/// 设计原则：**能还原"改前是什么、改后是什么"**。
///   只写"改了价"没有用 —— 出问题时要回答的是"原来 12 块，他改成 3 块，这一单少收 9 块"。
///   所以改价/改数量/打折这几类，前值后值都必须落下来。
///
/// 字段与后台 pos_cashier_log 一一对应（金额一律【分】传，本地存【元】）。
/// </summary>
public sealed class CashierLog
{
    // ⚠️ 一律用**属性**而不是字段：WPF 的 DataGrid / DataTrigger 只认属性，
    //    写成字段的话列表会静默空白（不报错，最难查的那种）。
    public int Id { get; set; }
    public string LogNo { get; set; } = "";

    public string CashierCode { get; set; } = "";
    public string CashierName { get; set; } = "";
    public string DeviceNo { get; set; } = "";
    public string TicketNo { get; set; } = "";
    public string OrderNo { get; set; } = "";

    public string Type { get; set; } = "";
    public string Action { get; set; } = "";
    public string ActionName { get; set; } = "";

    /// <summary>0 正常 · 1 关注 · 2 高危（见 LogStore.RiskOf）</summary>
    public int Risk { get; set; }

    public string Sku { get; set; } = "";
    public string Barcode { get; set; } = "";
    public string GoodsName { get; set; } = "";

    public decimal QtyBefore { get; set; }
    public decimal QtyAfter { get; set; }
    public decimal PriceBefore { get; set; }
    public decimal PriceAfter { get; set; }
    public decimal TotalBefore { get; set; }
    public decimal TotalAfter { get; set; }

    /// <summary>影响金额（元）。正数 = 少收 / 让利，负数 = 多收。</summary>
    public decimal Diff { get; set; }

    /// <summary>一句话说清做了什么（后台列表直接显示）</summary>
    public string Detail { get; set; } = "";

    /// <summary>原始明细 JSON（整单快照等，排障用）</summary>
    public string Extra { get; set; } = "";

    /// <summary>发生时间 yyyy-MM-dd HH:mm:ss</summary>
    public string LogAt { get; set; } = "";

    /// <summary>0 待传 / 1 已传</summary>
    public int Uploaded { get; set; }
    public int Tries { get; set; }
    public string LastError { get; set; } = "";

    // ---------------- 显示辅助（本地日志窗 / 截图用） ----------------

    /// <summary>列表里显示的时间（只到分秒，省地方）</summary>
    public string TimeText => LogAt.Length >= 19 ? LogAt.Substring(5, 14) : LogAt;

    public string RiskText => Risk >= 2 ? "高危" : (Risk == 1 ? "关注" : "正常");

    public string CashierText => CashierName.Length > 0 ? CashierName : CashierCode;

    /// <summary>「变更」列：改前 → 改后</summary>
    public string DeltaText
    {
        get
        {
            var parts = new System.Collections.Generic.List<string>();
            if (Action == LogAct.LinePrice)
                parts.Add($"单价 {PriceBefore:0.00} → {PriceAfter:0.00}");
            else if (Action == LogAct.LineQty || Action == LogAct.GoodsAdd)
                parts.Add($"数量 {NumFmt(QtyBefore)} → {NumFmt(QtyAfter)}");
            else if (Action == LogAct.LineDiscount || Action == LogAct.BillDiscount)
                parts.Add($"折扣 {NumFmt(QtyBefore)}% → {NumFmt(QtyAfter)}%");

            if (TotalBefore > 0m || TotalAfter > 0m)
                parts.Add($"本单 {TotalBefore:0.00} → {TotalAfter:0.00}");

            return parts.Count > 0 ? string.Join("　", parts) : "—";
        }
    }

    public string DiffText => Diff > 0m ? $"-{Diff:0.00}" : (Diff < 0m ? $"+{-Diff:0.00}" : "");

    /// <summary>上传状态：0 待上传 · 1 已上传 · 2 仅本机留存（上传开关打开之前的记录，不补传）</summary>
    public string UploadText => Uploaded == 1
        ? "已上传"
        : (Uploaded == 2 ? "仅本机留存" : (Tries > 0 ? $"待传（失败 {Tries} 次）" : "待上传"));

    private static string NumFmt(decimal v) => v.ToString("0.###");
}
