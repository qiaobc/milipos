#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
米粒收银台一键打包发布
=====================
做四件事：
  1) 读「版本配置.ini」→ 生成 BuildInfo.g.cs（版本号/公司/版权等编译期常量）
                        → 生成 _innosetup/build_defines.iss（安装脚本的宏）
  2) dotnet publish（先清 publish 目录 —— 增量发布会掉 dll，必须清）
  3) 整包同步 dist/ 并校验 8 个文件齐全（exe + appsettings + 6 原生 dll）
  4) 按需出包：EXE 安装包（Inno Setup，含许可协议页）/ ZIP 绿色包

★ 版本号 / 软件名称 / 公司全称 / 网址 / 版权 —— 全都在「版本配置.ini」里，
  这个脚本负责把它们同步到 C# 源码、安装脚本、exe 属性，你只改那一个文件。
  打包成功后 ini 里的版本号自动 +1（1.0.05 → 1.0.06），下次打包直接用新号。
  也可 --ver 1.0.08 手动指定（临时打一个测试号，不改 ini）。

每次打包把「改了哪里」追加进 安装包/升级说明.md，并在安装包目录生成
一份「本次升级说明_<版本>.txt」，方便贴到后台「系统设置 → 升级发布」。

用法（平时双击 打包发布.bat 就行，不用记参数）：
  python _pack.py                 交互菜单（1=ZIP / 2=EXE / 3=两个都要）
  python _pack.py --exe           直接出 EXE 安装包
  python _pack.py --zip           直接出 ZIP 绿色包
  python _pack.py --all           两个都出
  python _pack.py --ver 1.0.08 --notes "修复了某某问题"   指定版本 + 升级说明
