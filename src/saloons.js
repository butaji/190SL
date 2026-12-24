// Other people's cars: three period body shapes, each lofted once and shared.
// A shell is a stack of outlines seen from above (sides, then the bonnet and
// boot closing over the middle); the cabin is a second, narrower stack whose
// faces are split into glass and paint. Car space: +Z forward, wheels at y = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { table, smooth, lerp, canvasTex } from './util.js';

const standard = (o) => new THREE.MeshStandardMaterial(o);
// fluted glass over a silvered bowl, with the dark cup of the bulb in the middle
const lensTexture = () => { const t = new THREE.CanvasTexture(canvasTex(128, 128, (x) => {
  const g = x.createRadialGradient(64, 58, 4, 64, 64, 64);
  g.addColorStop(0, '#fbf8ee'); g.addColorStop(0.16, '#8f9392'); g.addColorStop(0.34, '#d5d8d4'); g.addColorStop(0.75, '#a9adab'); g.addColorStop(1, '#4d5050');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 128; i += 6) { x.fillStyle = 'rgba(30,34,36,.30)'; x.fillRect(i, 0, 1.6, 128); x.fillStyle = 'rgba(255,255,255,.30)'; x.fillRect(i + 2.6, 0, 1.6, 128); }
  x.fillStyle = 'rgba(40,44,46,.35)'; for (const y of [38, 66, 92]) x.fillRect(0, y, 128, 1.6);
})); t.colorSpace = THREE.SRGBColorSpace; return t; };
export const lamp = standard({ map: lensTexture(), roughness: 0.08, metalness: 0.35, emissive: 0xffdd97 });
export const tail = standard({ color: 0xaf1914, roughness: 0.3, emissive: 0xee2108 });
const chrome = standard({ color: 0xd0d2d4, metalness: 0.95, roughness: 0.16 });
const rubber = standard({ color: 0x262422, roughness: 0.92 });
const dark = standard({ color: 0x0b0b0b, roughness: 0.95, side: THREE.DoubleSide });
const wheel = standard({ vertexColors: true, roughness: 0.62, side: THREE.DoubleSide });
// window glass, set in a black rubber seal that follows the edge of every pane
const glass = standard({ color: 0x141c1e, roughness: 0.05, metalness: 0.2, side: THREE.DoubleSide, transparent: true, opacity: 0.7 });
glass.onBeforeCompile = (sh) => {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float edge; varying float vEdge;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge = edge;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vEdge;')
    .replace('#include <color_fragment>', `#include <color_fragment>
      float seal = smoothstep(0.66, 0.70, vEdge);
      diffuseColor = mix(diffuseColor, vec4(0.012, 0.012, 0.012, 1.0), seal);`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.75, seal);');
};
const seat = standard({ color: 0x4a3426, roughness: 0.7 });
const figure = standard({ color: 0x3a3a40, roughness: 0.9 });
const skinTone = standard({ color: 0xa8795a, roughness: 0.7 });
// black plates with raised white figures, as French cars wore them
const plateTexture = (draw) => { const t = new THREE.CanvasTexture(canvasTex(256, 56, draw)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
const plateMat = (number) => standard({ roughness: 0.45, map: plateTexture( (x, w, h) => {
  x.fillStyle = '#101010'; x.fillRect(0, 0, w, h); x.strokeStyle = '#b9b9b4'; x.lineWidth = 3; x.strokeRect(4, 4, w - 8, h - 8);
  x.fillStyle = '#e4e2d8'; x.font = 'bold 40px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(number, w / 2, h / 2 + 2);
}) });
// Alpes-Maritimes, its neighbours, and a visitor from Paris
const NUMBERS = ['417 BR 06', '88 CF 06', '729 AZ 83', '203 DK 06', '561 BD 13', '34 EH 06', '906 AN 83', '1187 GM 75'], plates = [];
let made = 0;

// half length, half width, axles, sill and top line [z, y], cabin
const KINDS = {
  berline: { L: 2.0, W: 0.76, f: 1.20, r: -1.12, sq: 3.6, wheel: 0.305,
    top: [[-2, 0.66], [-1.75, 0.84], [-1.1, 0.95], [0.6, 0.95], [1.3, 0.90], [1.75, 0.80], [2, 0.62]],
    cab: { z0: -1.36, z1: 0.74, w: 0.675, rf: 0.36, rr: 0.40, h: 1.47, tum: 0.11, sq: 4.6 } },
  fastback: { L: 2.35, W: 0.88, f: 1.52, r: -1.45, sq: 3.0, wheel: 0.335, skirt: true,
    top: [[-2.35, 0.60], [-1.9, 0.80], [-1.2, 0.93], [0.6, 0.92], [1.4, 0.82], [2.0, 0.66], [2.35, 0.46]],
    cab: { z0: -1.70, z1: 0.92, w: 0.76, rf: 0.62, rr: 0.98, h: 1.44, tum: 0.17, sq: 3.6 } },
  van: { L: 2.05, W: 0.80, f: 1.28, r: -1.20, sq: 5.0, wheel: 0.315,
    top: [[-2.05, 0.92], [-1.8, 0.98], [0.5, 0.98], [1.2, 0.92], [1.7, 0.84], [2.05, 0.62]],
    cab: { z0: -2.0, z1: 0.80, w: 0.76, rf: 0.36, rr: 0.03, h: 1.80, tum: 0.05, sq: 7, blind: -0.05 } },
};

function outline(n, sq) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i + 0.5) / n * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    return [Math.sign(s) * Math.abs(s) ** (2 / sq), Math.sign(c) * Math.abs(c) ** (2 / sq)];
  });
}
// rows of closed loops -> one geometry per class given by pick(row, column)
function skin(rows, pick) {
  const n = rows[0].length, pos = rows.flat(2), idx = {};
  for (let j = 0; j < rows.length - 1; j++) for (let i = 0; i < n; i++) {
    const a = j * n + i, b = j * n + (i + 1) % n;
    (idx[pick(j, i)] ||= []).push(a, b, a + n, b, b + n, a + n);
  }
  const whole = new THREE.BufferGeometry();
  whole.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  whole.setIndex(Object.values(idx).flat()); whole.computeVertexNormals();
  return Object.fromEntries(Object.entries(idx).map(([k, list]) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', whole.attributes.position); g.setAttribute('normal', whole.attributes.normal);
    g.setIndex(list); return [k, g.toNonIndexed()];
  }));
}
const plain = (g, x = 0, y = 0, z = 0) => { const h = g.index ? g.toNonIndexed() : g; h.deleteAttribute('uv'); return h.translate(x, y, z); };

