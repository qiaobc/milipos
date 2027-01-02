# -*- coding: utf-8 -*-
"""
米粒 (mili) 品牌标志生成脚本 —— 实心渐变版（v2.4.3 广告版方向）
- 实心粗笔画：单层实心笔画，无管状白线、无分隔线
- 字形为程序绘制的几何圆角笔画，不依赖任何字体文件（无字体授权风险）
- 品牌红 #E4211C，浅底用红渐变，深底反白
- 输出：深底/浅底字标、红色圆角方形应用图标、白底渐变细环圆形徽章、白底徽标、安卓启动图与桌面图标、SVG 矢量稿
"""
import math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# ---------- 品牌色 ----------
RED_BRAND  = (228, 33, 28, 255)    # #E4211C 品牌红
RED_TOP    = (255, 82, 64, 255)    # #FF5240 红渐变亮端
RED_BOT    = (204, 18, 12, 255)    # #CC120C 红渐变暗端
WHITE      = (255, 255, 255, 255)
INK_DARK   = (15, 28, 34, 255)     # #0F1C22 启动页墨底

SS = 4  # 超采样倍数

# ---------- 字标几何（单位坐标） ----------
SW = 92.0          # 笔画粗细
X_TOP = 196.0      # 小写字高中心线（字高墨迹顶 = 150）
BASE  = 334.0      # 基线中心线（墨迹底 = 380）
ASC   = 126.0      # 升部中心线（l 的墨迹顶 = 80）
DOT_Y = 98.0       # i 的点中心
DOT_R = 36.0
M_X0, M_SPAN = 100.0, 162.0            # m 三根竖笔的间距
I1_X = M_X0 + 2 * M_SPAN + 32.0 + SW   # 548（m 与 i 留 32 单位空气）
L_X  = I1_X + SW + 26.0                # 666（i 与 l 间距 26）
I2_X = L_X + SW + 28.0                 # 786（l 与 i 间距 28）

# ---------- 填充 ----------
def solid(color): return ('solid', color)
def vgrad(c0, c1): return ('vgrad', c0, c1)
def dgrad(c0, c1): return ('dgrad', c0, c1)

RED_FILL = lambda: vgrad(RED_TOP, RED_BOT)
RED_DIAG = lambda: dgrad((243, 60, 50, 255), (196, 16, 10, 255))

def gradient_rgba(size, fill):
    w, h = size
    if fill[0] == 'solid':
        return np.tile(np.array(fill[1], dtype=np.uint8), (h, w, 1))
    c0 = np.array(fill[1], dtype=np.float32)
    c1 = np.array(fill[2], dtype=np.float32)
    if fill[0] == 'vgrad':
        t = np.repeat(np.linspace(0, 1, h, dtype=np.float32)[:, None], w, axis=1)
    else:
        xs = np.linspace(0, 1, w, dtype=np.float32)[None, :]
        ys = np.linspace(0, 1, h, dtype=np.float32)[:, None]
        t = (xs + ys) / 2.0
    arr = (c0[None, None, :] + (c1 - c0)[None, None, :] * t[..., None]).astype(np.uint8)
    return arr

def fill_mask(mask_img, fill):
    arr = gradient_rgba(mask_img.size, fill)
    m = np.array(mask_img, dtype=np.uint8)
    arr[..., 3] = (arr[..., 3].astype(np.uint16) * m.astype(np.uint16) // 255).astype(np.uint8)
    return Image.fromarray(arr, 'RGBA')

# ---------- 字形绘制 ----------
def arc_pts(cx, cy, r, a0, a1, n=96):
    out = []
    for k in range(n + 1):
        a = math.radians(a0 + (a1 - a0) * k / n)
        out.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return out

def wordmark_geometry():
    r = M_SPAN / 2.0
    paths = []
    p = [(M_X0, BASE), (M_X0, X_TOP)]
    p += arc_pts(M_X0 + r, X_TOP, r, 180, 360)
    p += [(M_X0 + M_SPAN, BASE)]
    paths.append(p)
    p = [(M_X0 + M_SPAN, X_TOP)]
    p += arc_pts(M_X0 + M_SPAN + r, X_TOP, r, 180, 360)
    p += [(M_X0 + 2 * M_SPAN, BASE)]
    paths.append(p)
    paths.append([(I1_X, X_TOP), (I1_X, BASE)])
    paths.append([(L_X, ASC), (L_X, BASE)])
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

def wordmark_aspect():
    paths, dots = wordmark_geometry()
    x0, y0, x1, y1 = ink_bounds(paths, dots)
    return (x1 - x0) / (y1 - y0)

def draw_thick(draw, pts, width, fill, scale):
    r = width * scale / 2.0
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        draw.line([(x0 * scale, y0 * scale), (x1 * scale, y1 * scale)],
                  fill=fill, width=int(round(width * scale)))
    for (x, y) in pts:
        cx, cy = x * scale, y * scale
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=fill)