"""

import argparse
import os
import re
import shutil
import subprocess
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
DIST = os.path.join(BASE, 'dist')
OUT_DIR = os.path.join(BASE, '安装包')
PUB_DIR = os.path.join(BASE, 'bin', 'Release', 'net8.0-windows', 'win-x64', 'publish')
ISCC_CANDIDATES = [
    os.path.join(BASE, '_innosetup', 'InnoSetup6', 'ISCC.exe'),
    os.path.join(BASE, '..', '..', '升级包', '_tools', 'innosetup_673', 'tools', 'ISCC.exe'),
    r'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
    r'C:\Program Files\Inno Setup 6\ISCC.exe',
]
ISCC = next((p for p in ISCC_CANDIDATES if os.path.isfile(p)), ISCC_CANDIDATES[0])
ISS = os.path.join(BASE, '_innosetup', 'MiLiCashier.iss')
if not os.path.isfile(ISS):
    # 每次发版把上一版的 iss 复制成「米粒掌柜收银台_<版本>.iss」，这里取版本号最大的那个。
    # ⚠️ 先找新前缀，找不到才退回老前缀「米粒收银台_」——不能混在一起排，
    #    按字符序「米粒收银台_…」反而排在「米粒掌柜收银台_…」后面，会挑错脚本。
    _dir = os.path.join(BASE, '_innosetup')
    _all = [f for f in os.listdir(_dir) if f.endswith('.iss')]
    _cand = sorted([f for f in _all if f.startswith('米粒掌柜收银台_')])
    if not _cand:
        _cand = sorted([f for f in _all if f.startswith('米粒收银台_')])
    if _cand:
        ISS = os.path.join(_dir, _cand[-1])
ISS_DEFINES = os.path.join(BASE, '_innosetup', 'build_defines.iss')
MAKE_ZIP = os.path.join(BASE, 'make_installer.py')
# 协议正文模板（唯一源）。打包时把 {APP}/{VER}/{DATE}/{PUBLISHER} 渲染成真实值，
# 生成：① 安装向导的 License.txt  ② 随程序释放的 dist/Terms.txt（装完可现场改）
TERMS_TPL = os.path.join(BASE, 'Assets', 'Terms.txt')
LICENSE_TXT = os.path.join(BASE, '_innosetup', 'License.txt')

# ★ 唯一需要手工维护的配置文件
CFG_FILE = os.path.join(BASE, '版本配置.ini')
# 生成物（勿手改）
BUILDINFO_CS = os.path.join(BASE, 'BuildInfo.g.cs')
# version.txt 保留成 ini 的镜像，方便用记事本/其它工具一眼看到当前版本
VER_FILE = os.path.join(BASE, 'version.txt')
NOTES_MD = os.path.join(OUT_DIR, '升级说明.md')

DOTNET_CANDIDATES = [r'C:\Users\qjr\dotnet\dotnet.exe', r'C:\Users\Linyi2023\.dotnet\dotnet.exe', 'dotnet']

# dist 里必须齐全的文件，少一个客户端就会启动崩
# v1.0.09 起改为「单文件自包含」发布：原生库（含 WebView2Loader）已嵌进 exe，
# 发布目录只剩 exe + appsettings.json 两项（见 csproj 的 IncludeNativeLibrariesForSelfExtract）。
# 2026-12-26：exe 名改成「米粒掌柜收银台.exe」，这里不再写死 —— 一律取 版本配置.ini 的
#   exe_name（见 required_dist()），免得再出现「改了名但校验还在找旧名」的打不出包。
def required_dist(cfg):
    return [cfg['exe_name'], 'appsettings.json']


# 版本配置.ini 里认识的所有键，缺项用这些默认值兜底（不至于因为少写一行就崩）
CFG_DEFAULTS = {
    'version':       '1.0.01',
    'app_name':      '米粒掌柜收银台',
    'exe_name':      '米粒掌柜收银台.exe',
    'publisher':     '临沂米粒网络科技有限公司',
    'publisher_url': '',
    'support_url':   '',
    'updates_url':   '',
    'contact':       '',
    'copyright':     '© 2026 临沂米粒网络科技有限公司 版权所有',
    'folder_name':   '米粒掌柜收银台',
    'show_license':  '1',
    'client_tag':    'cashier',
    'product_code':  'MiLiCashier',
    'build_no':      '',
}


def out(msg=''):
    print(msg, flush=True)


def banner(text):
    out()
    out('=' * 52)
    out(' ' + text)
    out('=' * 52)


def find_dotnet():
    for c in DOTNET_CANDIDATES:
        if os.path.isabs(c):
            if os.path.isfile(c):
                return c
        elif shutil.which(c):
            return c
    return None


# ============================================================================
#  读 / 写「版本配置.ini」
# ============================================================================

def read_cfg():
    """读 版本配置.ini。utf-8-sig：记事本存成「带 BOM 的 UTF-8」也不会读歪。

    格式：每行「键 = 值」；`;` 或 `#` 开头的行是注释；不认的键忽略。
    ⚠️ 故意不剥「行内注释」—— 值里可能带 ; 或 #（网址、版权都可能），
       剥错了比多写一行注释危险得多。
    """
    cfg = dict(CFG_DEFAULTS)
    if not os.path.isfile(CFG_FILE):
        out('[!] 没找到 版本配置.ini，用内置默认值。（想改版本/公司信息请把这个文件放回来）')
        return cfg

    for raw in open(CFG_FILE, encoding='utf-8-sig'):
        line = raw.strip()
        if not line or line[0] in ';#':
            continue
        if '=' not in line:
            continue
        k, v = line.split('=', 1)
        k = k.strip().lower()
        if k in CFG_DEFAULTS:
            cfg[k] = v.strip()
    return cfg


def write_cfg_version(newver):
    """把 版本配置.ini 里的 version 值改成 newver（注释和其它行原样保留）。"""
    if not os.path.isfile(CFG_FILE):
        return
    lines = open(CFG_FILE, encoding='utf-8-sig').read().splitlines()
    hit = False
    res = []
    for ln in lines:
        if (not hit) and re.match(r'^\s*version\s*=', ln, re.I):
            res.append('version = ' + newver)
            hit = True
        else:
            res.append(ln)
    if not hit:
        res.insert(0, 'version = ' + newver)
    with open(CFG_FILE, 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(res) + '\n')


def write_version_txt(v):
    with open(VER_FILE, 'w', encoding='utf-8') as f:
        f.write(v + '\n')


# ============================================================================
#  生成物 3：协议正文（Assets/Terms.txt → License.txt / dist/Terms.txt）
# ============================================================================

def render_terms(cfg, date_text=None):
    """把协议模板里的占位符替换成真实值。

    ★ 为什么有这一步：以前协议正文里写死了「聚财收银台 / v1.0.1 / 米粒网络有限公司」，
      改「版本配置.ini」只改了 exe 属性和安装包名，协议里还是老公司老版本 ——
      客户点开《使用协议》看到的和「程序和功能」里的对不上。
      现在模板里只写 {APP}/{VER}/{DATE}/{PUBLISHER}，打包时统一渲染。
    """
    if not os.path.isfile(TERMS_TPL):
        out('[!] 没找到协议模板 %s（跳过协议渲染）' % TERMS_TPL)
        return ''
    import datetime
    if not date_text:
        d = datetime.date.today()
        date_text = '%04d年%02d月%02d日' % (d.year, d.month, d.day)
    txt = open(TERMS_TPL, encoding='utf-8-sig').read()
    for k, v in (('{APP}', cfg['app_name'] or '收银台'),
                 ('{VER}', cfg['version']),
                 ('{PUBLISHER}', cfg['publisher'] or '本公司'),
                 ('{DATE}', date_text)):
        txt = txt.replace(k, v)
    return txt


def write_license(cfg):
    """渲染安装向导的许可协议页（_innosetup/License.txt）。"""
    txt = render_terms(cfg)
    if not txt:
        return
    with open(LICENSE_TXT, 'w', encoding='utf-8-sig', newline='\r\n') as f:
        f.write(txt)
    out('[OK] 已按版本配置渲染协议正文 → _innosetup/License.txt（%s / v%s）'
        % (cfg['publisher'], cfg['version']))


def write_dist_terms(cfg):
    """把渲染好的协议放进 dist/，随安装包释放到程序目录。

    程序里 TermsDialog 读的是「程序目录的 Terms.txt」，装完之后直接用记事本改这份
    文件就能改协议（重启生效），不用重新打包 —— 客户有自己的条款要加时全靠它。
    """
    txt = render_terms(cfg)
    if not txt:
        return False
    if not os.path.isdir(DIST):
        return False
    p = os.path.join(DIST, 'Terms.txt')
    with open(p, 'w', encoding='utf-8-sig', newline='\r\n') as f:
        f.write(txt)
    out('[OK] dist/Terms.txt 已写入（装完可直接改，重启生效）')
    return True


def bump_version(v):
    """1.7.2 -> 1.7.3（三位 SemVer，末段 +1，不补零；旧的 1.0.05 写法也能吃）。"""
    parts = v.split('.')
    if len(parts) < 2:
        return v + '.1'
    try:
        parts[-1] = str(int(parts[-1]) + 1)
    except ValueError:
        parts[-1] = '1'
    return '.'.join(parts)


def ver4(v):
    """1.0.05 -> 1.0.5.0（AssemblyVersion / FileVersion 要四段数字）。"""
    p = []
    for x in str(v).split('.'):
        try:
            p.append(str(int(x)))
        except ValueError:
            p.append('0')
    while len(p) < 4:
        p.append('0')
    return '.'.join(p[:4])


def cs_str(s):
    """转成 C# 字面量（转义反斜杠和引号，中文不加转义）。"""
    return '"' + str(s).replace('\\', '\\\\').replace('"', '\\"') + '"'


