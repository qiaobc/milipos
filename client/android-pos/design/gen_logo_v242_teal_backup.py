# -*- coding: utf-8 -*-
"""
米粒 (mili) 品牌标志生成脚本
- 字形为程序绘制的几何圆角笔画，不依赖任何字体文件（无字体授权风险）
- 输出：深底/浅底自适应字标、圆角方形徽标、圆形徽标、安卓启动图与桌面图标
"""
import math, os, sys
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ---------- 品牌色 ----------
TEAL_DEEP   = (0, 77, 70, 255)     # #004D46 浅底主字标
TEAL_DARK   = (0, 105, 92, 255)    # #00695C
TEAL_BRIGHT = (0, 163, 146, 255)   # #00A392 点缀
TEAL_LIGHT  = (0, 150, 136, 255)
MINT        = (127, 227, 210, 255) # #7FE3D2 深底点缀
WHITE       = (255, 255, 255, 255)
INK_DARK    = (15, 28, 34, 255)    # #0F1C22 启动页底色

SS = 4  # 超采样倍数

# ---------- 字标几何（单位坐标） ----------
SW = 92.0          # 笔画粗细
X_TOP = 196.0      # 小写字高中心线（字高墨迹顶 = 150）
BASE  = 334.0      # 基线中心线（墨迹底 = 380）
ASC   = 126.0      # 升部中心线（l 的墨迹顶 = 80）
DOT_Y = 98.0       # i 的点中心
DOT_R = 36.0
M_X0, M_SPAN = 100.0, 162.0          # m 三根竖笔的间距
I1_X = M_X0 + 2 * M_SPAN + 32.0 + SW  # 548（m 与 i 留 32 单位空气）
L_X  = I1_X + SW + 26.0               # 666（i 与 l 间距 26）
I2_X = L_X + SW + 28.0                # 786（l 与 i 间距 28）

def arc_pts(cx, cy, r, a0, a1, n=96):
    out = []
    for k in range(n + 1):
        a = math.radians(a0 + (a1 - a0) * k / n)
        out.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return out

def wordmark_geometry(grain_dots=False):
    """返回 (主笔画折线列表, 圆点列表[(x,y,r)])"""
    r = M_SPAN / 2.0
    paths = []
    # m：左竖 + 两个拱形 + 中竖 + 右竖
    p = [(M_X0, BASE), (M_X0, X_TOP)]
    p += arc_pts(M_X0 + r, X_TOP, r, 180, 360)
    p += [(M_X0 + M_SPAN, BASE)]
    paths.append(p)
    p = [(M_X0 + M_SPAN, X_TOP)]
    p += arc_pts(M_X0 + M_SPAN + r, X_TOP, r, 180, 360)
    p += [(M_X0 + 2 * M_SPAN, BASE)]
    paths.append(p)
    # i
    paths.append([(I1_X, X_TOP), (I1_X, BASE)])
    # l
    paths.append([(L_X, ASC), (L_X, BASE)])
    # i
    paths.append([(I2_X, X_TOP), (I2_X, BASE)])
    dots = [(I1_X, DOT_Y, DOT_R), (I2_X, DOT_Y, DOT_R)]
    return paths, dots

def ink_bounds(paths, dots):
    half = SW / 2.0
    xs, ys = [], []
    for p in paths:
        for (x, y) in p:
            xs += [x - half, x + half]; ys += [y - half, y + half]
    for (x, y, r) in dots:
        xs += [x - r, x + r]; ys += [y - r, y + r]
    return min(xs), min(ys), max(xs), max(ys)

def draw_thick(draw, pts, width, fill, scale):
    """把折线画成等宽圆头圆角笔画（via 密集圆 + 线段）"""
    r = width * scale / 2.0
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        draw.line([(x0 * scale, y0 * scale), (x1 * scale, y1 * scale)],
                  fill=fill, width=int(round(width * scale)))
    for (x, y) in pts:
        cx, cy = x * scale, y * scale
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill)

def wordmark_aspect():
    paths, dots = wordmark_geometry()
    x0, y0, x1, y1 = ink_bounds(paths, dots)
    return (x1 - x0) / (y1 - y0)