def wordmark_mask(width, height, pad_ratio=0.05):
    """mili 字标整体（笔画 + 两个圆点）的灰度蒙版"""
    paths, dots = wordmark_geometry()
    x0, y0, x1, y1 = ink_bounds(paths, dots)
    bw, bh = x1 - x0, y1 - y0
    pad = pad_ratio * bh
    sc = min((width - 2 * pad) / bw, (height - 2 * pad) / bh)
    ox = (width - bw * sc) / 2.0 - x0 * sc
    oy = (height - bh * sc) / 2.0 - y0 * sc
    W, H = int(width * SS), int(height * SS)
    m = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(m)
    def tx(p): return (p[0] * sc + ox, p[1] * sc + oy)
    for p in paths:
        draw_thick(d, [tx(q) for q in p], SW * sc, 255, SS)
    for (x, y, r) in dots:
        cx, cy = tx((x, y))
        rr = r * sc
        d.ellipse([(cx - rr) * SS, (cy - rr) * SS, (cx + rr) * SS, (cy + rr) * SS], fill=255)
    return m.resize((width, height), Image.LANCZOS)

def render_wordmark(width, height, fill, pad_ratio=0.05):
    return fill_mask(wordmark_mask(width, height, pad_ratio), fill)

# ---------- 徽标 ----------
def rounded_mask(size, circle=False, radius_ratio=0.225):
    mask = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(mask)
    if circle:
        d.ellipse([0, 0, size - 1, size - 1], fill=255)
    else:
        r = int(size * radius_ratio)
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=r, fill=255)
    return mask

def _gloss(S, alpha=26):
    g = Image.new('L', (S, S), 0)
    gd = ImageDraw.Draw(g)
    gd.ellipse([-S * 0.28, -S * 0.5, S * 0.82, S * 0.48], fill=alpha)
    g = g.filter(ImageFilter.GaussianBlur(S * 0.10))
    layer = Image.new('RGBA', (S, S), (255, 255, 255, 255))
    layer.putalpha(g)
    return layer