# ============================================================================
#  生成物 1：BuildInfo.g.cs
# ============================================================================

def resolve_build_no(cfg):
    """构建号（YYYYMMDD.N，当天第 N 次发布）。
    取值顺序：版本配置.ini 的 build_no → 上次 BuildInfo.g.cs 里的值 → 今天的 .1
    """
    v = (cfg.get('build_no') or '').strip()
    if v:
        return v
    if os.path.isfile(BUILDINFO_CS):
        try:
            m = re.search(r'BuildNo\s*=\s*"([^"]+)"', open(BUILDINFO_CS, encoding='utf-8-sig').read())
            if m and m.group(1).strip():
                return m.group(1).strip()
        except Exception:
            pass
    return datetime.datetime.now().strftime('%Y%m%d') + '.1'


def write_buildinfo(cfg):
    tpl = '''// ============================================================================
//  ⚠️ 本文件由 _pack.py 自动生成，请勿手改！
//
//  要改版本号 / 软件名称 / 公司 / 版权 —— 改根目录的「版本配置.ini」，
//  然后双击「生成安装包.bat」或「打包发布.bat」，这里会自动重写。
// ============================================================================

namespace MiLiCashier;

/// <summary>编译期常量：版本号、名称、公司、版权等（来源：版本配置.ini）</summary>
public static class BuildInfo
{
    /// <summary>客户端版本号，随登录/订单上报给后台。等于安装包文件名里的那个号。</summary>
    public const string Version = %(version)s;

    /// <summary>构建号（YYYYMMDD.N，当天第 N 次发布），登录页底栏展示用。</summary>
    public const string BuildNo = %(build_no)s;

    /// <summary>软件全名（安装向导 / 开始菜单 / 关于本机显示）。</summary>
    public const string AppName = %(app_name)s;

    /// <summary>主程序文件名。</summary>
    public const string ExeName = %(exe_name)s;

    /// <summary>公司全称（「程序和功能」发布者 / exe 属性里的公司）。</summary>
    public const string Publisher = %(publisher)s;

    /// <summary>公司官网 / 软件主页。</summary>
    public const string PublisherUrl = %(publisher_url)s;

    /// <summary>技术支持 / 帮助网址。</summary>
    public const string SupportUrl = %(support_url)s;

    /// <summary>版本更新说明网址。</summary>
    public const string UpdatesUrl = %(updates_url)s;

    /// <summary>联系电话 / 联系邮箱。</summary>
    public const string Contact = %(contact)s;

    /// <summary>版权行。</summary>
    public const string Copyright = %(copyright)s;

    /// <summary>客户端标识（上报后台用）。</summary>
    public const string ClientTag = %(client_tag)s;

    /// <summary>产品代号。</summary>
    public const string ProductCode = %(product_code)s;

    /// <summary>公司 + 官网一行（「关于本机」展示用）。</summary>
    public static string PublisherLine =>
        PublisherUrl.Length > 0 ? Publisher + "　" + PublisherUrl : Publisher;
}
'''
    data = {
        'version': cs_str(cfg['version']),
        'build_no': cs_str(resolve_build_no(cfg)),
        'app_name': cs_str(cfg['app_name']),
        'exe_name': cs_str(cfg['exe_name']),
        'publisher': cs_str(cfg['publisher']),
        'publisher_url': cs_str(cfg['publisher_url']),
        'support_url': cs_str(cfg['support_url']),
        'updates_url': cs_str(cfg['updates_url']),
        'contact': cs_str(cfg['contact']),
        'copyright': cs_str(cfg['copyright']),
        'client_tag': cs_str(cfg['client_tag']),
        'product_code': cs_str(cfg['product_code']),
    }
    with open(BUILDINFO_CS, 'w', encoding='utf-8', newline='\r\n') as f:
        f.write(tpl % data)
    out('[OK] 已生成 BuildInfo.g.cs（版本 %s / %s）' % (cfg['version'], cfg['app_name']))


