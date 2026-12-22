# Builds tex/trees/leaf_atlas.webp (2x2 cells of 512 px) and tex/trees/bark*.jpg from Poly Haven CC0 scans.
# usage: python3 -I tools/leaf_atlas.py DOWNLOAD_DIR
#   DOWNLOAD_DIR holds pine_tree_01/ (twig_diff_1k.jpg, twig_alpha_1k.png, bark_diff_1k.jpg, bark_nor_gl_1k.jpg)
#   and island_tree_02/ (leaves_diff_1k.jpg, leaves_alpha_1k.png) as downloaded from dl.polyhaven.org.
import sys, os
import math, random
import numpy as np
from PIL import Image
from scipy import ndimage
D = os.path.join(sys.argv[1], '')
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'tex', 'trees', '')
rnd = random.Random(7)

def load_rgb(p): return np.asarray(Image.open(p).convert('RGB'), dtype=np.float32) / 255.0
def load_mask(p): return np.asarray(Image.open(p), dtype=np.float32) / 65535.0 if Image.open(p).mode == 'I;16' else np.asarray(Image.open(p).convert('L'), dtype=np.float32) / 255.0

def rgba_img(rgb, a): return Image.fromarray(np.dstack([np.clip(rgb, 0, 1), np.clip(a, 0, 1)]).__mul__(255).astype(np.uint8), 'RGBA')

# --- pine needle sprigs: the sprig sits on black padding; key alpha from brightness
pine = load_rgb(D + 'pine_tree_01/pine_tree_01_twig_diff_1k.jpg')
def sprig(box):
    x0, y0, x1, y1 = box
    c = pine[y0:y1, x0:x1]
    m = c.max(axis=2)
    a = np.clip((m - 0.075) / 0.09, 0, 1)
    lab, n = ndimage.label(a > 0.2)
    if n > 1:  # keep the largest connected piece (the sprig itself)
        sizes = ndimage.sum(np.ones_like(a), lab, range(1, n + 1))
        keep = np.isin(lab, 1 + np.argmax(sizes))
        a = np.where(keep | ndimage.binary_dilation(keep, iterations=3), a, 0)
    return c, a
sprigs = [sprig((20, 30, 236, 462)), sprig((636, 336, 962, 532))]

# --- broad leaves: alpha from the island tree leaf card mask, connected components
leafRGB = load_rgb(D + 'island_tree_02/island_tree_02_leaves_diff_1k.jpg')
leafA = load_mask(D + 'island_tree_02/island_tree_02_leaves_alpha_1k.png')
lab, n = ndimage.label(leafA > 0.5)
leaves = []
for sl, area in zip(ndimage.find_objects(lab), ndimage.sum(np.ones_like(leafA), lab, range(1, n + 1))):
    if area < 2500: continue
    y0, y1 = max(0, sl[0].start - 6), min(1024, sl[0].stop + 6)
    x0, x1 = max(0, sl[1].start - 6), min(1024, sl[1].stop + 6)
    leaves.append((leafRGB[y0:y1, x0:x1], np.clip(leafA[y0:y1, x0:x1] * 1.0, 0, 1)))
print('leaves', len(leaves), 'sprigs', [s[1].shape for s in sprigs])

def paste(canvas_rgb, canvas_a, rgb, a, cx, cy, ang, sx=1.0, sy=1.0, scale=1.0):
    """alpha-over an RGBA sprite (rgb, a) centred at (cx, cy) in a 512 cell, rotated by ang."""
    img = Image.fromarray(np.dstack([np.clip(rgb, 0, 1), np.clip(a, 0, 1)]).__mul__(255).astype(np.uint8), 'RGBA')
    w, h = img.size
    img = img.resize((max(2, int(w * scale * sx)), max(2, int(h * scale * sy))), Image.LANCZOS)
    img = img.rotate(ang, resample=Image.BICUBIC, expand=True)
    s = np.asarray(img, dtype=np.float32) / 255.0
    sh, sw = s.shape[:2]
    x0, y0 = int(cx - sw / 2), int(cy - sh / 2)
    for yy in range(max(0, -y0), min(sh, 512 - y0)):
        for_x0 = max(0, -x0); for_x1 = min(sw, 512 - x0)
        if for_x1 <= for_x0: continue
        ca = canvas_a[y0 + yy, x0 + for_x0:x0 + for_x1]
        sa = s[yy, for_x0:for_x1, 3]
        sc = s[yy, for_x0:for_x1, :3]
        out_a = sa + ca * (1 - sa)
        safe = np.maximum(out_a, 1e-4)
        canvas_rgb[y0 + yy, x0 + for_x0:x0 + for_x1] = (sc * sa[:, None] + canvas_rgb[y0 + yy, x0 + for_x0:x0 + for_x1] * (ca * (1 - sa))[:, None]) / safe[:, None]
        canvas_a[y0 + yy, x0 + for_x0:x0 + for_x1] = out_a

