# Seated driver and passenger from the CC0 "Human Base Meshes" bundle (Blender
# Studio). Needs Blender as a Python module (pip install bpy):
#   python tools/people.py BUNDLE.blend man|woman tex/people
# Landmarks are measured on the meshes. Output: <sex>.bin, parts in car space
# (+X left, +Y up, +Z forward, metres; the seat centre is at x = 0.33).
import bpy, sys, math, struct
import numpy as np
from mathutils import Vector, Matrix, noise
from mathutils.bvhtree import BVHTree

BUNDLE, SEX, OUT = sys.argv[1:4]
MAN = SEX == 'man'
SEAT = 0.33
rng = np.random.default_rng(7)
V3 = Vector
# joints in the rest pose (left side), metres
L = dict(
    hip=(.092, .0, .885), knee=(.128, .005, .475), ankle=(.172, .05, .085), toe=(.225, -.11, .015),
    shoulder=(.185, .012, 1.345), elbow=(.300, .010, 1.085), wrist=(.386, -.078, .855),
    knuckle=(.416, -.105, .787), tip=(.428, -.128, .722),
    waist=(0, .005, 1.02), chest=(0, .02, 1.20), neck=(0, .012, 1.395), head=(0, -.035, 1.47), top=(0, -.05, 1.684),
    eye=(.0329, -.1222, 1.5737), neckline=1.385,
) if MAN else dict(
    hip=(.090, .0, .885), knee=(.103, .0, .475), ankle=(.124, .035, .09), toe=(.150, -.12, .015),
    shoulder=(.155, .015, 1.32), elbow=(.248, .022, 1.065), wrist=(.360, -.040, .838),
    knuckle=(.392, -.062, .770), tip=(.408, -.088, .705),
    waist=(0, .0, 1.00), chest=(0, .01, 1.17), neck=(0, .0, 1.355), head=(0, -.035, 1.43), top=(0, -.05, 1.641),
    eye=(.0329, -.1220, 1.5344), neckline=1.32,
)
L = {k: (V3(v) if isinstance(v, tuple) else v) for k, v in L.items()}
R = lambda v: V3((-v.x, v.y, v.z))
def car(p): return V3((p[0] + SEAT, p[2], -p[1]))
def bl(x, y, z): return V3((x - SEAT, -z, y))
def smooth(a, b, x):
    t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t)

bpy.ops.wm.open_mainfile(filepath=BUNDLE)
name = 'GEO-body_male_realistic' if MAN else 'GEO-body_female_realistic'
body = bpy.data.objects[name]
for o in list(bpy.data.objects):
    if o is not body: bpy.data.objects.remove(o, do_unlink=True)
body.location = (0, 0, 0)
me = body.data
N = len(me.vertices)

# ---- rest-pose sculpting: hands closed round a rim, a slimmer face ------------
co = np.array([v.co for v in me.vertices])
fs = np.zeros(len(me.polygons), int); me.attributes['.sculpt_face_set'].data.foreach_get('value', fs)
thumb = np.zeros(N, bool)
for p, k in zip(me.polygons, fs):
    if k in (80, 81, 82, 83): thumb[list(p.vertices)] = True
d = (L['tip'] - L['knuckle']).normalized()              # finger direction
across = V3((.0, -.077, .020)); across = (across - d * across.dot(d)).normalized()   # little finger to index
palm = d.cross(across).normalized()
if palm.x > 0: palm = -palm                               # palms face the thighs
HAND = Matrix((across, d, palm)).transposed()             # columns: width, fingers, palm
S0 = -.024 if MAN else -.012
GR = .021 if MAN else .012
def curl(side):
    """bend the fingers round the palm normal: a circle of radius rad after the knuckles"""
    rad, total = (.021, 3.9) if MAN else (.085, 1.0)
    D, K = np.array(d), np.array(L['knuckle']); P = np.array(palm)
    q = co.copy(); q[:, 0] *= side
    w = (q[:, 0] > .3) & (q[:, 2] < .9)
    s = (q - K) @ D; h = (q - K) @ P
    s0 = S0
    fi = w & ~thumb & (s > s0)
    if MAN:                                               # take out the relaxed finger curve first
        kf = np.polyfit(s[fi] - s0, h[fi], 3); mid = np.polyval(kf, np.clip(s - s0, 0, None)) - kf[-1]
        h = h - np.where(fi, mid, 0); q[fi] -= np.outer(mid[fi], P); print('finger curve', mid[fi].min().round(3), mid[fi].max().round(3), 'len', (s[fi] - s0).max().round(3), 'h', h[fi].min().round(3), h[fi].max().round(3))
    for i in np.where(w & (s > s0) & ~thumb)[0]:
        a = min(total, (s[i] - s0) / rad); extra = max(0, (s[i] - s0) - total * rad)
        c = K + D * s0 + P * rad
        base = q[i] - D * s[i] - P * h[i]                 # position across the hand
        r = rad - h[i]
        off = -P * math.cos(a) * r + D * math.sin(a) * r + (D * math.cos(a) + P * math.sin(a)) * extra
        q[i] = base + (c - K) + off
    if MAN:                                               # the thumb closes over the rim
        T0 = np.array([.366, -.118, .850])
        ax = Matrix.Rotation(math.radians(38), 3, across)
        for i in np.where(thumb & w)[0]:
            t = smooth(0, .05, np.linalg.norm(q[i] - T0)); m = np.array(V3(q[i] - T0).lerp(ax @ V3(q[i] - T0), t)) + T0
            q[i] = m + P * .012 * t
    q[:, 0] *= side
    co[w] = q[w]
curl(1); curl(-1)
if MAN:
    for i in range(N):
        x, y, z = co[i]
        if z > 1.43 and abs(x) < .1:
            low = 1 - smooth(1.50, 1.56, z)
            # leaner lower cheeks and a longer, defined jaw
            co[i, 0] *= 1 - .07 * low * smooth(1.43, 1.47, z) - .025
            brow = math.exp(-((z - 1.591) / .009) ** 2 - ((abs(x) - .028) / .020) ** 2) * (y < -.09); co[i, 1] -= .0035 * brow
            jaw = math.exp(-((z - 1.480) / .016) ** 2 - ((abs(x) - .056) / .014) ** 2 - ((y + .05) / .04) ** 2); co[i, 0] += math.copysign(.004, x) * jaw
            lip = math.exp(-((z - 1.501) / .010) ** 2 - (x / .026) ** 2) * (y < -.12); co[i, 1] += .0022 * lip
            chin = math.exp(-((z - 1.468) / .02) ** 2) * math.exp(-(x / .03) ** 2) * (y < -.1)
            co[i, 1] -= .005 * chin; co[i, 2] -= .008 * chin
            cheek = math.exp(-((z - 1.543) / .013) ** 2 - ((abs(x) - .052) / .016) ** 2) * (y < -.06)
            co[i, 0] += math.copysign(.0035, x) * cheek; co[i, 1] -= .002 * cheek
            nose = math.exp(-(x / .02) ** 2) * smooth(1.52, 1.54, z) * (1 - smooth(1.56, 1.585, z)) * (y < -.13)
            co[i, 0] *= 1 - .14 * nose
