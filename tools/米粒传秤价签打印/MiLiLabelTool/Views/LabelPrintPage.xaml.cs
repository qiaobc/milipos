using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using MiLiLabelTool.Models;
using MiLiLabelTool.Services;

namespace MiLiLabelTool.Views
{
    public partial class LabelPrintPage : UserControl, IRefreshable
    {
        private const double Zoom = 1.6;
        private List<LabelData> _all = new();
        private List<LabelData> _view = new();
        private List<LabelTemplate> _templates = new();
        private LabelData? _current;
        private bool _suspend;

        public LabelPrintPage()
        {
            InitializeComponent();
            Loaded += (_, _) => Refresh();
        }

        public void Refresh()
        {
            _suspend = true;
            _all = Store.LoadProducts();
            _templates = Store.LoadTemplates();

            var keepTpl = (cbTemplate.SelectedItem as TplItem)?.Tpl.Id;
            cbTemplate.ItemsSource = _templates.Select(t => new TplItem(t)).ToList();
            cbTemplate.DisplayMemberPath = "Name";
            var pick = _templates.FirstOrDefault(t => t.Id == keepTpl) ?? _templates.FirstOrDefault();
            if (pick != null) cbTemplate.SelectedItem = cbTemplate.Items.Cast<TplItem>().FirstOrDefault(x => x.Tpl.Id == pick.Id);

            var keepTarget = cbTarget.SelectedItem?.ToString();
            cbTarget.ItemsSource = PrintService.TargetList();
            if (keepTarget != null && cbTarget.Items.Contains(keepTarget)) cbTarget.SelectedItem = keepTarget;
            else if (cbTarget.Items.Count > 0) cbTarget.SelectedIndex = 0;

            ApplyFilter();
            _suspend = false;
            BuildPreview();
            txtCount.Text = $"共 {_all.Count} 款商品，当前显示 {_view.Count} 款";
        }

        /// <summary>
        /// 后台「价签」按钮唤起：列表只留这张调价单的商品，默认全选，直接能打。
        /// 调价单里没有的档案字段（规格/产地/按斤价）用本机缓存补。
        /// </summary>
        public void ShowDocItems(List<LabelData> items, string docNo)
        {
            if (items == null) return;
            _suspend = true;
            var cache = Store.LoadProducts()
                .Where(x => !string.IsNullOrWhiteSpace(x.条码))
                .GroupBy(x => x.条码)
                .ToDictionary(g => g.Key, g => g.First());
            var merged = new List<LabelData>();
            foreach (var it in items)
            {
                if (cache.TryGetValue(it.条码, out var local))
                {
                    if (string.IsNullOrWhiteSpace(it.规格)) it.规格 = local.规格;
                    if (string.IsNullOrWhiteSpace(it.产地)) it.产地 = local.产地;
                    if (string.IsNullOrWhiteSpace(it.按斤价)) it.按斤价 = local.按斤价;
                    if (string.IsNullOrWhiteSpace(it.门店)) it.门店 = local.门店;
                }
                merged.Add(it);
            }
            _all = merged;
            txtSearch.Text = "";
            _view = _all.ToList();
            gridProducts.ItemsSource = _view;
            gridProducts.SelectAll();
            _current = _view.FirstOrDefault();
            _suspend = false;
            BuildPreview();
            txtCount.Text = $"调价单 {docNo}：{_view.Count} 款商品，已全选";
        }

        private void ApplyFilter()
        {
            var q = (txtSearch.Text ?? "").Trim();
            _view = string.IsNullOrEmpty(q)
                ? _all.ToList()
                : _all.Where(p => p.商品名称.Contains(q) || p.条码.Contains(q) || p.货号.Contains(q)).ToList();
            gridProducts.ItemsSource = _view;
            if (_view.Count > 0 && gridProducts.SelectedItems.Count == 0)
            {
                gridProducts.SelectedIndex = 0;
                _current = _view[0];
            }
            txtCount.Text = $"共 {_all.Count} 款商品，当前显示 {_view.Count} 款";
        }

        private LabelTemplate? CurrentTemplate => (cbTemplate.SelectedItem as TplItem)?.Tpl;

