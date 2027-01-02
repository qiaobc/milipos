using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using MiLiLabelTool.Models;
using MiLiLabelTool.Services;

namespace MiLiLabelTool.Views
{
    public partial class DesignerPage : UserControl, IRefreshable
    {
        private const double MmDip = Render.MmToDip;

        private readonly LabelData _sample = new();
        private List<LabelTemplate> _templates = new();
        private LabelTemplate _tpl = new();
        private LabelElement? _sel;
        private bool _suspend;
        private readonly List<string> _undo = new();
        private readonly List<string> _redo = new();

        // 拖动状态
        private bool _moving;
        private Point _dragStart;
        private double _origX, _origY, _origW, _origH;
        private string _resizeDir = "";
        private bool _dirtyMove;
        private TextBox? _inlineEditor;

        public DesignerPage()
        {
            InitializeComponent();
            Loaded += (_, _) =>
            {
                ReloadTemplates();
                DrawRulers();
                var w = Window.GetWindow(this);
                if (w != null) w.PreviewKeyDown += Window_PreviewKeyDown;
            };
            Unloaded += (_, _) =>
            {
                var w = Window.GetWindow(this);
                if (w != null) w.PreviewKeyDown -= Window_PreviewKeyDown;
            };
        }

        public void Refresh() => ReloadTemplates();

        /// <summary>截图/演示用：选中第一个元素，让右侧属性面板有内容</summary>
        public void SelectFirst()
        {
            if (_tpl.Elements.Count == 0) return;
            _sel = _tpl.Elements.OrderBy(x => x.Z).First();
            DrawSelection();
            BuildProps();
        }

        // ---------------- 模板 ----------------
        private void ReloadTemplates()
        {
            _suspend = true;
            _templates = Store.LoadTemplates();
            lstTemplates.ItemsSource = null;
            lstTemplates.ItemsSource = _templates;
            if (_templates.Count > 0)
            {
                var keep = _templates.FirstOrDefault(x => x.Id == _tpl.Id) ?? _templates[0];
                lstTemplates.SelectedItem = keep;
                LoadTemplate(keep);
            }
            _suspend = false;
        }

        public void LoadTemplateById(string id)
        {
            var t = _templates.FirstOrDefault(x => x.Id == id) ?? Store.LoadTemplates().FirstOrDefault(x => x.Id == id);
            if (t != null)
            {
                lstTemplates.SelectedItem = t;
                LoadTemplate(t);
            }
        }

        private void LoadTemplate(LabelTemplate t)
        {
            _tpl = t.Clone();
            _sel = null;
            _undo.Clear();
            _redo.Clear();
            RebuildCanvas();
            BuildProps();
            DrawRulers();
            MainWindow.Instance?.Status($"模板：{_tpl.Name}　{_tpl.WidthMm:0.#}×{_tpl.HeightMm:0.#} mm　{_tpl.Elements.Count} 个元素");
        }

