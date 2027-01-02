using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using MiLiCashier.Data;
using MiLiCashier.Models;
using MiLiCashier.Payments;

namespace MiLiCashier;

/// <summary>
/// 收款记录查看 + 退款窗口。每笔收款落本地库（见 AppDb.PaymentRecords），这里用于对账与退款。
/// 退款按记录通道分发：会员余额本地加回；巨彩付/模拟走对应通道的 Refund（按订单号退款）。
///
/// v1.5.4：
///   · 「补打小票」—— 按本机流水 + 当前小票模板重打一张，票面标「补打」；
///   · 「单品退」—— 明细逐行勾选、填件数，只退这部分；后台按明细红冲并回写库存，
///     后台不通时不允许单品退（否则钱退了、账和货都没动）。
/// </summary>
public partial class RecordsWindow : Window
{
    /// <summary>当前选中记录的可退明细（ERP 口径优先，离线时退回本机明细只做展示）。</summary>
    private List<RefundRow> _rows = new();
    private long _erpOrderId;
    private decimal _erpRefundable;
    private bool _erpDetailOk;
    private string _loadedTicket = "";
    public RecordsWindow()
    {
        InitializeComponent();
        Ime.Disable(this);   // 这窗口只输码/数字，关掉中文输入法（否则字母数字会被 IME 组成汉字）

    }

    private void Window_Loaded(object sender, RoutedEventArgs e) => Refresh();

    private void Refresh()
    {
        // v1.0.09：只认这台机「配置生效」之后收的钱 —— 装机调试期收的测试单不该混在对账里
        // （判据与清理见 Data/ConfigBaseline）。基线为空 = 配置还没齐，原样全显示。
        var since = ConfigBaseline.SinceIso();
        var all = AppDb.GetRecentRecords(300, since);

        // v107：查询框过滤。先在内存里筛（一次也就读 300 条），不改 SQL ——
        // 这样"按尾号查"跟列表看到的是同一份数据，不会出现"查到了但页面上没有"。
        var kw = (KwBox?.Text ?? "").Trim();
        var list = kw.Length == 0 ? all : all.Where(r => MatchOrder(r, kw)).ToList();
        Grid.ItemsSource = list;

        var success = list.Where(r => r.Status == "成功").ToList();
        var total = success.Sum(r => r.Amount);
        SummaryText.Text = $"共 {list.Count} 笔，成功 {success.Count} 笔，成功金额 {total:C}"
                         + (since.Length > 0 ? $" · 仅显示 {since} 之后的记录" : "");
        if (FilterText != null)
            FilterText.Text = kw.Length > 0 ? $"已按「{kw}」筛出 {list.Count} 笔（原 {all.Count} 笔）" : "";

        // 基线之前还有存货 → 给个手动清理入口（首次登录没清、或后来又攒出来的情况）
        var stale = since.Length > 0 ? ConfigBaseline.StaleStats(since) : new ConfigBaseline.Stale();
        ClearHistoryBtn.Visibility = (stale.Count > 0 || stale.Upload > 0) ? Visibility.Visible : Visibility.Collapsed;
        ClearHistoryBtn.Content = stale.Count > 0 ? $"清理历史数据（{stale.Count} 笔）" : "清理历史数据";
    }

    private void ClearHistoryBtn_Click(object sender, RoutedEventArgs e)
    {
        ConfigBaseline.EnforceOnce(this, force: true);
        Refresh();
    }

    private void RefreshBtn_Click(object sender, RoutedEventArgs e) => Refresh();

    // ---------------- 查询（v107） ----------------

