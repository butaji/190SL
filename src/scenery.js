import { lite } from './device.js';
import { treeSprite, maquisSprite, behindRidge } from './stream.js';
import { sway } from './weather.js';
// Trees, lavender, Provençal houses, the perched village, harbour café,
// lighthouse, sailing boats and roadside furniture.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, smooth, noise, rng, canvasTex } from './util.js';
import { coastZ, ROAD_W, HALF, PLACES } from './world.js';
import { TEX, boxUV, detailMaterial, leafMaterial, barkMaterial, palmMaterial, outcropMaterial, tuftTexture, noiseTexture, NOISE, FOLIAGE } from './pbr.js';
import { SUN } from './gi.js';
import { placeScans } from './scans.js';

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), tmpE = new THREE.Euler();

function colorize(g, color) {
  g = g.index ? g : g;
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function clean(g) { // keep only position/normal/color so geometries merge
  const o = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'color', 'pane'].includes(k)) o.deleteAttribute(k);
  return o;
}
function lumpy(g, amt, freq, seed = 0) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'color') g.deleteAttribute(k);
  g = mergeVertices(g, 1e-3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = noise(x * freq + seed, z * freq + y * freq * 0.7) * 0.6 + noise(y * freq * 2 + seed, x * freq * 2) * 0.4;
    const len = Math.hypot(x, y, z) || 1;
    const k = 1 + n * amt;
    p.setXYZ(i, x * k, y * (1 + n * amt * 0.6), z * k);
  }
  g.computeVertexNormals();
  return g;
}
// shade canopy vertices darker underneath (cheap AO)
function canopyAO(g, y0, y1, dark = 0.55) {
  const p = g.attributes.position, c = g.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const k = lerp(dark, 1.08, smooth(y0, y1, p.getY(i)));
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return g;
}

// Leaf cards scattered over canopy volumes. Each card carries the volume's
// outward normal so the crown lights like a soft mass, while its cut-out
// silhouette (from the leaf atlas) breaks up the outline.
const UP_BIAS = new THREE.Vector3(0, 0.42, 0);
// Shell sampler: cards on the surface of an ellipsoid (hollow crowns with sky gaps).
function shell(c, r, depth = [0.9, 1.0]) {
  return (rnd) => {
    const d = new THREE.Vector3();
    do d.set(rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1); while (d.lengthSq() > 1 || d.lengthSq() < 0.02);
    d.normalize();
    const k = depth[0] + (depth[1] - depth[0]) * rnd();
    const p = new THREE.Vector3(c[0] + d.x * r[0] * k, c[1] + d.y * r[1] * k, c[2] + d.z * r[2] * k);
    const nn = new THREE.Vector3(d.x / r[0], d.y / r[1], d.z / r[2]).normalize();
    return [p, nn];
  };
}
function cards(blobs, per, size, cell, color, seed, jitter = 1, upright = false) {
  const r = rng(seed), pos = [], nor = [], col = [], uv = [];
  const base = new THREE.Color(color), c = new THREE.Color();
  const u0 = (cell % 2) * 0.5, v0 = 0.5 - Math.floor(cell / 2) * 0.5;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), d = new THREE.Vector3(), q = new THREE.Vector3();
  const push = (p, nn, k, uu, vv) => { pos.push(p.x, p.y, p.z); nor.push(nn.x, nn.y, nn.z); c.copy(base).multiplyScalar(k); col.push(c.r, c.g, c.b); uv.push(u0 + uu * 0.5, v0 + vv * 0.5); };
  for (const bl of blobs) {
    const count = bl.n || per;
    for (let i = 0; i < count; i++) {
      let p, nn;
      if (bl.at) { [p, nn] = bl.at(r); }
      else {
        d.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1); if (d.lengthSq() > 1 || d.lengthSq() < 0.01) { i--; continue; }
        d.normalize();
        const k = 0.72 + 0.32 * Math.sqrt(r());
        p = new THREE.Vector3(bl.c[0] + d.x * bl.r[0] * k, bl.c[1] + d.y * bl.r[1] * k, bl.c[2] + d.z * bl.r[2] * k);
        nn = new THREE.Vector3(d.x / bl.r[0], d.y / bl.r[1], d.z / bl.r[2]).normalize();
      }
      // card plane: partly facing out, partly random
      q.set(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize();
      n.copy(nn).multiplyScalar(0.6).addScaledVector(q, jitter).normalize();
      a.set(0, 1, 0).cross(n); if (a.lengthSq() < 1e-3) a.set(1, 0, 0); a.normalize();
      b.copy(n).cross(a).normalize();
      const ang = upright ? (r() - 0.5) * 0.9 : r() * Math.PI * 2, ca = Math.cos(ang), sa = Math.sin(ang);
      const A = a.clone().multiplyScalar(ca).addScaledVector(b, sa), B = a.clone().multiplyScalar(-sa).addScaledVector(b, ca);
      const sz = size * (0.75 + r() * 0.5) / 2;
      // light shading: darker underneath and inside
      const k = (0.66 + 0.34 * (nn.y * 0.5 + 0.5)) * (0.93 + r() * 0.14);
      const P = (sx, sy) => p.clone().addScaledVector(A, sx * sz).addScaledVector(B, sy * sz);
      // flat crowns: without this a clump on top sits white against a black one
      // just below it, though both catch the same open sky
      const soft = nn.clone(); soft.y = soft.y * 0.45 + 0.12;
      const up = soft.add(UP_BIAS).normalize();
      const N = (sx, sy) => up.clone().addScaledVector(A, sx * 0.12).addScaledVector(B, sy * 0.12).normalize();
      const v = [[-1, -1, 0, 0], [1, -1, 1, 0], [1, 1, 1, 1], [-1, -1, 0, 0], [1, 1, 1, 1], [-1, 1, 0, 1]];
      for (const [sx, sy, uu, vv] of v) push(P(sx, sy), N(sx, sy), k, uu, vv);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}
// Sprays of one crown differ in light: some stand out in the sun, most sit in
// the shade of others. Without this a crown glows like a lampshade.
function dapple(g, lo, hi, seed) {
  const c = g.attributes.color, r = rng(seed);
  for (let i = 0; i < c.count; i += 6) { const k = lo + (hi - lo) * r() ** 1.35; for (let j = i; j < i + 6; j++) c.setXYZ(j, c.getX(j) * k, c.getY(j) * k, c.getZ(j) * k); }
  return g;
}
// Six vertices to a card; returns how many draw enough of it for a shadow.
function shuffleCards(g) {
  const n = g.attributes.position.count / 6, r = rng(77), order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  for (const a of Object.values(g.attributes)) {
    const from = a.array.slice(), w = a.itemSize * 6;
    order.forEach((k, i) => a.array.set(from.subarray(k * w, k * w + w), i * w));
  }
  return Math.ceil(n * (lite ? 0.45 : 0.7)) * 6;
}
// Tapered trunk with radial segments, a root flare and a slight lean.
function trunkGeo(rTop, rBot, h, seg, flare = 0.3, lean = 0) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 8, false).translate(0, h / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), t = y / h, k = 1 + flare * Math.exp(-y / 0.7);
    p.setXYZ(i, p.getX(i) * k + lean * t * t, y, p.getZ(i) * k);
  }
  g.computeVertexNormals();
  return g;
}
const shrink = (g, k, dark = 0.55) => { g.scale(k, k, k); const c = g.attributes.color; for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * dark, c.getY(i) * dark, c.getZ(i) * dark); return g; };

function treeGeoms() {
  const T = {};
  // Italian cypress
  {
    // a dense flame about a quarter as wide as it is tall, fullest at a third
    // of its height, as the old ones stand above Menton
    const prof = (t) => 2.2 * Math.pow(t + 0.012, 0.36) * Math.pow(Math.max(0, 1 - t), 0.66) + 0.01;
    const pts = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector2(prof(t) * 0.85, t * 10 + 0.8)); }
    const c = lumpy(new THREE.LatheGeometry(pts, 14), 0.05, 1.3, 2);
    const trunk = trunkGeo(0.1, 0.16, 1.2, 8, 0.25);
    // sprays rise from the trunk: cards hug the surface and stand near-vertical
    const at = (r) => { const t = Math.pow(r(), 0.85) * 0.97, a = r() * Math.PI * 2, rr = prof(t) * (0.80 + r() * 0.24) * (1 + 0.07 * Math.sin(a * 5 + t * 9)); return [new THREE.Vector3(Math.cos(a) * rr, t * 10 + 0.8, Math.sin(a) * rr), new THREE.Vector3(Math.cos(a), 0.25, Math.sin(a)).normalize()]; };
    T.cypress = { parts: [[shrink(canopyAO(colorize(clean(c), 0x5e7254), 1, 8), 0.93, 0.8)], [colorize(clean(trunk), 0x6b665c)], [cards([{ at, n: lite ? 420 : 860 }], 0, 0.58, 3, 0x3d4f45, 3, 0.18, true)]], mats: ['core', 'bark', 'leaf'], r: 0.5 };
    // twice as long: tells the leaf shader that these leaves lie pressed flat
    { const n = T.cypress.parts[2][0].attributes.normal; for (let i = 0; i < n.array.length; i++) n.array[i] *= 2; }
  }
  // stone (umbrella) pine: flat-topped tiers of leaf cards on their shells.
  // No solid core: sky shows through, and branches read through the gaps.
  {
    const bl = [], crownR = rng(4);
    // separate cushions, one to a branch, with sky between them: an outer ring
    // and three on top, as the photographs of old corniche pines show
    for (let i = 0; i < 11; i++) {
      const top = i > 7, a = (top ? i / 3 : i / 8) * Math.PI * 2 + crownR() * 0.5;
      const d = top ? 0.9 + crownR() * 0.9 : 3.0 + crownR() * 1.5, rad = top ? 1.7 + crownR() * 0.5 : 1.35 + crownR() * 0.75;
      const y = top ? 10.1 + crownR() * 0.8 : 8.3 + crownR() * 1.6;
      bl.push({ c: [Math.cos(a) * d, y + 0.1, Math.sin(a) * d], r: [rad * 1.08, rad * 0.56, rad * 1.0] });
    }
    // lower tiers give the umbrella depth
    for (let i = 0; i < 4; i++) {
      const a = i * 1.57 + 0.5, d = 2.0 + crownR() * 1.2, rad = 1.0 + crownR() * 0.45;
      bl.push({ c: [Math.cos(a) * d, 7.2 + crownR() * 0.7, Math.sin(a) * d], r: [rad, rad * 0.5, rad] });
    }
    // Forks grow into each individual crown, with flared roots below.
    const wood = [], up = new THREE.Vector3(0, 1, 0);
    function limb(a, b, base, tip) {
      const dir = b.clone().sub(a);
      const geo = new THREE.CylinderGeometry(tip, base, dir.length() + tip, 9);
      geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize()));
      geo.translate(...a.clone().lerp(b, 0.5).toArray());
      wood.push(colorize(clean(geo), 0xa39383));
    }
    const trunk = y => new THREE.Vector3(0.05*y, y, -0.024*y);
    {
      // one swelling column from the roots to the crown, never quite round
      const rows = lite ? 9 : 14, n = lite ? 10 : 16, g = new THREE.CylinderGeometry(1, 1, 1, n, rows), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const y = -0.7 + 8.4 * (p.getY(i) + 0.5) ** 1.35, a = Math.atan2(p.getZ(i), p.getX(i)), foot = Math.exp(-Math.max(0, y + 0.1) * 2.1);
        const r = lerp(0.36, 0.18, clamp(y / 7.7, 0, 1)) * (1 + 0.055 * Math.sin(a * 2 + y * 0.9) + 0.035 * Math.sin(a * 5 - y * 1.7)) + foot * (0.17 + 0.10 * Math.cos(a * 5 + 0.6)), c = trunk(y);
        const cap = Math.hypot(p.getX(i), p.getZ(i)); p.setXYZ(i, c.x + Math.cos(a) * r * cap, y, c.z + Math.sin(a) * r * cap);
      }
      g.computeVertexNormals(); wood.push(colorize(clean(g), 0xa39383));
    }
    for (const { c, r: [w] } of bl) {
      const end = new THREE.Vector3(...c), start = trunk(Math.min(4.5 + crownR() * 2.9, c[1] - 2.4)), k = clamp(w / 2, 0.5, 1); // boughs always rise
      const elbow = start.clone().lerp(end, 0.53);
      elbow.y -= 0.5;
      limb(start, elbow, 0.15 * k, 0.1 * k);
      limb(elbow, end, 0.105 * k, 0.04 * k);
      limb(elbow, end.clone().add(new THREE.Vector3(end.x * 0.12 + 0.5, -0.2, end.z * 0.12 - 0.5)), 0.06 * k, 0.025 * k);
    }
    // sunlit outer cards on each tier's shell, fewer darker cards inside for depth
    const outer = bl.map((b) => ({ at: shell(b.c, b.r, [0.72, 1.06]), n: lite ? 74 : 152 }));   // tufts close to a round shell; fewer and larger on small machines
    const inner = bl.map((b) => ({ at: shell(b.c, b.r, [0.15, 0.85]), n: lite ? 12 : 17 }));
    T.pine = { parts: [wood, [cards(outer, 0, lite ? 0.88 : 0.61, 0, 0x484e39, 5, 1.5), cards(inner, 0, 1.2, 0, 0x404533, 9, 1.5)]], mats: ['bark', 'leaf'], r: 0.45 };
  }
  // olive
  {
    const bl = [];
    for (let i = 0; i < 4; i++) {
      const cx = Math.cos(i * 1.7) * 1.0, cy = 2.6 + (i % 2) * 0.5, cz = Math.sin(i * 1.7) * 1.0;
      bl.push({ c: [cx, cy, cz], r: [1.55, 1.35, 1.55] });
    }
    const trunk = trunkGeo(0.16, 0.32, 2.6, 8, 0.3);
    const p = trunk.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + Math.sin(p.getY(i) * 2.2) * 0.18);
    trunk.computeVertexNormals();
    const shells = bl.map((b) => ({ at: shell(b.c, b.r, [0.75, 1.0]), n: 105 }));
    T.olive = { parts: [[colorize(clean(trunk), 0x9a948a)], [dapple(cards(shells, 0, 0.84, 2, 0x605f55, 7), 0.74, 1.16, 71)]], mats: ['bark', 'leaf'], r: 0.4 };
  }
  // plane tree (platane): a tall trunk forking into three or four great
  // limbs, each carrying its own masses of leaves with sky between them
  {
    const bl = [], wood = [], r = rng(11), up = new THREE.Vector3(0, 1, 0);
    const limb = (a, b, base, tip) => {
      const dir = b.clone().sub(a), geo = new THREE.CylinderGeometry(tip, base, dir.length() + tip, 9, 3);
      geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize()));
      geo.translate(...a.clone().lerp(b, 0.5).toArray());
      wood.push(colorize(clean(geo), 0xc9b8a6));
    };
    wood.push(colorize(clean(trunkGeo(0.29, 0.44, 5.2, 14, 0.4, 0.1)), 0xc9b8a6));
    for (let i = 0; i < 5; i++) {
      const a = i / 5 * Math.PI * 2 + r() * 0.6, reach = i ? 2.3 + r() * 1.1 : 0.4, y = i ? 8.4 + r() * 1.8 : 11.6;
      const start = new THREE.Vector3(0.1, 4.6 + r() * 0.5, 0), end = new THREE.Vector3(Math.cos(a) * reach, y, Math.sin(a) * reach);
      const elbow = start.clone().lerp(end, 0.5); elbow.y += 0.5;
      limb(start, elbow, 0.19, 0.12); limb(elbow, end, 0.12, 0.05);
      for (let k = 0; k < 3; k++) {
        const b = a + (r() - 0.5) * 1.8, rad = 1.15 + r() * 0.75, out = reach * (0.75 + r() * 0.65);
        const c = [Math.cos(b) * out, y + (k - 1) * 1.45 + r() * 0.6, Math.sin(b) * out];
        limb(elbow, new THREE.Vector3(...c), 0.07, 0.025);
        bl.push({ c, r: [rad * 1.15, rad * 0.88, rad * 1.15] });
      }
    }
    T.plane = { parts: [wood, [dapple(cards(bl, 92, 0.94, 1, 0x5b5c31, 13), 0.34, 1.28, 131)]], mats: ['bark', 'leaf'], r: 0.55, pale: true };
  }
  // holm oak: several dark stems from one root, and a dense evergreen crown
  // that hangs almost to the scrub below it
  {
    const wood = [], bl = [], r = rng(29), up = new THREE.Vector3(0, 1, 0);
    const limb = (a, b, base, tip) => {
      const dir = b.clone().sub(a), geo = new THREE.CylinderGeometry(tip, base, dir.length() + tip, 7);
      geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize()));
      geo.translate(...a.clone().lerp(b, 0.5).toArray());
      wood.push(colorize(clean(geo), 0x6f675d));
    };
    for (let i = 0; i < 4; i++) {
      const a = i * 1.65 + r() * 0.7, out = 0.5 + r() * 0.7;
      const foot = new THREE.Vector3(Math.cos(a) * 0.12, -0.4, Math.sin(a) * 0.12);
      const knee = new THREE.Vector3(Math.cos(a) * out * 0.55, 1.5 + r() * 0.5, Math.sin(a) * out * 0.55);
      const top = new THREE.Vector3(Math.cos(a) * out * 1.5, 3.7 + r() * 0.9, Math.sin(a) * out * 1.5);
      limb(foot, knee, 0.17, 0.115); limb(knee, top, 0.115, 0.05);
      const side = knee.clone().lerp(top, 0.35), tip = new THREE.Vector3(Math.cos(a + 0.8) * (out + 1), 3, Math.sin(a + 0.8) * (out + 1));
      limb(side, tip, 0.06, 0.025);
      bl.push({ c: top.toArray(), r: [1.35, 1.05, 1.35] }, { c: tip.toArray(), r: [1.15, 0.9, 1.15] });
    }
    bl.push({ c: [0, 4.9, 0], r: [1.25, 0.95, 1.25] });
    const outer = bl.map((b) => ({ at: shell(b.c, b.r, [0.72, 1.1]), n: 62 })), inner = bl.map((b) => ({ at: shell(b.c, b.r, [0.25, 0.7]), n: 10 }));
    T.oak = { parts: [wood, [cards(outer, 0, 0.78, 3, 0x5a6044, 31, 1.3), cards(inner, 0, 1.15, 3, 0x3b4131, 37, 1.3)]], mats: ['bark', 'leaf'], r: 0.35 };
  }
  // garrigue scrub
  {
    const s = lumpy(new THREE.IcosahedronGeometry(0.9, 1).scale(1, 0.6, 1).translate(0, 0.35, 0), 0.3, 1.8, 1);
    T.bush = { parts: [[shrink(canopyAO(colorize(clean(s), 0x434b29), 0, 0.8), 0.02, 0.8)], [cards([{ c: [0, 0.4, 0], r: [1.0, 0.62, 1.0] }], 70, 0.5, 3, 0x464a32, 17)]], mats: ['core', 'leaf'], r: 0 };
    T.shrub = T.bush;
  }
  // Canary date palm, the tree of every Riviera promenade: fifty arching
  // fronds, each a midrib with two rows of narrow leaflets set in a V, on a
  // stout trunk studded with the scars of the fronds cut before them
  {
    const R = rng(1864), H = 7.2, full = [[], [], []], light = [[], [], []], c = new THREE.Color(), t2 = new THREE.Color();
    const V = () => new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), n = V(), e1 = V(), e2 = V();
    const tri = (a, b, d, ca, cb, cd, lift, [pos, nor, col] = full) => {
      n.crossVectors(e1.subVectors(b, a), e2.subVectors(d, a)).normalize(); if (n.y < 0) n.negate();
      n.lerp(up, lift).normalize();
      for (const [q, k] of [[a, ca], [b, cb], [d, cd]]) { pos.push(q.x, q.y, q.z); nor.push(n.x, n.y, n.z); col.push(k.r, k.g, k.b); }
    };
    const fronds = lite ? 38 : 66, pairs = lite ? 18 : 32;
    for (let f = 0; f < fronds; f++) {
      const age = (f + 0.5) / fronds;                    // 0 the young spear, 1 the oldest, hanging
      const az = f * 2.39996 + (R() - 0.5) * 0.35, len = (3.0 + 0.9 * Math.sin(Math.PI * Math.min(1, age * 1.25 + 0.12))) * (0.93 + R() * 0.14);
      const rise = 1.42 - 1.75 * age ** 0.9 + (R() - 0.5) * 0.16, droop = 0.55 + 0.75 * Math.sin(Math.PI * Math.min(0.85, age + 0.12)) + R() * 0.2;
      const ox = Math.cos(az), oz = Math.sin(az), side = new THREE.Vector3(-oz, 0, ox), twist = (R() - 0.5) * 0.7;
      // the midrib: rises, then its own weight bends it over
      const rib = [], N = 9; let x = 0.16, y = H + 0.28 - age * 0.55, ang = rise;
      for (let i = 0; i <= N; i++) {
        rib.push(new THREE.Vector3(ox * x, y, oz * x)); ang = rise - droop * (i / N) ** 1.4 * 1.15;
        x += Math.cos(ang) * len / N; y += Math.sin(ang) * len / N;
      }
      const at = (t, o) => { const k = Math.min(N - 1e-4, t * N), i = Math.floor(k); return o.copy(rib[i]).lerp(rib[i + 1], k - i); };
      const dry = age > 0.93 ? 0.75 : 0, tone = 0.62 + 0.42 * (1 - age) + R() * 0.14;
      const green = c.set(0x55643a).multiplyScalar(tone).lerp(t2.set(0x8a7448), dry).clone();
      const tip = green.clone().lerp(t2.set(0x8c8f5c), 0.35), deep = green.clone().multiplyScalar(0.6), ribC = new THREE.Color(0x8d8248).multiplyScalar(tone);
      const p = V(), q = V(), dir = V(), o = V(), w = V(), a = V(), b = V(), d = V();
      for (let i = 0; i < N; i++) {
        const wd = 0.05 * (1 - i / N) + 0.008; o.copy(side).multiplyScalar(wd);
        tri(a.copy(rib[i]).sub(o), b.copy(rib[i]).add(o), d.copy(rib[i + 1]), ribC, ribC, ribC, 0.5);
      }
      for (let i = 0; i < pairs; i++) for (const s of [-1, 1]) {
        const t = 0.13 + 0.87 * (i + 0.5 + (R() - 0.5) * 0.5) / pairs;
        at(t, p); at(Math.min(1, t + 0.04), q); dir.subVectors(q, p); if (dir.lengthSq() < 1e-8) dir.subVectors(rib[N], rib[N - 1]); dir.normalize();
        w.crossVectors(side, dir).normalize(); if (w.y < 0) w.negate();
        // longest at mid-frond, swept toward the tip, folded up in a V, tips limp
        const L = (0.14 + 0.46 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.13)) ** 0.7) * (0.86 + R() * 0.28), sweep = 0.55 + 0.75 * t, fold = 0.34 + twist * s * 0.5 + (R() - 0.5) * 0.3;
        o.copy(side).multiplyScalar(s * Math.cos(fold)).addScaledVector(w, Math.sin(fold)).addScaledVector(dir, sweep).normalize();
        const half = (lite ? 0.062 : 0.040) * (1.15 - 0.4 * t);
        a.copy(p).addScaledVector(dir, -half); b.copy(p).addScaledVector(dir, half); d.copy(p).addScaledVector(o, L); d.y -= L * (0.16 + 0.12 * R());
        tri(a, b, d, deep, green, tip, 0.45);
        // every second leaflet, as wide as two: the crown from across the bay,
        // and the one that casts the shadow at any distance
        if (i % 2) { a.copy(p).addScaledVector(dir, -half * 1.7); b.copy(p).addScaledVector(dir, half * 1.7); tri(a, b, d, deep, green, tip, 0.45, light); }
      }
    }
    const crown = new THREE.BufferGeometry();
    ['position', 'normal', 'color'].forEach((k, i) => crown.setAttribute(k, new THREE.Float32BufferAttribute(full[i].concat(light[i]), 3)));
    crown.userData.levels = [full[0].length / 3, light[0].length / 3];
    // the trunk swells at the foot and again under the crown, where the stubs stay on
    const prof = [];
    for (let i = 0; i <= 26; i++) { const k = i / 26; prof.push(new THREE.Vector2(0.33 + 0.16 * Math.exp(-k * 11) + 0.17 * Math.exp(-(((k - 0.965) / 0.055) ** 2)) - (k > 0.985 ? 0.2 : 0), k * (H + 0.25))); }
    const trunk = clean(new THREE.LatheGeometry(prof, lite ? 10 : 18));
    T.palm = { parts: [[colorize(trunk, 0x7d7466)], [crown]], mats: ['palm', 'plain'], r: 0.45, double: true, solid: true, pale: true };
  }
  return T;
}