function build(k) {
  const top = table(k.top), out = { paint: [], glass: [], chrome: [], rubber: [], dark: [], lamp: [], tail: [], seat: [], figure: [], skinTone: [], plate: [] };
  const loop = outline(64, k.sq), rows = [], sill = 0.235;
  // the front wings stand proud of the bonnet and carry the lamps
  const wing = (u, z) => 0.055 * Math.exp(-(((Math.abs(u) - 0.80) / 0.17) ** 2)) * smooth(0.5, 1.2, z) * (1 - smooth(k.L - 0.25, k.L, z) * 0.6);
  for (let j = 0; j <= 11; j++) {
    const v = j / 11, bulge = 1 - 0.075 * (1 - v) ** 2.2 - 0.05 * smooth(0.62, 1, v) ** 2;
    rows.push(loop.map(([x, z]) => {
      const Z = z * k.L * (1 - 0.035 * (1 - v) ** 2 - 0.03 * smooth(0.6, 1, v) ** 2), t = top(Z);
      const waist = 0.012 * Math.exp(-(((v - 0.70) / 0.05) ** 2));
      return [x * (k.W * bulge + waist), lerp(sill, t - 0.05, v), Z];
    }));
  }
  const rim = rows.at(-1);
  for (let j = 1; j <= 8; j++) {
    const s = Math.cos(j / 8 * Math.PI / 2);
    rows.push(loop.map(([x, z], i) => {
      const [X, , Z] = rim[i], u = x * s, zz = Z * (1 - 0.02 * (1 - s));
      return [X * s, top(Z) - 0.05 + 0.05 * Math.sqrt(1 - s ** 4) + 0.035 * (1 - u * u) * (1 - s * s) + wing(u, Z), zz];
    }));
  }
  out.paint.push(skin(rows, () => 'a').a);
  // cabin
  const c = k.cab, cl = outline(72, c.sq), cr = [], belt = 0.90, mid = (c.z0 + c.z1) / 2, half = (c.z1 - c.z0) / 2;
  for (let j = 0; j <= 10; j++) {
    const v = j / 10, ease = v ** 1.15;
    const zf = c.z1 - c.rf * ease, zr = c.z0 + c.rr * ease, m = (zf + zr) / 2, h = (zf - zr) / 2;
    cr.push(cl.map(([x, z]) => [x * (c.w - c.tum * v ** 1.4), lerp(belt, c.h - 0.10, v), m + z * h]));
  }
  const edge = cr.at(-1), centre = edge.reduce((a, p) => a + p[2], 0) / edge.length;
  for (let j = 1; j <= 7; j++) {
    const a = j / 7 * Math.PI / 2, s = Math.cos(a);
    cr.push(edge.map(([x, y, z]) => [x * s, y + 0.10 * Math.sin(a) ** 0.8, centre + (z - centre) * s]));
  }
  const cab = skin(cr, (j, i) => {
    const [x, z] = cl[i], corner = Math.abs(x) > 0.80 && Math.abs(z) > 0.80;
    const Z = mid + z * half, side = Math.abs(x) >= 0.9;
    const pillar = side && (Math.abs(Z + 0.18) < 0.05 || (c.blind !== undefined && Z < c.blind));
    if (j < 1 || j > 8 || corner || pillar) return 'paint';
    if (c.blind !== undefined && z < 0 && Math.abs(x) > 0.55) return 'paint';
    return 'glass';
  });
  {
    const key = (p, i) => `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`, on = new Set(), a = cab.paint.attributes.position, g = cab.glass.attributes.position;
    for (let i = 0; i < a.count; i++) on.add(key(a, i));
    cab.glass.setAttribute('edge', new THREE.Float32BufferAttribute(Array.from({ length: g.count }, (_, i) => on.has(key(g, i)) ? 1 : 0), 1));
  }
  out.paint.push(cab.paint); out.glass.push(cab.glass);
  // wheels, arches, brightwork
  const R = k.wheel, track = (z) => k.W - (k.skirt && z < 0 ? 0.30 : 0.165);
  out.dark.push(plain(new THREE.BoxGeometry(k.W * 1.42, 0.28, k.L * 1.42), 0, 0.42, 0));
  { // the floor: without it the sun falls through the open shell onto the road
    // (and a deck half way up, whose shadow covers the gap along the floor's edge)
    const p = []; for (const [ring, f] of [[rows[0], 0.995], [rows[5], 0.985]]) for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length], y = Math.min(a[1], 0.60) + 0.01; p.push(0, y, 0, a[0] * f, y, a[2] * f, b[0] * f, y, b[2] * f); }
    const floor = new THREE.BufferGeometry(); floor.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); floor.computeVertexNormals(); out.dark.push(floor);
  }
  // the wheel wells: a dark half drum over each wheel, closed towards the middle
  const flank = (z) => k.W * 0.915 * Math.max(0, 1 - (Math.abs(z) / (k.L * 0.955)) ** k.sq) ** (1 / k.sq) - 0.012;
  for (const z of k.skirt ? [k.f] : [k.f, k.r]) for (const s of [-1, 1]) {
    const deep = 0.36, x1 = k.W * 0.955, drum = new THREE.CylinderGeometry(R + 0.05, R + 0.05, deep, 20, 1, true, 0, Math.PI).rotateZ(Math.PI / 2);
    drum.translate(s * (x1 - deep / 2), R - 0.03, z); // never past the side of the body, which draws in towards the ends
    { const q = drum.attributes.position; for (let i = 0; i < q.count; i++) q.setX(i, s * Math.min(Math.abs(q.getX(i)), flank(q.getZ(i)))); }
    out.dark.push(plain(drum));
    out.dark.push(plain(new THREE.PlaneGeometry(R * 2 + 0.1, R + 0.10).rotateY(Math.PI / 2), s * (x1 - deep), R + (R + 0.10) / 2 - 0.12, z));
  }
  // tyre, pressed steel disc and its slots turn together, one piece per axle
  const tinted = (g, hex) => { const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.toArray(a, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  for (const z of [k.f, k.r]) for (const s of [-1, 1]) {
    const axle = out[z > 0 ? 'axleF' : 'axleR'] ||= [];
    const tx = track(z), p = [[0.60, -0.076], [0.66, -0.083], [0.80, -0.088], [0.90, -0.084], [0.965, -0.066], [0.992, -0.045], [0.992, -0.021], [0.972, -0.019], [0.972, -0.013], [0.994, -0.011], [0.994, 0.011], [0.972, 0.013], [0.972, 0.019], [0.992, 0.021], [0.992, 0.045], [0.965, 0.066], [0.90, 0.084], [0.80, 0.088], [0.785, 0.0835], [0.77, 0.0875], [0.66, 0.083], [0.60, 0.076]].map(([a, b]) => new THREE.Vector2(a * R, b));
    axle.push(tinted(plain(new THREE.LatheGeometry(p, 32).rotateZ(-Math.PI / 2 * s), s * tx, 0, 0), 0x4c4740));
    const d = [[0.0, 0.080], [0.20, 0.076], [0.24, 0.055], [0.50, 0.040], [0.57, 0.074], [0.62, 0.074]].map(([a, b]) => new THREE.Vector2(a * R, b));
    const disc = new THREE.LatheGeometry(d, 28).rotateZ(-Math.PI / 2 * s); 
    axle.push(tinted(plain(disc, s * tx, 0, 0), 0xb9b09a));
    for (let i = 0; i < 12; i++) { // the slots that cool the drums, each in its own shadow
      const a = i / 12 * Math.PI * 2, slot = new THREE.CircleGeometry(0.028, 10); slot.scale(0.62, 1.25, 1).rotateY(s * Math.PI / 2);
      axle.push(tinted(plain(slot.translate(s * (tx + 0.0475), 0.40 * R, 0).rotateX(a)), 0x0c0b0a));
    }
    const lip = new THREE.TorusGeometry(R * 0.605, 0.007, 6, 32).rotateY(Math.PI / 2); out.chrome.push(plain(lip, s * (tx + 0.076), R, z));
    const cap = new THREE.SphereGeometry(R * 0.27, 16, 8); cap.scale(0.35, 1, 1); out.chrome.push(plain(cap, s * (tx + 0.075), R, z));
  }
  for (const s of [-1, 1]) {
    // bumpers follow the outline of the body and close round its corners
    const y = s > 0 ? 0.40 : 0.42, row = rows[3], reach = k.L - 0.34;
    const pts = row.filter((q) => q[2] * s > reach).sort((a, b) => a[0] - b[0]).map(([x, , z]) => { const l = Math.hypot(x / k.W, 1.6); return new THREE.Vector3(x * 1.02 + 0.045 * (x / k.W) / l, y, z + s * 0.058); });
    const bar = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, 0.034, 10); bar.translate(0, -y, 0).scale(1, 1.5, 1).translate(0, y, 0);
    out.chrome.push(plain(bar));
    for (const q of [pts[0], pts.at(-1)]) { const end = new THREE.SphereGeometry(0.034, 10, 8); end.scale(1, 1.5, 1); out.chrome.push(plain(end, q.x, q.y, q.z)); }
  }
  const ray = (x, y, s) => { // where the shell's nose or tail is at this height
    let Z = 0; for (const r of rows.slice(0, 12)) for (const q of r) if (q[2] * s > 0 && Math.abs(q[0] - x) < 0.08 && Math.abs(q[1] - y) < 0.07) Z = Math.max(Z, q[2] * s); return s * (Z || k.L * 0.93);
  };
  for (const s of [-1, 1]) {
    const x = s * k.W * 0.70, y = Math.min(top(k.L * 0.93), 0.74) - 0.03, z = ray(x, y, 1) - 0.015;
    const eye = new THREE.SphereGeometry(0.084, 24, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), q = eye.attributes.position; eye.scale(1, 1, 0.26);
    eye.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: q.count }, (_, i) => [q.getX(i) / 0.168 + 0.5, q.getY(i) / 0.168 + 0.5]).flat(), 2));
    out.lamp.push(eye.toNonIndexed().translate(x, y, z + 0.028));
    // a painted shell behind the lens, and a chrome rim with some depth
    const pot = new THREE.SphereGeometry(0.095, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2); pot.scale(1, 1, 1.7); out.paint.push(plain(pot, x, y, z + 0.026));
    out.chrome.push(plain(new THREE.TorusGeometry(0.089, 0.0105, 8, 28).scale(1, 1, 1.7), x, y, z + 0.028));
    out.chrome.push(plain(new THREE.TorusGeometry(0.056, 0.010, 6, 20).scale(0.78, 1.5, 1), x, 0.66, ray(x, 0.66, -1) - 0.004));
    const red = new THREE.SphereGeometry(0.05, 12, 8); red.scale(0.75, 1.5, 0.5); out.tail.push(plain(red, x, 0.66, ray(x, 0.66, -1)));
    for (const dz of [0.30, -0.62]) { const h = new THREE.CapsuleGeometry(0.009, 0.09, 3, 6).rotateX(Math.PI / 2); out.chrome.push(plain(h, s * (k.W * 0.985), 0.80, dz)); }
  }
  if (!k.skirt) for (let i = 0; i < 4; i++) out.chrome.push(plain(new THREE.BoxGeometry(k.W * 0.62, 0.010, 0.02), 0, 0.49 + i * 0.036, k.L - 0.012));
  out.plate.push(new THREE.PlaneGeometry(0.46, 0.10).translate(0, 0.42, k.L + 0.094).toNonIndexed());
  out.plate.push(new THREE.PlaneGeometry(0.46, 0.10).rotateY(Math.PI).translate(0, 0.52, -k.L - 0.012).toNonIndexed());
  // brightwork: overriders, a moulding round the cabin at the belt and at the
  // gutter, handles for the bonnet and boot, wipers, a mirror, the exhaust
  for (const e of [-1, 1]) for (const s of [-1, 1]) {
    const o = new THREE.CapsuleGeometry(0.028, 0.13, 4, 10); o.scale(1, 1, 1.3); out.chrome.push(plain(o, s * k.W * 0.42, 0.43, e * (k.L + 0.065)));
  }
  const ring = (row, r, grow) => out.chrome.push(plain(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(cr[row].filter((_, i) => i % 2 === 0).map(([x, y, z]) => new THREE.Vector3(x * grow, y, mid + (z - mid) * grow)), true), 90, r, 5)));
  ring(1, 0.009, 1.004); ring(9, 0.010, 1.006);
  out.chrome.push(plain(new THREE.CapsuleGeometry(0.014, 0.16, 3, 8).rotateZ(Math.PI / 2), 0, 0.70, ray(0, 0.70, -1) - 0.02));
  for (const s of [-1, 1]) {
    out.dark.push(plain(new THREE.CylinderGeometry(0.006, 0.006, 0.42, 5).rotateZ(1.25 * s).rotateX(-0.5), s * 0.24, 1.0, c.z1 - 0.02));
    out.chrome.push(plain(new THREE.CylinderGeometry(0.006, 0.006, 0.12, 5), s * (k.W - 0.06), 0.98, c.z1 + 0.10));
    const eye = new THREE.SphereGeometry(0.052, 12, 8); eye.scale(1.2, 0.8, 0.5); out.chrome.push(plain(eye, s * (k.W - 0.06), 1.05, c.z1 + 0.10));
    // someone is driving, and the seats show through the glass
    out.seat.push(plain(new RoundedBoxGeometry(0.47, 0.55, 0.14, 3, 0.06).rotateX(-0.16), s * 0.31, 0.80, -0.22));
  }
  if (c.blind === undefined) {
    const back = c.z0 + c.rr * 0.62 + 0.10; // the bench stands ahead of the parcel shelf, not under the window
    out.seat.push(plain(new RoundedBoxGeometry(1.10, 0.5, 0.17, 3, 0.07).rotateX(-0.2), 0, 0.78, back));
    out.dark.push(plain(new THREE.BoxGeometry(0.86, 0.02, (back - c.z0) * 0.62), 0, 0.895, back - (back - c.z0) * 0.31));
  }
  const chest = new THREE.CapsuleGeometry(0.17, 0.30, 4, 12); chest.scale(1.15, 1, 0.7); out.figure.push(plain(chest, 0.31, 0.92, -0.05));
  const hat = new THREE.CylinderGeometry(0.085, 0.10, 0.09, 14); out.figure.push(plain(hat, 0.31, 1.33, 0.0));
  const head = new THREE.SphereGeometry(0.092, 14, 10); head.scale(0.9, 1.2, 1); out.skinTone.push(plain(head, 0.31, 1.24, 0.0));
  const pipe = new THREE.CylinderGeometry(0.022, 0.022, 0.2, 10, 1, true).rotateX(Math.PI / 2); out.chrome.push(plain(pipe, -k.W * 0.55, 0.25, -k.L + 0.16));
  return Object.fromEntries(Object.entries(out).filter(([, g]) => g.length).map(([m, g]) => [m, mergeGeometries(g)]));
}

