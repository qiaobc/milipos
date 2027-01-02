using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MiLiLabelTool.Models
{
    public enum ElementType { Text, Price, Barcode, Qr, Line, Rect, Image }

    public class LabelElement
    {
        public string Id { get; set; } = Guid.NewGuid().ToString("N");
        public ElementType Type { get; set; } = ElementType.Text;

        /// <summary>左上角 X，单位毫米</summary>
        public double X { get; set; }
        /// <summary>左上角 Y，单位毫米</summary>
        public double Y { get; set; }
        /// <summary>宽，单位毫米</summary>
        public double W { get; set; } = 30;
        /// <summary>高，单位毫米</summary>
        public double H { get; set; } = 6;

        /// <summary>固定文本，可含 {字段} 占位</summary>
        public string Text { get; set; } = "";
        /// <summary>绑定的数据字段（空表示用 Text）</summary>
        public string Field { get; set; } = "";

        public double FontSizePt { get; set; } = 10;
        public bool Bold { get; set; }
        public bool Italic { get; set; }
        /// <summary>0 左 1 中 2 右</summary>
        public int Align { get; set; }
        /// <summary>0 90 180 270</summary>
        public int Rotation { get; set; }
        public bool Inverse { get; set; }

        /// <summary>条码类型：128 / EAN13 / 39 / 25</summary>
        public string BarcodeKind { get; set; } = "128";
        /// <summary>条码高度（毫米）</summary>
        public double BarcodeHeight { get; set; } = 10;
        public bool ShowText { get; set; } = true;

        /// <summary>图片路径（本机）</summary>
        public string ImagePath { get; set; } = "";

        public int Z { get; set; }
        public bool Locked { get; set; }

        public LabelElement Clone()
        {
            var s = JsonSerializer.Serialize(this, JsonOpts);
            return JsonSerializer.Deserialize<LabelElement>(s, JsonOpts)!;
        }

        public static readonly JsonSerializerOptions JsonOpts = new JsonSerializerOptions
        {
            WriteIndented = true,
            Converters = { new JsonStringEnumConverter() },
            Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
        };
    }

    public class LabelTemplate
    {
        public string Id { get; set; } = Guid.NewGuid().ToString("N");
        public string Name { get; set; } = "新建价签模板";
        public double WidthMm { get; set; } = 60;
        public double HeightMm { get; set; } = 40;
        public int Dpi { get; set; } = 203;
        /// <summary>标签间隙（毫米）</summary>
        public double GapMm { get; set; } = 2;
        /// <summary>打印浓度 1-15</summary>
        public int Density { get; set; } = 8;
        /// <summary>打印速度 1-6</summary>
        public int Speed { get; set; } = 4;
        public List<LabelElement> Elements { get; set; } = new();

        [JsonIgnore]
        public string SizeText => $"{WidthMm:0.#} × {HeightMm:0.#} mm · {Elements.Count} 个元素";

        public LabelTemplate Clone()
        {
            var s = JsonSerializer.Serialize(this, LabelElement.JsonOpts);
            return JsonSerializer.Deserialize<LabelTemplate>(s, LabelElement.JsonOpts)!;
        }

        public LabelTemplate Reserialize()
        {
            var t = Clone();
            t.Id = Guid.NewGuid().ToString("N");
            t.Name = Name + " 副本";
            return t;
        }
    }

    /// <summary>打印/预览用的单条商品数据</summary>
    public class LabelData
    {
        public string 门店 { get; set; } = "临沂旗舰店";
        public string 商品名称 { get; set; } = "山东富士苹果 一级";
        public string 条码 { get; set; } = "2201234567890";
        public string 货号 { get; set; } = "SP0001";
        public string 规格 { get; set; } = "散装";
        public string 单位 { get; set; } = "kg";
        public string 产地 { get; set; } = "山东烟台";
        public string 零售价 { get; set; } = "12.80";
        public string 会员价 { get; set; } = "11.90";
        public string 按斤价 { get; set; } = "6.40";
        public string 原价 { get; set; } = "15.80";
        public string 日期 { get; set; } = DateTime.Now.ToString("yyyy-MM-dd");
        public string 拼音 { get; set; } = "SD FUSHI PINGGUO";
        public string 部门 { get; set; } = "生鲜 / 水果";

        public string Get(string field)
        {
            if (string.IsNullOrWhiteSpace(field)) return "";
            var p = GetType().GetProperty(field);
            return p?.GetValue(this)?.ToString() ?? "";
        }

        public string Fill(string text)
        {
            if (string.IsNullOrEmpty(text)) return "";
            var result = text;
            foreach (var p in GetType().GetProperties())
            {
                var v = p.GetValue(this)?.ToString() ?? "";
                result = result.Replace("{" + p.Name + "}", v);
            }
            return result;
        }

        public static readonly string[] Fields =
        {
            "商品名称","条码","货号","规格","单位","零售价","会员价","按斤价","原价","产地","门店","日期","拼音","部门"
        };
    }
}