# ============================================================================
#  生成物 2：_innosetup/build_defines.iss
# ============================================================================

def write_iss_defines(cfg):
    """
    为什么不直接在 ISCC 命令行用 /D 传：公司名、版权里带空格，
    走命令行要层层加引号，中文 + 空格最容易在某个环节被拆开。
    写成 include 文件则完全绕开命令行解析，还能让你直接看到实际值。
    """
    def esc(s):
        return str(s).replace('"', '')

    lines = [
        '; ============================================================================',
        ';  ⚠️ 本文件由 _pack.py 从 ../版本配置.ini 自动生成，请勿手改！',
        ';  要改这些值 —— 改「版本配置.ini」，再双击「生成安装包.bat」。',
        '; ============================================================================',
        '',
        '#define MyAppVersion "%s"' % esc(cfg['version']),
        '#define MyAppName "%s"' % esc(cfg['app_name']),
        '#define MyAppFolder "%s"' % esc(cfg['folder_name'] or cfg['app_name']),
        '#define MyAppExeName "%s"' % esc(cfg['exe_name']),
        '#define MyAppPublisher "%s"' % esc(cfg['publisher']),
        '#define MyAppPublisherUrl "%s"' % esc(cfg['publisher_url']),
        '#define MyAppSupportUrl "%s"' % esc(cfg['support_url']),
        '#define MyAppUpdatesUrl "%s"' % esc(cfg['updates_url']),
        '#define MyAppContact "%s"' % esc(cfg['contact']),
        '#define MyAppCopyright "%s"' % esc(cfg['copyright']),
        '#define MyShowLicense %s' % ('1' if str(cfg['show_license']).strip() == '1' else '0'),
        '',
    ]
    with open(ISS_DEFINES, 'w', encoding='utf-8', newline='\r\n') as f:
        f.write('\n'.join(lines))
    out('[OK] 已生成 _innosetup/build_defines.iss')

    # 安装脚本（_innosetup/米粒收银台_x.y.z.iss）里还有几处写死的版本号，
    # 从 1.7.3 起由脚本统一改写，否则会出现「打出来的安装包还叫上一版文件名」。
    try:
        raw = open(ISS, encoding='utf-8-sig').read()
        new = re.sub(r'#define MyAppVersion "[^"]*"',
                     '#define MyAppVersion "%s"' % esc(cfg['version']), raw)
        new = re.sub(r'OutputBaseFilename=MiLiCashier_Setup_[0-9.]+',
                     'OutputBaseFilename=MiLiCashier_Setup_%s' % esc(cfg['version']), new)
        new = re.sub(r'VersionInfoVersion=[0-9.]+',
                     'VersionInfoVersion=%s' % ver4(cfg['version']), new)
        if new != raw:
            open(ISS, 'w', encoding='utf-8', newline='\r\n').write(new)
            out('[OK] 已同步安装脚本版本号 → %s（%s）' % (cfg['version'], os.path.basename(ISS)))
    except Exception as e:
        out('[!] 同步安装脚本版本号失败：%s' % e)