me.vertices.foreach_set('co', co.ravel()); me.update()
rest = co.copy()

# ---- armature ------------------------------------------------------------------
arm = bpy.data.armatures.new('rig'); rig = bpy.data.objects.new('rig', arm)
bpy.context.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
def bone(n, a, b, parent=None):
    e = arm.edit_bones.new(n); e.head = a; e.tail = b; e.use_connect = False
    if parent: e.parent = arm.edit_bones[parent]
hips = V3((0, .0, .885))
bone('hips', hips, L['waist']); bone('spine', L['waist'], L['chest'], 'hips'); bone('chest', L['chest'], L['neck'], 'spine')
bone('neck', L['neck'], L['head'], 'chest'); bone('head', L['head'], L['top'], 'neck')
for sd, m in (('L', lambda v: v), ('R', R)):
    mid = (L['elbow'] + L['wrist']) / 2
    bone('clav' + sd, m(V3((.03, .0, L['shoulder'].z + .02))), m(L['shoulder']), 'chest')
    bone('upper' + sd, m(L['shoulder']), m(L['elbow']), 'clav' + sd)
    bone('fore' + sd, m(L['elbow']), m(mid), 'upper' + sd); bone('twist' + sd, m(mid), m(L['wrist']), 'fore' + sd)
    bone('hand' + sd, m(L['wrist']), m(L['tip']), 'twist' + sd)
    bone('thigh' + sd, m(L['hip']), m(L['knee']), 'hips'); bone('shin' + sd, m(L['knee']), m(L['ankle']), 'thigh' + sd)
    bone('foot' + sd, m(L['ankle']), m(L['toe']), 'shin' + sd)
bpy.ops.object.mode_set(mode='OBJECT')
# heat weights are computed on a plain copy of the base mesh, with fingers welded to the hand
for m in list(body.modifiers):
    if m.type == 'MULTIRES': m.levels = m.render_levels = 0
bpy.ops.object.select_all(action='DESELECT'); body.select_set(True); rig.select_set(True)
bpy.ops.object.parent_set(type='ARMATURE_AUTO')
bones = [b.name for b in arm.bones]
W = np.zeros((N, len(bones)))
gi = {g.index: bones.index(g.name) for g in body.vertex_groups if g.name in bones}
for v in me.vertices:
    for g in v.groups:
        if g.group in gi: W[v.index, gi[g.group]] = g.weight
for sd, s in (('L', 1), ('R', -1)):                       # rigid hands
    p = rest.copy(); p[:, 0] *= s
    t = (p - np.array(L['wrist'])) @ np.array((L['knuckle'] - L['wrist']).normalized())
    for i in np.where((p[:, 0] > .3) & (p[:, 2] < .93) & (t > -.03))[0]:
        k = smooth(-.03, .012, t[i]); W[i] *= 1 - k; W[i, bones.index('hand' + sd)] += k
W /= np.maximum(W.sum(1, keepdims=True), 1e-6)
print('unweighted', int((W.sum(1) < .5).sum()))

# ---- pose: one matrix per bone, rest -> seated ----------------------------------
def aim(a0, b0, a1, b1, ref0=None, ref1=None):
    """rigid motion taking segment a0b0 to the line a1b1, ref0 turned to ref1"""
    def frame(d, r):
        y = d.normalized(); x = (r - y * r.dot(y)).normalized(); return Matrix((x, y, x.cross(y))).transposed()
    if ref0 is None: q = (b0 - a0).rotation_difference(b1 - a1).to_matrix()
    else: q = frame(b1 - a1, ref1) @ frame(b0 - a0, ref0).transposed()
    return Matrix.Translation(a1) @ q.to_4x4() @ Matrix.Translation(-a0)
def turn(M, rest_pivot, ang, axis=V3((1, 0, 0))):
    """child motion: follow the parent matrix, then rotate about the posed pivot"""
    p = M @ rest_pivot
    return Matrix.Translation(p) @ Matrix.Rotation(ang, 4, axis) @ Matrix.Translation(-p) @ M
M = {}
LEAN = .31
hip1 = bl(SEAT, .505, -.445)
M['hips'] = Matrix.Translation(hip1) @ Matrix.Rotation(-LEAN, 4, 'X') @ Matrix.Translation(-hips)   # lean back
if (M['hips'] @ L['neck']).y < hip1.y: M['hips'] = Matrix.Translation(hip1) @ Matrix.Rotation(LEAN, 4, 'X') @ Matrix.Translation(-hips)
back = 1 if (Matrix.Rotation(.1, 3, 'X') @ V3((0, 0, 1))).y > 0 else -1    # sign that leans backwards
M['spine'] = turn(M['hips'], L['waist'], -back * .06)
M['chest'] = turn(M['spine'], L['chest'], -back * .10)
M['neck'] = turn(M['chest'], L['neck'], -back * .10)
M['head'] = turn(M['neck'], L['head'], -back * .09)
if MAN: M['head'] = turn(M['head'], L['head'], .10, V3((0, 0, 1)))        # a glance towards the bend
def ik(S, W1, l1, l2, pole):
    dv = W1 - S; dist = min(dv.length, (l1 + l2) * .999); u = dv.normalized()
    a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist); h = math.sqrt(max(0, l1 * l1 - a * a))
    p = pole - S; p = (p - u * p.dot(u)).normalized()
    return S + u * a + p * h, S + u * dist
