using System.Text;

namespace MiLiCashier;

/// <summary>
/// 扫码通道：把「键盘口扫码枪扫来的顾客付款码」与「收银员手输的金额」分开。
///
/// 唯一判据是输入速度 —— 扫码枪是 HID 键盘设备，逐字符"打字"极快（常见 1~10ms/字符），
/// 人手敲键盘远达不到。于是：
///   · 与上一个字符间隔 ≤ FastGapMs  → 属于高速输入（扫码枪），字符进本缓冲，不进金额区；
///   · 收到回车时缓冲长度 ≥ MinCodeLength → 认定为顾客付款码；
///   · 高速输入中途长时间无字符（扫码枪没配回车后缀）→ Expire() 把缓冲当金额吐回，避免丢输入。
///
/// 纯逻辑、不依赖 WPF，便于单测。
/// </summary>
public sealed class ScanChannel
{
    /// <summary>
    /// 相邻字符间隔 ≤ 该值(毫秒) 视为扫码枪高速输入。
    /// 取 60 而不是更小：阈值放宽松更安全 —— 扫码枪一般 1~10ms/字符，
    /// 而人手最快也要 80ms 以上；万一把"手速快"误判成扫码，
    /// 后面还有「回车时长度 ≥ MinCodeLength 才算付款码」这道闸，短串会退回金额区，不会误收款。
    /// 反过来阈值太小则会漏判扫码（表现为"扫了码金额区变成一串乱数字"），那才是真麻烦。
    /// </summary>
    public int FastGapMs { get; init; } = 60;

    /// <summary>付款码最短长度。微信付款码 18 位、支付宝 25~30 位、云闪付约 19 位；金额不可能到 16 位。</summary>
    public int MinCodeLength { get; init; } = 16;

    /// <summary>停顿超过该值(毫秒) 视为本轮高速输入结束（用于兜底吐回）。</summary>
    public int ExpireGapMs { get; init; } = 250;

    private readonly StringBuilder _buf = new();
    private long _lastMs = -1;

    /// <summary>本轮高速输入进行中（缓冲里有内容）。</summary>
    public bool Active => _buf.Length > 0;

    /// <summary>已缓冲的字符数。</summary>
    public int Length => _buf.Length;

    /// <summary>缓冲内容（顾客付款码）。</summary>
    public string Buffer => _buf.ToString();

    /// <summary>缓冲内容是否已达到付款码长度。</summary>
    public bool LooksLikeCode => _buf.Length >= MinCodeLength;

    /// <summary>本次投喂是否刚好开启一轮扫码（缓冲里只有这一个字符）。</summary>
    public bool JustStarted => _buf.Length == 1;

    /// <summary>
    /// 投喂一个输入字符。
    /// 返回 true = 该字符属于扫码枪高速输入，已进缓冲（调用方不要再送进金额区）；
    /// 返回 false = 普通手工输入，应进金额区。
    /// </summary>
    public bool Feed(long nowMs, string ch)
    {
        var fast = _lastMs >= 0 && (nowMs - _lastMs) <= FastGapMs;
        _lastMs = nowMs;

        if (_buf.Length > 0 || fast)
        {
            _buf.Append(ch);
            return true;
        }
        return false;
    }

    /// <summary>
    /// 停顿超时检查：距上次输入超过 ExpireGapMs 时，把缓冲当金额吐回并复位。
    /// 未超时 / 无内容返回 null。
    /// </summary>
    public string? Expire(long nowMs)
    {
        if (_buf.Length == 0) return null;
        if (_lastMs >= 0 && nowMs - _lastMs <= ExpireGapMs) return null;
        return Take();
    }

    /// <summary>取走缓冲并复位（回车时用）。</summary>
    public string Take()
    {
        var s = _buf.ToString();
        Reset();
        return s;
    }

    /// <summary>
    /// 把字符补到缓冲最前面。
    /// 用途：扫码的<b>首字符</b>会因为「与上一次输入间隔较大」先落进金额区（见 InputRouter），
    /// 调用方把它从金额区收回后，必须再补回这里，否则付款码会少一位、支付必然失败。
    /// </summary>
    public void Prepend(string s)
    {
        if (string.IsNullOrEmpty(s)) return;
        _buf.Insert(0, s);
    }

    /// <summary>清空缓冲（Esc / 结束本单 / 收款完成后复位）。</summary>
    public void Reset()
    {
        _buf.Clear();
        _lastMs = -1;
    }
}
