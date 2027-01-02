using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using MiLiLabelTool.Models;

namespace MiLiLabelTool.Services
{
    public static class Render
    {
        public const double MmToDip = 96.0 / 25.4;

        public static double Mm(double mm) => mm * MmToDip;

        /// <summary>按模板生成一个元素的可视对象（尺寸单位 DIP），调用方负责放到 Canvas 上</summary>
        public static FrameworkElement BuildElementVisual(LabelElement e, LabelData? data, bool design)
        {
            var host = new Grid
            {
                Width = Math.Max(1, Mm(e.W)),
                Height = Math.Max(1, Mm(e.H)),
                Tag = e
            };
            var value = data == null ? "" : (string.IsNullOrEmpty(e.Field) ? data.Fill(e.Text) : data.Get(e.Field));

            switch (e.Type)
            {
                case ElementType.Text:
                case ElementType.Price:
                {
                    var tb = new TextBlock
                    {
                        Text = string.IsNullOrEmpty(value) ? (design ? "双击输入文字" : "") : value,
                        FontSize = e.FontSizePt * 96.0 / 72.0,
                        FontWeight = e.Bold ? FontWeights.Bold : FontWeights.Normal,
                        FontStyle = e.Italic ? FontStyles.Italic : FontStyles.Normal,
                        Foreground = e.Inverse ? Brushes.White : Brushes.Black,
                        TextWrapping = TextWrapping.NoWrap,
                        TextTrimming = TextTrimming.CharacterEllipsis,
                        VerticalAlignment = VerticalAlignment.Center,
                        HorizontalAlignment = e.Align == 1 ? HorizontalAlignment.Center : e.Align == 2 ? HorizontalAlignment.Right : HorizontalAlignment.Left,
                        LineHeight = e.FontSizePt * 96.0 / 72.0 * 1.12
                    };
                    if (design && string.IsNullOrEmpty(value))
                        tb.Foreground = new SolidColorBrush(Color.FromArgb(120, 0, 0, 0));
                    host.Children.Add(tb);
                    break;
                }
                case ElementType.Barcode:
                {
                    var g = new Grid();
                    g.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
                    if (e.ShowText)
                        g.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

                    var box = new Border
                    {
                        Background = MakeBarcodeBrush(string.IsNullOrEmpty(value) ? "0000000000" : value),
                        Margin = new Thickness(0)
                    };
                    Grid.SetRow(box, 0);
                    g.Children.Add(box);

                    if (e.ShowText)
                    {
                        var t = new TextBlock
                        {
                            Text = string.IsNullOrEmpty(value) ? "条码" : value,
                            FontSize = Math.Max(6, e.FontSizePt * 96.0 / 72.0 * 0.55),
                            HorizontalAlignment = HorizontalAlignment.Center,
                            Foreground = Brushes.Black
                        };
                        Grid.SetRow(t, 1);
                        g.Children.Add(t);
                    }
                    host.Children.Add(g);
                    break;
                }
                case ElementType.Qr:
                {
                    host.Children.Add(new Border { Background = MakeQrBrush(string.IsNullOrEmpty(value) ? "0000" : value) });
                    break;
                }
                case ElementType.Line:
                {
                    host.Children.Add(new Border { Background = Brushes.Black, VerticalAlignment = VerticalAlignment.Center, Height = 1 });
                    break;
                }
                case ElementType.Rect:
                {
                    host.Children.Add(new Border
                    {
                        BorderBrush = Brushes.Black,
                        BorderThickness = new Thickness(1),
                        Background = e.Inverse ? Brushes.Black : Brushes.Transparent
                    });
                    break;
                }
                case ElementType.Image:
                {
                    if (!string.IsNullOrEmpty(e.ImagePath) && File.Exists(e.ImagePath))
                    {
                        var img = new Image { Stretch = Stretch.Uniform };
                        img.Source = new BitmapImage(new Uri(e.ImagePath, UriKind.Absolute));
                        host.Children.Add(img);
                    }
                    else
                    {
                        host.Children.Add(new Border
                        {
                            Background = new SolidColorBrush(Color.FromRgb(0xF4, 0xF7, 0xF9)),
                            BorderBrush = new SolidColorBrush(Color.FromRgb(0xC8, 0xD3, 0xDA)),
                            BorderThickness = new Thickness(1),
                            Child = new TextBlock { Text = "LOGO", FontSize = 11, Foreground = Brushes.Gray, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center }
                        });
                    }
                    break;
                }
            }

            if (e.Rotation != 0)
            {
                host.RenderTransformOrigin = new Point(0.5, 0.5);
                host.RenderTransform = new RotateTransform(e.Rotation);
            }
            return host;
        }