def render_badge(size, style='red', circle=False):
    """style: red=红底白字应用图标；ring=白底渐变细圆环 + 红字；light=白底红字方形徽标"""
    S = size * SS
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    aspect = wordmark_aspect()

    if style == 'red':
        plate = Image.fromarray(gradient_rgba((S, S), RED_DIAG()), 'RGBA')
        plate.alpha_composite(_gloss(S, 24))
        wm_w = int(S * 0.80)
        wm_h = int(round(wm_w / aspect))
        wm = render_wordmark(wm_w, wm_h, solid(WHITE), pad_ratio=0.02)
        plate.alpha_composite(wm, ((S - wm_w) // 2, (S - wm_h) // 2 - int(S * 0.005)))
        plate = plate.resize((size, size), Image.LANCZOS)
        final = Image.new('RGBA', (size, size), (0, 0, 0, 0))
        final.paste(plate, (0, 0), rounded_mask(size, circle=circle))
        return final

    if style == 'ring' or circle:
        pad = int(S * 0.05)
        thick = int(S * 0.032)
        # 白色圆盘
        disc = Image.new('L', (S, S), 0)
        ImageDraw.Draw(disc).ellipse([pad, pad, S - pad, S - pad], fill=255)
        out.alpha_composite(fill_mask(disc, solid(WHITE)))
        # 红色渐变细圆环
        ring = Image.new('L', (S, S), 0)
        rd = ImageDraw.Draw(ring)
        rd.ellipse([pad, pad, S - pad, S - pad], fill=255)
        rd.ellipse([pad + thick, pad + thick, S - pad - thick, S - pad - thick], fill=0)
        out.alpha_composite(fill_mask(ring, RED_DIAG()))
        wm_w = int(S * 0.66)
        wm_h = int(round(wm_w / aspect))
        wm = render_wordmark(wm_w, wm_h, RED_FILL(), pad_ratio=0.02)
        out.alpha_composite(wm, ((S - wm_w) // 2, (S - wm_h) // 2))
        return out.resize((size, size), Image.LANCZOS)

    # light：白色圆角方牌 + 淡红细描边 + 红渐变字标
    plate = Image.new('RGBA', (S, S), (255, 255, 255, 255))
    wm_w = int(S * 0.76)
    wm_h = int(round(wm_w / aspect))
    wm = render_wordmark(wm_w, wm_h, RED_FILL(), pad_ratio=0.02)
    plate.alpha_composite(wm, ((S - wm_w) // 2, (S - wm_h) // 2))
    border = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    bw = max(2, int(S * 0.012))
    r = int(S * 0.205)
    ImageDraw.Draw(border).rounded_rectangle([bw, bw, S - bw - 1, S - bw - 1],
                                             radius=r, outline=(228, 33, 28, 70), width=bw)
    plate.alpha_composite(border)
    plate = plate.resize((size, size), Image.LANCZOS)
    final = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    final.paste(plate, (0, 0), rounded_mask(size, circle=False))
    return final

def render_launch_logo(width, path):
    h = int(round(width / wordmark_aspect()))
    render_wordmark(width, h, solid(WHITE), pad_ratio=0.02).save(path)

# ---------- SVG 矢量稿 ----------
def save_svg(path, on_dark):
    paths, dots = wordmark_geometry()
    x0, y0, x1, y1 = ink_bounds(paths, dots)
    pad = 24
    vw, vh = x1 - x0 + pad * 2, y1 - y0 + pad * 2
    fill = '#FFFFFF' if on_dark else 'url(#miliRed)'
    out = ['<?xml version="1.0" encoding="UTF-8"?>',
           f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {vw:.1f} {vh:.1f}" width="{vw:.0f}" height="{vh:.0f}">',
           '  <title>mili 米粒</title>',
           '  <defs>',
           '    <linearGradient id="miliRed" x1="0" y1="0" x2="0" y2="1">',
           '      <stop offset="0" stop-color="#FF5240"/>',
           '      <stop offset="1" stop-color="#CC120C"/>',
           '    </linearGradient>',
           '  </defs>',
           f'  <g fill="none" stroke="{fill}" stroke-width="{SW:.0f}" stroke-linecap="round" stroke-linejoin="round">']
    for p in paths:
        d = 'M ' + ' L '.join(f'{x - x0 + pad:.1f},{y - y0 + pad:.1f}' for x, y in p)
        out.append(f'    <path d="{d}"/>')
    out.append('  </g>')
    out.append(f'  <g fill="{fill}">')
    for (x, y, r) in dots:
        out.append(f'    <circle cx="{x - x0 + pad:.1f}" cy="{y - y0 + pad:.1f}" r="{r:.0f}"/>')
    out.append('  </g>')
    out.append('</svg>')
    open(path, 'w', encoding='utf-8').write('\n'.join(out))

# ---------- 预览拼图 ----------
def on_bg(img, bg, pad=40):
    canvas = Image.new('RGBA', (img.width + pad * 2, img.height + pad * 2), bg)
    canvas.alpha_composite(img, (pad, pad))
    return canvas.convert('RGB')

def main():
    tmp = os.path.join(ROOT, 'design', '_preview')
    os.makedirs(tmp, exist_ok=True)
    assets = os.path.join(ROOT, 'assets')

    # 1) 应用内字标
    wm_dark  = render_wordmark(1200, int(round(1200 / wordmark_aspect())), solid(WHITE), pad_ratio=0.05)
    wm_light = render_wordmark(1200, int(round(1200 / wordmark_aspect())), RED_FILL(), pad_ratio=0.05)
    wm_dark.save(os.path.join(assets, 'app_logo.png'))
    wm_light.save(os.path.join(assets, 'app_logo_on_light.png'))

    # 2) 徽标
    badge_red    = render_badge(1024, style='red', circle=False)
    badge_circle = render_badge(1024, style='ring', circle=True)
    badge_light  = render_badge(1024, style='light', circle=False)
    badge_red.save(os.path.join(assets, 'app_logo_badge.png'))
    badge_circle.save(os.path.join(assets, 'app_logo_badge_circle.png'))
    badge_light.save(os.path.join(assets, 'app_logo_badge_light.png'))

    # 3) 安卓启动图与桌面图标
    res = os.path.join(ROOT, 'android', 'app', 'src', 'main', 'res')
    for d, scale in [('mdpi', 1), ('hdpi', 1.5), ('xhdpi', 2), ('xxhdpi', 3), ('xxxhdpi', 4)]:
        render_launch_logo(int(192 * scale), os.path.join(res, f'drawable-{d}', 'launch_logo.png'))
        render_badge(int(48 * scale), style='red').save(os.path.join(res, f'mipmap-{d}', 'ic_launcher.png'))

    # 4) 交付矢量稿
    svg_dir = os.path.join(os.path.dirname(ROOT), '交付', '品牌资源')
    os.makedirs(svg_dir, exist_ok=True)
    save_svg(os.path.join(svg_dir, 'mili-logo-on-dark.svg'), True)
    save_svg(os.path.join(svg_dir, 'mili-logo-on-light.svg'), False)

    # 5) 预览拼图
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
        for i, b in enumerate([badge_red, badge_circle, badge_light]):
            bb = b.resize((512, 512), Image.LANCZOS)
            sheet2.paste(bb, (i * 512, row_bg * 512), bb)
    sheet2.save(os.path.join(tmp, 'sheet_badge.png'))
    print('assets:', wm_dark.size, wm_light.size, 'aspect', round(wordmark_aspect(), 3))

if __name__ == '__main__':
    main()