def cell():
    return np.zeros((512, 512, 3), np.float32), np.zeros((512, 512), np.float32)

cells = []
# 0: pine needle sprays, scattered and rotated (umbrella and stone pine crowns)
rgb, a = cell()
for i in range(20):
    src, sa = sprigs[i % 2]
    paste(rgb, a, src, sa, rnd.uniform(40, 472), rnd.uniform(40, 472), rnd.uniform(0, 360), scale=rnd.uniform(0.42, 0.62))
cells.append((rgb, a))
# 1: broad plane leaves, many lobed-looking overlapping leaves
rgb, a = cell()
for i in range(44):
    src, sa = leaves[i % len(leaves)]
    paste(rgb, a, src, sa, rnd.uniform(30, 482), rnd.uniform(30, 482), rnd.uniform(0, 360), scale=rnd.uniform(0.22, 0.36))
cells.append((rgb, a))
# 2: olive: narrow, silvery leaves on short twigs
rgb, a = cell()
for i in range(70):
    src, sa = leaves[(i * 3) % len(leaves)]
    paste(rgb, a, src, sa, rnd.uniform(20, 492), rnd.uniform(20, 492), rnd.uniform(-70, 70), sx=0.42, scale=rnd.uniform(0.16, 0.26))
cells.append((rgb, a))
# 3: cypress / garrigue: dense upward sprays (sprigs rotated near vertical)
rgb, a = cell()
for i in range(56):
    src, sa = sprigs[i % 2]
    ang = rnd.uniform(-38, 38) + (0 if i % 2 else 180)
    paste(rgb, a, src, sa, rnd.uniform(60, 452), rnd.uniform(60, 452), ang, scale=rnd.uniform(0.2, 0.3))
cells.append((rgb, a))

atlas_rgb = np.zeros((1024, 1024, 3), np.float32); atlas_a = np.zeros((1024, 1024), np.float32)
for i, (rgb, a) in enumerate(cells):
    x0, y0 = (i % 2) * 512, (i // 2) * 512   # image row 0 is the top; cards use v=1 at the top
    atlas_rgb[y0:y0 + 512, x0:x0 + 512] = rgb
    atlas_a[y0:y0 + 512, x0:x0 + 512] = a

# grey-ish colour with a little photo chroma: the tree vertex colour supplies the green
L = (atlas_rgb * [0.3, 0.59, 0.11]).sum(axis=2, keepdims=True)
col = L + (atlas_rgb - L) * 0.45
opaque = atlas_a > 0.5
target = 0.62
col = col * (target / max(1e-3, float(L[opaque].mean())))
# edge colour extension: opaque colour copied into the transparent area (no dark halos in mips)
idx = ndimage.distance_transform_edt(~opaque, return_distances=False, return_indices=True)
col = col[idx[0], idx[1]]
alpha = np.clip((atlas_a - 0.06) / 0.5, 0, 1)
img = Image.fromarray(np.dstack([np.clip(col, 0, 1), alpha]).__mul__(255).astype(np.uint8), 'RGBA')
img.save(OUT + 'leaf_atlas.webp', 'WEBP', quality=90, method=6)
print('atlas coverage per cell', [round(float((alpha[(i//2)*512:(i//2+1)*512,(i%2)*512:(i%2+1)*512]>0.5).mean()),3) for i in range(4)])

# --- bark: plated pine bark (CC0 Poly Haven pine_tree_01), re-encoded at 1k
bark = load_rgb(D + 'pine_tree_01/pine_tree_01_bark_diff_1k.jpg')
lin = bark ** 2.2
lin *= 0.3 / float(lin.mean())          # normalise to a mid grey-brown, like the other game maps
bark = np.clip(lin, 0, 1) ** (1 / 2.2)
Image.fromarray((bark * 255 + 0.5).astype(np.uint8)).save(OUT + 'bark.jpg', quality=84, optimize=True)
Image.open(D + 'pine_tree_01/pine_tree_01_bark_nor_gl_1k.jpg').convert('RGB').save(OUT + 'bark_n.jpg', quality=88, optimize=True)
# per-mip alpha scale: keeps the share of pixels above the alpha test (0.31) equal to mip 0
T = 0.31
def share(x): return float((x > T).mean())
levels = [alpha]
for _ in range(8):
    h = levels[-1].shape[0] // 2
    levels.append(levels[-1].reshape(h, 2, h, 2).mean(axis=(1, 3)))
scales = []
for lv in levels:
    lo, hi = 0.2, 3.0
    for _ in range(40):
        m = (lo + hi) / 2
        if share(lv * m) < share(alpha): lo = m
        else: hi = m
    scales.append(round((lo + hi) / 2, 3))
print('MIP_ALPHA', scales)
print('done')
