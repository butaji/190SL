# People strolling beside the road, from the CC0 "Human Base Meshes" bundle
# (Blender Studio). Needs Blender as a Python module (pip install bpy):
#   python tools/walkers.py BUNDLE.blend man|woman tex/people
# Output: walk_<sex>.bin, same layout as people.py, standing at the origin
# (+X left, +Y up, +Z forward), with two bones per vertex packed in the uv:
# u = first bone + its weight, v = second bone.
import bpy, sys, math, struct
import numpy as np
from mathutils import Vector as V3, noise
BUNDLE, SEX, OUT = sys.argv[1:4]
MAN = SEX == 'man'
L = dict(hip=(.092, .0, .885), knee=(.128, .005, .475), ankle=(.172, .05, .085), toe=(.225, -.11, .015),
    shoulder=(.185, .012, 1.345), elbow=(.300, .010, 1.085), tip=(.428, -.128, .722),
    waist=(0, .005, 1.02), neck=(0, .012, 1.395), head=(0, -.035, 1.47), top=(0, -.05, 1.684), eye=(.0329, -.1222, 1.5737)) if MAN else dict(
    hip=(.090, .0, .885), knee=(.103, .0, .475), ankle=(.124, .035, .09), toe=(.150, -.12, .015),
    shoulder=(.155, .015, 1.32), elbow=(.248, .022, 1.065), tip=(.408, -.088, .705),
    waist=(0, .0, 1.00), neck=(0, .0, 1.355), head=(0, -.035, 1.43), top=(0, -.05, 1.641), eye=(.0329, -.1220, 1.5344))
A = {k: np.array(v) for k, v in L.items()}
def sm(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def nz(p, f, o=0.): return noise.noise(V3((p[0] * f + o, p[1] * f, p[2] * f)))

bpy.ops.wm.open_mainfile(filepath=BUNDLE)
body = bpy.data.objects['GEO-body_male_realistic' if MAN else 'GEO-body_female_realistic']
for o in list(bpy.data.objects):
    if o is not body: bpy.data.objects.remove(o, do_unlink=True)
body.location = (0, 0, 0)
for m in list(body.modifiers):
    if m.type == 'MULTIRES': m.levels = m.render_levels = 0
# ---- bones, and heat weights from Blender
BONES = ['hips', 'chest', 'head', 'upperL', 'foreL', 'thighL', 'shinL', 'footL', 'upperR', 'foreR', 'thighR', 'shinR', 'footR']
arm = bpy.data.armatures.new('rig'); rig = bpy.data.objects.new('rig', arm)
bpy.context.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
def bone(n, a, b, s=1):
    e = arm.edit_bones.new(n); e.head = V3((a[0] * s, a[1], a[2])); e.tail = V3((b[0] * s, b[1], b[2]))
bone('hips', (0, 0, .87), A['waist']); bone('chest', A['waist'], A['neck']); bone('head', A['neck'], A['top'])
for sd, s in (('L', 1), ('R', -1)):
    bone('upper' + sd, A['shoulder'], A['elbow'], s); bone('fore' + sd, A['elbow'], A['tip'], s)
    bone('thigh' + sd, A['hip'], A['knee'], s); bone('shin' + sd, A['knee'], A['ankle'], s); bone('foot' + sd, A['ankle'], A['toe'], s)
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); rig.select_set(True)
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
me = body.data; N = len(me.vertices)
P = np.array([v.co for v in me.vertices]); NR = np.array([v.normal for v in me.vertices])
quads = [tuple(p.vertices) for p in me.polygons]
gi = {g.index: BONES.index(g.name) for g in body.vertex_groups if g.name in BONES}
W = np.zeros((N, 13))
for v in me.vertices:
    for g in v.groups:
        if g.group in gi: W[v.index, gi[g.group]] = g.weight
W[W.sum(1) == 0, 0] = 1; W /= W.sum(1, keepdims=True)
print('vertices', N, 'unweighted', int((W[:, 0] == 1).sum()))
armw = W[:, [3, 4, 8, 9]].sum(1); ax = np.abs(P[:, 0]); z = P[:, 2]
ad = A['elbow'] - A['shoulder']; Pm = np.c_[ax, P[:, 1:]]
along = (Pm - A['shoulder']) @ ad / (ad @ ad)                       # 0 shoulder, 1 elbow
isarm = armw > .5
ring = [set() for _ in range(N)]
for q in quads:
    for a, b in zip(q, q[1:] + q[:1]): ring[a].add(b); ring[b].add(a)