// The dark inside of a bush or cypress, seen between the leaf cards.
let _foliage;
// the dark heart of a crown, seen between the leaves. At night it has to dim as
// they do (see leafMaterial), or headlamps show it as pale patches.
const foliageMaterial = () => {
  if (_foliage) return _foliage;
  _foliage = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 });
  _foliage.onBeforeCompile = (sh) => {
    sh.uniforms.leafSun = { value: SUN.dir }; sh.uniforms.leafSunCol = { value: SUN.col };
    sh.uniforms.tNoise = { value: noiseTexture() };
    // up close the heart is leaves too, deeper in and darker
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHeart, vHeartN;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vHeart = position; vHeartN = normal;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform vec3 leafSun, leafSunCol; varying vec3 vHeart, vHeartN;\n' + FOLIAGE)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec2 hq = abs(vHeartN.x) > abs(vHeartN.z) ? vHeart.zy : vHeart.xy; float lf = foliage(hq * vec2(1.0, 0.55), 0.022);
          diffuseColor.rgb *= mix(1.0, 0.42 + 0.46 * lf, 1.0 - smoothstep(60.0, 190.0, length(vViewPosition))); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      reflectedLight.directDiffuse *= mix(0.055, 1.0, smoothstep(0.05, 0.4, leafSun.y) * smoothstep(0.4, 2.0, leafSunCol.g));`);
  };
  _foliage.customProgramCacheKey = () => 'crown-heart';
  return _foliage;
};

// A roadside is never one plant. Species grow in patches, with strays between:
// [red, green, blue, height], balanced so that the whole keeps its measured colour.
const SPECIES = [
  [0.74, 0.82, 0.78, 1.08],  // mastic: dark, glossy, tall
  [1.10, 1.08, 1.50, 0.78],  // rosemary and lavender cotton: grey
  [1.30, 1.24, 0.80, 0.84],  // spurge and young broom: yellow-green
  [0.95, 1.02, 0.92, 1.00],  // kermes oak
  [1.52, 1.14, 0.86, 0.70],  // rock rose gone brown in the summer
];
function speciesAt(x, z) {
  const h = (a, b) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
  const stray = h(x, z) < 0.35, k = stray ? h(z, x) : h(Math.floor(x / 7 + 0.8 * Math.sin(z / 9)), Math.floor(z / 7 + 0.8 * Math.sin(x / 9)));
  return SPECIES[k < 0.32 ? 0 : k < 0.52 ? 1 : k < 0.70 ? 2 : k < 0.92 ? 3 : 4];
}

export function buildScenery(world, scene) {
  const r = rng(1957);
  const T = treeGeoms();
  const inst = {};
  const put = (type, x, z, s = 1, tilt = 0) => {
    (inst[type] = inst[type] || []).push([x, world.heightRaw(x, z) - 0.15, z, s, r() * Math.PI * 2, tilt]);
    if (T[type].r) world.addObstacle({ x, z, r: T[type].r * s });
  };
  const freeOfRoad = (x, z, m) => world.roadQuery(x, z).d > ROAD_W + m;
  const slopeAt = (x, z) => Math.hypot(world.heightRaw(x + 2, z) - world.heightRaw(x - 2, z), world.heightRaw(x, z + 2) - world.heightRaw(x, z - 2)) / 4;
  const houses = [];

  // ---------- roadside rows: cypress alleys & plane-tree avenue ----------
  const R = world.road;
  for (let i = 0; i < R.length; i += 1) {
    const p = R[i];
    const inland = coastZ(p.x) - p.z;
    // plane trees lining the plateau road
    if (p.z < -650 && p.x > -700 && p.x < 400 && i % 9 === 0) {
      for (const s of [-1, 1]) put('plane', p.x + p.nx * (ROAD_W + 3.2) * s, p.z + p.nz * (ROAD_W + 3.2) * s, 0.9 + r() * 0.2);
    }
    // cypress pairs and groups
    if (inland > 200 && i % 23 === 0 && r() < 0.6) {
      const s = r() < 0.5 ? -1 : 1;
      for (let k = 0; k < 3 + Math.floor(r() * 4); k++) {
        const d = ROAD_W + 6 + k * 4.5;
        put('cypress', p.x + p.nx * d * s + p.tx * (r() - 0.5) * 3, p.z + p.nz * d * s + p.tz * (r() - 0.5) * 3, 0.8 + r() * 0.5);
      }
    }
    // stone pines along the corniche
    if (inland < 200 && i % 9 === 0 && r() < 0.55) {
      const s = r() < 0.5 ? -1 : 1, d = ROAD_W + 6 + r() * 25;
      const x = p.x + p.nx * d * s, z = p.z + p.nz * d * s;
      if (world.heightRaw(x, z) > 2 && freeOfRoad(x, z, 5)) put('pine', x, z, 0.8 + r() * 0.45, (r() - 0.5) * 0.25);
    }
  }
  // ---------- scattered vegetation ----------
  for (let k = 0; k < 22000; k++) {
    const x = (r() - 0.5) * (2 * HALF - 100), z = (r() - 0.5) * (2 * HALF - 100);
    const h = world.heightRaw(x, z);
    if (h < 2.5 || !freeOfRoad(x, z, 4)) continue;
    const inland = coastZ(x) - z, sl = slopeAt(x, z), n = noise(x / 300, z / 300);
    if (sl > 0.9) continue;
    if (inland < 350 && n > -0.1 && r() < 0.35) put('pine', x, z, 0.75 + r() * 0.5, (r() - 0.5) * 0.3);
    else if (n > 0.35 && sl < 0.35 && r() < 0.5) put('olive', x, z, 0.8 + r() * 0.5);
    else if (n < -0.3 && r() < 0.3) put('cypress', x, z, 0.7 + r() * 0.6);
    else if (r() < 0.5) put('bush', x, z, 0.6 + r() * 1.2);
  }
  // olive groves on terraces near the village
  for (let g = 0; g < 10; g++) {
    const cx = -800 + r() * 1800, cz = -500 + r() * 380;
    const a = r() * Math.PI;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 8; j++) {
      const lx = (i - 3) * 9, lz = (j - 4) * 9;
      const x = cx + lx * Math.cos(a) - lz * Math.sin(a), z = cz + lx * Math.sin(a) + lz * Math.cos(a);
      if (world.heightRaw(x, z) > 4 && freeOfRoad(x, z, 5) && slopeAt(x, z) < 0.5) put('olive', x + r(), z + r(), 0.8 + r() * 0.4);
    }
  }

  // ---------- lavender fields ----------
  const candidateRows = [];
  const north = R.filter((p) => p.z < -420);
  const fieldsAt = [];
  for (let f = 0, tries = 0; f < 18 && tries < 1500; tries++) {
    const p = north[Math.floor(r() * north.length)];
    const fw = 50 + r() * 50, fl = 40 + r() * 40;
    const side = r() < 0.5 ? -1 : 1, off = ROAD_W + 8 + fw / 2 + r() * 30;
    const cx = p.x + p.nx * off * side, cz = p.z + p.nz * off * side;
    const a = Math.atan2(p.tx, p.tz) + Math.PI / 2 + (r() - 0.5) * 0.3;
    if (fieldsAt.some((q) => Math.hypot(q[0] - cx, q[1] - cz) < 110)) continue;
    if (world.heightRaw(cx, cz) < 15 || slopeAt(cx, cz) > 0.45) continue;
    let bad = 0;
    for (let i = 0; i < 10; i++) { const x = cx + (r() - 0.5) * fw, z = cz + (r() - 0.5) * fl; if (slopeAt(x, z) > 0.55) bad++; }
    if (bad > 2) continue;
    fieldsAt.push([cx, cz]);
    f++;
    for (let i = 0; i < fw / 1.7; i++) {
      const off = -fw / 2 + i * 1.7;
      const segs = Math.ceil(fl / 6);
      for (let k = 0; k < segs; k++) {
        const along = -fl / 2 + (k + 0.5) * (fl / segs);
        const x = cx + off * Math.cos(a) - along * Math.sin(a), z = cz + off * Math.sin(a) + along * Math.cos(a);
        if (!freeOfRoad(x, z, 2) || slopeAt(x, z) > 0.42) continue; // no farmer ploughs a cliff
        candidateRows.push([x, world.heightRaw(x, z) - 0.05, z, a, f]);
      }
    }
    if (r() < 0.8) {
      // a stone cabanon at the edge of the field
      const x = cx + (fw / 2 + 8) * Math.cos(a), z = cz + (fw / 2 + 8) * Math.sin(a);
      if (freeOfRoad(x, z, 8)) houses.push({ x, z, w: 5, d: 4, h: 3.2, rot: a, kind: 'stone' });
    }
  }
  // ---------- village: Saint-Amour-des-Lavandes ----------
  const vil = PLACES.find((p) => p.kind === 'village');
  {
    let best = null;
    for (const p of R) { const d = Math.hypot(p.x - vil.x, p.z - vil.z); if (!best || d < best.d) best = { d, p }; }
    vil.x = best.p.x; vil.z = best.p.z;
  }
  const village = { x: vil.x, z: vil.z };
  const canPlace = (x, z, w, d, margin = 2.5) => {
    if (!freeOfRoad(x, z, Math.max(w, d) * 0.6 + 5)) return false;
    for (const h of houses) if (Math.hypot(h.x - x, h.z - z) < (Math.max(h.w, h.d) + Math.max(w, d)) * 0.55 + margin) return false;
    return world.heightRaw(x, z) > 3;
  };
  for (let k = 0, n = 0; k < 900 && n < 75; k++) {
    const a = r() * Math.PI * 2, d = 14 + Math.pow(r(), 0.8) * 120;
    const x = village.x + Math.cos(a) * d, z = village.z + Math.sin(a) * d;
    const w = 6 + r() * 6, dd = 6 + r() * 5;
    if (!canPlace(x, z, w, dd, 1.2)) continue;
    const q = world.roadQuery(x, z);
    const rot = q.d < 60 ? Math.atan2(q.tx, q.tz) + (r() < 0.5 ? 0 : Math.PI / 2) : r() * Math.PI;
    houses.push({ x, z, w, d: dd, h: 6 + Math.floor(r() * 3) * 3, rot, kind: 'house' });
    n++;
  }
  // church with bell tower
  {
    let placed = false;
    for (let k = 0; k < 200 && !placed; k++) {
      const a = r() * Math.PI * 2, d = 25 + r() * 40;
      const x = village.x + Math.cos(a) * d, z = village.z + Math.sin(a) * d;
      if (canPlace(x, z, 10, 18, 3)) { houses.push({ x, z, w: 10, d: 18, h: 11, rot: r() * Math.PI, kind: 'church' }); placed = true; }
    }
  }
  // square: plane trees and festoon lights
  const square = [];
  for (let k = 0; k < 400 && square.length < 6; k++) {
    const a = r() * Math.PI * 2, d = 8 + r() * 30;
    const x = village.x + Math.cos(a) * d, z = village.z + Math.sin(a) * d;
    if (!freeOfRoad(x, z, 3)) continue;
    if (houses.some((h) => Math.hypot(h.x - x, h.z - z) < Math.max(h.w, h.d) * 0.7 + 3)) continue;
    if (square.some((s) => Math.hypot(s.x - x, s.z - z) < 9)) continue;
    square.push({ x, z });
    put('plane', x, z, 0.85);
  }
  // ---------- coastal villas, Port-Bleu ----------
  const port = PLACES.find((p) => p.kind === 'coast');
  port.z = coastZ(port.x) - 60;
  for (let k = 0, n = 0; k < 2500 && n < 55; k++) {
    const x = -1400 + r() * 2700;
    const nearPort = Math.abs(x - port.x) < 260;
    if (!nearPort && r() < 0.6) continue;
    const z = coastZ(x) - (12 + r() * (nearPort ? 180 : 260));
    const w = 7 + r() * 6, d = 6 + r() * 5;
    if (!canPlace(x, z, w, d, nearPort ? 1.5 : 6)) continue;
    if (slopeAt(x, z) > 0.8) continue;
    houses.push({ x, z, w, d, h: (nearPort ? 6 : 3) + Math.floor(r() * 3) * 3, rot: Math.atan2(1, 0) + (r() - 0.5) * 0.4, kind: nearPort ? 'house' : 'villa' });
    n++;
  }
  // isolated mas (farmhouses) inland
  for (let k = 0, n = 0; k < 3000 && n < 30; k++) {
    const x = (r() - 0.5) * 3000, z = -1600 + r() * 1700;
    if (coastZ(x) - z < 300 || slopeAt(x, z) > 0.3) continue;
    const w = 12 + r() * 8, d = 7 + r() * 3;
    if (!canPlace(x, z, w, d, 20)) continue;
    houses.push({ x, z, w, d, h: 6, rot: r() * Math.PI, kind: 'mas' });
    n++;
    for (let i = 0; i < 2; i++) put('cypress', x + (r() - 0.5) * 30, z + (r() - 0.5) * 30, 0.9);
  }

  // Keep fields away from cottages and leave the village centre clear.
  const rows = candidateRows.filter(([x,,z]) => Math.hypot(x-village.x,z-village.z)>106 &&
    !houses.some(h => Math.abs(h.x-x)<h.w/2+4 && Math.abs(h.z-z)<h.d/2+4));
  world.lavender = rows;
  world.lavenderNear = [];
  if (rows.length) {
    // A segment follows the actual field gradient along its long axis: eight
    // clipped domes in a row, grey-green below and violet with heads on top.
    // Far off a plain mound carries the colour; near by, stems stand out of it.
    const L = 6, BUSH = 0.75, dome = (z) => Math.sqrt(1 - 0.86 * Math.abs(((z + L / 2) / BUSH) % 1 * 2 - 1) ** 2.4), lr = rng(2207);
    const mound = (NL, NA, grow, top = 1) => {
      const pos = [], col = [], idx = [], cTop = new THREE.Color(0x7a68ad), cBot = new THREE.Color(0x3d4534), c = new THREE.Color();
      for (let i = 0; i <= NL; i++) {
        const z = -L / 2 + (i / NL) * L, bump = (0.36 + 0.05 * noise(z * 1.3, 3.1)) * (NL > 12 ? dome(Math.min(z, L / 2 - 1e-4)) : 0.88) * grow;
        for (let j = 0; j <= NA; j++) {
          const a = (j / NA) * Math.PI;
          pos.push(Math.cos(a) * bump * 1.05, Math.sin(a) * bump * 1.15, z);
          c.copy(cBot).lerp(cTop, top * smooth(0.35, 0.95, Math.sin(a))); col.push(c.r, c.g, c.b);
        }
      }
      for (let i = 0; i < NL; i++) for (let j = 0; j < NA; j++) { const a = i * (NA + 1) + j, b = a + NA + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
      return { pos, col, idx };
    };
    const build = ({ pos, col, idx }) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx); g.computeVertexNormals(); return g;
    };
    const g = lavenderHedge(build(mound(6, 4, 0.62, 0.0)), L, BUSH), fine = mound(lite ? 16 : 24, 5, 0.16, 0);
    // stems fan out from the heart of each bush, a flower head on every tip
    for (let b = 0; b < 8; b++) for (let i = 0; i < (lite ? 52 : 120); i++) {
      const z0 = -L / 2 + (b + 0.5) * BUSH, th = lr() * 6.283, tilt = Math.sqrt(lr()) * 1.25, dx = Math.cos(th) * Math.sin(tilt), dz = Math.sin(th) * Math.sin(tilt), dy = Math.cos(tilt);
      const len = 0.50 + 0.16 * lr() - 0.05 * tilt, f = lr() * 6.283, w = 0.0045, hw = 0.010 + 0.005 * lr(), h = 0.055 + 0.05 * lr(), o = fine.pos.length / 3, ax = Math.cos(f), az = Math.sin(f), t = 0.7 + 0.6 * lr();
      const at = (l) => [dx * l * 0.72, dy * l + 0.02, z0 + dz * l * 0.72], v = (l, k) => { const p = at(l); fine.pos.push(p[0] + ax * k, p[1], p[2] + az * k); };
      v(0.06, w * 1.5); v(0.06, -w * 1.5); v(len, 0); v(len - 0.01, 0); v(len + h * 0.45, hw); v(len + h * 0.45, -hw); v(len + h, 0);
      const gr = [0.145 * t, 0.175 * t, 0.085 * t], vi = lr() < 0.12 ? [0.255, 0.21, 0.24] : [0.23, 0.16, 0.375];
      fine.col.push(...gr, ...gr, ...gr); for (const q of [0.8, 1, 1, 1.35]) fine.col.push(...vi.map((c) => c * t * q));
      fine.idx.push(o, o + 1, o + 2, o + 3, o + 5, o + 4, o + 4, o + 5, o + 6);
    }
    // below the flowers the bush is a cushion of narrow grey-green leaves
    for (let b = 0; b < 8; b++) for (let i = 0; i < (lite ? 34 : 110); i++) {
      const z0 = -L / 2 + (b + 0.5) * BUSH, th = lr() * 6.283, tilt = 0.25 + 1.2 * Math.sqrt(lr()), len = 0.20 + 0.16 * lr(), w = lite ? 0.012 : 0.008, t = 0.55 + 0.8 * lr(), o = fine.pos.length / 3;
      const dx = Math.cos(th) * Math.sin(tilt), dz = Math.sin(th) * Math.sin(tilt), ax = -Math.sin(th) * w, az = Math.cos(th) * w, r0 = 0.05 + 0.10 * lr();
      const bx = dx * r0, bz = z0 + dz * r0 * 1.4, by = 0.03 + 0.10 * lr();
      fine.pos.push(bx + ax, by, bz + az, bx - ax, by, bz - az, bx + dx * len, by + Math.cos(tilt) * len, bz + dz * len);
      for (const q of [0.45, 0.45, 1.15]) fine.col.push(0.20 * t * q, 0.235 * t * q, 0.145 * t * q);
      fine.idx.push(o, o + 1, o + 2);
    }
    const nearG = build(fine);
    // violet specks over green, as fine as the eye can part them
    const speckled = (near) => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide, ...(near ? {} : { map: lavenderTexture(), alphaTest: 0.4 }) });
      m.onBeforeCompile = (sh) => { sh.uniforms.tNoise = { value: noiseTexture() };
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLav;').replace('#include <begin_vertex>', `#include <begin_vertex>
vLav = position + vec3(fract(instanceMatrix[3].xz * 0.71) * 9.0, 0.0).xzy;${near || lite ? '' : `
// near by it makes way for the modelled bushes
transformed.xy *= mix(0.15, 1.0, smoothstep(22.0, 32.0, distance(cameraPosition, instanceMatrix[3].xyz)));`}`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLav;' + NOISE).replace('#include <color_fragment>', `#include <color_fragment>
          { vec2 q = vec2(vLav.x * 1.3 + vLav.y, vLav.z); float s = pbN(q * 34.0) * 0.6 + pbN(q * 71.0) * 0.4, far = smoothstep(0.012, 0.05, length(fwidth(q)));
            ${near ? 'diffuseColor.rgb *= mix(0.35 + 1.3 * s, 1.0, far);' : '// no two bushes flower alike\ndiffuseColor.rgb *= 0.72 + 0.56 * pbN(vec2(floor(vLav.z / 0.75) * 3.7, vLav.x * 0.2) + 5.0);'} }`)
          .replace('#include <alphatest_fragment>', near ? '' : `// thin stems average away in the small mips: give the cover back
            diffuseColor.a *= 1.0 + 0.45 * clamp(log2(length(fwidth(vMapUv * vec2(2048.0, 512.0)))), 0.0, 4.0);
            #include <alphatest_fragment>`)
          .replace('#include <normal_fragment_begin>', near ? '#include <normal_fragment_begin>' : '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
      };
      m.customProgramCacheKey = () => 'lavender' + near; return m; };
    const lmat = speckled(false), nmat = speckled(true);
    const byField = new Map();
    for (const row of rows) { if (!byField.has(row[4])) byField.set(row[4], []); byField.get(row[4]).push(row); }
    for (const list of byField.values()) {
      const m = new THREE.InstancedMesh(g, lmat, list.length);
      list.forEach(([x, y, z, a], i) => {
        const dx = -3*Math.sin(a), dz = 3*Math.cos(a);
        const slope = (world.heightRaw(x+dx,z+dz)-world.heightRaw(x-dx,z-dz))/6;
        tmpQ.setFromEuler(tmpE.set(-Math.atan(slope), -a, 0,'YXZ'));
        m.setMatrixAt(i, tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(1, 0.9 + 0.2 * noise(x, z), Math.hypot(1,slope))));
      });
      m.receiveShadow = true;
      m.computeBoundingSphere();
      scene.add(m); (world.lavenderFields ||= []).push(m);
      const near = new Map();
      list.forEach((row, i) => { const k = Math.floor(row[0] / 16) + ',' + Math.floor(row[2] / 16); near.has(k) || near.set(k, []); near.get(k).push(i); });
      for (const ids of near.values()) {
        const n = new THREE.InstancedMesh(nearG, nmat, ids.length);
        ids.forEach((i, j) => { m.getMatrixAt(i, tmpM); n.setMatrixAt(j, tmpM); });
        n.receiveShadow = true; n.layers.set(1); n.userData.limit = lite ? 18 : 32; n.computeBoundingSphere(); world.lavenderNear.push(n); scene.add(n);
      }
    }
  }

  const lights = buildHouses(world, scene, houses, rng(866));

  // Garden borders and small cypress groups frame the villas. Keep
  // plantings clear of entrances, neighbouring walls and the carriageway.
  const garden = rng(1803);
  for (const h of houses) {
    if (h.kind === 'church' || h.kind === 'stone') continue;
    const side = garden()<0.5 ? 1 : -1;
    for (let j=0; j<22; j++) {
      const u = (garden()-0.5)*(h.w+4), v = (garden()-0.5)*(h.d+4);
      const x = h.x+u*Math.cos(h.rot)+v*Math.sin(h.rot);
      const z = h.z+v*Math.cos(h.rot)-u*Math.sin(h.rot);
      if (Math.abs(u)<h.w/2+0.6 && Math.abs(v)<h.d/2+0.6) continue;
      if (Math.hypot(x-h.entryX,z-h.entryZ)<1.8 || !freeOfRoad(x,z,2) || world.collide(x,z,0.45)) continue;
      const y = world.heightRaw(x,z);
      if (j<3 && u*side>0) {
        inst.cypress.push([x,y-0.16,z,0.63+garden()*0.39,garden()*6,0]);
        world.addObstacle({x,z,r:0.38});
      } else inst.bush.push([x,y-0.08,z,0.62+garden()*0.78,garden()*6,0]);
    }
  }

  // Irregular colonies of low evergreen scrub. Use an independent seed so
  // planting never changes obstacle positions or the village layout.
  const wild = rng(763);
  for (let i = 0; i < R.length; i += 2) {
    const p = R[i], side = wild() < 0.5 ? -1 : 1;
    const d = side * (7 + 54 * wild() ** 1.7);
    const cx = p.x + p.nx*d, cz = p.z + p.nz*d;
    if (noise(cx/31, cz/31) < -0.25 || houses.some(h => Math.hypot(h.x-cx,h.z-cz) < 12)) continue;
    const scale = 0.29 + wild()*0.72;
    for (let k = 0; k < 8; k++) {
      const x = cx + (wild()-0.5)*9, z = cz + (wild()-0.5)*6;
      const y = world.heightRaw(x,z);
      if (y < 2 || !freeOfRoad(x,z,2.1) || slopeAt(x,z) > 1.2) continue;
      inst.bush.push([x, y-0.08, z, scale*(0.45+wild()), wild()*6.28, 0]);
    }
  }

  // Maquis closes in on the road, as it does in every photograph of this
  // coast: a wall of shrubs on the land side, broken by gaps, and kept low
  // where the ground falls away so the sea stays in view.
  const hedge = rng(4107);
  for (let i = 0; i < R.length; i++) for (const side of [-1, 1]) {
    const p = R[i];
    if (noise(i / 17 + side * 50, 3.3) < -0.34 + 0.2 * hedge()) continue;
    const seaward = world.heightRaw(p.x + p.nx*side*22, p.z + p.nz*side*22) < p.y - 1.5;
    for (let k = 0; k < (seaward ? 1 : 3); k++) {
      const d = side * (6.6 + (seaward ? 4 : 7.5) * hedge() ** 1.3), along = 2 * hedge() - 1;
      const x = p.x + p.nx*d + p.tx*along, z = p.z + p.nz*d + p.tz*along, y = world.heightRaw(x, z);
      if (y < 2.4 || !freeOfRoad(x, z, 2.3) || slopeAt(x, z) > 1.3 || world.collide(x, z, 0.8) ||
          houses.some(h => Math.hypot(h.x-x, h.z-z) < Math.max(h.w, h.d) * 0.5 + 5) ||
          fieldsAt.some(([a, b]) => Math.hypot(a-x, b-z) < 34)) continue;
      const tall = Math.max(0, Math.abs(d) - 6.6) / 7.5;
      inst.bush.push([x, y - 0.12, z, (seaward ? 0.45 + 0.35 * hedge() : 0.65 + 0.7 * hedge() + 1.0 * tall), hedge() * 6.28, 0]);
    }
  }

  // Behind the shrubs stand holm oaks, with a pine here and there: in the
  // photographs the woods come down to the verge on the land side.
  const wood = rng(5519);
  for (let i = 0; i < R.length; i += 2) for (const side of [-1, 1]) {
    const p = R[i];
    if (noise(i / 26 + side * 31, 8.7) < -0.12 + 0.25 * wood()) continue;
    if (world.heightRaw(p.x + p.nx*side*22, p.z + p.nz*side*22) < p.y - 1.5) continue;
    const d = side * (9.2 + 11 * wood() ** 1.5), along = 3 * wood() - 1.5;
    const x = p.x + p.nx*d + p.tx*along, z = p.z + p.nz*d + p.tz*along;
    if (world.heightRaw(x, z) < 3 || !freeOfRoad(x, z, 5) || slopeAt(x, z) > 1.1 || world.collide(x, z, 1.6) ||
        houses.some(h => Math.hypot(h.x-x, h.z-z) < Math.max(h.w, h.d) * 0.5 + 6) ||
        fieldsAt.some(([a, b]) => Math.hypot(a-x, b-z) < 36)) continue;
    // not put(): that draws from the shared sequence and would move the rocks
    const type = wood() < 0.13 ? 'pine' : 'oak', size = 0.72 + (type === 'oak' ? 0.6 : 0.35) * wood();
    (inst[type] ||= []).push([x, world.heightRaw(x, z) - 0.15, z, size, wood() * 6.28, (wood() - 0.5) * 0.14]);
    world.addObstacle({ x, z, r: T[type].r * size });
  }

  // Small stands on the inland slopes, with open stretches between them.
  const ridge = rng(396);
  for (let i=0; i<R.length; i+=14) {
    const p = R[i];
    if (p.x > -660 && p.z > -400 || ridge()<0.34) continue;
    const offset = (ridge()<0.5 ? -1 : 1)*(21 + ridge()*105);
    for (let j=0; j<10; j++) {
      const x = p.x+p.nx*offset+32*(ridge()-0.5);
      const z = p.z+p.nz*offset+32*(ridge()-0.5);
      if (!freeOfRoad(x,z,7) || world.heightRaw(x,z)<12 || slopeAt(x,z)>0.64 ||
          world.collide(x,z,2.2) || fieldsAt.some(([a,b]) => Math.hypot(a-x,b-z)<56)) continue;
      const type = j%4 ? 'olive' : 'pine';
      const size = 0.68+ridge()*0.62;
      inst[type].push([x,world.heightRaw(x,z)-0.12,z,size,ridge()*6.28,0.07*(ridge()-0.5)]);
      world.addObstacle({x,z,r:T[type].r*size});
    }
  }
  // Break up the open banks with patches of low scrub and olive trees.
  const scrub = rng(608);
  for (let i=0; i<R.length; i+=6) {
    const p=R[i];
    const side=scrub()<.5?-1:1;
    const distance=side*(9+scrub()*26);
    const x=p.x+distance*p.nx, z=p.z+distance*p.nz;
    if (world.heightRaw(x,z)<3 || world.collide(x,z,4) || !freeOfRoad(x,z,7)) continue;
    if (scrub()<.32) put('olive',x,z,.56+scrub()*.57);
    for (let k=0;k<6;k++) {
      const bx=x+scrub()*7-3.5, bz=z+scrub()*7-3.5;
      if (freeOfRoad(bx,bz,5) && world.heightRaw(bx,bz)>2) put('bush',bx,bz,.32+scrub()*.95);
    }
  }

  // Maquis over the open hillsides: tens of thousands in life, a few thousand
  // here, all of them cheap pictures except the handful beside the car.
  {
    const coarse = matchMedia('(pointer: coarse)').matches, wild2 = rng(9021), seen = new Set();
    inst.shrub = [];
    for (let i = 0; i < R.length; i += 2) for (let k = 0; k < (coarse ? 26 : 44); k++) {
      const p = R[i], d = (wild2() < 0.5 ? -1 : 1) * (13 + 200 * wild2() ** 1.7);
      const x = p.x + p.nx * d + (wild2() - 0.5) * 9, z = p.z + p.nz * d + (wild2() - 0.5) * 9;
      if (noise(x / 38, z / 38) + 0.5 * noise(x / 13, z / 13 + 7) < -0.42 + 0.5 * wild2()) continue;
      const cell = Math.round(x / 2.2) + ',' + Math.round(z / 2.2), y = world.heightRaw(x, z);
      if (seen.has(cell) || y < 4 || !freeOfRoad(x, z, 9) || slopeAt(x, z) > 1.1 ||
          houses.some(h => Math.hypot(h.x-x, h.z-z) < Math.max(h.w, h.d) * 0.5 + 6) ||
          fieldsAt.some(([a, b]) => Math.hypot(a-x, b-z) < 40)) continue;
      seen.add(cell);
      inst.shrub.push([x, y - 0.15, z, 0.7 + 1.3 * wild2() ** 1.5, wild2() * 6.28, 0]);
    }
  }

  // ---------- trees: instanced ----------
  // Gardens around the villas and pockets of shade on the corniche.
  for (const h of houses) {
    if (h.z<0 || h.kind==='church') continue;
    for (const sign of [-1,1]) {
      const x=h.x+Math.cos(h.rot)*sign*(h.w*.5+2.4), z=h.z-Math.sin(h.rot)*sign*(h.w*.5+2.4);
      if (freeOfRoad(x,z,5) && !world.collide(x,z,1.2) && world.heightRaw(x,z)>2)
        put('cypress',x,z,.68+scrub()*.54);
    }
  }
  const gardens = rng(559);
  for (let i=0; i<R.length; i+=7) {
    const p=R[i];
    if (coastZ(p.x)-p.z>190 || p.z<0 || gardens()<.21) continue;
    const side=p.nz>0?-1:1;
    const d=side*(6.9+gardens()*2.2);
    const x=p.x+p.nx*d, z=p.z+p.nz*d;
    if (world.collide(x,z,2) || !freeOfRoad(x,z,2.6)) continue;
    put('pine',x,z,.83+gardens()*.5,(gardens()-.5)*.21);
  }
  // Date palms: a row along the front at Port-Bleu and in the villa gardens
  // by the sea, as they have stood there since the first winter visitors.
  {
    const w = rng(1887);
    inst.palm = [];
    const plant = (x, z, s) => {
      if (world.heightRaw(x, z) < 2 || !freeOfRoad(x, z, 2.4) || slopeAt(x, z) > 0.8 || world.collide(x, z, 1.4) || houses.some((h) => Math.hypot(h.x - x, h.z - z) < Math.max(h.w, h.d) * 0.5 + 2.5)) return;
      inst.palm.push([x, world.heightRaw(x, z) - 0.15, z, s, w() * 6.28, (w() - 0.5) * 0.12]);
      world.addObstacle({ x, z, r: T.palm.r * s });
    };
    for (let i = 0; i < R.length; i++) {
      const p = R[i], inland = coastZ(p.x) - p.z; if (inland > 230 || p.z < 0) continue;
      const near = Math.abs(p.x - port.x) < 330;
      if (near ? i % 3 === 0 : i % 11 === 0 && w() < 0.55) for (const s of near ? [-1, 1] : [w() < 0.5 ? -1 : 1]) {
        const d = s * (ROAD_W + 3.4 + (near ? 0.5 : 7) * w()); plant(p.x + p.nx * d, p.z + p.nz * d, 0.85 + 0.4 * w());
      }
    }
    for (const h of houses) if (h.z > 0 && h.kind !== 'church' && w() < 0.5) {
      const a = w() * 6.28, d = Math.max(h.w, h.d) * 0.5 + 3.2; plant(h.x + Math.cos(a) * d, h.z + Math.sin(a) * d, 0.75 + 0.55 * w());
    }
  }
  const detailMeshes = [];
  const groves = [];
  for (const [type, list] of Object.entries(inst)) {
    const def = T[type];
    const byChunk = new Map(), chunk = type === 'shrub' || type === 'bush' ? 95 : type === 'palm' ? 55 : lite ? 90 : 165;
    for (const it of list) {
      const k = Math.floor(it[0] / chunk) + ',' + Math.floor(it[2] / chunk);
      if (!byChunk.has(k)) byChunk.set(k, []);
      byChunk.get(k).push(it);
    }
    const sprite=def.sprite||=treeSprite(def);
    const batches=new Map();
    def.parts.forEach((geos, pi) => {
      const g = geos.length > 1 ? mergeGeometries(geos) : geos[0];
      const kind = def.mats[pi];
      // Leaf cards in shuffled order: any first part of them is the whole crown,
      // only thinner. The shadow needs its outline and dapple, not every leaf.
      const thin = kind === 'leaf' && shuffleCards(g);
      const mat = kind === 'core' ? foliageMaterial() : kind === 'leaf' ? leafMaterial() : kind === 'palm' ? palmMaterial() : kind === 'bark' ? barkMaterial(type === 'plane') : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: def.double ? THREE.DoubleSide : THREE.FrontSide });
      for (const items of byChunk.values()) {
        const m = new THREE.InstancedMesh(g, mat, items.length);
        const c = new THREE.Color(), low = type === 'bush' || type === 'shrub';
        items.forEach(([x, y, z, s, rot, tilt], i) => {
          const kin = low ? speciesAt(x, z) : null;
          tmpQ.setFromEuler(tmpE.set(tilt, rot, tilt * 0.5));
          m.setMatrixAt(i, tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(type === 'shrub' ? s * 1.35 : s, s * (0.96 + 0.16 * Math.sin(x * 7 + z)) * (kin ? kin[3] : 1), s * (1 + .18*Math.cos(x-z)))));
          const v = 0.83 + 0.38 * Math.abs(Math.sin(x * 12.9 + z * 78.2));
          if (kind === 'bark') m.setColorAt(i, c.setRGB(v, v, v * 0.98));
          else m.setColorAt(i, c.setRGB(v * (1 + 0.13 * Math.sin(x)) * (kin ? kin[0] : 1), v * (kin ? kin[1] : 1), v * (0.96 + 0.13 * Math.cos(z)) * (kin ? kin[2] : 1)));
        });
        m.castShadow = type !== 'bush' && type !== 'shrub';
        // hard shadow edges cut a crown into plates: leaves take their shade
        // from the shape of the whole crown instead (see leafMaterial)
        m.receiveShadow = kind !== 'leaf';
        if (thin) {
          m.onBeforeShadow = () => g.setDrawRange(0, thin);
          m.onAfterShadow = () => g.setDrawRange(0, Infinity);
        }
        if (g.userData.levels) {
          const [all, few] = g.userData.levels;
          m.onBeforeShadow = () => g.setDrawRange(all, few);
          m.onAfterShadow = () => g.setDrawRange(0, all);
          m.onBeforeRender = () => (m.userData.light ? g.setDrawRange(all, few) : g.setDrawRange(0, all));
        }
        m.computeBoundingSphere();
        if (!pi) {
          const far=new THREE.InstancedMesh(sprite.geo,sprite.mat,items.length);
          far.instanceMatrix=m.instanceMatrix;
          far.instanceColor=m.instanceColor;
          far.computeBoundingSphere();
          scene.add(far);
          const batch={far,parts:[],bounds:far.boundingSphere.clone(),bush:type==='bush'||type==='shrub',reach:type==='shrub'?[330,8]:type==='bush'?[420,36]:[960,0]};
          batches.set(items,batch);
          groves.push(batch);
        }
        if(kind==='leaf') m.layers.set(1);
        const batch=batches.get(items);
        batch.bounds.union(m.boundingSphere);
        batch.parts.push({mesh:m});
        scene.add(m);
      }
    });
  }

  plantMaquis(world, scene, T.shrub.sprite, slopeAt, houses, fieldsAt, detailMeshes);
  buildGroundCover(world, scene, inst, r, slopeAt, houses, detailMeshes, groves);

  // ---------- festoon lights + bunting in the square ----------
  if (square.length > 1) buildFestoon(world, scene, square, lights);

  buildRoadside(world, scene, r, lights);
  buildCoastExtras(world, scene, r, port, lights);
  return { lights, houses, village, port, counts: Object.fromEntries(Object.entries(inst).map(([k, v]) => [k, v.length])), rows: rows.length, fields: rows.length ? rows.slice(0, 1) : [] };
}

