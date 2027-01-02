namespace MiLiCashier;

/// <summary>
/// 收银金额输入缓冲：只负责「一串输入字符 → 合法金额文本」。
/// 键盘输入与屏幕数字键盘都走这里；独立成类便于单独验证，也避免界面代码里堆判断。
/// 规则：只允许一个小数点、最多两位小数、有效数字不超过 9 位；无输入时显示 0.00。
/// </summary>
public sealed class AmountInput : IInputBuffer
{
    private string _raw = "";

    /// <summary>原始输入串（调试用）。</summary>
    public string Raw => _raw;

    /// <summary>当前金额；解析不出（如刚输入 "12."）时按两位小数正常解析，仍失败则为 0。</summary>
    public decimal Value => decimal.TryParse(_raw, out var d) ? d : 0m;

    /// <summary>是否已开始输入（用于变色反馈：一按数字就有反应，小数没输完也算）。</summary>
    public bool HasInput => _raw.Length > 0;

    /// <summary>是否已输入大于 0 的金额（用于能否收款）。</summary>
    public bool HasValue => Value > 0m;

    /// <summary>
    /// 界面显示文本：没输入时是占位的 "0.00"；
    /// 一旦开始输入就【原样显示你输入的串】—— 输入 0.01 的过程就是 0 → 0. → 0.0 → 0.01，
    /// 不再被格式化成 "0.00"（旧实现那样会让小数输入看起来"没反应"）。
    /// </summary>
    public string Display => string.IsNullOrEmpty(_raw) ? "0.00" : _raw;

    /// <summary>追加输入（支持一次多字符，如键盘整段输入）。</summary>
    public void Append(string s)
    {
        if (string.IsNullOrEmpty(s)) return;

        foreach (var ch in s)
        {
            if (ch == '.')
            {
                // 只允许一个小数点，且不能出现在开头
                if (_raw.Length == 0 || _raw.Contains('.')) continue;
            }
            else if (_raw.Contains('.'))
            {
                var dot = _raw.IndexOf('.');
                if (_raw.Length - dot - 1 >= 2) continue;   // 小数位已满两位
            }
            else if (!char.IsDigit(ch))
            {
                continue;   // 非数字非小数点一律忽略
            }

            var next = _raw + ch;
            if (next.Replace(".", "").Length > 9) continue;  // 金额上限

            _raw = next;

            // 去掉无意义的前导 0（"05" → "5"；但 "0.xx" 保留）
            if (_raw.Length > 1 && _raw[0] == '0' && _raw[1] != '.')
            {
                _raw = _raw.TrimStart('0');
            }
        }
    }

    /// <summary>
    /// 直接设定金额（拆分收款时把「剩余待收」自动填回金额区用）。
    /// 按输入习惯呈现：40 → "40"、40.5 → "40.5"，最多两位小数；0 视为未输入（回到 0.00 占位）。
    /// </summary>
    public void Set(decimal value)
    {
        if (value <= 0m) { _raw = ""; return; }
        var v = decimal.Round(value, 2, System.MidpointRounding.AwayFromZero);
        _raw = v == decimal.Truncate(v) ? v.ToString("0") : v.ToString("0.##");
    }

    /// <summary>退格删一位。</summary>
    public void Backspace()
    {
        if (_raw.Length > 0) _raw = _raw[..^1];
    }

    /// <summary>清空。</summary>
    public void Clear() => _raw = "";
}