parts = []
def emit(nm, p, w, faces, color, tris):
    m = bpy.data.meshes.new(nm); m.from_pydata([tuple(v) for v in p], [], faces); o = bpy.data.objects.new(nm, m)
    bpy.context.collection.objects.link(o)
    for b in range(13):
        g = o.vertex_groups.new(name=BONES[b])
        for i in np.where(w[:, b] > .004)[0]: g.add([int(i)], float(w[i, b]), 'REPLACE')
    md = o.modifiers.new('t', 'TRIANGULATE'); n = sum(len(f) - 2 for f in faces)
    if n > tris: d = o.modifiers.new('d', 'DECIMATE'); d.ratio = tris / n; d.use_symmetry = False
    dg = bpy.context.evaluated_depsgraph_get(); dg.update(); r = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    for q in r.polygons: q.use_smooth = True
    co = [tuple(v.co) for v in r.vertices]; no = [tuple(v.normal) for v in r.vertices]; uv = []
    for v in r.vertices:
        s = sorted(((g.weight, g.group) for g in v.groups), reverse=True)[:2] or [(1., 0)]
        if len(s) < 2: s.append((0., s[0][1]))
        t = s[0][0] + s[1][0]; uv.append((s[0][1] + min(.996, s[0][0] / t), s[1][1]))
    T = [tuple(q.vertices) for q in r.polygons]
    parts.append((nm, co, no, uv, [color(np.array(c), np.array(k)) for c, k in zip(co, no)], T)); print(f'  {nm}: {len(T)} tris')
    bpy.data.objects.remove(o)
def pick(mask):
    """faces whose corners are all inside, reindexed"""
    f = [q for q in quads if all(mask[i] for i in q)]; u = np.unique(np.concatenate([np.array(q) for q in f])); k = {int(a): i for i, a in enumerate(u)}
    return u, [tuple(k[i] for i in q) for q in f]
def cloth(mask, off, loose, iters, hem=14):
    """a garment: the body pushed out, cut looser, then drawn smooth over the anatomy"""
    u, f = pick(mask); q = P[u] + NR[u] * off; q = loose(P[u], q)
    k = {int(a): i for i, a in enumerate(u)}; nb = [[k[j] for j in ring[a] if j in k] for a in u]
    for _ in range(iters):
        q = q * .45 + .55 * np.array([q[n].mean(0) for n in nb])
        d = ((q - P[u]) * NR[u]).sum(1); q += NR[u] * np.clip(off * .6 - d, 0, None)[:, None]
    edges = {}
    for a in f:
        for e in zip(a, a[1:] + a[:1]): e = tuple(sorted(e)); edges[e] = edges.get(e, 0) + 1
    rim = {}                                                          # draw the hems out of their stair steps
    for (a, b), n in edges.items():
        if n == 1: rim.setdefault(a, []).append(b); rim.setdefault(b, []).append(a)
    for _ in range(hem):
        new = {i: q[i] * .4 + .6 * q[n].mean(0) for i, n in rim.items()}
        for i, v in new.items(): q[i] = v
    return u, f, q
white = lambda dark, f: (lambda p, n: np.clip(np.array([1, 1, 1]) * (1 - dark * max(0, nz(p, f) + .2) - .10 * max(0, -n[2])), 0, 1))

# ---- skin
E = A['eye']; lipz = 1.497 if MAN else 1.461
def dG(q, c, s): return math.exp(-sum(((a - b) / k) ** 2 for a, b, k in zip(q, c, s)))
def skin(p, n):
    x, y, h = p; a = abs(x); c = np.array([.76, .54, .41] if MAN else [.80, .58, .46]) * (1 + .05 * nz(p, 45))
    if h > 1.4:
        lip = dG((x, y, h), (0, -.15, lipz + .004), (.024, .05, .0075)); c = c * (1 - lip) + lip * np.array([.60, .35, .29] if MAN else [.66, .17, .16])
        c = c * (1 - .28 * dG((a, y, h), (.033, -.125, E[2]), (.018, .03, .010)))
        c = c * (1 - .45 * dG((a, y, h), (.034, -.13, E[2] + .021), (.018, .04, .0042)))
        c = c + dG((a, y, h), (.05, -.10, E[2] - .04), (.025, .05, .02)) * np.array([.03, -.04, -.04])
    return np.clip(c, 0, 1)
def scalp(p):
    a, y, dz = np.abs(p[:, 0]), p[:, 1], p[:, 2] - E[2]
    front = dz - (.050 - .012 * (a / .05) ** 2); side = np.minimum(dz + .008, (y + .066) * 1.4 + np.maximum(0, dz - .030) * .8)
    v = np.where(y < -.055, np.maximum(np.minimum(front, 1), side), dz + np.where(y > 0, .06, .010))
    return np.where((a > .066) & (dz < .012) & (y > -.055) & (y < 0), -1, v)