rep = {}
for sd, s, m in (('L', 1, lambda v: v), ('R', -1, R)):
    # legs
    hipj = M['hips'] @ m(L['hip'])
    ank = bl(SEAT + s * .13, .40, .33) if MAN else bl(SEAT + s * .075, .40, .30)
    l1, l2 = (L['knee'] - L['hip']).length, (L['ankle'] - L['knee']).length
    kn, ank = ik(hipj, ank, l1, l2, bl(SEAT + s * .16, 1.4, -.05))
    fwd = V3((0, -1, 0))
    M['thigh' + sd] = aim(m(L['hip']), m(L['knee']), hipj, kn, fwd, V3((0, 0, 1)))
    M['shin' + sd] = aim(m(L['knee']), m(L['ankle']), kn, ank, fwd, V3((0, -1, .6)))
    M['foot' + sd] = turn(M['shin' + sd], m(L['ankle']), back * .1)
    # arms
    M['clav' + sd] = turn(M['chest'], m(V3((.03, 0, L['shoulder'].z + .02))), s * -.05, V3((0, 0, 1)))
    sh = M['clav' + sd] @ m(L['shoulder'])
    H = HAND.copy()
    if s < 0: H = Matrix((R(across), R(d), R(palm))).transposed()
    if MAN:
        th = .30; c, sn = math.cos(.5), math.sin(.5)
        rad = V3((s * math.cos(th), math.sin(th) * c, math.sin(th) * sn)); nrm = V3((0, -sn, c)); tan = V3((-s * math.sin(th), math.cos(th) * c, math.cos(th) * sn))
        q = V3((SEAT, .87, 0)) + rad * .205
        b3 = lambda v: V3((v.x, -v.z, v.y))
        a = .50                                            # how far the hand sits outside the rim
        fd = (b3(nrm) * math.cos(a) + b3(tan) * math.sin(a) * .75 - b3(rad) * .12).normalized()
        pl = -b3(rad); pl = (pl - fd * pl.dot(fd)).normalized()
        rim = bl(*q)
        grip_rest = m(L['knuckle'] + d * S0 + palm * GR)
    else:
        fd = (V3((-s * .55, -.80, -.28))).normalized(); pl = V3((0, 0, -1)); pl = (pl - fd * pl.dot(fd)).normalized()
        rim = bl(SEAT + s * .055, .655, -.20); grip_rest = m(L['knuckle'] + palm * .012)
    ac = fd.cross(pl); 
    H1 = Matrix((ac, fd, pl)).transposed(); H0 = H.copy()
    H0 = Matrix((H.col[1].cross(H.col[2]), H.col[1], H.col[2])).transposed()
    rot = H1 @ H0.transposed()
    M['hand' + sd] = Matrix.Translation(rim) @ rot.to_4x4() @ Matrix.Translation(-grip_rest)
    wr = M['hand' + sd] @ m(L['wrist'])
    pole = bl(SEAT + s * .50, .45, -.45) if MAN else bl(SEAT + s * .50, .55, -.60)
    l1, l2 = (L['elbow'] - L['shoulder']).length, (L['wrist'] - L['elbow']).length
    el, wr2 = ik(sh, wr, l1, l2, pole)
    rep['wrist gap ' + sd] = round((wr2 - wr).length, 3)
    hinge0 = m(V3((1, 0, 0)) if False else (L['elbow'] - L['shoulder']).cross(L['wrist'] - L['elbow']).normalized())
    if s < 0: hinge0 = (m(L['elbow']) - m(L['shoulder'])).cross(m(L['wrist']) - m(L['elbow'])).normalized()
    hinge1 = (el - sh).cross(wr2 - el).normalized()
    M['upper' + sd] = aim(m(L['shoulder']), m(L['elbow']), sh, el, hinge0, hinge1)
    M['fore' + sd] = aim(m(L['elbow']), m(L['wrist']), el, wr2, hinge0, hinge1)
    # the lower forearm takes half of the hand's roll
    ax = (wr2 - el).normalized(); a0 = (M['fore' + sd].to_3x3() @ H0.col[2]); a1 = rot @ H0.col[2]
    a0 = (a0 - ax * a0.dot(ax)).normalized(); a1 = (a1 - ax * a1.dot(ax)).normalized()
    roll = math.atan2(ax.dot(a0.cross(a1)), a0.dot(a1)); rep['roll ' + sd] = round(math.degrees(roll))
    M['twist' + sd] = turn(M['fore' + sd], m(L['elbow']), roll * .6, ax)
    rep['bend ' + sd] = round(math.degrees((rot @ (m(L['knuckle']) - m(L['wrist']))).angle(wr2 - el)))
print(rep, 'eye', [round(x, 3) for x in car(M['head'] @ L['eye'])], 'top', round(car(M['head'] @ L['top']).y, 3))

for b in arm.bones:                                       # parents come first in the list
    pb = rig.pose.bones[b.name]; pb.matrix = M[b.name] @ b.matrix_local; bpy.context.view_layer.update()
for md in body.modifiers:
    if md.type == 'ARMATURE': md.use_deform_preserve_volume = True
for v in me.vertices:
    for g in body.vertex_groups: g.remove([v.index])
for g in body.vertex_groups:
    if g.name in bones:
        k = bones.index(g.name)
        for i in np.where(W[:, k] > 1e-4)[0]: g.add([int(i)], float(W[i, k]), 'REPLACE')
def evaluated(level):
    for md in body.modifiers:
        if md.type == 'MULTIRES': md.levels = level
    dg = bpy.context.evaluated_depsgraph_get(); dg.update()
    return bpy.data.meshes.new_from_object(body.evaluated_get(dg))
m0 = evaluated(0); m2 = evaluated(2)
P = np.array([v.co for v in m0.vertices]); P2 = np.array([v.co for v in m2.vertices[:N]]); NR = np.array([v.normal for v in m2.vertices[:N]])
print('level drift', np.abs(P2 - P).max().round(4))
P = P2
quads = [tuple(p.vertices) for p in me.polygons]
bvh = BVHTree.FromPolygons([V3(p) for p in P], quads)

