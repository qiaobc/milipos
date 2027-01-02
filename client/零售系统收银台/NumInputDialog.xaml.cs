using System.Collections.Generic;
using System;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;

namespace MiLiCashier;

/// <summary>数字输入弹窗的用途（决定标题、提示、快捷值、范围校验）。</summary>
public enum NumInputKind
{
    /// <summary>改数量（0 = 删除这一行）。</summary>
    Qty,
    /// <summary>改单价（0 允许，当赠品）。</summary>
    Price,
    /// <summary>整单打折（百分比，100 = 不打折）。</summary>
    Discount,
    /// <summary>单品打折（只压购物车里选中的那一行；百分比，100 = 不打折）。</summary>
    LineDiscount,
    /// <summary>手动输入应收金额（没有商品、直接收一笔钱）。</summary>
    ManualAmount,

    /// <summary>
    /// 未定价商品（档案零售价 = 0）录入本单时，现场问一次售价（v1.0.53）。
    ///
    /// 为什么单开一个而不复用 <see cref="Price"/>：
    ///   那个的标题是「改单价」、提示是"填 0 表示赠品"，而且**允许 0**。
    ///   但这里的 0 是**明确不要**的 —— 档案价本来就是 0，再录个 0 等于这件白送，
    ///   而且下次扫码还会再问一遍，收银员会以为软件坏了。所以这里必须 &gt; 0，
    ///   逼着收银员真报一个价出来。
    /// </summary>
    AskPrice,

    /// <summary>
    /// 「确认收款」窗里改**实收金额**（v102）。
    ///
    /// 为什么不复用 <see cref="ManualAmount"/>：那个的标题是「手动输入金额」、
    /// 提示语是"没有商品直接收一笔钱"，拿来改实收金额驴唇不对马嘴。
    /// 单开一个纯粹是为了把标题/提示/快捷键说对 —— 校验区间两者一样。
    /// </summary>
    PayAmount,
}

/// <summary>
/// 一个通用的「输一个数」弹窗 —— 改数量 / 改价 / 打折 / 手动金额 四件事共用。
/// 合成一个而不是四个弹窗：逻辑都是"输一个合法数字"，分开写只会四份重复代码、四处漏校验。
/// </summary>
public partial class NumInputDialog : Window
{
    private readonly NumInputKind _kind;

    /// <summary>确定后拿到的值。</summary>
    public decimal Value { get; private set; }