# ============================================================================
#  第 1 步：发布
# ============================================================================

def do_publish(cfg):
    """发布 + 同步 dist + 校验。成功返回 True。"""
    banner('第 1 步：编译发布（Release / win-x64 单文件，版本 %s）' % cfg['version'])
    dotnet = find_dotnet()
    if not dotnet:
        out('[X] 找不到 dotnet。请确认 C:\\Users\\Linyi2023\\.dotnet\\dotnet.exe 存在。')
        return False

    # 必须先删空 publish 目录：增量发布有时只拷主 exe，把配置和 6 个原生 dll 丢掉
    # ⚠️ 铁律：「安装包/」目录下的历史 exe 是交付产物，一律保留不许删（需求方 2026-09-17 要求）。
    #    这里清的是 publish 中间产物（PUB_DIR / DIST 里的 obj、临时 dll），跟交付产物无关。
    if os.path.isdir(PUB_DIR):
        shutil.rmtree(PUB_DIR, ignore_errors=True)
    # 版本号 / 公司 / 产品名 / 版权 从 ini 传进去 —— 决定 exe 文件属性
    # （「程序和功能」里的发布者来自安装包的 AppPublisher，见 build_defines.iss）
    v4 = ver4(cfg['version'])
    props = [
        '-p:Version=' + cfg['version'],
        '-p:FileVersion=' + v4,
        '-p:AssemblyVersion=' + v4,
        '-p:InformationalVersion=' + cfg['version'],
        '-p:Company=' + cfg['publisher'],
        '-p:Product=' + cfg['app_name'],
        '-p:AssemblyTitle=' + cfg['app_name'],
        '-p:Description=' + cfg['app_name'],
        '-p:Authors=' + cfg['publisher'],
        '-p:Copyright=' + cfg['copyright'],
    ]

    if run([dotnet, 'publish', '-c', 'Release', '-r', 'win-x64',
            '--self-contained', 'true',
            '-p:PublishSingleFile=true', '-p:EnableCompressionInSingleFile=true'] + props) != 0:
        return False

    banner('第 2 步：同步 dist/ 并校验 8 个文件')
    if os.path.isdir(DIST):
        shutil.rmtree(DIST, ignore_errors=True)
    os.makedirs(DIST, exist_ok=True)
    for name in os.listdir(PUB_DIR):
        if name.lower().endswith('.pdb') or name.startswith('mili_cashier.db'):
            continue
        shutil.copy2(os.path.join(PUB_DIR, name), os.path.join(DIST, name))

    missing = [n for n in required_dist(cfg) if not os.path.isfile(os.path.join(DIST, n))]
    if missing:
        out('[X] dist 缺文件（这样发出去客户端会崩）：%s' % ', '.join(missing))
        return False
    out('[OK] dist 完整：%d 个文件（含 %s）' % (len(required_dist(cfg)), cfg['exe_name']))
    write_dist_terms(cfg)
    return True


