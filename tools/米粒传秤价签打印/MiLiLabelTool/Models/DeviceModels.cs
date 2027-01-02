using System.Collections.Generic;
using System.Linq;

namespace MiLiLabelTool.Models
{
    public class ScaleModel
    {
        public string Brand { get; set; } = "";
        public string Model { get; set; } = "";
        public string Protocol { get; set; } = "通用 PLU 文本";
        public string Comm { get; set; } = "网口";
        public int DefaultPort { get; set; } = 5002;
        /// <summary>已实测 / 通用适配 / 文本兜底</summary>
        public string Level { get; set; } = "通用适配";
        public string Note { get; set; } = "";
    }

    public class ScaleDevice
    {
        public string Id { get; set; } = System.Guid.NewGuid().ToString("N");
        /// <summary>秤位名称，如 1号秤-水果区</summary>
        public string Name { get; set; } = "";
        public string Brand { get; set; } = "";
        public string Model { get; set; } = "";
        public string Protocol { get; set; } = "通用 PLU 文本";
        /// <summary>网口 / 串口</summary>
        public string Comm { get; set; } = "网口";
        public string Ip { get; set; } = "192.168.1.200";
        public int Port { get; set; } = 5002;
        public string SerialPort { get; set; } = "COM1";
        public int BaudRate { get; set; } = 9600;
        public int StoreNo { get; set; } = 1;
        public bool Enabled { get; set; } = true;
        public string LastTest { get; set; } = "";
        public bool LastTestOk { get; set; }

        [System.Text.Json.Serialization.JsonIgnore]
        public string Endpoint => Comm == "网口" ? $"{Ip}:{Port}" : $"{SerialPort} {BaudRate}";

        public ScaleDevice Clone() => (ScaleDevice)MemberwiseClone();
    }

