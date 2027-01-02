namespace MiLiCashier.Devices;

/// <summary>
/// 会员卡读取抽象（条码卡 / 磁条卡 / 后续可扩展 RFID）。
/// 业务层只认这个接口，换硬件或通信方式不改业务代码。
/// 当前默认实现 BarcodeCardReader：键盘口（USB 扫码枪、磁条读卡器）把卡号当作极快的键盘输入输出，
/// 由 UI 把捕获到的字符喂给 Feed()；也可另写串口 / USB-HID 实现，在 Start() 里开监听线程。
/// </summary>
public interface ICardReader
{
    /// <summary>读到归一化卡号（条码/磁条数字段）时触发。</summary>
    event System.Action<string>? CardRead;

    /// <summary>开始监听（键盘口无需独立线程，串口/HID 在这里开线程）。</summary>
    void Start();

    /// <summary>停止并清空缓冲。</summary>
    void Stop();
}