    /// <param name="kind">用途。</param>
    /// <param name="subject">副标题里显示的对象，如「可口可乐 330ml　当前 ×2　档案价 3.50」。</param>
    /// <param name="initial">预填值（传 null 则焦点清空，便于直接敲）。</param>
    /// <param name="titleText">覆盖标题（null = 用该用途的默认标题）。</param>
    /// <param name="fieldLabel">覆盖输入框上方那行说明（null = 用默认）。</param>
    /// <param name="okText">覆盖确定按钮文字（null = 用默认）。</param>
    public NumInputDialog(NumInputKind kind, string subject = "", decimal? initial = null,
        string? titleText = null, string? fieldLabel = null, string? okText = null,
        IEnumerable<decimal>? quick = null)
    {
        InitializeComponent();
        Ime.Disable(this);   // 这窗口只输码/数字，关掉中文输入法（否则字母数字会被 IME 组成汉字）
        _kind = kind;

        switch (kind)
        {
            case NumInputKind.Qty:
                Title = "改数量";
                TitleText.Text = "改数量";
                FieldLabel.Text = "数量（填 0 等于删除这一行）";
                SubText.Text = subject;
                OkBtn.Content = "确定改数量";
                AddQuick("1", 1m); AddQuick("2", 2m); AddQuick("3", 3m); AddQuick("5", 5m); AddQuick("10", 10m);
                break;

            case NumInputKind.Price:
                Title = "改价";
                TitleText.Text = "改单价";
                FieldLabel.Text = "新的单价（元）；填 0 表示赠品";
                SubText.Text = subject;
                OkBtn.Content = "确定改价";
                break;

            case NumInputKind.Discount:
                Title = "整单打折";
                TitleText.Text = "整单打折";
                FieldLabel.Text = "折扣百分比（100 = 不打折，88 = 8.8 折，50 = 5 折）";
                SubText.Text = subject;
                OkBtn.Content = "确定折扣";
                AddQuick("不打折 100", 100m); AddQuick("9.5 折 95", 95m); AddQuick("9 折 90", 90m);
                AddQuick("8.8 折 88", 88m);   AddQuick("8 折 80", 80m);   AddQuick("5 折 50", 50m);
                break;

            case NumInputKind.LineDiscount:
                Title = "单品打折";
                TitleText.Text = "单品打折";
                FieldLabel.Text = "这一行的折扣百分比（100 = 不打折，88 = 8.8 折，50 = 5 折）";
                SubText.Text = subject;
                OkBtn.Content = "确定该行折扣";
                AddQuick("不打折 100", 100m); AddQuick("9.5 折 95", 95m); AddQuick("9 折 90", 90m);
                AddQuick("8.8 折 88", 88m);   AddQuick("8 折 80", 80m);   AddQuick("5 折 50", 50m);
                break;

            case NumInputKind.AskPrice:
                Title = "输入售价";
                TitleText.Text = "输入售价";
                FieldLabel.Text = "本次售价（元）—— 这件商品档案里没定价，按这个价成交";
                SubText.Text = subject;
                OkBtn.Content = "确定售价";
                AddQuick("5", 5m); AddQuick("10", 10m); AddQuick("20", 20m);
                AddQuick("50", 50m); AddQuick("100", 100m);
                break;

            case NumInputKind.PayAmount:
                Title = "实收金额";
                TitleText.Text = "实收金额";
                FieldLabel.Text = "顾客实付现金（元）";
                SubText.Text = subject;
                OkBtn.Content = "确定实收";
                AddQuick("50", 50m); AddQuick("100", 100m); AddQuick("200", 200m);
                AddQuick("300", 300m); AddQuick("500", 500m);
                break;

            default:
                Title = "手动输入金额";
                TitleText.Text = "手动输入金额";
                FieldLabel.Text = "应收金额（元）";
                SubText.Text = string.IsNullOrEmpty(subject)
                    ? "没有商品、直接收一笔钱时用；会作为一行「手动输入金额」加进本单，可随时改。"
                    : subject;
                OkBtn.Content = "确定金额";
                AddQuick("10", 10m); AddQuick("20", 20m); AddQuick("50", 50m);
                AddQuick("100", 100m); AddQuick("200", 200m);
                break;
        }

        // v1.3.2：同一套「输一个数」的窗，按不同场合改个说法 —— 点称重商品要的是**重量**，
        //   点计件商品要的是**件数**，都不该顶着「改数量」三个字，收银员会以为是在改已有的一行。
        if (!string.IsNullOrWhiteSpace(titleText))
        {
            Title = titleText; TitleText.Text = titleText;
            Chrome.Title = titleText;      // 顶上那条窄标题栏也要跟着改，不然窗里两处说法不一样
        }
        if (!string.IsNullOrWhiteSpace(fieldLabel)) FieldLabel.Text = fieldLabel;
        if (!string.IsNullOrWhiteSpace(okText)) OkBtn.Content = okText;

        // 快捷值整组替换：称重要的是 0.5 / 1 / 1.5 公斤，给 5、10 这种拿来卖菜没意义
        if (quick != null)
        {
            QuickPanel.Children.Clear();
            foreach (var v in quick) AddQuick(Num.Fmt(v), v);
        }

        if (initial.HasValue && initial.Value > 0m)
        {
            ValueInput.Text = Num.Fmt(initial.Value);
        }

        // 出错提示平时收起（详见 XAML 里的说明）。改一下输入就当没报过错，
        // 提示自己消失、不再占着键盘上方那 44px。
        ValueInput.TextChanged += (s, e) =>
        {
            if (StatusText.Visibility == Visibility.Visible) StatusText.Visibility = Visibility.Collapsed;
        };
    }