def run(cmd, cwd=BASE):
    out('> ' + ' '.join('"%s"' % c if ' ' in c else c for c in cmd))
    rc = subprocess.call(cmd, cwd=cwd)
    if rc != 0:
        out('[X] 命令失败，退出码 %d：%s' % (rc, cmd[0]))
    return rc


# ============================================================================
#  第 3 步：出包
# ============================================================================

def append_notes_md(version, notes):
    """升级说明追加进 安装包/升级说明.md（本地留档）。"""
    os.makedirs(OUT_DIR, exist_ok=True)
    import datetime
    line = '## %s（%s）\n%s\n\n' % (
        version, datetime.date.today().strftime('%Y-%m-%d'),
        notes.strip() if notes.strip() else '（未填升级说明）')
    head = '# 米粒收银台 · 升级说明\n\n' if not os.path.isfile(NOTES_MD) else ''
    with open(NOTES_MD, 'a', encoding='utf-8') as f:
        f.write(head + line)


def do_exe(version, notes, cfg):
    """出 EXE 安装包。成功返回 True。"""
    banner('第 3 步：编译 EXE 安装包（Inno Setup，含许可协议页）')
    if not os.path.isfile(ISCC):
        out('[X] 找不到 Inno Setup 编译器：%s' % ISCC)
        return False
    os.makedirs(OUT_DIR, exist_ok=True)
    # 所有宏都在 build_defines.iss 里（由版本配置.ini 生成），这里不传 /D
    if run([ISCC, ISS]) != 0:
        return False
    setup = os.path.join(OUT_DIR, 'MiLiCashier_Setup_%s.exe' % version)
    if not os.path.isfile(setup):
        # iss 里的 OutputDir 指向 ..\..\升级包\安装包（交付产物统一放那儿），两条都找
        alt = os.path.join(BASE, '..', '..', '升级包', '安装包', 'MiLiCashier_Setup_%s.exe' % version)
        if os.path.isfile(alt):
            setup = alt
        else:
            out('[X] 没找到产物：%s（iss 的 OutputBaseFilename 与版本号不一致？）' % setup)
            return False
    out('[OK] 安装包已生成：%s（%.1f MB）' % (setup, os.path.getsize(setup) / 1048576.0))

    # 本次升级说明单放一份 txt，方便直接贴到后台「升级发布」
    if notes.strip():
        txt = os.path.join(os.path.dirname(setup), '本次升级说明_%s.txt' % version)
        with open(txt, 'w', encoding='utf-8') as f:
            f.write('版本 %s\n日期 %s\n\n升级说明：\n%s\n' % (
                version, __import__('datetime').date.today().strftime('%Y-%m-%d'), notes.strip()))
        out('[OK] 升级说明已写：' + txt)
    append_notes_md(version, notes)
    return True