        private void BuildPreview()
        {
            preview.Children.Clear();
            var tpl = CurrentTemplate;
            if (tpl == null) return;
            var data = _current ?? (_view.FirstOrDefault()) ?? new LabelData();
            preview.Width = Render.Mm(tpl.WidthMm) * Zoom;
            preview.Height = Render.Mm(tpl.HeightMm) * Zoom;
            preview.LayoutTransform = new System.Windows.Media.ScaleTransform(Zoom, Zoom);
            foreach (var el in tpl.Elements.OrderBy(x => x.Z))
            {
                var v = Render.BuildElementVisual(el, data, false);
                Canvas.SetLeft(v, Render.Mm(el.X));
                Canvas.SetTop(v, Render.Mm(el.Y));
                preview.Children.Add(v);
            }
            txtPreviewInfo.Text = $"{data.商品名称} · {tpl.Name} · {tpl.WidthMm:0.#}×{tpl.HeightMm:0.#}mm";
            var u = string.IsNullOrWhiteSpace(data.单位) ? "" : " 元/" + data.单位;
            txtPriceRetail.Text = "零售价 " + (string.IsNullOrWhiteSpace(data.零售价) ? "-" : data.零售价) + u;
            txtPriceMember.Text = "会员价 " + (string.IsNullOrWhiteSpace(data.会员价) || data.会员价 == "0.00" ? "-" : data.会员价) + u;
            txtPriceJin.Text = "按斤价 " + (string.IsNullOrWhiteSpace(data.按斤价) ? "-" : data.按斤价) + (string.IsNullOrWhiteSpace(data.按斤价) ? "" : " 元/500g");
        }

        private void txtSearch_TextChanged(object sender, TextChangedEventArgs e)
        {
            if (_suspend) return;
            ApplyFilter();
            BuildPreview();
        }

        private void btnSelectAll_Click(object sender, RoutedEventArgs e)
        {
            gridProducts.SelectAll();
            BuildPreview();
        }

        private void gridProducts_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            _current = gridProducts.SelectedItem as LabelData ?? _view.FirstOrDefault();
            BuildPreview();
        }

        private void cbTemplate_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_suspend) return;
            BuildPreview();
        }

        private void btnEditTemplate_Click(object sender, RoutedEventArgs e)
        {
            var tpl = CurrentTemplate;
            if (tpl == null) return;
            MainWindow.Instance?.OpenDesigner(tpl.Id);
        }

        private async void btnPrintSelected_Click(object sender, RoutedEventArgs e)
        {
            var rows = gridProducts.SelectedItems.Cast<LabelData>().ToList();
            if (rows.Count == 0) { MessageBox.Show("先选中要打印的商品"); return; }
            await DoPrint(rows, "选中商品");
        }

        private async void btnPrintAll_Click(object sender, RoutedEventArgs e)
        {
            if (_view.Count == 0) { MessageBox.Show("当前没有商品"); return; }
            await DoPrint(_view.ToList(), "全部筛选结果");
        }

        private async System.Threading.Tasks.Task DoPrint(List<LabelData> rows, string src)
        {
            var tpl = CurrentTemplate;
            if (tpl == null) { MessageBox.Show("请选择价签模板"); return; }
            if (cbTarget.SelectedItem == null) { MessageBox.Show("请选择输出设备"); return; }
            int copies = int.TryParse(txtCopies.Text, out var c) ? Math.Max(1, Math.Min(99, c)) : 1;

            var all = new List<LabelData>();
            foreach (var r in rows)
                for (int i = 0; i < copies; i++) all.Add(r);

            var tspl = Render.BuildTspl(tpl, all);
            var bytes = Render.Gb.GetBytes(tspl);
            var target = cbTarget.SelectedItem.ToString()!;
            var (ok, msg) = await PrintService.PrintBytesAsync(target, bytes, all.Count);
            Store.AddTask("价签打印", src, target, all.Count, ok ? all.Count : 0, ok ? 0 : all.Count, msg);
            if (!ok) MessageBox.Show(msg, "打印失败", MessageBoxButton.OK, MessageBoxImage.Warning);
            else
            {
                MainWindow.Instance?.Status($"价签已发送：{all.Count} 张 → {target}");
                MessageBox.Show($"已发送 {all.Count} 张价签\n{msg}", "打印", MessageBoxButton.OK, MessageBoxImage.Information);
            }
        }

        private class TplItem
        {
            public TplItem(LabelTemplate t) { Tpl = t; }
            public LabelTemplate Tpl { get; }
            public string Name => $"{Tpl.Name}（{Tpl.WidthMm:0.#}×{Tpl.HeightMm:0.#}mm）";
            public override string ToString() => Name;
        }
    }
}

