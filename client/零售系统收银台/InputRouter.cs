namespace MiLiCashier;

/// <summary>
/// 收银台输入路由：把「扫码枪扫来的顾客付款码」「收银员手输的金额」「回车」串起来。
/// 主窗口只负责把按键喂进来、按结果刷新界面；全部分支都在这里，可单独单测。
///
/// 关键点：扫码枪也是键盘，所以只能靠输入速度区分（见 <see cref="ScanChannel"/>）。
/// 码首字符会因为「与上一次输入间隔较大」先落进金额区，这里负责把它收回来，
/// 否则金额会被污染成 1xxxxxxxxxxx 这种一眼假的数字。
/// </summary>
public sealed class InputRouter
{
    private readonly IInputBuffer _amount;
    private readonly ScanChannel _scan;

    /// <summary>上一次喂进来的字符（可能是付款码首字符），以及它是否真的落进了金额区。</summary>
    private string _lastTyped = "";
    private bool _lastTypedLanded;

    public InputRouter(IInputBuffer buffer, ScanChannel? scan = null)
    {
        _amount = buffer;
        _scan = scan ?? new ScanChannel();
    }

    /// <summary>本轮是否正在接收扫码（界面据此显示提示）。</summary>
    public bool Scanning => _scan.Active;

    /// <summary>已接收到的扫码字符数。</summary>
    public int ScanLength => _scan.Length;

    /// <summary>已收到的内容是否够顾客付款码长度。</summary>
    public bool LooksLikePaymentCode => _scan.LooksLikeCode;

    /// <summary>喂入一个字符（或一次粘贴的整串）。</summary>
    public void Feed(long nowMs, string text)
    {
        if (string.IsNullOrEmpty(text)) return;

        // 上一轮高速输入已停顿（扫码枪没配回车后缀）→ 把缓冲当金额吐回，避免丢输入
        var expired = _scan.Expire(nowMs);
        if (expired != null)
        {
            _amount.Append(expired);
            _lastTyped = "";
            _lastTypedLanded = false;
        }

        var beforeLen = _scan.Length;
        if (_scan.Feed(nowMs, text))
        {
            if (beforeLen == 0)
            {
                /* 扫码才刚开始：上一个字符其实是扫码枪的<b>首字符</b>，
                   它已因「间隔较大」被当成手输落进了金额区 —— 这里收回，并补到付款码开头。
                   少了这一步，付款码会少一位（实测 18 位只剩 17 位，支付必失败）。 */
                if (_lastTypedLanded) _amount.Backspace();
                _scan.Prepend(_lastTyped);
            }
            _lastTyped = "";
            _lastTypedLanded = false;
            return;
        }

        var raw = _amount.Raw;
        _amount.Append(text);
        _lastTyped = text;
        _lastTypedLanded = _amount.Raw != raw;
    }

    /// <summary>
    /// 回车：返回扫到的顾客付款码（够长度才算码）；不够长度则并入金额并返回空串。
    /// </summary>
    public string Enter()
    {
        if (!_scan.Active) return "";

        var buf = _scan.Take();
        _lastTyped = "";
        _lastTypedLanded = false;

        if (buf.Length >= _scan.MinCodeLength) return buf;

        // 高速输入但不够付款码长度（多半是收银员手速快），当金额用
        _amount.Append(buf);
        return "";
    }

    /// <summary>退格：连带清掉扫码缓冲，避免"按退格只改了金额、扫到一半的码还挂着"。</summary>
    public void Backspace()
    {
        _scan.Reset();
        _lastTyped = "";
        _lastTypedLanded = false;
        _amount.Backspace();
    }

    /// <summary>
    /// 停顿超时检查：高速输入中途长时间没有新字符（扫码枪没配回车后缀）时，
    /// 把缓冲取出来交给调用方处理，并复位。
    ///
    /// 为什么需要它：很多扫码枪出厂不配回车后缀。没有这个出口的话，
    /// 收银员扫完商品码屏幕上什么都不发生（要手工再按一次回车才知道扫到了）。
    /// 主界面用一个 120ms 的定时器轮询这里，停顿一超时就当作"扫完了"直接录商品。
    /// 未超时 / 缓冲为空返回 null。
    /// </summary>
    public string? ExpireScan(long nowMs)
    {
        var s = _scan.Expire(nowMs);
        if (s == null) return null;
        _lastTyped = "";
        _lastTypedLanded = false;
        return s;
    }

    /// <summary>清空扫码状态（Esc / 结束本单 / 收款完成）。</summary>
    public void ResetScan()
    {
        _scan.Reset();
        _lastTyped = "";
        _lastTypedLanded = false;
    }
}