// Lavender from a few steps away to the far end of the field: the flowering
// stems of four bushes drawn once, on leaning sheets along the row and one
// across every bush, so a row ends in flower heads instead of a smooth tube.
let _lavTex;
function lavenderTexture() {
  if (_lavTex) return _lavTex;
  const W = 2048, H = 512, k = W / 3, q = rng(4417), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d'); c.lineCap = 'round';
  c.fillStyle = '#3c432e'; c.fillRect(0, H - 26, W, 26);
  // from the shaded heart of the bush out to the sunlit stems in front
  for (let pass = 0; pass < 4; pass++) for (let b = 0; b < 4; b++) for (let i = 0; i < 105; i++) {
    const x0 = (b + 0.5) * W / 4, tilt = (q() * 2 - 1) * (1.18 - pass * 0.08), len = (0.40 + 0.24 * q() - 0.07 * Math.abs(tilt)) * k * 1.08, light = 0.34 + pass * 0.2 + 0.24 * q();
    const x1 = x0 + Math.sin(tilt) * len * 0.62, y1 = H - 6 - Math.cos(tilt) * len, h = (0.045 + 0.05 * q()) * k;
    const rgb = (r, g, b2, l = light) => `rgb(${[r, g, b2].map((v) => Math.min(255, Math.round(v * l))).join()})`, faded = q() < 0.14, buds = 4 + Math.floor(q() * 3), wide = 5 + 2.5 * q();
    for (const wrap of [-W, 0, W]) {
      c.strokeStyle = rgb(112, 122, 82); c.lineWidth = 2.2; c.beginPath(); c.moveTo(x0 + (x1 - x0) * 0.1 + wrap, H - 6); c.quadraticCurveTo(x0 + (x1 - x0) * 0.4 + wrap, (H + y1) / 2, x1 + wrap, y1); c.stroke();
      // whorls of small flowers up the spike, thinner to the tip
      for (let u = 0; u < buds; u++) {
        const t = u / (buds - 1), l = light * (0.72 + 0.42 * t);
        c.fillStyle = faded ? rgb(140, 126, 128, l) : rgb(134, 112, 184, l);
        c.beginPath(); c.ellipse(x1 + Math.sin(tilt) * h * t * 0.7 + wrap, y1 - h * t * 0.85, wide * (1 - 0.45 * t), h / buds * 0.44, tilt * 0.6, 0, 7); c.fill();
      }
    }
  }
  _lavTex = new THREE.CanvasTexture(cv); _lavTex.wrapS = THREE.RepeatWrapping; _lavTex.colorSpace = THREE.SRGBColorSpace; _lavTex.anisotropy = lite ? 2 : 4;
  return _lavTex;
}
function lavenderHedge(core, L, BUSH) {
  const pos = [...core.attributes.position.array], col = [...core.attributes.color.array], idx = [...core.index.array], uv = [], nor = [];
  for (let i = 0; i < pos.length / 3; i++) { uv.push(pos[i * 3 + 2] / 3, 0.015); nor.push(0, 1, 0); }
  const quad = (a, b, c, d, u0, u1, nx, nz, k) => {
    const o = pos.length / 3; pos.push(...a, ...b, ...c, ...d); uv.push(u0, 0.02, u1, 0.02, u1, 1, u0, 1);
    for (let i = 0; i < 4; i++) { nor.push(nx, 0.9, nz); const s = i < 2 ? k * 0.55 : k; col.push(s, s, s); }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  };
  const h = 0.72, z = L / 2;
  for (const [x0, x1, u, k] of [[0, 0, 0.37, 1], [-0.10, -0.42, 0, 0.95], [0.10, 0.42, 0.18, 0.95]]) quad([x0, 0, -z], [x0, 0, z], [x1, h * (x1 ? 0.88 : 1), z], [x1, h * (x1 ? 0.88 : 1), -z], u, u + L / 3, x1 * 0.9, 0, k);
  for (let i = 0; i < L / BUSH; i++) { const c = -z + (i + 0.5) * BUSH, u = (i % 4) * 0.25; quad([-0.44, 0, c], [0.44, 0, c], [0.44, h, c], [-0.44, h, c], u, u + 0.25, 0, 0, 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); return g;
}

// Maquis: on every photograph of these hills the slopes are covered with dark
// bushes, thickest where a painted pattern smears worst. Standing cutouts, one
// quad each, from beyond the modelled shrubs of the roadside to the skyline.
function plantMaquis(world, scene, sprite, slopeAt, houses, fieldsAt, detailMeshes) {
  const q = rng(6107), step = lite ? 8 : 5.2, half = world.size / 2 - 30, span = 190, chunks = new Map(), c = new THREE.Color();
  for (let gx = -half; gx < half; gx += step) for (let gz = -half; gz < half; gz += step) {
    const x = gx + (q() - 0.5) * step * 1.7, z = gz + (q() - 0.5) * step * 1.7, pick = q(), size = q(), tone = q();
    const thicket = noise(x / 52 + 3, z / 52) * 0.65 + noise(x / 17, z / 17 + 8) * 0.45;
    if (pick > 0.96 + 1.3 * thicket) continue;
    const y = world.heightRaw(x, z);
    if (y < 5 || slopeAt(x, z) > 1.5) continue;
    const d = world.roadQuery(x, z).d;
    if (d < 34 || fieldsAt.some(([a, b]) => Math.hypot(a - x, b - z) < 52) || houses.some((h) => Math.hypot(h.x - x, h.z - z) < Math.max(h.w, h.d) * 0.5 + 9)) continue;
    const k = Math.floor(x / span) + ',' + Math.floor(z / span);
    if (!chunks.has(k)) chunks.set(k, []);
    chunks.get(k).push([x, y, z, (0.9 + 1.9 * size ** 2.2 + 0.7 * Math.max(0, thicket)) * (lite ? 1.35 : 1), tone]);
  }
  sprite.geo.computeBoundingBox(); const bb = sprite.geo.boundingBox;
  sprite = maquisSprite(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.min.y);
  tmpQ.identity();
  for (const list of chunks.values()) {
    const m = new THREE.InstancedMesh(sprite.geo, sprite.mat, list.length);
    list.forEach(([x, y, z, s, tone], i) => {
      m.setMatrixAt(i, tmpM.compose(tmpP.set(x, y - 0.25 * s, z), tmpQ, tmpS.set(s * 1.15, s * (1.15 + 0.6 * tone), s)));
      const v = 0.46 + 0.5 * ((tone * 7.3) % 1);   // holm oak, rosemary, broom: no two the same green
      m.setColorAt(i, c.setRGB(v * (0.86 + 0.26 * tone), v, v * (1.05 - 0.15 * tone)));
    });
    m.layers.set(1); m.userData.limit = lite ? 420 : 760;
    m.computeBoundingSphere(); scene.add(m); detailMeshes.push(m);
  }
}

// Soft contact shadows under every tree (the sun's shadow map only reaches
// the car's surroundings), grass tufts along the verges and limestone rocks.
function buildGroundCover(world, scene, inst, r, slopeAt, houses, detailMeshes, groves) {
  // chunked instancing so off-screen parts are culled
  const chunked = (items, geo, mat, set, shadow = false) => {
    const by = new Map();
    const span = geo === TEX.outcrop ? 80 : 135;
    for (const it of items) { const k = Math.floor(it.x / span) + ',' + Math.floor(it.z / span); if (!by.has(k)) by.set(k, []); by.get(k).push(it); }
    for (const list of by.values()) {
      const m = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((it, i) => set(m, it, i));
      m.castShadow = shadow; m.receiveShadow = true;
      m.layers.set(1);
      m.userData.limit = geo===TEX.outcrop ? 140 : shadow ? 245 : 150;
      detailMeshes.push(m);
      m.computeBoundingSphere(); scene.add(m);
    }
  };
  // Bake broad occlusion into terrain vertices. This follows the slopes
  // even where the sun shadow camera ends and avoids floating shadow cards.
  const geo = world.terrain.geometry, colors = geo.attributes.color;
  const stride = geo.parameters.widthSegments + 1, step = 2 * HALF / (stride - 1);
  const shade = new Float32Array(colors.count);
  const paths = new Float32Array(colors.count);
  function stamp(x, z, radius, strength, target = shade) {
    const u = (x + HALF)/step, v = (z + HALF)/step, dr = radius/step;
    for (let j = Math.max(0, Math.ceil(v-dr)); j <= Math.min(stride-1, v+dr); j++)
      for (let i = Math.max(0, Math.ceil(u-dr)); i <= Math.min(stride-1, u+dr); i++) {
        const f = 1 - ((i-u)**2 + (j-v)**2)/(dr*dr);
        const k = j*stride+i;
        target[k] = Math.max(target[k], f*strength);
      }
  }
  for (const h of houses) {
    stamp(h.x, h.z, Math.max(h.w,h.d)*0.85 + 4, 0.64);
    stamp(h.x, h.z, Math.max(h.w,h.d)*0.85 + 5, 1, paths);
    if (h.entryX === undefined) continue;
    const q = world.roadQuery(h.entryX,h.entryZ);
    if (q.d>39) continue;
    const p = world.road[q.i];
    for (let j=0;j<q.d;j+=1.5)
      stamp(lerp(h.entryX,p.x,j/q.d),lerp(h.entryZ,p.z,j/q.d),4.6,0.94,paths);
  }
  const splat = geo.attributes.splat;
  const gravel = new THREE.Color(0xb6a589);
  for (let i=0; i<paths.length; i++) if (paths[i]) {
    const t = paths[i];
    colors.setXYZ(i,lerp(colors.getX(i),gravel.r,t),lerp(colors.getY(i),gravel.g,t),lerp(colors.getZ(i),gravel.b,t));
    splat.setXYZ(i,lerp(splat.getX(i),1,t),splat.getY(i)*(1-t),splat.getZ(i)*(1-t));
  }
  for (const [type, list] of Object.entries(inst)) {
    const broad = type === 'pine' || type === 'plane' || type === 'oak';
    for (const [x,,z,s] of list) stamp(x,z, (broad ? 6 : 2)*s + 3, broad ? 0.22 : 0.16);
  }
  for (let i = 0; i < shade.length; i++) if (shade[i]) {
    const f = 1-shade[i];
    colors.setXYZ(i, colors.getX(i)*f, colors.getY(i)*f, colors.getZ(i)*f);
  }
  // grass tufts along both verges of the whole road
  const R = world.road, tufts = [];
  for (let i = 0; i < R.length; i++) {
    const p = R[i];
    for (const s of [-1, 1]) for (let k = 0; k < 10; k++) {
      const d = ROAD_W + 1.35 + Math.pow(r(), 1.6) * 16, x = p.x + p.nx * d * s + p.tx * (r() - 0.5) * 2, z = p.z + p.nz * d * s + p.tz * (r() - 0.5) * 2;
      const y = world.heightRaw(x, z);
      if (y < 2.4 || (s > 0 ? p.wallL : p.wallR) && d < ROAD_W + 2.4 || world.roadQuery(x, z).d < ROAD_W + 1.3) continue;
      tufts.push({ x, y, z, s: (0.22 + r() * 0.42) * lerp(0.5, 1.1, smooth(ROAD_W + 1.3, ROAD_W + 5, d)), a: r() * Math.PI, c: r() });
    }
  }
  const scatter = rng(1420);
  for (const t of tufts.slice()) {
    for (let i = 0; i < 3; i++) {
      const x = t.x + scatter() - 0.5, z = t.z + scatter() - 0.5;
      tufts.push({ x, y: world.heightRaw(x,z), z, a: scatter()*Math.PI, c: t.c, s: 0.1 + scatter()*0.24 });
    }
  }
  const tg = mergeGeometries([new THREE.PlaneGeometry(1.2, 1, 1, 1).translate(0, 0.5, 0), new THREE.PlaneGeometry(1.2, 1, 1, 1).translate(0, 0.5, 0).rotateY(Math.PI / 2)]);
  const tn = tg.attributes.normal; for (let i = 0; i < tn.count; i++) tn.setXYZ(i, 0, 1, 0);
  const tm = new THREE.MeshStandardMaterial({ map: tuftTexture(), alphaTest: 0.22, side: THREE.DoubleSide, roughness: 0.95 });
  // lit like the ground they grow from, whichever side faces the camera
  tm.onBeforeCompile = (sh) => { sway(sh, 0.035);
    // up close the modelled blades stand in for the flat pictures; and the
    // picture's empty parts are black, which must not bleed into the blades
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        transformed *= smoothstep(8.0, 19.0, distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz, cameraPosition));
      #endif`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb /= max(texture2D(map, vMapUv).a, 0.2);').replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);'); };
  const cA = new THREE.Color(0x94805a), cB = new THREE.Color(0x877848), cC = new THREE.Color(0xa89672), cG = new THREE.Color(0x626a3a), cc = new THREE.Color();
  chunked(tufts, tg, tm, (m, it, i) => {
    tmpQ.setFromEuler(tmpE.set((scatter() - 0.5) * 0.2, it.a, (scatter() - 0.5) * 0.2));
    m.setMatrixAt(i, tmpM.compose(tmpP.set(it.x, it.y - 0.05, it.z), tmpQ, tmpS.set(it.s * 1.2, it.s, it.s * 1.2)));
    m.setColorAt(i, it.c < 0.5 ? cc.copy(cA).lerp(cB, it.c * 2) : cc.copy(cA).lerp(cC, it.c * 2 - 1));
  });
  // Clusters of tapered blades, streamed in 32-metre road sections.
  // Each blade is a few millimetres wide and bows over; the clump leans out
  // from its own heart. `edge` is the half width, widened far off so a blade
  // never gets thinner than the screen can draw.
  const bladeRandom = rng(430), blades = [], shades = [], edges = [], order = lite ? 30 : 78, rows = lite ? 1 : 3;
  for (let i=0; i<order; i++) {
    const th=bladeRandom()*6.283, out=.30*Math.sqrt(bladeRandom()), x=Math.cos(th)*out, z=Math.sin(th)*out;
    const a=th+(bladeRandom()-.5)*2.4, y=(.16+.36*bladeRandom()**1.4)*(1-out*.9), lean=(.12+.75*bladeRandom()**1.6)*y, f=bladeRandom()*6.283;
    const w=.0032+.0026*bladeRandom(), ex=-Math.sin(f)*w, ez=Math.cos(f)*w, pale=.75+.5*bladeRandom(), ear=bladeRandom()<.2;
    const at=t=>[x+Math.cos(a)*lean*t*t, y*(t-.18*t*t*lean/y), z+Math.sin(a)*lean*t*t];
    const col=t=>[lerp(.36,.98,t**.8)*pale, lerp(.31,.90,t**.8)*pale, lerp(.19,.70,t**.8)*pale];
    const put=(t,side,k)=>{ blades.push(...at(t)); edges.push(ex*side*k,ez*side*k); shades.push(...col(t)); };
    for (let j=0;j<rows;j++) {
      const t0=j/rows, t1=(j+1)/rows, k=t=>ear?(t<.7?.55:1.7*(t<1)):1-t**2.2;
      put(t0,-1,k(t0)); put(t0,1,k(t0)); put(t1,1,k(t1));
      if (j<rows-1 || ear) { put(t0,-1,k(t0)); put(t1,1,k(t1)); put(t1,-1,k(t1)); }
      else { for (let q=0;q<3;q++) put(t1,0,0); }
    }
  }
  const perBlade = rows * 6;
  const grass = new THREE.BufferGeometry();
  grass.setAttribute('position',new THREE.Float32BufferAttribute(blades,3));
  grass.setAttribute('color',new THREE.Float32BufferAttribute(shades,3));
  grass.setAttribute('edge',new THREE.Float32BufferAttribute(edges,2));
  grass.computeVertexNormals();
  const bladeMat = new THREE.MeshStandardMaterial({side:THREE.DoubleSide,color:0xf6eccb,vertexColors:true,roughness:.94});
  bladeMat.onBeforeCompile = sh => {
    sway(sh,.046);
    sh.vertexShader = 'attribute vec2 edge;\n' + sh.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      float bladeD = distance(cameraPosition,instanceMatrix[3].xyz);
      transformed.xz += edge * clamp(bladeD * .28, ${lite ? '1.5' : '1.'}, ${lite ? '7.' : '5.'});
      transformed.y *= 1.-smoothstep(38.,65.,bladeD);`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
      normal=normalize(mat3(viewMatrix)*vec3(0.,1.,0.));`);
  };
  bladeMat.customProgramCacheKey = () => 'grass-blades';
  const strips = [];
  for (let k=0;k<R.length;k+=16) {
    const data=[];
    let count=0;
    for (const p of R.slice(k,k+16)) for (const sign of [-1,1]) for (let j=0;j<22;j++) {
      const d=sign*(4.86+bladeRandom()**1.5*6), a=bladeRandom()*2-1;
      const x=p.x+p.nx*d+p.tx*a, z=p.z+p.nz*d+p.tz*a, y=world.heightRaw(x,z);
      if (y<2.4 || world.roadQuery(x,z).d<4.82) continue;
      // trodden and thin beside the tarmac, tall from a few metres out
      const size=(.5+.47*noise(x*.22,z*.22)+bladeRandom()*.6)*lerp(.42,1.12,smooth(5,8.6,Math.abs(d)));
      tmpQ.setFromEuler(tmpE.set(0,bladeRandom()*6,0));
      data.push(x,y-.025,z,tmpE.y,size,bladeRandom());
      count++;
    }
    if(count) {
      // Interleave odd and even samples so the lower-density prefix spans
      // the whole strip instead of leaving half the road bare.
      const packed=new Float32Array(data.length);
      for(let i=0;i<count;i++) {
        const dst=(i>>1)+(i%2)*Math.ceil(count/2);
        for(let j=0;j<6;j++) packed[dst*6+j]=data[i*6+j];
      }
      strips.push({data:packed,p:R[k],mesh:null});
    }
  }
  // loose stones along the verge: limestone inland, red porphyry by the sea
  {
    const q = rng(733), stones = [], pg = new THREE.IcosahedronGeometry(1, 0), pp = pg.attributes.position, seen = new Map();
    for (let i = 0; i < pp.count; i++) {
      const k = [pp.getX(i), pp.getY(i), pp.getZ(i)].map((v) => v.toFixed(3)).join();
      if (!seen.has(k)) seen.set(k, 0.72 + 0.5 * q());
      const f = seen.get(k); pp.setXYZ(i, pp.getX(i) * f, pp.getY(i) * f * 0.62, pp.getZ(i) * f * 0.85);
    }
    pg.deleteAttribute('uv');
    // worn round: the facets show only faintly
    { pg.computeVertexNormals(); const nn = pg.attributes.normal, v = new THREE.Vector3(), w = new THREE.Vector3(); for (let i = 0; i < nn.count; i++) { v.fromBufferAttribute(nn, i); w.fromBufferAttribute(pp, i).normalize(); v.lerp(w, 0.65).normalize(); nn.setXYZ(i, v.x, v.y, v.z); } }
    for (const p of R) for (const s of [-1, 1]) for (let k = 0; k < (lite ? 5 : 11); k++) {
      const d = ROAD_W - 0.1 + 7 * q() ** 1.7, a = (q() - 0.5) * 4, x = p.x + p.nx * d * s + p.tx * a, z = p.z + p.nz * d * s + p.tz * a, size = 0.010 + 0.050 * q() ** 3.2, tone = q();
      if (noise(x / 3.1, z / 3.1) < -0.5 + q()) continue;
      const y = d < ROAD_W + 1.2 ? world.heightAt(x, z) : world.heightRaw(x, z);
      if (y > 2.2) stones.push({ x, y, z, size, tone, red: coastZ(x) - z < 330 && tone < 0.75 });
    }
    const by = new Map(), e = new THREE.Euler(), sm = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    for (const it of stones) { const k = Math.floor(it.x / 40) + ',' + Math.floor(it.z / 40); if (!by.has(k)) by.set(k, []); by.get(k).push(it); }
    for (const list of by.values()) {
      const m = new THREE.InstancedMesh(pg, sm, list.length);
      list.forEach((it, i) => {
        tmpQ.setFromEuler(e.set((q() - 0.5) * 0.6, q() * 6.3, (q() - 0.5) * 0.6));
        m.setMatrixAt(i, tmpM.compose(tmpP.set(it.x, it.y + it.size * 0.2, it.z), tmpQ, tmpS.set(it.size * (0.8 + 0.6 * q()), it.size, it.size)));
        const v = 0.55 + 0.55 * ((it.tone * 9.1) % 1);
        m.setColorAt(i, it.red ? cc.setRGB(0.42 * v, 0.27 * v, 0.19 * v) : cc.setRGB(0.36 * v, 0.33 * v, 0.28 * v));
      });
      m.receiveShadow = true; m.layers.set(1); m.userData.limit = lite ? 22 : 38;
      m.computeBoundingSphere(); scene.add(m); detailMeshes.push(m);
    }
  }
  detailMeshes.push(...world.trim, ...world.lavenderNear);
  // Register the shared material before the cascade shaders are compiled.
  const makeStrip=()=>{
    const mesh=new THREE.InstancedMesh(grass,bladeMat,16*2*22);
    mesh.receiveShadow=true;
    mesh.visible=false;
    mesh.layers.set(1);
    scene.add(mesh);
    return mesh;
  };
  const free=[makeStrip()], lead=new THREE.Vector3();
  const last=new THREE.Vector3(Infinity,0,0), lastEye=last.clone();
  let quality=0;
  world.updateGroundCover = (focus,q=1,vehicle={},eye=focus) => {
    if(last.distanceToSquared(focus)<4 && quality===q && lastEye.distanceToSquared(eye)<9) return;
    last.copy(focus);
    lastEye.copy(eye);
    quality=q;
    const advance=Math.max(-40,Math.min(80,(vehicle.vx||0)*1.7));
    lead.copy(focus);
    lead.x+=Math.sin(vehicle.yaw||0)*advance;
    lead.z+=Math.cos(vehicle.yaw||0)*advance;
    for(const {far,parts,bounds,bush,reach} of groves) {
      const d=Math.min(bounds.distanceToPoint(focus),bounds.distanceToPoint(lead));
      const show=d<reach[0]*q && !behindRidge(world,eye,bounds);
      const near=d<(bush?reach[1]:Math.max(112,135*q));
      far.visible=show && !near;
      for(const {mesh} of parts) {
        mesh.visible=show && near;
        mesh.userData.light=d>40*q;
        // the whole tree casts for as long as it is drawn in full
        mesh.castShadow=!bush && near;
      }
    }
    for(const m of world.lavenderFields||[]) m.visible=m.boundingSphere.distanceToPoint(focus)<1300*q && !behindRidge(world,eye,m.boundingSphere);
    for(const mesh of detailMeshes) {
      const bounds=mesh.boundingSphere||mesh.geometry.boundingSphere;
      mesh.visible=Math.min(bounds.distanceToPoint(focus),bounds.distanceToPoint(lead))<mesh.userData.limit*q;
    }
    // Keep the compact seed data on the CPU. Recycle the instance buffers
    // when a road section exits the active neighbourhood.
    grass.setDrawRange(0,perBlade*Math.min(order,Math.round(order*.9*q)));
    for(const strip of strips) {
      const {p,data}=strip;
      const d=Math.hypot(focus.x-p.x,focus.z-p.z);
      if(d>102 && Math.hypot(lead.x-p.x,lead.z-p.z)>102) {
        if(strip.mesh) { strip.mesh.visible=false; free.push(strip.mesh); strip.mesh=null; }
        continue;
      }
      if(!strip.mesh) {
        const m=free.pop()||makeStrip();
        strip.mesh=m;
        m.count=data.length/6;
        for(let i=0;i<data.length;i+=6) {
          tmpQ.setFromEuler(tmpE.set(0,data[i+3],0));
          m.setMatrixAt(i/6,tmpM.compose(tmpP.set(data[i],data[i+1],data[i+2]),tmpQ,tmpS.set(1,data[i+4],1)));
          // straw inland; by the sea green, olive and seeding grass side by side
          const g=data[i+5]+.55*noise(data[i]*.09,data[i+2]*.09)-(coastZ(data[i])-data[i+2]<330?.22:-.12);
          m.setColorAt(i/6,g<.35?cc.copy(cG).lerp(cB,clamp(g/.35,0,1)):cc.copy(cB).lerp(cC,clamp((g-.35)/.5,0,1)));
        }
        m.instanceMatrix.needsUpdate=m.instanceColor.needsUpdate=true;
        m.computeBoundingSphere();
      }
      strip.mesh.visible=d<78;   // blades have shrunk to nothing by 65 m
      // Keep half the tufts on distant road sections.
      const sparse=d>40;
      strip.mesh.count=sparse ? Math.ceil(data.length/12) : data.length/6;

    }
    world.roster?.update();
  };
  // limestone rocks: on steep ground and scattered in the garrigue
  const rocks = [];
  for (let k = 0; k < 26000 && rocks.length < 2600; k++) {
    const x = (r() - 0.5) * (2 * HALF - 200), z = (r() - 0.5) * (2 * HALF - 200);
    const y = world.heightRaw(x, z);
    if (y < 1.2 || world.roadQuery(x, z).d < ROAD_W + 2.5) continue;
    const sl = slopeAt(x, z);
    if (sl < 0.3 && r() > 0.12) continue;
    const big = sl > 0.5 ? 1.6 : 1;
    const n0 = rocks.length < 2600 ? 1 + Math.floor(r() * 3) : 1;
    for (let j = 0; j < n0; j++) rocks.push({ x: x + (r() - 0.5) * 4, z: z + (r() - 0.5) * 4, s: (0.25 + Math.pow(r(), 2.5) * 1.6) * big });
  }
  // Fractured limestone ledges follow the road cuts above the pass.
  const ledge = rng(271);
  for (let i=0; i<R.length; i+=6) {
    const p = R[i];
    if (p.x > -600 || ledge()<0.36) continue;
    for (const side of [-1,1]) {
      const d = 12+ledge()*25;
      const x = p.x+side*p.nx*d, z = p.z+side*p.nz*d;
      if (world.heightRaw(x,z)<p.y+1.6) continue;
      const scale = 0.75+ledge()*2.1;
      for (let j=0; j<7; j++) {
        const a = x+12*(ledge()-0.5), b = z+12*(ledge()-0.5);
        if (world.roadQuery(a,b).d<ROAD_W+6 || world.collide(a,b,1)) continue;
        rocks.push({x:a,z:b,s:scale*(0.3+ledge()),ledge:true});
      }
    }
  }
  for (let i=0;i<R.length;i+=3) {
    const p=R[i], d=(r()<.5?-1:1)*(7+r()*18);
    const x=p.x+p.nx*d, z=p.z+p.nz*d;
    if (world.heightRaw(x,z)<2 || world.roadQuery(x,z).d<8 || world.collide(x,z,3)) continue;
    for (let j=0;j<6;j++) rocks.push({x:x+r()*2,z:z+r()*2,s:.08+r()**3*.8});
  }
  // Place the long edge of the scanned formation along the road cut.
  if (TEX.outcrop && TEX.coast_diff && TEX.coast_nor_gl) {
    const mat = outcropMaterial();
    // the scan is dark beach rock: lift it to the local pale limestone
    mat.color.setRGB(2.5,2.85,3.8);
    const sites = [], stoneRandom = rng(1946);
    for (let i=0; i<R.length; i+=5) {
      const p=R[i];
      for (const side of [-1,1]) {
        const d=(9+stoneRandom()*6)*side;
        const x=p.x+p.nx*d, z=p.z+p.nz*d, y=world.heightRaw(x,z);
        if (y<2 || world.collide(x,z,3) || world.roadQuery(x,z).d<8 || (y<p.y+.4 && stoneRandom()<.72)) continue;
        sites.push({x,y,z,angle:Math.atan2(p.tx,p.tz),rise:clamp(y-p.y,0,5)});
      }
    }
    chunked(sites,TEX.outcrop,mat,(mesh,it,i)=>{
      const s=.72+stoneRandom()*.51;
      tmpQ.setFromEuler(tmpE.set(.08*stoneRandom(),it.angle+(stoneRandom()-.5)*.39,(stoneRandom()-.5)*.28,'YXZ'));
      mesh.setMatrixAt(i,tmpM.compose(tmpP.set(it.x,it.y-.46,it.z),tmpQ,tmpS.set(s,1.26+it.rise*.49,s)));
      // the corniche is cut through red porphyry, the hills behind through limestone
      const v=.82+stoneRandom()*.3;
      if(coastZ(it.x)-it.z<330) mesh.setColorAt(i,cc.setRGB(1.38*v,.83*v,.45*v)); else mesh.setColorAt(i,cc.setRGB(v,v,v));
    },true);
  }
  tmpE.order = 'XYZ';
  const rg = boxUV(colorize(clean(lumpy(new THREE.IcosahedronGeometry(1, 2), 0.22, 1.4, 3)), 0xcfc4ad), 1.6);
  rg.translate(0, 0.25, 0);
  const rm = detailMaterial('rock', { roughness: 0.92, normal: 1.4 });
  chunked(placeScans(world, scene, detailMeshes, rocks.filter((k) => world.roadQuery(k.x, k.z).d > ROAD_W + 1.3 + k.s * 1.3)), rg, rm, (m, it, i) => {
    tmpQ.setFromEuler(tmpE.set(r() * 3, r() * 6, r() * 3));
    const y = world.heightRaw(it.x, it.z) - it.s * 0.35;
    m.setMatrixAt(i, tmpM.compose(tmpP.set(it.x, y, it.z), tmpQ, tmpS.set(it.s * (1 + r() * 0.6), it.s * (0.55 + r() * 0.3), it.s * (1 + r() * 0.5))));
    if (!world.desert && coastZ(it.x) - it.z < 330) m.setColorAt(i, cc.setRGB(0.78, 0.61, 0.47));
    else m.setColorAt(i, it.ledge ? cc.setRGB(0.48, 0.46, 0.42) : cc.setRGB(0.36, 0.35, 0.33)); // weathered: a mid grey, never white in the sun
    world.addObstacle && it.s > 0.9 && world.addObstacle({ x: it.x, z: it.z, r: it.s * 0.8 });
  }, true);
}