    private void AddQuick(string text, decimal? value)
    {
        var b = new Button
        {
            Content = text,
            Height = 38,
            MinWidth = 74,
            Margin = new Thickness(0, 0, 8, 8),
            BorderThickness = new Thickness(0),
            Cursor = Cursors.Hand,
            FontSize = 14,
        };
        // 底色/字色走主题资源（原来是写死的 #E8E9EC 浅灰，白色主题看着还行，
        // 暗色主题下是一排刺眼的亮块）。SetResourceReference 是动态引用，换肤会自动跟随。
        b.SetResourceReference(BackgroundProperty, "BgCell");
        b.SetResourceReference(ForegroundProperty, "TxtMain");
        // 有具体值的按钮点了直接填进输入框；value=null 的按钮只是说明，点了聚焦输入框
        var v = value;
        b.Click += (s, e) =>
        {
            if (v.HasValue) ValueInput.Text = Num.Fmt(v.Value);
            ValueInput.Focus();
            ValueInput.CaretIndex = ValueInput.Text.Length;
        };
        QuickPanel.Children.Add(b);
    }

    private void Window_Loaded(object sender, RoutedEventArgs e)
    {
        ValueInput.Focus();
        ValueInput.SelectAll();
    }

    private void ValueInput_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter) { Confirm(); e.Handled = true; }
        else if (e.Key == Key.Escape) { Close(); e.Handled = true; }
    }

    private void CancelBtn_Click(object sender, RoutedEventArgs e) => Close();

    private void OkBtn_Click(object sender, RoutedEventArgs e) => Confirm();

    private void Confirm()
    {
        var raw = (ValueInput.Text ?? "").Trim().Replace("，", ".");
        if (!decimal.TryParse(raw, out var v))
        {
            SetStatus("请输入数字");
            ValueInput.Focus();
            return;
        }

        var err = Validate(_kind, v);
        if (err != null) { SetStatus(err); return; }

        Value = v;
        DialogResult = true;
        Close();
    }

    /// <summary>
    /// 按用途校验一个数值。返回 <c>null</c> = 通过；返回字符串 = 要给收银员看的出错提示。
    ///
    /// 为什么抽成纯静态函数（而不留在 <see cref="Confirm"/> 里）：
    ///   自检能直接调它把每条边界都跑一遍，不用去模拟"填框 + 点确定"；
    ///   也让"未定价商品必须 &gt; 0"这类规则只有**一个出处**，不会界面改了校验没改。
    /// </summary>
    internal static string? Validate(NumInputKind kind, decimal v)
    {
        switch (kind)
        {
            case NumInputKind.Qty:
                return (v < 0m || v > 99999m) ? "数量要在 0 ~ 99999 之间" : null;

            case NumInputKind.Price:
                // ⚠️ 改价仍然允许 0（当赠品送）—— 别把这条一起堵死了，那是一个已在用的功能
                return (v < 0m || v > 9999999m) ? "单价要在 0 ~ 9999999 元之间" : null;

            case NumInputKind.Discount:
            case NumInputKind.LineDiscount:   // 单品折扣与整单折扣同一套区间校验（漏 case 会落到金额分支）
                return (v < 0m || v > 100m) ? "折扣百分比要在 0 ~ 100 之间（100 = 不打折）" : null;

            case NumInputKind.AskPrice:
                // ★ 必须 > 0：档案价已经是 0 了，再录 0 等于白送，而且下次扫码还得再问一遍
                return (v <= 0m || v > 9999999m)
                    ? "未定价商品必须录一个大于 0 的售价（最多 9999999 元）"
                    : null;

            case NumInputKind.ManualAmount:
            case NumInputKind.PayAmount:      // 实收金额与手动金额同一套区间（>0 且 ≤ 9999999）
                return (v <= 0m || v > 9999999m) ? "金额要大于 0 且不超过 9999999 元" : null;

            default:
                return (v <= 0m || v > 9999999m) ? "金额要大于 0 且不超过 9999999 元" : null;
        }
    }

    private void SetStatus(string msg)
    {
        StatusText.Text = msg;
        StatusText.Visibility = Visibility.Visible;   // v108：这行平时是 Collapsed，要说话时才占位
    }
}
