// Mercedes-Benz 190 SL (W121) body shell as an implicit surface.
// The shape is a smooth blend of a central hull, two front fender pods and two
// rear fender pods, with the cockpit, wheel arches, grille mouth and lamp
// recesses carved out, then polygonised with surface nets and projected onto
// the exact surface for smooth, accurate normals.
import * as THREE from 'three';
import { clamp, smooth, lerp, table } from './util.js';

// Axle positions measured from side photos scaled to the 2.40 m wheelbase:
// a short front overhang and a long tail, as on the real car.
export const AXLE_F = 1.47, AXLE_R = -0.93, WHEEL_R = 0.315;
// windscreen base and cockpit / top-well extent (body space)
export const COWL_Z = 0.68, COCKPIT_REAR = -1.0;

// smooth min / max (polynomial)
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);

// fast 1-D lookup tables (z from -2.3 .. 2.3 at 5 mm)
const Z0 = -2.3, ZN = 921, DZ = 0.005;
function bake(pts, sigma = 0.035) {
  // Monotone cubic through the points (no overshoot), then a light Gaussian
  // blur so the curvature is continuous too: a polished panel shows every
  // change of curvature as a wobble in its reflections.
  const n = pts.length, h = [], dl = [], m = new Array(n).fill(0);
  for (let k = 0; k < n - 1; k++) { h[k] = pts[k + 1][0] - pts[k][0]; dl[k] = (pts[k + 1][1] - pts[k][1]) / h[k]; }
  m[0] = dl[0]; m[n - 1] = dl[n - 2];
  for (let k = 1; k < n - 1; k++) {
    if (dl[k - 1] * dl[k] <= 0) { m[k] = 0; continue; }
    const w1 = 2 * h[k] + h[k - 1], w2 = h[k] + 2 * h[k - 1];
    m[k] = (w1 + w2) / (w1 / dl[k - 1] + w2 / dl[k]);
  }
  const raw = new Float32Array(ZN);
  for (let i = 0; i < ZN; i++) {
    const z = Z0 + i * DZ;
    if (z <= pts[0][0]) { raw[i] = pts[0][1]; continue; }
    if (z >= pts[n - 1][0]) { raw[i] = pts[n - 1][1]; continue; }
    let k = 0;
    while (k < n - 2 && z > pts[k + 1][0]) k++;
    const t = (z - pts[k][0]) / h[k], t2 = t * t, t3 = t2 * t;
    raw[i] = (2 * t3 - 3 * t2 + 1) * pts[k][1] + (t3 - 2 * t2 + t) * h[k] * m[k] + (-2 * t3 + 3 * t2) * pts[k + 1][1] + (t3 - t2) * h[k] * m[k + 1];
  }
  const R = Math.ceil((sigma * 3) / DZ), wts = [];
  for (let j = -R; j <= R; j++) wts.push(Math.exp(-0.5 * Math.pow((j * DZ) / sigma, 2)));
  const out = new Float32Array(ZN);
  for (let i = 0; i < ZN; i++) {
    let s = 0, w = 0;
    for (let j = -R; j <= R; j++) { const q = Math.min(ZN - 1, Math.max(0, i + j)); s += raw[q] * wts[j + R]; w += wts[j + R]; }
    out[i] = s / w;
  }
  return out;
}
const look = (arr, z) => { const f = clamp((z - Z0) / DZ, 0, ZN - 1.001); const i = f | 0; return arr[i] + (arr[i + 1] - arr[i]) * (f - i); };

