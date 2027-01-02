using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using MiLiLabelTool.Models;
using MiLiLabelTool.Services;
using Microsoft.Win32;

namespace MiLiLabelTool.Views
{
    public partial class PreviewWindow : Window
    {
        private readonly LabelTemplate _tpl;
        private readonly LabelData _data;
        private const double Zoom = 2.1;

        public PreviewWindow(LabelTemplate tpl, LabelData data)
        {
            InitializeComponent();
            _tpl = tpl;
            _data = data;
            txtTitle.Text = tpl.Name;
            txtSub.Text = $"{tpl.WidthMm:0.#} × {tpl.HeightMm:0.#} mm · {tpl.Dpi} dpi · {tpl.Elements.Count} 个元素";
            BuildPreview();
            LoadTargets();
        }

        private void BuildPreview()
        {
            preview.Children.Clear();
            preview.Width = Render.Mm(_tpl.WidthMm) * Zoom;
            preview.Height = Render.Mm(_tpl.HeightMm) * Zoom;
            var scale = new ScaleTransform(Zoom, Zoom);
            preview.LayoutTransform = scale;

            foreach (var el in _tpl.Elements.OrderBy(x => x.Z))
            {
                var v = Render.BuildElementVisual(el, _data, false);
                Canvas.SetLeft(v, Render.Mm(el.X));
                Canvas.SetTop(v, Render.Mm(el.Y));
                preview.Children.Add(v);
            }
        }

        private void LoadTargets()
        {
            foreach (var p in PrintService.InstalledPrinters()) cbTarget.Items.Add("本机打印机：" + p);
            cbTarget.Items.Add("网口直发 192.168.1.88:9100");
            var saved = Store.Get("label_printer", "");
            if (!string.IsNullOrEmpty(saved) && !cbTarget.Items.Contains(saved)) cbTarget.Items.Add(saved);
            if (!string.IsNullOrEmpty(saved)) cbTarget.SelectedItem = saved;
            else if (cbTarget.Items.Count > 0) cbTarget.SelectedIndex = 0;
        }

        private byte[] BuildBytes(int copies)
        {
            var rows = Enumerable.Repeat(_data, Math.Max(1, copies));
            var tspl = Render.BuildTspl(_tpl, rows);
            return Render.Gb.GetBytes(tspl);
        }

        private async void btnPrint_Click(object sender, RoutedEventArgs e)
        {
            if (cbTarget.SelectedItem == null) { MessageBox.Show("请选择输出设备"); return; }
            int copies = int.TryParse(txtCopies.Text, out var c) ? Math.Max(1, Math.Min(500, c)) : 1;
            var target = cbTarget.SelectedItem.ToString()!;
            var bytes = BuildBytes(copies);

            if (target.StartsWith("本机打印机："))
            {
                var name = target.Substring("本机打印机：".Length);
                var (ok, msg) = PrintService.PrintRaw(name, bytes);
                Store.AddTask("价签打印", _data.货号 + " " + _data.商品名称, name, copies, ok ? copies : 0, ok ? 0 : copies, msg);
                if (!ok) MessageBox.Show(msg, "打印失败", MessageBoxButton.OK, MessageBoxImage.Warning);
                else MainWindow.Instance?.Status(msg);
                return;
            }
            if (target.StartsWith("网口直发"))
            {
                var hp = target.Substring("网口直发".Length).Trim();
                var parts = hp.Split(':');
                var ip = parts[0];
                int port = parts.Length > 1 && int.TryParse(parts[1], out var p) ? p : 9100;
                var (ok, msg) = await PrintService.SendTcpAsync(ip, port, bytes);
                Store.AddTask("价签打印", _data.货号 + " " + _data.商品名称, $"{ip}:{port}", copies, ok ? copies : 0, ok ? 0 : copies, msg);
                if (!ok) MessageBox.Show(msg, "发送失败", MessageBoxButton.OK, MessageBoxImage.Warning);
                else MainWindow.Instance?.Status(msg);
                return;
            }
            MessageBox.Show("未知的输出目标");
        }

        private void btnExport_Click(object sender, RoutedEventArgs e)
        {
            var dlg = new SaveFileDialog
            {
                Filter = "标签指令文件 (*.prn)|*.prn|文本文件 (*.txt)|*.txt",
                FileName = _tpl.Name + ".prn"
            };
            if (dlg.ShowDialog() == true)
            {
                File.WriteAllBytes(dlg.FileName, BuildBytes(1));
                MainWindow.Instance?.Status("已导出：" + dlg.FileName);
            }
        }

        private void btnClose_Click(object sender, RoutedEventArgs e) => Close();
    }
}