    private void KwBox_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Refresh(); e.Handled = true; }
    }

    private void SearchBtn_Click(object sender, RoutedEventArgs e) => Refresh();

    private void ClearKwBtn_Click(object sender, RoutedEventArgs e)
    {
        KwBox.Text = "";
        Refresh();
        KwBox.Focus();
    }

    /// <summary>
    /// 一条记录算不算命中关键词（v107，纯函数，可单测）。
    ///
    /// 需求方要求「支持查询订单尾号后四位」：订单号是 <c>MT20260920102241</c> 这种，
    /// 顾客拿着小票回来只记得后四位，让收银员敲全 20 位不现实。
    /// 一律按**包含**匹配 —— 后四位、前缀、中间一段、整串，全都认得出来，
    /// 顺带把小票号 / 拆分组号 / 渠道流水号 / 会员名一起搜了（对账时哪个方便用哪个）。
    /// </summary>
    internal static bool MatchOrder(PaymentRecord r, string kw)
    {
        if (string.IsNullOrEmpty(kw)) return true;
        return r.OrderNo.Contains(kw, StringComparison.OrdinalIgnoreCase)
            || r.TicketNo.Contains(kw, StringComparison.OrdinalIgnoreCase)
            || r.SplitGroup.Contains(kw, StringComparison.OrdinalIgnoreCase)
            || r.TransactionId.Contains(kw, StringComparison.OrdinalIgnoreCase)
            || r.MemberName.Contains(kw, StringComparison.OrdinalIgnoreCase)
            || r.Method.Contains(kw, StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// 截图演示：塞几条样例记录 + 把查询框和键盘摆出来（**只进内存，不写库**）。
    /// 为什么要造假数据：需求方机器上可能一笔收款记录都没有，一张空表配个键盘
    /// 看不出这个查询框是干什么的，交付图就白拍了。
    /// </summary>
    internal void ShotFillSampleAndQuery(string kw)
    {
        var list = new List<PaymentRecord>
        {
            Sample("MT20260922102241", "42026092210224188", 38.50m, "微信", "巨彩付", "成功", "王芳", "T20260922001"),
            Sample("MT20260922102903", "42026092210290371", 12.00m, "现金", "现金", "成功", "", ""),
            Sample("MT20260922103512", "42026092210351255", 86.00m, "会员余额", "会员余额", "成功", "李静", ""),
            Sample("MT20260922104120", "42026092210412009", 65.00m, "支付宝", "巨彩付", "已退款", "", "T20260922004"),
        };
        var filtered = list.Where(r => MatchOrder(r, kw)).ToList();
        Grid.ItemsSource = filtered;
        KwBox.Text = kw;
        FilterText.Text = $"已按「{kw}」筛出 {filtered.Count} 笔（原 {list.Count} 笔）";
        SummaryText.Text = $"共 {filtered.Count} 笔，成功 {filtered.Count} 笔，"
                         + $"成功金额 {filtered.Sum(r => r.Amount):C}";
        UpdateLayout();
    }

    private static PaymentRecord Sample(string ticket, string order, decimal amt, string method,
        string channel, string status, string member, string txn)
        => new()
        {
            TicketNo = ticket,
            OrderNo = order,
            Amount = amt,
            Method = method,
            Channel = channel,
            Status = status,
            MemberName = member,
            TransactionId = txn,
            CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
        };

    /// <summary>
    /// 截图演示（v1.5.4）：把「单品退」明细面板摆出来 —— 勾一行全退、一行只退一部分。
    /// 样例只进内存，不联网、不写库。
    /// </summary>
    internal void ShotShowItemRefund()
    {
        if (Grid.Items.Count > 0) Grid.SelectedIndex = 0;
        _erpDetailOk = true;
        _erpOrderId = 9001;
        _erpRefundable = 38.50m;
        _rows = new List<RefundRow>
        {
            new() { OrderItemId = 1, Name = "立白 家庭装洗发水 2L", Qty = 1m, CanQty = 1m, PaidUnit = 15.90m, Price = 31.80m },
            new() { OrderItemId = 2, Name = "农夫山泉 550ml", Qty = 4m, CanQty = 4m, PaidUnit = 2.00m, Price = 2.00m },
            new() { OrderItemId = 3, Name = "小油菜（散装）", Qty = 0.536m, CanQty = 0.536m, PaidUnit = 5.60m, Price = 5.60m },
        };
        ItemsGrid.ItemsSource = _rows;
        ItemsGrid.Visibility = Visibility.Visible;
        foreach (var row in _rows) row.PropertyChanged += (_, __) => UpdateRefundTotal();
        _rows[0].IsChecked = true;
        _rows[1].IsChecked = true;
        _rows[1].RefundQty = 1m;
        RefundAmountBox.Text = "17.90";
        SelInfo.Text = "已选：微信 38.50 · 成功 · 订单 MT20260922102241";
        UpdateRefundTotal();
        UpdateLayout();
    }

    private void Grid_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (Grid.SelectedItem is PaymentRecord r)
        {
            SelInfo.Text = $"已选：{r.Method} {r.Amount:C} · {r.Status} · 订单 {r.OrderNo}"
                         + (r.RefundedAmt > 0m ? $" · 已退 {r.RefundedAmt:0.00}" : "")
                         + (r.SplitGroup.Length > 0 ? $" · 拆分单 {r.SplitGroup}" : "");
            RefundAmountBox.Text = r.Refundable.ToString("0.00");

            // 本单商品明细：按小票号回查（v72 起收款记录带小票号）
            var items = r.TicketNo.Length > 0 ? AppDb.GetSaleItems(r.TicketNo) : new List<string>();
            if (items.Count > 0)
            {
                ItemsInfo.Text = $"本单商品（{items.Count} 项）：" + string.Join("　｜　", items);
                ItemsInfo.Visibility = Visibility.Visible;
            }
            else
            {
                ItemsInfo.Text = "";
                ItemsInfo.Visibility = Visibility.Collapsed;
            }

            // v1.5.4：拉可退明细（后台口径优先；后台不通就退回本机明细，只展示不能勾退）
            _ = LoadItemsAsync(r);
        }
        else
        {
            SelInfo.Text = "未选择记录";
            RefundAmountBox.Text = "";
            ItemsInfo.Text = "";
            ItemsInfo.Visibility = Visibility.Collapsed;
            ClearItems();
        }
    }

    // ==================== v1.5.4：可退明细 ====================

    private void ClearItems()
    {
        _rows = new List<RefundRow>();
        _erpOrderId = 0;
        _erpRefundable = 0m;
        _erpDetailOk = false;
        _loadedTicket = "";
        ItemsGrid.ItemsSource = null;
        ItemsGrid.Visibility = Visibility.Collapsed;
        UpdateRefundTotal();
    }

    private async Task LoadItemsAsync(PaymentRecord rec)
    {
        // 截图模式：不联网，避免样例截图里冒出一条真实的后台明细
        if (UiSettings.ShotDefaults) return;
        if (_loadedTicket == rec.TicketNo && ItemsGrid.Visibility == Visibility.Visible) return;
        ClearItems();
        _loadedTicket = rec.TicketNo;

        ReturnUploader.OrderDetail? od = null;
        var ticket = rec.TicketNo;
        if (ticket.Length > 0)
            od = await Task.Run(() => ReturnUploader.Detail(ticket));

        var rows = new List<RefundRow>();
        if (od != null && od.Items.Count > 0)
        {
            _erpDetailOk = true;
            _erpOrderId = od.OrderId;
            _erpRefundable = od.Refundable;
            foreach (var it in od.Items)
            {
                rows.Add(new RefundRow
                {
                    OrderItemId = it.OrderItemId,
                    Name = it.Name,
                    Qty = it.Qty,
                    RefundedQty = it.RefundedQty,
                    CanQty = it.CanQty,
                    PaidUnit = it.PaidUnit > 0m ? it.PaidUnit : it.Price,
                    Price = it.Price,
                });
            }
        }
        else if (rec.TicketNo.Length > 0)
        {
            // 离线兜底：本机明细（没有 order_item_id，只能看，不能退）
            foreach (var it in AppDb.GetSaleRows(rec.OrderNo))
            {
                rows.Add(new RefundRow
                {
                    OrderItemId = 0,
                    Name = it.Name,
                    Unit = it.Unit,
                    Qty = it.Qty,
                    RefundedQty = 0m,
                    CanQty = it.Qty,
                    PaidUnit = it.UnitPrice,
                    Price = it.Price,
                });
            }
        }

        _rows = rows;
        ItemsGrid.ItemsSource = _rows;
        ItemsGrid.Visibility = _rows.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
        foreach (var row in _rows) row.PropertyChanged += (_, __) => UpdateRefundTotal();
        UpdateRefundTotal();
    }

    private void UpdateRefundTotal()
    {
        if (ItemsGrid == null) return;
        var picked = _rows.Where(x => x.IsChecked && x.RefundQty > 0m).ToList();
        if (picked.Count == 0)
        {
            if (ItemsInfo.Text.Length == 0) ItemsInfo.Visibility = Visibility.Collapsed;
            return;
        }
        var sum = picked.Sum(x => x.Amount);
        ItemsInfo.Text = $"已勾选 {picked.Count} 项，退 {picked.Sum(x => x.RefundQty):0.###} 件，合计退 {sum:0.00} 元"
                       + (_erpDetailOk ? "" : "（后台没连上，明细只能看，不能单品退）");
        ItemsInfo.Visibility = Visibility.Visible;
    }

    /// <summary>明细里勾好的一行，转成上报用的结构。</summary>
    private List<ReturnUploader.RefundLine> PickedLines()
        => _rows.Where(x => x.IsChecked && x.RefundQty > 0m)
                .Select(x => new ReturnUploader.RefundLine { OrderItemId = x.OrderItemId, Name = x.Name, Qty = x.RefundQty })
                .ToList();

    // ==================== v1.5.4：单品退 ====================

    private async void RefundItemsBtn_Click(object sender, RoutedEventArgs e)
    {
        if (Grid.SelectedItem is not PaymentRecord rec)
        {
            MessageBox.Show(this, "请先选择一条记录", "提示", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        if (rec.Status == "已退款")
        {
            MessageBox.Show(this, "这一单已经整单退完了", "无法退款", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        if (!_erpDetailOk || _erpOrderId <= 0)
        {
            MessageBox.Show(this,
                "连不上后台，拿不到这一单的可退明细。\n\n" +
                "单品退必须由后台按明细红冲（库存和退款单都在后台），请先检查网络/后台地址再试。",
                "单品退不可用", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        var lines = PickedLines();
        if (lines.Count == 0)
        {
            MessageBox.Show(this, "请在明细里勾选要退的商品，并填上退几件", "提示", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        var amt = _rows.Where(x => x.IsChecked && x.RefundQty > 0m).Sum(x => x.Amount);
        if (amt <= 0m)
        {
            MessageBox.Show(this, "退款金额为 0，请检查退的数量", "提示", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        if (amt > _erpRefundable + 0.005m)
        {
            MessageBox.Show(this, $"本次退 {amt:0.00}，超过这单还能退的 {_erpRefundable:0.00}（可能后台有在途退款单）",
                "退多了", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        var detail = string.Join("\n", lines.Select(l => $"· {l.Name} × {l.Qty:0.###}"));
        var confirm = MessageBox.Show(this,
            $"订单 {rec.OrderNo}\n\n退这些：\n{detail}\n\n合计退款 {amt:0.00} 元（{rec.Method}）\n\n" +
            "确认后后台先红冲这一部分明细，再把钱退给顾客。",
            "确认单品退", MessageBoxButton.YesNo, MessageBoxImage.Question);
        if (confirm != MessageBoxResult.Yes) return;

        // ① 先让后台红冲（后台同时验可退数量、回写库存、生成退款单）
        (bool Ok, string Message, decimal Amount) erp;
        try
        {
            erp = await Task.Run(() => ReturnUploader.SyncItemsToErp(_erpOrderId, lines, rec.Method));
        }
        catch (Exception ex) { erp = (false, ex.Message, 0m); }
        if (!erp.Ok)
        {
            MessageBox.Show(this,
                $"后台没能通过这次退货：{erp.Message}\n\n" +
                "钱还没有退给顾客。请按提示处理（后台可能要求店长审核退款单）后重试。",
                "单品退未完成", MessageBoxButton.OK, MessageBoxImage.Error);
            return;
        }

        // ② 后台过了，再走钱：现金当面退 / 会员余额加回 / 通道原路退
        var note = $"单品退 {amt:0.00}（{lines.Count} 项）";
        if (rec.Channel == "现金")
        {
            var ok = MessageBox.Show(this,
                $"请当面把 {amt:0.00} 元现金退给顾客，退完点「是」。",
                "现金退款", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (ok != MessageBoxResult.Yes)
            {
                MessageBox.Show(this, "后台已红冲这部分明细，现金请务必当面退给顾客。", "提示",
                    MessageBoxButton.OK, MessageBoxImage.Information);
            }
        }
        else if (rec.Channel == "会员余额")
        {
            if (!AppDb.AddBalanceByCard(rec.MemberCard, amt))
            {
                MessageBox.Show(this,
                    $"后台已红冲，但退回会员余额失败（会员卡 {rec.MemberCard} 可能已不存在）。\n" +
                    "请到后台把这笔退款单改走现金/其他方式处理。",
                    "余额退回失败", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }
        else
        {
            var svc = BuildServiceFor(rec);
            var rr = svc.Refund(LabelToMethod(rec.Method), rec.OrderNo, amt, rec.Amount);
            if (!rr.Success)
            {
                MessageBox.Show(this,
                    $"后台已红冲，但原路退款失败：{rr.Message}\n\n请到后台退款单里重试，或改走现金退给顾客。",
                    "通道退款失败", MessageBoxButton.OK, MessageBoxImage.Error);
            }
        }

        // ③ 本机账：累加已退金额（退满自动变「已退款」）
        var updated = AppDb.AddRefunded(rec.OrderNo, amt, note);
        LogStore.Write(LogAct.PayRefund,
            $"单品退 {amt:0.00} 元（订单 {rec.OrderNo}，{lines.Count} 项：{string.Join("、", lines.Select(l => l.Name))}；通道 {rec.Channel}）",
            orderNo: rec.OrderNo, ticketNo: rec.TicketNo, diff: amt, goodsName: rec.MemberName);

        MessageBox.Show(this,
            updated == null
                ? "退款已完成（本机流水更新失败，请刷新核对）"
                : $"退款完成：本次 {amt:0.00} 元，本单累计已退 {updated.RefundedAmt:0.00} / {rec.Amount:0.00}"
                  + (updated.Status == "已退款" ? "（已整单退完）" : "（还可以继续退剩下的）"),
            "单品退完成", MessageBoxButton.OK, MessageBoxImage.Information);
        Refresh();
    }

    // ==================== v1.5.4：补打小票 ====================

    private void ReprintBtn_Click(object sender, RoutedEventArgs e)
    {
        if (Grid.SelectedItem is not PaymentRecord rec)
        {
            MessageBox.Show(this, "请先选择一条记录", "提示", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        var rows = AppDb.GetSaleRows(rec.OrderNo);
        if (rows.Count == 0)
        {
            MessageBox.Show(this,
                "这一单本机没留商品明细（可能是老版本收的单，或手工金额单），补打出来只有金额，没有商品行。\n\n仍要补打吗？",
                "没有商品明细", MessageBoxButton.OK, MessageBoxImage.Warning);
        }

        var lines = rows.Select(r => new CartLine
        {
            Sku = r.Sku,
            Name = r.Name,
            Unit = r.Unit,
            // 零售价印挂单价，折后价印本行成交单价 —— 与正常出票口径一致
            OrigPrice = r.Price,
            Price = r.UnitPrice,
            Qty = r.Qty,
        }).ToList();
        foreach (var (line, row) in lines.Zip(rows))
            if (row.GiftKind.Length > 0) line.GiftKind = row.GiftKind;

        var subtotal = rows.Sum(r => r.Amount);
        var store = CashierConfigStore.LastStore;
        var data = new ReceiptData
        {
            TicketNo = rec.TicketNo.Length > 0 ? rec.TicketNo : rec.OrderNo,
            Time = rec.CreatedAt,
            ShopName = store.Name,
            Cashier = Session.Display.Length > 0 ? Session.Display : Session.Code,
            Member = rec.MemberName.Length > 0 ? $"会员 {rec.MemberName}" : "",
            Lines = lines,
            Subtotal = subtotal,
            Payable = rec.Amount,
            Received = rec.Amount,
            Change = 0m,
            Method = rec.Method,
            Tendered = rec.Channel == "现金",
            Copyright = BuildInfo.Copyright,
            StoreAddress = store.Address,
            StorePhone = store.Phone,
            StoreHours = store.Hours,
            StoreHotline = store.Hotline,
            Reprint = true,
        };

        // 打印必须走 STA 线程（小票排版要构造 WPF 视觉对象），且不能卡界面
        var th = new System.Threading.Thread(() =>
        {
            var r = (Ok: false, Message: "");
            try { r = ReceiptPrinter.Print(data); }
            catch (Exception ex) { r = (false, ex.Message); }
            Dispatcher.BeginInvoke(new Action(() =>
            {
                if (r.Ok)
                {
                    LogStore.Write(LogAct.TicketPrint,
                        $"补打小票（订单 {rec.OrderNo}，小票 {data.TicketNo}）",
                        orderNo: rec.OrderNo, ticketNo: data.TicketNo);
                    MessageBox.Show(this, "补打完成。", "补打小票", MessageBoxButton.OK, MessageBoxImage.Information);
                }
                else
                {
                    MessageBox.Show(this, "补打失败：" + r.Message, "补打小票", MessageBoxButton.OK, MessageBoxImage.Error);
                }
            }));
        });
        th.SetApartmentState(System.Threading.ApartmentState.STA);
        th.IsBackground = true;
        th.Start();
    }

    private void RefundBtn_Click(object sender, RoutedEventArgs e)
    {
        if (Grid.SelectedItem is not PaymentRecord rec)
        {
            MessageBox.Show(this, "请先选择一条记录", "提示", MessageBoxButton.OK, MessageBoxImage.Information);
            return;
        }
        if (rec.Status != "成功")
        {
            MessageBox.Show(this, "只有“成功”状态的订单可以退款", "无法退款", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }
        if (!decimal.TryParse(RefundAmountBox.Text, out var amt) || amt <= 0 || amt > rec.Amount)
        {
            MessageBox.Show(this, $"退款金额无效（需 0 < 金额 ≤ {rec.Amount:C}）", "无法退款", MessageBoxButton.OK, MessageBoxImage.Warning);
            return;
        }

        var confirm = MessageBox.Show(this, $"确认对订单 {rec.OrderNo} 退款 {amt:C}？", "确认退款", MessageBoxButton.YesNo, MessageBoxImage.Question);
        if (confirm != MessageBoxResult.Yes) return;

        // 现金退款：无支付通道可原路退回，只能收银台把现金还给顾客，这里仅做账目标记
        if (rec.Channel == "现金")
        {
            var ok = MessageBox.Show(this,
                $"这是现金收款（应收 {rec.Amount:0.00} 元），无支付通道可原路退回。\n\n" +
                $"请当面把 {amt:0.00} 元现金退给顾客；确认已退款后系统会把该单标记为「已退款」。",
                "现金退款", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (ok != MessageBoxResult.Yes) return;

            AppDb.UpdatePaymentRecord(rec.OrderNo, "已退款", remark: $"现金退款 {amt:0.00}（线下退回现金）");
            LogStore.Write(LogAct.PayRefund,
                $"现金退款 {amt:0.00} 元（订单 {rec.OrderNo}，线下退回现金，已标记「已退款」）",
                orderNo: rec.OrderNo, ticketNo: rec.TicketNo,
                diff: amt, goodsName: rec.MemberName);
            // v1.0.104：同步给 ERP（后台可查退货记录，参与今日经营统计）
            _ = System.Threading.Tasks.Task.Run(() => SyncReturnToErp(rec, amt, "现金"));
            // v1.0.104：同步给 ERP（后台可查退货记录，参与今日经营统计）
            _ = System.Threading.Tasks.Task.Run(() => SyncReturnToErp(rec, amt, "现金"));
            MessageBox.Show(this, "已标记为已退款，请确认现金已当面退给顾客。", "退款完成", MessageBoxButton.OK, MessageBoxImage.Information);
            Refresh();
            return;
        }

        // 会员余额退款：本地把金额加回会员卡
        if (rec.Channel == "会员余额")
        {
            if (AppDb.AddBalanceByCard(rec.MemberCard, amt))
            {
                AppDb.UpdatePaymentRecord(rec.OrderNo, "已退款", remark: $"余额退款 {amt:C}");
                LogStore.Write(LogAct.PayRefund,
                    $"会员余额退款 {amt:0.00} 元（订单 {rec.OrderNo}，退回卡 {rec.MemberCard} {rec.MemberName}）",
                    orderNo: rec.OrderNo, ticketNo: rec.TicketNo,
                    diff: amt, goodsName: rec.MemberName);
                // v1.0.104：同步给 ERP
                _ = System.Threading.Tasks.Task.Run(() => SyncReturnToErp(rec, amt, "会员余额"));
                // v1.0.104：同步给 ERP
                _ = System.Threading.Tasks.Task.Run(() => SyncReturnToErp(rec, amt, "会员余额"));
                MessageBox.Show(this, "会员余额已退回", "退款成功", MessageBoxButton.OK, MessageBoxImage.Information);
                Refresh();
            }
            else
            {
                MessageBox.Show(this, "退回会员余额失败（会员卡可能已不存在）", "退款失败", MessageBoxButton.OK, MessageBoxImage.Error);
            }
            return;
        }

        // 巨彩付 / 模拟：按记录通道构建对应退款通道（避免当前 UseMock 与记录通道不一致退错通道）
        var svc = BuildServiceFor(rec);
        var rr = svc.Refund(LabelToMethod(rec.Method), rec.OrderNo, amt, rec.Amount);
        if (rr.Success)
        {
            AppDb.UpdatePaymentRecord(rec.OrderNo, "已退款", transactionId: rr.TransactionId, remark: $"退款 {amt:C}");
            LogStore.Write(LogAct.PayRefund,
                $"通道退款 {amt:0.00} 元（订单 {rec.OrderNo}，通道 {rec.Channel}，流水 {rr.TransactionId}）",
                orderNo: rec.OrderNo, ticketNo: rec.TicketNo,
                diff: amt, goodsName: rec.MemberName);
            // v1.0.104：同步给 ERP 红冲订单
            _ = System.Threading.Tasks.Task.Run(() => SyncReturnToErp(rec, amt, rec.Channel));
            MessageBox.Show(this, $"退款成功（{rr.TransactionId}）", "退款成功", MessageBoxButton.OK, MessageBoxImage.Information);
            Refresh();
        }
        else
        {
            MessageBox.Show(this, $"退款失败：{rr.Message}", "退款失败", MessageBoxButton.OK, MessageBoxImage.Error);
        }
    }

    private static PayMethod LabelToMethod(string label) => label switch
    {
        "微信" => PayMethod.WeChat,
        "支付宝" => PayMethod.AliPay,
        "银联云闪付" => PayMethod.UnionPay,
        "聚合收款" => PayMethod.Aggregate,
        "现金" => PayMethod.Cash,
        _ => PayMethod.Balance
    };

    /// <summary>按记录通道构建服务：模拟 → Mock；巨彩付 → 真实 JuCaiFuProvider。
    /// （现金与会员余额不经支付通道，不注册。）</summary>
    private static PaymentService BuildServiceFor(PaymentRecord rec)
    {
        var svc = new PaymentService();
        IPaymentProvider provider = rec.Channel == "模拟" ? new MockPaymentProvider() : new JuCaiFuProvider();
        foreach (PayMethod m in Enum.GetValues<PayMethod>())
            if (m != PayMethod.Balance && m != PayMethod.Cash) svc.Register(m, provider);
        svc.Register(PayMethod.Balance, new MockPaymentProvider());
        return svc;
    }

    /// <summary>v1.0.104：把退款操作同步到 ERP（异步，不阻塞界面）。</summary>
    private static void SyncReturnToErp(PaymentRecord rec, decimal amt, string method)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(rec.TicketNo)) return;
            var ok = Data.ReturnUploader.SyncToErp(rec.TicketNo, amt, method,
                MiLiCashier.Session.Display ?? MiLiCashier.Session.Code);
            if (ok)
                FileLog.Device("退货同步ERP成功", $"ticket={rec.TicketNo} amt={amt} method={method}");
            else
                FileLog.Device("退货同步ERP失败", $"ticket={rec.TicketNo} amt={amt} method={method}");
        }
        catch { /* 同步失败不影响本地账目 */ }
    }
}
