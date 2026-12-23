# Dense leaf clusters: tex/trees/crown_atlas.webp from leaf_atlas.webp (CC0 scans).
# A leaf card is about 1.5 m wide. The scanned sprigs filled a card with a few
# hand-sized leaves; here many copies at their true scale are layered into a
# clump, dark inside and light on top, so a crown reads as thousands of leaves.
#   pip install pillow numpy; python tools/leaf_clusters.py
import math, random
import numpy as np
from PIL import Image
src = Image.open('tex/trees/leaf_atlas.webp').convert('RGBA')
N, C = 1024, 512
random.seed(1957)

def sprigs(cell):
    """Cut the cell into connected sprigs so copies do not carry straight edges."""
    x, y = (cell % 2) * C, (cell // 2) * C
    im = src.crop((x, y, x + C, y + C)); a = np.asarray(im)[..., 3] > 90
    small = a[::4, ::4]; lab = np.zeros(small.shape, int); n = 0; out = []
    for j in range(small.shape[0]):
        for i in range(small.shape[1]):
            if small[j, i] and not lab[j, i]:
                n += 1; st = [(j, i)]; lab[j, i] = n; pts = []
                while st:
                    p, q = st.pop(); pts.append((p, q))
                    for dp in (-1, 0, 1):
                        for dq in (-1, 0, 1):
                            u, v = p + dp, q + dq
                            if 0 <= u < small.shape[0] and 0 <= v < small.shape[1] and small[u, v] and not lab[u, v]: lab[u, v] = n; st.append((u, v))
                if len(pts) < 60: continue
                P = np.array(pts); j0, i0 = P.min(0) * 4; j1, i1 = P.max(0) * 4 + 4
                m = np.kron((lab == n).astype(np.uint8), np.ones((4, 4), np.uint8))[:C, :C]
                arr = np.asarray(im).copy(); arr[..., 3] = arr[..., 3] * m
                out.append(Image.fromarray(arr).crop((max(0, i0), max(0, j0), min(C, i1), min(C, j1))))
    return out

def cluster(cell, count, scale, spread, up=False, lumps=5):
    out = Image.new('RGBA', (C, C), (0, 0, 0, 0)); S = sprigs(cell)
    blobs = [(C / 2 + math.cos(k * 2.4) * C * .21 * (k > 0), C / 2 + math.sin(k * 2.4) * C * .21 * (k > 0), C * (.24 + .05 * random.random())) for k in range(lumps)]
    for k in range(count):
        t = k / count                       # 0 = deep inside, 1 = front
        bx, by, br = random.choice(blobs); a, r = random.random() * 6.283, br * math.sqrt(random.random()) * spread * (1.12 - .34 * t)
        s = random.choice(S); f = scale * (.75 + .5 * random.random())
        im = s.resize((max(3, int(s.width * f)), max(3, int(s.height * f))), Image.LANCZOS)
        im = im.rotate((random.random() - .5) * (70 if up else 360), Image.BICUBIC, expand=True)
        d = np.asarray(im).astype(float); sh = (.34 + .66 * t ** .8) * (.88 + .24 * random.random())
        d[..., :3] *= sh; im = Image.fromarray(np.clip(d, 0, 255).astype(np.uint8))
        x, y = int(bx + math.cos(a) * r - im.width / 2), int(by + math.sin(a) * r - im.height / 2)
        x = min(max(x, 3), C - 3 - im.width); y = min(max(y, 3), C - 3 - im.height)
        out.alpha_composite(im, (max(0, x), max(0, y)))
    return out

atlas = Image.new('RGBA', (N, N))
for cell, args in enumerate([dict(count=74, scale=.34, spread=1.18, lumps=8), dict(count=260, scale=.27, spread=1.0), dict(count=420, scale=.40, spread=1.0), dict(count=170, scale=.42, spread=1.05, up=True, lumps=6)]):
    atlas.paste(cluster(cell, **args), ((cell % 2) * C, (cell // 2) * C))
A = np.asarray(atlas).astype(float); al = A[..., 3:] / 255
# spread the leaf colour under the transparent pixels so mips do not go dark
rgb, w = A[..., :3] * al, al.copy(); acc, aw = rgb.copy(), w.copy()
for k in (1, 2, 4, 8, 16, 32):
    b = sum(np.roll(acc, s, ax) for s in (-k, k) for ax in (0, 1)); bw = sum(np.roll(aw, s, ax) for s in (-k, k) for ax in (0, 1))
    hole = aw < .02; acc = np.where(hole, b, acc); aw = np.where(hole, bw, aw)
col = acc / np.maximum(aw, 1e-4)
img = Image.fromarray(np.dstack([np.clip(col, 0, 255), A[..., 3]]).astype(np.uint8))
img.save('tex/trees/crown_atlas.webp', quality=86, method=6, exact=True)
alpha = A[..., 3] / 255; T = .31
print('coverage', [round(float((alpha[(i // 2) * C:(i // 2 + 1) * C, (i % 2) * C:(i % 2 + 1) * C] > .5).mean()), 3) for i in range(4)])
lv, sc = alpha, []
for _ in range(9):
    lo, hi = .2, 3.
    for _ in range(40):
        m = (lo + hi) / 2
        if (lv * m > T).mean() < (alpha > T).mean(): lo = m
        else: hi = m
    sc.append(round((lo + hi) / 2, 3)); h = lv.shape[0] // 2; lv = lv.reshape(h, 2, h, 2).mean(axis=(1, 3))
print('MIP_ALPHA', sc)
print('mean linear colour', [np.round(((col[(i // 2) * C:(i // 2 + 1) * C, (i % 2) * C:(i % 2 + 1) * C] / 255) ** 2.2)[alpha[(i // 2) * C:(i // 2 + 1) * C, (i % 2) * C:(i % 2 + 1) * C] > .5].mean(0), 3).tolist() for i in range(4)])
