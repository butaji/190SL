// The dashboard, measured from photographs with the radio's known width as the
// ruler: a painted steel panel under one padded roll that rises over the two
// large dials and falls away to the right of them. Units are metres in the
// cabin frame: x to the car's left, z towards the engine, so the panel is
// seen from -z.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { canvasTex, lerp, smooth } from './util.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const DIALS = { rpm: [0.386, 0.905], speed: [0.248, 0.905], water: [0.424, 0.795], oil: [0.359, 0.795], fuel: [0.229, 0.795], clock: [-0.183, 0.794] };
const STRIP = 0.7;                                   // height of the chrome line along the panel
const drop = (x) => 0.032 * smooth(0.5, 0.69, Math.abs(x)); // the ends dip with the scuttle
const wrap = (x) => 0.055 * smooth(0.6, 0.72, Math.abs(x)); // and curve back to the doors
// the panel behind the dials stands a little proud of the rest
const face = (x) => 0.198 - 0.022 * smooth(0.135, 0.18, x) * (1 - smooth(0.48, 0.525, x)) - wrap(x);

function grid(rows) {
  const n = rows[0].length, pos = [], idx = [];
  for (const row of rows) for (const p of row) pos.push(p.x, p.y, p.z);
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + n;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function dialGlass() {
  const t = new THREE.CanvasTexture(canvasTex(512, 116, (x, w, h) => {
    x.fillStyle = '#0a0b0c'; x.fillRect(0, 0, w, h);
    x.fillStyle = '#17191a'; x.fillRect(0, h * 0.56, w, h * 0.44);
    x.fillStyle = '#cfc8b4'; x.font = '500 25px Arial'; x.textAlign = 'center';
    ['52', '60', '70', '80', '100', '120', '160'].forEach((s, i) => x.fillText(s, 44 + i * 70, 32));
    for (let i = 0; i < 55; i++) x.fillRect(28 + i * 8.4, 42, 2, i % 5 ? 8 : 16);
    x.fillStyle = 'rgba(207,200,180,.5)'; x.fillRect(24, 78, w - 48, 2);
    x.fillStyle = '#d8402c'; x.fillRect(232, 8, 4, h - 20);
  }));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function ribbed() {
  const t = new THREE.CanvasTexture(canvasTex(4, 32, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#70757a'); g.addColorStop(0.35, '#ffffff'); g.addColorStop(0.7, '#c9cdd1'); g.addColorStop(1, '#5f6469');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  }));
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1, 15); t.anisotropy = 4; return t;
}

// The chrome ashtray let into the roll: a barrel outline, a broad bevel, and a
// flat front that carries the rolling lid.
function ashtray(rings) {
  const rows = [], N = 64;
  for (const [sx, sy, z] of rings) {
    const row = [];
    for (let i = 0; i <= N; i++) {
      const a = i / N * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), u = Math.sign(c) * Math.abs(c) ** 0.24;
      row.push(V(u * 0.067 * sx, Math.sign(s) * Math.abs(s) ** 0.24 * 0.026 * (1 - 0.3 * u * u) * sy, z));
    }
    rows.push(row);
  }
  return grid(rows);
}

export function buildDash(car, { add, b, m, sweep, circle, rrect, roundPoly, gaugeTexture }) {
  // ---- the lower edge of the roll and its crest, point for point
  const lower = roundPoly([[0.7, 0.86], [0.49, 0.86], [0.458, 0.976], [0.176, 0.976], [0.146, 0.86], [-0.7, 0.86]], 0.05, false);
  const crest = roundPoly([[0.7, 0.914], [0.54, 0.914], [0.492, 1.004], [0.144, 1.004], [0.092, 0.914], [-0.7, 0.914]], 0.06, false);
  const P = [], Q = [];
  for (let i = 0; i < lower.length; i++) {
    const k = i ? Math.max(1, Math.ceil(Math.hypot(lower[i][0] - lower[i - 1][0], lower[i][1] - lower[i - 1][1]) / 0.025)) : 1;
    for (let j = i ? 1 : 0; j <= (i ? k : 0); j++) for (const [L, O] of [[lower, P], [crest, Q]]) {
      const a = L[Math.max(0, i - 1)], c = L[i], x = lerp(a[0], c[0], j / k);
      O.push([x, lerp(a[1], c[1], j / k) - drop(x)]);
    }
  }
  const roll = [[0, 0.026], [0, 0.004], [0.06, -0.012], [0.2, -0.024], [0.42, -0.032], [0.64, -0.029], [0.84, -0.015], [1, 0.012]];
  const rows = roll.map(([t, z]) => P.map(([x, y], i) => V(lerp(x, Q[i][0], t), lerp(y, Q[i][1], t), 0.18 + z - wrap(x))));
  for (const k of [0.2, 0.45, 0.72, 1]) rows.push(Q.map(([x, y]) => {
    const u = Math.min(1, Math.abs(x) / 0.665), back = 0.95 - 0.07 * u * u;
    return V(x, lerp(y, back, k) + 0.006 * Math.sin(Math.PI * k), lerp(0.192, 0.33 - 0.05 * u * u, k) - wrap(x));
  }));
  add(grid(rows.reverse()), m.leather, b);
  // ---- the painted panel, with a lip turned under below the chrome line
  const N = 110, X = Array.from({ length: N + 1 }, (_, i) => lerp(0.715, -0.715, i / N));
  const under = (x) => { for (let i = 1; i < P.length; i++) if (P[i][0] <= x) return lerp(P[i - 1][1], P[i][1], (P[i - 1][0] - x) / Math.max(1e-6, P[i - 1][0] - P[i][0])); return P[P.length - 1][1]; };
  // the pressing rounds back under the roll, and a crease runs along its foot
  add(grid([[1, 0.02], [0.93, 0.0105], [0.85, 0.005], [0.72, 0.0014], [0.55, 0], [0.3, 0.0004], [0.225, 0.0016], [0.205, 0.004], [0.185, 0.0046], [0.1, 0.0036], [0, 0.0036], [-0.07, 0.006], [-0.12, 0.014], [-0.11, 0.08]].map(([t, z]) =>
    X.map((x) => V(x, lerp(STRIP - drop(x) * 0.5, under(x) + 0.014, t), face(x) + z)))), m.paintPlain, b, false);
  const line = X.filter((x) => Math.abs(x) < 0.69).map((x) => V(x, STRIP - drop(x) * 0.5, face(x) - 0.002));
  add(sweep(line, circle(0.0046, 12)), m.chrome, b, false);

  const at = (o, x, y, z = 0) => { o.position.set(x, y, face(x) - z); return o; };
  const disc = (r, r2, h, mat, x, y, z) => { const o = at(add(new THREE.CylinderGeometry(r, r2, h, 24), mat, b, false), x, y, z); o.rotation.x = -Math.PI / 2; return o; };
  // knobs are domes of dark brown plastic, each held in a flared chrome cup
  const brown = new THREE.MeshPhysicalMaterial({ color: 0x573524, roughness: 0.36, clearcoat: 0.6, clearcoatRoughness: 0.14 });
  const lathe = (pts, mat, x, y, z) => { const o = at(add(new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), 28), mat, b, false), x, y, z); o.rotation.x = -Math.PI / 2; return o; };
  const knob = (x, y, r, h) => {
    lathe([[r * 1.25, 0], [r * 1.2, 0.003], [r * 0.85, 0.005], [r * 0.5, 0.0065], [r * 0.44, h * 0.45], [r * 0.52, h * 0.66], [r * 0.86, h * 0.86], [r, h * 0.97], [r * 1.01, h], [r * 0.93, h + 0.0006]], m.chrome, x, y, 0);
    lathe([[r * 0.94, h - 0.0004], [r * 0.86, h + 0.0017], [r * 0.62, h + 0.0034], [r * 0.32, h + 0.0043], [0, h + 0.0046]], brown, x, y, 0);
  };
  const pull = (x, y, r = 0.0122) => knob(x, y, r, 0.026);
  // ---- instruments
  car.needles = {}; car.gaugeFaces = [];
  const pointer = new THREE.MeshStandardMaterial({ color: 0xd8d0b8, roughness: 0.4 });
  // needle hubs are turned aluminium: the light stands on them in bright wedges
  const turned = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.35, roughness: 0.42, map: (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), g = x.createConicGradient(0.5, 64, 64);
    for (let i = 0; i <= 24; i++) { const v = Math.round(120 + 95 * Math.pow(0.5 + 0.5 * Math.cos(i / 24 * Math.PI * 4), 2) + 14 * Math.sin(i * 2.4) * (i % 24 ? 1 : 0)); g.addColorStop(i / 24, `rgb(${v},${v},${v})`); }
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    for (let r = 3; r < 64; r += 3) { x.strokeStyle = r % 2 ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.12)'; x.beginPath(); x.arc(64, 64, r, 0, 7); x.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t; })() });
  const gauge = (kind, r) => {
    const g = new THREE.Group(); at(g, ...DIALS[kind], 0.002); b.add(g);
    add(new THREE.CylinderGeometry(r * 1.11, r * 1.11, 0.012, 48, 1, true), m.chrome, g, false).rotation.x = Math.PI / 2;
    const ring = add(new THREE.TorusGeometry(r * 1.04, r * 0.075, 10, 56), m.chrome, g, false); ring.position.z = -0.005;
    const plate = add(new THREE.CircleGeometry(r, 48), new THREE.MeshStandardMaterial({ map: gaugeTexture(kind), color: new THREE.Color(3.1, 3.1, 2.95), roughness: 0.35, emissive: 0xffe0a0, emissiveIntensity: 0 }), g, false);
    plate.rotation.y = Math.PI; plate.position.z = -0.002;
    const needle = new THREE.Group(); needle.position.z = -0.005; g.add(needle);
    if (kind === 'clock') {
      const hh = new THREE.Group(), mh = new THREE.Group(); needle.add(hh, mh);
      add(new THREE.BoxGeometry(r * 0.09, r * 0.5, 0.0012), pointer, hh, false).position.y = r * 0.2;
      add(new THREE.BoxGeometry(r * 0.06, r * 0.75, 0.0012), pointer, mh, false).position.set(0, r * 0.32, -0.001);
      car.clockHands = [hh, mh];
    } else {
      const bar = new THREE.CylinderGeometry(r * 0.02, r * 0.034, r * 0.8, 4, 1); bar.scale(1, 1, 0.5);
      add(bar, pointer, needle, false).position.y = r * 0.42;
    }
    const cap = add(new THREE.CylinderGeometry(r * 0.13, r * 0.15, 0.003, 28), turned, needle, false); cap.rotation.x = -Math.PI / 2; cap.position.z = -0.0015;
    plate.material.emissiveMap = plate.material.map; // only the figures light up
    car.needles[kind] = needle; car.gaugeFaces.push(plate.material);
  };
  gauge('rpm', 0.0525); gauge('speed', 0.0525);
  for (const k of ['water', 'oil', 'fuel']) gauge(k, 0.0238);
  gauge('clock', 0.0245);
  // charge lamp in its chrome cup, two cross-head screws, two tell-tales
  disc(0.0085, 0.0095, 0.007, m.chrome, 0.317, 0.954, 0.003);
  const lamp = add(new THREE.SphereGeometry(0.0052, 12, 8), new THREE.MeshStandardMaterial({ color: 0x8a1a10, emissive: 0xff2010, emissiveIntensity: 0 }), b, false);
  at(lamp, 0.317, 0.954, 0.006); car.chargeLamp = lamp.material;
  for (const s of [-1, 1]) { disc(0.0042, 0.0052, 0.003, m.chrome, 0.317 + s * 0.034, 0.965, 0.001); disc(0.006, 0.007, 0.004, m.chrome, 0.317 + s * 0.015, 0.826, 0.002); disc(0.0042, 0.0042, 0.002, s < 0 ? m.tail : m.amber, 0.317 + s * 0.015, 0.826, 0.0045); }
  disc(0.0055, 0.0065, 0.004, m.chrome, 0.317, 0.902, 0.002); disc(0.0036, 0.0036, 0.002, m.black, 0.317, 0.902, 0.0045);
  // ---- radio: ribbed chrome fascia, black glass, five black keys, two knobs
  const RY = 0.804, bakelite = brown;
  at(add(new RoundedBoxGeometry(0.184, 0.056, 0.012, 3, 0.005), m.chrome, b, false), 0, RY, 0.002);
  const ribs = at(add(new THREE.PlaneGeometry(0.173, 0.046), new THREE.MeshStandardMaterial({ map: ribbed(), color: 0xe4e6e8, metalness: 0.35, roughness: 0.3 }), b, false), 0, RY, 0.0085); ribs.rotation.y = Math.PI;
  at(add(new RoundedBoxGeometry(0.106, 0.026, 0.006, 2, 0.002), m.chrome, b, false), 0, RY + 0.0085, 0.008);
  const glass = at(add(new THREE.PlaneGeometry(0.1, 0.0215), new THREE.MeshStandardMaterial({ map: dialGlass(), roughness: 0.18, emissive: 0xffc070, emissiveIntensity: 0 }), b, false), 0, RY + 0.0085, 0.0113); glass.rotation.y = Math.PI;
  glass.material.emissiveMap = glass.material.map;
  car.radioDial = glass.material;
  for (let i = -2; i <= 2; i++) at(add(new RoundedBoxGeometry(0.0185, 0.015, 0.012, 2, 0.0025), bakelite, b, false), i * 0.0197, RY - 0.0135, 0.012);
  for (const s of [-1, 1]) knob(s * 0.0745, RY + 0.003, 0.0126, 0.03);
  // ---- pull knobs, ignition lock and heater slide just above the chrome line
  const LOW = STRIP + 0.016, satin = new THREE.MeshStandardMaterial({ color: 0xd6d6d2, metalness: 0.45, roughness: 0.34 });
  for (const x of [0.195, 0.088, -0.087]) pull(x, LOW);
  disc(0.012, 0.014, 0.012, m.chrome, 0.138, LOW, 0.006); disc(0.0085, 0.0085, 0.002, satin, 0.138, LOW, 0.0125);
  // the key, its ring, and a leather fob hanging from it
  { const key = at(add(new RoundedBoxGeometry(0.0022, 0.0125, 0.017, 3, 0.001), satin, b, false), 0.138, LOW, 0.022); key.rotation.z = 0.35;
    const ring = at(add(new THREE.TorusGeometry(0.0105, 0.0008, 8, 36), m.chrome, b, false), 0.139, LOW - 0.0135, 0.027); ring.rotation.set(0.12, 0.5, 0);
    const fob = at(add(new RoundedBoxGeometry(0.013, 0.044, 0.003, 3, 0.0014), m.leatherDark, b, false), 0.14, LOW - 0.045, 0.027); fob.rotation.set(0, 0.35, 0.05); }
  const slide = (x, y, w) => {
    at(add(new RoundedBoxGeometry(w, 0.019, 0.012, 3, 0.005), m.chrome, b, false), x, y, 0.004);
    for (const s of [-1, 1]) at(add(new RoundedBoxGeometry(w * 0.86, 0.0045, 0.004, 1, 0.001), m.black, b, false), x, y + s * 0.0042, 0.0095);
    const o = at(add(new RoundedBoxGeometry(0.006, 0.03, 0.006, 2, 0.002), m.chrome, b, false), x + w * 0.3, y - 0.004, 0.014); o.rotation.z = 0.12;
  };
  slide(0, LOW, 0.092);
  for (const s of [-1, 1]) { slide(s * 0.575, 0.752, 0.088); pull(s * 0.555, 0.714, 0.009); }
  // ---- glovebox: the lid runs from the roll down through the chrome line
  const lid = roundPoly([[-0.118, STRIP - 0.012], [-0.118, 0.85], [-0.512, 0.85], [-0.512, STRIP - 0.012]], 0.016, false);
  const seam = [];
  for (let i = 1; i < lid.length; i++) for (let k = 0; k < 8; k++) { const x = lerp(lid[i - 1][0], lid[i][0], k / 8); seam.push(V(x, lerp(lid[i - 1][1], lid[i][1], k / 8), face(x) - 0.0008)); }
  add(sweep(seam, circle(0.0015, 6), false, true), m.black, b, false);
  const pullLip = new THREE.SphereGeometry(1, 36, 18), q = pullLip.attributes.position;
  for (let i = 0; i < q.count; i++) q.setXYZ(i, q.getX(i) * 0.049, q.getY(i) * (q.getY(i) < 0 ? 0.0035 : 0.013) - 0.004 * q.getX(i) ** 2, q.getZ(i) * 0.017);
  pullLip.computeVertexNormals();
  at(add(pullLip, m.chrome, b, false), -0.306, 0.818, 0);
  disc(0.0115, 0.0135, 0.007, m.chrome, -0.306, 0.788, 0.003); disc(0.0088, 0.0088, 0.002, satin, -0.306, 0.788, 0.007);
  disc(0.0026, 0.0026, 0.0006, m.black, -0.306, 0.7905, 0.0084);
  at(add(new THREE.BoxGeometry(0.0022, 0.0085, 0.002), m.black, b, false), -0.306, 0.788, 0.008);
  // ---- on the roll: ashtray with its rolling lid, and the small padded block
  // three separate bands, so that the edges between them stay sharp
  for (const band of [[[1, 1, 0.17], [1, 1, 0.146]], [[1, 1, 0.146], [0.93, 0.8, 0.137], [0.84, 0.56, 0.131]], [[0.84, 0.56, 0.131], [0.78, 0.4, 0.1275], [0, 0, 0.126]]]) add(ashtray(band), m.chrome, b, false).position.y = 0.886;
  const lidRoll = add(new THREE.CylinderGeometry(0.0125, 0.0125, 0.044, 24), m.chrome, b, false); lidRoll.rotation.z = Math.PI / 2; lidRoll.position.set(0, 0.888, 0.129);
  add(new RoundedBoxGeometry(0.026, 0.014, 0.004, 1, 0.001), m.chrome, b, false).position.set(0, 0.871, 0.124);
  add(new RoundedBoxGeometry(0.029, 0.009, 0.008, 2, 0.003), m.black, b, false).position.set(0, 0.863, 0.124);
  add(new RoundedBoxGeometry(0.108, 0.01, 0.034, 3, 0.004), m.chrome, b, false).position.set(-0.115, 0.938, 0.232);
  add(new RoundedBoxGeometry(0.104, 0.016, 0.032, 4, 0.007), m.leather, b, false).position.set(-0.115, 0.95, 0.232);
}