// ---- profiles (metres; z forward, y up, x to the side) ----
// central hull: hood, scuttle, rear deck
// fitted to the CC BY 4.0 four-view drawing from getoutlines.com, scaled to
// the 2.40 m wheelbase (and 1.74 m overall width), then corrected in height
// against side and front photographs of a 1956 car with the wheels as scale
const T_TOP = bake([[-2.07, 0.45], [-1.98, 0.572], [-1.91, 0.662], [-1.85, 0.716], [-1.75, 0.775], [-1.65, 0.82], [-1.53, 0.856], [-1.32, 0.901], [-1.1, 0.933], [-0.95, 0.934], [-0.6, 0.896], [-0.3, 0.889], [0.0, 0.888], [0.45, 0.887], [0.68, 0.887], [0.9, 0.88], [1.3, 0.846], [1.65, 0.812], [1.85, 0.78], [2.0, 0.74], [2.12, 0.715], [2.2, 0.65]]);
const T_DOME = bake([[0.4, 0], [0.55, 0.02], [0.72, 0.022], [0.95, 0.017], [1.35, 0.01], [1.8, 0]]);
const T_W = bake([[-2.051, 0.4], [-1.91, 0.6], [-1.676, 0.7], [-1.393, 0.76], [-1.0, 0.78], [-0.6, 0.785], [0.0, 0.79], [0.6, 0.8], [1.1, 0.785], [1.45, 0.755], [1.7, 0.7], [1.9, 0.6], [2.2, 0.48]]);
const T_BOT = bake([[-1.97, 0.375], [-1.9, 0.335], [-1.72, 0.3], [-1.45, 0.27], [-1.2, 0.252], [-0.5, 0.246], [1.2, 0.246], [1.9, 0.255], [2.08, 0.285], [2.2, 0.36]]);
// front fender pod: centre y, vertical radius, lateral radius
const F_YC = bake([[-0.5, 0.54], [0.6, 0.53], [1.6, 0.53], [2.2, 0.52]]);
const F_RY = bake([[-0.5, 0.2], [0.0, 0.29], [0.6, 0.3], [1.4, 0.288], [1.8, 0.282], [2.2, 0.28]]);
const F_RX = bake([[-0.2, 0.1], [0.1, 0.13], [0.5, 0.15], [0.9, 0.163], [1.3, 0.168], [1.7, 0.172], [2.2, 0.175]]);
// rear fender pod: falls away towards the tail lamps
const R_YC = bake([[-2.051, 0.55], [-1.77, 0.565], [-1.3, 0.585], [-0.3, 0.57]]);
const R_RY = bake([[-2.048, 0.09], [-1.899, 0.115], [-1.74, 0.155], [-1.575, 0.2], [-1.41, 0.23], [-1.25, 0.248], [-0.95, 0.272], [-0.6, 0.285], [-0.25, 0.22]]);
const R_RX = bake([[-2.051, 0.12], [-1.863, 0.135], [-1.676, 0.15], [-1.488, 0.175], [-1.3, 0.205], [-1.1, 0.222], [-0.8, 0.205], [-0.4, 0.17], [-0.25, 0.13]]);

// fender crowns sit right above the headlamps and tail lamps (front view of
// the drawing: lamp centres at x 0.69 / 0.66)
export const F_X = 0.64, R_X = 0.6253;
const F_END = 2.11, F_CAP = 0.2;    // front pod nose (headlamp face)
export const R_END = -1.905; const R_CAP = 0.25;   // rear pod tail (tail lamp)
const F_START = -0.2, R_START = -0.4;

export const LAMP = { head: { x: 0.65, y: 0.635, r: 0.106 }, turn: { x: 0.65, y: 0.468, r: 0.039 }, grille: { y: 0.52, a: 0.45, b: 0.122, z: 2.13, k: 0.5, deep: 0.085 } };

// The grille mouth, measured on front photographs: a top edge that arches down
// to tight corners, sides that draw in towards a flatter bottom.
// `mouthPoint` walks its edge, `mouthN` is 1 on the edge and grows outwards.
const ARCHED = 0.047, FOOT = 0.107, DRAWN = 0.13;
export function mouthPoint(a, k = 1) {
  const c = Math.cos(a), s = Math.sin(a), n = s > 0 ? 10 : 5;
  const r = k * Math.pow(Math.abs(c) ** n + Math.abs(s) ** n, -1 / n), X = c * r, Y = s * r, g = LAMP.grille;
  return Y > 0 ? [X * g.a, g.y + Y * (g.b - ARCHED * X * X)] : [X * g.a * (1 - DRAWN * Y * Y), g.y + Y * FOOT];
}
export function mouthN(ax, y) {
  const g = LAMP.grille, d = y - g.y;
  if (d > 0) { const X = ax / g.a, Y = d / Math.max(0.03, g.b - ARCHED * X * X); return Math.pow(X ** 10 + Y ** 10, 0.1); }
  const Y = Math.min(2, -d / FOOT), X = ax / (g.a * (1 - DRAWN * Y * Y)); return Math.pow(X ** 5 + Y ** 5, 0.2);
}

