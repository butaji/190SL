// Mercedes-Benz 190 SL (W121) body shell as an implicit surface.
// The shape is a smooth blend of a central hull, two front fender pods and two
// rear fender pods, with the cockpit, wheel arches, grille mouth and lamp
// recesses carved out, then polygonised with surface nets and projected onto
// the exact surface for smooth, accurate normals.
import * as THREE from 'three';
import { clamp, smooth } from './util.js';

export const AXLE_F = 1.25, AXLE_R = -1.15, WHEEL_R = 0.315;

// smooth min / max (polynomial)
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);

// fast 1-D lookup tables (z from -2.3 .. 2.3 at 5 mm)
const Z0 = -2.3, ZN = 921, DZ = 0.005;
function bake(pts) {
  const out = new Float32Array(ZN);
  for (let i = 0; i < ZN; i++) {
    const z = Z0 + i * DZ;
    let k = 0;
    while (k < pts.length - 2 && z > pts[k + 1][0]) k++;
    const [za, a] = pts[k], [zb, b] = pts[k + 1];
    const t = clamp((z - za) / (zb - za), 0, 1);
    const s = t * t * (3 - 2 * t);
    out[i] = a + (b - a) * (0.35 * t + 0.65 * s);
  }
  return out;
}
const look = (arr, z) => { const f = clamp((z - Z0) / DZ, 0, ZN - 1.001); const i = f | 0; return arr[i] + (arr[i + 1] - arr[i]) * (f - i); };

// ---- profiles (metres; z forward, y up, x to the side) ----
// central hull: hood, scuttle, rear deck
const T_TOP = bake([[-2.2, 0.45], [-2.12, 0.56], [-2.0, 0.66], [-1.8, 0.75], [-1.5, 0.82], [-1.15, 0.865], [-0.95, 0.882], [0.0, 0.92], [0.3, 0.935], [0.6, 0.92], [1.0, 0.895], [1.4, 0.865], [1.7, 0.832], [1.9, 0.79], [2.05, 0.73], [2.2, 0.62]]);
const T_W = bake([[-2.2, 0.4], [-2.05, 0.56], [-1.85, 0.7], [-1.55, 0.82], [-1.2, 0.858], [-0.6, 0.862], [0.4, 0.858], [0.9, 0.852], [1.3, 0.81], [1.6, 0.7], [1.85, 0.6], [2.2, 0.5]]);
const T_BOT = bake([[-2.2, 0.47], [-2.05, 0.35], [-1.8, 0.27], [-1.5, 0.235], [1.55, 0.235], [1.85, 0.27], [2.05, 0.33], [2.2, 0.4]]);
// front fender pod: centre y, vertical radius, lateral radius
const F_YC = bake([[-0.5, 0.56], [0.5, 0.57], [1.6, 0.585], [2.2, 0.585]]);
const F_RY = bake([[-0.5, 0.2], [-0.1, 0.3], [0.4, 0.325], [1.2, 0.31], [1.75, 0.3], [2.2, 0.295]]);
const F_RX = bake([[-0.5, 0.2], [-0.1, 0.27], [0.5, 0.275], [1.4, 0.272], [1.9, 0.262], [2.2, 0.255]]);
// rear fender pod
const R_YC = bake([[-2.3, 0.6], [-1.3, 0.6], [-0.5, 0.58]]);
const R_RY = bake([[-2.3, 0.3], [-1.6, 0.318], [-1.2, 0.32], [-0.8, 0.31], [-0.45, 0.22]]);
const R_RX = bake([[-2.3, 0.25], [-1.6, 0.272], [-1.0, 0.275], [-0.6, 0.26], [-0.45, 0.2]]);

const F_X = 0.6, R_X = 0.6;
const F_END = 2.075, F_CAP = 0.2;    // front pod nose (headlamp face)
const R_END = -2.13, R_CAP = 0.42;   // rear pod tail (tail lamp)
const F_START = -0.45, R_START = -0.45;

export const LAMP = { head: { x: 0.585, y: 0.73, r: 0.098 }, turn: { x: 0.575, y: 0.515, r: 0.05 }, grille: { y: 0.575, a: 0.35, b: 0.15 } };

function pod(x, y, z, xc, yc, rx, ry, zEnd, cap, zStart, front) {
  // elongated superellipse tube with blunt rounded ends
  let t = front ? (z - (zEnd - cap)) / cap : ((zEnd + cap) - z) / cap;
  let sf = 1;
  if (t > 0) { if (t >= 1) return 1; { const p = front ? 2.6 : 2.1; sf = Math.pow(1 - Math.pow(t, p), 1 / p); } }
  const ts = front ? (zStart + 0.35 - z) / 0.35 : (z - (zStart - 0.35)) / 0.35;
  if (ts > 0) { if (ts >= 1) return 1; sf *= Math.sqrt(1 - ts * ts); }
  rx *= sf; ry *= sf;
  if (rx < 1e-3) return 1;
  const dx = (x - xc) / rx, dy = (y - yc) / ry;
  const n = Math.pow(Math.pow(Math.abs(dx), 2.3) + Math.pow(Math.abs(dy), 2.3), 1 / 2.3);
  return (n - 1) * Math.min(rx, ry) * 0.9;
}

