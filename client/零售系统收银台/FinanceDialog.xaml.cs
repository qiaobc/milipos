using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using MiLiCashier.Data;

namespace MiLiCashier;

/// <summary>
/// 收支弹窗（需求方需求 5：工作台「收支」）。
///
/// 与出入库一样有保存/审核两个按钮；但收支默认当场入账（Status="done"）：
///   · 保存 = Status="done"（后台收支默认入账）；
///   · 审核 = 同样是 done（本数据层没有 audit_by 字段，故与保存等效，区别只在按钮语义/ tooltip）。
///
/// 类型下拉读 DictStore.Income()/Expense()（后台「字段管理」维护，离线有兜底）；
/// 支付方式默认现金，选项 cash / wechat / alipay / unionpay / aggregate。
/// 金额用 decimal，校验 0 &lt; 金额 ≤ 1000000（后台限制 100 万元）。
/// </summary>
public partial class FinanceDialog : Window
{
    internal sealed class MethodItem
    {
        // ★ 必须是属性：DisplayMemberPath 走 WPF 绑定，公有字段绑不上（会静默显示类名）
        public string Code { get; set; } = "";
        public string Name { get; set; } = "";
    }

    private readonly List<string> _income = DictStore.Income();
    private readonly List<string> _expense = DictStore.Expense();

    /// <summary>
    /// 支付方式：只列**后台没关掉**的（与主界面结算窗同一份开关，需求方反馈"支付方式获取不到"的根因
    /// 就在这里 —— 原来写死 5 个、跟后台开关对不上，也不随"同步数据"变）。
    /// 取不到后台配置时兜底给「现金」，保证下拉永远有东西可交电费。
    /// </summary>
    private List<MethodItem> _methods = new();

    private string _direction = "in";
    private string _methodCode = "cash";
    private string _methodName = "现金";
    private bool _closed;
    private FinanceEntry? _pending;

    /// <summary>保存或审核过的那笔；取消 = null。</summary>
    public FinanceEntry? Saved { get; private set; }

    public FinanceDialog(Window? owner = null, FinanceEntry? initial = null)
    {
        InitializeComponent();
        if (owner != null) Owner = owner;
        _methods = BuildMethods();
        MethodCombo.ItemsSource = _methods;
        // ⚠️ 不在这里赋 DisplayMemberPath：XAML 里给 ItemTemplate 了。
        // 构造函数里赋 DisplayMemberPath 会覆盖 ItemTemplate，且绑定时机不对 → 显示类名。
        MethodCombo.SelectedIndex = 0;
        _pending = initial;   // 真正的回填放在 Window_Loaded 之后（FindResource 需资源就绪）
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        _direction = _pending != null && _pending.Direction == "out" ? "out" : "in";
        FillTypes();
        SetDir(_direction);
        if (_pending != null) LoadInitial(_pending);
    }

    // ---------------- 方向 ----------------

    private void BtnIncome_Click(object sender, RoutedEventArgs e) => SetDir("in");
    private void BtnExpense_Click(object sender, RoutedEventArgs e) => SetDir("out");

    private void SetDir(string dir)
    {
        _direction = dir;
        BtnIncome.Style = (Style)FindResource(dir == "in" ? "BtnPrimary" : "BtnGhost");
        BtnExpense.Style = (Style)FindResource(dir == "out" ? "BtnPrimary" : "BtnGhost");
        FillTypes();
    }

    private void FillTypes()
    {
        var list = _direction == "in" ? _income : _expense;
        TypeCombo.ItemsSource = list;
        if (list.Count > 0) TypeCombo.SelectedIndex = 0;
    }

    private void MethodCombo_SelectionChanged(object sender, SelectionChangedEventArgs e)
    {
        if (MethodCombo.SelectedItem is MethodItem m) { _methodCode = m.Code; _methodName = m.Name; }
    }

    // ---------------- 保存 / 审核 ----------------

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => CloseCancel();
    private void SaveBtn_Click(object sender, RoutedEventArgs e) => Commit();