function pod(x, y, z, xc, yc, rx, ry, zEnd, cap, zStart, front) {
  // elongated superellipse tube with blunt rounded ends
  // the tail leans forward, so the lamps do too
  if (!front) zEnd += 0.3 * clamp(y - 0.56, -0.13, 0.15);
  let t = front ? (z - (zEnd - cap)) / cap : ((zEnd + cap) - z) / cap;
  let sf = 1;
  if (t > 0) { if (t >= 1) return 1; { const p = front ? 2.6 : 2.1; sf = Math.pow(1 - Math.pow(t, p), 1 / p); } }
  const ts = front ? (zStart + 0.35 - z) / 0.35 : (z - (zStart - 0.3)) / 0.3;
  if (ts > 0) { if (ts >= 1) return 1; sf *= Math.sqrt(1 - ts * ts); }
  rx *= sf; ry *= sf;
  if (rx < 1e-3) return 1;
  const dx = (x - xc) / rx;
  // below its middle a wing drops almost straight to the sill
  if (y < yc) {
    const n = Math.pow(Math.pow(Math.abs(dx), 4) + Math.pow((yc - y) / Math.max(0.02, (yc - look(T_BOT, z)) * sf), 4), 0.25);
    return (n - 1) * Math.min(rx, ry) * 0.9;
  }
  const dy = (y - yc) / ry;
  const n = Math.pow(Math.pow(Math.abs(dx), 2.3) + Math.pow(Math.abs(dy), 2.3), 1 / 2.3);
  return (n - 1) * Math.min(rx, ry) * 0.9;
}

function hull(ax, y, z) {
  const w = look(T_W, z), top = look(T_TOP, z), bot = look(T_BOT, z);
  const xn = ax / Math.max(w, 0.2);
  // tumblehome at the top, tuck under at the bottom
  const we = w - 0.032 * smooth(0.6, 0.95, y) - 0.03 * smooth(0.42, 0.22, y);
  // crown, and the 190 SL hood power bulge
  // the boot is domed right across and stands above the rear wings
  let yt = top - (0.05 + 0.115 * smooth(-0.62, -1.25, z) * smooth(-1.82, -1.4, z)) * xn * xn;
  // the door tops run straight from the screen to the rear wing
  yt += 0.07 * smooth(-0.9, -0.3, z) * (1 - smooth(0.38, 0.85, z)) * Math.min(1, xn * xn);
  // the bonnet is domed: its crown climbs to the foot of the screen while the
  // edges stay level with the wings
  yt += look(T_DOME, z) * Math.pow(Math.max(0, 1 - Math.pow(ax / 0.64, 2)), 1.2);
  // the bulge tapers from 0.2 m at the scuttle and ends in a round nose just
  // ahead of the badge, which lies on its slope
  const bz = smooth(0.85, 1.55, z) * Math.pow(1 - smooth(1.72, 2.01, z), 0.7);
  const bw = lerp(0.2, 0.135, smooth(0.8, 1.7, z)) * (1 - 0.25 * smooth(1.75, 2.0, z));
  // a soft-shouldered dome: a steep flank shows as a dent in the reflections
  yt += 0.038 * bz * Math.exp(-Math.pow(ax / (bw * 1.12), 2.6));
  let d = smax(ax - we, y - yt, 0.11);
  d = smax(d, bot - y, 0.12);
  // nose and tail in plan / elevation
  const zf = 2.155 - 0.168 * Math.pow(ax / 0.5, 2) - 0.11 * smooth(0.42, 0.24, y) - 0.06 * smooth(0.7, 0.85, y);
  const zr = -1.94 + 0.09 * Math.pow(ax / 0.55, 2) + 0.075 * smooth(0.46, 0.26, y);
  d = smax(d, z - zf, 0.12);
  d = smax(d, zr - z, 0.14);
  return d;
}