// Age for limewash (rain streaks, bleached and damp patches) and for canal
// tiles (every tile its own firing, lichen on the older ones).
function weathered(m, tiles) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAge; varying vec2 vAlong;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAge = position; vAlong = vec2(-normal.z, normal.x) / max(length(normal.xz), 1e-3);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vAge; varying vec2 vAlong;
      float ah(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
      float an(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(ah(i), ah(i + vec2(1, 0)), f.x), mix(ah(i + vec2(0, 1)), ah(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wide = clamp(1.4 - length(fwidth(vAge)) * 2.5, 0.0, 1.0);` + (tiles ? `
        // canal tiles: round backs side by side, one course lapping the next
        vec2 tq = vec2(dot(vAge.xz, vAlong) / 0.21, vAge.y / 0.13), tw = fwidth(tq);
        float back = 1.0 - pow(abs(fract(tq.x) - 0.5) * 2.0, 2.0), lap = smoothstep(0.0, 0.25, fract(tq.y + 0.25 * step(1.0, mod(floor(tq.x), 2.0))));
        diffuseColor.rgb *= mix(vec3(0.72), mix(vec3(0.24, 0.20, 0.19), vec3(1.05), back) * (0.7 + 0.3 * lap), 1.0 - smoothstep(0.35, 1.1, max(tw.x, tw.y * 0.7)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * vec3(1.42, 0.92, 0.66), 0.55);
        float tone = ah(floor(tq)), patchy = an(vAge.xz * 0.55), lichen = smoothstep(0.58, 0.85, an(vAge.xz * 1.7 + 9.0));
        diffuseColor.rgb *= mix(1.0, 0.72 + 0.56 * tone, 0.75 * wide) * (0.84 + 0.32 * patchy);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.33))) * vec3(1.02, 1.0, 0.86), 0.45 * lichen + 0.15);` : `
        vec2 wp = vec2(dot(vAge.xz, vAlong), vAge.y);   // along each wall's own face
        float cloud = an(wp * 0.33) * 0.6 + an(wp * 1.3 + 4.0) * 0.4, streak = an(vec2(wp.x * 5.2, wp.y * 0.28)) * an(vec2(wp.x * 1.1, wp.y * 0.5) + 7.0);
        // thrown stucco: grains of sand and trowel swirls, down to a pixel fine
        float gpx = length(fwidth(wp)), lv = log2(max(gpx * 1.2, 0.004)), fs = exp2(-floor(lv)), grain = (mix(an(wp * fs), an(wp * fs * 0.5 + 3.0), fract(lv)) - 0.5) * mix(0.5, 0.10, smoothstep(0.008, 0.05, gpx)) + (an(wp * 9.0) - 0.5) * 0.054 + (an(wp * 27.0) - 0.5) * 0.34 * (1.0 - smoothstep(0.02, 0.05, gpx)) + (an(wp * 85.0) - 0.5) * 0.44 * (1.0 - smoothstep(0.006, 0.016, gpx));
        diffuseColor.rgb *= (0.685 + 0.07 * cloud) * (1.0 + grain);
        diffuseColor.rgb *= 1.0 - 0.13 * smoothstep(0.3, 0.7, streak);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.34))) * vec3(1.04, 1.0, 0.93), 0.15 * smoothstep(0.55, 0.8, cloud));`));
  };
  m.customProgramCacheKey = () => 'aged' + tiles;
  return m;
}

// Persiennes: a frame, a middle rail and tilted slats, each catching the light
// on its upper face and shading the one below.
const PANE = (sh) => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 pane; varying vec3 vPane;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPane = pane;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPane;\nfloat phash(float n) { return fract(sin(n * 91.7) * 4373.1); }');
};
function louvred(m) {
  m.onBeforeCompile = (sh) => { PANE(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      if (vPane.z > 1.5) {
        vec2 p = vec2(abs(vPane.x - 0.5) * 0.48, vPane.y * 1.36), w = fwidth(vPane.xy) * vec2(0.48, 1.36) + 1e-4;
        float side = smoothstep(0.182 - w.x, 0.182 + w.x, p.x);
        float rail = max(max(1.0 - smoothstep(0.075 - w.y, 0.075 + w.y, p.y), smoothstep(1.285 - w.y, 1.285 + w.y, p.y)), 1.0 - smoothstep(0.04 - w.y, 0.04 + w.y, abs(p.y - 0.62)));
        float s = fract(p.y / 0.042), slat = mix(0.30, 1.12, smoothstep(0.10, 0.34, s)) * (1.0 - 0.25 * smoothstep(0.7, 1.0, s));
        slat = mix(slat, 0.83, smoothstep(0.35, 0.9, w.y / 0.042));
        float frame = max(side, rail), seam = 1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.006 + w.x, abs(p.x - 0.182))) * (1.0 - rail);
        diffuseColor.rgb *= mix(slat, 1.04, frame) * seam * (0.9 + 0.2 * phash(floor(p.y / 0.042)));
      }`);
  };
  m.customProgramCacheKey = () => 'louvred'; return m;
}
// Old window glass over a dim room: lace half drawn at the sides, and a sky
// that bends a little differently in every pane.
function glazed(m) {
  m.onBeforeCompile = (sh) => { PANE(sh);
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec2 pq = vPane.xy; float id = vPane.z, lace = 0.0;
      if (id > 0.0) {
        float drawn = 0.10 + 0.30 * phash(id) * step(0.25, phash(id + 3.0)), edge = abs(pq.x - 0.5) + 0.035 * pq.y * sin(pq.y * 3.0 + id * 20.0);
        lace = smoothstep(0.5 - drawn - 0.012, 0.5 - drawn + 0.012, edge);
        float folds = 0.72 + 0.28 * sin(pq.x * 75.0 + 2.0 * sin(pq.y * 4.0 + id * 9.0));
        vec3 room = mix(vec3(0.030, 0.027, 0.023), vec3(0.085, 0.072, 0.055), smoothstep(0.9, 0.0, pq.y));
        diffuseColor.rgb = mix(room, vec3(0.42, 0.40, 0.35) * folds * (0.55 + 0.45 * (1.0 - pq.y)), lace * 0.85);
      }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      if (vPane.z > 0.0) { vec2 cell = floor(vec2(vPane.x * 2.0, vPane.y * 3.0)); float k = cell.x * 3.0 + cell.y + vPane.z * 40.0;
        normal = normalize(normal + 0.05 * vec3(phash(k) - 0.5, phash(k + 7.0) - 0.5, 0.0) + 0.012 * vec3(sin(vPane.y * 17.0 + k), sin(vPane.x * 13.0 + k), 0.0)); }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      if (vPane.z > 0.0) reflectedLight.indirectSpecular *= 3.6;`);
  };
  m.customProgramCacheKey = () => 'glazed'; return m;
}

function buildHouses(world, scene, houses, r) {
  const walls = [], stones = [], roofs = [], shutters = [], winDark = [], winLit = [];
  // Keep a transform and tint per slat, railing and flower instead of
  // allocating and merging tens of thousands of full geometries.
  const fittings=new Map(), unitBox=new THREE.BoxGeometry(), flower=new THREE.IcosahedronGeometry(1);
  const matrix=new THREE.Matrix4(), tint=new THREE.Color();
  const detail = rng(1753), garden = rng(8652), detail2 = rng(3391);
  // where a point lies on a window or a shutter (0..1 each way), and which one
  const pane = (g, w, h, x0, id) => {
    const p = g.attributes.position, n = g.attributes.normal, a = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { a[i * 3] = (p.getX(i) - x0) / w + 0.5; a[i * 3 + 1] = p.getY(i) / h + 0.5; a[i * 3 + 2] = Math.abs(n.getZ(i)) > 0.5 ? id : -1; }
    g.setAttribute('pane', new THREE.BufferAttribute(a, 3));
  };
  // sun-faded limewash, old mixed tiles and chalky shutter paint
  const wallCols = [0xdeb67a, 0xe6cd9a, 0xe8dcc2, 0xd59b7e, 0xe4c385, 0xdfcba6, 0xcda56c, 0xe8dfcf];
  const shutCols = [0x8398a8, 0x93a08c, 0x6f8b8a, 0x6a8296, 0x9a95a6, 0x7b8468, 0xaaa07c, 0x4f6d58];
  const roofCols = [0xbd7c5c, 0xc98c6a, 0xb07253, 0xc89672, 0xa8755c];
  const lit = [];
  for (const h of houses) {
    const m = new THREE.Matrix4().makeRotationY(h.rot).setPosition(h.x, 0, h.z);
    const ground = (x,z) => {
      const p = new THREE.Vector3(x,0,z).applyMatrix4(m);
      return world.heightRaw(p.x,p.z);
    };
    const high = Math.max(...[-1,1].flatMap(a => [-1,1].map(b => ground(a*h.w/2,b*h.d/2))));
    const yG = Math.max(ground(0,0),high+1.8-h.h), yTop = yG + h.h;
    const y0 = Math.min(yG, ...[-1,1].flatMap(a => [-1,1].map(b => ground(a*h.w/2,b*h.d/2)))) - 1.5;
    const H = yTop - y0;
    const stone = h.kind === 'stone' || h.kind === 'church' || (h.kind === 'mas' && r() < 0.5);
    const wc = stone ? [0xc4ae88, 0xb9a57f, 0xccb994][Math.floor(r() * 3)] : wallCols[Math.floor(r() * wallCols.length)];
    const W = stone ? stones : walls;
    const piece = (g, col, arr = W, sc = 2.6) => arr.push(boxUV(colorize(clean(g), col), sc).applyMatrix4(m));
    // Darken the limewash where the eaves shelter it and where rain
    // splashes back off the ground. Local coordinates follow rotated villas.
    const shell = clean(new THREE.BoxGeometry(h.w,H,h.d,4,Math.ceil(H*1.5),4).translate(0,yTop-H/2,0));
    colorize(shell, wc);
    const { position, color } = shell.attributes;
    for (let j=0; j<position.count; j++) {
      const x=position.getX(j), y=position.getY(j), z=position.getZ(j);
      const edge = 0.54 + 0.46*smooth(0.15,1.1,yTop-y);
      const base = 0.58 + 0.42*smooth(0,1.45,y-ground(x,z));
      const shade = edge*base*(0.97+0.09*noise(x+z,y*0.45));
      color.setXYZ(j, color.getX(j)*shade, color.getY(j)*shade, color.getZ(j)*shade);
    }
    W.push(boxUV(shell,3.8).applyMatrix4(m));
    const foundation = yG + 0.48 - y0;
    piece(new THREE.BoxGeometry(h.w+0.1,foundation,h.d+0.1).translate(0,y0+foundation/2,0), 0xb7a58b, stones, 2);
    piece(new THREE.BoxGeometry(h.w+0.16,0.11,h.d+0.16).translate(0,yG+0.5,0),0xd6c7ae,stones);
    piece(new THREE.BoxGeometry(h.w + 0.22, 0.16, h.d + 0.22).translate(0, yTop - 0.1, 0), 0xe9dfcc, walls);
    piece(new THREE.BoxGeometry(h.w + 0.42, 0.14, h.d + 0.42).translate(0, yTop - 0.24, 0), 0xb4664a, walls);
    if (h.kind !== 'church' && r() < 0.8) {
      const cx = (r() - 0.5) * h.w * 0.5, cz = (r() - 0.5) * h.d * 0.3;
      piece(new THREE.BoxGeometry(0.7, 2.0, 0.55).translate(cx, yTop + 0.9, cz), wc);
      piece(new THREE.BoxGeometry(0.85, 0.12, 0.7).translate(cx, yTop + 1.94, cz), 0xb25a3c, walls);
    }
    world.addObstacle({ x: h.x, z: h.z, hw: h.w / 2, hd: h.d / 2, rot: h.rot });
    // low-pitch roof with overhang (gable, canal tiles)
    const ov = 0.45, rh = Math.min(h.w, h.d) * 0.17;
    const along = h.w >= h.d;
    const L = (along ? h.w : h.d) + ov * 2, Wd = (along ? h.d : h.w) + ov * 2;
    const orient = g => along ? g.rotateY(Math.PI/2) : g;
    const halfSpan = Wd/2-ov, end = L/2-ov;
    const gable = new THREE.Shape();
    gable.moveTo(-halfSpan,0);
    gable.lineTo(0,rh-0.08);
    gable.lineTo(halfSpan,0);
    gable.closePath();
    piece(orient(new THREE.ExtrudeGeometry(gable,{depth:2*end,bevelEnabled:false})
      .translate(0,yTop,-end)),wc);
    // Half-round ridge tiles, gutters and downpipes along the long walls.
    piece(orient(new THREE.CylinderGeometry(0.12,0.12,L,10).rotateX(Math.PI/2)
      .translate(0,yTop+rh,0)),0xac5634,roofs);
    for (const sign of [-1,1]) {
      piece(orient(new THREE.CylinderGeometry(0.085,0.085,L,8).rotateX(Math.PI/2)
        .translate(sign*Wd/2,yTop-0.12,0)),0x696257,stones);
      const pipeX = sign*(halfSpan+0.075), pipeZ = sign*(end-0.32);
      piece(orient(new THREE.CylinderGeometry(0.059,0.059,H-0.42,7)
        .translate(pipeX,yTop-H/2-0.21,pipeZ)),0x746a5c,stones);
      piece(orient(new THREE.CylinderGeometry(0.06,0.06,0.54,7).rotateZ(-sign*0.84)
        .translate(pipeX+sign*0.19,yTop-0.29,pipeZ)),0x746a5c,stones);
    }
    const shape = new THREE.Shape();
    shape.moveTo(-Wd / 2, 0); shape.lineTo(0, rh); shape.lineTo(Wd / 2, 0); shape.lineTo(Wd / 2, -0.15); shape.lineTo(0, rh - 0.15); shape.lineTo(-Wd / 2, -0.15); shape.closePath();
    const roof = new THREE.ExtrudeGeometry(shape, { depth: L, bevelEnabled: false }).translate(0, 0, -L / 2);
    if (along) roof.rotateY(Math.PI / 2);
    roof.translate(0, yTop, 0);
    roofs.push(boxUV(colorize(clean(roof), roofCols[Math.floor(r() * roofCols.length)]), 2.2, along ? 'x' : 'z').applyMatrix4(m));
    if (h.kind === 'church') {
      const tw = 3.6, th = 22;
      const tower = new THREE.BoxGeometry(tw, th + 3, tw).translate(h.w / 2 - tw / 2, yTop - 3 + th / 2 - 8, h.d / 2 - tw / 2 + 0.01);
      piece(tower, wc);
      const cap = new THREE.ConeGeometry(tw * 0.75, 3, 4).rotateY(Math.PI / 4).translate(h.w / 2 - tw / 2, yTop + th - 9.5 + 1.5, h.d / 2 - tw / 2);
      roofs.push(boxUV(colorize(clean(cap), 0xa8533a), 2.2).applyMatrix4(m));
      // Romanesque: bare walls, a deep round-arched portal under a round window,
      // slits of windows between buttresses, open arches for the bell
      const arch = (P, w, ht) => { P.moveTo(-w/2,0); P.lineTo(w/2,0); P.lineTo(w/2,ht-w/2); P.absarc(0,ht-w/2,w/2,0,Math.PI,false); P.lineTo(-w/2,0); return P; };
      const disc = (P, d) => { P.absarc(0,0,d/2,0,Math.PI*2,false); return P; };
      const opening = (draw, size, rim, x, y, out, yaw, dark = 0x1a1815) => {
        const outer = draw(new THREE.Shape(), size.map((v) => v + rim * 2)); outer.holes.push(draw(new THREE.Path(), size));
        const at = (g, z) => g.translate(x,y,out+z).rotateY(yaw);
        piece(at(new THREE.ExtrudeGeometry(outer,{depth:0.2,bevelEnabled:false,curveSegments:14}),-0.03),0xddceb2,stones,2);
        winDark.push(colorize(clean(at(new THREE.ShapeGeometry(draw(new THREE.Shape(),size),14),0.075)),dark).applyMatrix4(m));
      };
      const A = (P, v) => arch(P, v[0], v[1]), C = (P, v) => disc(P, v[0]);
      const sill = Math.max(ground(0,-h.d/2-0.6), y0+0.6) + 0.12;
      opening(A,[1.9,3.5],0.5,0,sill,h.d/2,Math.PI,0x7a5233);
      // plank door in two leaves, with iron straps
      const slat = (w, ht, x, y, z, col) => winDark.push(colorize(clean(new THREE.BoxGeometry(w,ht,0.03).translate(x,y,z)),col).applyMatrix4(m));
      for (let k=-4; k<=4; k++) slat(k ? 0.018 : 0.045, 2*(1.28+Math.sqrt(0.9-(k*0.2)**2)*0.5), k*0.2, sill+1.28+Math.sqrt(0.9-(k*0.2)**2)*0.5, -h.d/2-0.08, 0x24170f);
      for (const y of [0.55,1.5,2.4]) for (const x of [-0.5,0.5]) slat(0.8,0.06,x,sill+y,-h.d/2-0.1,0x1c1a19);
      opening(A,[1.1,1.1],0.12,0,sill+4.35,h.d/2,Math.PI);
      opening(C,[1.7],0.34,0,yTop-2.4,h.d/2,Math.PI);
      piece(new THREE.BoxGeometry(4.6,sill-0.4-y0,1.2).translate(0,(y0+sill-0.4)/2,-h.d/2-0.6),0xb7a58b,stones,2);
      for (const j of [1,2,3]) piece(new THREE.BoxGeometry(3.4+j*0.5,0.17,0.45*j).translate(0,sill-0.1-(j-1)*0.17,-h.d/2-0.225*j),0xcbbb9c,stones,2);
      for (const side of [-1,1]) {
        for (const z of [-4.6,0,4.6]) opening(A,[0.55,2.5],0.22,z,yTop-5,h.w/2,side*Math.PI/2);
        for (const z of [-6.9,-2.3,2.3]) {
          const bh = yTop-2.2-y0;
          piece(new THREE.BoxGeometry(0.75,bh,0.95).translate(side*(h.w/2+0.37),y0+bh/2,z),wc);
          piece(new THREE.BoxGeometry(0.95,0.14,1.1).rotateZ(-side*0.5).translate(side*(h.w/2+0.38),yTop-2.12,z),0xb7a58b,stones,2);
        }
      }
      const tx = h.w/2-tw/2, tz = h.d/2-tw/2, bellY = yTop+th-13.4;
      for (let k=0; k<4; k++) {
        const yaw = k*Math.PI/2, c = Math.cos(yaw), n = Math.sin(yaw);
        // the tower stands off centre: turn its middle into the face's own frame
        opening(A,[1.15,2.5],0.2,tx*c-tz*n,bellY,tx*n+tz*c+tw/2,yaw);
      }
      for (const dy of [bellY-0.5,yTop+th-9.62]) piece(new THREE.BoxGeometry(tw+0.3,0.2,tw+0.3).translate(tx,dy,tz),0xd6c7ae,stones,2);
    }
    // Put the entrance on the facade closest to the ground floor.
    const faces = [-1,1].flatMap(face => [0,1].map(side => {
      const yaw = (side ? Math.PI/2 : 0) + (face < 0 ? Math.PI : 0);
      const fw = side ? h.d : h.w, depth = side ? h.w : h.d;
      const cols = Math.max(1, Math.floor(fw/3.2));
      const entry = Math.floor(cols/2);
      const at = (x,z) => ground(x*Math.cos(yaw)+z*Math.sin(yaw), z*Math.cos(yaw)-x*Math.sin(yaw));
      const sill = at((entry-(cols-1)/2)*fw/cols,depth/2+0.35);
      return {face, side, fw, depth, cols, entry, at, sill, yaw};
    }));
    const front = faces.reduce((a,b) => Math.abs(a.sill-yG) < Math.abs(b.sill-yG) ? a : b);
    const floors = Math.max(1, Math.round(h.h / 3));
    const sc = shutCols[Math.floor(r() * shutCols.length)];
    for (const facade of faces) {
      const {fw, depth, cols, entry, at, sill: entryGround, yaw} = facade;
      const frame=new THREE.Matrix4().makeRotationY(yaw).premultiply(m);
      const key=Math.floor(h.x/110)+','+Math.floor(h.z/110);
      if(!fittings.has(key)) fittings.set(key,new Map());
      const group=fittings.get(key);
      function fit(shape,w,h,d,x,y,z,col) {
        if(!group.has(shape)) group.set(shape,[]);
        const data=group.get(shape);
        matrix.makeScale(w,h,d).setPosition(x,y,z).premultiply(frame).toArray(data,data.length);
        tint.setHex(col).toArray(data,data.length);
      }
      // Bougainvillea branches rooted beside the corners of coastal villas.
      if (h.z > 0 && garden()<.68 && h.kind!=='church') {
        const side=garden()<.5?-1:1;
        const edge=side*(fw/2-.34), foot=at(edge,depth/2+.24);
        const top=Math.min(yTop-.62,foot+3+garden()*5);
        const bloomColor = garden()<.63 ? 0xbc1751 : 0xd24a69;
        const vine = (geo,col) => shutters.push(colorize(clean(geo.rotateY(yaw)),col).applyMatrix4(m));
        if (top>foot) {
          vine(new THREE.CylinderGeometry(.037,.085,top-foot,6).translate(edge,(top+foot)/2,depth/2+.17),0x695232);
          for (let j=0; j<100; j++) {
            const t=garden(), crest=j<55;
            const u=edge-side*(crest?t*fw*.63:garden()*.44) + garden()*.54-.27;
            const v=crest ? top-.44*Math.sin(t*5)-garden()*.8 : lerp(foot,top,t);
            const z=depth/2+.17+garden()*.21;
            const size=.12+garden()*.26;
            fit(flower,size,size*.8,size*.68,u,v,z,j%2?0x476432:0x294825);
            if(crest || garden()<.34) {
              fit(flower,size*.6,size*.6,size*.6,u+.055,v-.08,z+size*.6, j%3 ? bloomColor : 0xf48091);
            }
          }
        }
      }
      // Small barred cellar openings break up downhill retaining walls.
      for (let j=0; j<cols && h.kind !== 'church'; j++) {
        const u=(j-(cols-1)/2)*fw/cols;
        if (at(u,depth/2)>yG-1.48 || (facade===front && j===entry)) continue;
        const vent = (w,h,d,x,z,col) => fit(unitBox,w,h,d,u+x,yG-.75,depth/2+z,col);
        vent(1.08,0.74,0.16,0,0.06,0xbca887);
        vent(0.86,0.52,0.06,0,0.14,0x292b2a);
        for (let k=-2;k<=2;k++) vent(0.032,0.54,0.045,k*0.14,0.18,0x62574c);
      }
      for (let f = 0; f < floors; f++) for (let c = 0; c < cols; c++) {
        const u = (c - (cols - 1) / 2) * (fw / cols), y = yG + 1.6 + f * 3;
        const place = g => g.translate(u,y,depth/2+0.02).rotateY(yaw).applyMatrix4(m);
        const trim = (w,h,d,x,dy,z,col) => fit(unitBox,w,h,d,u+x,y+dy,depth/2+.02+z,col);
        if (!f && facade === front && c === entry && h.kind !== 'church') {
          const entrance = new THREE.Vector3(u,0,depth/2+1.1).applyAxisAngle(new THREE.Vector3(0,1,0),yaw).applyMatrix4(m);
          h.entryX = entrance.x;
          h.entryZ = entrance.z;
          const floor = clamp(entryGround-y+0.08,-1.95,-1.2);
          const height = -floor+0.65, mid = floor+height/2;
          const wood = new THREE.Color(sc).multiplyScalar(0.53).getHex();
          trim(1.55,height+0.14,0.19,0,mid,0.04,0xd6c3a4);
          trim(1.22,height,0.12,0,mid,0.1,0x382b24);
          trim(1.12,height-0.06,0.1,0,mid,0.13,wood);
          for (const x of [-0.26,0.26]) for (const v of [-1,1])
            trim(0.41,height*0.36,0.06,x,mid+v*height*0.24,0.17,sc);
          trim(0.08,0.19,0.09,0.44,floor+1,0.22,0xb89b54);
          trim(1.7,0.17,0.31,0,0.77,0.1,0xf0dfbb);
          for (let j=0;j<3;j++) trim(1.6+j*0.16,0.38,0.35,0,floor-0.19-j*0.14,0.26+j*0.35,0xb5a88e);
          continue;
        }
        if (y < at(u,depth/2)+0.9 || detail() < 0.07) continue;
        // the church has openings of its own: only use up the same draws, so the
        // houses after it stay as they were
        if (h.kind === 'church') { r(); r(); detail2(); continue; }
        const win = new THREE.BoxGeometry(0.9, 1.3, 0.08);
        const sh1 = new THREE.BoxGeometry(0.48, 1.36, 0.06), sh2 = sh1.clone();
        const open = r() < 0.78;
        sh1.translate(open ? -0.72 : -0.23, 0, open ? 0.06 : 0.1); sh2.translate(open ? 0.72 : 0.23, 0, open ? 0.06 : 0.1);
        const isLit = r() < 0.45, seed = 0.02 + 0.96 * detail2();
        pane(win, 0.9, 1.3, 0, seed); pane(sh1, 0.48, 1.36, open ? -0.72 : -0.23, 2); pane(sh2, 0.48, 1.36, open ? 0.72 : 0.23, 2);
        (isLit ? winLit : winDark).push(place(colorize(clean(win), isLit ? 0x485058 : 0x1d2226)));
        if (open) {
          // Recessed casements, kept in the existing merged trim batch.
          for (const [w,h,v] of [[0.042,1.3,0],[0.9,0.035,0.22],[0.9,0.035,-0.22]]) {
            trim(w,h,.034,0,v,.054,0xcabda4);
          }
        }
        // Iron balconies, terracotta window boxes and striped sun shades.
        // Use a separate seed so these decorations leave the route unchanged.
        if (open && h.kind !== 'church' && detail() < (f===1 ? 0.92 : 0.64)) {
          if (f > 0) {
            trim(1.65,0.12,0.64,0,-0.78,0.31,0xc9b598);
            for (const dy of [-0.64,-0.08]) trim(1.56,0.036,0.035,0,dy,0.6,0x343533);
            for (let j=-5; j<=5; j++) trim(0.019,0.65,0.019,j*0.15,-0.4,0.6,0x343533);
            for (const s of [-1,1]) trim(0.033,0.036,0.58,s*0.75,-0.08,0.31,0x343533);
            trim(0.92,0.18,0.22,0,-0.25,0.66,0x9a4a32);
            for (let j=-2; j<=2; j++) {
              fit(flower,.125,.09,.125,u+j*.17,y-.12,depth/2+.68,j%2 ? 0xac2732 : 0x496332);
            }
          } else {
            for (let j=-4; j<=4; j++) {
              const fabric = j%2 ? 0xf3e1ba : sc;
              const shade = new THREE.BoxGeometry(0.24,0.04,0.97).rotateX(0.38).translate(j*0.24,0.86,0.44);
              shutters.push(place(colorize(clean(shade),fabric)));
              trim(0.24,0.15,0.03,j*0.24,0.62,0.88,fabric);
            }
          }
        }
        // pale stone surround and sill
        const sur = boxUV(colorize(clean(new THREE.BoxGeometry(1.18, 1.56, 0.05).translate(0, 0, -0.01)), 0xefe7d6), 2.6);
        const sill = boxUV(colorize(clean(new THREE.BoxGeometry(1.3, 0.09, 0.2).translate(0, -0.78, 0.04)), 0xe6dcc8), 2.6);
        walls.push(place(sur), place(sill));
        shutters.push(place(colorize(clean(sh1), sc)), place(colorize(clean(sh2), sc)));
        if (isLit && lit.length < 2000) lit.push(new THREE.Vector3(h.x, y, h.z));
      }
    }
  }
  const mk = (arr, mat, shadow = true) => {
    if (!arr.length) return null;
    // plain parts merged with windows or shutters carry an empty `pane`
    if (arr.some((g) => g.attributes.pane)) for (const g of arr) if (!g.attributes.pane) g.setAttribute('pane', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3), 3));
    const g = mergeGeometries(arr);
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  // Bound the two heavy masonry batches for camera and shadow frusta.
  function masonry(parts,material) {
    const cells=new Map();
    for(const part of parts) {
      const p=part.attributes.position;
      const k=Math.floor(p.getX(0)/390)+','+Math.floor(p.getZ(0)/390);
      if(!cells.has(k)) cells.set(k,[]);
      cells.get(k).push(part);
    }
    for(const cell of cells.values()) mk(cell,material);
  }
  masonry(walls, weathered(detailMaterial('plaster', { roughness: 0.93, normal: 0.8 }), false));
  masonry(stones, detailMaterial('stone', { roughness: 0.95, normal: 1.2 }));
  mk(roofs, weathered(detailMaterial('roof', { roughness: 0.88, normal: 1.5 }), true));
  // Cull groups of small trim separately. A single global mesh would
  // submit every shutter, balcony and door even across the mountain.
  const blocks = new Map();
  for (const part of shutters) {
    const p = part.attributes.position;
    const key = Math.floor(p.getX(0)/155) + ',' + Math.floor(p.getZ(0)/155);
    if (!blocks.has(key)) blocks.set(key,[]);
    blocks.get(key).push(part);
  }
  const wood = louvred(new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.7}));
  world.trim=[];
  const enamel=new THREE.MeshStandardMaterial({roughness:.7});
  for(const group of fittings.values()) for(const [shape,data] of group) {
    const mesh=new THREE.InstancedMesh(shape,enamel,data.length/19);
    for(let i=0;i<data.length;i+=19) {
      mesh.setMatrixAt(i/19,matrix.fromArray(data,i));
      mesh.setColorAt(i/19,tint.fromArray(data,i+16));
    }
    mesh.computeBoundingSphere();
    mesh.receiveShadow=true;
    mesh.layers.set(1);
    mesh.userData.limit=shape===flower?170:300;
    scene.add(mesh);
    world.trim.push(mesh);
  }
  for (const parts of blocks.values()) {
    const trim=mk(parts,wood,false);
    trim.geometry.computeBoundingSphere();
    trim.userData.limit=620;
    trim.layers.set(1);
    world.trim.push(trim);
  }
  mk(winDark, glazed(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12 })), false);
  const litMat = glazed(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, emissive: 0xffb060, emissiveIntensity: 0 }));
  mk(winLit, litMat, false);
  world.nightMats.push((night) => { litMat.emissiveIntensity = night * 2.2; litMat.color.setScalar(1 - night * 0.6); });
  return { windows: lit };
}

function buildFestoon(world, scene, pts, lights) {
  const bulbs = [], flags = [], wires = [];
  const pal = [0xc8553d, 0xe0a43a, 0x5b8e7d, 0x8a6bb0, 0xd8a39d, 0x2f5d8a];
  const loop = pts.concat([pts[0]]);
  for (let i = 0; i < loop.length - 1; i++) {
    const a = loop[i], b = loop[i + 1];
    const ya = world.heightRaw(a.x, a.z) + 5.2, yb = world.heightRaw(b.x, b.z) + 5.2;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d > 45) continue;
    // Omit spans that would cut through a hillside or hit a passing car.
    const n = Math.ceil(d / 1.2);
    const P = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      P.push(new THREE.Vector3(lerp(a.x, b.x, t), lerp(ya, yb, t) - Math.sin(Math.PI * t) * d * 0.06, lerp(a.z, b.z, t)));
    }
    if (P.some(p => p.y-world.heightAt(p.x,p.z)<3.8)) continue;
    wires.push(...P.slice(0, -1).flatMap((p, k) => [p, P[k + 1]]));
    P.forEach((p, k) => {
      if (k % 2 === 0) bulbs.push(p.clone().add(new THREE.Vector3(0, -0.12, 0)));
      else flags.push({ p, c: pal[(k + i) % pal.length], dir: Math.atan2(b.x - a.x, b.z - a.z) });
    });
  }
  if (!wires.length) return;
  const wg = new THREE.BufferGeometry().setFromPoints(wires);
  scene.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x222222 })));
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0xfff2d6, emissive: 0xffc070, emissiveIntensity: 0.2 });
  const bm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 8, 6), bulbMat, bulbs.length);
  bulbs.forEach((p, i) => bm.setMatrixAt(i, tmpM.makeTranslation(p.x, p.y, p.z)));
  scene.add(bm);
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([-0.22, 0, 0, 0.22, 0, 0, 0, -0.45, 0], 3));
  fg.computeVertexNormals();
  const fm = new THREE.InstancedMesh(fg, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 }), flags.length);
  const c = new THREE.Color();
  flags.forEach((f, i) => { tmpQ.setFromEuler(tmpE.set(0, f.dir + Math.PI / 2, 0)); fm.setMatrixAt(i, tmpM.compose(f.p, tmpQ, tmpS.set(1, 1, 1))); fm.setColorAt(i, c.set(f.c)); });
  scene.add(fm);
  world.nightMats.push((night) => { bulbMat.emissiveIntensity = 0.2 + night * 5; });
  // a couple of warm point lights for the square
  const pl = new THREE.PointLight(0xffb565, 0, 40, 1.6);
  pl.position.set(pts[0].x, world.heightRaw(pts[0].x, pts[0].z) + 5, pts[0].z);
  scene.add(pl);
  world.nightMats.push((night) => { pl.intensity = night * 260; });
  (world.flares = world.flares || []).push({ pos: pl.position.clone(), col: new THREE.Color(1.0, 0.68, 0.38), size: 0.3, gain: 0.8 });
}

// Limewashed masonry: courses show through the paint, rust runs down from the
// gallery, salt and damp darken the foot.
function towerTexture() {
  const q = rng(1907), t = new THREE.CanvasTexture(canvasTex(1024, 1024, (x, w, h) => {
    x.fillStyle = '#e9e4d8'; x.fillRect(0, 0, w, h);
    const course = h / 48;
    for (let j = 0; j < 48; j++) for (let i = 0; i < 24; i++) {
      const u = (i + (j % 2) * 0.5) * w / 24, v = 0.5 + (q() - 0.5) * 0.9;
      x.fillStyle = v > 0.5 ? `rgba(255,252,242,${(v - 0.5) * 0.5})` : `rgba(120,108,88,${(0.5 - v) * 0.42})`; x.fillRect(u, j * course, w / 24 - 2, course - 2);
      x.fillStyle = `rgba(96,86,70,${0.10 + 0.16 * q()})`; x.fillRect(u, (j + 1) * course - 2, w / 24, 2); x.fillRect(u + w / 24 - 2, j * course, 2, course);
      if (q() < 0.05) { x.fillStyle = 'rgba(158,140,110,0.6)'; x.beginPath(); x.ellipse(u + q() * 30, (j + q()) * course, 6 + 16 * q(), 4 + 8 * q(), q() * 3, 0, 7); x.fill(); }
    }
    for (let i = 0; i < 90; i++) {
      const u = q() * w, len = h * (0.05 + 0.4 * q() * q()), rust = q() < 0.45, g = x.createLinearGradient(0, 0, 0, len), a = 0.10 + 0.24 * q();
      g.addColorStop(0, rust ? `rgba(140,78,40,${a})` : `rgba(74,70,60,${a})`); g.addColorStop(1, 'rgba(110,90,70,0)');
      x.fillStyle = g; x.fillRect(u, 0, 2 + 9 * q(), len);
    }
    const foot = x.createLinearGradient(0, h * 0.78, 0, h); foot.addColorStop(0, 'rgba(100,96,74,0)'); foot.addColorStop(1, 'rgba(92,88,66,0.5)');
    x.fillStyle = foot; x.fillRect(0, h * 0.78, w, h * 0.22);
  }));
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}
// The back of an enamelled plate: folded rim, two steel rails, and the clamps
// that hold them to the post, all dulled and rust-stained by the weather.
let _signBack, _signBackMat;
function signBackGeometry() {
  if (_signBack) return _signBack;
  const at = (g, x, y, z) => g.translate(x, y, z), parts = [at(new THREE.PlaneGeometry(1.6, 0.5).rotateY(Math.PI), 0, 0, 0.056)];
  for (const s of [-1, 1]) {
    parts.push(at(new THREE.BoxGeometry(1.6, 0.012, 0.026), 0, s * 0.247, 0.05), at(new THREE.BoxGeometry(0.012, 0.5, 0.026), s * 0.797, 0, 0.05));
    parts.push(at(new THREE.BoxGeometry(1.36, 0.036, 0.018), 0, s * 0.135, 0.046));
    parts.push(at(new THREE.BoxGeometry(0.13, 0.03, 0.006), 0, s * 0.135, -0.043));
    for (const e of [-1, 1]) parts.push(at(new THREE.BoxGeometry(0.006, 0.03, 0.09), e * 0.05, s * 0.135, 0), at(new THREE.CylinderGeometry(0.008, 0.008, 0.012, 6).rotateX(Math.PI / 2), e * 0.058, s * 0.135, -0.05));
  }
  return _signBack = mergeGeometries(parts);
}
function signBackMaterial() {
  if (_signBackMat) return _signBackMat;
  const r = rng(77), t = new THREE.CanvasTexture(canvasTex(512, 160, (x, w, h) => {
    x.fillStyle = '#83837c'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) { x.fillStyle = `rgba(${r() < 0.5 ? '40,38,34' : '170,168,158'},${0.03 + 0.06 * r()})`; x.beginPath(); x.ellipse(r() * w, r() * h, 4 + r() * 26, 2 + r() * 9, r() * 3, 0, 7); x.fill(); }
    // rain runs down from the rails and takes the rust with it
    for (let i = 0; i < 46; i++) { const X = r() * w, Y = r() < 0.6 ? h * 0.27 : h * 0.77, L = h * (0.1 + 0.4 * r()), g = x.createLinearGradient(0, Y, 0, Y + L); g.addColorStop(0, `rgba(112,66,36,${0.12 + 0.3 * r()})`); g.addColorStop(1, 'rgba(112,66,36,0)'); x.fillStyle = g; x.fillRect(X, Y, 1 + r() * 4, L); }
    const e = x.createLinearGradient(0, 0, 0, h); e.addColorStop(0, 'rgba(60,40,25,.45)'); e.addColorStop(0.07, 'rgba(60,40,25,0)'); e.addColorStop(0.92, 'rgba(60,40,25,0)'); e.addColorStop(1, 'rgba(60,40,25,.5)'); x.fillStyle = e; x.fillRect(0, 0, w, h);
  }));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return _signBackMat = new THREE.MeshStandardMaterial({ map: t, color: 0xb8b8b8, metalness: 0.25, roughness: 0.62 });
}
function signTexture(name) {
  const c = canvasTex(512, 160, (x, w, h) => {
    x.fillStyle = '#f5f2ea'; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#c0201c'; x.lineWidth = 16; x.strokeRect(10, 10, w - 20, h - 20);
    x.fillStyle = '#151515'; x.textAlign = 'center'; x.textBaseline = 'middle';
    let fs = 62; x.font = `bold ${fs}px "Arial Narrow", Arial, sans-serif`;
    while (x.measureText(name.toUpperCase()).width > w - 70 && fs > 20) { fs -= 2; x.font = `bold ${fs}px "Arial Narrow", Arial, sans-serif`; }
    x.fillText(name.toUpperCase(), w / 2, h / 2 + 2);
    // bolts, chipped enamel, rust and road dust
    const q = rng(name.length * 97 + name.charCodeAt(0));
    const chip = (u, v, k) => { x.fillStyle = 'rgba(120,62,34,0.35)'; x.fillRect(u - k * 0.3, v, k * 0.6, 10 + 34 * q()); for (const [c, m] of [['#8a4c2c', 1], ['#3a241b', 0.6]]) { x.fillStyle = c; x.beginPath(); for (let a = 0; a < 9; a++) { const d = k * m * (0.6 + 0.5 * q()); x.lineTo(u + Math.cos(a * 0.7) * d, v + Math.sin(a * 0.7) * d); } x.fill(); } };
    for (const v of [30, h - 30]) { chip(w / 2, v, 7); x.fillStyle = '#8d8a80'; x.beginPath(); x.arc(w / 2, v, 5, 0, 7); x.fill(); }
    for (let i = 0; i < 9; i++) { const side = q() < 0.7; chip(side ? (q() < 0.5 ? 4 + 14 * q() : w - 4 - 14 * q()) : q() * w, side ? q() * h : (q() < 0.5 ? 6 : h - 6), 3 + 8 * q() * q()); }
    for (let i = 0; i < 260; i++) { x.fillStyle = `rgba(112,96,68,${0.05 + 0.12 * q()})`; x.fillRect(q() * w, q() * h, 2 + 26 * q(), 1 + 3 * q()); }
    const dust = x.createLinearGradient(0, h * 0.4, 0, h); dust.addColorStop(0, 'rgba(150,130,95,0)'); dust.addColorStop(1, 'rgba(150,130,95,0.32)'); x.fillStyle = dust; x.fillRect(0, 0, w, h);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// Provencal dry-stone walling, 2.4 m by 1.6 m: field stones of every size, the
// big ones laid first and the gaps between them pinned with ever smaller chips.
function dryStone() {
  const NX = lite ? 512 : 1024, NY = lite ? 340 : 680, TW = 2.4, TH = 1.6, WIDE = 1.55, UW = TW / WIDE, q = rng(2203);
  const wrap = (d, n) => d - n * Math.round(d / n), stones = [];
  for (let t = 0; t < 5200; t++) {
    const rr = lerp(0.150, 0.022, (t / 5200) ** 0.42) * (0.85 + 0.3 * q()), u = q() * UW, v = q() * TH;
    if (stones.some((o) => Math.hypot(wrap(u - o.u, UW), wrap(v - o.v, TH)) < rr * 0.96 + o.r * 0.90)) continue;
    stones.push({ u, v, r: rr, tone: 0.74 + 0.30 * q(), warm: q(), tx: (q() - 0.5) * 0.30, ty: (q() - 0.5) * 0.30, deep: rr < 0.05 ? 0.010 + 0.012 * q() : 0.010 * q(), seed: q() * 50 });
  }
  // many blocks are not round but long, stepped or wedge-shaped: two or three
  // neighbouring cells make one stone
  for (const o of stones) o.g = o;
  for (const o of stones) if (o.r > 0.04 && o.r < 0.115 && o.seed < 34) {
    const host = stones.filter((p) => p !== o && p.g === p && p.r > 0.05 && !p.full && Math.hypot(wrap(o.u - p.u, UW), wrap(o.v - p.v, TH)) < (o.r + p.r) * 1.12)
      .sort((a, b) => Math.abs(wrap(o.v - a.v, TH)) - Math.abs(wrap(o.v - b.v, TH)))[0];
    if (host && !stones.some((p) => p.g === o && p !== o)) { o.g = host; host.full = host.half; host.half = true; }
  }
  // noise that meets itself at the edges of the tile
  const tiled = (x, y, fx, fy, o) => {
    const bx = clamp((x - TW * 0.92) / (TW * 0.08), 0, 1), by = clamp((y - TH * 0.92) / (TH * 0.08), 0, 1), n = (a, b) => noise(a * fx + o, b * fy);
    const row = (b) => (bx > 0 ? lerp(n(x, b), n(x - TW, b), bx) : n(x, b)); return by > 0 ? lerp(row(y), row(y - TH), by) : row(y);
  };
  const CX = 30, CY = 20, near = Array.from({ length: CX * CY }, (_, c) => {
    const u = (c % CX + 0.5) / CX * UW, v = (Math.floor(c / CX) + 0.5) / CY * TH;
    return stones.map((o) => ({ o, k: Math.hypot(wrap(u - o.u, UW), wrap(v - o.v, TH)) - o.r })).sort((a, b) => a.k - b.k).slice(0, 9).map((a) => a.o);
  });
  const H = new Float32Array(NX * NY), who = new Array(NX * NY);
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    const X = x / NX * TW, Y = y / NY * TH;
    const u = (X + 0.011 * tiled(X, Y, 9, 9, 0) + 0.004 * tiled(X, Y, 34, 34, 5)) / WIDE, v = Y + 0.011 * tiled(X, Y, 9, 9, 20) + 0.004 * tiled(X, Y, 34, 34, 25);
    const list = near[Math.min(CY - 1, Math.floor(Y / TH * CY)) * CX + Math.min(CX - 1, Math.floor(X / TW * CX))];
    let a = null, pa = 9, da, db;
    for (const o of list) { const du = wrap(u - o.u, UW), dv = wrap(v - o.v, TH), p = du * du + dv * dv - o.r * o.r; if (p < pa) { pa = p; a = o; da = du; db = dv; } }
    // straight joints between neighbours; the corners knocked off
    const cell = a; let edge = (a.r * 1.75 - Math.hypot(da, db)) * 0.8; a = a.g;
    for (const o of list) if (o.g !== a.g) {
      const du = wrap(u - o.u, UW), dv = wrap(v - o.v, TH), gap = Math.hypot(wrap(cell.u - o.u, UW), wrap(cell.v - o.v, TH)), e = (du * du + dv * dv - o.r * o.r - pa) / (2 * gap);
      edge = edge < e - 0.02 ? edge : e < edge - 0.02 ? e : Math.min(edge, e) - (0.02 - Math.abs(edge - e)) ** 2 / 0.08;
    }
    da = wrap(u - a.u, UW); db = wrap(v - a.v, TH); const i = y * NX + x; who[i] = a; edge = Math.min(edge, 0.06) - 0.0022;
    const face = clamp(edge / Math.min(0.020, a.r * 0.40), 0, 1), round = Math.sqrt(1 - (1 - face) ** 2);
    // a broken face: a few flat planes and a fine tooth
    const plane = Math.abs(noise(da * 8 + a.seed, db * 10)) * 0.016 + Math.abs(noise(da * 24, db * 30 + a.seed)) * 0.0048 + noise(da * 80 + a.seed, db * 90) * 0.0011;
    H[i] = round * Math.max(0.017, 0.034 - a.deep + clamp(da * a.tx + db * a.ty, -0.014, 0.014) + plane);
  }
  const at = (x, y) => H[((y + NY) % NY) * NX + (x + NX) % NX], step = TW / NX;
  const tex = (fill, srgb) => {
    const t = new THREE.CanvasTexture(canvasTex(NX, NY, (g) => { const im = g.createImageData(NX, NY); for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) fill(im.data, (y * NX + x) * 4, x, y); g.putImageData(im, 0, 0); }));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = lite ? 4 : 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  const map = tex((d, o, x, y) => {
    const s = who[y * NX + x], h = at(x, y), open = smooth(0.0, 0.020, h), X = x / NX * TW, Y = y / NY * TH;
    // calm pale faces: a slow stain, rust where water stood, grey crusts, a few hairline cracks
    const stain = tiled(X, Y, 5, 7, s.seed), rust = smooth(0.35, 0.8, tiled(X, Y, 4, 5, 60 + s.seed)) * s.warm * 0.7, crust = smooth(0.45, 0.75, tiled(X, Y, 16, 16, 90)) * 0.30;
    const crack = 1 - 0.30 * (1 - smooth(0, 0.022, Math.abs(tiled(X, Y, 5, 4, 33 + s.seed)))) * (s.seed > 32 ? 1 : 0);
    const low = Math.min(at(x - 5, y), at(x + 5, y), at(x, y - 5), at(x, y + 5)), k = (0.47 + 0.53 * open) * (0.86 + 0.14 * smooth(0, 0.022, low)) * s.tone * (1 + 0.09 * stain + 0.06 * tiled(X, Y, 28, 36, 70)) * crack * (0.95 + 0.10 * q());
    const w = s.warm ** 3;
    d[o] = Math.min(255, lerp(200 + 10 * w + 8 * rust, 186, crust) * k); d[o + 1] = Math.min(255, lerp(191 - 8 * w - 22 * rust, 183, crust) * k); d[o + 2] = Math.min(255, lerp(177 - 34 * w - 52 * rust, 172, crust) * k); d[o + 3] = 255;
  }, true);
  const bump = tex((d, o, x, y) => {
    const gx = (at(x - 1, y) - at(x + 1, y)) / (2 * step) * 0.8 + (q() - 0.5) * 0.16, gy = (at(x, y - 1) - at(x, y + 1)) / (2 * step) * 0.8 + (q() - 0.5) * 0.16, l = Math.hypot(gx, gy, 1);
    d[o] = 127.5 + 127.5 * gx / l; d[o + 1] = 127.5 - 127.5 * gy / l; d[o + 2] = 127.5 + 127.5 / l; d[o + 3] = 255;
  });
  const m = new THREE.MeshStandardMaterial({ map, normalMap: bump, normalScale: new THREE.Vector2(0.65, 0.65), vertexColors: true, roughness: 0.96 });
  m.color.setScalar(1.35); return m;
}
// loose rubble: a few broken blocks, reused for copings and fallen stones
function rubble(seed) {
  const q = rng(seed), g = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3).toNonIndexed(), p = g.attributes.position, move = new Map(), v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    const k = [p.getX(i), p.getY(i), p.getZ(i)].map((n) => Math.round(n * 6)).join();
    if (!move.has(k)) { v.fromBufferAttribute(p, i); const out = v.length() / 0.5; v.multiplyScalar(1 - 0.24 * Math.max(0, out - 1.15)); v.x += (q() - 0.5) * 0.10; v.y += (q() - 0.5) * 0.14; v.z += (q() - 0.5) * 0.10; move.set(k, v.clone()); }
    const m = move.get(k); p.setXYZ(i, m.x, m.y, m.z);
  }
  g.computeVertexNormals(); g.deleteAttribute('uv'); return g;
}

function buildRoadside(world, scene, r, lights) {
  const R = world.road;
  // stone parapet on the drop side of the corniche
  const walls = [], beds = [];
  for (let i = 0; i < R.length; i += 2) {
    const p = R[i];
    for (const s of [-1, 1]) {
      const flag = s > 0 ? p.wallL : p.wallR;
      if (!flag) continue;
      const d = ROAD_W + 1.6;
      const x = p.x + p.nx * d * s, z = p.z + p.nz * d * s;
      const slope = (R[(i+1)%R.length].y - R[(i+R.length-1)%R.length].y) / 4;
      const g = new THREE.BoxGeometry(0.42, 0.85, 4.1).rotateX(-Math.atan(slope));
      g.rotateY(Math.atan2(p.tx, p.tz)).translate(x, p.y + 0.125, z);
      walls.push(boxUV(colorize(clean(g), [0xa39a88, 0x989080, 0xaca390][i % 3]), 2.4));
      const cap = new THREE.BoxGeometry(0.52, 0.08, 4.12).rotateX(-Math.atan(slope));
      cap.rotateY(Math.atan2(p.tx, p.tz)).translate(x, p.y + 0.58, z);
      walls.push(boxUV(colorize(clean(cap), 0xb5ad9d), 2.4));
      // gravel between the asphalt and the foot of the wall, over the drop
      const bed = new THREE.BoxGeometry(1.5, 0.3, 4.14).rotateX(-Math.atan(slope));
      bed.rotateY(Math.atan2(p.tx, p.tz)).translate(p.x + p.nx * (ROAD_W + 0.72) * s, p.y - 0.135, p.z + p.nz * (ROAD_W + 0.72) * s);
      beds.push(boxUV(colorize(clean(bed), 0x7d766b), 1.6));
    }
  }
  if (walls.length) {
    const m = new THREE.Mesh(mergeGeometries(walls), detailMaterial('stone', { roughness: 0.95, normal: 1.2 }));
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
    const bed = new THREE.Mesh(mergeGeometries(beds), detailMaterial('dry', { roughness: 0.97, normal: 0.25 }));
    bed.receiveShadow = true; scene.add(bed);
  }
  // Dry-stone walls hold the bank where the road is cut into the hill.
  {
    const pos = [], uv = [], col = [], idx = [], shapes = [11, 12, 13, 14, 15].map(rubble), w = rng(6607), tint = new THREE.Color();
    let loose = [];
    const pile = () => {
      if (!loose.length) return;
      const m = new THREE.Mesh(mergeGeometries(loose), detailMaterial('rock', { roughness: 0.96 }));
      m.castShadow = m.receiveShadow = true; m.userData.limit = lite ? 90 : 170; world.trim.push(m); scene.add(m); loose = [];
    };
    const stone = (p, o, y, s, a, b, c, yaw) => {
      const g = shapes[Math.floor(w() * 5)].clone(), d = (ROAD_W + o) * s, k = 0.62 + 0.38 * w();
      g.scale(a, b, c).rotateX((w() - 0.5) * 0.16).rotateZ((w() - 0.5) * 0.16).rotateY(yaw + (w() - 0.5) * 0.24);
      colorize(g, tint.setRGB(0.30 * k, 0.283 * k, (0.255 - 0.05 * w()) * k)).translate(p.x + p.nx * d, p.y + y, p.z + p.nz * d); loose.push(boxUV(g, 0.9));
    };
    for (const s of [-1, 1]) {
      let run = [];
      const flush = () => {
        if (run.length > 5) {
          const base = pos.length / 3, n = run.length;
          run.forEach(({ p, i, up }, k) => {
            const h = (k === 0 || k === n - 1 ? 0.62 : 1) * (0.8 + Math.min(1.1, up * 0.24)) + 0.12 * noise(i * 0.9, 2);
            const t = 1 + 0.12 * noise(i / 3, s * 9), at = i * 2 / 2.4;
            // three separate faces, so the top edge stays an edge
            const prof = [[2.32, -0.6], [2.6, h], [2.6, h], [3.1, h + 0.03], [3.1, h + 0.03], [3.25, -0.6]];
            prof.forEach(([o, y], j) => {
              const d = (ROAD_W + o + 0.05 * noise(i * 0.7, o * 9)) * s;
              pos.push(p.x + p.nx * d, p.y + y, p.z + p.nz * d);
              uv.push(at, (j < 2 ? y : j < 4 ? h + o - 2.6 : h + 0.5 + h - y) / 1.6);
              const c = t * [0.55, 1, 1.08, 1.08, 0.9, 0.6][j]; col.push(c, c * 0.97, c * 0.9);
            });
            if (k) for (const j of [0, 2, 4]) {
              const a = base + (k - 1) * 6 + j, b = a + 6;
              if (s > 0) idx.push(a, b, a + 1, a + 1, b, b + 1); else idx.push(a, a + 1, b, a + 1, b + 1, b);
            }
          });
          // flat ends
          for (const k of [0, n - 1]) {
            const a = base + k * 6, e = pos.length / 3, w = (k ? 1 : -1) * s;
            for (const v of [a, a + 1, a + 3, a + 5]) { pos.push(...pos.slice(v * 3, v * 3 + 3)); uv.push(uv[v * 2] + (v - a) * 0.05, uv[v * 2 + 1]); col.push(...col.slice(v * 3, v * 3 + 3)); }
            if (w > 0) idx.push(e, e + 3, e + 1, e + 1, e + 3, e + 2); else idx.push(e, e + 1, e + 3, e + 1, e + 2, e + 3);
          }
          // copings laid by hand along the top; at the ends the wall steps down into a heap
          run.forEach(({ p, i, up }, k) => {
            const h = (k === 0 || k === n - 1 ? 0.62 : 1) * (0.8 + Math.min(1.1, up * 0.24)) + 0.12 * noise(i * 0.9, 2), nx = run[Math.min(n - 1, k + 1)];
            const h2 = (k + 1 >= n - 1 ? 0.62 : 1) * (0.8 + Math.min(1.1, nx.up * 0.24)) + 0.12 * noise(nx.i * 0.9, 2), yaw = Math.atan2(p.tx, p.tz);
            if (k < n - 1) for (let t = 0; t < 1;) {
              const len = 0.24 + 0.30 * w(), f = Math.min(1, t + len / 4), hh = 0.15 + 0.12 * w();
              const at = { x: lerp(p.x, nx.p.x, f), y: lerp(p.y, nx.p.y, f), z: lerp(p.z, nx.p.z, f), nx: p.nx, nz: p.nz };
              stone(at, 2.84 + (w() - 0.5) * 0.06, lerp(h, h2, f) + hh * 0.28, s, 0.54 + 0.10 * w(), hh, len * 1.04, yaw); t += len / 2;
            }
            if (k === 0 || k === n - 1) for (let j = 0; j < 9; j++) { const b = 0.16 + 0.2 * w(); const e = { ...p, x: p.x + p.tx * (w() - 0.5) * 0.9, z: p.z + p.tz * (w() - 0.5) * 0.9 }; stone(e, 2.6 + 0.55 * w(), 0.02 + 0.55 * w() ** 2, s, b * 1.4, b * 0.8, b * 1.2, yaw); }
            else if (w() < 0.10) stone(p, 2.36, 0.03, s, 0.26, 0.16, 0.22, yaw + w() * 3);
            if (loose.length > 260) pile();
          });
          run.forEach(({ p }) => {
            const d = (ROAD_W + 2.85) * s;
            world.addObstacle({ x: p.x + p.nx * d, z: p.z + p.nz * d, r: 0.75 });
          });
        }
        run = [];
      };
      for (let i = 0; i < R.length; i++) {
        const p = R[i], d = (ROAD_W + 12) * s, x = p.x + p.nx * d, z = p.z + p.nz * d, up = world.heightRaw(x, z) - p.y;
        const near = (ROAD_W + 2.85) * s, wx = p.x + p.nx * near, wz = p.z + p.nz * near;
        const next = R[(i + 1) % R.length];
        if (up > 0.9 && noise(i / 38, s * 4.4) > 0.02 && Math.hypot(next.x - p.x, next.z - p.z) < 4 &&
            world.roadQuery(wx, wz).d > ROAD_W + 2.4 && !world.collide(wx, wz, 0.7)) run.push({ p, i, up }); else flush();
      }
      flush();
    }
    pile();
    if (pos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, dryStone());
      m.castShadow = m.receiveShadow = true;
      scene.add(m);
    }
  }
  // bornes kilométriques (white with red tops) every 500 m
  {
    const stones = [], count = Math.ceil(R.length / 250), W = 256, H = 384, paint = rng(98), step = Math.hypot(R[1].x - R[0].x, R[1].z - R[0].z);
    const towns = PLACES.map((t) => ({ name: t.name, i: R.reduce((m, p, i) => (Math.hypot(p.x - t.x, p.z - t.z) < Math.hypot(R[m].x - t.x, R[m].z - t.z) ? i : m), 0) }));
    // limewashed stone with a red cap for a national road, lettered by hand
    const sheet = canvasTex(W * count, H, (x) => {
      for (let n = 0; n < count; n++) {
        const ox = n * W, i = n * 250, to = towns.map((t) => ({ ...t, d: (t.i - i + R.length) % R.length })).filter((t) => t.d * step > 250).sort((p, q) => p.d - q.d)[0] || towns[0];
        x.save(); x.beginPath(); x.rect(ox, 0, W, H); x.clip(); x.translate(ox, 0);
        x.fillStyle = '#d9d2c1'; x.fillRect(0, 0, W, H);
        x.fillStyle = '#9c2f26'; x.fillRect(0, 0, W, 118);
        x.fillStyle = '#23211e'; x.textAlign = 'center'; x.font = 'bold 40px sans-serif'; x.fillText('N 98', W / 2, 172);
        const words = to.name.toUpperCase().replace('SAINT-AMOUR-DES-LAVANDES', 'ST-AMOUR'); x.font = `bold ${Math.min(38, 330 / words.length)}px sans-serif`; x.fillText(words, W / 2, 226);
        x.font = 'bold 52px sans-serif'; x.fillText(String(Math.max(1, Math.round(to.d * step / 1000))), W / 2 - 18, 288); x.font = 'bold 24px sans-serif'; x.fillText('km', W / 2 + 34, 288);
        // flaked paint, runs of rust and rain, moss and road dirt at the foot
        for (let k = 0; k < 420; k++) { const px = paint() * W, py = paint() * H, q = 1 + 5 * paint() ** 4; x.fillStyle = paint() < 0.6 ? `rgba(126,116,98,${0.15 + 0.5 * paint()})` : `rgba(240,234,220,${0.1 + 0.3 * paint()})`; x.beginPath(); x.ellipse(px, py, q * (0.6 + paint()), q, paint() * 3, 0, 7); x.fill(); }
        for (let k = 0; k < 26; k++) { const px = paint() * W, py = 90 + paint() * 60, l = 40 + 190 * paint(), g = x.createLinearGradient(0, py, 0, py + l); g.addColorStop(0, `rgba(88,66,48,${0.10 + 0.16 * paint()})`); g.addColorStop(1, 'rgba(88,72,50,0)'); x.fillStyle = g; x.fillRect(px, py, 2 + 7 * paint(), l); }
        const foot = x.createLinearGradient(0, H * 0.72, 0, H); foot.addColorStop(0, 'rgba(96,84,60,0)'); foot.addColorStop(1, 'rgba(78,70,48,.72)'); x.fillStyle = foot; x.fillRect(0, H * 0.7, W, H * 0.3);
        for (let k = 0; k < 90; k++) { x.fillStyle = `rgba(84,88,52,${0.12 + 0.3 * paint()})`; x.beginPath(); x.arc(paint() * W, H - 80 * paint() ** 2.2, 2 + 6 * paint(), 0, 7); x.fill(); }
        x.restore();
      }
    });
    const map = new THREE.CanvasTexture(sheet); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    const outline = new THREE.Shape(); outline.moveTo(-0.2, 0); outline.lineTo(0.2, 0); outline.lineTo(0.2, 0.5); outline.absarc(0, 0.5, 0.2, 0, Math.PI, false); outline.lineTo(-0.2, 0);
    for (let n = 0; n < count; n++) {
      const p = R[n * 250], d = ROAD_W + 1.8, x = p.x - p.nx * d, z = p.z - p.nz * d;
      const g = new THREE.ExtrudeGeometry(outline, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.025, bevelSize: 0.025, bevelSegments: 2, curveSegments: 10 }).translate(0, 0, -0.1).toNonIndexed();
      const q = g.attributes.position, uv = g.attributes.uv, nn = g.attributes.normal;
      for (let i = 0; i < q.count; i++) {
        // the lettering reads the right way round on both faces
        const u = clamp((nn.getZ(i) < 0 ? -q.getX(i) : q.getX(i)) / 0.45 + 0.5, 0.01, 0.99); uv.setXY(i, (n + u) / count, clamp(q.getY(i) / 0.725, 0.004, 0.996));
      }
      stones.push(g.rotateZ((paint() - 0.5) * 0.07).rotateX((paint() - 0.5) * 0.09).rotateY(Math.atan2(p.tx, p.tz) + 0.06).translate(x, world.heightRaw(x, z) - 0.06, z));
      world.addObstacle({ x, z, r: 0.3 });
    }
    const mesh = new THREE.Mesh(mergeGeometries(stones), new THREE.MeshStandardMaterial({ map, roughness: 0.88 })); mesh.castShadow = mesh.receiveShadow = true; scene.add(mesh);
  }
  // The telephone line that follows every road of the period: creosoted poles
  // with porcelain insulators, and wires sagging between them.
  {
    // weathered larch: silvery grain, long drying cracks, tar towards the foot
    const wood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
    wood.onBeforeCompile = sh => {
      sh.uniforms.tNoise = { value: noiseTexture() };
      sh.vertexShader = 'attribute vec2 grain; varying vec2 vGrain;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGrain = grain;');
      sh.fragmentShader = 'varying vec2 vGrain;\n' + sh.fragmentShader.replace('#include <common>', '#include <common>' + NOISE)
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (vGrain.x < 90.0) {
            float fibre = pbN(vGrain * vec2(330.0, 5.0)) * 0.45 + pbN(vGrain * vec2(120.0, 1.3) + 9.0) * 0.35 + pbN(vGrain * vec2(35.0, 2.0) + 4.0) * 0.2;
            float crack = smoothstep(0.035, 0.0, abs(pbN(vGrain * vec2(46.0, 0.55) + 21.0) - 0.5)) * smoothstep(0.35, 0.6, pbN(vGrain * vec2(9.0, 0.8)));
            float old = pbN(vGrain * vec2(6.0, 0.5) + 3.0);
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.33, 0.285, 0.225), 0.25 + 0.55 * old) * (0.55 + 0.9 * fibre) * (1.0 - 0.75 * crack);
            diffuseColor.rgb *= mix(0.38, 1.0, smoothstep(0.5, 1.5, vGrain.y + 0.5 * old));
          }`);
    };
    // across the grain and along it, in metres; ironwork and china carry none
    const grained = (g, axis) => { const p = g.attributes.position, a = new Float32Array(p.count * 2); for (let i = 0; i < p.count; i++) { a[i * 2] = !axis ? 99 : axis === 'y' ? Math.atan2(p.getZ(i), p.getX(i)) * 0.11 : p.getY(i) + p.getZ(i); a[i * 2 + 1] = !axis ? 0 : axis === 'y' ? p.getY(i) : 3 + p.getX(i); } g.setAttribute('grain', new THREE.BufferAttribute(a, 2)); return g; };
    // Wires are ribbons facing the camera, never thinner than a pixel: farther
    // away they fade instead of breaking up into dots.
    const thread = new THREE.MeshBasicMaterial({ color: 0x1b1a19, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    thread.onBeforeCompile = sh => {
      sh.uniforms.uTall = { get value() { return innerHeight; } };
      sh.vertexShader = 'uniform float uTall; attribute vec4 along; varying float vThin, vSide;\n' + sh.vertexShader.replace('#include <project_vertex>', `
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float px = -mvPosition.z * 2.0 / (projectionMatrix[1][1] * uTall), w = 0.012 + px * 2.0;
        vThin = clamp(0.045 / w, 0.3, 1.0); vSide = along.w;
        vec3 across = cross(normalize(mvPosition.xyz), (modelViewMatrix * vec4(along.xyz, 0.0)).xyz);
        mvPosition.xyz += across / max(length(across), 0.05) * along.w * w * 0.5;
        gl_Position = projectionMatrix * mvPosition;`);
      sh.fragmentShader = 'varying float vThin, vSide;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vThin * min(1.0, 1.5 * (1.0 - abs(vSide)));');
    };
    const ribbon = pts => {
      const pos = [], along = [], idx = [];
      for (let i = 0; i < pts.length; i += 2) {
        const a = pts[i], b = pts[i + 1], d = b.clone().sub(a).normalize(), n = pos.length / 3;
        for (const [p, s] of [[a, -1], [a, 1], [b, -1], [b, 1]]) { pos.push(p.x, p.y, p.z); along.push(d.x, d.y, d.z, s); }
        idx.push(n, n + 1, n + 2, n + 2, n + 1, n + 3);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('along', new THREE.Float32BufferAttribute(along, 4));
      g.setIndex(idx); g.computeBoundingSphere();
      return g;
    };
    let prev = null, poles = [], span = [];
    const flush = () => {
      if (poles.length) {
        const m = new THREE.Mesh(mergeGeometries(poles), wood); m.castShadow = m.receiveShadow = true; m.userData.limit = 420; world.trim.push(m); scene.add(m);
      }
      if (span.length) {
        const l = new THREE.Mesh(ribbon(span), thread); l.userData.limit = 260; world.trim.push(l); scene.add(l);
      }
      poles = []; span = [];
    };
    for (let i = 8, n = 0; i < R.length - 8; i += 21) {
      const p = R[i], inland = world.heightRaw(p.x + p.nx * 30, p.z + p.nz * 30) > world.heightRaw(p.x - p.nx * 30, p.z - p.nz * 30) ? 1 : -1;
      const side = prev && Math.abs(prev.i - i) === 21 && prev.streak < 9 ? prev.side : inland;
      let at = null;
      for (const d of [ROAD_W + 3.0, ROAD_W + 4.2, ROAD_W + 5.6]) {
        const x = p.x + p.nx * d * side, z = p.z + p.nz * d * side;
        if (world.collide(x, z, 0.9) || world.roadQuery(x, z).d < ROAD_W + 2.4) continue;
        at = { x, z, y: world.heightRaw(x, z), i, side, yaw: Math.atan2(p.tx, p.tz) }; break;
      }
      if (!at || Math.abs(at.y - p.y) > 5) { prev = null; continue; }
      at.streak = prev && prev.side === side ? prev.streak + 1 : 0;
      const lean = 0.035 * Math.sin(i * 7.1), H = 7.2;
      const place = (g, axis) => grained(clean(g), axis).rotateX(lean).rotateY(at.yaw).translate(at.x, at.y - 0.3, at.z);
      poles.push(place(colorize(new THREE.CylinderGeometry(0.085, 0.13, H, 14, 6).translate(0, H / 2, 0), 0x6a5745), 'y'));
      poles.push(place(colorize(new THREE.ConeGeometry(0.088, 0.07, 14).translate(0, H + 0.035, 0), 0x6a5745), 'y'));
      poles.push(place(colorize(new THREE.BoxGeometry(1.5, 0.09, 0.08).translate(0, H - 0.45, 0.1), 0x6e5c4a), 'x'));
      // iron braces, the bolt through the pole, and the number plate
      for (const e of [-1, 1]) poles.push(place(colorize(new THREE.BoxGeometry(0.62, 0.03, 0.008).rotateZ(e * 0.72).translate(e * 0.25, H - 0.70, 0.105), 0x3b3633)));
      poles.push(place(colorize(new THREE.CylinderGeometry(0.018, 0.018, 0.3, 6).rotateX(Math.PI / 2).translate(0, H - 0.45, 0.02), 0x3b3633)));
      poles.push(place(colorize(new THREE.BoxGeometry(0.11, 0.075, 0.006).translate(0, 2.1, -0.122), 0xd8d5c8)));
      at.tops = [-0.65, -0.3, 0.3, 0.65].map(o => {
        poles.push(place(colorize(new THREE.LatheGeometry([[0.001, 0.07], [0.022, 0.065], [0.026, 0.045], [0.018, 0.03], [0.030, 0.01], [0.040, -0.03], [0.034, -0.035]].map(([a, b]) => new THREE.Vector2(a, b)), 10).translate(o, H - 0.31, 0.1), 0xe8e6de)));
        poles.push(place(colorize(new THREE.CylinderGeometry(0.008, 0.008, 0.12, 5).translate(o, H - 0.37, 0.1), 0x3b3633)));
        return new THREE.Vector3(o, H - 0.27, 0.1).applyEuler(new THREE.Euler(lean, 0, 0)).applyAxisAngle(new THREE.Vector3(0, 1, 0), at.yaw).add(new THREE.Vector3(at.x, at.y - 0.3, at.z));
      });
      world.addObstacle({ x: at.x, z: at.z, r: 0.16 });
      if (prev && i - prev.i === 21) at.tops.forEach((b, k) => {
        const a = prev.tops[k];
        for (let s = 0; s < 8; s++) for (const t of [s / 8, (s + 1) / 8]) { const q = a.clone().lerp(b, t); q.y -= 0.75 * 4 * t * (1 - t); span.push(q); }
      });
      prev = at;
      if (++n % 6 === 0) flush();
    }
    flush();
  }
  // town signs at entries
  for (const place of PLACES) {
    let bi = 0, bd = 1e9;
    R.forEach((p, i) => { const d = Math.hypot(p.x - place.x, p.z - place.z); if (d < bd) { bd = d; bi = i; } });
    for (const off of [-90, 90]) {
      const p = R[(bi + off + R.length) % R.length];
      const s = off > 0 ? -1 : 1;
      const d = ROAD_W + 2.2;
      const x = p.x + p.nx * d * s, z = p.z + p.nz * d * s, y = world.heightRaw(x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = Math.atan2(p.tx, p.tz) + (off > 0 ? 0 : Math.PI);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.2), new THREE.MeshStandardMaterial({ color: 0x8a8a8a, metalness: 0.6, roughness: 0.4 }));
      post.position.y = 1.1; g.add(post);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshStandardMaterial({ map: signTexture(place.name), roughness: 0.5 }));
      panel.position.set(0, 2.0, 0.065); g.add(panel);
      const back = new THREE.Mesh(signBackGeometry(), signBackMaterial());
      back.position.set(0, 2.0, 0); g.add(back);
      g.traverse((o) => { o.castShadow = true; });
      scene.add(g);
      world.addObstacle({ x, z, r: 0.15 });
    }
  }
}

