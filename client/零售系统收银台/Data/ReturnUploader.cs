using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using MiLiCashier.Models;

namespace MiLiCashier.Data;

/// <summary>
/// 退货上报（v1.0.104）：把 RecordsWindow 里的退货操作推给 ERP /api/pos/orders/:id/return。
///
/// 流程：
///   1. 用本地 TicketNo（小票号）调 /pos/orders/lookup 找到 ERP 里的 pos_order.id
///   2. POST /pos/orders/:id/return mode=all（整单退）
///   3. 成功 → 更新本地 PaymentRecord 状态为「已退款」+ 写日志；失败 → 留在本机让用户重试
///
/// 注意：
///   - 现金退款本机上已经做了账目标记，这里只是同步给 ERP
///   - 会员余额退款同上
///   - 巨彩付/微信/支付宝/银联：先调支付网关原路退款（本地逻辑），再调 ERP 红冲订单
/// </summary>
public static class ReturnUploader
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(15) };    private static readonly JsonSerializerOptions Js = new()
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false,
    };

    /// <summary>
    /// 按本地小票号整单退货。返回 true 表示 ERP 侧已成功红冲。
    /// </summary>
    public static bool SyncToErp(string ticketNo, decimal refundAmount, string refundMethod, string operatorName)
    {
        if (string.IsNullOrWhiteSpace(ticketNo)) return false;
        if (!BackendAuth.Configured) return false;

        try
        {
            // 1) 用 ticket_no 查 ERP 订单 id
            var url = $"{BackendAuth.Api("pos/orders/lookup")}?no={Uri.EscapeDataString(ticketNo)}";
            using var req1 = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req1);
            using var resp1 = Http.Send(req1);
            var txt1 = resp1.Content.ReadAsStringAsync().GetAwaiter().GetResult();

            using var doc1 = JsonDocument.Parse(txt1);
            var root1 = doc1.RootElement;
            if (root1.TryGetProperty("code", out var c1) && c1.GetInt32() == 0
                && root1.TryGetProperty("data", out var d1) && d1.ValueKind == JsonValueKind.Array)
            {
                long? orderId = null;
                foreach (var el in d1.EnumerateArray())
                {
                    if (el.TryGetProperty("id", out var idEl) && idEl.ValueKind == JsonValueKind.Number)
                        orderId = idEl.GetInt64();
                    if (orderId.HasValue) break;
                }
                if (!orderId.HasValue) return false;

                // 2) POST 整单退货
                var body = new { mode = "all", reason = $"ERP退货同步：{refundMethod} ¥{refundAmount:F2}" };
                var url2 = $"{BackendAuth.Api($"pos/orders/{orderId}")}/return";
                using var req2 = new HttpRequestMessage(HttpMethod.Post, url2);
                BackendAuth.Apply(req2);
                req2.Content = new StringContent(JsonSerializer.Serialize(body, Js), Encoding.UTF8, "application/json");
                using var resp2 = Http.Send(req2);
                var txt2 = resp2.Content.ReadAsStringAsync().GetAwaiter().GetResult();

                using var doc2 = JsonDocument.Parse(txt2);
                var root2 = doc2.RootElement;
                if (root2.TryGetProperty("code", out var c2) && c2.GetInt32() == 0)
                    return true;

                // 解析错误信息，便于前端提示
                var errMsg = root2.TryGetProperty("msg", out var m2) && m2.ValueKind == JsonValueKind.String
                    ? m2.GetString() ?? "ERP退货失败" : "ERP退货失败";
                FileLog.Device("退货上报ERP失败", $"ticket={ticketNo} orderId={orderId} msg={errMsg}");
                return false;
            }
            return false;
        }
        catch (Exception ex)
        {
            FileLog.Device("退货上报ERP异常", $"ticket={ticketNo} {ex.Message}");
            return false;
        }
    }

    // ==================== v1.5.4：单品退 ====================
    //
    //  整单退只要一个订单 id；单品退还得知道「哪一行、能退几件」——
    //  这个口径只有后台算得准（订单级优惠按实付占比摊到明细、已退数量从退款单累计）。
    //  所以先 Detail() 取回可退明细给收银员勾，退的时候再按 order_item_id 回传。

    /// <summary>订单明细里的一行（后台口径）。</summary>
    public sealed class DetailItem
    {
        public long OrderItemId { get; init; }
        public string Name { get; init; } = "";
        public decimal Qty { get; init; }
        public decimal RefundedQty { get; init; }
        public decimal CanQty { get; init; }
        /// <summary>实付单价（已摊订单级优惠）。</summary>
        public decimal PaidUnit { get; init; }
        /// <summary>挂单价。</summary>
        public decimal Price { get; init; }
    }

    public sealed class OrderDetail
    {
        public long OrderId { get; init; }
        public decimal Paid { get; init; }
        public decimal Refunded { get; init; }
        public decimal Refundable { get; init; }
        public List<DetailItem> Items { get; init; } = new();
    }

    /// <summary>要退的一行：前台明细 id + 退几件。</summary>
    public sealed class RefundLine
    {
        public long OrderItemId { get; init; }
        public string Name { get; init; } = "";
        public decimal Qty { get; init; }
    }

    /// <summary>
    /// 按小票号取订单明细（含每行可退数量）。后台不通 / 未配置时返回 null，
    /// 调用方退回本机 SaleItems 只做展示（那种行没有 order_item_id，不能退）。
    /// </summary>
    public static OrderDetail? Detail(string ticketNo)
    {
        if (string.IsNullOrWhiteSpace(ticketNo) || !BackendAuth.Configured) return null;
        try
        {
            var url = $"{BackendAuth.Api("pos/orders/detail")}?no={Uri.EscapeDataString(ticketNo)}";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            BackendAuth.Apply(req);
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (!root.TryGetProperty("code", out var c) || c.GetInt32() != 0) return null;
            if (!root.TryGetProperty("data", out var d) || d.ValueKind != JsonValueKind.Object) return null;

            decimal Num(string k) => d.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDecimal() : 0m;
            var od = new OrderDetail
            {
                OrderId = d.TryGetProperty("id", out var idv) && idv.ValueKind == JsonValueKind.Number ? idv.GetInt64() : 0,
                Paid = Num("paid"),
                Refunded = Num("refunded"),
                Refundable = Num("refundable"),
            };
            if (d.TryGetProperty("items", out var arr) && arr.ValueKind == JsonValueKind.Array)
            {
                foreach (var it in arr.EnumerateArray())
                {
                    decimal N(string k) => it.TryGetProperty(k, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDecimal() : 0m;
                    od.Items.Add(new DetailItem
                    {
                        OrderItemId = it.TryGetProperty("order_item_id", out var oi) && oi.ValueKind == JsonValueKind.Number ? oi.GetInt64() : 0,
                        Name = it.TryGetProperty("product_name", out var nm) && nm.ValueKind == JsonValueKind.String ? (nm.GetString() ?? "") : "",
                        Qty = N("qty"),
                        RefundedQty = N("refund_qty"),
                        CanQty = N("can_qty"),
                        PaidUnit = N("paid_unit"),
                        Price = N("unit_price"),
                    });
                }
            }
            return od;
        }
        catch (Exception ex)
        {
            FileLog.Device("订单明细取回失败", $"ticket={ticketNo} {ex.Message}");
            return null;
        }
    }

    /// <summary>
    /// 单品退货上报：POST /pos/orders/:id/return body.items=[{orderItemId,refundQty}]。
    /// 返回 (成功?, 提示, 后台认定的退款金额)。后台失败时调用方**不要**继续退钱 ——
    /// 否则本地钱退了、后台没红冲，账就对不上。
    /// </summary>
    public static (bool Ok, string Message, decimal Amount) SyncItemsToErp(
        long orderId, List<RefundLine> lines, string refundMethod)
    {
        if (orderId <= 0 || lines == null || lines.Count == 0) return (false, "没有可退的明细", 0m);
        if (!BackendAuth.Configured) return (false, "后台未配置，无法退货", 0m);
        try
        {
            var body = new
            {
                items = lines.Select(l => new { orderItemId = l.OrderItemId, refundQty = l.Qty, productName = l.Name }).ToArray(),
                reason = $"收银台单品退：{refundMethod}",
            };
            var url = $"{BackendAuth.Api($"pos/orders/{orderId}")}/return";
            using var req = new HttpRequestMessage(HttpMethod.Post, url);
            BackendAuth.Apply(req);
            req.Content = new StringContent(JsonSerializer.Serialize(body, Js), Encoding.UTF8, "application/json");
            using var resp = Http.Send(req);
            var txt = resp.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            using var doc = JsonDocument.Parse(txt);
            var root = doc.RootElement;
            if (root.TryGetProperty("code", out var c) && c.GetInt32() == 0)
            {
                var data = root.TryGetProperty("data", out var d) ? d : default;
                bool ok = !(data.ValueKind == JsonValueKind.Object
                            && data.TryGetProperty("ok", out var okEl) && okEl.ValueKind == JsonValueKind.False);
                decimal amt = data.ValueKind == JsonValueKind.Object
                              && data.TryGetProperty("amount", out var amtEl) && amtEl.ValueKind == JsonValueKind.Number
                    ? amtEl.GetDecimal() : 0m;
                var msg = data.ValueKind == JsonValueKind.Object
                          && data.TryGetProperty("message", out var mEl) && mEl.ValueKind == JsonValueKind.String
                    ? (mEl.GetString() ?? "") : "";
                FileLog.Device("单品退同步ERP", $"orderId={orderId} ok={ok} amt={amt} msg={msg}");
                return (ok, msg, amt);
            }
            var errMsg = root.TryGetProperty("msg", out var m) && m.ValueKind == JsonValueKind.String
                ? (m.GetString() ?? "ERP退货失败") : "ERP退货失败";
            FileLog.Device("单品退同步ERP失败", $"orderId={orderId} msg={errMsg}");
            return (false, errMsg, 0m);
        }
        catch (Exception ex)
        {
            FileLog.Device("单品退同步ERP异常", $"orderId={orderId} {ex.Message}");
            return (false, ex.Message, 0m);
        }
    }
}