function base(x, y, z, arches = true) {
  const ax = Math.abs(x);
  let d = hull(ax, y, z);
  const ff = pod(ax, y, z, F_X, look(F_YC, z), look(F_RX, z), look(F_RY, z), F_END, F_CAP, F_START, true);
  const rf = pod(ax, y, z, R_X, look(R_YC, z), look(R_RX, z), look(R_RY, z), R_END, R_CAP, R_START, false);
  d = smin(d, ff, 0.11);
  // the rear wings stand apart from the boot in a tighter valley
  d = smin(d, rf, 0.11 - 0.055 * smooth(-0.5, -0.9, z));
  // the wing swells forward round the headlamp to carry its bezel
  if (z > 1.75) { const r = Math.hypot(ax - LAMP.head.x, y - LAMP.head.y); if (r < 0.3) d = smin(d, smax(r - 0.127, z - 2.074, 0.02), 0.001 + 0.084 * smooth(1.76, 2.02, z));
    if (r < 0.2) d = smax(d, -smax(r - 0.097, 2.06 - z, 0.008), 0.005); } // the bowl sits in a recess
  // the sill: one straight rolled edge between the arches
  { const q = [ax - 0.755, Math.abs(y - 0.33) - 0.074, Math.abs(z - 0.27) - 0.95], o = q.map((v) => Math.max(v, 0)); d = smin(d, Math.hypot(...o) + Math.min(Math.max(...q), 0) - 0.02, 0.05); }
  if (z > -0.7 && z < 1.3) d = smax(d, 0.246 - y, 0.02);
  // cockpit tub (rounded in plan, rolled edge)
  {
    const zc = (COWL_Z + COCKPIT_REAR) / 2, hl = (COWL_Z - COCKPIT_REAR) / 2 - 0.13;
    const qx = ax - 0.557, qz = Math.abs(z - zc) - hl, qy = 0.37 - y;
    const ox = Math.max(qx, 0), oz = Math.max(qz, 0);
    const box = Math.hypot(ox, oz) + Math.min(Math.max(qx, qz), 0) - 0.13;
    d = smax(d, -smax(box, qy, 0.04), 0.05);
  }
  // Evaluate the uncut panel when locating a blade over an opening.
  if (!arches) return d;
  // wheel arches
  for (const [axl, ra] of ARCH) {
    let cut = smax(Math.hypot(z - axl, y - WHEEL_R - 0.012) - ra, 0.43 - ax, 0.02);
    // The rear wing skirts the top of the wheel. Leave the tyre cavity
    // intact behind the skin and carry the eyebrow across the entire arch.
    const lip = axl === AXLE_R ? 0.582 + 0.047 * (z - AXLE_R) : 0.641;
    cut = smax(cut, Math.min(ax - (axl === AXLE_R ? 0.805 : 0.768), y - lip), 0.018);
    d = smax(d, -cut, 0.012);
  }
  return d;
}
const ARCH = [[AXLE_F, 0.338], [AXLE_R, 0.333]];

// The 190 SL "eyebrows": long horizontal blades over each wheel, tangent to
// the top of the arch, with a rounded start and a pointed tail.
// Each is a path of [z, y] points; thickness follows a taper.
// where the body side lies at this height, before the arches are cut out of it
const skinX = (y, z) => { let lo = 0.4, hi = 1.0; for (let k = 0; k < 26; k++) { const m = (lo + hi) / 2; if (base(m, y, z, false) < 0) lo = m; else hi = m; } return lo; };
export const BROW_OUT = 0.027, BROW_UP = 0.05;
const BROW_PATHS = [
  { pts: [[1.955, 0.608], [1.85, 0.631], [1.6, 0.656], [1.3, 0.664], [1.0, 0.659], [0.79, 0.649]], pointed: 'end' },
  { pts: [[-0.495, 0.592], [-0.68, 0.613], [-0.9, 0.617], [-1.18, 0.603], [-1.46, 0.582], [-1.74, 0.552]], pointed: 'start' },
];
export const BROWS = BROW_PATHS.map((b) => {
  const N = 80, P = [];
  const pt = (u) => {
    const f = u * (b.pts.length - 1), i = Math.min(b.pts.length - 2, f | 0), t = f - i;
    const p0 = b.pts[Math.max(0, i - 1)], p1 = b.pts[i], p2 = b.pts[i + 1], p3 = b.pts[Math.min(b.pts.length - 1, i + 2)];
    const cr = (a, b2, c, d) => 0.5 * (2 * b2 + (-a + c) * t + (2 * a - 5 * b2 + 4 * c - d) * t * t + (-a + 3 * b2 - 3 * c + d) * t * t * t);
    return [cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1])];
  };
  for (let i = 0; i <= N; i++) {
    const u = i / N, [z, y] = pt(u);
    const lo = skinX(y, z);
    // taper: a short point at one end, a long one at the other
    const blunt = b.pointed === 'end' ? u : 1 - u, sharp = 1 - blunt;
    const r = (1 - (1 - Math.min(1, blunt / 0.34)) ** 2.1) * (1 - (1 - Math.min(1, sharp / 0.75)) ** 1.9);
    P.push({ z, y, x: lo, skin: lo, r });
  }
  // the brow follows the body side, but without the body's small wobbles
  for (let pass = 0; pass < 6; pass++) {
    const xs0 = P.map((p) => p.x);
    for (let i = 1; i < P.length - 1; i++) P[i].x = (xs0[i - 1] + 2 * xs0[i] + xs0[i + 1]) / 4;
  }
  // finer sampling for a clean sweep
  const zs = P.map((p) => p.z), ys = P.map((p) => p.y), xs = P.map((p) => p.x);
  // points run monotonically in z; keep them in ascending order for lookup
  if (P[0].z > P[P.length - 1].z) P.reverse();
  return { P, zmin: Math.min(...zs) - 0.06, zmax: Math.max(...zs) + 0.06, ymin: Math.min(...ys) - 0.07, ymax: Math.max(...ys) + 0.07, xmin: Math.min(...xs) - 0.07 };
});