// Ivory rim, two drooping spokes edged with chrome, a chrome dish round the
// horn cap, and a full horn ring with finger grips.
export function buildWheel({ add, m, sweep, circle }, sws, star) {
  const R = 0.208;
  add(new THREE.TorusGeometry(R, 0.0115, 14, 72), m.ivory, sws);
  for (const a of [-0.25, Math.PI + 0.25]) {
    const c = Math.cos(a), s = Math.sin(a), rows = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10, r = lerp(0.035, R - 0.004, t), w = lerp(0.026, 0.0155, smooth(0, 0.75, t)) , d = lerp(0.012, 0.0085, t), z = lerp(-0.012, 0, smooth(0, 1, t));
      rows.push(Array.from({ length: 19 }, (_, k) => { const q = -k / 18 * Math.PI * 2, u = Math.cos(q) * w, v = Math.sin(q) * d; return V(c * r - s * u, s * r + c * u, z + v); }));
    }
    add(grid(rows), m.ivory, sws, false);
    // chrome mouldings either side, running together to a point at the horn ring
    for (const e of [-1, 1]) {
      const line = (t, side, z) => { const r = lerp(0.046, 0.137, t), w = lerp(0.0225, 0.0016, t) * e + side * e; return V(c * r - s * w, s * r + c * w, z); };
      const T = Array.from({ length: 12 }, (_, i) => i / 11);
      add(sweep(T.map((t) => line(t, 0, lerp(-0.0215, -0.0205, t))), circle(0.0023, 10)), m.chrome, sws, false);
      const rows2 = [0, 1].map((k) => T.map((t) => line(t, 0.0021 + 0.0025 * k, lerp(-0.0215, -0.0205, t) * (1 - k) - 0.006 * k)));
      add(grid(rows2), m.chrome, sws, false);
    }
    { const T = Array.from({ length: 12 }, (_, i) => i / 11), at2 = (t, e) => { const r = lerp(0.046, 0.137, t), w = lerp(0.0225, 0.0016, t) * e; return V(c * r - s * w, s * r + c * w, -0.0196); };
      add(grid([T.map((t) => at2(t, 1)), T.map((t) => at2(t, -1))]), m.ivory, sws, false); }
    const band = add(new THREE.CylinderGeometry(0.0165, 0.0165, 0.004, 20), m.chrome, sws, false); band.scale.z = 0.6; band.rotation.z = a - Math.PI / 2; band.position.set(c * (R - 0.022), s * (R - 0.022), -0.001);
  }
  // finger grips: small separate notches every eight degrees, smooth in between
  const ring = Array.from({ length: 45 * 8 }, (_, i) => { const o = [-0.5, -0.24, -0.13, -0.06, 0, 0.06, 0.13, 0.24][i % 8], a = ((i / 8 | 0) + o) / 45 * Math.PI * 2, clear = smooth(0.12, 0.3, Math.min(Math.abs(Math.sin((a + 0.25) / 2)), Math.abs(Math.cos((a - 0.25) / 2))) * 2);
    const r = 0.139 - 0.0011 * Math.exp(-((o / 0.09) ** 2)) * clear; return V(Math.cos(a) * r, Math.sin(a) * r, -0.021); });
  add(sweep(ring, circle(0.0029, 8), true, true), m.chrome, sws, false);
  const dish = new THREE.LatheGeometry([[0.03, -0.012], [0.05, -0.004], [0.0535, 0.008], [0.052, 0.018], [0.045, 0.026], [0.0375, 0.029], [0.036, 0.027]].map(([x, y]) => new THREE.Vector2(x, y)), 48);
  add(dish, m.chrome, sws, false).rotation.x = -Math.PI / 2;
  const cap = new THREE.LatheGeometry([[0.0365, 0.026], [0.034, 0.03], [0.025, 0.0328], [0.012, 0.034], [0, 0.0343]].map(([x, y]) => new THREE.Vector2(x, y)), 44);
  add(cap, m.ivory, sws, false).rotation.x = -Math.PI / 2;
  const o = add(new THREE.TorusGeometry(0.0205, 0.0007, 6, 44), m.darkChrome, sws, false); o.position.z = -0.0333;
  const st = add(star, m.darkChrome, sws, false); st.position.z = -0.0338; st.rotation.y = Math.PI;
}