# ---- mesh helpers ---------------------------------------------------------------
class Mesh:
    """triangles with rest and posed positions; clip() cuts along a smooth line in rest space"""
    def __init__(s, rest, pos, tris): s.r, s.p, s.t = np.array(rest, float), np.array(pos, float), np.array(tris, int)
    def clip(s, f):
        F = np.array([f(*q) for q in s.r]); r, p = list(s.r), list(s.p); out = []; cut = {}
        def mid(a, b):
            k = (min(a, b), max(a, b))
            if k not in cut:
                t = F[a] / (F[a] - F[b]); r.append(s.r[a] + (s.r[b] - s.r[a]) * t); p.append(s.p[a] + (s.p[b] - s.p[a]) * t); cut[k] = len(r) - 1
            return cut[k]
        for t in s.t:
            ins = [F[i] > 0 for i in t]
            if all(ins): out.append(tuple(t)); continue
            if not any(ins): continue
            poly = []
            for a, b in zip(t, np.roll(t, -1)):
                if F[a] > 0: poly.append(a)
                if (F[a] > 0) != (F[b] > 0): poly.append(mid(a, b))
            out += [(poly[0], poly[i], poly[i + 1]) for i in range(1, len(poly) - 1)]
        return Mesh(r, p, out).compact()
    def compact(s):
        u, inv = np.unique(s.t, return_inverse=True); return Mesh(s.r[u], s.p[u], inv.reshape(-1, 3))
    def nbrs(s):
        nb = [set() for _ in s.p]
        for a, b, c in s.t: nb[a] |= {b, c}; nb[b] |= {a, c}; nb[c] |= {a, b}
        return [list(x) for x in nb]
    def border(s):
        e = {}
        for t in s.t:
            for a, b in zip(t, np.roll(t, -1)): e[(a, b)] = 1
        return [(a, b) for a, b in e if (b, a) not in e]
    def normals(s):
        n = np.zeros_like(s.p); f = np.cross(s.p[s.t[:, 1]] - s.p[s.t[:, 0]], s.p[s.t[:, 2]] - s.p[s.t[:, 0]])
        for k in range(3): np.add.at(n, s.t[:, k], f)
        return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
tri = [t for q in quads for t in ([(q[0], q[1], q[2]), (q[0], q[2], q[3])] if len(q) == 4 else [q])]
skin_all = Mesh(rest, P, tri)

def armt(x, y, z):                                         # 0 shoulder .. 1 elbow .. 2 wrist, distance from the arm
    q = V3((abs(x), y, z)); best = (9, 0)
    for k, (a, b) in enumerate(((L['shoulder'], L['elbow']), (L['elbow'], L['wrist']))):
        u = b - a; t = (q - a).dot(u) / u.length_squared; tc = min(1, max(0, t)) if k == 0 else max(0, t)
        dd = (q - a - u * tc).length
        if dd < best[0]: best = (dd, k + tc)
    return best
def isarm(x, y, z): return abs(x) > (.19 if MAN else .16) and armt(x, y, z)[0] < .11 and (z < 1.16 or abs(x) > .2) and abs(x) > .17 + (1.16 - z) * .42
SLEEVE = 1.42 if MAN else .50
def f_top(x, y, z):
    a = (SLEEVE - armt(x, y, z)[1]) * .27 if isarm(x, y, z) else 1
    nk = L['neckline'] + .036 - z + (.040 * smooth(-.03, .05, y) if MAN else .02 * smooth(-.02, .05, y))
    if MAN and y < 0: nk = min(nk, max((abs(x) - .008) * .62 - (z - 1.262) * .30, 1.262 - z))      # the open collar
    if not MAN: nk = min(nk, 1.30 - z + abs(x) * .62) if y < 0 else nk
    return min(a, nk, z - .905, 1)
def cloth(m, off, iters, fold, keep):
    """relax a copy of the body into cloth: smooth away anatomy, stay outside the skin, then fold"""
    nb = m.nbrs(); bd = {i for e in m.border() for i in e}; p = m.p + m.normals() * off
    for it in range(iters):
        q = p.copy()
        for i, n in enumerate(nb):
            if i in bd: n = [j for j in n if j in bd] or n
            q[i] = p[i] + (p[n].mean(0) - p[i]) * .55
        p = q
        if it % 4 == 3 or it == iters - 1:
            for i in range(len(p)):
                h, n, _, _ = bvh.find_nearest(V3(p[i]))
                dd = (V3(p[i]) - h).dot(n)
                if dd < keep: p[i] += np.array(n) * (keep - dd)
    m.p = p; n = m.normals()
    for i in range(len(p)): p[i] += n[i] * fold(*m.r[i])
    m.p = p; return m
def ridge(v): return (1 - abs(noise.noise(v)) * 2.2) ** 2
def fold_top(x, y, z):
    dd, t = armt(x, y, z)
    if isarm(x, y, z):
        k = math.exp(-((t - 1) / .28) ** 2)
        return (.0045 * k + .0018) * (ridge(V3((x * 9, y * 9, z * 34 + 3))) - .45) + .002 * (t > SLEEVE - .12)
    low = 1 - smooth(1.0, 1.16, z)
    pit = math.exp(-((abs(x) - .16) ** 2 + (z - 1.27) ** 2) / .006)
    return (.006 + .006 * low) * (ridge(V3((x * 6, y * 6, z * 21 + abs(x) * 9))) - .45) + .004 * pit * (ridge(V3((x * 30 + z * 22, y * 8, z * 10))) - .4)
def hem(m, depth=.0035):
    """turn the open edges in towards the skin, so cloth has a thickness"""
    n = m.normals(); r, p, t = list(m.r), list(m.p), list(map(tuple, m.t)); idx = {}
    for a, b in m.border():
        for i in (a, b):
            if i not in idx: r.append(m.r[i]); p.append(m.p[i] - n[i] * depth); idx[i] = len(p) - 1
        t += [(b, a, idx[a]), (b, idx[a], idx[b])]
    return Mesh(r, p, t)

parts = []
def emit(nm, mat, m, color, normals=None, uv=None):
    n = m.normals() if normals is None else normals
    parts.append((nm, mat, [car(p) for p in m.p], [V3((q[0], q[2], -q[1])) for q in n], uv if uv is not None else [(0, 0)] * len(m.p), [color(i) for i in range(len(m.p))], m.t))
def strip(rows, close=False):
    """quads between rows of points"""
    p = [q for r in rows for q in r]; w = len(rows[0]); t = []
    for i in range(len(rows) - 1):
        for j in range(w - 1): a = i * w + j; t += [(a, a + 1, a + w), (a + 1, a + w + 1, a + w)]
    return Mesh(p, p, t)