export function sdf(x, y, z) {
  let d = base(x, y, z);
  const ax = Math.abs(x);
  // (the eyebrows are a separate swept mesh: see browGeometry)
  // grille mouth
  {
    const g = LAMP.grille;
    const n = mouthN(ax, y);
    // the grille face follows the nose round in plan
    const cut = smax((n - 1) * g.b, g.z - g.deep - g.k * ax * ax - z, 0.02);
    d = smax(d, -cut, 0.024);
  }
  return d;
}

const grad = (x, y, z, out, e = 0.0015) => {
  out.set(
    sdf(x + e, y, z) - sdf(x - e, y, z),
    sdf(x, y + e, z) - sdf(x, y - e, z),
    sdf(x, y, z + e) - sdf(x, y, z - e),
  );
  return out;
};

const SLOPE = 3; // the blended field changes at most this fast per metre
// Surface nets over the box; returns an indexed BufferGeometry with normals.
export function bodyGeometry(h = 0.0185) {
  const Y0 = 0.12, Zs = -2.28;
  const nx = 2 * Math.ceil(0.98 / h) + 1, ny = Math.ceil(1.0 / h) + 1, nz = Math.ceil(4.56 / h) + 1;
  const half = Math.ceil(nx / 2), X0 = -(half - 1) * h;
  const F = new Float32Array(nx * ny * nz);
  const id = (i, j, k) => i + nx * (j + ny * k);
  // Only cells near the skin matter. Test the field on a coarse lattice and
  // evaluate a block fully only if the surface could pass through it.
  const B = 5, reach = B * h * Math.sqrt(3) / 2 * SLOPE + h;
  for (let k0 = 0; k0 < nz; k0 += B) for (let j0 = 0; j0 < ny; j0 += B) for (let i0 = 0; i0 < half; i0 += B) {
    const mid = (B - 1) / 2, d = sdf(X0 + (i0 + mid) * h, Y0 + (j0 + mid) * h, Zs + (k0 + mid) * h), near = Math.abs(d) < reach;
    for (let k = k0; k < Math.min(nz, k0 + B); k++) for (let j = j0; j < Math.min(ny, j0 + B); j++) for (let i = i0; i < Math.min(half, i0 + B); i++) {
      const v = near ? sdf(X0 + i * h, Y0 + j * h, Zs + k * h) : d;
      F[id(i, j, k)] = v; F[id(nx - 1 - i, j, k)] = v;
    }
  }
  const cell = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cid = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const pos = [], twin = []; // twin: a left-hand vertex and its mirror image
  const corner = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { const [a, b, e] = corner[c]; v[c] = F[id(i + a, j + b, k + e)]; if (v[c] < 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (const [a, b] of edges) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]);
      const ca = corner[a], cb = corner[b];
      sx += ca[0] + (cb[0] - ca[0]) * t; sy += ca[1] + (cb[1] - ca[1]) * t; sz += ca[2] + (cb[2] - ca[2]) * t; n++;
    }
    const v0 = cell[cid(i, j, k)] = pos.length / 3;
    if (i >= half - 1) twin.push(v0, cell[cid(nx - 2 - i, j, k)]);
    pos.push(X0 + (i + sx / n) * h, Y0 + (j + sy / n) * h, Zs + (k + sz / n) * h);
  }
  const idx = [];
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const f0 = F[id(i, j, k)] < 0;
    if (i < nx - 1 && f0 !== (F[id(i + 1, j, k)] < 0))
      quad(cell[cid(i, j - 1, k - 1)], cell[cid(i, j, k - 1)], cell[cid(i, j, k)], cell[cid(i, j - 1, k)], !f0);
    if (j < ny - 1 && f0 !== (F[id(i, j + 1, k)] < 0))
      quad(cell[cid(i - 1, j, k - 1)], cell[cid(i - 1, j, k)], cell[cid(i, j, k)], cell[cid(i, j, k - 1)], !f0);
    if (k < nz - 1 && f0 !== (F[id(i, j, k + 1)] < 0))
      quad(cell[cid(i - 1, j - 1, k)], cell[cid(i, j - 1, k)], cell[cid(i, j, k)], cell[cid(i - 1, j, k)], !f0);
  }
  // project onto the surface and take normals from the field gradient
  const g = new THREE.Vector3();
  const nrm = new Float32Array(pos.length);
  const mirrored = new Int32Array(pos.length / 3).fill(-1);
  for (let t = 0; t < twin.length; t += 2) mirrored[twin[t]] = twin[t + 1];
  for (let p = 0; p < pos.length; p += 3) {
    if (mirrored[p / 3] >= 0) continue;
    let x = pos[p], y = pos[p + 1], z = pos[p + 2];
    for (let it = 0; it < 3; it++) {
      const d = sdf(x, y, z);
      if (Math.abs(d) < 1e-6) break;
      grad(x, y, z, g);
      const l2 = g.lengthSq() / (0.003 * 0.003);
      if (l2 < 1e-8) break;
      const s = clamp(d / l2 / 0.003, -h * 0.5, h * 0.5);
      x -= g.x * s; y -= g.y * s; z -= g.z * s;
    }
    pos[p] = x; pos[p + 1] = y; pos[p + 2] = z;
    grad(x, y, z, g).normalize();
    nrm[p] = g.x; nrm[p + 1] = g.y; nrm[p + 2] = g.z;
  }
  for (let v = 0; v < mirrored.length; v++) {
    const m = mirrored[v] * 3, p = v * 3;
    if (m < 0) continue;
    pos[p] = -pos[m]; pos[p + 1] = pos[m + 1]; pos[p + 2] = pos[m + 2];
    nrm[p] = -nrm[m]; nrm[p + 1] = nrm[m + 1]; nrm[p + 2] = nrm[m + 2];
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}

