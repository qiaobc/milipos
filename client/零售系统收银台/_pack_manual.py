# -*- coding: utf-8 -*-
"""打两个新包：可运行包（dist 全量）+ 完整源码包（源码+bin+dist+_innosetup，去 obj/_shot_tmp）。"""
import os, zipfile, shutil, datetime

PY = r"C:\Users\Linyi2023\WorkBuddy\米粒收银台前台"
REL = r"D:\米粒SAAS系统\release"
DATE = "20261012"
VER = "1.0.96"

def add_dir(zf, root, arc_root, exclude_dirs=(), exclude_exts=()):
    n = 0
    for cur, dirs, files in os.walk(root):
        # 修剪排除目录（就地过滤，避免深入）
        dirs[:] = [d for d in dirs if d not in exclude_dirs]
        for f in files:
            if any(f.endswith(e) for e in exclude_exts):
                continue
            full = os.path.join(cur, f)
            rel = os.path.relpath(full, arc_root)
            zf.write(full, rel)
            n += 1
    return n

# ---- 1. 可运行包 ----
run_zip = os.path.join(REL, f"聚财收银台C#前台_v{VER}_可运行包_{DATE}.zip")
with zipfile.ZipFile(run_zip, "w", zipfile.ZIP_DEFLATED) as zf:
    n = add_dir(zf, os.path.join(PY, "dist"), PY)  # arc root=源码根 → dist 下文件以 dist/xxx 归档
    # 上面的 arc_root 会导致条目带 dist 前缀，改为 dist 目录自身
zf.close()
# 重新来：可运行包应只含 dist 内文件，不带 dist 前缀
run_zip = os.path.join(REL, f"聚财收银台C#前台_v{VER}_可运行包_{DATE}.zip")
if os.path.exists(run_zip):
    os.remove(run_zip)
with zipfile.ZipFile(run_zip, "w", zipfile.ZIP_DEFLATED) as zf:
    dist_dir = os.path.join(PY, "dist")
    n = add_dir(zf, dist_dir, dist_dir)
print(f"[OK] 可运行包: {run_zip} ({n} 个文件, {os.path.getsize(run_zip)/1048576:.1f} MB)")

# ---- 2. 完整源码包 ----
src_zip = os.path.join(REL, f"聚财收银台C#前台_v{VER}_完整源码包_{DATE}.zip")
if os.path.exists(src_zip):
    os.remove(src_zip)
with zipfile.ZipFile(src_zip, "w", zipfile.ZIP_DEFLATED) as zf:
    n = add_dir(zf, PY, PY,
                exclude_dirs={"obj", "_shot_tmp", "安装包", ".vs", "bin", "dist"},
                exclude_exts=(".user",))
    # bin 保留 Release 发布产物（含 publish），但排除 Debug/obj
    bin_rel = os.path.join(PY, "bin")
    if os.path.isdir(bin_rel):
        n += add_dir(zf, bin_rel, PY,
                     exclude_dirs={"Debug", "obj"},
                     exclude_exts=(".pdb",))
    # dist 也打进源码包（旧包行为：dist 在包内）
    dist_dir = os.path.join(PY, "dist")
    if os.path.isdir(dist_dir):
        n += add_dir(zf, dist_dir, PY, exclude_exts=(".pdb",))
print(f"[OK] 完整源码包: {src_zip} ({n} 个文件, {os.path.getsize(src_zip)/1048576:.1f} MB)")