# ---- skin -----------------------------------------------------------------------
E = L['eye']
def dG(q, c, s): return math.exp(-sum(((a - b) / k) ** 2 for a, b, k in zip(q, c, s)))
lipz = 1.497 if MAN else 1.461
def skin_color(q):
    x, y, z = q; ax = abs(x)
    c = np.array([.83, .625, .50] if MAN else [.80, .59, .47])
    c *= 1 + .05 * noise.noise(V3((x, y, z)) * 45) + .03 * noise.noise(V3((x, y, z)) * 160)
    blush = dG((ax, y, z), (.045, -.11, E.z - .042), (.025, .05, .02)) + .8 * dG((x, y, z), (0, -.16, E.z - .035), (.016, .03, .014)) + dG((ax, y, z), (.082, -.02, E.z - .02), (.012, .04, .035))
    c += blush * np.array([.03, -.045, -.04])
    face = y < -.09
    lip = dG((x, y, z), (0, -.15, lipz + .004), (.024, .05, .0075)) if face else 0
    c = c * (1 - lip) + lip * np.array([.63, .38, .31] if MAN else [.66, .16, .15])
    sock = dG((ax, y, z), (.033, -.125, E.z), (.017, .03, .010)); c *= 1 - .22 * sock
    if MAN:                                                # shaved beard shadow
        beard = smooth(1.44, 1.46, z) * (1 - smooth(1.507, 1.522, z)) * smooth(-.03, -.07, y) if y < -.03 else 0
        c = c * (1 - .16 * beard * (1 - lip)) + np.array([-.01, .0, .01]) * beard
    if scalp(q) > 0: c = c * .0 + np.array([.13, .085, .055])
    return tuple(np.clip(c, 0, 1))
def scalp(q):
    """positive inside the hairline"""
    x, y, z = q; ax = abs(x); dz = z - E.z
    front = dz - (.066 - .012 * (ax / .05) ** 2)           # forehead
    temple = min(dz + .008, (y + .066) * 1.4 + max(0, dz - .030) * .8)   # sideburn line
    ear = ax > .066 and dz < .012 and -.055 < y < .0
    nape = dz + (.045 if y > .0 else .010)
    if z < L['head'].z: return -1
    side = temple
    v = max(min(front, 1), side) if y < -.055 else nape
    return -1 if ear else v
skin = Mesh(rest, P, tri)
f_cov = f_top
keepf = lambda x, y, z: max(-f_cov(x, y, z) + .012, .905 - z if z < .9 and not isarm(x, y, z) and z > .5 else -1) if z > .62 or isarm(x, y, z) else (-1 if MAN else (.60 - z if z > .3 else 1))
covered = np.array([keepf(*q) for q in rest]) < 0
sel = [t for t in tri if not all(covered[i] for i in t)]
u, inv = np.unique(np.array(sel), return_inverse=True)
sk = Mesh(rest[u], P[u], inv.reshape(-1, 3))
emit('body', 0, sk, lambda i: skin_color(sk.r[i]), normals=NR[u])

# ---- eyeballs --------------------------------------------------------------------
Hm = M['head']
def head_mesh(nm, mat, vf, col):
    v, t = vf; p = [Hm @ V3(q) for q in v]; m = Mesh(v, p, t); emit(nm, mat, m, lambda i: col(V3(v[i])))
def ball(c, r, nu=16, nv=12):
    v = [c + V3((r * math.sin(math.pi * j / nv) * math.cos(2 * math.pi * i / nu), -r * math.cos(math.pi * j / nv), r * math.sin(math.pi * j / nv) * math.sin(2 * math.pi * i / nu))) for j in range(nv + 1) for i in range(nu)]
    v = [c + (q - c) for q in v]; t = []
    for j in range(nv):
        for i in range(nu):
            a, b = j * nu + i, j * nu + (i + 1) % nu; t += [(a, b, a + nu), (b, b + nu, a + nu)]
    return v, t
for s in (1, -1):
    c = V3((s * E.x * (.975 if MAN else 1), E.y, E.z)); c0 = c.copy()
    def ec(q, c0=c0):
        a = math.hypot(q.x - c0.x, q.z - c0.z)
        if q.y > c0.y: return (.8, .77, .74)
        return (.03, .03, .03) if a < .0024 else ((.33, .45, .55) if a < .006 else (.84, .81, .78))
    head_mesh('eyes', 0, ball(c, .0118, 14, 18), ec)

# ---- sunglasses: measured from the eyes, nose bridge and ears ----------------------
def outline(k, n=28):
    pts = []
    for i in range(n):
        a = 2 * math.pi * i / n; c, sn = math.cos(a), math.sin(a)
        e = .74 if MAN else .85
        x = math.copysign(abs(c) ** e, c) * (.0255 if MAN else .0270); z = math.copysign(abs(sn) ** e, sn) * (.0185 if MAN else .0205)
        x *= 1 + .10 * sn; z += (.0035 if MAN else .006) * max(0, c) ** 2 * (sn > 0)
        pts.append((x * k, z * k))
    return pts
fr_v, fr_t, ln_v, ln_t = [], [], [], []
GY = E.y - .031; GZ = E.z - .001
for s in (1, -1):
    cx = s * .0335; wrap = lambda x: .0025 + 2.6 * max(0, abs(x) - .02) ** 2 * 1.5
    rings = []
    for k, dy in ((1.0, -.0018), (1.17, -.0022), (1.17, .0022), (1.0, .0018)):
        rings.append([V3((cx + s * x, GY + dy + wrap(cx + s * x), GZ + z)) for x, z in outline(k)])
    o = len(fr_v); n = len(rings[0]); fr_v += [q for r in rings for q in r]
    for j in range(4):
        for i in range(n):
            a, b = o + j * n + i, o + j * n + (i + 1) % n; c, dd = o + ((j + 1) % 4) * n + (i + 1) % n, o + ((j + 1) % 4) * n + i
            fr_t += [(a, b, c), (a, c, dd)] if s > 0 else [(a, c, b), (a, dd, c)]
    o = len(ln_v); cc = V3((cx, GY + wrap(cx) - .0015, GZ)); ln_v += [cc] + [V3((cx + s * x, GY + wrap(cx + s * x), GZ + z)) for x, z in outline(1.02)]
    ln_t += [(o, o + 1 + i, o + 1 + (i + 1) % n) if s > 0 else (o, o + 1 + (i + 1) % n, o + 1 + i) for i in range(n)]
def bar(path, w, h):
    o = len(fr_v)
    for q in path: 
        for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1)): fr_v.append(V3(q) + V3((a * w, 0, b * h)) if abs(path[0][0] - path[-1][0]) < .02 or True else 0)
    for i in range(len(path) - 1):
        for j in range(4):
            a, b = o + i * 4 + j, o + i * 4 + (j + 1) % 4; fr_t.extend([(a, b, b + 4), (a, b + 4, a + 4)])