def do_zip(cust, cfg):
    """出 ZIP 绿色包（复用 make_installer.py 的校验逻辑）。成功返回 True。"""
    banner('第 3 步：打 ZIP 绿色包（make_installer.py）')
    if not os.path.isfile(MAKE_ZIP):
        out('[X] 找不到 %s' % MAKE_ZIP)
        return False
    return run([sys.executable, MAKE_ZIP] + ([cust] if cust else [])) == 0


def main():
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument('--exe', action='store_true', help='出 EXE 安装包')
    ap.add_argument('--zip', action='store_true', help='出 ZIP 绿色包')
    ap.add_argument('--all', action='store_true', help='两个都出')
    ap.add_argument('--ver', default='', help='手动指定版本号（默认读 版本配置.ini，成功后自动 +1）')
    ap.add_argument('--notes', default='', help='升级说明（本次改了哪里）')
    ap.add_argument('--cust', default='', help='ZIP 包客户简称')
    ap.add_argument('--no-bump', action='store_true', help='打完不改版本号（临时打个包用）')
    args, unknown = ap.parse_known_args()

    cfg = read_cfg()
    ver = args.ver.strip() or cfg['version']
    cfg['version'] = ver

    out('米粒收银台打包发布')
    out('  配置来源：版本配置.ini')
    out('  版本    ：%s' % ver)
    out('  软件名  ：%s' % cfg['app_name'])
    out('  公司    ：%s' % cfg['publisher'])

    # 先把配置同步到源码与安装脚本 —— 编译前必须完成，否则版本号读到的还是旧的
    banner('第 0 步：把 版本配置.ini 同步到 BuildInfo.g.cs 与安装脚本')
    write_buildinfo(cfg)
    write_iss_defines(cfg)
    write_version_txt(ver)
    write_license(cfg)

    mode = None
    if args.all:
        mode = '3'
    elif args.exe:
        mode = '2'
    elif args.zip:
        mode = '1'
    else:
        out()
        out('  1) ZIP 绿色包   - 解压即用，适合自己留档 / 老客户覆盖升级')
        out('  2) EXE 安装包   - 带许可协议页 + 注册表 + 开始菜单，适合新客户装机')
        out('  3) 两个都要')
        out()
        try:
            mode = input('请选择 [1/2/3]（直接回车=2）: ').strip() or '2'
        except EOFError:
            mode = '2'

    if not do_publish(cfg):
        out()
        out('[X] 发布失败，已中止。版本号未变（仍是 %s）。' % ver)
        return 1

    notes = args.notes
    if not notes and mode in ('2', '3') and sys.stdin.isatty():
        try:
            notes = input('本次改了哪里（升级说明，直接回车=跳过）: ').strip()
        except EOFError:
            notes = ''

    ok = True
    if mode in ('1', '3'):
        ok = do_zip(args.cust, cfg) and ok
    if mode in ('2', '3'):
        ok = do_exe(ver, notes, cfg) and ok

    if not ok:
        out()
        out('[X] 打包未全部成功，版本号未变（仍是 %s）。' % ver)
        return 1

    # 全部成功 → 版本号自动 +1，下次打包直接用
    if args.no_bump:
        out()
        out('[DONE] 全部完成（--no-bump：版本号仍是 %s）。' % ver)
        return 0

    nxt = bump_version(ver)
    write_cfg_version(nxt)
    write_version_txt(nxt)
    out()
    out('[DONE] 全部完成。')
    out('  本次版本：%s（产物在 安装包\\ 目录）' % ver)
    out('  下次打包：自动用 %s（版本配置.ini 已更新）' % nxt)
    out('  记得把安装包 + 升级说明传到后台「系统设置 → 升级发布」，前台才能下载。')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        out('\n[X] 已取消。')
        sys.exit(130)