sleeve = .80 if MAN else .45
top_on = np.where(isarm, along < sleeve, (z > (.955 if MAN else .97)) & (z < (1.408 if MAN else 1.352)) & ~((P[:, 1] < -.02) & (ax < .045) & (z > (1.365 if MAN else 1.295))))
low_on = ~isarm & (z < (1.045 if MAN else .52)) & (z > (.075 if MAN else 0)) if MAN else np.zeros(N, bool)
shoe_on = (W[:, [6, 7, 11, 12]].sum(1) > .5) & (z < (.11 if MAN else .075))
hair_on = (z > 1.45) & (scalp(P) > 0)
hide = np.where(isarm, along < sleeve - .12, (z > .93) & (z < (1.33 if MAN else 1.27)))
hide = hide | (~isarm & (z < .97) & (z > (.14 if MAN else .56))) | (shoe_on & (z < .06)) 
u, f = pick(~hide); emit('body', P[u], W[u], f, skin, 4600)
for s in (1, -1):
    c = np.array([s * E[0] * .985, E[1], E[2]]); v = []; t = []
    for j in range(9):
        for i in range(10): v.append(c + .0118 * np.array([math.sin(math.pi * j / 8) * math.cos(i * .62832), -math.cos(math.pi * j / 8), math.sin(math.pi * j / 8) * math.sin(i * .62832)]))
    for j in range(8):
        for i in range(10): a, b = j * 10 + i, j * 10 + (i + 1) % 10; t.append((a, b, b + 10, a + 10))
    w = np.zeros((90, 13)); w[:, 2] = 1
    emit('eyes', np.array(v), w, t, lambda p, n, c=c: np.array([.07, .05, .04]) if math.hypot(p[0] - c[0], p[2] - c[2]) < .0062 else np.array([.78, .75, .72]), 999)

# ---- clothes
def loose_top(b, q):
    a = (np.abs(b[:, 0]) > (.17 if MAN else .14))
    k = sm(1.30, 1.12, b[:, 2]) * ~a
    if MAN: q[:, 0] *= 1 + .05 * k; q[:, 1] = .01 + (q[:, 1] - .01) * (1 + .10 * k)
    fold = np.array([nz(p * np.array([1, 1, 2.2]), 13, 3) for p in b])
    return q + (q - np.c_[np.clip(q[:, 0], -.05, .05), np.zeros(len(q)), q[:, 2]]) * (.09 * fold * (1 if MAN else .4))[:, None]
u, f, q = cloth(top_on, .013 if MAN else .007, loose_top, 7, 5); emit('top', q, W[u], f, white(.10, 22), 1900)
if MAN:
    def loose_leg(b, q):
        s = np.sign(b[:, 0]); h = b[:, 2]
        cx = s * np.interp(h, [0, A['ankle'][2], A['knee'][2], A['hip'][2]], [A['ankle'][0], A['ankle'][0], A['knee'][0], A['hip'][0]])
        cy = np.interp(h, [0, A['ankle'][2], A['knee'][2], A['hip'][2]], [.03, .03, .012, 0])
        d = np.c_[q[:, 0] - cx, q[:, 1] - cy]; r = np.hypot(*d.T); R = np.interp(h, [.07, .45, .72, .9], [.098, .092, .096, .05]); q[:, :2] *= (1 + .10 * sm(.93, 1.0, h))[:, None]; q[:, 2] = np.minimum(q[:, 2], 1.02)
        fold = np.array([nz(p * np.array([1, 1, 2.6]), 10, 7) for p in b])
        r2 = np.maximum(r, R * (1 + .07 * fold)); q[:, :2] = np.c_[cx, cy] + d * (r2 / np.maximum(r, 1e-4))[:, None]; return q
    u, f, q = cloth(low_on, .013, loose_leg, 6); emit('bottom', q, W[u], f, white(.10, 18), 1500)
else:
    NU, NV = 48, 12; v = []; w = []; fs = []
    for j in range(NV + 1):
        t = j / NV; h = 1.005 - t * .50; rx = .150 + .15 * t ** .6; ry = .128 + .14 * t ** .65
        for i in range(NU):
            a = i / NU * 2 * math.pi; rip = 1 + .055 * t * math.cos(9 * a + .8 * math.sin(3 * a))
            v.append((rx * rip * math.cos(a), .012 + ry * rip * math.sin(a), h + .008 * t * math.cos(9 * a)))
            k = float(sm(.12, 1, t)) * .62; l = .5 + .5 * math.cos(a) * .9; ww = np.zeros(13); ww[0] = 1 - k; ww[5] = k * l; ww[10] = k * (1 - l); w.append(ww)
    for j in range(NV):
        for i in range(NU): a, b = j * NU + i, j * NU + (i + 1) % NU; fs.append((a, a + NU, b + NU, b))
    emit('bottom', np.array(v), np.array(w), fs, lambda p, n: np.array([1, 1, 1]) * (.86 + .14 * math.cos(9 * math.atan2(p[1], p[0]))), 9999)
