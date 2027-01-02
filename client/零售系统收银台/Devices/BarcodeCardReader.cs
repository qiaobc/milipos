using System.Linq;
using System.Text;

namespace MiLiCashier.Devices;

/// <summary>
/// 键盘口读卡器适配器：同时支持扫码枪（条码卡）和磁条读卡器。
/// 设备把卡号当作极快的键盘输入输出，UI 层把每个字符通过 Feed() 喂进来，
/// 遇到回车（\r / \n）即认为一次输入结束，归一化后触发 CardRead。
/// 这样设备层完全不依赖 UI，方便以后换成串口 / HID 实现。
/// </summary>
public class BarcodeCardReader : ICardReader
{
    private readonly StringBuilder _buffer = new();

    public event System.Action<string>? CardRead;

    public void Feed(char c)
    {
        if (c == '\r' || c == '\n')
        {
            var raw = _buffer.ToString();
            _buffer.Clear();
            var code = Normalize(raw);
            if (code.Length > 0)
                CardRead?.Invoke(code);
        }
        else if (!char.IsControl(c))
        {
            _buffer.Append(c);
        }
    }

    /// <summary>
    /// 归一化：
    ///  - 条码卡通常为字母 + 数字串（如 Code128），原样保留字母数字；
    ///  - 兼容磁条2轨格式 ;卡号=附加? ，去掉首尾分隔符，仅取等号前的数字段。
    /// </summary>
    public static string Normalize(string raw)
    {
        var s = raw.Trim();
        if (s.StartsWith(";")) s = s.TrimStart(';');
        var q = s.IndexOf('?'); if (q >= 0) s = s.Substring(0, q);
        var eq = s.IndexOf('='); if (eq > 0) s = s.Substring(0, eq);
        return new string(s.Where(char.IsLetterOrDigit).ToArray());
    }

    public void Start() { } // 键盘口无需独立线程

    public void Stop() => _buffer.Clear();
}
