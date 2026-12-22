#!/usr/bin/env python3
"""Build the game's roadside scan assets from Poly Haven CC0 glTF downloads.

  python3 tools/scans.py <dl_dir> <out_dir> <tmp_dir>

<dl_dir>  one folder per asset id, each holding <id>_1k.gltf plus its .bin and textures
          (downloaded from https://api.polyhaven.com/files/<id>, gltf["1k"]).
<out_dir> receives tex/scans/: scans.bin (all geometry, quantised), scans.json (manifest),
          and the textures (<set>_d.jpg, <set>_n.jpg, or <set>_d.webp with alpha for foliage).
<tmp_dir> scratch space. Decimation calls tools/scans_simplify.cjs, which needs the
          meshoptimizer npm package: export MESHOPT_DIR=<dir containing node_modules>.

Geometry is decimated with meshoptimizer (UV and normal aware), positions are stored as
int16 in a per-group box, normals as int8, UVs as float16, indices as uint16.
Foliage textures get their alpha from the UV coverage of the original mesh (leaf islands),
because the Poly Haven 1k diffuse maps carry no alpha channel.
"""
import json, os, struct, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}

# id -> (source folder, kind, target triangles per group, grouping, texture set, texture size)
ASSETS = [
    dict(id='boulder_01', src='boulder_01', kind='rock', tris=1000, group='merge', tex='boulder_01', size=1024),
    dict(id='boulder_02', src='namaqualand_boulder_02', kind='rock', tris=1200, group='merge', tex='boulder_02', size=1024),
    dict(id='pebble_09', src='rock_09', kind='rock', tris=300, group='merge', tex='pebble_09', size=512),
    dict(id='stones', src='namaqualand_stones_01', kind='stone', tris=220, group='split', tex='stones', size=512),
    dict(id='shrub_02', src='shrub_02', kind='foliage', tris=1200, group='merge', tex='shrub_02', size=512),
    dict(id='shrub_03', src='shrub_03', kind='foliage', tris=600, group='merge', tex='shrub_03', size=512),
    dict(id='shrub_04', src='shrub_04', kind='foliage', tris=1200, group='merge', tex='shrub_04', size=512),
    dict(id='weed_02', src='weed_plant_02', kind='foliage', tris=600, group='merge', tex='weed_02', size=512),
]


def read_accessor(g, blob, i):
    a = g['accessors'][i]
    bv = g['bufferViews'][a['bufferView']]
    dt = np.dtype(CT[a['componentType']])
    n = NC[a['type']]
    base = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride', dt.itemsize * n)
    out = np.empty((a['count'], n), dtype=np.float64)
    for k in range(n):
        col = np.ndarray((a['count'],), dtype=dt, buffer=blob, offset=base + k * dt.itemsize, strides=(stride,))
        out[:, k] = col
    if a.get('normalized') and dt.kind in 'iu':
        out /= float(np.iinfo(dt).max)
    return out


def node_matrix(n):
    if 'matrix' in n:
        return np.array(n['matrix'], dtype=np.float64).reshape(4, 4).T
    t = np.array(n.get('translation', [0, 0, 0]), dtype=np.float64)
    s = np.array(n.get('scale', [1, 1, 1]), dtype=np.float64)
    x, y, z, w = n.get('rotation', [0, 0, 0, 1])
    R = np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    M = np.eye(4)
    M[:3, :3] = R * s[None, :]
    M[:3, 3] = t
    return M


