using System;
using System.IO;
using System.Threading;
using System.Windows;   // Application.GetResourceStream
using System.Media;    // SoundPlayer

namespace MiLiCashier;

/// <summary>
/// 收银台语音与音效（v100+）。需求方需求：加购成功播「叮」，异常播「嘟」，结算念"收款成功 / 找零"。
///
/// 硬约定（本项目踩过的坑，写死在这）：
///   · 音效/语音都在后台线程播，绝不阻塞结算界面；
///   · 任何异常（没声卡 / 资源缺失 / 中文语音包不存在）一律吞掉 —— 收银台不能因为没声音就崩；
///   · System.Speech 当前 csproj 没引（离线装不了 NuGet），改用反射拿 SpeechSynthesizer，
///     拿不到或念的时候抛 → 静默降级为播 voice_ok.wav，绝不能让结算流程出错。
/// </summary>
public static class Voice
{
    /// <summary>加购/异常音效总开关（由设置页同步进来；关掉后加购与异常都静音）。</summary>
    public static bool AddSoundOn { get; set; } = true;

    /// <summary>结算语音播报开关（关掉只响音效、不念金额）。</summary>
    public static bool SettleSpeechOn { get; set; } = true;

    // 中文 TTS 是否可用（懒探测：第一次真正要念时才试，结果缓存）。
    // 离线机的 System.Speech 可能没装，或装了但没中文语音包 —— 念会抛，
    // 那时降级成音效并记住，以后别再浪费一次失败的尝试。
    private static bool? _ttsOk;

    /// <summary>商品加入购物车成功 → 短「叮」（voice_ok.wav）。</summary>
    public static void AddOk()
    {
        if (!AddSoundOn) return;
        Play("voice_ok.wav");
    }

    /// <summary>商品不存在 / 异常 → 低「嘟」（voice_err.wav）。</summary>
    public static void Deny()
    {
        if (!AddSoundOn) return;
        Play("voice_err.wav");
    }

    /// <summary>
    /// 结算播报：念「收款成功 + 金额」，有找零再念「找零 X 元」。
    /// 整段包死 try/catch：中文语音包缺失会抛，catch 后降级为音效，保证结算永远不出错。
    /// </summary>
    public static void Settle(decimal paid, decimal change)
    {
        if (!SettleSpeechOn) return;

        var text = "收款成功，收款 " + paid.ToString("0.00") + " 元";
        if (change > 0) text += "，找零 " + change.ToString("0.00") + " 元";

        // 类型都加载不出来 → 直接降级音效，省得还去起线程试
        if (!TtsAvailable()) { Play("voice_ok.wav"); return; }

        try
        {
            // 后台线程念，别卡结算界面；Speak 是同步的，放线程里正好
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var t = Type.GetType("System.Speech.Synthesis.SpeechSynthesizer, System.Speech");
                    if (t == null) { _ttsOk = false; Play("voice_ok.wav"); return; }

                    using var synth = Activator.CreateInstance(t) as IDisposable;
                    if (synth == null) { _ttsOk = false; Play("voice_ok.wav"); return; }

                    var speak = t.GetMethod("Speak", new[] { typeof(string) });
                    speak?.Invoke(synth, new object[] { text });
                    _ttsOk = true;
                }
                catch
                {
                    // 中文语音包不存在 / 没声卡 → 降级音效，并记住以后别再试
                    _ttsOk = false;
                    Play("voice_ok.wav");
                }
            });
        }
        catch
        {
            // 连线程都排不上也认了：结算本身已经成功，音效只是锦上添花
            Play("voice_ok.wav");
        }
    }

    /// <summary>
    /// 自检读数（截图断言用）：voice.add=音效开关 / settle=语音开关 / tts=语音能力。
    /// tts=fallback(无中文语音包) 表示本机没有可用的中文 TTS，结算会降级为音效。
    /// </summary>
    public static string Describe()
    {
        var tts = TtsAvailable() ? "ok" : "fallback(无中文语音包)";
        return $"voice.add={AddSoundOn} settle={SettleSpeechOn} tts={tts}";
    }

    // ---------------- 内部 ----------------

    /// <summary>
    /// 探测中文 TTS 是否可用：仅判断类型能否加载，不真正念（避免 Describe 误触发朗读）。
    /// 注意：类型能加载 ≠ 真有中文语音包，后者要到 Settle 实际念时才发现，那时再降级。
    /// </summary>
    private static bool TtsAvailable()
    {
        if (_ttsOk.HasValue) return _ttsOk.Value;
        try
        {
            _ttsOk = Type.GetType("System.Speech.Synthesis.SpeechSynthesizer, System.Speech") != null;
        }
        catch { _ttsOk = false; }
        return _ttsOk.Value;
    }

    /// <summary>
    /// 本机是否有可用的**中文** TTS 语音包（v1.0.35，给设置页显示"去哪儿装"的提示用）。
    ///
    /// 与 <see cref="TtsAvailable"/> 的区别（这次特意分开）：
    ///   TtsAvailable 只看 System.Speech 这个类型在不在（轻量，给 Describe 用）；
    ///   这个会真的去问一遍**已安装的语音**（GetInstalledVoices），挑有没有 zh 开头的音色 ——
    ///   装了中国版 Windows 但没装中文语音包时，类型在、念却会抛，光看类型判不出来。
    /// </summary>
    public static bool HasChineseVoice()
    {
        try
        {
            var t = Type.GetType("System.Speech.Synthesis.SpeechSynthesizer, System.Speech");
            if (t == null) return false;

            using var synth = Activator.CreateInstance(t) as IDisposable;
            if (synth == null) return false;

            var mi = t.GetMethod("GetInstalledVoices", Type.EmptyTypes);
            if (mi?.Invoke(synth, null) is not System.Collections.IEnumerable voices) return false;

            foreach (var v in voices)
            {
                // InstalledVoice.VoiceInfo.Culture → zh-CN / zh-TW / zh-HK…
                var vi = v?.GetType().GetProperty("VoiceInfo")?.GetValue(v);
                var culture = vi?.GetType().GetProperty("Culture")?.GetValue(vi)?.ToString() ?? "";
                if (culture.StartsWith("zh", StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }
        catch
        {
            // 反射任何一步出岔子都当"没有"—— 提示条顶多多显示一次，不影响收银
            return false;
        }
    }

    /// <summary>
    /// 播一个打包进 exe 的 wav（资源流）。放后台线程播，绝不阻塞界面；
    /// 任何异常（没声卡/资源缺失）一律吞掉 —— 收银台不能因为没声音就崩。
    /// </summary>
    private static void Play(string name)
    {
        try
        {
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    var uri = new Uri("Assets/" + name, UriKind.Relative);
                    var rs = Application.GetResourceStream(uri);
                    if (rs?.Stream == null) return;

                    // 把资源流拷进内存再播：SoundPlayer 异步播时若源流被释放会断音；
                    // 拷一份就和资源生命周期解耦了（wav 很小，几十 KB 无所谓）。
                    // ⚠️ StreamResourceInfo 本身**不是 IDisposable**（只有它里面的 Stream 是），
                    //    别写成 using (rs) —— 那是编译错误 CS1674，本轮实际撞过一次。
                    using (var ms = new MemoryStream())
                    {
                        rs.Stream.CopyTo(ms);
                        ms.Position = 0;
                        using var player = new SoundPlayer(ms);
                        player.PlaySync();   // 后台线程里同步播，播完线程自然结束
                    }
                }
                catch { /* 没声卡就算了 */ }
            });
        }
        catch { /* 线程都起不来也认了 */ }
    }
}
