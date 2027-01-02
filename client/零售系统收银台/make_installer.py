"""
MiLiCashier 打包：把 dist/ 做成可直接发给客户的 ZIP 安装包。
用法： python make_installer.py [客户名] [--title "标题文字"]
产 出： 安装包/<软件名>安装包_<客户名>_v<版本>.zip
        （解包即用：MiLiCashier.exe + appsettings.json + 6 个原生 dll
         + Terms.txt（协议，可现场改）+ 三个 .bat）
★ 软件名 / 版本号取自「版本配置.ini」(app_name) 与 BuildInfo.g.cs，跟 EXE 安装包同源。
"""
import os
import re
import sys
import json
import shutil
import zipfile
import datetime

HERE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(HERE, "dist")
OUT_DIR = os.path.join(HERE, "安装包")

# 交付包必须齐的项（exe + appsettings.json）。exe 名不再写死，取「版本配置.ini」的 exe_name
REQUIRED_EXTRA = [
    "appsettings.json",
]


def w(path, text):
    with open(path, "w", encoding="utf-8-sig", newline="\r\n") as f:
        f.write(text)


def read_pack_cfg():
    """读根目录「版本配置.ini」的 version / app_name。

    ★ 以前这里的软件名、版本号是写死的（或抓 MainWindow 的标题、用当天日期），
      需求方在 ini 里改了公司名/软件名/版本，ZIP 包和里头的 .bat 却还是旧的 ——
      现在统一从 ini 取，跟 _pack.py 出 EXE 安装包走同一套配置。
    """
    cfg = {"version": datetime.datetime.now().strftime("%Y%m%d"), "app_name": "米粒掌柜收银台",
           "exe_name": "米粒掌柜收银台.exe"}
    # ⚠️ 版本号不能读 ini/version.txt —— _pack.py 打完包会把它们 +1（1.0.43→1.0.44），
    #    单独跑本脚本就会打出一个跟 exe 对不上的号。BuildInfo.g.cs 是编译前生成的，
    #    正好等于 dist 里那个 exe 的真实版本，以它为准。
    b = os.path.join(HERE, "BuildInfo.g.cs")
    if os.path.isfile(b):
        m = re.search(r'Version\s*=\s*"([^"]+)"', open(b, encoding="utf-8").read())
        if m:
            cfg["version"] = m.group(1)
    p = os.path.join(HERE, "版本配置.ini")
    if not os.path.isfile(p):
        return cfg
    for raw in open(p, encoding="utf-8-sig"):
        line = raw.strip()
        if not line or line[0] in ";#":
            continue
        if "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip().lower()
        if k == "app_name" and v.strip():
            cfg["app_name"] = v.strip()
        if k == "exe_name" and v.strip():
            cfg["exe_name"] = v.strip()
    return cfg