        private static Brush MakeBarcodeBrush(string code)
        {
            var rnd = new Random(StableHash(code));
            var group = new DrawingGroup();
            double x = 0;
            while (x < 100)
            {
                double w = 0.6 + rnd.NextDouble() * 1.9;
                group.Children.Add(new GeometryDrawing(Brushes.Black, null, new RectangleGeometry(new Rect(x, 0, w, 100))));
                x += w + 0.5 + rnd.NextDouble() * 1.6;
            }
            var b = new DrawingBrush(group)
            {
                Viewbox = new Rect(0, 0, 100, 100),
                ViewboxUnits = BrushMappingMode.Absolute,
                Viewport = new Rect(0, 0, 100, 100),
                ViewportUnits = BrushMappingMode.Absolute,
                Stretch = Stretch.Fill,
                TileMode = TileMode.None
            };
            return b;
        }

        private static Brush MakeQrBrush(string code)
        {
            int n = 21;
            var rnd = new Random(StableHash(code));
            var group = new DrawingGroup();
            group.Children.Add(new GeometryDrawing(Brushes.White, null, new RectangleGeometry(new Rect(0, 0, n, n))));
            for (int y = 0; y < n; y++)
            for (int x = 0; x < n; x++)
            {
                bool finder = (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
                bool on;
                if (finder)
                {
                    int lx = x < 7 ? x : (x >= n - 7 ? x - (n - 7) : -1);
                    int ly = y < 7 ? y : (y >= n - 7 ? y - (n - 7) : -1);
                    bool border = lx == 0 || ly == 0 || lx == 6 || ly == 6;
                    bool core = lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4;
                    on = border || core;
                }
                else on = rnd.NextDouble() > 0.5;
                if (on) group.Children.Add(new GeometryDrawing(Brushes.Black, null, new RectangleGeometry(new Rect(x, y, 1, 1))));
            }
            return new DrawingBrush(group)
            {
                Viewbox = new Rect(0, 0, n, n),
                ViewboxUnits = BrushMappingMode.Absolute,
                Viewport = new Rect(0, 0, n, n),
                ViewportUnits = BrushMappingMode.Absolute,
                Stretch = Stretch.Uniform
            };
        }

        private static int StableHash(string s)
        {
            unchecked
            {
                int h = 17;
                foreach (var ch in s) h = h * 31 + ch;
                return Math.Abs(h);
            }
        }

        // ---------------- TSPL 指令 ----------------
        public static string BuildTspl(LabelTemplate t, IEnumerable<LabelData> rows)
        {
            var sb = new StringBuilder();
            double k = t.Dpi / 25.4;
            int X(double mm) => (int)Math.Round(mm * k);
            sb.AppendLine($"SIZE {t.WidthMm.ToString("0.##", CultureInfo.InvariantCulture)} mm,{t.HeightMm.ToString("0.##", CultureInfo.InvariantCulture)} mm");
            sb.AppendLine($"GAP {t.GapMm.ToString("0.##", CultureInfo.InvariantCulture)} mm,0 mm");
            sb.AppendLine("DIRECTION 1");
            sb.AppendLine("REFERENCE 0,0");
            sb.AppendLine("SET TEAR ON");
            sb.AppendLine($"DENSITY {t.Density}");
            sb.AppendLine($"SPEED {t.Speed}");

            foreach (var d in rows)
            {
                sb.AppendLine("CLS");
                foreach (var e in t.Elements.OrderBy(x => x.Z))
                {
                    var val = string.IsNullOrEmpty(e.Field) ? d.Fill(e.Text) : d.Get(e.Field);
                    val = (val ?? "").Replace("\"", "'").Replace("\r", " ").Replace("\n", " ");
                    switch (e.Type)
                    {
                        case ElementType.Text:
                        case ElementType.Price:
                        {
                            int dots = (int)Math.Round(e.FontSizePt * t.Dpi / 72.0);
                            int mul = Math.Max(1, (int)Math.Round(dots / 24.0));
                            sb.AppendLine($"TEXT {X(e.X)},{X(e.Y)},\"TSS24.BF2\",{e.Rotation},{mul},{mul},\"{val}\"");
                            break;
                        }
                        case ElementType.Barcode:
                            sb.AppendLine($"BARCODE {X(e.X)},{X(e.Y)},\"{e.BarcodeKind}\",{X(e.BarcodeHeight)},{(e.ShowText ? 1 : 0)},{e.Rotation},2,4,\"{val}\"");
                            break;
                        case ElementType.Qr:
                            sb.AppendLine($"QRCODE {X(e.X)},{X(e.Y)},M,4,A,{e.Rotation},\"{val}\"");
                            break;
                        case ElementType.Line:
                            sb.AppendLine($"BAR {X(e.X)},{X(e.Y)},{X(e.W)},{(int)Math.Max(2, Math.Round(0.3 * k))}");
                            break;
                        case ElementType.Rect:
                            sb.AppendLine($"BOX {X(e.X)},{X(e.Y)},{X(e.X + e.W)},{X(e.Y + e.H)},2");
                            break;
                        case ElementType.Image:
                            // 图片需先下载到打印机或走 TSPL BITMAP，暂由 Windows 驱动路径打印
                            sb.AppendLine($"REM image skipped: {e.ImagePath}");
                            break;
                    }
                }
                sb.AppendLine("PRINT 1,1");
            }
            return sb.ToString();
        }

        public static readonly Encoding Gb = Encoding.GetEncoding(936);
    }
}