def render_wordmark(width, height, main_color, accent_color, pad_ratio=0.06, grain=False):
    """把 mili 字标渲染成指定尺寸的透明底 PNG（Image）"""
    paths, dots = wordmark_geometry(grain)
    x0, y0, x1, y1 = ink_bounds(paths, dots)
    bw, bh = x1 - x0, y1 - y0
    pad = pad_ratio * bh
    sc = min((width - 2 * pad) / bw, (height - 2 * pad) / bh)
    ox = (width - bw * sc) / 2.0 - x0 * sc
    oy = (height - bh * sc) / 2.0 - y0 * sc

    W, H = int(width * SS), int(height * SS)
    base = Image.new('L', (W, H), 0)
    acc = Image.new('L', (W, H), 0)
    d1, d2 = ImageDraw.Draw(base), ImageDraw.Draw(acc)

    def tx(p):
        return (p[0] * sc + ox, p[1] * sc + oy)

    for p in paths:
        pts = [tx(q) for q in p]
        draw_thick(d1, pts, SW * sc, 255, SS)
    for (x, y, r) in dots:
        cx, cy = tx((x, y))
        rr = r * sc
        d2.ellipse([(cx - rr) * SS, (cy - rr) * SS, (cx + rr) * SS, (cy + rr) * SS], fill=255)

    base = base.resize((width, height), Image.LANCZOS)
    acc = acc.resize((width, height), Image.LANCZOS)

    img = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    layer = Image.new('RGBA', (width, height), main_color)
    layer.putalpha(base)
    img.alpha_composite(layer)
    layer2 = Image.new('RGBA', (width, height), accent_color)
    layer2.putalpha(acc)
    img.alpha_composite(layer2)
    return img

def rounded_mask(size, radius_ratio=0.225, circle=False):
    mask = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(mask)
    if circle:
        d.ellipse([0, 0, size - 1, size - 1], fill=255)
    else:
        r = int(size * radius_ratio)
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=255)
    return mask

def diag_gradient(size, c0, c1):
    grad = Image.new('RGB', (size, size))
    px = grad.load()
    for y in range(size):
        for x in range(size):
            t = (x / (size - 1) * 0.55 + y / (size - 1) * 0.45)
            px[x, y] = tuple(int(c0[i] + (c1[i] - c0[i]) * t) for i in range(3))
    return grad

def render_badge(size, circle=False, bg=WHITE, fg=TEAL_DARK, accent=TEAL_BRIGHT, style='teal'):
    """徽标：圆角方形/圆形。style='teal' 为品牌青绿底白字；style='light' 为白底青绿字"""
    if style == 'teal':
        bg_rgb, fg_rgba, acc_rgba = (0, 163, 146), WHITE, MINT
    else:
        bg_rgb, fg_rgba, acc_rgba = (255, 255, 255), fg, accent
    S = size * SS
    plate = diag_gradient(S, bg_rgb, (0, 105, 92) if style == 'teal' else (238, 247, 245))
    # 高光渐变（左上柔光）
    gloss = Image.new('L', (S, S), 0)
    gd = ImageDraw.Draw(gloss)
    if style == 'teal':
        gd.ellipse([-S * 0.25, -S * 0.45, S * 0.85, S * 0.55], fill=46)
    gloss = gloss.filter(ImageFilter.GaussianBlur(S * 0.12))
    plate = Image.composite(Image.new('RGB', (S, S), (255, 255, 255)), plate, gloss)
    if style == 'light':
        # 白底徽标：加一圈浅青描边，避免在白背景上消失
        border = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        bd = ImageDraw.Draw(border)
        w = max(2, int(S * 0.022))
        bd.rounded_rectangle([w, w, S - w, S - w], radius=int(S * 0.20), outline=(0, 150, 136, 90), width=w)
    # 字标
    wm = render_wordmark(int(S * 0.80), int(S * 0.56), fg_rgba, acc_rgba, pad_ratio=0.02)
    plate_rgba = plate.convert('RGBA')
    plate_rgba.alpha_composite(wm, ((S - wm.width) // 2, (S - wm.height) // 2 - int(S * 0.01)))
    if style == 'light':
        plate_rgba.alpha_composite(border)
    plate_rgba = plate_rgba.resize((size, size), Image.LANCZOS)
    mask = rounded_mask(size, circle=circle)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(plate_rgba, (0, 0), mask)
    return out

def on_bg(img, bg, pad=40, scale=1):
    canvas = Image.new('RGBA', (img.width + pad * 2, img.height + pad * 2), bg)
    canvas.alpha_composite(img, (pad, pad))
    if scale != 1:
        canvas = canvas.resize((int(canvas.width * scale), int(canvas.height * scale)), Image.LANCZOS)
    return canvas.convert('RGB')

def save_wordmark(path, width, main_color, accent_color, pad_ratio=0.05):
    h = int(round(width / wordmark_aspect()))
    # pad_ratio 作用于高度，画布按 宽高比 留白
    img = render_wordmark(width, h, main_color, accent_color, pad_ratio=pad_ratio)
    img.save(path)
    return img

def save_svg(path, on_dark):
    """矢量稿：圆头圆角描边，可在任意尺寸/背景无损使用"""
    paths, dots = wordmark_geometry()
    x0, y0, x1, y1 = ink_bounds(paths, dots)
    pad = 24
    vw, vh = x1 - x0 + pad * 2, y1 - y0 + pad * 2
    main = '#FFFFFF' if on_dark else '#004D46'
    acc = '#7FE3D2' if on_dark else '#00A392'
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vw:.1f} {vh:.1f}" width="{vw:.0f}" height="{vh:.0f}">',
           f'  <title>mili 米粒</title>',
           f'  <g fill="none" stroke="{main}" stroke-width="{SW:.0f}" stroke-linecap="round" stroke-linejoin="round">']
    for p in paths:
        d = 'M ' + ' L '.join(f'{x - x0 + pad:.1f},{y - y0 + pad:.1f}' for x, y in p)
        out.append(f'    <path d="{d}"/>')
    out.append('  </g>')
    out.append(f'  <g fill="{acc}">')
    for (x, y, r) in dots:
        out.append(f'    <circle cx="{x - x0 + pad:.1f}" cy="{y - y0 + pad:.1f}" r="{r:.0f}"/>')
    out.append('  </g>')
    out.append('</svg>')
    open(path, 'w', encoding='utf-8').write('\n'.join(out))

