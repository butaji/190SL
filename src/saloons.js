// Other people's cars: three period body shapes, each lofted once and shared.
// A shell is a stack of outlines seen from above (sides, then the bonnet and
// boot closing over the middle); the cabin is a second, narrower stack whose
// faces are split into glass and paint. Car space: +Z forward, wheels at y = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { table, smooth, lerp, canvasTex } from './util.js';

const standard = (o) => new THREE.MeshStandardMaterial(o);
export const lamp = standard({ color: 0xb9bcb6, roughness: 0.12, metalness: 0.75, emissive: 0xffdd97 });
export const tail = standard({ color: 0xaf1914, roughness: 0.3, emissive: 0xee2108 });
const chrome = standard({ color: 0xd0d2d4, metalness: 0.95, roughness: 0.16 });
const rubber = standard({ color: 0x191817, roughness: 0.92 });
const dark = standard({ color: 0x0b0b0b, roughness: 0.95 });
const wheel = standard({ color: 0xd8d0bd, roughness: 0.4, side: THREE.DoubleSide });
const glass = standard({ color: 0x141c1e, roughness: 0.05, metalness: 0.2, side: THREE.DoubleSide, transparent: true, opacity: 0.6 });
const seat = standard({ color: 0x5b3a29, roughness: 0.8 });
const figure = standard({ color: 0x3a3a40, roughness: 0.9 });
const skinTone = standard({ color: 0xa8795a, roughness: 0.7 });
// black plates with raised white figures, as French cars wore them
const plateTexture = (draw) => { const t = new THREE.CanvasTexture(canvasTex(256, 56, draw)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
const plateMat = () => standard({ roughness: 0.45, map: plateTexture( (x, w, h) => {
  x.fillStyle = '#101010'; x.fillRect(0, 0, w, h); x.strokeStyle = '#b9b9b4'; x.lineWidth = 3; x.strokeRect(4, 4, w - 8, h - 8);
  x.fillStyle = '#e4e2d8'; x.font = 'bold 40px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('417 BR 06', w / 2, h / 2 + 2);
}) });
let plateMaterial;

// half length, half width, axles, sill and top line [z, y], cabin
const KINDS = {
  berline: { L: 2.0, W: 0.76, f: 1.20, r: -1.12, sq: 3.6, wheel: 0.305,
    top: [[-2, 0.66], [-1.75, 0.84], [-1.1, 0.95], [0.6, 0.95], [1.3, 0.90], [1.75, 0.80], [2, 0.62]],
    cab: { z0: -1.28, z1: 0.72, w: 0.665, rf: 0.44, rr: 0.56, h: 1.44, tum: 0.12, sq: 4.2 } },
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
      return [X * s, top(Z) - 0.05 + 0.05 * Math.sqrt(1 - s ** 4) + 0.035 * (1 - u * u) * (1 - s) + wing(u, Z), zz];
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
  out.paint.push(cab.paint); out.glass.push(cab.glass);
  // wheels, arches, brightwork
  const R = k.wheel, track = (z) => k.W - (k.skirt && z < 0 ? 0.30 : 0.145);
  out.dark.push(plain(new THREE.BoxGeometry(k.W * 1.42, 0.28, k.L * 1.42), 0, 0.42, 0));
  for (const z of [k.f, k.r]) for (const s of [-1, 1]) {
    const tx = track(z), p = [[0.60, -0.08], [0.93, -0.085], [1, -0.055], [1, 0.055], [0.93, 0.085], [0.60, 0.08]].map(([a, b]) => new THREE.Vector2(a * R, b));
    out.rubber.push(plain(new THREE.LatheGeometry(p, 28).rotateZ(Math.PI / 2), s * tx, R, z));
    const d = [[0.0, 0.080], [0.20, 0.076], [0.24, 0.055], [0.50, 0.040], [0.57, 0.074], [0.62, 0.074]].map(([a, b]) => new THREE.Vector2(a * R, b));
    const disc = new THREE.LatheGeometry(d, 28).rotateZ(-Math.PI / 2 * s); 
    out.wheel ||= []; out.wheel.push(plain(disc, s * tx, R, z));
    const cap = new THREE.SphereGeometry(R * 0.27, 16, 8); cap.scale(0.35, 1, 1); out.chrome.push(plain(cap, s * (tx + 0.075), R, z));
  }
  for (const s of [-1, 1]) {
    const y = s > 0 ? 0.40 : 0.42, pts = [];
    for (let i = 0; i <= 12; i++) { const a = i / 12 * 2 - 1; pts.push(new THREE.Vector3(a * k.W * 1.0, y, s * (k.L + 0.05 - 0.30 * Math.abs(a) ** 3.5))); }
    const bar = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 30, 0.036, 8); bar.translate(0, -y, 0).scale(1, 1.5, 1).translate(0, y, 0);
    out.chrome.push(plain(bar));
  }
  const ray = (x, y, s) => { // where the shell's nose or tail is at this height
    let Z = 0; for (const r of rows.slice(0, 12)) for (const q of r) if (q[2] * s > 0 && Math.abs(q[0] - x) < 0.08 && Math.abs(q[1] - y) < 0.07) Z = Math.max(Z, q[2] * s); return s * (Z || k.L * 0.93);
  };
  for (const s of [-1, 1]) {
    const x = s * k.W * 0.70, y = Math.min(top(k.L * 0.93), 0.74) - 0.03, z = ray(x, y, 1) - 0.015;
    const eye = new THREE.SphereGeometry(0.088, 20, 10); eye.scale(1, 1, 0.42); out.lamp.push(plain(eye, x, y, z));
    out.chrome.push(plain(new THREE.TorusGeometry(0.091, 0.011, 6, 24), x, y, z));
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
    out.seat.push(plain(new THREE.BoxGeometry(0.46, 0.55, 0.13).rotateX(-0.16), s * 0.31, 0.83, -0.22));
  }
  if (c.blind === undefined) out.seat.push(plain(new THREE.BoxGeometry(1.08, 0.5, 0.15).rotateX(-0.2), 0, 0.82, c.z0 + 0.34));
  const chest = new THREE.CapsuleGeometry(0.17, 0.30, 4, 12); chest.scale(1.15, 1, 0.7); out.figure.push(plain(chest, 0.31, 0.92, -0.05));
  const hat = new THREE.CylinderGeometry(0.085, 0.10, 0.09, 14); out.figure.push(plain(hat, 0.31, 1.33, 0.0));
  const head = new THREE.SphereGeometry(0.092, 14, 10); head.scale(0.9, 1.2, 1); out.skinTone.push(plain(head, 0.31, 1.24, 0.0));
  const pipe = new THREE.CylinderGeometry(0.022, 0.022, 0.2, 10, 1, true).rotateX(Math.PI / 2); out.chrome.push(plain(pipe, -k.W * 0.55, 0.25, -k.L + 0.16));
  return Object.fromEntries(Object.entries(out).map(([m, g]) => [m, mergeGeometries(g)]));
}

// Paint with the wheel openings cut out of it.
function paint(color, k) {
  const m = new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 0.9, clearcoatRoughness: 0.10 });
  const R = k.wheel + 0.055, arch = (z, on) => `(${on ? '' : '9.0 + '}length(vec2(vSP.z - (${z.toFixed(3)}), max(0.0, vSP.y - ${k.wheel.toFixed(3)}))) - ${R.toFixed(3)})`;
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvSP = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vSP;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float hole = min(${arch(k.f, true)}, ${arch(k.r, !k.skirt)});
        if (hole < 0.0 && vSP.y < 0.86) discard;
        float shut = min(abs(vSP.z - 0.62), min(abs(vSP.z + 0.24), abs(vSP.z + 0.98)));
        float seam = (1.0 - smoothstep(0.003, 0.009, shut)) * step(vSP.y, 0.90) * step(0.30, vSP.y) * step(${(k.W * 0.8).toFixed(3)}, abs(vSP.x));
        // the bonnet and boot lids
        float bz = vSP.z > 0.0 ? vSP.z - ${(k.cab.z1 + 0.16).toFixed(3)} : ${(k.cab.z0 - 0.07).toFixed(3)} - vSP.z, bx = abs(vSP.x) - ${(k.W * 0.60).toFixed(3)};
        float lid = max(max(-bz, bx), 0.60 - vSP.y);
        seam = max(seam, (1.0 - smoothstep(0.003, 0.008, abs(lid))) * step(0.5, vSP.y));
        diffuseColor.rgb *= mix(1.0, 0.25, seam) * mix(0.45, 1.0, smoothstep(0.0, 0.012, hole));
        diffuseColor.rgb = mix(vec3(0.19, 0.16, 0.12), diffuseColor.rgb, 0.72 + 0.28 * smoothstep(0.25, 0.55, vSP.y));`);
  };
  m.customProgramCacheKey = () => 'saloon' + k.L;
  return m;
}

const shapes = {};
export function saloon(kind, color) {
  const k = KINDS[kind], geo = shapes[kind] ||= build(k), group = new THREE.Group();
  const body = paint(color, k), mats = { paint: body, wheel: wheel, glass, chrome, rubber, dark, lamp, tail, seat, figure, skinTone, plate: plateMaterial ||= plateMat() };
  for (const [name, g] of Object.entries(geo)) {
    const mesh = new THREE.Mesh(g, mats[name]);
    mesh.castShadow = !['seat', 'figure', 'skinTone', 'plate', 'dark'].includes(name) && name !== 'lamp' && name !== 'tail' && name !== 'chrome'; mesh.receiveShadow = name === 'paint';
    group.add(mesh);
  }
  group.userData.half = { hw: k.W, hd: k.L };
  return group;
}
export const kinds = Object.keys(KINDS);