for s in (1, -1):
    ex = max(abs(q[0]) for q in rest if abs(q[2] - E.z) < .008 and -.05 < q[1] < -.0) if False else .0765
    bar([(s * .0635, GY + .008, GZ + .010), (s * .0745, GY + .018, GZ + .010), (s * .0785, -.09, GZ + .009), (s * .0795, -.03, GZ + .006), (s * .079, -.008, GZ + .001), (s * .077, .006, GZ - .018)], .0013, .0028)
bar([(-.0085, GY - .0005, GZ + .008), (0, GY - .003, GZ + .010), (.0085, GY - .0005, GZ + .008)], .0016, .0024)
head_mesh('frame', 5, (fr_v, fr_t), lambda q: (.10, .055, .03))
head_mesh('lens', 3, (ln_v, ln_t), lambda q: (.05, .05, .05))

# ---- hair: strand cards laid along the skull ---------------------------------------
rest_bvh = BVHTree.FromPolygons([V3(p) for p in rest], quads)
def lay(root, flow, length, width, lift, seg=5, jitter=0., droop=0.):
    """a ribbon that follows the skull from root along flow(point), lifted off the scalp"""
    p = V3(root); rows = []; u = rng.random() * .75; step = length / seg
    for i in range(seg + 1):
        h, n, _, dist = rest_bvh.find_nearest(p); t = i / seg
        if (p - h).dot(n) < 0: p = h.copy()
        g = V3(flow(h)); g = g - n * g.dot(n); g = g.normalized() if g.length > 1e-4 else V3((0, 1, 0))
        up = lift * math.sin(min(1, t * 1.7 + .22) * math.pi / 2) * (1 - .55 * t * t)
        q = h + n * (up + .002); side = g.cross(n).normalized(); w = width * (1 - .45 * t) / 2
        rows.append((q - side * w + n * .0015, q + n * .0032 * (1), q + side * w + n * .0015, u, t, n))
        p = h + g * step + V3((0, 0, -droop * t * step)) + side * jitter * step * rng.normal()
    return rows
hv, hn, huv, hc, ht = [], [], [], [], []
def ribbon(rows, tone, move=Hm):
    o = len(hv); R3 = Hm.to_3x3()
    for a, b, c, u, t, n in rows:
        nn = (R3 @ n).normalized(); ac = (R3 @ (c - a)).normalized()
        for q, x in ((a, 0), (b, .5), (c, 1)):
            hv.append(move @ q); hn.append((nn + ac * (x - .5) * .8).normalized()); huv.append((u + x * .25, 1 - t)); k = tone * (.8 + .4 * t); hc.append(tuple(min(1, k * z) for z in (.36, .235, .15)))
    for i in range(len(rows) - 1):
        for j in range(2): a = o + i * 3 + j; ht.extend([(a, a + 1, a + 3), (a + 1, a + 4, a + 3)])
if MAN:
    PART = .034                                             # parting on his left
    def flow(h):
        x, y, z = h; top = smooth(E.z + .05, E.z + .085, z)
        s = 1 if x > PART else -1
        # up and back from the forehead, combed over from the parting, down at the sides and nape
        a = V3((-.55 if x < PART else .7, .95, .25 if y < -.09 else -.1)); b = V3((0, .75, -.75 if y > -.04 else -.35))
        return a * top + b * (1 - top)
    pts = [V3(q) for q in rest if scalp(q) > .002 and q[2] > E.z - .05]
    order = sorted((pts[i] for i in rng.integers(0, len(pts), 460)), key=lambda q: q.z)   # nape first, crown on top
    for q in order:
        q = q + V3(rng.normal(0, .004, 3)); topk = smooth(E.z + .04, E.z + .09, q.z)
        ribbon(lay(q, flow, (.014 + .024 * smooth(E.z - .02, E.z + .035, q.z)) + .052 * topk * 1 + rng.random() * .012 * topk, .015 + .013 * topk, .0025 + .0165 * topk + (.007 if q.y < -.085 else 0) * topk, jitter=.12), .75 + rng.random() * .5)
    for i in range(40):                                     # the front, lifted into a soft quiff
        x = -.055 + .105 * i / 39 + rng.normal(0, .002)
        ribbon(lay((x, -.125, E.z + .066 - .010 * (x / .05) ** 2), flow, .085 + rng.random() * .02, .018, .026 + .006 * rng.random(), jitter=.1), .8 + rng.random() * .5)
else:
    for i in range(110):                                    # a side-swept fringe below the scarf
        k = rng.random(); s = 1 if rng.random() < .35 else -1; o = .020
        x = o + s * (.075 if s < 0 else .050) * k
        rt = rest_bvh.ray_cast(V3((x, -.4, E.z + .072 - .034 * k * k)), V3((0, 1, 0)))[0] or V3((x, -.06, E.z + .04))
        ribbon(lay(rt, lambda h, s=s: (s * .95, .35, -.30), .050, .013, .010, jitter=.08), .8 + rng.random() * .4)
hm = Mesh(hv, hv, ht); emit('hair', 2, hm, lambda i: hc[i], normals=hn, uv=huv)
if MAN:                                                     # the loose lock on the forehead, hinged in the game
    hv, hn, huv, hc, ht = [], [], [], [], []
    for i in range(7):
        x = -.020 + .0045 * i + rng.normal(0, .001)
        ribbon(lay((x, -.122, E.z + .070), lambda h: (-.55, -.25, -.9), (.022 + .020 * math.sin(i / 6 * 3.1)) , .0075, .009, seg=6, jitter=.08), .8 + rng.random() * .4)
    lk = Mesh(hv, hv, ht); emit('lock', 2, lk, lambda i: hc[i], normals=hn, uv=huv)
    print('HINGE', [round(k, 4) for k in car(Hm @ V3((-.01, -.120, E.z + .072)))])
# eyebrows: short strands
hv, hn, huv, hc, ht = [], [], [], [], []
for s in (1, -1):
    for i in range(34 if MAN else 22):
        k = i / (33 if MAN else 21); x = .013 + .037 * k; z = E.z + .0215 + .0045 * math.sin(k * 2.3) - .003 * k
        if MAN: z = E.z + .0165 + .0035 * math.sin(k * 2.0) - .002 * k + rng.normal(0, .0013)
        rt = rest_bvh.ray_cast(V3((s * x, -.4, z)), V3((0, 1, 0)))[0]
        ribbon([(a + g, b + g, c + g, u, t, n) for (a, b, c, u, t, n) in lay(rt, lambda h, s=s: (s * 1, .2, .30 - .6 * k), .012, .0042 if MAN else .0030, .0, seg=3) for g in (n * -.0030,)], .60)
