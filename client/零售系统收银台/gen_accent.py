# -*- coding: utf-8 -*-
"""
gen_accent.py —— 主题色叠加层生成器（v112 统一配色）

原理（见 AccentManager.cs 顶部注释）：
  Dark.xaml / Light.xaml 里那些「随主题色走」的键，原本橙版（默认）已经是一套
  验证过对比度、可读性的配色。要生成蓝/绿/红/青四套，**只把每个键的色相(H)换成
  目标色相，保持明度(L)与饱和度(S)不变**。

  这样做有两个铁收益：
    1. 每套主题内部色相 100% 纯一 —— 因为所有键都从「同一组橙版基准」换了「同一个
       目标 H」，背景、品牌、图标、付款按钮在绿主题下全是 H=145，不可能出现
       「绿底配蓝字」这种割裂。
    2. 对比度/可读性完全继承橙版（已实测），不会因为换色相把字弄看不见。

  排除（不随主题、跨主题固定）的键：
    · 文字主色 TxtMain/TxtDim/TxtOff/Field*/BtnGhostBg 等中性色（保证任何彩底上都清楚）
    · 业务状态色 Success*/Warn*/Danger*/PayGo*/RowRefund*（红=危险、绿=成功不能丢语义）
    · 金额强调 Gold/Amber 及其提示块（合计金额金字是中性强调，跨主题固定更像"钱"）
    · 真实品牌色 WeChat(绿)/AliPay(蓝)（用户认得，不能随主题）
    · 中性 ShadowC/Overlay/WashLight/OnGold

注意：orange 主题不加载叠加层（AccentManager.Apply 里 a==Orange 时清空 [1]），
直接吃 Dark/Light.xaml 原值，这里不生成它 —— 老用户像素不变。
"""
import re
import colorsys

BASE = r"C:\Users\Linyi2023\WorkBuddy\米粒收银台前台"

# 随主题色走的键（白名单）。顺序即输出顺序。
WHITE = [
    # 结构底色
    "BgApp", "BgBar", "BgPanel", "BgCell", "BgInset", "BgHover", "BgPressed",
    "LineC", "LineSoft", "WifiBadgeBg",
    "GoodsCell", "GoodsCellHov", "GoodsLine",
    "PayCellBg", "PayCellLine", "PayCellOnBg",
    "KeyCapBg", "DevCell",
    "BgSel", "SelBg", "CartSelBg",
    # 品牌 / 图标强调
    "Brand", "BrandHov", "BrandDeep", "BrandWash",
    "IconBlue", "IconSky", "IconPurple",
    "SelFg", "CartSelFg", "PayCellOn",
    # 付款方式按钮（浸染后随主题，靠图标/文字区分）
    "Blue", "BlueHov", "Teal", "TealHov", "Purple",
    # 辅助文字（偏彩，随主题才和谐）
    "BtnGhostFg", "KeyCapFg",
]

# 目标色相（度）。橙版基准：背景≈蓝217 / 品牌≈橙28，这里不生成 orange。
HUES = {"blue": 217, "green": 145, "red": 358, "teal": 174}

# 按钮背景类键（品牌主按钮 + 付款方式按钮）：它们是「白字压彩底」，若用「只换 H」继承橙版
# 明度，换成绿/青后会变成荧光亮底、白字对比度崩掉、按钮上的字看不见。
# 所以这几类键不走 shift_hue，改用「主题色相 + 固定中明度」的手工值 —— 色相仍纯
# （和背景同源），但明度压在中档，保证白字对比度 ≥ 4.5:1。明暗两套用同值（按钮本就是深底）。
BUTTON = ("Brand", "BrandHov", "BrandDeep", "Blue", "BlueHov", "Teal", "TealHov", "Purple")
OVERRIDE = {
    "blue":  {"Brand": "#2563EB", "BrandHov": "#3B82F6", "BrandDeep": "#1D4ED8",
              "Blue": "#1D4ED8", "BlueHov": "#2563EB", "Teal": "#1D4ED8",
              "TealHov": "#2563EB", "Purple": "#1D4ED8"},
    "green": {"Brand": "#15803D", "BrandHov": "#16A34A", "BrandDeep": "#166534",
              "Blue": "#166534", "BlueHov": "#15803D", "Teal": "#15803D",
              "TealHov": "#16A34A", "Purple": "#15803D"},
    "red":   {"Brand": "#B91C1C", "BrandHov": "#DC2626", "BrandDeep": "#991B1B",
              "Blue": "#991B1B", "BlueHov": "#B91C1C", "Teal": "#B91C1C",
              "TealHov": "#DC2626", "Purple": "#B91C1C"},
    "teal":  {"Brand": "#0F766E", "BrandHov": "#14B8A6", "BrandDeep": "#115E59",
              "Blue": "#115E59", "BlueHov": "#0F766E", "Teal": "#0F766E",
              "TealHov": "#14B8A6", "Purple": "#0F766E"},
}