def load_parts(folder, src):
    """Return a list of (node name, dict(p, n, t, tri)) with node transforms applied."""
    gpath = os.path.join(folder, src, f'{src}_1k.gltf')
    g = json.load(open(gpath))
    blob = open(os.path.join(folder, src, g['buffers'][0]['uri']), 'rb').read()
    parts = []
    for n in g['nodes']:
        if 'mesh' not in n:
            continue
        M = node_matrix(n)
        Nm = np.linalg.inv(M[:3, :3]).T
        P, Nr, T, I = [], [], [], []
        base = 0
        for prim in g['meshes'][n['mesh']]['primitives']:
            p = read_accessor(g, blob, prim['attributes']['POSITION'])
            nr = read_accessor(g, blob, prim['attributes']['NORMAL']) if 'NORMAL' in prim['attributes'] else np.tile([0, 1, 0], (len(p), 1)).astype(float)
            t = read_accessor(g, blob, prim['attributes']['TEXCOORD_0']) if 'TEXCOORD_0' in prim['attributes'] else np.zeros((len(p), 2))
            idx = read_accessor(g, blob, prim['indices']).astype(np.int64).reshape(-1, 3)
            P.append(p); Nr.append(nr); T.append(t); I.append(idx + base)
            base += len(p)
        p = np.vstack(P); nr = np.vstack(Nr); t = np.vstack(T); idx = np.vstack(I)
        p = p @ M[:3, :3].T + M[:3, 3]
        nr = nr @ Nm.T
        nr /= np.maximum(np.linalg.norm(nr, axis=1, keepdims=True), 1e-9)
        parts.append((n.get('name', 'part'), dict(p=p, n=nr, t=t, tri=idx)))
    return parts


def merge(parts):
    P, N, T, I, base = [], [], [], [], 0
    for _, d in parts:
        P.append(d['p']); N.append(d['n']); T.append(d['t']); I.append(d['tri'] + base)
        base += len(d['p'])
    return dict(p=np.vstack(P), n=np.vstack(N), t=np.vstack(T), tri=np.vstack(I))


def compact(mesh, keep_tri):
    """Keep only vertices used by keep_tri and remap indices."""
    used = np.unique(keep_tri)
    remap = np.full(len(mesh['p']), -1, dtype=np.int64)
    remap[used] = np.arange(len(used))
    return dict(p=mesh['p'][used], n=mesh['n'][used], t=mesh['t'][used], tri=remap[keep_tri])


def decimate(groups, tmp):
    """groups: list of mesh dicts with target tris. Returns list of index arrays."""
    inp = os.path.join(tmp, 'simp_in.bin'); outp = os.path.join(tmp, 'simp_out.bin')
    with open(inp, 'wb') as f:
        f.write(struct.pack('<I', len(groups)))
        for m, target in groups:
            f.write(struct.pack('<III', len(m['p']), len(m['tri']) * 3, target))
            f.write(m['p'].astype('<f4').tobytes())
            f.write(np.hstack([m['t'], m['n']]).astype('<f4').tobytes())
            f.write(m['tri'].astype('<u4').reshape(-1).tobytes())
    node = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'scans_simplify.cjs')
    env = dict(os.environ)
    subprocess.run(['node', node, inp, outp], check=True, env=env)
    data = open(outp, 'rb').read()
    count = struct.unpack_from('<I', data, 0)[0]
    off = 4
    res = []
    for _ in range(count):
        ni = struct.unpack_from('<I', data, off)[0]; off += 4
        res.append(np.frombuffer(data, dtype='<u4', count=ni, offset=off).reshape(-1, 3).astype(np.int64))
        off += 4 * ni
    return res


def quantise(m):
    lo, hi = m['p'].min(0), m['p'].max(0)
    c = (lo + hi) / 2; e = np.maximum((hi - lo) / 2, 1e-6)
    q = np.round((m['p'] - c) / e * 32767).astype('<i2')
    n = np.round(m['n'] * 127).astype('<i1')
    t = m['t'].astype('<f2')
    return c, e, q, n, t


def pack_group(buf, m):
    """Append one group to bytearray buf, return its manifest entry."""
    c, e, q, n, t = quantise(m)
    tri = m['tri'].astype('<u2').reshape(-1)
    entry = dict(v=len(q), n=len(tri), c=[round(float(x), 5) for x in c], e=[round(float(x), 5) for x in e],
                 radius=round(float(np.linalg.norm(e)), 4))
    def align():
        while len(buf) % 4: buf.append(0)
    align(); entry['po'] = len(buf); buf += q.tobytes()
    align(); entry['no'] = len(buf); buf += n.tobytes()
    align(); entry['to'] = len(buf); buf += t.tobytes()
    align(); entry['io'] = len(buf); buf += tri.tobytes()
    align()
    return entry


def save_jpeg(im, path, q=84):
    im.convert('RGB').save(path, 'JPEG', quality=q, optimize=True, progressive=True)