def main():
    args = [a for a in sys.argv[1:]]
    customer = ""
    title = ""
    pack = read_pack_cfg()
    APP = pack["app_name"]          # 「版本配置.ini」的 app_name → 包名 / .bat / 快捷方式全用它
    EXE = pack["exe_name"]          # 2026-12-26：exe 名也取配置（米粒掌柜收银台.exe），不再写死
    if "--title" in args:
        i = args.index("--title")
        title = args[i + 1].strip()
        del args[i:i + 2]
    if args:
        customer = args[0].strip()

    # ---- 1. 检查 dist ----
    if not os.path.isdir(DIST):
        print("[X] 找不到 dist/ —— 先双击 publish.bat 生成")
        return 1
    need = [EXE] + REQUIRED_EXTRA
    missing = [f for f in need if not os.path.isfile(os.path.join(DIST, f))]
    if missing:
        print("[X] dist 不完整，缺：%s" % "、".join(missing))
        print("    请先跑 _pack.py（或 publish.bat）重新发布")
        return 1
    print("[OK] dist 完整（%s）" % EXE)

    # ---- 2. 读配置，生成「本机配置信息.txt」方便装机核对 ----
    cfg_p = os.path.join(DIST, "appsettings.json")
    cfg = json.load(open(cfg_p, encoding="utf-8-sig"))
    info_lines = [
        APP + " · 本机配置（装机时核对用）",
        "生成时间：%s" % datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
        "",
        "【支付通道】%s" % ("★ 模拟模式（不真实扣款，仅演示）" if cfg.get("UseMock") else "真实通道（会真实扣款）"),
        "  巨彩付商户号：%s" % cfg.get("JuCaiFu", {}).get("MchNo", ""),
        "  巨彩付网关　：%s" % cfg.get("JuCaiFu", {}).get("Gateway", ""),
        "",
        "【会员数据源】%s" % cfg.get("MemberSource", ""),
        "  官网后台　：%s" % cfg.get("Backend", {}).get("Url", ""),
        "",
        "【本机数据位置】（不随程序目录走，覆盖程序不会丢数据）",
        "  %%LOCALAPPDATA%%\\MiLiCashier\\mili_cashier.db        会员/收款记录",
        "  %%LOCALAPPDATA%%\\MiLiCashier\\ui_settings.json      常用设置",
        "  %%LOCALAPPDATA%%\\MiLiCashier\\products.cache.json   商品档案缓存",
        "  %%LOCALAPPDATA%%\\MiLiCashier\\crash.log             崩溃日志（出问题时发给我）",
    ]
    if cfg.get("UseMock"):
        info_lines += ["", "⚠ 当前是模拟模式，正式收款前请把 UseMock 改成 false，",
                       "   并填入客户自己的巨彩付商户号/密钥（或从后台「收银设置」同步）。"]
    w(os.path.join(DIST, "本机配置信息.txt"), "\n".join(info_lines))
    print("[OK] 已生成 本机配置信息.txt")

    # ---- 3. 生成客户用的两个批处理（软件名取「版本配置.ini」的 app_name） ----
    w(os.path.join(DIST, "① 启动收银台.bat"), """@echo off
rem 双击即可启动%s
cd /d "%%~dp0"
start "" "%s"
exit
""" % (APP, EXE))

    w(os.path.join(DIST, "② 复制到桌面快捷方式.bat"), """@echo off
chcp 65001 >nul
rem 在桌面建一个「%s」快捷方式，指向本文件夹里的 exe
set "EXE=%%~dp0%s"
powershell -NoProfile -Command ^
  "$s=(New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Desktop')+'\\%s.lnk');" ^
  "$s.TargetPath='%%EXE%%';" ^
  "$s.WorkingDirectory='%%~dp0';" ^
  "$s.IconLocation='%%EXE%%',0';" ^
  "$s.Save()"
echo.
echo  已在桌面创建「%s」快捷方式。
echo.
pause
""" % (APP, EXE, APP, APP))
    print("[OK] 已生成 ① 启动收银台.bat / ② 复制到桌面快捷方式.bat")

    # ---- 4. 版本号：取 BuildInfo.g.cs（= 实际编译进 exe 的那个版本），不再用当天日期 ----
    ver = pack["version"]
    print("[INFO] 软件名：%s　版本：%s" % (APP, ver))

    # ---- 5. 打 ZIP（dist 下所有文件，含协议 Terms.txt 与两个 .bat） ----
    os.makedirs(OUT_DIR, exist_ok=True)
    tag = ("_" + customer) if customer else ""
    zip_name = "%s安装包%s_v%s.zip" % (APP, tag, ver)
    zip_path = os.path.join(OUT_DIR, zip_name)

    n = 0
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as z:
        for fn in sorted(os.listdir(DIST)):
            full = os.path.join(DIST, fn)
            if os.path.isfile(full):
                z.write(full, fn)
                n += 1
    size_mb = os.path.getsize(zip_path) / 1024.0 / 1024.0
    print("[OK] 安装包：%s（%d 个文件，%.1f MB）" % (zip_path, n, size_mb))
    print()
    print("交付方式：把 %s 发给客户 → 解压到任意目录（如 D:\\米粒收银台）→ 双击「① 启动收银台.bat」")
    return 0


if __name__ == "__main__":
    sys.exit(main())