def shoe(b, q): q[:, 2] = np.maximum(q[:, 2], 0) + .004; q[:, 1] -= .006 * (b[:, 1] < -.05); return q
u, f, q = cloth(shoe_on, .007, shoe, 9); q[:, 2] = np.maximum(q[:, 2], .001); emit('shoe', q, W[u], f, lambda p, n: np.array([.16, .10, .07]) * (.45 if p[2] < .014 else 1), 500)
def puff(b, q): return q + NR_h * np.array([.006 * nz(p, 30) + .003 * nz(p * np.array([4, 1, 1]), 40) for p in b])[:, None]
NR_h = NR[pick(hair_on)[0]]; u, f, q = cloth(hair_on, .013 if MAN else .017, puff, 2, 2)
tone = np.array([.17, .11, .075]) if MAN else np.array([.21, .13, .08])
emit('hair', q, W[u] * 0 + np.eye(13)[2], f, lambda p, n: tone * (1 + .55 * nz(p * np.array([5, 1, 1]), 38)), 900)
def lathe(nm, prof, c, sx, sy, color, tilt=0):
    n = 28; v = []; fs = []
    for r, h in prof:
        for i in range(n): a = i / n * 2 * math.pi; x, y = r * math.cos(a) * sx, r * math.sin(a) * sy; v.append((c[0] + x, c[1] + y + h * math.sin(tilt), c[2] + h * math.cos(tilt) - y * math.sin(tilt)))
    for j in range(len(prof) - 1):
        for i in range(n): a, b = j * n + i, j * n + (i + 1) % n; fs.append((a, b, b + n, a + n))
    emit(nm, np.array(v), np.tile(np.eye(13)[2], (len(v), 1)), fs, color, 9999)
hatc = (0, -.028, E[2] + .062)
lathe('hat', [(.150, -.012), (.146, -.004), (.118, .002), (.099, .006), (.098, .03), (.094, .068), (.078, .083), (.03, .078), (.001, .076)], hatc, .93, 1.1,
      lambda p, n: np.array([.80, .69, .46]) * (.86 + .14 * math.sin(p[2] * 900 + 40 * math.hypot(p[0], p[1] + .028) * 20)) if not hatc[2] + .004 < p[2] < hatc[2] + .036 else np.array([.10, .09, .09]), -.12)
if not MAN: lathe('hair', [(.001, -.034), (.026, -.026), (.037, 0), (.028, .024), (.001, .032)], (0, .098, E[2] - .005), 1, .8, lambda p, n: tone * (1 + .4 * nz(p, 60)))

groups = {}
for nm, p, n, uv, c, t in parts:
    g = groups.setdefault(nm, dict(p=[], n=[], uv=[], c=[], t=[])); o = len(g['p'])
    sw = lambda v: [(a[0], a[2], -a[1]) for a in v]
    g['p'] += sw(p); g['n'] += sw(n); g['uv'] += uv; g['c'] += list(c); g['t'] += [(a + o, b + o, k + o) for a, b, k in t]
out = bytearray(b'PPL3') + struct.pack('<I', len(groups))
for key, g in groups.items():
    p = np.array(g['p']); lo, hi = p.min(0), p.max(0); nv = len(p); idx = np.array(g['t'], '<u4').ravel()
    out += key.encode().ljust(8, b'\0') + struct.pack('<III6f', 0, nv, len(idx), *lo, *hi)
    out += np.round((p - lo) / np.maximum(hi - lo, 1e-6) * 65535).astype('<u2').tobytes() + (b'' if nv % 2 == 0 else b'\0\0')
    q = np.zeros((nv, 4), 'i1'); q[:, :3] = np.round(np.clip(np.array(g['n']), -1, 1) * 127); out += q.tobytes()
    out += np.array(g['uv'], '<f4').tobytes()
    q = np.zeros((nv, 4), 'u1'); q[:, :3] = np.round(np.clip(np.array(g['c']), 0, 1) * 255); out += q.tobytes() + idx.astype('<u4').tobytes()
open(f'{OUT}/walk_{SEX}.bin', 'wb').write(out)
print(SEX, 'tris', sum(len(g['t']) for g in groups.values()), 'KB', len(out) // 1024)
