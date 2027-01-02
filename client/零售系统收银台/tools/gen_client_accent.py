# -*- coding: utf-8 -*-
r"""
生成收银台 8 套马卡龙主题色的配色表（C# 片段，供 AccentManager.Palettes 使用）。

这个文件管什么：把 Themes/Light.xaml、Themes/Dark.xaml 两套基准色板按色相平移，
生成 8 套主题色 × 明暗两版 × 59 个色键的叠加表；输出不是源码，是一段粘进
AccentManager 静态构造里的 C# 代码。主题色 key 与后台 frontend/app/01-boot-consts.js
的 THEME_ACCENTS、public/vendor/style.css 的 html[data-accent] 一一对应。

为什么要脚本：8 套色 × 明暗两版 × 59 个色键 = 近千个色值，手写必错；
而且必须**保持每个键的明度不变、只换色相**，否则会出现"绿主题里商品名看不见"。

口径（与旧版 blue 表的生成思路一致）：
  · 源基准 = Themes/Light.xaml、Themes/Dark.xaml 里当前的值（科技蓝体系）
  · 源品牌色 #2563EB（H=221.2° S=0.84）的色相当作「零度偏移」，色相按差值平移
  · 饱和度按目标/源品牌色的比例等比缩放，明度（V）一律不动 —— 对比度不变
  · 品牌三键（Brand / BrandHov / BrandDeep）直接取后台 --primary / --primary-dark
  · SEMANTIC 里的语义色（成功绿、警告黄、危险红、微信/支付宝标志色）不进叠加层
  · **半透明色保留 alpha**（Overlay / WashLight / ShadowC）—— 丢了 alpha 会变成
    「固定 33% 白覆盖」「全黑遮罩」，界面直接糊掉
  · BrandWash 色板里是暖褐底色（历史遗留），不按色相平移，直接由品牌色洗出来

用法：python client\零售系统收银台\tools\gen_client_accent.py
输出：<源码根>\_tmp\accent_tables.cs.txt（整段粘进 AccentManager 静态构造）
路径都按脚本位置推算，换机器克隆到别的盘也能跑，不写死盘符。
"""
import os
import re
import colorsys

# 脚本在 <源码根>\client\零售系统收银台\tools 下，往上三级就是源码根
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
THEMES = os.path.join(REPO, "client", "零售系统收银台", "Themes")
OUT = os.path.join(REPO, "_tmp", "accent_tables.cs.txt")

# 与后台网页 frontend/app/01-boot-consts.js 的 THEME_ACCENTS、public/vendor/style.css 的
# html[data-accent] 一一对应 —— 改这里必须两边一起改，否则客户端和后台的颜色对不上号。
ACCENTS = [
    ("mint",     "薄荷青",  "#0e9f8a", "#0b8474"),
    ("sakura",   "樱花粉",  "#d9648a", "#bf4c72"),
    ("lavender", "薰衣草",  "#8172dc", "#6a5bc4"),
    ("sky",      "海盐蓝",  "#3f8fd9", "#2f78bd"),
    ("matcha",   "抹茶绿",  "#4d9e68", "#3c8554"),
    ("peach",    "蜜桃橙",  "#d96f45", "#bf5a32"),
    ("butter",   "奶油黄",  "#b0861c", "#967016"),
    ("grape",    "葡萄紫",  "#9a5fb8", "#82499e"),
]

# 语义色：跟业务含义绑死，换主题色时绝不能动（红了才是危险，黄了才是警告）
SEMANTIC = set("""
Danger DangerHov DangerText DangerWash DangerLine
RowRefundBg RowRefundFg
Success SuccessHov SuccessDeep SuccessText SuccessWash SuccessLine
PaySumPaid PaySumDue
Gold GoldText GoldTextDim GoldLine GoldWash Amber OnGold
Warn WarnText WarnTextDim WarnDeep WarnLine
WarnWash
SplitLine SplitWash WifiOffBadgeBg AliPay WeChat
""".split())

BRAND_KEYS = {"Brand", "BrandHov", "BrandDeep"}
SRC_HUE = 221.2      # #2563EB 的色相，当作色相偏移的零点
SRC_SAT = 0.84       # #2563EB 的饱和度，用来等比缩放


def parse_hex(v):
    """'#RRGGBB' / '#AARRGGBB' → (r, g, b, a) 全部 0..1。"""
    v = v.lstrip('#')
    if len(v) == 8:
        a, r, g, b = (int(v[i:i+2], 16) / 255 for i in (0, 2, 4, 6))
        return r, g, b, a
    r, g, b = (int(v[i:i+2], 16) / 255 for i in (0, 2, 4))
    return r, g, b, 1.0