    public static class ScaleCatalog
    {
        public static readonly List<ScaleModel> All = new()
        {
            new() { Brand="大华", Model="TMA07", Protocol="大华 PLU 网口", Comm="网口", DefaultPort=5002, Level="已实测", Note="水果区主力机型，支持批量 PLU 下发" },
            new() { Brand="大华", Model="TMA15", Protocol="大华 PLU 网口", Comm="网口", DefaultPort=5002, Level="已实测", Note="带打印，15 键" },
            new() { Brand="大华", Model="TMBZ", Protocol="大华 PLU 网口", Comm="网口", DefaultPort=5002, Level="已实测", Note="条码秤，标签与 PLU 同口" },
            new() { Brand="大华", Model="TM-A10", Protocol="大华 PLU 网口", Comm="网口", DefaultPort=5002, Level="通用适配", Note="老批次固件端口可能为 5003" },
            new() { Brand="大华", Model="TMA20", Protocol="大华 PLU 网口", Comm="网口", DefaultPort=5002, Level="通用适配", Note="" },
            new() { Brand="大华", Model="TMA25", Protocol="大华 PLU 网口", Comm="网口", DefaultPort=5002, Level="通用适配", Note="双面打印款" },
            new() { Brand="大华", Model="DH-TM30", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="串口定长文本" },

            new() { Brand="顶尖", Model="TSX5", Protocol="顶尖 TSX 网口", Comm="网口", DefaultPort=5000, Level="已实测", Note="称重收银一体" },
            new() { Brand="顶尖", Model="TSX6", Protocol="顶尖 TSX 网口", Comm="网口", DefaultPort=5000, Level="已实测", Note="" },
            new() { Brand="顶尖", Model="TSX4", Protocol="顶尖 TSX 网口", Comm="网口", DefaultPort=5000, Level="通用适配", Note="固件较老，需关闭应答校验" },
            new() { Brand="顶尖", Model="LS6", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=5000, Level="通用适配", Note="" },
            new() { Brand="顶尖", Model="LS8", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=5000, Level="通用适配", Note="" },
            new() { Brand="顶尖", Model="TSX-100", Protocol="顶尖 TSX 串口", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="托利多", Model="bPlus", Protocol="托利多 bPlus DLL", Comm="网口", DefaultPort=3001, Level="已实测", Note="梅特勒-托利多通用 DLL，需装厂商运行库" },
            new() { Brand="托利多", Model="bPlus M", Protocol="托利多 bPlus DLL", Comm="网口", DefaultPort=3001, Level="已实测", Note="" },
            new() { Brand="托利多", Model="bPro", Protocol="托利多 bPro DLL", Comm="网口", DefaultPort=3001, Level="已实测", Note="" },
            new() { Brand="托利多", Model="bPro M", Protocol="托利多 bPro DLL", Comm="网口", DefaultPort=3001, Level="通用适配", Note="" },
            new() { Brand="托利多", Model="RL00", Protocol="托利多 RL00 串口", Comm="串口", DefaultPort=0, Level="通用适配", Note="串口 9600 8N1" },
            new() { Brand="托利多", Model="Ariva", Protocol="托利多 bPlus DLL", Comm="网口", DefaultPort=3001, Level="文本兜底", Note="" },

            new() { Brand="壹加一", Model="YJY-TM", Protocol="壹加一 PLU 网口", Comm="网口", DefaultPort=5002, Level="通用适配", Note="协议按大华同源推定，需现场校验" },
            new() { Brand="壹加一", Model="YJY-30", Protocol="壹加一 PLU 网口", Comm="网口", DefaultPort=5002, Level="通用适配", Note="" },
            new() { Brand="壹加一", Model="YJY-20", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="容大", Model="RLS1000", Protocol="容大 PLU 网口", Comm="网口", DefaultPort=5000, Level="通用适配", Note="端口 5000，定长 128 字节" },
            new() { Brand="容大", Model="RLS1100", Protocol="容大 PLU 网口", Comm="网口", DefaultPort=5000, Level="通用适配", Note="" },
            new() { Brand="容大", Model="RLS1200", Protocol="容大 PLU 网口", Comm="网口", DefaultPort=5000, Level="通用适配", Note="触屏款，PLU 字段顺序同上" },
            new() { Brand="容大", Model="RD-30", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="寺冈", Model="SM-100", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=5000, Level="通用适配", Note="" },
            new() { Brand="寺冈", Model="SM-110", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=5000, Level="通用适配", Note="" },
            new() { Brand="寺冈", Model="DS-781", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="石田", Model="UNI-5", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=5000, Level="通用适配", Note="" },
            new() { Brand="石田", Model="AC-4000", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=5000, Level="文本兜底", Note="" },

            new() { Brand="凯士", Model="CL5000J", Protocol="凯士 PLU 网口", Comm="网口", DefaultPort=5000, Level="通用适配", Note="" },
            new() { Brand="凯士", Model="CL3000", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="爱宝", Model="LS2", Protocol="爱宝 AclasSDK", Comm="网口", DefaultPort=5000, Level="通用适配", Note="需 AclasSDK 运行库" },
            new() { Brand="爱宝", Model="LS6", Protocol="爱宝 AclasSDK", Comm="网口", DefaultPort=5000, Level="通用适配", Note="" },
            new() { Brand="爱宝", Model="ACLAS-30", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="汉印", Model="SL42", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=9100, Level="通用适配", Note="标签打印优先，PLU 视固件" },
            new() { Brand="汉印", Model="HT300", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="芯烨", Model="XP-460B", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=9100, Level="文本兜底", Note="" },

            new() { Brand="佳博", Model="GP-1324D", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="普瑞特", Model="PT-30", Protocol="通用 PLU 文本", Comm="串口", DefaultPort=0, Level="文本兜底", Note="" },

            new() { Brand="通用", Model="定长文本秤", Protocol="通用 PLU 文本", Comm="网口", DefaultPort=5002, Level="文本兜底", Note="任意支持定长文本 PLU 的秤" },
            new() { Brand="通用", Model="CSV 导入秤", Protocol="CSV 文件", Comm="文件", DefaultPort=0, Level="文本兜底", Note="导出 CSV 用厂商工具导入" }
        };

        public static IEnumerable<string> Brands => All.Select(x => x.Brand).Distinct();
        public static IEnumerable<ScaleModel> ByBrand(string brand) => All.Where(x => x.Brand == brand);
        public static ScaleModel? Find(string brand, string model) => All.FirstOrDefault(x => x.Brand == brand && x.Model == model);
    }
}