// Paint with the wheel openings cut out of it.
function paint(color, k) {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.035 });
  const R = k.wheel + 0.042, arch = (z, on) => `(${on ? '' : '9.0 + '}length(vec2(vSP.z - (${z.toFixed(3)}), max(0.0, vSP.y - ${(k.wheel - 0.03).toFixed(3)}))) - ${R.toFixed(3)})`;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSP;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float hole = min(${arch(k.f, true)}, ${arch(k.r, !k.skirt)});
        if (hole < 0.0 && vSP.y < 0.86) discard;
        // lines keep their weight at any distance instead of breaking into dots
        float shut = min(abs(vSP.z - 0.62), min(abs(vSP.z + 0.24), abs(vSP.z + 0.98)));
        float fz = fwidth(vSP.z); float seam = (1.0 - smoothstep(0.003, 0.006 + fz * 0.9, shut)) * min(1.0, 0.012 / max(fz, 1e-4)) * step(vSP.y, 0.90) * step(0.30, vSP.y) * step(${(k.W * 0.8).toFixed(3)}, abs(vSP.x));
        // the bonnet and boot lids
        float bz = vSP.z > 0.0 ? vSP.z - ${(k.cab.z1 + 0.16).toFixed(3)} : ${(k.cab.z0 - 0.07).toFixed(3)} - vSP.z, bx = abs(vSP.x) - ${(k.W * 0.60).toFixed(3)};
        float lid = max(max(-bz, bx), 0.60 - vSP.y);
        seam = max(seam, (1.0 - smoothstep(0.003, 0.005 + fwidth(lid) * 0.9, abs(lid))) * min(1.0, 0.012 / max(fwidth(lid), 1e-4)) * step(0.5, vSP.y));
        diffuseColor.rgb *= mix(1.0, 0.32, seam) * mix(0.45, 1.0, smoothstep(0.0, 0.012, hole));
        diffuseColor.rgb = mix(vec3(0.19, 0.16, 0.12), diffuseColor.rgb, 0.72 + 0.28 * smoothstep(0.25, 0.55, vSP.y));`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        { // polished cellulose shows the sky above and the sunlit road below, with
          // the dark roadside between them; the pigment itself stays dull
          float upW = (transpose(mat3(viewMatrix)) * reflect(-geometryViewDir, normal)).y;
          float band = smoothstep(-0.10, 0.0, upW) * (1.0 - smoothstep(0.05, 0.20, upW));
          clearcoatRadiance *= (1.0 - 0.55 * band) * mix(1.15, 1.9, smoothstep(0.0, 0.35, upW));
          radiance *= 0.8; }`);
  };
  m.customProgramCacheKey = () => 'saloon' + k.L;
  return m;
}

const shapes = {};
export function saloon(kind, color) {
  const k = KINDS[kind], geo = shapes[kind] ||= build(k), group = new THREE.Group();
  const body = paint(color, k), mats = { paint: body, axleF: wheel, axleR: wheel, glass, chrome, rubber, dark, lamp, tail, seat, figure, skinTone, plate: plates[made % 8] ||= plateMat(NUMBERS[made % 8]) }; made++;
  for (const [name, g] of Object.entries(geo)) {
    const mesh = new THREE.Mesh(g, mats[name]);
    if (name.startsWith('axle')) { mesh.position.set(0, k.wheel, name === 'axleF' ? k.f : k.r); (group.userData.axles ||= []).push(mesh); group.userData.roll = k.wheel; }
    mesh.castShadow = !['seat', 'figure', 'skinTone', 'plate'].includes(name) && name !== 'lamp' && name !== 'tail' && name !== 'chrome'; mesh.receiveShadow = name === 'paint';
    group.add(mesh);
  }
  group.userData.half = { hw: k.W, hd: k.L };
  return group;
}
export const kinds = Object.keys(KINDS);