def coverage_mask(mesh_uv_tris, uvs, size):
    """Binary mask of texels covered by any UV triangle (leaf islands), dilated a little."""
    m = Image.new('L', (size, size), 0)
    d = ImageDraw.Draw(m)
    px = uvs * np.array([size, size])
    for tri in mesh_uv_tris:
        pts = [tuple(px[k]) for k in tri]
        d.polygon(pts, fill=255)
    return m.filter(ImageFilter.MaxFilter(3))


def build_textures(a, folder, out, full_mesh=None):
    src = os.path.join(folder, a['src'])
    tex = a['tex']; size = a['size']
    diff = Image.open(os.path.join(src, f"{a['src']}_diff_1k.jpg"))
    if a['kind'] == 'foliage':
        mask = coverage_mask(full_mesh['tri'], full_mesh['t'], diff.size[0])
        rgba = diff.convert('RGB').resize((size, size), Image.LANCZOS)
        rgba.putalpha(mask.resize((size, size), Image.LANCZOS))
        rgba.save(os.path.join(out, f'{tex}_d.webp'), 'WEBP', quality=86, alpha_quality=90, method=6)
        return f'{tex}_d.webp'
    d = diff.resize((size, size), Image.LANCZOS)
    if a['kind'] == 'rock':
        # the Poly Haven boulders are iron-stained; pull them towards the pale local limestone
        d = ImageEnhance.Brightness(ImageEnhance.Color(d).enhance(0.4)).enhance(1.3)
    save_jpeg(d, os.path.join(out, f'{tex}_d.jpg'), 84)
    nor = Image.open(os.path.join(src, f"{a['src']}_nor_gl_1k.jpg"))
    save_jpeg(nor.resize((size, size), Image.LANCZOS), os.path.join(out, f'{tex}_n.jpg'), 90)
    return f'{tex}_d.jpg'


def main():
    dl, out, tmp = sys.argv[1:4]
    os.makedirs(out, exist_ok=True); os.makedirs(tmp, exist_ok=True)
    blob = bytearray()
    manifest = dict(version=1, units='meters, y up, origin at base centre', materials={}, groups=[])
    jobs = []  # (asset, group name, full mesh, target)
    for a in ASSETS:
        parts = load_parts(dl, a['src'])
        if a['group'] == 'split':
            groups = [(name, d) for name, d in parts]
        else:
            groups = [('all', merge(parts))]
        if a['kind'] == 'foliage':
            full = merge(parts)
        else:
            full = None
        for name, d in groups:
            # set the base of the item to y=0 and centre it on x/z
            lo, hi = d['p'].min(0), d['p'].max(0)
            d['p'] = d['p'] - np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])
            jobs.append((a, f"{a['id']}_{name}" if name != 'all' else a['id'], d, full))
        manifest['materials'][a['tex']] = dict(kind=a['kind'])

    # decimate every group in one batch
    gl = [(compact(d, d['tri']), a['tris']) for a, _, d, _ in jobs]
    simp = decimate(gl, tmp)
    for (a, name, d, full), (m, _), idx in zip(jobs, gl, simp):
        mm = compact(m, idx)
        entry = pack_group(blob, mm)
        entry.update(name=name, mat=a['tex'], tris=int(len(idx)))
        manifest['groups'].append(entry)
    # textures once per set
    done = set()
    for a, name, d, full in jobs:
        if a['tex'] in done:
            continue
        done.add(a['tex'])
        fname = build_textures(a, dl, out, full)
        mat = manifest['materials'][a['tex']]
        mat['diffuse'] = f"tex/scans/{fname}"
        if a['kind'] != 'foliage':
            mat['normal'] = f"tex/scans/{a['tex']}_n.jpg"
            mat['roughness'] = 0.86
        else:
            mat['alphaTest'] = 0.45
            mat['roughness'] = 0.8
    with open(os.path.join(out, 'scans.bin'), 'wb') as f:
        f.write(blob)
    json.dump(manifest, open(os.path.join(out, 'scans.json'), 'w'), indent=1)
    total = sum(g['tris'] for g in manifest['groups'])
    print('groups', len(manifest['groups']), 'tris', total, 'bin bytes', len(blob))


if __name__ == '__main__':
    main()
