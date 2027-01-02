using System;
using System.Collections.Generic;
using System.Linq;
using System.Text;
using MiLiLabelTool.Models;
using MiLiLabelTool.Views;

namespace MiLiLabelTool.Services
{
    /// <summary>PLU 报文构造：按秤的协议把商品行拼成下发文本</summary>
    public static class PluService
    {
        /// <summary>通用定长文本：每批 20 条，一行一商品</summary>
        public static string BuildGeneric(ScaleDevice d, IEnumerable<ScaleRow> rows, bool withMember)
        {
            var sb = new StringBuilder();
            sb.AppendLine($"#STORE {d.StoreNo}");
            foreach (var r in rows)
            {
                var code = Pad(r.条码, 13);
                var name = Pad(ToGbWidth(r.名称, 20), 40);
                var price = PadPrice(r.传秤价);
                var member = withMember ? PadPrice(r.会员价) : "000000";
                sb.AppendLine($"{code}{name}{price}{member}0");
            }
            sb.AppendLine("#END");
            return sb.ToString();
        }

        /// <summary>CSV 形式（给需要导入的厂商工具）</summary>
        public static string BuildCsv(IEnumerable<ScaleRow> rows)
        {
            var sb = new StringBuilder();
            sb.AppendLine("条码,商品名称,单价,单位,会员价");
            foreach (var r in rows)
                sb.AppendLine($"{r.条码},{r.名称},{r.传秤价},{r.计量},{r.会员价}");
            return sb.ToString();
        }

        private static string Pad(string s, int len)
        {
            s ??= "";
            return s.Length >= len ? s.Substring(0, len) : s + new string(' ', len - s.Length);
        }

        private static string PadPrice(string price)
        {
            if (!double.TryParse(price, out var v)) v = 0;
            var cents = ((long)Math.Round(v * 100)).ToString();
            return Pad(cents, 8);
        }

        private static string ToGbWidth(string s, int maxChars)
        {
            s ??= "";
            return s.Length > maxChars ? s.Substring(0, maxChars) : s;
        }
    }
}