// The eyebrows, after photographs: a wedge. Its top leaves the wing at a soft
// crease and runs out nearly flat to a sharp edge, the underside goes straight
// back in. Crease and edge meet in a point at either end.
export function browGeometry() {
  const pos = [], idx = [], TOP = 12;
  for (const b of BROWS) {
    const rows = b.P.map((p) => {
      const row = [];
      for (let k = 0; k <= TOP; k++) {
        const u = k / TOP, y = p.y + BROW_UP * p.r * (1 - u);
        row.push([skinX(y, p.z) + p.x - p.skin - 0.001 * (1 - u) + BROW_OUT * p.r * (0.45 * u + 0.55 * u * u * (3 - 2 * u)), y]);
      }
      const [ex, ey] = row[TOP];
      row.push([ex, ey], [ex - 0.002 * p.r, ey - 0.005 * p.r], [p.x - 0.012, ey - 0.009 * p.r]); // the edge twice: a sharp corner
      return row;
    });
    const R = rows[0].length;
    for (const sx of [1, -1]) {
      const at = pos.length / 3;
      rows.forEach((row, i) => { for (const [x, y] of row) pos.push(sx * x, y, b.P[i].z); });
      for (let i = 0; i < rows.length - 1; i++) for (let k = 0; k < R - 1; k++) {
        if (k === TOP) continue;
        const a = at + i * R + k, c = a + R;
        if (sx > 0) idx.push(a, c, a + 1, a + 1, c, c + 1); else idx.push(a, a + 1, c, a + 1, c + 1, c);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}