bm = Mesh(hv, hv, ht); emit('brows', 2, bm, lambda i: hc[i], normals=hn, uv=huv)

# ---- clothes --------------------------------------------------------------------
top = cloth(skin_all.clip(f_top), .013 if MAN else .007, 40 if MAN else 20, fold_top if MAN else (lambda *q: .5 * fold_top(*q)), .0055)
shirt_col = (.90, .885, .85) if MAN else (.86, .80, .70)
top_edge = top
tp = hem(top); emit('top', 1, tp, lambda i: shirt_col)
if MAN:
    def f_plk(x, y, z): return -1 if y > -.02 or isarm(x, y, z) else min(.0135 - abs(x - .004), 1.268 - z, z - .95)
    pk = skin_all.clip(f_plk); tb = BVHTree.FromPolygons([V3(q) for q in top.p], [tuple(map(int, t)) for t in top.t])
    for i in range(len(pk.p)): h, n, _, _ = tb.find_nearest(V3(pk.p[i])); pk.p[i] = np.array(h + n * .0022)
    emit('placket', 1, hem(pk, .003), lambda i: shirt_col)
    for k in range(4):
        zb = 1.235 - .078 * k; i = min(range(N), key=lambda j: abs(rest[j][0]) + abs(rest[j][2] - zb) + (9 if rest[j][1] > 0 else 0))
        h, n, _, _ = tb.find_nearest(V3(P[i])); h = h + n * .0035; a = n.orthogonal().normalized(); b = n.cross(a)
        v = [h + n * .0014] + [h + (a * math.cos(j * math.pi / 5) + b * math.sin(j * math.pi / 5)) * .0052 for j in range(10)]
        emit('button', 5, Mesh(v, v, [(0, 1 + j, 1 + (j + 1) % 10) for j in range(10)]), lambda i: (.80, .77, .68))
    # rolled cuffs: a doubled band at the sleeve end
    for s in (1, -1):
        a, b = L['elbow'], L['wrist']; u = (b - a); f = SLEEVE - 1
        def band(x, y, z, s=s):
            if x * s < .2 or not isarm(x, y, z): return -1
            t = armt(x, y, z)[1]; return min(t - (SLEEVE - .13), SLEEVE + .004 - t) * .27
        cb = skin_all.clip(band); cb = cloth(cb, .015, 10, lambda *q: .0015 * noise.noise(V3(q) * 60), .0135); emit('cuff', 1, hem(cb, .006), lambda i: shirt_col)
    # collar: stands at the neck, folds over, ends in two points at the open front
    TH = []
    for i in range(41):
        k = i / 40 * 2 - 1; a = k * 2.62                     # angle from the nape, left to right
        dirv = V3((math.sin(a), math.cos(a), 0)); c = V3((0, .008 - .02 * abs(k) ** 3, 0))
        z0 = L['neckline'] + .066 - .100 * abs(k) ** 1.8
        h = rest_bvh.ray_cast(V3((c.x, c.y, z0)) + dirv * .3, -dirv)[0] or V3((c.x, c.y, z0)) + dirv * .07
        h = h + dirv * .007
        tipk = smooth(.80, 1.0, abs(k)); fall = .042 + .028 * tipk; out = .020 + .010 * tipk
        up = .024 * (1 - .6 * tipk)
        fwd = V3((math.copysign(.012, k) * tipk, -.010 * tipk, 0))
        row = [h + V3((0, 0, -.006)), h + dirv * .001 + V3((0, 0, up * .7)), h + dirv * .004 + V3((0, 0, up)), h + dirv * .008 + V3((0, 0, up * .85)),
               h + dirv * (.008 + out * .5) + fwd * .5 + V3((0, 0, up * .85 - fall * .5)), h + dirv * (.008 + out) + fwd + V3((0, 0, up * .85 - fall))]
        TH.append([M['chest'] @ q for q in row])
    cl = strip(TH); emit('collar', 1, cl, lambda i: shirt_col)
def f_low(x, y, z):
    if isarm(x, y, z): return -1
    lo = z - .105 if MAN else z - .50
    return min(lo, .962 - z)
def fold_low(x, y, z):
    lap = math.exp(-((z - .84) / .07) ** 2); kn = math.exp(-((z - .47) / .07) ** 2)
    return (.002 + .004 * lap + .003 * kn) * (ridge(V3((abs(x) * 12, y * 12, z * 26 + abs(x) * 20))) - .45)
low = cloth(skin_all.clip(f_low), .014, 34, fold_low, .009)
low_col = (.70, .625, .50) if MAN else shirt_col
emit('bottom', 1, hem(low), lambda i: low_col)
if MAN:                                                     # belt
    f_belt = lambda x, y, z: -1 if isarm(x, y, z) else min(z - .938, .966 - z)
    bt = cloth(skin_all.clip(f_belt), .020, 8, lambda *q: 0, .018); emit('belt', 5, hem(bt, .005), lambda i: (.16, .085, .045))
    # wrist watch on the left arm: leather strap and steel case
    a = V3(L['wrist']) + (L['elbow'] - L['wrist']) * .10
    ws = skin_all.clip(lambda x, y, z: -1 if x < .3 else .0075 - abs((V3((x, y, z)) - a).dot((L['wrist'] - L['elbow']).normalized())))
    ws.p = ws.p + ws.normals() * .003; emit('strap', 5, hem(ws, .003), lambda i: (.13, .07, .04))
def f_shoe(x, y, z): return .098 - z if not isarm(x, y, z) else -1
sh = cloth(skin_all.clip(f_shoe), .008, 22, lambda *q: 0, .004)
sm_ = bpy.data.meshes.new('shoe'); sm_.from_pydata([tuple(q) for q in sh.p], [], [tuple(map(int, t)) for t in sh.t]); so = bpy.data.objects.new('shoe', sm_); bpy.context.collection.objects.link(so)
dm = so.modifiers.new('d', 'DECIMATE'); dm.ratio = .16; dg = bpy.context.evaluated_depsgraph_get(); sm_ = bpy.data.meshes.new_from_object(so.evaluated_get(dg)); sm_.calc_loop_triangles()
q_ = [v.co[:] for v in sm_.vertices]; sh = Mesh(q_, q_, [t.vertices[:] for t in sm_.loop_triangles]); emit('shoes', 5, sh, lambda i: (.20, .11, .06) if MAN else (.75, .68, .58))

