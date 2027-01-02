using System.Windows;
using System.Windows.Input;

namespace MiLiCashier;

/// <summary>
/// 输入法（IME）开关。收银台里"只输码、不输汉字"的窗口一律用它关掉 IME。
///
/// 背景（v72 实机验证抓到的真 bug）：
///   国内 Windows 默认挂着中文输入法。收银台收的全是商品码 / 顾客付款码（字母数字），
///   但字符会先被 IME 截去组合 —— 实测手输自编码 <c>P100004</c>（v74 起自编码已改成
///   纯数字 <c>010001</c> 这种，但此防御对付款码/条码仍然必要）到界面里变成「怕00004」，
///   查商品档案必然查不到；扫码枪的高速字符同样过 IME，容易漏字符或被组进候选框
///   （门店"扫了码少一位、支付失败"很多就是这个原因）。
///
/// 注意：会员姓名之类的字段要输中文，那些窗口 **不要** 调本类。
/// </summary>
internal static class Ime
{
    /// <summary>
    /// v100 自检标记：进程级 IME 有没有被关过。
    /// 正常启动必须是 <c>false</c> —— 一旦变 true，商品建档窗就再也打不出中文名了。
    /// 截图自检（<c>_selfcheck100.txt</c>）会断言它。
    /// </summary>
    public static bool GlobalDisabled { get; private set; }

    /// <summary>
    /// 关掉**整个进程**的 TSF 文字服务（现代输入法，如微软拼音，走的就是 TSF）。
    ///
    /// ⚠️⚠️ v100 起**没有任何地方再调用它了**，保留只为说明这段历史，别手痒加回去：
    ///   它是进程级、**不可逆**的 —— 一开就整个程序都打不出汉字。以前收银台确实只收
    ///   商品码 / 付款码，这么干没问题；但 v100 的「扫码建档」要收银员手填中文商品名，
    ///   一关就等于让人没得写。现在改由 <see cref="Disable"/> 按窗口关（主界面照旧关），
    ///   需要输中文的窗口（商品建档窗）不关。
    ///
    /// 为什么按窗口关就够：主界面的输入走「按键码 → ASCII」（MainWindow.TryVkChar），
    /// 吃的是 PreviewKeyDown 的虚拟键码，不经过 IME 的组合态；中文输入法下数字键也是直接上屏。
    /// </summary>
    public static void DisableTextFrameService()
    {
        GlobalDisabled = true;   // 只作记录：v100 起正常启动不会走到这里
        try
        {
            // idThread = -1：对进程内所有线程生效
            ImmDisableTextFrameService(-1);
        }
        catch
        {
            // 老系统没有这个 API 也不影响主流程，继续走 Disable() 的那几道
        }
    }

    /// <summary>关掉该窗口的输入法（IMM32 层 + WPF 层）。</summary>
    public static void Disable(Window w)
    {
        // ① WPF 层：文本输入不再走 IME 组合
        InputMethod.SetIsInputMethodEnabled(w, false);
        InputMethod.SetPreferredImeState(w, InputMethodState.Off);
        InputMethod.SetPreferredImeConversionMode(w, ImeConversionModeValues.Alphanumeric);

        // ② Win32 层：把 IMM32 输入法上下文从窗口句柄上摘掉（对旧式输入法有效）。
        //    注意 IME 会在窗口激活时重新挂上，所以这里同时挂 Activated 再摘一次。
        w.SourceInitialized += (_, __) => DetachImeContext(w);
        w.Activated += (_, __) => DetachImeContext(w);
    }

    private static void DetachImeContext(Window w)
    {
        try
        {
            var h = new System.Windows.Interop.WindowInteropHelper(w).Handle;
            if (h != System.IntPtr.Zero) ImmAssociateContext(h, System.IntPtr.Zero);
        }
        catch
        {
            // 拿不到句柄不影响收款主流程
        }
    }

    [System.Runtime.InteropServices.DllImport("imm32.dll", CharSet = System.Runtime.InteropServices.CharSet.Auto)]
    private static extern System.IntPtr ImmAssociateContext(System.IntPtr hWnd, System.IntPtr hIMC);

    [System.Runtime.InteropServices.DllImport("imm32.dll")]
    private static extern bool ImmDisableTextFrameService(int idThread);
}