function buildCoastExtras(world, scene, r, port, lights) {
  // lighthouse on Cap Soleil
  const cap = PLACES.find((p) => p.kind === 'cape');
  let lx = cap.x, lz = coastZ(cap.x) - 18;
  for (let k = 0; k < 40 && world.heightRaw(lx, lz) < 6; k++) lz -= 4;
  const ly = world.heightRaw(lx, lz);
  const lh = new THREE.Group();
  lh.position.set(lx, ly - 0.5, lz);
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 3, 22, lite ? 32 : 64), new THREE.MeshStandardMaterial({ map: towerTexture(), roughness: 0.88 }));
  tower.position.y = 11; lh.add(tower);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 1, 24), new THREE.MeshStandardMaterial({ color: 0xb8322a }));
  band.position.y = 22; lh.add(band);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff0c0, emissiveIntensity: 0.3, transparent: true, opacity: 0.85 });
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 2.2, 16), lampMat);
  lamp.position.y = 23.6; lh.add(lamp);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1.7, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, metalness: 0.6, roughness: 0.4 }));
  dome.position.y = 24.7; lh.add(dome);
  // Gallery railings, lantern mullions, entry, staggered tower windows.
  // a dressed stone foot and a corbelled ring that carries the gallery
  const dressed = new THREE.MeshStandardMaterial({ color: 0xb9ab91, roughness: 0.92 }), blocks = [new THREE.CylinderGeometry(3.25, 3.4, 1.3, 40).translate(0, 0.65, 0), new THREE.CylinderGeometry(3.05, 3.25, 0.18, 40).translate(0, 1.39, 0), new THREE.CylinderGeometry(2.38, 2.16, 0.5, 40).translate(0, 21.3, 0)];
  for (let i = 0; i < 20; i++) blocks.push(new THREE.BoxGeometry(0.2, 0.42, 0.3).translate(0, 21.1, 2.2).rotateY(i * Math.PI / 10));
  lh.add(new THREE.Mesh(mergeGeometries(blocks.map((g) => g.index ? g.toNonIndexed() : g)), dressed));
  const iron = [], openings = [];
  for (let i=0;i<16;i++) {
    const a = i*Math.PI/8;
    iron.push(new THREE.CylinderGeometry(0.032,0.032,1,5).translate(2.27,23,0).rotateY(a));
    if (i%2===0) iron.push(new THREE.CylinderGeometry(0.06,0.06,2.3,6).translate(1.52,23.6,0).rotateY(a));
  }
  for (const y of [22.96,23.5]) iron.push(new THREE.TorusGeometry(2.27,0.038,5,32).rotateX(Math.PI/2).translate(0,y,0));
  for (let i=0;i<6;i++) {
    const y=1.6+i*3.4;
    openings.push(new THREE.BoxGeometry(i ? 0.53 : 1.38,i ? 1.05 : 2.8,0.26)
      .translate(0,y,3-y*0.041).rotateY(Math.PI+i*1.5));
  }
  lh.add(new THREE.Mesh(mergeGeometries([...iron,...openings]),new THREE.MeshStandardMaterial({color:0x333737,roughness:0.58})));
  lh.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
  scene.add(lh);
  world.addObstacle({ x: lx, z: lz, r: 3.2 });
  const beam = new THREE.Mesh(new THREE.ConeGeometry(6, 220, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff0c0, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  beam.geometry.translate(0, -110, 0).rotateZ(Math.PI / 2);
  const beamPivot = new THREE.Group(); beamPivot.position.set(lx, ly + 23.1, lz); beamPivot.add(beam);
  scene.add(beamPivot);
  (world.flares = world.flares || []).push({ pos: new THREE.Vector3(lx, ly - 0.5 + 23.6, lz), col: new THREE.Color(1.0, 0.95, 0.8), size: 1.4, gain: 3, tol: 2.2 });
  world.nightMats.push((night, dt) => { lampMat.emissiveIntensity = 0.3 + night * 8; beam.material.opacity = night * 0.08; beamPivot.rotation.y += dt * 0.9; });

  // sailing boats offshore
  const boatMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.5 });
  // Rounded stern, tapered bow, flared gunwales and a raised foredeck.
  const hullGeo = new THREE.SphereGeometry(1,24,16);
  const hp = hullGeo.attributes.position;
  for (let i=0;i<hp.count;i++) {
    const x=hp.getX(i), y=hp.getY(i), z=hp.getZ(i);
    hp.setXYZ(i,x*(1.1-0.55*z)*(1+0.42*y),Math.min(0.35,y*1.1)+0.29*z*z,4.1*z);
  }
  hullGeo.computeVertexNormals();
  const cabinGeo = new THREE.BoxGeometry(1.35,0.54,2.6).translate(0,0.58,-0.52);
  const windows = new THREE.BoxGeometry(1.39,0.21,1.94).translate(0,0.66,-0.46);
  const marine = new THREE.MeshStandardMaterial({color:0x233749,roughness:0.3});
  const sailCols = [0xf8f3e4, 0xd9653b, 0xf8f3e4, 0xe7c35a, 0xf8f3e4];
  world.boats = [];
  for (let i = 0; i < 9; i++) {
    const x = -1400 + r() * 2800, z = Math.max(555,coastZ(x) + 140 + r() * 900);
    const b = new THREE.Group();
    b.add(new THREE.Mesh(hullGeo,boatMat),new THREE.Mesh(cabinGeo,boatMat),new THREE.Mesh(windows,marine));
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 9), boatMat); mast.position.set(0, 4.6, 0.6); b.add(mast);
    const cloth = [];
    for (const side of [-1,1]) {
      const sail = new THREE.PlaneGeometry(1,1,8,8), p = sail.attributes.position;
      for (let k=0;k<p.count;k++) {
        const u=p.getX(k)+0.5, v=p.getY(k)+0.5;
        p.setXYZ(k,0.58*Math.sin(Math.PI*u)*(1-v),1+v*(side<0?7.8:6.4)+0.22*u,
          0.6+side*(0.09+3.35*u)*(1-v));
      }
      sail.computeVertexNormals();
      cloth.push(sail);
    }
    const sg = mergeGeometries(cloth);
    const sail = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: sailCols[i % 5], side: THREE.DoubleSide, roughness: 0.8 })); b.add(sail);
    b.position.set(x, 0.25, z); b.rotation.y = r() * Math.PI * 2;
    b.traverse((o) => { o.castShadow = true; });
    scene.add(b);
    world.boats.push({ b, x, z, ph: r() * 6, sp: 0.6 + r() * 1.2 });
  }
  world.nightMats.push((n, dt) => {
    const t = performance.now() * 0.001;
    for (const o of world.boats) {
      o.b.position.y = 0.2 + Math.sin(t * 1.1 + o.ph) * 0.12;
      o.b.rotation.z = Math.sin(t * 0.9 + o.ph) * 0.05;
      o.b.rotation.x = 0.026*Math.sin(t*0.76+o.ph);
      // Offshore circuit keeps boats clear of the cape during long drives.
      const a = o.ph + t*o.sp/110;
      o.b.position.x = o.x + 110*Math.cos(a);
      o.b.position.z = o.z + 40*Math.sin(a);
      o.b.rotation.y = Math.atan2(-110*Math.sin(a),40*Math.cos(a));
    }
  });

  // beach café with striped parasols on the nearest beach to Port-Bleu
  let bx = null;
  for (let x = port.x - 400; x < port.x + 600; x += 10) {
    const z = coastZ(x) - 6;
    const h = world.heightRaw(x, z);
    if (h > 0.4 && h < 3 && world.roadQuery(x, z).d > 10) { bx = x; break; }
  }
  if (bx !== null) {
    const stripe = canvasTex(256, 32, (x, w, h) => { for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#f3ede0' : ['#c8553d', '#2f5d8a', '#e0a43a'][Math.floor(i / 2) % 3]; x.fillRect((i * w) / 8, 0, w / 8, h); } });
    const st = new THREE.CanvasTexture(stripe); st.colorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.MeshStandardMaterial({ map: st, side: THREE.DoubleSide, roughness: 0.8 });
    for (let i = 0; i < 10; i++) {
      const x = bx + (r() - 0.5) * 50, z = coastZ(x) - 4 - r() * 12;
      const y = world.heightRaw(x, z);
      if (y < 0.3) continue;
      const g = new THREE.Group(); g.position.set(x, y, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4), new THREE.MeshStandardMaterial({ color: 0xdddddd }));
      pole.position.y = 1.2; g.add(pole);
      const can = new THREE.Mesh(new THREE.ConeGeometry(1.3, 0.5, 8, 1, true), pm); can.position.y = 2.35; g.add(can);
      const towel = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.7), new THREE.MeshStandardMaterial({ color: [0xe0a43a, 0x5b8e7d, 0xc8553d][i % 3] }));
      towel.rotation.x = -Math.PI / 2; towel.position.set(0.9, 0.03, 0.4); towel.rotation.z = r(); g.add(towel);
      g.traverse((o) => { o.castShadow = true; });
      scene.add(g);
      world.addObstacle({ x, z, r: 0.1 });
    }
  }
}