function hull(ax, y, z) {
  const w = look(T_W, z), top = look(T_TOP, z), bot = look(T_BOT, z);
  const xn = ax / Math.max(w, 0.2);
  // tumblehome at the top, tuck under at the bottom
  const we = w - 0.055 * smooth(0.6, 0.95, y) - 0.06 * smooth(0.42, 0.22, y);
  // crown, and the 190 SL hood power bulge
  let yt = top - 0.05 * xn * xn;
  const bz = smooth(0.42, 0.62, z) * (1 - smooth(1.52, 1.6, z));
  yt += 0.034 * bz * Math.exp(-Math.pow(ax / 0.205, 4));
  let d = smax(ax - we, y - yt, 0.16);
  d = smax(d, bot - y, 0.12);
  // nose and tail in plan / elevation
  const zf = 2.175 - 0.24 * Math.pow(ax / 0.5, 2) - 0.11 * smooth(0.42, 0.24, y) - 0.06 * smooth(0.7, 0.85, y);
  const zr = -2.165 + 0.22 * Math.pow(ax / 0.48, 2) + 0.12 * smooth(0.46, 0.26, y);
  d = smax(d, z - zf, 0.12);
  d = smax(d, zr - z, 0.14);
  return d;
}

function base(x, y, z) {
  const ax = Math.abs(x);
  let d = hull(ax, y, z);
  const ff = pod(ax, y, z, F_X, look(F_YC, z), look(F_RX, z), look(F_RY, z), F_END, F_CAP, F_START, true);
  const rf = pod(ax, y, z, R_X, look(R_YC, z), look(R_RX, z), look(R_RY, z), R_END, R_CAP, R_START, false);
  d = smin(d, ff, 0.11);
  d = smin(d, rf, 0.11);
  // cockpit tub (rounded in plan, rolled edge)
  {
    const qx = ax - 0.6, qz = Math.abs(z + 0.335) - 0.52, qy = 0.37 - y;
    const ox = Math.max(qx, 0), oz = Math.max(qz, 0);
    const box = Math.hypot(ox, oz) + Math.min(Math.max(qx, qz), 0) - 0.13;
    d = smax(d, -smax(box, qy, 0.02), 0.045);
  }
  // wheel arches
  for (const [axl, ra] of ARCH) {
    const cut = smax(Math.hypot(z - axl, y - WHEEL_R - 0.012) - ra, 0.43 - ax, 0.02);
    d = smax(d, -cut, 0.022);
  }
  return d;
}
const ARCH = [[AXLE_F, 0.405], [AXLE_R, 0.4]];

// surface x of the body (without eyebrows) along each arch, for the brows
const BROW = ARCH.map(([axl, ra]) => {
  const N = 64, xs = new Float32Array(N + 1);
  for (let i = 0; i <= N; i++) {
    const th = -0.3 + (i / N) * (Math.PI + 0.6);
    const R = ra + 0.03;
    const y = WHEEL_R + 0.012 + Math.sin(th) * R, z = axl + Math.cos(th) * R;
    let lo = 0.45, hi = 1.0;
    for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (base(m, y, z) < 0) lo = m; else hi = m; }
    xs[i] = lo;
  }
  return { axl, ra, xs, N };
});

export function sdf(x, y, z) {
  let d = base(x, y, z);
  const ax = Math.abs(x);
  // eyebrows: a rounded lip that stands proud of the arch
  for (const b of BROW) {
    const dz = z - b.axl, dy = y - WHEEL_R - 0.012;
    const rho = Math.hypot(dz, dy);
    if (Math.abs(rho - b.ra - 0.03) > 0.12) continue;
    let th = Math.atan2(dy, dz);
    if (th < -Math.PI / 2) th += Math.PI * 2;
    const u = (th + 0.3) / (Math.PI + 0.6);
    if (u < 0 || u > 1) continue;
    const f = u * b.N, i = Math.min(b.N - 1, f | 0);
    const xs = b.xs[i] + (b.xs[i + 1] - b.xs[i]) * (f - i);
    const taper = smooth(0, 0.12, u) * smooth(1, 0.88, u);
    const r = 0.04 * taper;
    if (r < 0.002) continue;
    const e = Math.hypot(ax - (xs - 0.004), (rho - b.ra - 0.032) * 0.8) - r;
    d = smin(d, e, 0.018);
  }
  // grille mouth
  {
    const g = LAMP.grille;
    const n = Math.pow(Math.pow(ax / g.a, 4) + Math.pow(Math.abs(y - g.y) / g.b, 4), 0.25);
    const cut = smax((n - 1) * g.b, 1.985 - z, 0.01);
    d = smax(d, -cut, 0.012);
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

// Surface nets over the box; returns an indexed BufferGeometry with normals.
export function bodyGeometry(h = 0.0185) {
  const X0 = -0.98, Y0 = 0.12, Zs = -2.28;
  const nx = Math.ceil(1.96 / h) + 1, ny = Math.ceil(1.0 / h) + 1, nz = Math.ceil(4.56 / h) + 1;
  const half = Math.ceil(nx / 2);
  const F = new Float32Array(nx * ny * nz);
  const id = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) {
    const z = Zs + k * h;
    for (let j = 0; j < ny; j++) {
      const y = Y0 + j * h;
      for (let i = 0; i < nx; i++) {
        const x = X0 + i * h;
        F[id(i, j, k)] = i < half ? sdf(x, y, z) : F[id(nx - 1 - i, j, k)];
      }
    }
  }
  const cell = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cid = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const pos = [];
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
    cell[cid(i, j, k)] = pos.length / 3;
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
  for (let p = 0; p < pos.length; p += 3) {
    let x = pos[p], y = pos[p + 1], z = pos[p + 2];
    for (let it = 0; it < 3; it++) {
      const d = sdf(x, y, z);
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
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();
  return geo;
}