    /// <summary>
    /// 按后台付款方式开关拼出下拉项。
    /// 顺序刻意把「现金」放第一个 —— 需求方说过收支主要就是现金付电费 / 水费 / 邮寄费，
    /// 最常用的那一项不该让收银员每次去下拉里找。
    /// 会员余额不在这里：会员余额只能抵消费，不能拿来交电费。
    /// </summary>
    private static List<MethodItem> BuildMethods()
    {
        // v1.0.34：付款方式由后台下发（可自定义增删 / 排序 / 多币种），这里跟着列。
        // 收支窗**不列会员余额** —— 余额只能抵消费，不能拿来交电费。
        try
        {
            var ch = CashierConfigStore.Cached()?.Channels();
            if (ch != null && ch.Count > 0)
            {
                var list = new List<MethodItem>();
                foreach (var c in ch)
                {
                    if (c.IsBalance) continue;
                    list.Add(new MethodItem
                    {
                        Code = string.IsNullOrEmpty(c.Key) ? c.Name : c.Key,
                        Name = c.Name,
                    });
                }
                if (list.Count > 0) return list;
            }
        }
        catch
        {
            // 读配置失败不能把收支窗弄成空白下拉 —— 下面有兜底
        }

        // 老后台 / 读不到配置：给内置那几种，不拦着收银员干活
        return new List<MethodItem>
        {
            new MethodItem { Code = "cash",      Name = "现金" },
            new MethodItem { Code = "wechat",    Name = "微信" },
            new MethodItem { Code = "alipay",    Name = "支付宝" },
            new MethodItem { Code = "unionpay",  Name = "银联" },
            new MethodItem { Code = "aggregate", Name = "巨彩付" },
        };
    }

    private void Commit()
    {
        if (!decimal.TryParse(AmountBox.Text, out var amt) || amt <= 0m)
        {
            SetStatus("请输入大于 0 的金额");
            AmountBox.Focus();
            return;
        }
        if (amt > 1000000m) { SetStatus("金额不能超过 100 万元"); AmountBox.Focus(); return; }

        var typeName = (TypeCombo.SelectedItem as string) ?? "";
        var entry = new FinanceEntry
        {
            No = BizStore.NewNo("SZ"),
            Direction = _direction,
            TypeId = Math.Max(0, TypeCombo.SelectedIndex),
            TypeName = typeName,
            AmountCents = (int)Math.Round(amt * 100m, MidpointRounding.AwayFromZero),
            Method = _methodCode,
            MethodName = _methodName,
            Remark = RemarkBox.Text ?? "",
            Operator = Session.Display,
            Status = "done",   // 收支默认当场入账
            BizDate = DateTime.Today.ToString("yyyy-MM-dd"),
            CreatedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
        };

        BizStore.SaveFinance(entry);
        BizUploader.FlushQuiet();   // 不抛异常
        Saved = entry;
        CloseOk();
    }

    // ---------------- initial 回填 ----------------

    private void LoadInitial(FinanceEntry e)
    {
        _direction = e.Direction == "out" ? "out" : "in";
        FillTypes();
        BtnIncome.Style = (Style)FindResource(_direction == "in" ? "BtnPrimary" : "BtnGhost");
        BtnExpense.Style = (Style)FindResource(_direction == "out" ? "BtnPrimary" : "BtnGhost");

        if (!string.IsNullOrEmpty(e.TypeName))
        {
            int idx = TypeCombo.Items.IndexOf(e.TypeName);
            if (idx >= 0) TypeCombo.SelectedIndex = idx;
        }

        int mi = _methods.FindIndex(m => m.Code == e.Method);
        MethodCombo.SelectedIndex = mi >= 0 ? mi : 0;

        decimal amt = e.AmountCents / 100m;
        if (amt > 0m) AmountBox.Text = amt.ToString("0.00");
        RemarkBox.Text = e.Remark ?? "";
    }

    // ---------------- 关闭约定（v74：幂等） ----------------

    private void CloseOk()
    {
        if (_closed) return;
        _closed = true;
        DialogResult = true;
    }

    private void CloseCancel()
    {
        if (_closed) return;
        _closed = true;
        DialogResult = false;
    }

    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.Key == Key.Escape) { CloseCancel(); e.Handled = true; }
    }

    private void SetStatus(string msg)
    {
        StatusText.Text = msg;
        StatusText.Visibility = Visibility.Visible;
    }

    // ---------------- 截图自检钩子（不落库、不发请求） ----------------

    internal void ShotFill()
    {
        _direction = "out";
        BtnExpense.Style = (Style)FindResource("BtnPrimary");
        BtnIncome.Style = (Style)FindResource("BtnGhost");
        FillTypes();
        if (_expense.Contains("水费")) TypeCombo.SelectedItem = "水费";
        else if (TypeCombo.Items.Count > 0) TypeCombo.SelectedIndex = 0;

        MethodCombo.SelectedIndex = 0; // 现金
        AmountBox.Text = "12.50";
        RemarkBox.Text = "截图自检";
    }

    internal string ShotRead()
    {
        decimal amt = decimal.TryParse(AmountBox.Text, out var a) ? a : 0m;
        return $"dir={_direction} type={(TypeCombo.SelectedItem as string ?? "") } method={_methodCode} amount={amt:0.00} status=done";
    }
}
