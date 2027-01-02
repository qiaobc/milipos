using System.Text;

namespace MiLiCashier;

/// <summary>
/// 输入缓冲的最小约定（<see cref="InputRouter"/> 只依赖这几个方法）。
///
/// 为什么要抽接口：扫到的东西最终要落到一个缓冲里。以前落的是「金额缓冲」，
/// v72 起收款金额来自本单商品清单，键盘/扫码枪输入的都是**商品码或顾客付款码**，
/// 需要能装字母数字（国际条码、顾客付款码都是），于是换成 <see cref="CodeBuffer"/>。
/// 抽成接口后，两种缓冲都能喂给同一个 InputRouter，路由逻辑不用改、单测也照跑。
/// </summary>
public interface IInputBuffer
{
    /// <summary>追加输入（支持一次多字符）。</summary>
    void Append(string s);

    /// <summary>退格删一位。</summary>
    void Backspace();

    /// <summary>清空。</summary>
    void Clear();

    /// <summary>原始内容（调试与判空用）。</summary>
    string Raw { get; }
}

/// <summary>
/// 商品码 / 付款码的输入缓冲。
///
/// 与旧的「金额缓冲」(AmountInput) 的区别：这里**不做金额格式约束** ——
/// 条码可能很长（EAN-13 有 13 位）、顾客付款码 16 位往上，只过滤控制字符并限一个合理长度上限。
/// </summary>
public sealed class CodeBuffer : IInputBuffer
{
    private readonly StringBuilder _sb = new();

    /// <summary>长度上限，防误触/乱扫无限增长把界面撑爆。</summary>
    public int MaxLength { get; init; } = 64;

    public string Raw => _sb.ToString();

    public bool HasInput => _sb.Length > 0;

    public int Length => _sb.Length;

    /// <summary>界面显示文本（就是原样）。</summary>
    public string Display => _sb.ToString();

    public void Append(string s)
    {
        if (string.IsNullOrEmpty(s)) return;
        foreach (var ch in s)
        {
            if (_sb.Length >= MaxLength) return;
            if (char.IsControl(ch)) continue;   // 回车/Tab 之类不进缓冲，由键事件处理

            // 只收 ASCII：商品码（EAN/UPC 与店内自编码）、顾客付款码一律是 ASCII。
            // 出现汉字/全角字符一定是【中文输入法把按键组出来了】（实机抓到过：手输字母
            // 编码 P100004 会变成「怕00004」），收进来必然查不到档案，反而不如直接丢掉干净。
            //
            // 注：v74 起商品自编码改成了纯数字（类别码 + 4 位流水，如 010001），数字一般
            // 不会被输入法组字；这层过滤仍留着，防的是「全角数字」「误触字母」和扫码枪
            // 被输入法截胡。
            if (ch > '\u007F') continue;

            _sb.Append(ch);
        }
    }

    public void Backspace()
    {
        if (_sb.Length > 0) _sb.Length--;
    }

    public void Clear() => _sb.Clear();
}