        private void lstTemplates_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_suspend || lstTemplates.SelectedItem is not LabelTemplate t) return;
            LoadTemplate(t);
        }

        private void btnNewTpl_Click(object sender, RoutedEventArgs e)
        {
            var t = new LabelTemplate { Name = "新建价签模板 " + (_templates.Count + 1) };
            t.Elements.Add(new LabelElement { Type = ElementType.Text, Field = "商品名称", X = 3, Y = 3, W = 54, H = 8, FontSizePt = 13, Bold = true, Align = 1 });
            t.Elements.Add(new LabelElement { Type = ElementType.Price, Text = "{零售价}", X = 3, Y = 13, W = 34, H = 14, FontSizePt = 30, Bold = true });
            t.Elements.Add(new LabelElement { Type = ElementType.Text, Text = "元/500g", X = 38, Y = 20, W = 19, H = 5, FontSizePt = 9, Align = 2 });
            t.Elements.Add(new LabelElement { Type = ElementType.Text, Text = "会员价 {会员价} 元", X = 3, Y = 29, W = 54, H = 5, FontSizePt = 9, Bold = true });
            t.Elements.Add(new LabelElement { Type = ElementType.Barcode, Field = "条码", X = 3, Y = 34, W = 54, H = 5, BarcodeHeight = 5, ShowText = false });
            Store.SaveTemplate(t);
            ReloadTemplates();
            LoadTemplateById(t.Id);
            MainWindow.Instance?.Status("已新建模板：" + t.Name);
        }

        private void btnSave_Click(object sender, RoutedEventArgs e)
        {
            Store.SaveTemplate(_tpl);
            _tpl = _tpl.Clone();
            var cur = _tpl.Id;
            ReloadTemplates();
            LoadTemplateById(cur);
            MainWindow.Instance?.Status($"模板已保存：{_tpl.Name}（{_tpl.Elements.Count} 个元素）");
        }

        // ---------------- 画布 ----------------
        private void RebuildCanvas()
        {
            paper.Children.Clear();
            overlay.Children.Clear();

            double w = Render.Mm(_tpl.WidthMm), h = Render.Mm(_tpl.HeightMm);
            pageHost.Width = w;
            pageHost.Height = h;
            paper.Width = w;
            paper.Height = h;
            overlay.Width = w;
            overlay.Height = h;
            paper.Background = BuildGridBrush();

            foreach (var el in _tpl.Elements.OrderBy(x => x.Z).ToList())
            {
                var v = Render.BuildElementVisual(el, _sample, true);
                v.Cursor = Cursors.Hand;
                Canvas.SetLeft(v, Render.Mm(el.X));
                Canvas.SetTop(v, Render.Mm(el.Y));
                v.MouseLeftButtonDown += (s, ev) => OnElementMouseDown(el, ev);
                v.MouseMove += OnElementMouseMove;
                v.MouseLeftButtonUp += OnElementMouseUp;
                paper.Children.Add(v);
            }

            if (_sel != null && _tpl.Elements.Any(x => x.Id == _sel.Id))
                DrawSelection();
            DrawRulers();
        }

        private Brush BuildGridBrush()
        {
            var group = new DrawingGroup();
            double tile = Render.Mm(5);
            double minor = 0.5;
            var minorPen = new Pen(new SolidColorBrush(Color.FromRgb(0xF0, 0xF4, 0xF6)), minor);
            var majorPen = new Pen(new SolidColorBrush(Color.FromRgb(0xE1, 0xEA, 0xEE)), 0.7);
            minorPen.Freeze(); majorPen.Freeze();
            for (int i = 1; i < 5; i++)
            {
                double p = Render.Mm(i);
                group.Children.Add(new GeometryDrawing(null, minorPen, new LineGeometry(new Point(p, 0), new Point(p, tile))));
                group.Children.Add(new GeometryDrawing(null, minorPen, new LineGeometry(new Point(0, p), new Point(tile, p))));
            }
            group.Children.Add(new GeometryDrawing(null, majorPen, new LineGeometry(new Point(0, 0), new Point(0, tile))));
            group.Children.Add(new GeometryDrawing(null, majorPen, new LineGeometry(new Point(0, 0), new Point(tile, 0))));

            var brush = new DrawingBrush(group)
            {
                TileMode = TileMode.Tile,
                Viewport = new Rect(0, 0, tile, tile),
                ViewportUnits = BrushMappingMode.Absolute,
                Viewbox = new Rect(0, 0, tile, tile),
                ViewboxUnits = BrushMappingMode.Absolute,
                Stretch = Stretch.None,
                AlignmentX = AlignmentX.Left,
                AlignmentY = AlignmentY.Top
            };
            return brush;
        }

        private void DrawSelection()
        {
            overlay.Children.Clear();
            if (_sel == null) return;
            double x = Render.Mm(_sel.X), y = Render.Mm(_sel.Y), w = Render.Mm(_sel.W), h = Render.Mm(_sel.H);

            var box = new Border
            {
                Width = Math.Max(2, w),
                Height = Math.Max(2, h),
                BorderBrush = (Brush)FindResource("Primary"),
                BorderThickness = new Thickness(1.4),
                Background = new SolidColorBrush(Color.FromArgb(20, 0x0E, 0x9F, 0x8A)),
                IsHitTestVisible = false
            };
            Canvas.SetLeft(box, x);
            Canvas.SetTop(box, y);
            overlay.Children.Add(box);

            string[] dirs = { "nw", "n", "ne", "w", "e", "sw", "s", "se" };
            foreach (var d in dirs)
            {
                var hd = new Rectangle
                {
                    Width = 7, Height = 7,
                    Fill = Brushes.White,
                    Stroke = (Brush)FindResource("Primary"),
                    StrokeThickness = 1.4,
                    Tag = d,
                    Cursor = d == "n" || d == "s" ? Cursors.SizeNS : d == "w" || d == "e" ? Cursors.SizeWE :
                             d == "nw" || d == "se" ? Cursors.SizeNWSE : Cursors.SizeNESW
                };
                double hx = d.Contains('w') ? x : d.Contains('e') ? x + w : x + w / 2;
                double hy = d.Contains('n') ? y : d.Contains('s') ? y + h : y + h / 2;
                Canvas.SetLeft(hd, hx - 3.5);
                Canvas.SetTop(hd, hy - 3.5);
                hd.MouseLeftButtonDown += Handle_MouseDown;
                hd.MouseMove += Handle_MouseMove;
                hd.MouseLeftButtonUp += Handle_MouseUp;
                overlay.Children.Add(hd);
            }
        }

        private void DrawRulers()
        {
            rulerH.Children.Clear();
            rulerV.Children.Clear();
            double zoom = sldZoom.Value;
            double w = Render.Mm(_tpl.WidthMm) * zoom;
            double h = Render.Mm(_tpl.HeightMm) * zoom;
            rulerH.Width = w;
            rulerH.Height = 20;
            rulerV.Height = h;
            rulerV.Width = 20;
            txtZoom.Text = (int)Math.Round(zoom * 100) + "%";

            var tick = new SolidColorBrush(Color.FromRgb(0xC6, 0xD2, 0xD8));
            var text = new SolidColorBrush(Color.FromRgb(0x8A, 0x9A, 0xA4));
            for (int mm = 0; mm <= (int)_tpl.WidthMm; mm += 5)
            {
                double x = Render.Mm(mm) * zoom;
                bool major = mm % 10 == 0;
                rulerH.Children.Add(new Line { X1 = x, X2 = x, Y1 = major ? 4 : 12, Y2 = 20, Stroke = tick, StrokeThickness = 0.8 });
                if (major && mm < _tpl.WidthMm)
                    rulerH.Children.Add(new TextBlock { Text = mm.ToString(), FontSize = 9, Foreground = text, Margin = new Thickness(x + 2, 1, 0, 0) });
            }
            for (int mm = 0; mm <= (int)_tpl.HeightMm; mm += 5)
            {
                double y = Render.Mm(mm) * zoom;
                bool major = mm % 10 == 0;
                rulerV.Children.Add(new Line { X1 = major ? 4 : 12, X2 = 20, Y1 = y, Y2 = y, Stroke = tick, StrokeThickness = 0.8 });
                if (major && mm < _tpl.HeightMm)
                {
                    var t = new TextBlock { Text = mm.ToString(), FontSize = 9, Foreground = text };
                    t.LayoutTransform = new RotateTransform(-90);
                    Canvas.SetLeft(t, 0);
                    Canvas.SetTop(t, y + 16);
                    rulerV.Children.Add(t);
                }
            }
        }

        private void sldZoom_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
        {
            if (zoomTf == null) return;
            zoomTf.ScaleX = zoomTf.ScaleY = e.NewValue;
            DrawRulers();
        }

        // ---------------- 选择与拖动 ----------------
        private void Select(LabelElement? el)
        {
            _sel = el;
            DrawSelection();
            BuildProps();
        }

        private void OnElementMouseDown(LabelElement el, MouseButtonEventArgs ev)
        {
            if (el.Locked) { Select(el); return; }
            if (ev.ClickCount == 2 && (el.Type == ElementType.Text || el.Type == ElementType.Price))
            {
                Select(el);
                BeginInlineEdit(el);
                ev.Handled = true;
                return;
            }
            Select(el);
            _moving = true;
            _dirtyMove = false;
            _dragStart = ev.GetPosition(paper);
            _origX = el.X; _origY = el.Y;
            ((UIElement)ev.Source).CaptureMouse();
            ev.Handled = true;
        }

        private void OnElementMouseMove(object sender, MouseEventArgs e)
        {
            if (!_moving || _sel == null || e.LeftButton != MouseButtonState.Pressed) return;
            var p = e.GetPosition(paper);
            double dx = (p.X - _dragStart.X) / MmDip;
            double dy = (p.Y - _dragStart.Y) / MmDip;
            double nx = _origX + dx, ny = _origY + dy;
            if (chkGrid.IsChecked == true)
            {
                nx = Math.Round(nx * 2) / 2;   // 0.5mm 吸附
                ny = Math.Round(ny * 2) / 2;
            }
            nx = SnapToGuides(nx, _sel.W, _tpl.WidthMm, true);
            ny = SnapToGuides(ny, _sel.H, _tpl.HeightMm, false);
            nx = Math.Max(-2, Math.Min(_tpl.WidthMm - 1, nx));
            ny = Math.Max(-2, Math.Min(_tpl.HeightMm - 1, ny));
            _sel.X = Math.Round(nx, 2);
            _sel.Y = Math.Round(ny, 2);
            _dirtyMove = true;
            RebuildCanvas();
        }

        /// <summary>靠近页面中线 / 左右边距时吸附</summary>
        private double SnapToGuides(double v, double size, double page, bool horiz)
        {
            double center = (page - size) / 2;
            if (Math.Abs(v - center) < 0.7) return center;
            if (Math.Abs(v - 0) < 0.7) return 0;
            if (Math.Abs(v - (page - size)) < 0.7) return page - size;
            return v;
        }

        private void OnElementMouseUp(object sender, MouseButtonEventArgs e)
        {
            if (!_moving) return;
            _moving = false;
            ((UIElement)e.Source).ReleaseMouseCapture();
            if (_dirtyMove) Commit();
        }

        private void Handle_MouseDown(object sender, MouseButtonEventArgs e)
        {
            if (_sel == null) return;
            _resizeDir = (string)((FrameworkElement)sender).Tag;
            _dragStart = e.GetPosition(paper);
            _origX = _sel.X; _origY = _sel.Y; _origW = _sel.W; _origH = _sel.H;
            _moving = true; _dirtyMove = false;
            ((UIElement)sender).CaptureMouse();
            e.Handled = true;
        }

        private void Handle_MouseMove(object sender, MouseEventArgs e)
        {
            if (!_moving || _sel == null || e.LeftButton != MouseButtonState.Pressed) return;
            var p = e.GetPosition(paper);
            double dx = (p.X - _dragStart.X) / MmDip;
            double dy = (p.Y - _dragStart.Y) / MmDip;
            if (chkGrid.IsChecked == true) { dx = Math.Round(dx * 2) / 2; dy = Math.Round(dy * 2) / 2; }

            double x = _origX, y = _origY, w = _origW, h = _origH;
            if (_resizeDir.Contains('w')) { x = _origX + dx; w = _origW - dx; }
            if (_resizeDir.Contains('e')) { w = _origW + dx; }
            if (_resizeDir.Contains('n')) { y = _origY + dy; h = _origH - dy; }
            if (_resizeDir.Contains('s')) { h = _origH + dy; }
            _sel.X = Math.Round(Math.Max(0, x), 2);
            _sel.Y = Math.Round(Math.Max(0, y), 2);
            _sel.W = Math.Round(Math.Max(3, w), 2);
            _sel.H = Math.Round(Math.Max(2, h), 2);
            _dirtyMove = true;
            RebuildCanvas();
        }

        private void Handle_MouseUp(object sender, MouseButtonEventArgs e)
        {
            _moving = false;
            ((UIElement)sender).ReleaseMouseCapture();
            if (_dirtyMove) Commit();
        }

        // ---------------- 行内编辑 ----------------
        private void BeginInlineEdit(LabelElement el)
        {
            EndInlineEdit();
            var current = string.IsNullOrEmpty(el.Field) ? _sample.Fill(el.Text) : _sample.Get(el.Field);
            var tb = new TextBox
            {
                Text = current,
                FontSize = Math.Max(11, el.FontSizePt * 96 / 72),
                Width = Math.Max(40, Render.Mm(el.W)),
                Height = Math.Max(22, Render.Mm(el.H))
            };
            Canvas.SetLeft(tb, Render.Mm(el.X));
            Canvas.SetTop(tb, Render.Mm(el.Y));
            overlay.Children.Add(tb);
            _inlineEditor = tb;
            tb.Focus();
            tb.SelectAll();
            tb.KeyDown += (s, ev) =>
            {
                if (ev.Key == Key.Enter) { ev.Handled = true; CommitInlineEdit(el); }
                else if (ev.Key == Key.Escape) { ev.Handled = true; overlay.Children.Remove(tb); _inlineEditor = null; }
            };
            tb.LostFocus += (s, ev) => CommitInlineEdit(el);
        }

        private void CommitInlineEdit(LabelElement el)
        {
            if (_inlineEditor == null) return;
            var val = _inlineEditor.Text;
            overlay.Children.Remove(_inlineEditor);
            _inlineEditor = null;
            if (val == (string.IsNullOrEmpty(el.Field) ? _sample.Fill(el.Text) : _sample.Get(el.Field))) return;
            el.Field = "";
            el.Text = val;
            Commit();
            RebuildCanvas();
            BuildProps();
        }

        private void EndInlineEdit()
        {
            if (_inlineEditor != null)
            {
                overlay.Children.Remove(_inlineEditor);
                _inlineEditor = null;
            }
        }

        // ---------------- 撤销 ----------------
        private void PushUndo(string json)
        {
            _undo.Add(json);
            if (_undo.Count > 60) _undo.RemoveAt(0);
            _redo.Clear();
        }

        private string Snapshot() => JsonSerializer.Serialize(_tpl, LabelElement.JsonOpts);

        private void Commit()
        {
            // 拖动/缩放/属性修改完成后调用：把"当前状态"记为可撤销点
            var json = Snapshot();
            if (_undo.Count > 0 && _undo[^1] == json) return;
            _undo.Add(json);
            if (_undo.Count > 60) _undo.RemoveAt(0);
            _redo.Clear();
        }

        private void btnUndo_Click(object sender, RoutedEventArgs e) => DoUndo();

        private void btnRedo_Click(object sender, RoutedEventArgs e) => DoRedo();

        private void DoUndo()
        {
            if (_undo.Count <= 1) return;
            var cur = _undo[^1];
            _undo.RemoveAt(_undo.Count - 1);
            _redo.Add(cur);
            ApplySnapshot(_undo[^1]);
        }

        private void DoRedo()
        {
            if (_redo.Count == 0) return;
            var json = _redo[^1];
            _redo.RemoveAt(_redo.Count - 1);
            _undo.Add(json);
            ApplySnapshot(json);
        }

        private void ApplySnapshot(string json)
        {
            var id = _tpl.Id;
            var name = _tpl.Name;
            var t = JsonSerializer.Deserialize<LabelTemplate>(json, LabelElement.JsonOpts)!;
            t.Id = id; t.Name = name;
            _tpl = t;
            _sel = _sel == null ? null : _tpl.Elements.FirstOrDefault(x => x.Id == _sel.Id);
            RebuildCanvas();
            BuildProps();
        }

        // ---------------- 工具条动作 ----------------
        private void btnAdd_Click(object sender, RoutedEventArgs e)
        {
            var tag = (string)((FrameworkElement)sender).Tag;
            if (tag == "InfoBlock") { AddInfoBlock(); return; }

            var el = new LabelElement { Z = NextZ(), X = 3, Y = 3 };
            switch (tag)
            {
                case "Text":
                    el.Type = ElementType.Text; el.Text = "文字内容"; el.W = 30; el.H = 6; el.FontSizePt = 10;
                    break;
                case "Price":
                    el.Type = ElementType.Price; el.Text = "{零售价}"; el.W = 30; el.H = 12; el.FontSizePt = 26; el.Bold = true;
                    break;
                case "Barcode":
                    el.Type = ElementType.Barcode; el.Field = "条码"; el.W = 40; el.H = 12; el.X = 10; el.Y = 24;
                    break;
                case "Qr":
                    el.Type = ElementType.Qr; el.Text = "{商品名称}"; el.W = 20; el.H = 20; el.X = 36; el.Y = 14;
                    break;
                case "Line":
                    el.Type = ElementType.Line; el.W = 54; el.H = 1; el.Y = 18;
                    break;
            }
            el.X = Math.Round((_tpl.WidthMm - el.W) / 2, 1);
            _tpl.Elements.Add(el);
            _sel = el;
            Commit();
            RebuildCanvas();
            BuildProps();
            MainWindow.Instance?.Status("已添加元素，可拖动或用右侧面板精调");
        }

        private void AddInfoBlock()
        {
            var z = NextZ();
            var list = new List<LabelElement>
            {
                new() { Type=ElementType.Text, Field="商品名称", X=3, Y=2, W=_tpl.WidthMm-6, H=7, FontSizePt=12, Bold=true, Align=1, Z=z++ },
                new() { Type=ElementType.Text, Field="规格", X=3, Y=9, W=(_tpl.WidthMm-6)/2, H=4, FontSizePt=8, Z=z++ },
                new() { Type=ElementType.Text, Field="产地", X=_tpl.WidthMm/2, Y=9, W=(_tpl.WidthMm-6)/2, H=4, FontSizePt=8, Align=2, Z=z++ },
                new() { Type=ElementType.Price, Text="{零售价}", X=3, Y=13, W=_tpl.WidthMm*0.6, H=13, FontSizePt=28, Bold=true, Z=z++ },
                new() { Type=ElementType.Text, Text="元/500g", X=_tpl.WidthMm*0.6, Y=19, W=_tpl.WidthMm*0.35, H=5, FontSizePt=9, Align=2, Z=z++ },
                new() { Type=ElementType.Text, Text="会员价 {会员价} 元", X=3, Y=27, W=_tpl.WidthMm-6, H=5, FontSizePt=9, Bold=true, Z=z++ },
                new() { Type=ElementType.Barcode, Field="条码", X=3, Y=_tpl.HeightMm-7, W=_tpl.WidthMm-6, H=5, BarcodeHeight=5, ShowText=false, Z=z++ }
            };
            _tpl.Elements.AddRange(list);
            _sel = list[0];
            Commit();
            RebuildCanvas();
            BuildProps();
            MainWindow.Instance?.Status("已插入基础信息块（名称/规格/产地/价格/会员价/条码）");
        }

        private int NextZ() => _tpl.Elements.Count == 0 ? 1 : _tpl.Elements.Max(x => x.Z) + 1;

        private void btnFontUp_Click(object sender, RoutedEventArgs e) => ChangeFont(1);
        private void btnFontDown_Click(object sender, RoutedEventArgs e) => ChangeFont(-1);
        private void ChangeFont(int d)
        {
            if (_sel == null) return;
            _sel.FontSizePt = Math.Max(5, Math.Min(96, _sel.FontSizePt + d));
            Commit(); RebuildCanvas(); BuildProps();
        }

        private void btnBold_Click(object sender, RoutedEventArgs e)
        {
            if (_sel == null) return;
            _sel.Bold = !_sel.Bold;
            Commit(); RebuildCanvas(); BuildProps();
        }

        private void btnAlign_Click(object sender, RoutedEventArgs e)
        {
            if (_sel == null) return;
            _sel.Align = int.Parse((string)((FrameworkElement)sender).Tag);
            Commit(); RebuildCanvas(); BuildProps();
        }

        private void btnUp_Click(object sender, RoutedEventArgs e) => MoveZ(1);
        private void btnDown_Click(object sender, RoutedEventArgs e) => MoveZ(-1);
        private void MoveZ(int d)
        {
            if (_sel == null) return;
            _sel.Z += d;
            NormalizeZ();
            Commit(); RebuildCanvas();
        }

        private void NormalizeZ()
        {
            var list = _tpl.Elements.OrderBy(x => x.Z).ToList();
            for (int i = 0; i < list.Count; i++) list[i].Z = i + 1;
        }

        private void btnDelete_Click(object sender, RoutedEventArgs e) => DeleteSelected();

        private void DeleteSelected()
        {
            if (_sel == null) return;
            _tpl.Elements.RemoveAll(x => x.Id == _sel.Id);
            _sel = null;
            Commit(); RebuildCanvas(); BuildProps();
        }

        private void btnPreview_Click(object sender, RoutedEventArgs e)
        {
            var win = new PreviewWindow(_tpl.Clone(), _sample) { Owner = Window.GetWindow(this) };
            win.ShowDialog();
        }

        private void Window_PreviewKeyDown(object sender, KeyEventArgs e)
        {
            if (!IsVisible || _inlineEditor != null) return;
            bool ctrl = (Keyboard.Modifiers & ModifierKeys.Control) == ModifierKeys.Control;
            if (ctrl && e.Key == Key.S) { btnSave_Click(null!, null!); e.Handled = true; }
            else if (ctrl && e.Key == Key.Z) { DoUndo(); e.Handled = true; }
            else if (ctrl && e.Key == Key.Y) { DoRedo(); e.Handled = true; }
            else if (ctrl && e.Key == Key.D && _sel != null)
            {
                var c = _sel.Clone();
                c.Id = Guid.NewGuid().ToString("N");
                c.X += 1; c.Y += 1; c.Z = NextZ();
                _tpl.Elements.Add(c); _sel = c;
                Commit(); RebuildCanvas(); BuildProps(); e.Handled = true;
            }
            else if (e.Key == Key.Delete || e.Key == Key.Back) { DeleteSelected(); e.Handled = true; }
            else if (_sel != null && e.Key is Key.Left or Key.Right or Key.Up or Key.Down)
            {
                double step = (Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift ? 5 : 0.5;
                if (e.Key == Key.Left) _sel.X = Math.Max(0, _sel.X - step);
                if (e.Key == Key.Right) _sel.X += step;
                if (e.Key == Key.Up) _sel.Y = Math.Max(0, _sel.Y - step);
                if (e.Key == Key.Down) _sel.Y += step;
                RebuildCanvas(); BuildProps();
                e.Handled = true;
            }
        }

        // ---------------- 右侧属性面板 ----------------
        private void BuildProps()
        {
            propPanel.Children.Clear();
            if (_sel == null) { BuildTemplateProps(); return; }

            var head = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 12) };
            head.Children.Add(new Border
            {
                Background = (Brush)FindResource("PrimarySoft"),
                CornerRadius = new CornerRadius(3),
                Padding = new Thickness(6, 2, 6, 2),
                Child = new TextBlock { Text = TypeName(_sel.Type), FontSize = 11, Foreground = (Brush)FindResource("PrimaryInk") }
            });
            head.Children.Add(new TextBlock { Text = " 元素属性", FontWeight = FontWeights.SemiBold, Margin = new Thickness(6, 0, 0, 0) });
            propPanel.Children.Add(head);

            // 位置尺寸
            propPanel.Children.Add(SectionTitle("位置与尺寸（mm）"));
            var posGrid = new Grid { Margin = new Thickness(0, 0, 0, 10) };
            posGrid.ColumnDefinitions.Add(new ColumnDefinition());
            posGrid.ColumnDefinitions.Add(new ColumnDefinition());
            posGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            posGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            AddToGrid(posGrid, NumField("X", _sel.X, v => { _sel.X = v; Commit(); RebuildCanvas(); }), 0, 0);
            AddToGrid(posGrid, NumField("Y", _sel.Y, v => { _sel.Y = v; Commit(); RebuildCanvas(); }), 0, 1);
            AddToGrid(posGrid, NumField("宽", _sel.W, v => { _sel.W = v; Commit(); RebuildCanvas(); }), 1, 0);
            AddToGrid(posGrid, NumField("高", _sel.H, v => { _sel.H = v; Commit(); RebuildCanvas(); }), 1, 1);
            propPanel.Children.Add(posGrid);

            bool isText = _sel.Type is ElementType.Text or ElementType.Price;
            if (isText || _sel.Type is ElementType.Barcode or ElementType.Qr)
            {
                propPanel.Children.Add(SectionTitle("数据绑定"));
                var fields = new List<string> { "（固定文字）" };
                fields.AddRange(LabelData.Fields);
                var cb = new ComboBox { Margin = new Thickness(0, 0, 0, 8) };
                foreach (var f in fields) cb.Items.Add(f);
                cb.SelectedItem = string.IsNullOrEmpty(_sel.Field) ? "（固定文字）" : _sel.Field;
                cb.SelectionChanged += (s, e) =>
                {
                    var v = cb.SelectedItem?.ToString() ?? "";
                    _sel.Field = v == "（固定文字）" ? "" : v;
                    if (!string.IsNullOrEmpty(_sel.Field) && _sel.Type == ElementType.Barcode)
                        _sel.Text = "";
                    Commit(); RebuildCanvas(); BuildProps();
                };
                propPanel.Children.Add(cb);

                var txt = new TextBox
                {
                    Text = _sel.Text,
                    AcceptsReturn = false,
                    Height = 30,
                    ToolTip = "可输入固定文字，也可用 {商品名称} {零售价} {会员价} 这类占位符"
                };
                txt.TextChanged += (s, e) => { _sel.Text = txt.Text; RebuildCanvas(); };
                txt.LostFocus += (s, e) => { Commit(); BuildProps(); };
                propPanel.Children.Add(txt);
                propPanel.Children.Add(new TextBlock
                {
                    Text = "占位符：{商品名称} {零售价} {会员价} {按斤价} {条码} {单位} {规格} {产地} {日期}",
                    FontSize = 11, Foreground = (Brush)FindResource("Muted"), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 6, 0, 10)
                });
            }

            if (isText)
            {
                propPanel.Children.Add(SectionTitle("字体"));
                var row = new Grid { Margin = new Thickness(0, 0, 0, 8) };
                row.ColumnDefinitions.Add(new ColumnDefinition());
                row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(72) });
                var sizeBox = new TextBox { Text = _sel.FontSizePt.ToString("0.#"), Margin = new Thickness(0, 0, 6, 0) };
                sizeBox.LostFocus += (s, e) =>
                {
                    if (double.TryParse(sizeBox.Text, out var v)) { _sel.FontSizePt = Math.Max(4, Math.Min(120, v)); Commit(); RebuildCanvas(); }
                };
                var chkBold = new CheckBox { Content = "加粗", IsChecked = _sel.Bold, VerticalAlignment = VerticalAlignment.Center };
                chkBold.Checked += (s, e) => { _sel.Bold = true; Commit(); RebuildCanvas(); };
                chkBold.Unchecked += (s, e) => { _sel.Bold = false; Commit(); RebuildCanvas(); };
                Grid.SetColumn(sizeBox, 0); row.Children.Add(sizeBox);
                Grid.SetColumn(chkBold, 1); row.Children.Add(chkBold);
                propPanel.Children.Add(row);

                var alignRow = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 10) };
                foreach (var (label, v) in new[] { ("左对齐", 0), ("居中", 1), ("右对齐", 2) })
                {
                    var b = new Button { Content = label, Style = (Style)FindResource("BtnGhost"), Margin = new Thickness(0, 0, 6, 0), Padding = new Thickness(8, 4, 8, 4), FontSize = 12 };
                    if (_sel.Align == v) { b.Background = (Brush)FindResource("PrimarySoft"); b.BorderBrush = (Brush)FindResource("Primary"); }
                    b.Click += (s, e) => { _sel.Align = v; Commit(); RebuildCanvas(); BuildProps(); };
                    alignRow.Children.Add(b);
                }
                propPanel.Children.Add(alignRow);
            }

            if (_sel.Type == ElementType.Barcode)
            {
                propPanel.Children.Add(SectionTitle("条码"));
                var cbKind = new ComboBox { Margin = new Thickness(0, 0, 0, 8) };
                foreach (var k in new[] { "128", "EAN13", "39", "25" }) cbKind.Items.Add(k);
                cbKind.SelectedItem = _sel.BarcodeKind;
                cbKind.SelectionChanged += (s, e) => { _sel.BarcodeKind = cbKind.SelectedItem?.ToString() ?? "128"; Commit(); };
                propPanel.Children.Add(cbKind);
                propPanel.Children.Add(NumField("条码高（mm）", _sel.BarcodeHeight, v => { _sel.BarcodeHeight = v; Commit(); RebuildCanvas(); }));
                var chkText = new CheckBox { Content = "条码下方显示数字", IsChecked = _sel.ShowText, Margin = new Thickness(0, 6, 0, 10) };
                chkText.Checked += (s, e) => { _sel.ShowText = true; Commit(); RebuildCanvas(); };
                chkText.Unchecked += (s, e) => { _sel.ShowText = false; Commit(); RebuildCanvas(); };
                propPanel.Children.Add(chkText);
            }

            propPanel.Children.Add(SectionTitle("样式"));
            var rot = new ComboBox { Margin = new Thickness(0, 0, 0, 8) };
            foreach (var r in new[] { "0°", "90°", "180°", "270°" }) rot.Items.Add(r);
            rot.SelectedIndex = _sel.Rotation / 90;
            rot.SelectionChanged += (s, e) => { _sel.Rotation = rot.SelectedIndex * 90; Commit(); RebuildCanvas(); };
            propPanel.Children.Add(rot);

            var chkInv = new CheckBox { Content = "反白（黑底白字）", IsChecked = _sel.Inverse, Margin = new Thickness(0, 0, 0, 8) };
            chkInv.Checked += (s, e) => { _sel.Inverse = true; Commit(); RebuildCanvas(); };
            chkInv.Unchecked += (s, e) => { _sel.Inverse = false; Commit(); RebuildCanvas(); };
            propPanel.Children.Add(chkInv);

            var chkLock = new CheckBox { Content = "锁定位置（防止误拖）", IsChecked = _sel.Locked, Margin = new Thickness(0, 0, 0, 12) };
            chkLock.Checked += (s, e) => { _sel.Locked = true; Commit(); };
            chkLock.Unchecked += (s, e) => { _sel.Locked = false; Commit(); };
            propPanel.Children.Add(chkLock);

            var ops = new StackPanel { Orientation = Orientation.Horizontal };
            var bCopy = new Button { Content = "复制一份", Style = (Style)FindResource("BtnGhost"), Padding = new Thickness(10, 5, 10, 5) };
            bCopy.Click += (s, e) =>
            {
                var c = _sel.Clone(); c.Id = Guid.NewGuid().ToString("N"); c.X += 1; c.Y += 1; c.Z = NextZ();
                _tpl.Elements.Add(c); _sel = c; Commit(); RebuildCanvas(); BuildProps();
            };
            var bDel = new Button { Content = "删除", Style = (Style)FindResource("BtnGhost"), Margin = new Thickness(6, 0, 0, 0), Padding = new Thickness(10, 5, 10, 5), Foreground = new SolidColorBrush(Color.FromRgb(0xC4, 0x3A, 0x40)) };
            bDel.Click += (s, e) => DeleteSelected();
            ops.Children.Add(bCopy); ops.Children.Add(bDel);
            propPanel.Children.Add(ops);

            var tip = new TextBlock
            {
                Text = "提示：直接在标签上拖动可移动，拖 8 个白点可改尺寸；双击文字可原地改内容。",
                FontSize = 11, Foreground = (Brush)FindResource("Muted"), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 12, 0, 0)
            };
            propPanel.Children.Add(tip);
        }

        private void BuildTemplateProps()
        {
            propPanel.Children.Add(new TextBlock { Text = "模板属性", FontWeight = FontWeights.SemiBold, Margin = new Thickness(0, 0, 0, 12) });

            propPanel.Children.Add(new TextBlock { Text = "模板名称", Style = (Style)FindResource("FieldLabel") });
            var name = new TextBox { Text = _tpl.Name, Margin = new Thickness(0, 0, 0, 10) };
            name.TextChanged += (s, e) => _tpl.Name = name.Text;
            name.LostFocus += (s, e) => { Store.SaveTemplate(_tpl); ReloadTemplates(); };
            propPanel.Children.Add(name);

            propPanel.Children.Add(new TextBlock { Text = "常用规格", Style = (Style)FindResource("FieldLabel") });
            var presets = new ComboBox { Margin = new Thickness(0, 0, 0, 10) };
            var sizeList = new (string, double, double)[]
            {
                ("40 × 30 mm", 40, 30), ("50 × 30 mm", 50, 30), ("60 × 40 mm", 60, 40),
                ("70 × 40 mm", 70, 40), ("80 × 50 mm", 80, 50), ("100 × 60 mm", 100, 60), ("自定义", 0, 0)
            };
            foreach (var s in sizeList) presets.Items.Add(s.Item1);
            presets.SelectedItem = sizeList.FirstOrDefault(s => Math.Abs(s.Item2 - _tpl.WidthMm) < 0.01 && Math.Abs(s.Item3 - _tpl.HeightMm) < 0.01).Item1 ?? "自定义";
            presets.SelectionChanged += (s, e) =>
            {
                var idx = presets.SelectedIndex;
                if (idx < 0 || idx >= sizeList.Length - 1) return;
                _tpl.WidthMm = sizeList[idx].Item2;
                _tpl.HeightMm = sizeList[idx].Item3;
                Commit(); RebuildCanvas(); BuildProps();
            };
            propPanel.Children.Add(presets);

            var wh = new Grid { Margin = new Thickness(0, 0, 0, 10) };
            wh.ColumnDefinitions.Add(new ColumnDefinition());
            wh.ColumnDefinitions.Add(new ColumnDefinition());
            AddToGrid(wh, NumField("宽（mm）", _tpl.WidthMm, v => { _tpl.WidthMm = v; Commit(); RebuildCanvas(); DrawRulers(); }), 0, 0);
            AddToGrid(wh, NumField("高（mm）", _tpl.HeightMm, v => { _tpl.HeightMm = v; Commit(); RebuildCanvas(); DrawRulers(); }), 0, 1);
            propPanel.Children.Add(wh);

            propPanel.Children.Add(new TextBlock { Text = "打印机分辨率", Style = (Style)FindResource("FieldLabel") });
            var dpi = new ComboBox { Margin = new Thickness(0, 0, 0, 10) };
            dpi.Items.Add("203 dpi（8 点/mm）"); dpi.Items.Add("300 dpi（11.8 点/mm）");
            dpi.SelectedIndex = _tpl.Dpi == 300 ? 1 : 0;
            dpi.SelectionChanged += (s, e) => { _tpl.Dpi = dpi.SelectedIndex == 1 ? 300 : 203; };
            propPanel.Children.Add(dpi);

            var gg = new Grid { Margin = new Thickness(0, 0, 0, 4) };
            gg.ColumnDefinitions.Add(new ColumnDefinition());
            gg.ColumnDefinitions.Add(new ColumnDefinition());
            AddToGrid(gg, NumField("间隙（mm）", _tpl.GapMm, v => _tpl.GapMm = v), 0, 0);
            AddToGrid(gg, NumField("浓度 1-15", _tpl.Density, v => _tpl.Density = (int)v), 0, 1);
            propPanel.Children.Add(gg);

            propPanel.Children.Add(new TextBlock
            {
                Text = "左侧选一个模板开始编辑。选中元素后这里会切换成元素属性。",
                FontSize = 11, Foreground = (Brush)FindResource("Muted"), TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 12, 0, 0)
            });
        }

        private static string TypeName(ElementType t) => t switch
        {
            ElementType.Text => "文字",
            ElementType.Price => "价格",
            ElementType.Barcode => "条形码",
            ElementType.Qr => "二维码",
            ElementType.Line => "线条",
            ElementType.Rect => "方框",
            _ => "图片"
        };

        private static TextBlock SectionTitle(string text) => new()
        {
            Text = text,
            FontSize = 12,
            FontWeight = FontWeights.SemiBold,
            Foreground = new SolidColorBrush(Color.FromRgb(0x3D, 0x4E, 0x59)),
            Margin = new Thickness(0, 8, 0, 6)
        };

        private static void AddToGrid(Grid g, FrameworkElement child, int row, int col)
        {
            Grid.SetRow(child, row);
            Grid.SetColumn(child, col);
            child.Margin = new Thickness(col == 0 ? 0 : 4, 0, col == 0 ? 4 : 0, 8);
            g.Children.Add(child);
        }

        private FrameworkElement NumField(string label, double value, Action<double> apply)
        {
            var sp = new StackPanel();
            sp.Children.Add(new TextBlock { Text = label, Style = (Style)FindResource("FieldLabel") });
            var tb = new TextBox { Text = value.ToString("0.##") };
            tb.LostFocus += (s, e) =>
            {
                if (double.TryParse(tb.Text, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ||
                    double.TryParse(tb.Text, out v))
                {
                    apply(v);
                }
            };
            sp.Children.Add(tb);
            return sp;
        }
    }
}