if not MAN:
    # headscarf: a shell with room for the hair, from the hairline to under the chin
    C = V3((0, -.026, E.z + .012)); NA, NB = 72, 40; rad = np.zeros((NB, NA)); dirs = {}
    for b in range(NB):
        for a in range(NA):
            po = math.radians(2 + 148 * b / (NB - 1)); az = 2 * math.pi * a / NA
            u = V3((math.sin(po) * math.sin(az), math.sin(po) * math.cos(az), math.cos(po))); dirs[b, a] = u
            back = 1 + .10 * max(0, u.y) * (1 - abs(u.z))
            e = 1 / math.sqrt((u.x / .099) ** 2 + (u.y / (.112 * back)) ** 2 + (u.z / .122) ** 2)
            h = rest_bvh.ray_cast(C + u * .3, -u)[0]
            rad[b, a] = min(max(e, (h - C).length + .007 if h else 0), e * 1.22)
    for _ in range(3): rad[1:-1] = .4 * rad[1:-1] + .15 * (rad[:-2] + rad[2:] + np.roll(rad, 1, 1)[1:-1] + np.roll(rad, -1, 1)[1:-1])
    v, uv0 = [], []
    for b in range(NB):
        for a in range(NA):
            u = dirs[b, a]; az = 2 * math.pi * a / NA; po = math.radians(2 + 148 * b / (NB - 1))
            low_ = smooth(.9, 1.7, po); r_ = rad[b, a] + .0035 * low_ * (ridge(V3((math.sin(az) * 3 + po * .6, math.cos(az) * 3, po * 1.2))) - .4)
            v.append(C + u * r_)
    t = []
    for b in range(NB - 1):
        for a in range(NA):
            q0, q1 = b * NA + a, b * NA + (a + 1) % NA; t += [(q0, q1, q0 + NA), (q1, q1 + NA, q0 + NA)]
    def f_scarf(x, y, z):
        dz = z - E.z
        line = y + .083 + .42 * max(0, dz - .030) if dz > -.070 else y + .083 + (-.070 - dz) * 2.4
        return min(line, dz + .100 - .35 * max(0, y))
    sm = hem(Mesh(v, v, t).clip(f_scarf), .003); rr = sm.r.copy()
    uv = []
    for q in rr:
        w = V3(q) - C; po = math.acos(max(-1, min(1, w.normalized().z))); az = math.atan2(w.x, w.y); uv.append((po * math.sin(az) * .75, po * math.cos(az) * .75))
    sm.p = np.array([Hm @ V3(q) for q in rr]); emit('scarf', 4, sm, lambda i: (1, 1, 1), uv=uv)
    # skirt: cloth spanning both thighs, from the lap to the knees
    legs = np.array([P[i] for i in range(N) if .40 < rest[i][2] < .95 and not isarm(*rest[i])])
    ys = np.linspace(legs[:, 1].max() - .02, (M['thighL'] @ L['knee']).y - .035, 22); rows = []
    for k, y in enumerate(ys):
        sl = legs[abs(legs[:, 1] - y) < .022][:, [0, 2]]; c = (sl.max(0) + sl.min(0)) / 2; row = []
        an = np.linspace(0, 2 * math.pi, 57); sup = np.array([((sl - c) @ np.array([math.cos(a), math.sin(a)])).max() for a in an]) + .012
        for a, h, h2 in zip(an, sup, np.gradient(sup, an)):
            x, z = c + np.array([math.cos(a), math.sin(a)]) * h + np.array([-math.sin(a), math.cos(a)]) * h2
            sag = .010 * math.exp(-((x - c[0]) / .035) ** 2) * (math.sin(a) > 0) * smooth(0, .4, k / 21)
            row.append(V3((x, y, z - sag + .003 * noise.noise(V3((x * 16, y * 16, 0))))))
        rows.append(row)
    g_ = np.array([[tuple(q) for q in r] for r in rows]); 
    for _ in range(2): g_[1:-1] = (g_[:-2] + g_[1:-1] * 2 + g_[2:]) / 4
    sk_ = strip([[V3(q) for q in r] for r in g_]); emit('skirt', 1, hem(sk_), lambda i: shirt_col)
    print('KNOT', [round(k, 4) for k in car(M['head'] @ V3((0, .070, E.z - .060)))])

# ---- write: merged by material, quantised ------------------------------------------
MATS = ['body', 'fabric', 'hair', 'lens', 'silk', 'frame']
groups = {}
for nm, mat, p, n, uv, c, t in parts:
    key = 'lock' if nm == 'lock' else MATS[mat]
    g = groups.setdefault(key, dict(mat=mat, p=[], n=[], uv=[], c=[], t=[]))
    o = len(g['p']); g['p'] += p; g['n'] += list(n); g['uv'] += list(uv); g['c'] += list(c); g['t'] += [(a + o, b + o, k + o) for a, b, k in t]
    print(f'  {nm}: {len(t)} tris')
out = bytearray(b'PPL3') + struct.pack('<I', len(groups))
for key, g in groups.items():
    nb = key.encode().ljust(8, b'\0'); p = np.array(g['p']); lo, hi = p.min(0), p.max(0); n = np.array(g['n'], float); nv = len(p); idx = np.array(g['t'], '<u4').ravel()
    out += nb + struct.pack('<III6f', g['mat'], nv, len(idx), *lo, *hi)
    out += np.round((p - lo) / np.maximum(hi - lo, 1e-6) * 65535).astype('<u2').tobytes() + (b'' if nv % 2 == 0 else b'\0\0')
    q = np.zeros((nv, 4), 'i1'); q[:, :3] = np.round(np.clip(n, -1, 1) * 127); out += q.tobytes()
    out += np.array(g['uv'], '<f4').tobytes()
    q = np.zeros((nv, 4), 'u1'); q[:, :3] = np.round(np.clip(np.array(g['c']), 0, 1) * 255); out += q.tobytes()
    out += idx.astype('<u4').tobytes()
open(f'{OUT}/{SEX}.bin', 'wb').write(out)
print(SEX, 'tris', sum(len(g['t']) for g in groups.values()), 'KB', len(out) // 1024, 'groups', list(groups))
