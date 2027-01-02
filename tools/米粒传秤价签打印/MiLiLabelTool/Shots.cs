using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace MiLiLabelTool
{
    /// <summary>离屏截图：MiLiLabelTool.exe --shot 目录 [调价单号] [scale|label]</summary>
    public static class Shots
    {
        public static void Run(string dir, string doc = "", string mode = "scale")
        {
            Directory.CreateDirectory(dir);
            var w = new MainWindow
            {
                Width = 1440,
                Height = 900,
                WindowStartupLocation = WindowStartupLocation.Manual,
                Left = 40,
                Top = 40,
                ShowInTaskbar = false
            };
            w.Show();
            Pump();
            w.UpdateLayout();
            Pump();

            Shot(w, Path.Combine(dir, "01-价签打印.png"));
            w.ShotSwitch("designer"); Pump(); Shot(w, Path.Combine(dir, "02-模板设计器.png"));
            w.ShotSwitch("designer2"); Pump(); Shot(w, Path.Combine(dir, "03-模板设计器-属性.png"));
            w.ShotSwitch("scale"); Pump(); Shot(w, Path.Combine(dir, "04-传秤下发.png"));
            w.ShotSwitch("scale2"); Pump(); Shot(w, Path.Combine(dir, "05-传秤列表-三价.png"));
            w.ShotSwitch("device"); Pump(); Shot(w, Path.Combine(dir, "06-电子秤管理.png"));
            w.ShotSwitch("log"); Pump(); Shot(w, Path.Combine(dir, "07-任务日志.png"));
            w.ShotSwitch("setting"); Pump(); Shot(w, Path.Combine(dir, "08-系统设置.png"));

            if (!string.IsNullOrWhiteSpace(doc))
            {
                var isLabel = string.Equals(mode, "label", StringComparison.OrdinalIgnoreCase);
                w.ShotSwitch(isLabel ? "label" : "scale");
                Pump();
                var t = isLabel ? w.ImportLabelForShot(doc) : w.ImportDocForShot(doc);
                WaitOrThrow(t);
                Pump();
                Shot(w, Path.Combine(dir, isLabel ? "09-价签-引用调价单.png" : "09-传秤-引用调价单.png"));
            }

            w.Close();
        }

        private static void WaitOrThrow(Task t)
        {
            var deadline = DateTime.Now.AddSeconds(30);
            while (!t.IsCompleted && DateTime.Now < deadline) Pump();
            if (t.IsFaulted && t.Exception != null) throw t.Exception;
            if (!t.IsCompleted) throw new TimeoutException("取数超时（后台没连上？）");
        }

        private static void Pump()
        {
            var frame = new DispatcherFrame();
            Dispatcher.CurrentDispatcher.BeginInvoke(DispatcherPriority.ContextIdle, new Action(() => frame.Continue = false));
            Dispatcher.PushFrame(frame);
        }

        private static void Shot(Window w, string path)
        {
            var visual = (Visual)w.Content;
            double wd = w.ActualWidth > 0 ? w.ActualWidth : w.Width;
            double ht = w.ActualHeight > 0 ? w.ActualHeight : w.Height;
            var rtb = new RenderTargetBitmap((int)wd, (int)ht, 96, 96, PixelFormats.Pbgra32);
            rtb.Render(visual);
            var enc = new PngBitmapEncoder();
            enc.Frames.Add(BitmapFrame.Create(rtb));
            using var fs = File.Create(path);
            enc.Save(fs);
        }
    }
}