NAMES = {"blue": "科技蓝", "green": "田园绿", "red": "丹霞红", "teal": "松石青"}


def parse_xaml(path):
    m = {}
    txt = open(path, encoding="utf-8").read()
    for km, cm in re.findall(r'x:Key="(\w+)"\s+Color="#([0-9A-Fa-f]{6,8})"', txt):
        m[km] = cm[:6]  # 取 RGB，忽略 alpha
    return m


def hex2rgb(h):
    return tuple(int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))


def rgb2hex(rgb):
    return "".join(f"{round(c * 255):02X}" for c in rgb)


def shift_hue(hexv, H):
    """只换色相，保持明度/饱和度；近灰色(S 极低)直接返回原值（本就是中性）。"""
    r, g, b = hex2rgb(hexv)
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    if s < 0.04:
        return hexv.upper()
    nr, ng, nb = colorsys.hls_to_rgb(H / 360.0, l, s)
    return rgb2hex((nr, ng, nb)).upper()


def gen_block(accent, H, src):
    miss = [k for k in WHITE if k not in src]
    if miss:
        raise SystemExit(f"[{accent}] 基准缺失键: {miss}")
    lines = [f'    // ---- {NAMES[accent]} ----']
    for dark in (True, False):
        mp = src  # 同一份基准；明暗由调用方分别传 dark/light 字典
        # 明暗用不同基准字典
        lines.append(f'    Add("{accent}", {str(dark).lower()}, new Dictionary<string, string>')
        lines.append("    {")
        body = ",\n".join(f'        ["{k}"] = "#{shift_hue(mp[k], H)}"' for k in WHITE)
        lines.append(body)
        lines.append("    });")
        if not dark:
            lines.append("")
    return "\n".join(lines)


def main():
    dark = parse_xaml(BASE + "/Themes/Dark.xaml")
    light = parse_xaml(BASE + "/Themes/Light.xaml")

    blocks = []
    for accent in HUES:
        H = HUES[accent]
        # 暗色块用 dark 基准，亮色块用 light 基准
        # gen_block 需要分别用 dark/light 字典生成两个 Add —— 这里拆开
        # 为简洁，直接构造：先暗后亮
        dk = gen_one(accent, H, dark, True)
        lt = gen_one(accent, H, light, False)
        blocks.append(dk + "\n" + lt)
    body = "\n\n".join(blocks)

    # 写回 AccentManager.cs 的静态构造段
    cs = BASE + "/AccentManager.cs"
    txt = open(cs, encoding="utf-8").read()
    new_txt = re.sub(
        r'(static AccentManager\(\)\s*\{\n).*?(\n    \}   // ← 静态构造到此结束)',
        lambda m: m.group(1) + "\n" + body + m.group(2),
        txt,
        flags=re.S,
    )
    if new_txt == txt:
        raise SystemExit("未匹配到静态构造段，未修改文件！")
    open(cs, "w", encoding="utf-8").write(new_txt)
    print("OK: 已重写 AccentManager.cs 静态构造（%d 个随主题键 × 4 主题 × 2 明暗）" % len(WHITE))


def gen_one(accent, H, src, dark):
    miss = [k for k in WHITE if k not in src]
    if miss:
        raise SystemExit(f"[{accent}/{('dark' if dark else 'light')}] 基准缺失键: {miss}")
    head = f'    // ---- {NAMES[accent]} ----' if dark else ""
    lines = []
    if head:
        lines.append(head)
    lines.append(f'    Add("{accent}", {str(dark).lower()}, new Dictionary<string, string>')
    lines.append("    {")
    def val_of(k):
        # OVERRIDE 值自带 '#'；shift_hue 返回不带 # 的 hex —— 统一在这里拼，
        # 别在 f-string 里再放一个 '#'，否则 OVERRIDE 键会写成 '##xxxxxx'，
        # ColorConverter 解析失败被 Build() 静默跳过，按钮就回落成橙色（本次割裂的真凶）。
        if k in BUTTON:
            return OVERRIDE[accent][k]
        return "#" + shift_hue(src[k], H)

    lines.append(",\n".join(f'        ["{k}"] = "{val_of(k)}"' for k in WHITE))
    lines.append("    });")
    return "\n".join(lines)


if __name__ == "__main__":
    main()