def render_launch_logo(width, path):
    h = int(round(width / wordmark_aspect()))
    img = render_wordmark(width, h, WHITE, MINT, pad_ratio=0.02)
    img.save(path)

def main():
    tmp = os.path.join(ROOT, 'design', '_preview')
    os.makedirs(tmp, exist_ok=True)
    assets = os.path.join(ROOT, 'assets')

    # 1) 应用内字标：深色背景用 / 浅色背景用
    wm_dark  = save_wordmark(os.path.join(assets, 'app_logo.png'), 1200, WHITE, MINT, pad_ratio=0.05)
    wm_light = save_wordmark(os.path.join(assets, 'app_logo_on_light.png'), 1200, TEAL_DEEP, TEAL_BRIGHT, pad_ratio=0.05)

    # 2) 徽标：圆角方形（应用图标）/ 圆形 / 白底款
    badge_teal   = render_badge(1024, circle=False, style='teal')
    badge_circle = render_badge(1024, circle=True,  style='teal')
    badge_light  = render_badge(1024, circle=False, style='light')
    badge_teal.save(os.path.join(assets, 'app_logo_badge.png'))
    badge_circle.save(os.path.join(assets, 'app_logo_badge_circle.png'))
    badge_light.save(os.path.join(assets, 'app_logo_badge_light.png'))

    # 3) 安卓启动图（墨底居中）与桌面图标（各密度）
    res = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res')
    for d, scale in [('mdpi', 1), ('hdpi', 1.5), ('xhdpi', 2), ('xxhdpi', 3), ('xxxhdpi', 4)]:
        launch_dir = os.path.join(res, f'drawable-{d}')
        render_launch_logo(int(192 * scale), os.path.join(launch_dir, 'launch_logo.png'))
        icon_dir = os.path.join(res, f'mipmap-{d}')
        icon_size = int(48 * scale)
        render_badge(icon_size, circle=False, style='teal').save(os.path.join(icon_dir, 'ic_launcher.png'))

    # 4) 交付用矢量稿与预览拼图
    svg_dir = os.path.join(os.path.dirname(ROOT), '交付', '品牌资源')
    os.makedirs(svg_dir, exist_ok=True)
    save_svg(os.path.join(svg_dir, 'mili-logo-on-dark.svg'), True)
    save_svg(os.path.join(svg_dir, 'mili-logo-on-light.svg'), False)

    # 核对拼图（不进包）
    tiles = []
    for wm, bgs in [(wm_dark, [(15, 28, 34), (0, 105, 92)]),
                    (wm_light, [(232, 245, 243), (255, 255, 255)])]:
        for bg in bgs:
            tiles.append(on_bg(wm, bg, pad=30).resize((520, 250), Image.LANCZOS))
    sheet = Image.new('RGB', (520 * 2, 250 * 2), (255, 255, 255))
    for i, t in enumerate(tiles):
        sheet.paste(t, ((i % 2) * 520, (i // 2) * 250))
    sheet.save(os.path.join(tmp, 'sheet_wordmark.png'))

    sheet2 = Image.new('RGB', (512 * 3, 512 * 2), (245, 247, 247))
    for row_bg in range(2):
        bg = (15, 28, 34) if row_bg == 0 else (255, 255, 255)
        ImageDraw.Draw(sheet2).rectangle([0, row_bg * 512, 512 * 3, (row_bg + 1) * 512], fill=bg)
        for i, b in enumerate([badge_teal, badge_circle, badge_light]):
            bb = b.resize((512, 512), Image.LANCZOS)
            sheet2.paste(bb, (i * 512, row_bg * 512), bb)
    sheet2.save(os.path.join(tmp, 'sheet_badge.png'))
    print('assets:', wm_dark.size, wm_light.size)

if __name__ == '__main__':
    main()
