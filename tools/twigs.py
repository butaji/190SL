# Leaf sheet, step 2: packs the renders of tools/twigs.js into two 2048 px
# sheets of 2 x 2 clumps: crown_atlas.webp (colour, cover) and crown_n.webp
# (RG: direction of each leaf, B: how open it is to the sky).
#   node tools/twigs.js DIR; python tools/twigs.py DIR    (pillow, numpy)
import sys
import numpy as np
from PIL import Image, ImageFilter
C, D = 1024, sys.argv[1]
# mean linear colour of the scanned clumps this sheet replaces, so that the
# light and colour balance of the woods stays as it was matched to photographs
MEAN = [[0.2057, 0.2037, 0.1404], [0.2897, 0.3116, 0.1368], [0.2705, 0.292, 0.1275], [0.1847, 0.1824, 0.1246]]
col = np.zeros((2 * C, 2 * C, 4), np.uint8); nor = np.full((2 * C, 2 * C, 3), 128, np.uint8)
def box(a, r):
    for ax in (0, 1):
        c = np.cumsum(np.pad(a, [(r + 1, r) if i == ax else (0, 0) for i in (0, 1)], mode='edge'), ax, dtype=np.float64)
        n = a.shape[ax]; a = (np.take(c, np.arange(2 * r + 1, n + 2 * r + 1), ax) - np.take(c, np.arange(0, n), ax)) / (2 * r + 1)
    return a
def spread(rgb, a):  # carry the colour of the edges out under the clear pixels
    acc, w = rgb * a[..., None], a.copy(); out = acc.copy(); ow = w.copy()
    for r in (1, 3, 9, 27, 81):
        bw = box(a, r) + 1e-6; b = np.dstack([box(rgb[..., i] * a, r) for i in range(3)]) / bw[..., None]
        need = (ow < .02) & (bw > 1e-3); out[need] = b[need]; ow[need] = 1
    keep = w >= .02; out[keep] = rgb[keep]
    return out
for k in range(4):
    c, n = (np.asarray(Image.open(f'{D}/{t}{k}.png').convert('RGBA')).astype(np.float64) / 255 for t in 'cn')
    a = c[..., 3]; h = n[..., 2] * a
    # leaves lying under others are in their shade: compare each height with its surroundings
    occ = np.zeros_like(a)
    for r, g in ((10, 2.6), (34, 2.2), (90, 1.5)):
        occ += np.clip(box(h, r) / np.maximum(box(a, r), .05) - n[..., 2], 0, .4) * g
    sky = np.exp(-1.5 * occ)
    rgb = c[..., :3] ** 2.2 * (0.42 + 0.58 * sky)[..., None]
    half = lambda x: x.reshape(C, 2, C, 2, -1).mean(axis=(1, 3)).squeeze()
    al = half(a); w = np.maximum(al, 1e-4)[..., None]
    rgb = half(rgb * a[..., None]) / w; nn = half(np.dstack([n[..., 0], n[..., 1], sky]) * a[..., None]) / w
    solid = al > .5; gain = np.array(MEAN[k]) / rgb[solid].mean(0)
    # the tint belongs to the leaves; wood and dead needles keep their brown
    green = np.clip((rgb[..., 1] - rgb[..., 0]) / np.maximum(rgb[..., 1], 1e-4) * 6 + .6, 0, 1)[..., None]
    rgb *= gain * green + gain.min() * .9 * (1 - green)
    y, x = (k // 2) * C, (k % 2) * C
    rgb = spread(rgb, al); nn = spread(nn, al); nn[al < .001] = np.where(nn[al < .001] == 0, .5, nn[al < .001])
    col[y:y + C, x:x + C, :3] = np.clip(rgb, 0, 1) ** (1 / 2.2) * 255; col[y:y + C, x:x + C, 3] = al * 255
    nor[y:y + C, x:x + C] = np.clip(nn, 0, 1) * 255
    print(k, 'cover', round(float(solid.mean()), 3))
Image.fromarray(col).save('tex/trees/crown_atlas.webp', quality=82, method=6, exact=True, alpha_quality=80)
Image.fromarray(nor).save('tex/trees/crown_n.webp', quality=78, method=6)