def to_hex(rgb, a=1.0):
    parts = [max(0, min(255, round(x * 255))) for x in rgb]
    if a >= 0.999:
        return ('#%02X%02X%02X' % tuple(parts))
    return ('#%02X%02X%02X%02X' % (max(0, min(255, round(a * 255))), *parts))


def read_palette(path):
    """按文件出现顺序读 (key, hex)；重复键以后出现的为准（和 WPF 字典语义一致）。"""
    txt = open(path, encoding='utf-8').read()
    rows, idx = [], {}
    for m in re.finditer(r'x:Key="([^"]+)"\s+Color="(#[0-9A-Fa-f]{6,8})"', txt):
        key, val = m.group(1), m.group(2)
        if key in idx:
            rows[idx[key]] = (key, val)
        else:
            idx[key] = len(rows)
            rows.append((key, val))
    return rows


def recolor(val, hue, sat_ratio):
    r, g, b, a = parse_hex(val)
    h, s, v = colorsys.rgb_to_hsv(r, g, b)
    if s < 0.06:
        return val.upper()            # 近中性（白/黑/浅灰）不染色，连 alpha 一起原样保留
    nh = (hue + (h * 360.0 - SRC_HUE)) % 360.0 / 360.0
    ns = min(1.0, s * sat_ratio)
    return to_hex(colorsys.hsv_to_rgb(nh, ns, v), a).upper()


def mix(c1, c2, t):
    """按 t 把 c2 混进 c1：t=0 全 c1，t=1 全 c2。"""
    return tuple(c1[i] * (1 - t) + c2[i] * t for i in range(3))


def brand_set(primary, dark):
    """品牌三键：主色 / hover（往白提一点）/ 按下（用后台的深一档）。"""
    pr, pg, pb, _ = parse_hex(primary)
    h, s, v = colorsys.rgb_to_hsv(pr, pg, pb)
    hov = colorsys.hsv_to_rgb(h, max(0.0, s - 0.08), min(1.0, v + 0.10))
    return {
        "Brand": primary.upper(),
        "BrandHov": to_hex(hov).upper(),
        "BrandDeep": dark.upper(),
    }


def brand_wash(primary, is_dark):
    """BrandWash：品牌色的极浅/极深洗色（初始化窗口的品牌底）。"""
    pr, pg, pb, _ = parse_hex(primary)
    if is_dark:
        return to_hex(mix((0.05, 0.07, 0.06), (pr, pg, pb), 0.22)).upper()
    return to_hex(mix((1.0, 1.0, 1.0), (pr, pg, pb), 0.14)).upper()


light = read_palette(os.path.join(THEMES, "Light.xaml"))
dark = read_palette(os.path.join(THEMES, "Dark.xaml"))
print(f"基准：Light {len(light)} 键 / Dark {len(dark)} 键")

out, alpha_check = [], []
for key, name, primary, pdrk in ACCENTS:
    pr, pg, pb, _ = parse_hex(primary)
    h, s, _ = colorsys.rgb_to_hsv(pr, pg, pb)
    ratio = s / SRC_SAT
    for label, palette, is_dark in (("true", dark, True), ("false", light, False)):
        out.append(f"    // ---- {name} {key}（{'深色' if is_dark else '浅色'}）----")
        out.append(f"    Add(\"{key}\", {label}, new Dictionary<string, string>")
        out.append("    {")
        br = brand_set(primary, pdrk)
        for k, v in palette:
            if k in SEMANTIC:
                continue                      # 语义色不进叠加层，直接用色板原值
            if k in BRAND_KEYS:
                val = br[k]
            elif k == "BrandWash":
                val = brand_wash(primary, is_dark)
            else:
                val = recolor(v, h * 360.0, ratio)
            if len(v.lstrip('#')) == 8 and len(val.lstrip('#')) != 8:
                alpha_check.append(f"{key}/{label}/{k}: {v} → {val}")
            out.append(f'        ["{k}"] = "{val}",')
        out[-1] = out[-1].rstrip(',')         # C# 集合初始化最后一项不要逗号
        out.append("    });")
        out.append("")

os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, 'w', encoding='utf-8', newline='\r\n').write("\n".join(out))

print(f"已生成 {OUT}")
if alpha_check:
    print("!! alpha 丢失，必须修：")
    for line in alpha_check:
        print("   ", line)
else:
    print("alpha 校验通过：半透明键的 alpha 全部保留")
kept = len([1 for k, _ in dark if k in SEMANTIC])
print(f"每套跳过语义色 {kept} 键；实际覆盖 {len(dark) - kept} 键 × 8 套 × 2 明暗")
