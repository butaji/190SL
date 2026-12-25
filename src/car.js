import { intact } from './damage.js';
import { Scarf } from './scarf.js';
import { buildDriverFigure, buildPassengerFigure, animateHair } from './people.js';
// Procedural Mercedes-Benz 190 SL (W121) — body lofted from cross sections
// that follow the real car's proportions (length 4.29 m, width 1.74 m,
// wheelbase 2.40 m, height 1.32 m with the top up).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { table, smooth, clamp, lerp, gauss, canvasTex, noise, rng } from './util.js';
import { faceCanvas, TACH, SPEED } from './hud.js';
import { modelOf, has } from './models.js';
import { bodyGeometry, browGeometry, BROWS, BROW_OUT, sdf, mouthPoint, LAMP, AXLE_F, AXLE_R, COWL_Z } from './body.js';
import { headBeams } from './fx.js';
import { tailGlow, patchPaint, patchLamp, patchBowl, patchLens, patchChrome, patchSilver, patchLeather, patchFitting, patchCarpet, seatHide, patchSurround, makeTyreMaterial } from './finish.js';
import { buildDash, buildWheel } from './dash.js';
import { Wreck } from './wreck.js';
import { starGeometry, ringStar, ringGeometry, scriptGeometry, enamelBadge } from './emblems.js';

// The body is modelled around its own origin; physics wants the centre of
// mass (1.17 m behind the front axle) at the origin, so the body is shifted.
export const SHIFT = -(AXLE_F - 1.17);
// The cabin parts (screen, dash, seats, tops) were laid out for a scuttle at
// z 0.31; the real scuttle sits further forward.
const CAB = COWL_Z - 0.31;

export const DIM = {
  front: 2.268 + SHIFT, rear: -2.04 + SHIFT, axleF: AXLE_F + SHIFT, axleR: AXLE_R + SHIFT, wheelR: 0.315,
  trackF: 0.715, trackR: 0.7375, wheelbase: 2.4,
};

// Sweep a closed 2D profile along a 3D path.
// a round bar along a path, with its own thickness at every point given
function taper(path, radii) {
  const n = 28, c = new THREE.CatmullRomCurve3(path), g = new THREE.TubeGeometry(c, n, 1, 14, false), p = g.attributes.position, q = new THREE.Vector3(), last = radii.length - 1;
  for (let i = 0; i <= n; i++) {
    const t = i / n, o = c.getPointAt(t), v = c.getUtoTmapping(t) * last, k = Math.min(last - 1, Math.floor(v)), r = (radii[k] + (radii[k + 1] - radii[k]) * (v - k)) * (i === 0 || i === n ? 0.02 : 1);
    for (let j = 0; j <= 14; j++) { const at = i * 15 + j; q.fromBufferAttribute(p, at).sub(o).multiplyScalar(r).add(o); p.setXYZ(at, q.x, q.y, q.z); }
  }
  g.computeVertexNormals(); return g;
}
export function sweep(path, profile, closedPath = false, facing = false) {
  const n = path.length, m = profile.length;
  const pos = [], idx = [];
  const up = new THREE.Vector3(), T = new THREE.Vector3(), S = new THREE.Vector3(), U = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const p0 = path[closedPath ? (i - 1 + n) % n : Math.max(0, i - 1)];
    const p1 = path[closedPath ? (i + 1) % n : Math.min(n - 1, i + 1)];
    T.subVectors(p1, p0).normalize();
    // a loop facing forwards or back keeps one frame all the way round: changing
    // it half way pinches the section where the path turns upright
    up.set(0, 1, 0);
    if (Math.abs(T.y) > 0.85 || facing) up.set(0, 0, 1);
    S.crossVectors(T, up).normalize();
    U.crossVectors(S, T).normalize();
    for (const [px, py] of profile) {
      const p = path[i];
      pos.push(p.x + S.x * px + U.x * py, p.y + S.y * px + U.y * py, p.z + S.z * px + U.z * py);
    }
  }
  const segs = closedPath ? n : n - 1;
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * m + j, b = i * m + ((j + 1) % m), c = ((i + 1) % n) * m + j, d = ((i + 1) % n) * m + ((j + 1) % m);
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const circle = (r, n = 8, sx = 1, sy = 1) => Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r * sx, Math.sin((i / n) * Math.PI * 2) * r * sy]);
const rrect = (w, h, n = 12) => Array.from({ length: n }, (_, i) => {
  const a = (i / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
  return [Math.sign(c) * Math.pow(Math.abs(c), 0.5) * w / 2, Math.sign(s) * Math.pow(Math.abs(s), 0.5) * h / 2];
});

// per-vertex paint damage channels (all zero on an undamaged car)
function addPaintAttributes(g) {
  const n = g.attributes.position.count;
  if (!g.attributes.aDmg) g.setAttribute('aDmg', new THREE.BufferAttribute(new Float32Array(n), 1));
  if (!g.attributes.aCrk) g.setAttribute('aCrk', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  if (!g.attributes.aScr) g.setAttribute('aScr', new THREE.BufferAttribute(new Float32Array(n), 1));
}

// A lamp seen from the front, drawn after a photograph of the car: blocks of
// fluting over a bright bowl with a dark shield in the middle (headlamp), or
// moulded rings (indicator).
// Upright flutes in blocks of different pitch, as moulded into the glass.
function flutes(stripe, line, w) {
  const r = rng(78), rows = [0, 0.12, 0.3, 0.44, 0.52, 0.62, 0.8, 1], cols = [0, 0.22, 0.4, 0.6, 0.78, 1];
  for (let i = 0; i < rows.length - 1; i++) {
    const y0 = rows[i] * w, h = (rows[i + 1] - rows[i]) * w;
    for (let j = 0; j < cols.length - 1; j++) {
      const p = [8, 10, 7, 12, 9][Math.floor(r() * 5)] * w / 512, k0 = 0.35 + 0.65 * r();
      for (let q = cols[j] * w; q < cols[j + 1] * w - 1; q += p) stripe(q, y0, p, h, k0 * (0.7 + 0.3 * r()));
    }
    if (i) line(y0);
  }
}
// the same flutes as a relief, so that they break up what the bowl mirrors
function fluteNormals() {
  const t = new THREE.CanvasTexture(canvasTex(512, 512, (x, w) => {
    x.fillStyle = 'rgb(128,128,255)'; x.fillRect(0, 0, w, w);
    flutes((q, y0, p, h, k) => { const g = x.createLinearGradient(q, 0, q + p, 0); g.addColorStop(0, 'rgb(74,128,238)'); g.addColorStop(1, 'rgb(182,128,238)'); x.fillStyle = g; x.fillRect(q, y0, p, h); }, () => {}, w);
  }));
  t.anisotropy = 4;
  return t;
}
function lampTexture(kind) {
  const size = kind === 'turn' ? 256 : 512, t = new THREE.CanvasTexture(canvasTex(size, size, (x, w) => {
    const c = w / 2, r = rng(77);
    const disc = (R, stops) => { const g = x.createRadialGradient(c, c, 0, c, c, R); stops.forEach(([o, k]) => g.addColorStop(o, k)); x.fillStyle = g; x.beginPath(); x.arc(c, c, R, 0, 7); x.fill(); };
    x.fillStyle = '#202423'; x.fillRect(0, 0, w, w);
    if (kind === 'turn') {
      disc(c, [[0, '#f4f2ec'], [0.3, '#a9aba8'], [0.7, '#d9d9d4'], [1, '#6c706f']]);
      for (let k = 6; k < c; k += 11) { x.lineWidth = 3; x.strokeStyle = 'rgba(40,44,46,.55)'; x.beginPath(); x.arc(c, c, k, 0, 7); x.stroke(); x.lineWidth = 2; x.strokeStyle = 'rgba(255,255,255,.8)'; x.beginPath(); x.arc(c, c, k + 3, 0, 7); x.stroke(); }
      return;
    }
    // a silvered bowl behind clear glass: uneven patches of bright and dull,
    // a dark belt where it mirrors the lamp's own surround, a hot spot below
    disc(c, [[0, '#d9dcdc'], [0.5, '#b4babc'], [0.85, '#989fa2'], [1, '#5d6568']]);
    for (let i = 0; i < 60; i++) {
      const px = r() * w, py = r() * w, rx = w * (0.03 + 0.1 * r()), g = x.createRadialGradient(0, 0, 0, 0, 0, 1), up = r() < 0.55;
      g.addColorStop(0, up ? `rgba(255,255,252,${0.3 * r()})` : `rgba(44,54,58,${0.34 * r()})`); g.addColorStop(1, up ? 'rgba(255,255,252,0)' : 'rgba(44,54,58,0)');
      x.save(); x.translate(px, py); x.scale(rx * 1.5, rx); x.fillStyle = g; x.fillRect(-1, -1, 2, 2); x.restore();
    }
    { const g = x.createLinearGradient(0, w * 0.2, 0, w * 0.9); g.addColorStop(0, 'rgba(50,60,64,0)'); g.addColorStop(0.35, 'rgba(50,60,64,.42)'); g.addColorStop(0.5, 'rgba(50,60,64,.1)'); g.addColorStop(0.68, 'rgba(255,255,250,.55)'); g.addColorStop(1, 'rgba(255,255,250,0)'); x.fillStyle = g; x.fillRect(w * 0.1, 0, w * 0.8, w); }
    // the bulb and its shield, seen as rings through the glass
    for (const [R, a, k] of [[0.36, 0.14, '40,50,54'], [0.27, 0.28, '255,255,250'], [0.2, 0.26, '44,54,58'], [0.1, 0.4, '250,250,244']]) { const g = x.createRadialGradient(c, c * 1.02, c * R * 0.45, c, c * 1.02, c * R); g.addColorStop(0, `rgba(${k},${a})`); g.addColorStop(0.7, `rgba(${k},${a * 0.8})`); g.addColorStop(1, `rgba(${k},0)`); x.fillStyle = g; x.beginPath(); x.arc(c, c * 1.02, c * R, 0, 7); x.fill(); }
    flutes((q, y0, p, h, k) => {
      x.fillStyle = `rgba(30,42,48,${0.42 * k})`; x.fillRect(q, y0, p * 0.3, h);
      x.fillStyle = `rgba(255,255,255,${0.5 * k})`; x.fillRect(q + p * 0.42, y0, p * 0.26, h);
    }, (y) => { x.fillStyle = 'rgba(52,62,68,.4)'; x.fillRect(0, y, w, 1.4); }, w);
    x.lineWidth = 9; x.strokeStyle = 'rgba(70,78,82,.6)'; x.beginPath(); x.arc(c, c, c - 5, 0, 7); x.stroke();
  }));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function plateTexture(text) {
  const c = canvasTex(512, 112, (x, w, h) => {
    x.fillStyle = '#121212'; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#cfcfcf'; x.lineWidth = 6; x.strokeRect(8, 8, w - 16, h - 16);
    x.fillStyle = '#e8e6df'; x.font = 'bold 70px "DIN Condensed", "Arial Narrow", Arial, sans-serif';
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, w / 2, h / 2 + 4);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// dial faces are drawn by the same code as the on-screen instruments
function gaugeTexture(kind) {
  const t = new THREE.CanvasTexture(faceCanvas(kind, 512));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function canvasWeave(windowRect) {
  const c = canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
    const img = x.getImageData(0, 0, w, h);
    for (let i = 0; i < w * h; i++) {
      const px = i % w, py = (i / w) | 0;
      const v = 236 + 4 * noise(px * 0.05, py * 0.05);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    }
    x.putImageData(img, 0, 0);
    // seams
    x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 3;
    // the quarter is a piece of its own: its seam leaves the end of the hoop and
    // runs forward and up over the roof
    x.beginPath(); x.moveTo(0.17 * w, 0.355 * h); x.bezierCurveTo(0.2 * w, 0.5 * h, 0.3 * w, 0.62 * h, 0.5 * w, 0.62 * h); x.bezierCurveTo(0.7 * w, 0.62 * h, 0.8 * w, 0.5 * h, 0.83 * w, 0.355 * h); x.stroke();
    if (windowRect) {
      const [u0, u1, v0, v1] = windowRect;
      x.fillStyle = '#0c0e10';
      x.beginPath();
      x.roundRect(u0 * w, v0 * h, (u1 - u0) * w, (v1 - v0) * h, 46);
      x.fill();
      x.strokeStyle = 'rgba(255,255,255,0.35)'; x.lineWidth = 4; x.stroke();
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function radialShadowTex() {
  // A feathered chassis footprint plus a tight patch at each tyre.
  return new THREE.CanvasTexture(canvasTex(256, 512, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = Math.abs(x / w - 0.5) * 2.7, z = (y / h - 0.5) * 5.2;
      const hull = (dx / 1.27) ** 4 + ((z - 0.06) / 2.5) ** 4;
      const tyre = ((dx - (z > 0 ? DIM.trackF : DIM.trackR)) / 0.15) ** 2
        + ((z - (z > 0 ? AXLE_F : AXLE_R)) / 0.24) ** 2;
      const a = 0.91 * (1 - smooth(0.025, 1, hull));
      img.data[4 * (y * w + x) + 3] = 255 * (a + (1 - a) * Math.exp(-tyre));
    }
    ctx.putImageData(img, 0, 0);
  }));
}

function upholsteryGrain() {
  const t = new THREE.CanvasTexture(canvasTex(256, 256, (ctx, w, h) => {
    let seed = 17;
    const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    ctx.fillStyle = '#888'; ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 11000; i++) {
      ctx.fillStyle = rand() > 0.5 ? '#aaa' : '#666';
      ctx.beginPath();
      ctx.ellipse(rand() * w, rand() * h, 1 + rand() * 3, 1.4, rand() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 2);
  return t;
}

// Roof profiles: [s, z, y, halfWidth]
// Both tops are domes, measured from a photograph taken square to the side. `mid`
// is the centre line [s, y, z]; `rim` is the lower edge on one side [s, x, y, z]:
// back along the door opening, down behind it, then round the deck to the rear.
const knots = (rows, k) => table(rows.map((r) => [r[0], r[k]]));
// where they meet the car their edge lies on the body itself: its height there
const deck = (x, z) => { let y = 1.02; while (y > 0.8 && sdf(x, y - 0.052, z + 0.37) > 0) y -= 0.004; return y; };
const seat = (rows) => { const r = [1, 2, 3].map((k) => knots(rows, k)), out = rows.filter((q) => q[0] < 0.6); for (let i = 0; i <= 10; i++) { const s = 0.6 + i * 0.04, x = r[0](s), z = r[2](s); out.push([s, x, Math.max(deck(x, z), deck(x - 0.012, z)) + 0.004, z]); } return out; };
const top = (mid, edge, rim = seat(edge)) => ({ my: knots(mid, 1), mz: knots(mid, 2), ex: knots(rim, 1), ey: knots(rim, 2), ez: knots(rim, 3) });
const OPENING = [[0, 0.592, 1.24, -0.085], [0.12, 0.6, 1.257, -0.2], [0.34, 0.612, 1.256, -0.5], [0.42, 0.622, 1.232, -0.61], [0.48, 0.64, 1.165, -0.672], [0.54, 0.672, 1.05, -0.695], [0.6, 0.716, 0.9, -0.705]];
// the canvas is stretched over a hoop behind the seats and falls straight from it.
// The hoop was solved from both its ends in one photograph: 5 pixels off at most.
const HOOP = 0.65;
const SOFT = top([[0, 1.315, 0], [0.12, 1.35, -0.17], [0.34, 1.366, -0.5], [0.5, 1.362, -0.72], [0.6, 1.35, -0.89], [0.64, 1.341, -0.97], [HOOP, 1.339, -0.986], [0.66, 1.325, -0.999], [0.76, 1.189, -1.132], [0.88, 1.024, -1.291], [1, 0.86, -1.45]],
  [...OPENING, [0.72, 0.706, 0.9, -0.88], [0.84, 0.662, 0.898, -1.07], [0.93, 0.6, 0.892, -1.22], [1, 0.49, 0.885, -1.33]]);
const HARD = top([[0, 1.318, 0], [0.12, 1.36, -0.17], [0.34, 1.382, -0.5], [0.48, 1.372, -0.76], [0.6, 1.332, -0.95], [0.7, 1.262, -1.07], [0.8, 1.155, -1.16], [0.9, 1.035, -1.24], [1, 0.875, -1.38]],
  [...OPENING, [0.72, 0.71, 0.892, -0.88], [0.84, 0.668, 0.888, -1.07], [0.93, 0.605, 0.878, -1.21], [1, 0.5, 0.868, -1.3]]);

function roofGeometry(P, NS = 40, NU = 40) {
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array((NS + 1) * (NU + 1) * 3);
  const uv = [], idx = [];
  for (let i = 0; i <= NS; i++) for (let j = 0; j <= NU; j++) uv.push(j / NU, i / NS);
  for (let i = 0; i < NS; i++) for (let j = 0; j < NU; j++) {
    const a = i * (NU + 1) + j, b = a + 1, c = a + NU + 1, d = c + 1;
    idx.push(a, b, c, b, d, c);
  }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.userData = { NS, NU, P };
  return g;
}
// fill positions; fold f in [0..1] rotates sections around a hinge behind the seats
function shapeRoof(g, f, hard) {
  const { NS, NU, P } = g.userData;
  const pos = g.attributes.position.array;
  const hz = -1.0, hy = 0.97;
  let k = 0;
  for (let i = 0; i <= NS; i++) {
    const s = i / NS;
    const zc = P.mz(s), yc = P.my(s), xe = P.ex(s), ye = P.ey(s), ze = P.ez(s);
    for (let j = 0; j <= NU; j++) {
      const u = (j / NU) * 2 - 1, turn = Math.abs(u) * Math.PI / 2, down = Math.pow(Math.cos(turn), 0.8);
      let x = Math.sign(u) * xe * Math.pow(Math.sin(turn), 0.78);
      let y = ye + (yc - ye) * (Math.abs(u) === 1 ? 0 : down);
      let z = ze + (zc - ze) * (Math.abs(u) === 1 ? 0 : down);
      if (f > 0) {
        const dz = z - hz, dy = y - hy;
        const r = Math.hypot(dz, dy), a0 = Math.atan2(dy, dz);
        const a = a0 + f * 2.95 * Math.pow(1 - s, 0.85);
        const rr = r * (1 - 0.55 * f * (1 - s));
        z = hz + Math.cos(a) * rr;
        y = hy + Math.sin(a) * rr + 0.06 * f;
        x *= 1 - 0.05 * f;
      }
      pos[k++] = x; pos[k++] = y; pos[k++] = z;
    }
  }
  g.attributes.position.needsUpdate = true;
  g.computeVertexNormals();
  g.computeBoundingSphere();
}

export class Car {
  constructor() {
    this.root = new THREE.Group();      // position + yaw (physics)
    this.body = new THREE.Group();      // pitch / roll (suspension)
    this.root.add(this.body);
    this.mats = {
      paint: new THREE.MeshPhysicalMaterial({ color: 0x0a0b0d, roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03 }),
      paintPlain: new THREE.MeshPhysicalMaterial({ color: 0x0a0b0d, roughness: 0.2, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, side: THREE.DoubleSide }),
      chrome: new THREE.MeshStandardMaterial({ color: new THREE.Color(0.76, 0.77, 0.78), metalness: 1, roughness: 0.07, side: THREE.DoubleSide }),
      brushed: new THREE.MeshStandardMaterial({ color: 0xdcdcdc, metalness: 1, roughness: 0.28, side: THREE.DoubleSide }),
      steel: new THREE.MeshStandardMaterial({ color: 0x3a3936, metalness: 0.5, roughness: 0.6 }),
      darkChrome: new THREE.MeshStandardMaterial({ color: 0x8a8d92, metalness: 1, roughness: 0.25 }),
      black: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.6 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x222120, roughness: 0.84 }),
      white: new THREE.MeshStandardMaterial({ color: 0xeeeadf, roughness: 0.55 }),
      leather: new THREE.MeshStandardMaterial({ color: 0x8e1c1c, roughness: 0.48 }),
      leatherDark: new THREE.MeshStandardMaterial({ color: 0x5e1212, roughness: 0.6 }),
      bright: new THREE.MeshStandardMaterial({ color: 0xe8e8e8, metalness: 1, roughness: 0.12 }), // polished fittings low in the cabin
      silver: new THREE.MeshStandardMaterial({ color: 0xdfe5e4, metalness: 1, roughness: 0.04 }),
      mirrorGlass: new THREE.MeshStandardMaterial({ color: 0xdfe5e4, metalness: 1, roughness: 0.03 }),
      carpet: new THREE.MeshStandardMaterial({ color: 0x3a3a38, roughness: 1 }),
      ivory: new THREE.MeshPhysicalMaterial({ color: 0xede3c8, roughness: 0.25, clearcoat: 0.6 }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0x20292a, roughness: 0.02, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.6 }),
      head: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.14, metalness: 0.62, map: lampTexture('head'), normalMap: fluteNormals(), normalScale: new THREE.Vector2(0.9, 0.9), emissive: 0xfff1d0, emissiveIntensity: 0 }),
      turn: new THREE.MeshStandardMaterial({ color: 0xd4d6d2, roughness: 0.16, metalness: 0.1, map: lampTexture('turn'), emissive: 0xffe2b0, emissiveIntensity: 0 }),
      clearLens: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.05, emissive: 0xffe2b0, emissiveIntensity: 0 }),
      amber: new THREE.MeshStandardMaterial({ color: 0xf3d9a8, roughness: 0.15, metalness: 0.6, emissive: 0xffb040, emissiveIntensity: 0 }),
      tail: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xffffff, roughness: 0.05, emissive: 0xff1a0a, emissiveIntensity: 0 }),
      soft: new THREE.MeshStandardMaterial({ color: 0xb9a582, roughness: 0.95, side: THREE.DoubleSide }),
      hard: new THREE.MeshPhysicalMaterial({ color: 0x0a0b0d, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03, side: THREE.DoubleSide, alphaTest: 0.5 }),
      skin: new THREE.MeshStandardMaterial({ color: 0xd9a888, roughness: 0.65 }),
      scarf: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide }),
      shirt: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
    };
    const grain = upholsteryGrain();
    for (const mat of [this.mats.leather, this.mats.leatherDark, this.mats.soft]) {
      mat.bumpMap = grain;
      mat.bumpScale = 0.045;
      mat.roughnessMap = grain;
      mat.roughness = mat === this.mats.soft ? 1.6 : 0.84;
    }
    // At shallow angles the reflected environment dominates the glass.
    this.mats.glass.forceSinglePass = true;
    this.mats.glass.onBeforeCompile = sh => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
        float grazing = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 4.0);
        diffuseColor.a = mix(0.085, 0.82, grazing * sqrt(sqrt(grazing)));
        #include <opaque_fragment>`);
    };
    // lacquer, chrome, leather and tyres: see finish.js
    this.mats.paint.userData.trim = { value: new THREE.Color(0x8a2020) };
    this.mats.paint.userData.mat = { value: new THREE.Color(0x3a3a38) };
    patchPaint(this.mats.paint, { front: AXLE_F, rear: AXLE_R, mouth: LAMP.grille.z, mouthY: LAMP.grille.y, mouthA: LAMP.grille.a, mouthB: LAMP.grille.b });
    patchChrome(this.mats.chrome);
    this.mats.silver.userData.trim = this.mats.paint.userData.trim; patchSilver(this.mats.silver);
    patchLeather(this.mats.leather); patchLeather(this.mats.leatherDark); patchFitting(this.mats.bright, this.mats.leather); patchCarpet(this.mats.carpet);
    for (const k of ['paint', 'paintPlain', 'hard', 'chrome', 'brushed', 'darkChrome']) patchSurround(this.mats[k], k.startsWith('paint') || k === 'hard');
    patchBowl(this.mats.head); patchLamp(this.mats.turn, 1.3); patchLens(this.mats.clearLens, false); patchLens(this.mats.tail, true);
    this.mats.tyre = makeTyreMaterial();
    this.damage = intact();
    this.state = { roof: 'open', fold: 1, hard: 1, win: 0, lights: 0, brake: 0, steer: 0, spin: 0 };
    this.target = { roof: 'open' };
    this.build();
    // every mesh drawn with the shell's paint needs the damage attributes:
    // aDmg scrape/dent amount, aCrk (crack amount, spoke angle, radius), aScr (slide angle)
    this.root.traverse((o) => {
      if (o.isMesh && o.material === this.mats.paint) addPaintAttributes(o.geometry);
    });
  }

  build() {
    const m = this.mats;
    const fr = new THREE.Group(); fr.position.z = SHIFT; this.body.add(fr);
    const cab = new THREE.Group(); cab.position.set(0, -0.052, CAB); fr.add(cab);
    this.frame = fr; this.cab = cab;
    let b = fr;
    const add = (g, mat, parent = b, shadow = true) => {
      const mesh = new THREE.Mesh(g, mat);
      if (shadow && !g.boundingSphere) g.computeBoundingSphere();
      // a knob or a badge adds a draw to the shadow map and nothing to the shadow
      mesh.castShadow = shadow && g.boundingSphere.radius > 0.12; mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    // a slightly coarser grid on phones and tablets: about half the work and memory
    const coarse = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
    const shell = add(bodyGeometry(coarse ? 0.027 : 0.014), m.paint);
    this.shell = shell;
    // The shadow needs the outline, not 130,000 triangles: a coarse copy casts it.
    shell.castShadow = false;
    const unseen = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const caster = add(bodyGeometry(0.06), unseen);
    caster.receiveShadow = false; caster.userData.caster = true;
    add(browGeometry(), m.paint).castShadow = false; // lies within the shadow of the shell
    // thin bright strip along the lower edge of each eyebrow
    for (const br of BROWS) for (const s of [1, -1]) {
      const edge = br.P.filter((p) => p.r > 0.08).map((p) => new THREE.Vector3(s * (p.x - 0.001 + BROW_OUT * p.r), p.y - 0.002, p.z));
      const strip = sweep(edge, rrect(0.007, 0.009, 8)), q = strip.attributes.position;
      // drawn out to nothing at both ends, like the blade itself
      for (let i = 0; i < q.count; i++) { const n = i >> 3, c = edge[n], k = 0.1 + 0.9 * smooth(0, 9, Math.min(n, edge.length - 1 - n)); q.setXYZ(i, lerp(c.x, q.getX(i), k), lerp(c.y, q.getY(i), k), lerp(c.z, q.getZ(i), k)); }
      add(strip, m.chrome, undefined, false);
    }
    addPaintAttributes(shell.geometry);

    // ray helpers to place parts on the real surface
    // Rays are sphere-traced against the body's distance field rather than
    // raycast against its 190k triangles: same surface, a fraction of the cost.
    const trace = (o, d) => {
      const f = (t) => sdf(o.x + d.x * t, o.y + d.y * t, o.z + d.z * t);
      // capped steps (the field over-estimates near the fender caps), then
      // bisection once the ray has entered the body
      let t0 = 0, t = 0;
      for (let i = 0; i < 600 && t < 12; i++) {
        const v = f(t);
        if (v < 0) {
          for (let k = 0; k < 30; k++) { const m2 = (t0 + t) / 2; if (f(m2) < 0) t = m2; else t0 = m2; }
          return new THREE.Vector3(o.x + d.x * t0, o.y + d.y * t0, o.z + d.z * t0);
        }
        t0 = t; t += Math.min(Math.max(v * 0.8, 2e-3), 0.025);
      }
      return null;
    };
    const normalAt = (p) => {
      const e = 0.002;
      return new THREE.Vector3(
        sdf(p.x + e, p.y, p.z) - sdf(p.x - e, p.y, p.z),
        sdf(p.x, p.y + e, p.z) - sdf(p.x, p.y - e, p.z),
        sdf(p.x, p.y, p.z + e) - sdf(p.x, p.y, p.z - e)).normalize();
    };
    const hit = (o, d, fb) => trace(o, d) || fb;
    const zF = (x, y) => hit(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1), { z: 2.145 }).z;
    const zR = (x, y) => hit(new THREE.Vector3(x, y, -5), new THREE.Vector3(0, 0, 1), { z: -2.0 }).z;
    const yT = (x, z) => hit(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0), { y: 0.9 }).y;
    const xS = (y, z) => hit(new THREE.Vector3(5, y, z), new THREE.Vector3(-1, 0, 0), { x: 0.86 }).x;
    const V = (x, y, z) => new THREE.Vector3(x, y, z);

    // surface point + outward normal along a ray
    const hitN = (o, d) => { const p = trace(o, d); return p ? { p, n: normalAt(p) } : null; };
    this._hitN = hitN;
    const mount = (grp, x, y, front) => {
      const h = hitN(V(x, y, front ? 5 : -5), V(0, 0, front ? -1 : 1));
      grp.position.copy(h.p); grp.lookAt(h.p.clone().add(h.n)); b.add(grp); return h;
    };

    // ---------- grille ----------
    const G = LAMP.grille;
    const se = mouthPoint;
    const grim = [];
    // steps of equal length: equal angles leave a visible kink at each end
    const round = [0];
    for (let i = 1; i <= 4000; i++) { const p = se(i / 4000 * Math.PI * 2), q = se((i - 1) / 4000 * Math.PI * 2); round.push(round[i - 1] + Math.hypot(p[0] - q[0], p[1] - q[1])); }
    for (let i = 0, j = 0; i < 128; i++) {
      while (round[j] < round[4000] * i / 128) j++;
      const a = (j / 4000) * Math.PI * 2;
      const [x, y] = se(a, 1.0);
      // on the face of the mouth, just outside its rounded lip
      const zs = [0.98, 1.03, 1.09].map((k) => { const [a2, b2] = se(a, k); return zF(a2, b2); });
      grim.push(V(x * 1.015, G.y + (y - G.y) * 1.03, Math.max(...zs) + 0.001));
    }
    add(sweep(grim, rrect(0.017, 0.024, 10), true, true), m.chrome);
    const GZ = (x) => G.z - G.k * x * x, DEEP = G.deep - 0.008;
    // the mesh behind follows the nose round in plan
    const pos = [], uv = [], idx = [], RINGS = 8, AROUND = 64;
    for (let k = 0; k <= RINGS; k++) for (let i = 0; i <= AROUND; i++) {
      const [x, y] = se((i / AROUND) * Math.PI * 2, k / RINGS); pos.push(x, y - G.y, GZ(x) + 0.003 - DEEP); uv.push(x, y);
      if (k && i) { const c = k * (AROUND + 1) + i, d = c - AROUND - 1; idx.push(d - 1, c - 1, c, d - 1, c, d); }
    }
    const bgg = new THREE.BufferGeometry();
    bgg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); bgg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    bgg.setIndex(idx); bgg.computeVertexNormals();
    // black diamond mesh, as on the car: a drawing, since each wire is under 2 mm
    const mesh = new THREE.CanvasTexture(canvasTex(64, 64, (x, w, h) => {
      x.fillStyle = '#050506'; x.fillRect(0, 0, w, h); x.strokeStyle = '#4d5157'; x.lineWidth = 8;
      x.beginPath(); for (const [x0, y0, x1, y1] of [[-32, 32, 32, -32], [0, 64, 64, 0], [32, 96, 96, 32], [-32, 32, 32, 96], [0, 0, 64, 64], [32, -32, 96, 32]]) { x.moveTo(x0, y0); x.lineTo(x1, y1); } x.stroke();
    }));
    mesh.colorSpace = THREE.SRGBColorSpace; mesh.wrapS = mesh.wrapT = THREE.RepeatWrapping; mesh.repeat.set(1 / 0.011, 1 / 0.016); mesh.anisotropy = 4;
    const bg = add(bgg, new THREE.MeshStandardMaterial({ map: mesh, roughness: 0.5, metalness: 0.2, envMapIntensity: 1 }), b, false);
    bg.position.set(0, G.y, 0);
    // black duct from the mouth back to the mesh
    const duct = [], di = [];
    for (let i = 0; i <= 96; i++) { const [x, y] = se(i / 96 * Math.PI * 2, 0.965); duct.push(x, y, GZ(x) - 0.004, x, y, GZ(x) - DEEP); if (i) { const a = i * 2; di.push(a - 2, a, a - 1, a, a + 1, a - 1); } }
    const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.Float32BufferAttribute(duct, 3)); dg.setIndex(di); dg.computeVertexNormals();
    add(dg, new THREE.MeshStandardMaterial({ color: 0x070707, roughness: 0.9, side: THREE.DoubleSide }), b, false).receiveShadow = false;
    // The star stands in the mouth of a deep round drum; the bars end at it.
    // They run a little past the surround and thin towards their tips.
    const RING = 0.106, hbar = [];
    for (let i = 0; i <= 24; i++) { const x = (i / 24 - 0.5) * 2 * G.a * 1.085; hbar.push(V(x, G.y, Math.max(GZ(x), zF(x, G.y) - 0.004) + 0.01)); }
    const front = hbar[12].z + 0.03;
    for (const s of [-1, 1]) {
      const run = [];
      for (let i = 0; i <= 14; i++) { const x = s * lerp(RING * 0.9, G.a * 1.085, i / 14); run.push(V(x, G.y, Math.max(GZ(x), zF(x, G.y) - 0.004) + 0.01)); }
      // a blade: two bright faces meeting in a ridge, its flat top going back
      const barGeo = sweep(run, [[0.015, -0.02], [0.016, 0.002], [0.004, 0.017], [-0.004, 0.017], [-0.016, 0.002], [-0.015, -0.02]].flatMap(([y, z]) => [[-y, z], [-y, z]]), false, true);
      const p = barGeo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, G.y + (p.getY(i) - G.y) * (1 - 0.34 * Math.abs(p.getX(i)) / (G.a * 1.085)));
      barGeo.computeVertexNormals();
      add(barGeo, m.chrome);
      const tip = add(new RoundedBoxGeometry(0.009, 0.0215, 0.036, 2, 0.0035), m.chrome, b, false); // its end is closed
      tip.position.copy(run.at(-1)).add(V(0, 0, -0.0025)); tip.rotation.y = Math.atan2(run.at(-1).z - run.at(-3).z, s * (run.at(-1).x - run.at(-3).x)) * -s;
    }
    const w = 0.0145, r = RING - w, H = front - G.z + DEEP;
    const star = add(mergeGeometries([starGeometry(r + w * 0.4, 0.021, 0.165).translate(0, 0, -0.012),
      ringGeometry([[r, -0.02], [r, -0.002], [r + 0.003, 0.003], [r + 0.008, 0.005], [RING - 0.001, 0.001], [RING, -0.004], [RING, -0.016], [RING - 0.004, -0.018]].reverse(), 80)
        .deleteAttribute('uv').toNonIndexed()]), m.chrome, b);
    star.position.set(0, G.y, front);
    const drum = add(new THREE.CylinderGeometry(r + 0.004, r + 0.004, H, 64, 1, true).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x0c0d0e, roughness: 0.8, metalness: 0, side: THREE.DoubleSide }), b, false);
    drum.position.set(0, G.y, front - 0.012 - H / 2);

    // ---------- lamps ----------
    // vertical flutes: a soft sawtooth ramp per flute, as on the period lens
    // the pattern is on the face below; the glass itself only adds its shine
    const lensMat = new THREE.MeshPhysicalMaterial({ color: 0xe7eff4, roughness: 0.03, transparent: true, opacity: 0.10, clearcoat: 1, depthWrite: false });
    const lamp = (R, reflMat, x, y, out = 0.06) => {
      // the lamp sits proud of the fender face in a short chrome cup
      let zf = zF(x, y);
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; zf = Math.max(zf, zF(x + Math.cos(a) * (R + 0.012), y + Math.sin(a) * (R + 0.012))); }
      const g = new THREE.Group();
      g.position.set(x, y, zf + 0.004); g.rotation.y = Math.sign(x) * out; b.add(g);
      const lip = R < 0.06 ? 0.006 : 0.012, cup = new THREE.CylinderGeometry(R + lip, R + lip + 0.002, 0.12, 40, 1, true); cup.rotateX(Math.PI / 2); cup.translate(0, 0, -0.06);
      if (R < 0.06) add(cup, m.chrome, g, false);
      // shallow bowl with the moulded pattern laid over it from the front
      const small = R < 0.06, pr = [];
      if (!small) for (let i = 0; i <= 6; i++) { const r = (i / 6) * R; pr.push(new THREE.Vector2(r, -0.008 * (r / R) ** 2)); }
      // the indicator is a blunt cone of glass moulded in steps
      else for (let i = 0; i <= 28; i++) { const u = i / 28; pr.push(new THREE.Vector2(u * R, 0.027 * (1 - u ** 1.5) + (i % 4 < 2 ? 0.0011 : 0) * (u < 0.97 ? 1 : 0))); }
      const face = new THREE.LatheGeometry(pr.reverse(), 48); face.rotateX(Math.PI / 2);
      { const p = face.attributes.position, uv = face.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / (2 * R) + 0.5, p.getY(i) / (2 * R) + 0.5); }
      reflMat.side = THREE.DoubleSide; reflMat.emissiveMap = reflMat.map;
      add(face, reflMat, g, false).position.z = -0.003;
      const D = small ? 0.034 : 0.012, SR = (R * R + D * D) / (2 * D);
      const lens = add(new THREE.SphereGeometry(SR, 64, 14, 0, Math.PI * 2, 0, Math.asin(R / SR)), lensMat, g, false);
      lens.userData.lens = true;
      const { position, uv } = lens.geometry.attributes;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i) / (2 * R) + 0.5, position.getZ(i) / (2 * R) + 0.5);
      const seal = add(new THREE.TorusGeometry(small ? R - 0.001 : R - 0.0135, small ? 0.0024 : 0.0018, 6, 48), small ? m.chrome : m.rubber, g, false);
      seal.position.z = -0.005;
      lens.rotation.x = Math.PI / 2; lens.position.z = D - SR - 0.006; lens.renderOrder = 3;
      if (R > 0.06) {
        // The bezel, as photographed: a raised ring round the glass, a groove,
        // and a broad flare whose edge lies on the wing all the way round.
        const N = 72, ring = [[-0.0125, -0.0065], [-0.0095, -0.001], [-0.0075, 0.001], [-0.0065, 0.001], [-0.005, 0.0045], [-0.0015, 0.008], [0.002, 0.0075], [0.0035, 0.004], [0.0045, 0.0028]];
        const K = 9, rows = ring.length + K + 1, pos = [], idx = [], ct = Math.cos(g.rotation.y), st = Math.sin(g.rotation.y), gz = g.position.z, E = R + 0.0215;
        for (let i = 0; i <= N; i++) {
          const a = i / N * Math.PI * 2, c = Math.cos(a), d = Math.sin(a);
          let land = -0.03;
          for (let k = 0; k < 6; k++) land = clamp((zF(x + c * E * ct + land * st, y + d * E) - gz + c * E * st) / ct, -0.05, -0.004);
          for (const [q, z] of ring) pos.push(c * (R + q), d * (R + q), z);
          for (let k = 1; k <= K; k++) { const u = k / K, r = lerp(R + 0.0045, E, 1 - (1 - u) ** 1.7); pos.push(c * r, d * r, lerp(0.0028, land, u ** 1.45)); }
          pos.push(c * (E - 0.001), d * (E - 0.001), land - 0.012);
          if (i) for (let k = 0; k < rows - 1; k++) { const p = (i - 1) * rows + k, q = p + rows; idx.push(p, p + 1, q, q, p + 1, q + 1); }
        }
        const bezel = new THREE.BufferGeometry(); bezel.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); bezel.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
        bezel.setIndex(idx); bezel.computeVertexNormals();
        { const n = bezel.attributes.normal; for (let k = 0; k < rows; k++) { const j = N * rows + k, v = V(n.getX(k) + n.getX(j), n.getY(k) + n.getY(j), n.getZ(k) + n.getZ(j)).normalize(); n.setXYZ(k, v.x, v.y, v.z); n.setXYZ(j, v.x, v.y, v.z); } }
        add(bezel, m.chrome, g);
      } else { // the indicator stands on a flared chrome foot
        const foot = new THREE.LatheGeometry([[R - 0.001, -0.004], [R + 0.003, -0.002], [R + 0.0055, -0.007], [R + 0.008, -0.016], [R + 0.0115, -0.026]].map(([a, z]) => new THREE.Vector2(a, z)).reverse(), 40); foot.rotateX(Math.PI / 2);
        add(foot, m.chrome, g);
      }
      return g;
    };
    this.parts = {};
    this.lampFront = [];
    for (const s of [-1, 1]) {
      const H = LAMP.head, T = LAMP.turn;
      this.lampFront.push(lamp(H.r - 0.004, m.head, H.x * s, H.y));
      // front indicators: clear lenses (amber only from June 1961)
      const indicator = lamp(T.r - 0.004, m.turn, T.x * s, T.y, 0.15);
      this.parts['front'+s] = [this.lampFront.at(-1),indicator];
      // tail lamp: a tall chrome housing on the end of each rear fender
      const tg = new THREE.Group();
      this.parts['rear'+s] = [tg];
      { const h = mount(tg, 0.660 * s, 0.557, false), n = h.n.clone(); n.x *= 0.12; n.y = 0.24; tg.lookAt(h.p.clone().add(n)); }
      // an oval chrome frame on a rubber seal; in it one straight-sided glass,
      // moulded red, clear and red, held by a chrome cap above and below
      const oval = (y) => 0.0555 * (1 - Math.min(1, Math.abs(y - 0.004) / 0.121) ** 3) ** 0.42, half = (y) => 0.0355 - 0.024 * y;
      const slab = (grow, depth, bevel, mat, z, cast = false) => {
        // the same oval, larger or smaller all round
        const sh = new THREE.Shape(), K = 40, kx = 1 + grow / 0.0555, ky = 1 + grow / 0.121;
        for (let i = 0; i < 2 * K; i++) {
          const t = -0.121 * Math.cos(i / K * Math.PI), x = oval(0.004 + t) * kx * (i > K ? -1 : 1);
          sh[i ? 'lineTo' : 'moveTo'](x, 0.004 + t * ky);
        }
        sh.closePath();
        const geo = toCreasedNormals(new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 4 }), 0.7);
        const o = add(geo, mat, tg, cast); o.position.z = z; return o;
      };
      slab(0.0015, 0.012, 0.004, m.rubber, -0.03);
      slab(0, 0.030, 0.008, m.chrome, -0.032, true);
      // a dark groove between the rim and the plate the glass sits on
      slab(-0.0075, 0.027, 0.004, m.rubber, -0.0243); slab(-0.0095, 0.027, 0.004, m.chrome, -0.0225);
      // the glass bulges out of its frame, one curve through all three colours;
      // the caps carry the curve on and close it
      const glass = (y0, y1, mat, cap = 0) => {
        const g = new THREE.PlaneGeometry(2, 1, 28, 14), ax = new Float32Array(29 * 15 * 4), p = g.attributes.position, uv = g.attributes.uv;
        for (let i = 0; i < p.count; i++) {
          const u = p.getX(i), v = p.getY(i) + 0.5, y = lerp(y0, y1, v), k = cap > 0 ? v : cap < 0 ? 1 - v : 0;
          const x = (cap ? lerp(half(cap > 0 ? y0 : y1), 0.027, k * k) : half(y)) * u;
          // two faces meeting in a crease down the middle, rounded off at the sides
          const z = 0.002 + (cap ? 0.049 : 0.046) * (1 - Math.abs(u) ** 6) ** 0.5 * (1 - 0.24 * Math.abs(u)) * Math.sqrt(Math.max(0, 1 - k * k));
          p.setXYZ(i, x, y, z); uv.setXY(i, x, y); ax.set([1, 0, 0, z], i * 4);
        }
        if (!cap) g.setAttribute('tangent', new THREE.BufferAttribute(ax, 4)); // which way is across, for looking into the lamp
        g.computeVertexNormals(); add(g, mat, tg, false);
      };
      glass(0.0065, 0.074, m.tail); glass(-0.0302, 0.0057, m.clearLens); glass(-0.080, -0.031, m.tail);
      glass(0.074, 0.110, m.chrome, 1); glass(-0.104, -0.080, m.chrome, -1);
      (this.tailLamps = this.tailLamps || []).push(tg);
    }

    // ---------- bumpers ----------
    // Overrider, from the side a hook: a blade that hugs the bumper at its
    // waist and curls outwards at the cut-off top and at the foot.
    const overrider = (dir) => {
      const pos = [], idx = [], N = 34, H = dir > 0 ? 0.124 : 0.132;
      for (let j = 0; j <= N; j++) {
        const v = clamp(-Math.cos(j / N * Math.PI) * 1.02, -1, 1), up = Math.max(0, v), dn = Math.max(0, -v);
        const end = 1 - Math.sqrt(1 - clamp((Math.abs(v) - 0.86) / 0.14, 0, 1) ** 2), tip = j === 0 || j === N ? 1 : 0;
        const w = 0.0265 - 0.0085 * up ** 1.4 - 0.003 * dn - 0.0085 * end, f = 0.034 + 0.044 * up ** 1.7 + 0.016 * dn ** 1.6 - 0.018 * end, back = lerp(-0.03, f - 0.05, Math.max(up, dn * 0.6) ** 0.8);
        const half = [[0, f + 0.0012], [w * 0.5, f + 0.0009], [w - 0.0075, f], [w - 0.0042, f - 0.0006], [w - 0.0012, f - 0.0034], [w, f - 0.008], [w * 1.03, lerp(f - 0.008, back, 0.4)], [w * 1.08, back]];
        for (const [x, z] of [...half.slice(1).reverse().map(([x, z]) => [-x, z]), ...half]) pos.push(x * (1 - 0.25 * tip), v * H, (tip ? lerp(back, z, 0.75) : z) * dir);
      }
      const W = 15;
      // close both ends down the middle
      for (const j of [N, 0]) for (let i = 0; i < W; i++) { const a = (j * W + i) * 3; pos.push(0, pos[a + 1], pos[a + 2]); }
      const strip = (p, q) => { for (let i = 0; i < W - 1; i++) { const a = p * W + i, c = q * W + i; idx.push(...(dir > 0 ? [a, a + 1, c, a + 1, c + 1, c] : [a, c, a + 1, a + 1, c, c + 1])); } };
      strip(N, N + 1); strip(N + 2, 0);
      for (let j = 0; j < N; j++) for (let i = 0; i < W - 1; i++) { const a = j * W + i, c = a + W; idx.push(...(dir > 0 ? [a, a + 1, c, a + 1, c + 1, c] : [a, c, a + 1, a + 1, c, c + 1])); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
    };
    const bumper = (front) => {
      const first = b.children.length;
      const y = front ? 0.364 : 0.44, pts = [];
      // Form the chrome blade from plan-view stations. Ray casting here
      // used to send the rear corners through the gap between the wings.
      const stations = front
        ? [[0, 2.235], [0.36, 2.218], [0.55, 2.198], [0.69, 2.18], [0.782, 2.115], [0.808, 1.99], [0.808, 1.87]]
        : [[0, -2.01], [0.35, -2], [0.55, -1.985], [0.696, -1.957], [0.775, -1.905], [0.802, -1.83], [0.803, -1.7]];
      const path = new THREE.CatmullRomCurve3(stations.slice(1).reverse().map(([x,z]) => V(-x,y,z))
        .concat(stations.map(([x,z]) => V(x,y,z))));
      pts.push(...path.getPoints(96));
      // a rolled section, round on its face; the middle piece is slimmer and is
      // held by a clamp at each end
      const roll = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2, c = Math.cos(a), q = Math.sin(a); return [Math.sign(c) * Math.abs(c) ** 0.86 * 0.033, Math.sign(q) * Math.abs(q) ** 0.86 * (front ? 0.046 : 0.054)]; });
      const blade = sweep(pts, roll);
      if (front) { const p = blade.attributes.position, zc = 2.226; for (let i = 0; i < p.count; i++) { const q = 1 - smooth(0.385, 0.41, Math.abs(p.getX(i))), k = 1 - 0.2 * q; if (k < 1) p.setXYZ(i, p.getX(i), y - 0.012 * q + (p.getY(i) - y) * k, zc + (p.getZ(i) - zc) * k); } blade.computeVertexNormals(); }
      add(blade, m.chrome);
      for (const e of [pts[0], pts[pts.length - 1]]) {
        const cap = add(new THREE.SphereGeometry(1, 14, 10), m.chrome, b, false);
        cap.scale.set(0.032, 0.045, 0.032); cap.position.copy(e);
      }
      for (const s of [-1, 1]) {
        // overriders: about 0.25 m tall, from below the bumper to grille height
        const x = (front ? 0.555 : 0.385) * s, zb = front ? 2.212 : -2.017, yc = front ? 0.41 : 0.502;
        const o = add(overrider(front ? 1 : -1), m.chrome);
        o.position.set(x, yc, zb);
        const foot = add(new RoundedBoxGeometry(0.066, front ? 0.1 : 0.116, 0.074, 3, 0.012), m.chrome, b, false); // the flange it is bolted through
        foot.position.set(x, y, front ? 2.198 : -1.9935); this.variant(foot, (h) => h.overriders);
        this.variant(o, (h) => h.overriders);
        if (front) { // slim bands where the blade is bolted through
          const band = add(new RoundedBoxGeometry(0.018, 0.096, 0.064, 2, 0.006), m.chrome, b, false);
          band.scale.y = 0.84; band.position.set(0.235 * s, y - 0.012, 2.223);
          continue;
        }
        { // the end pieces overlap the long middle one: two rolled seams
          for (const [bx, w] of [[0.462, 0.034], [0.437, 0.012]]) { const seam = add(new RoundedBoxGeometry(w, 0.114, 0.074, 3, 0.012), m.chrome, b, false); seam.position.set(bx * s, y, -1.9935); }
        }
        { // licence-plate lamp on the inner face (from July 1957)
          // an oval moulded onto the horn, its little window facing the plate
          const shell = add(new THREE.CapsuleGeometry(0.017, 0.032, 6, 18).scale(0.62, 1, 1), m.chrome, b, false), eye = add(new THREE.CapsuleGeometry(0.0105, 0.026, 5, 14).scale(0.4, 1, 1), m.clearLens, b, false);
          shell.position.set(x - s * 0.021, yc + 0.055, zb + 0.012); eye.position.set(x - s * 0.0295, yc + 0.055, zb + 0.012);
          for (const o of [shell, eye]) { o.rotation.x = 0.12; this.variant(o, (h) => h.guardLamps); }
        }
      }
      this.parts[front ? 'front' : 'rear'] = b.children.slice(first);
      return pts;
    };
    bumper(true); bumper(false);

    // plates (French black plates, Alpes-Maritimes '06')
    this.plates = { 1957: plateTexture('1957 SL 06') };
    const plateMat = new THREE.MeshStandardMaterial({ map: this.plates[1957], roughness: 0.4, metalness: 0.2 });
    this.plateMat = plateMat;
    const pf = add(new THREE.PlaneGeometry(0.46, 0.1), plateMat, b, false);
    this.parts.front.push(pf);
    pf.position.set(0, 0.335, 2.268);
    this.rearPlate = plateMat.clone();
    this.rearPlate.emissiveMap = plateMat.map;
    this.rearPlate.emissive.set(0xffe5bb);
    this.rearPlate.emissiveIntensity = 0;
    const pr = add(new THREE.PlaneGeometry(0.46, 0.1), this.rearPlate, b, false);
    // the boot panel leans forward here: tilt the plate to lie on it
    const pTilt = Math.atan2(zR(0, 0.65) - zR(0, 0.55), 0.1);
    pr.position.set(0, 0.6, Math.min(zR(0, 0.55), zR(0, 0.65)) - 0.012); pr.rotation.set(pTilt, Math.PI, 0);

    // ---------- shut lines ----------
    // a gap swallows light: no gloss on it, and no thickness to catch a highlight
    const gapMat = new THREE.MeshStandardMaterial({ color: 0x0b0a09, roughness: 1, envMapIntensity: 0, side: THREE.DoubleSide, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -30 });
    // From afar the gap is thinner than a pixel and would break up into dots:
    // keep it a pixel wide and let it fade by the same measure instead.
    // (the normals of a swept tube point inwards, hence the minus)
    gapMat.customProgramCacheKey = () => 'gap';
    gapMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vThin;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          { float px = -(modelViewMatrix * vec4(position, 1.0)).z * 0.0032 / projectionMatrix[1][1];
            float wide = max(0.0014, px * 0.8); vThin = min(1.0, 0.0015 / wide); transformed -= normal * (wide - 0.0025); }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vThin;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vThin;');
    };
    const faint = gapMat.clone(); faint.onBeforeCompile = gapMat.onBeforeCompile; faint.customProgramCacheKey = gapMat.customProgramCacheKey; faint.opacity = 0.16;
    const line = (pts, closed = false) => add(sweep(pts, circle(0.0025, 7), closed), gapMat, b, false);
    // polygon with rounded corners (quadratic fillets), in any 2D frame
    const roundPoly = (P, r, closed, n = 8) => {
      const out = [], N = P.length;
      for (let i = 0; i < N; i++) {
        const p = P[i];
        if (!closed && (i === 0 || i === N - 1)) { out.push(p); continue; }
        const a = P[(i - 1 + N) % N], c = P[(i + 1) % N];
        const da = Math.hypot(a[0] - p[0], a[1] - p[1]), dc = Math.hypot(c[0] - p[0], c[1] - p[1]);
        const ra = Math.min(r, da / 2) / da, rc = Math.min(r, dc / 2) / dc;
        const t0 = [p[0] + (a[0] - p[0]) * ra, p[1] + (a[1] - p[1]) * ra], t1 = [p[0] + (c[0] - p[0]) * rc, p[1] + (c[1] - p[1]) * rc];
        for (let k = 0; k <= n; k++) { const t = k / n, u = 1 - t; out.push([u * u * t0[0] + 2 * u * t * p[0] + t * t * t1[0], u * u * t0[1] + 2 * u * t * p[1] + t * t * t1[1]]); }
      }
      return out;
    };
    // densify a 2D path so projected lines follow the curvature
    const dense = (P, closed, step = 0.03) => {
      const out = [], N = P.length, M = closed ? N : N - 1;
      for (let i = 0; i < M; i++) {
        const a = P[i], c = P[(i + 1) % N], k = Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / step));
        for (let j = 0; j < k; j++) out.push([lerp(a[0], c[0], j / k), lerp(a[1], c[1], j / k)]);
      }
      if (!closed) out.push(P[N - 1]);
      return out;
    };
    // bonnet and boot lid outlines from the drawing's top view (x, z)
    const onTop = (P) => P.map(([x, z]) => V(x, yT(x, z) + 0.002, z));
    line(onTop(dense(roundPoly([[-0.57, 0.66], [0.57, 0.66], [0.492, 1.65], [0.456, 1.984], [0.3, 2.036], [0.2, 2.071], [0.1, 2.091], [-0.1, 2.091], [-0.2, 2.071], [-0.3, 2.036], [-0.456, 1.984], [-0.492, 1.65]], 0.06, true), true)), true);
    line(onTop(dense(roundPoly([[-0.575, -1.03], [0.575, -1.03], [0.495, -1.79], [0.22, -1.848], [-0.22, -1.848], [-0.495, -1.79]], 0.1, true), true)), true);
    for (const s of [-1, 1]) {
      // door: front and rear edges with a rounded bottom (side view, z / y)
      const dp = dense(roundPoly([[0.695, 0.8], [0.727, 0.73], [0.75, 0.6], [0.757, 0.345], [-0.235, 0.345], [-0.335, 0.6], [-0.35, 0.86]], 0.1, false), false, 0.025);
      line(dp.filter(([z, y]) => { const x = xS(y, z); return x !== 0.86 && x > 0.6; }).map(([z, y]) => V(s * (xS(y, z) + 0.002), y, z)));
      // the sill: joints in its cover, and round plugs over the jacking points
      { const on = (z, y) => V(s * (xS(y, z) + 0.0015), y, z), soft = (pts, closed) => add(sweep(pts, circle(0.0025, 6), closed), faint, b, false);
        for (const z of [-0.2, 0.566]) soft(Array.from({ length: 5 }, (_, i) => on(z, 0.263 + i * 0.019)));
        for (const z of [-0.383, 0.652]) soft(Array.from({ length: 28 }, (_, i) => on(z + 0.024 * Math.cos(i / 28 * 6.2832), 0.29 + 0.024 * Math.sin(i / 28 * 6.2832))), true); }
      // and on over the shoulder to the cockpit
      // In front it is stepped, as three photographs agree: up to the shoulder,
      // 12 cm back along the crease, where it is only a fine seam, then inwards.
      const shoulder = (z, t) => { const h = hitN(V(s * (0.64 + Math.cos(t) * 2), 0.75 + Math.sin(t) * 2, z), V(-s * Math.cos(t), -Math.sin(t), 0)); return h && h.p.clone().addScaledVector(h.n, 0.002); };
      const run = (P) => dense(P, false, 0.02).map(([z, t]) => shoulder(z, t)).filter(Boolean);
      line(run([[0.695, 0.31], [0.69, 0.58]]));
      line(run([[0.572, 0.6], [0.562, 0.7], [0.542, 0.85], [0.524, 1.15]]).filter((p) => Math.abs(p.x) > 0.64));
      { const seam = gapMat.clone(); seam.onBeforeCompile = gapMat.onBeforeCompile; seam.customProgramCacheKey = gapMat.customProgramCacheKey; seam.opacity = 0.22;
        add(sweep(run([[0.69, 0.58], [0.572, 0.6]]), circle(0.0025, 7)), seam, b, false); }
      for (const z of [-0.35]) {
        const over = [];
        for (let k = 0; k <= 16; k++) {
          const t = 0.1 + k / 16 * 1.3, h = hitN(V(s * (0.64 + Math.cos(t) * 2), 0.75 + Math.sin(t) * 2, z), V(-s * Math.cos(t), -Math.sin(t), 0));
          if (h && h.p.y > (z > 0 ? 0.872 : 0.79) && Math.abs(h.p.x) > 0.64) over.push(h.p.clone().addScaledVector(h.n, 0.002));
        }
        if (over.length > 3) line(over);
      }
      // door handle
      // bow-type pull handle with its push button (recessed handles only came
      // in 1960): a grip standing off the door on two feet
      const hp = [];
      for (let i = 0; i <= 16; i++) {
        const u = i / 16, z = lerp(-0.17, -0.3, u);
        const out = 0.027 * Math.pow(Math.sin(Math.PI * u), 0.35), y = 0.737 - 0.007 * smooth(0.6, 1, u);
        hp.push(V(s * (xS(y, z) + 0.004 + out), y, z));
      }
      add(sweep(hp, rrect(0.012, 0.015, 8)), m.chrome, b, false);
      const xb = xS(0.728, -0.312), knob = new THREE.LatheGeometry([[0, 0.03], [0.009, 0.03], [0.0105, 0.028], [0.0115, 0.031], [0.0145, 0.031], [0.0165, 0.027], [0.0165, 0.006], [0.021, 0.004], [0.022, -0.004]].reverse().map(([r, h]) => new THREE.Vector2(r, h)), 24);
      const btn = add(knob, m.chrome, b, false);
      btn.rotation.z = -s * Math.PI / 2; btn.position.set(s * xb, 0.728, -0.312);
      const toe = add(new THREE.SphereGeometry(0.0105, 14, 10), m.chrome, b, false); toe.scale.set(0.7, 1, 1); toe.position.set(s * (xS(0.737, -0.172) + 0.006), 0.737, -0.172);
    }
    // blue enamel roundel on the nose of the bonnet bulge
    {
      const h = hitN(V(0, 5, 1.94), V(0, -1, 0)), badge = new THREE.Group();
      const disc = add(new THREE.CylinderGeometry(0.028, 0.029, 0.004, 40).rotateY(Math.PI / 2).rotateX(Math.PI / 2), new THREE.MeshPhysicalMaterial({ map: enamelBadge(), roughness: 0.3, metalness: 0.25, clearcoat: 1 }), badge, false);
      add(starGeometry(0.0158, 0.0028, 0.2), m.chrome, badge, false).position.z = 0.0021;
      add(new THREE.TorusGeometry(0.028, 0.0018, 6, 32), m.chrome, badge, false).position.z = 0.002;
      badge.position.copy(h.p).addScaledVector(h.n, 0.002); badge.lookAt(h.p.clone().add(h.n)); b.add(badge);
      (this.parts.bonnet ||= []).push(badge);
    }
    // trunk handle + badge
    const th = add(new RoundedBoxGeometry(0.035, 0.032, 0.068, 3, 0.012), m.chrome, b, false);
    th.rotation.x = -0.49; th.position.set(0, yT(0, -1.785) + 0.01, -1.785);
    // until July 1957 two upright lamps stood either side of the plate
    for (const s of [-1, 1]) {
      const pl = new THREE.Group(); pl.position.copy(pr.position); pl.position.x = s * 0.262; pl.rotation.x = pr.rotation.x; b.add(pl);
      add(new RoundedBoxGeometry(0.04, 0.142, 0.03, 3, 0.012), m.rubber, pl, false);
      add(new RoundedBoxGeometry(0.036, 0.13, 0.05, 4, 0.016), m.chrome, pl, false).position.z = -0.024;
      add(new THREE.SphereGeometry(0.01, 12, 8), m.chrome, pl, false).position.set(0, 0.066, -0.02);
      this.variant(pl, (h) => h.plateLamps);
    }
    // from August 1960 the boot handle lay flush in a round dish
    {
      const h = hitN(V(0, 5, -1.785), V(0, -1, 0)), dish = new THREE.Group();
      dish.position.copy(h.p); dish.lookAt(h.p.clone().add(h.n)); b.add(dish);
      add(new THREE.TorusGeometry(0.031, 0.004, 8, 36), m.chrome, dish, false);
      add(new THREE.CircleGeometry(0.031, 32), m.darkChrome, dish, false).position.z = 0.0015;
      add(new RoundedBoxGeometry(0.05, 0.013, 0.008, 2, 0.003), m.chrome, dish, false).position.z = 0.003;
      this.variant(dish, (q) => q.recessed); this.variant(th, (q) => !q.recessed);
    }
    const filler = new THREE.Group();
    { const h = mount(filler, -0.505, 0.548, false); filler.lookAt(h.p.clone().add(V(0, 0.28, -1))); filler.translateZ(0.014); }
    // a flat milled cap standing off the panel on a folded rubber neck
    const turned = (pts, mat, seg = 40) => add(new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)).reverse(), seg).rotateX(Math.PI / 2), mat, filler, false);
    turned([[0.041, -0.05], [0.041, 0], [0.038, 0.005], [0.041, 0.011], [0.037, 0.017], [0.039, 0.028]], m.rubber);
    const milled = turned([[0.0385, 0.026], [0.0395, 0.03], [0.0395, 0.045], [0.036, 0.049], [0.02, 0.051], [0.018, 0.054], [0, 0.0555]], m.chrome, 96);
    { const p = milled.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const r = Math.hypot(p.getX(i), p.getY(i)); if (r > 0.037 && Math.round(Math.atan2(p.getY(i), p.getX(i)) / Math.PI * 48) & 1) { p.setX(i, p.getX(i) * 0.96); p.setY(i, p.getY(i) * 0.96); } } milled.geometry.computeVertexNormals(); }
    // boot lid: chrome star roundel and the '190 SL' script above the plate
    const onLid = (g, z, up) => {
      const hh = hitN(V(0, 5, z), V(0, -1, 0)), d = add(g, m.chrome, b, false);
      d.position.copy(hh.p).addScaledVector(hh.n, up);
      // read from behind: across the car, its top towards the cockpit
      const zx = hh.n.clone().normalize(), xx = V(-1, 0, 0), yy = zx.clone().cross(xx).normalize();
      xx.copy(yy).cross(zx).normalize();
      d.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xx, yy, zx));
      return d;
    };
    onLid(scriptGeometry(0.285), -1.715, 0.004);
    onLid(ringStar(0.066, 0.0062, 0.009), -1.61, 0.0015);
    // chrome frame round the front plate (from July 1957)
    const pz = 2.262;
    for (const [w, h, x, y] of [[0.48, 0.012, 0, 0.416], [0.48, 0.012, 0, 0.304], [0.012, 0.12, 0.236, 0.36], [0.012, 0.12, -0.236, 0.36]]) {
      const surround = add(new THREE.BoxGeometry(w, h, 0.01), m.chrome, b, false);
      surround.position.set(x, y, pz);
      this.parts.front.push(surround);
    }
    // chrome strip along the top of each door, from gap to gap
    for (const s of [-1, 1]) {
      const dp = [];
      for (let i = 0; i <= 20; i++) { const z = lerp(0.522, -0.338, i / 20); const hh = hitN(V(s * 0.707, 5, z), V(0, -1, 0)); dp.push(V(s * 0.707, hh.p.y + 0.004, z)); }
      this.variant(add(sweep(dp, rrect(0.034, 0.008, 8)), m.chrome, b, false), (h) => h.doorChrome);
    }
    // side mirror
    const mirrorStart = b.children.length;
    // Placed from two photographs: a trumpet foot on the shoulder of the wing,
    // a straight stalk, and a teardrop head that is taller at its outer end.
    const JOINT = V(0.898, 0.942, 0.653), mir = new THREE.Group();
    mir.position.set(0.878, 0.957, 0.622); mir.rotation.y = 0.2; b.add(mir);
    { const seat = hitN(JOINT, V(0.764, 0.818, 0.682).sub(JOINT).normalize()), way = JOINT.clone().sub(seat.p), L = way.length(); way.normalize();
      const stalk = new THREE.LatheGeometry([[0.0245, -0.016], [0.0225, -0.004], [0.0185, 0.008], [0.0138, 0.02], [0.0098, 0.034], [0.0072, 0.05], [0.0062, 0.07], [0.0054, L], [0.0001, L + 0.004]].map(([r, y]) => new THREE.Vector2(r, y)), 24);
      const at = add(stalk, m.chrome, b); at.position.copy(seat.p); at.quaternion.setFromUnitVectors(V(0, 1, 0), way); }
    const joint = add(new THREE.CapsuleGeometry(0.0085, 0.016, 6, 14).rotateX(Math.PI / 2), m.chrome, b, false); joint.position.copy(JOINT).add(V(0, 0, 0.002));
    const sq = (q) => Math.sign(q) * Math.abs(q) ** 0.62;
    const rim = (c, d, r = 1) => { const X = sq(c) * r; return [X * 0.055, sq(d) * r * lerp(0.021, 0.043, (X + 1) / 2)]; };
    const back = new THREE.SphereGeometry(1, 56, 20, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2);
    { const p = back.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const z = p.getZ(i), q = Math.hypot(p.getX(i), p.getY(i)) || 1, [X, Y] = rim(p.getX(i) / q, p.getY(i) / q, Math.sqrt(1 - Math.max(0, z) ** 2.5));
        p.setXYZ(i, X, Y, z * 0.036 - 0.015);
      }
      back.computeVertexNormals(); }
    add(back, m.chrome, mir);
    // the glass: the same outline a little smaller, facing back
    const pane = (k, z) => {
      const pos = [0, 0, z], uv = [0.5, 0.5], idx = [], nor = [0, 0, -1];
      for (let i = 0; i <= 48; i++) { const a = i / 48 * Math.PI * 2, [X, Y] = rim(Math.cos(a), Math.sin(a)); pos.push(X * k, Y * k, z); nor.push(0, 0, -1); uv.push(0.5 - X * k / 0.11, 0.5 + Y * k / 0.086); if (i) idx.push(0, i + 1, i); }
      const o = new THREE.BufferGeometry(); o.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); o.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); o.setIndex(idx); return o;
    };
    add(pane(0.96, -0.0155), m.mirrorGlass, mir, false);
    // The driver's mirror looks down the left edge of the rear view.
    const mirrorFace = pane(0.95, -0.0165), coords = mirrorFace.attributes.uv;
    for (let i = 0; i < coords.count; i++) coords.setXY(i, 0.035 + coords.getX(i) * 0.25, 0.3 + coords.getY(i) * 0.4);
    this.sideMirror = add(mirrorFace, new THREE.MeshBasicMaterial({ color: 0xdde6e6 }), mir, false);
    this.sideMirror.visible = false;
    this.parts.mirror = b.children.slice(mirrorStart);
    // exhaust
    const pipe = [V(0.5, 0.3, -1.6), V(0.49, 0.265, -1.47), V(0.49, 0.235, -1.34)];
    add(sweep(pipe, circle(0.025, 12)), m.darkChrome, b, false);
    const ex = add(new THREE.CylinderGeometry(0.026, 0.026, 0.34, 24, 1, true), m.brushed, b, false);
    ex.rotation.set(Math.PI / 2, 0, 0.2); ex.position.set(0.535, 0.305, -1.735);
    const bore = add(new THREE.CylinderGeometry(0.024, 0.024, 0.33, 24), m.black, b, false);
    bore.position.copy(ex.position); bore.rotation.copy(ex.rotation);

    // silencer across the car under the boot floor
    const box = add(new THREE.CapsuleGeometry(0.075, 0.34, 6, 20).rotateZ(Math.PI / 2), m.steel, b, false);
    box.scale.set(1, 0.7, 1.2); box.position.set(0.2, 0.255, -1.5);

    // chrome sill strip between the arches, and stone guards ahead of the rear wheels
    // polished sheet: it mirrors the road beside it, softened by years of grit
    for (const s of [-1, 1]) {
      const sp = [];
      for (let i = 0; i <= 24; i++) { const z = lerp(AXLE_F - 0.345, AXLE_R + 0.52, i / 24); sp.push(V(s * (xS(0.27, z) + 0.004), 0.27, z)); }
      add(sweep(sp, rrect(0.004, 0.011, 6)), m.chrome, b, false);
      // stone guard, traced from side photographs: level along the arch, up to
      // a rounded peak, straight down and out along the sill in a small curve
      const edge = [[0.343, 0.366], [0.37, 0.367], [0.4, 0.375], [0.43, 0.396], [0.458, 0.424], [0.478, 0.44], [0.49, 0.443], [0.501, 0.437], [0.507, 0.42], [0.5085, 0.38], [0.51, 0.335], [0.516, 0.305], [0.53, 0.286], [0.553, 0.277]];
      const top = new THREE.CatmullRomCurve3(edge.map(([q, y]) => V(0, y, AXLE_R + q)), false, 'centripetal').getPoints(52);
      const NV = 7, gp = [], gi = [], lip = [];
      top.forEach(({ y: yt, z }) => {
        for (let j = 0; j <= NV; j++) { const y = lerp(0.262, yt, j / NV); gp.push(s * (xS(y, z) + 0.005), y, z); }
        lip.push(V(s * (xS(yt, z) + 0.005), yt, z));
      });
      for (let i = 0; i < top.length - 1; i++) for (let j = 0; j < NV; j++) {
        const a0 = i * (NV + 1) + j, a1 = a0 + NV + 1;
        if (s < 0) gi.push(a0, a0 + 1, a1, a1, a0 + 1, a1 + 1); else gi.push(a0, a1, a0 + 1, a1, a1 + 1, a0 + 1);
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
      gg.setIndex(gi); gg.computeVertexNormals();
      add(gg, m.brushed, b, false);
      add(sweep(lip, circle(0.0042, 8)), m.chrome, b, false);
    }

    // everything from here to the wheels belongs to the cabin
    b = cab;
    // leather cover over the folded-top well behind the seats
    const well = add(new RoundedBoxGeometry(1.1, 0.06, 0.46, 3, 0.025), m.leather, fr, false);
    well.position.set(0, 0.835, -0.8);
    this.well = well;

    // ---------- windscreen ----------
    const screenFrom = b.children.length;
    const wsGeo = new THREE.BufferGeometry();
    const wsPos = [], wsIdx = [], NU = 30, NV = 6;
    const wsPt = (u, v) => {
      const hw = lerp(0.665, 0.592, v);
      const x = u * hw, y = lerp(0.957 - 0.071 * u * u - 0.036 * u ** 6, 1.315 - 0.03 * u * u - 0.055 * u ** 8, v);
      const z = lerp(0.3, 0.0, v) - 0.09 * Math.pow(Math.abs(u), 3);
      return V(x, y, z);
    };
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { const p = wsPt((i / NU) * 2 - 1, j / NV); wsPos.push(p.x, p.y, p.z); }
    for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const a = j * (NU + 1) + i; wsIdx.push(a, a + 1, a + NU + 1, a + 1, a + NU + 2, a + NU + 1); }
    const wsUV = [];
    for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) wsUV.push(i / NU, j / NV);
    wsGeo.setAttribute('position', new THREE.Float32BufferAttribute(wsPos, 3)); wsGeo.setIndex(wsIdx); wsGeo.computeVertexNormals();
    wsGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wsUV, 2));
    this.windscreenGeo = wsGeo;
    add(wsGeo, m.glass, b, false).renderOrder = 2;
    const droplets = [], dr = rng(121);
    for (let i = 0; i < 1100; i++) {
      const u = dr() * 1.96 - 0.98, v = dr();
      // Leave two swept arcs clear.
      if ([-0.32, 0.32].some(x => u > x && Math.hypot((u-x)*0.7, v*0.42) < 0.41 && v > 0.07)) continue;
      const p = wsPt(u, v);
      droplets.push(p.x, p.y, p.z+0.002);
    }
    const drops = new THREE.BufferGeometry();
    drops.setAttribute('position', new THREE.Float32BufferAttribute(droplets,3));
    this.drops = new THREE.Points(drops, new THREE.PointsMaterial({ color: 0xe2f2ff, size: 0.004, transparent: true, opacity: 0.52, depthWrite: false }));
    this.drops.visible = false;
    this.drops.renderOrder = 4;
    cab.add(this.drops);
    const frame = [];
    for (let i = 0; i <= NU; i++) frame.push(wsPt((i / NU) * 2 - 1, 1));
    for (let j = NV; j >= 0; j--) frame.push(wsPt(1, j / NV));
    const fr2 = [];
    for (let j = 0; j <= NV; j++) fr2.push(wsPt(-1, j / NV));
    // bright metal frame, with the black seal of the glass inside it
    // round in section: a flat face would mirror one patch of sky all along it
    // and slim, the seal beside it is as wide again
    const out = (p) => V(p.x * 1.004, p.y + (p.y > 1.21 ? 0.003 : 0), p.z);
    add(sweep(frame.map(out), circle(0.0108, 16, 1, 1.45)), m.chrome);
    add(sweep(fr2.map(out), circle(0.0108, 16, 1, 1.45)), m.chrome);
    const bead = [...fr2, ...frame].map((p) => V(p.x * 0.979, p.y - (p.y > 1.21 ? 0.0145 : 0), p.z - 0.001));
    add(sweep(bead, rrect(0.021, 0.024, 6)), m.rubber, b, false);
    // the thin bright lip that holds the seal
    add(sweep([...fr2, ...frame].map((p) => V(p.x * 0.964, p.y - (p.y > 1.21 ? 0.0245 : 0), p.z + 0.004)), circle(0.0022, 6)), m.chrome, b, false);
    // the post: outside the bright frame stands a painted pillar, part of the
    // body, and a thin bright rail closes it at the back where the window meets it
    for (const s of [-1, 1]) {
      const rows = 14, sec = [[-0.004, -0.006], [0.0075, -0.002], [0.0135, -0.006], [0.021, -0.017], [0.0265, -0.03], [0.028, -0.041], [0.0235, -0.047], [0.004, -0.047]], K = sec.length;
      const pos = [], ix = [], rail = [];
      for (let j = 0; j <= rows; j++) {
        const t = j / rows, p = wsPt(s, t * 0.985), foot = Math.exp(-t * 9);  // it spreads a little where it grows out of the scuttle
        sec.forEach(([x, z]) => { const wide = 1.12 + foot * 0.35 - t * 0.12; pos.push(p.x + s * x * wide, p.y - (j ? 0 : 0.03) - (j === rows ? -z * 0.35 : 0), p.z + z * wide); });
        rail.push(V(p.x + s * 0.0265 * (1.12 + foot * 0.35 - t * 0.12), p.y - (j ? 0 : 0.03) - (j === rows ? 0.016 : 0), p.z - 0.05 * (1.12 + foot * 0.35 - t * 0.12)));
      }
      for (let j = 0; j < rows; j++) for (let k = 0; k < K; k++) { const a = j * K + k, c = j * K + (k + 1) % K; ix.push(...(s > 0 ? [a, a + K, c, c, a + K, c + K] : [a, c, a + K, c, c + K, a + K])); }
      for (let k = 1; k < K - 1; k++) { const o = rows * K; ix.push(...(s > 0 ? [o, o + k + 1, o + k] : [o, o + k, o + k + 1])); }
      const post = new THREE.BufferGeometry();
      post.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); post.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
      post.setIndex(ix); post.computeVertexNormals();
      add(post, m.paintPlain); add(sweep(rail, circle(0.0036, 8)), m.chrome, b, false);
    }
    const gasket = [];
    for (let i = 0; i <= NU; i++) {
      const p = wsPt(2 * i / NU - 1, 0);
      gasket.push(V(p.x, p.y - 0.019, p.z + 0.011));
    }
    add(sweep(gasket, rrect(0.042, 0.032, 10)), m.rubber, cab, false);
    const base = [];
    for (let i = 0; i <= NU; i++) { const p = wsPt((i / NU) * 2 - 1, 0); base.push(V(p.x, p.y + 0.016, p.z - 0.004)); }
    // a broad polished bar carries the glass above the scuttle
    add(sweep(base, rrect(0.034, 0.034, 10)), m.chrome);
    // seen from the seats the frame is black: the seal and the clamp strips
    add(sweep(base.map((p) => V(p.x * 0.985, p.y + 0.001, p.z - 0.010)), rrect(0.034, 0.037, 6)), m.rubber, b, false);
    add(sweep([...fr2, ...frame].map((p) => V(p.x * 0.982, p.y - (p.y > 1.21 ? 0.004 : 0), p.z - 0.017)), rrect(0.03, 0.012, 6)), m.rubber, b, false);
    // vent wings
    for (const s of [-1, 1]) {
      const p0 = wsPt(s, 0), p1 = wsPt(s, 0.85);
      const sh = new THREE.BufferGeometry();
      const q = [p0, p1, V(p0.x * 1.02, p0.y - 0.01, p0.z - 0.29)];
      sh.setAttribute('position', new THREE.Float32BufferAttribute(q.flatMap((v) => [v.x, v.y, v.z]), 3));
      sh.computeVertexNormals();
      const vw = add(sh, m.glass, b, false);
      vw.renderOrder = 2;
      this.vent = this.vent || []; this.vent.push(vw);
      this.vent.push(add(sweep([q[1], q[2], q[0]], circle(0.007, 6)), m.chrome));
    }
    // wipers
    this.wipers = [];
    this.wipeAxis = V(0, 0.24, 0.344).normalize();
    // both pivot right of their blades and rest to the car's left, up on the glass
    for (const u of [-0.32, 0.32]) {
      const point = (du, v, offset) => wsPt(u + du, v).add(V(0, 0, offset));
      const pivot = point(0, 0, 0.026);
      const arm = new THREE.Group();
      arm.position.copy(pivot);
      b.add(arm);
      this.wipers.push(arm);
      const at = (k, lift) => point(0.2 + 0.36 * k, 0.15 + 0.14 * k, lift).sub(pivot);
      const blade = Array.from({ length: 12 }, (_, i) => at(i / 11, 0.007));
      add(sweep(blade, rrect(0.008, 0.012, 6)), m.rubber, arm, false);
      add(sweep(blade.slice(1, -1).map(p => V(p.x, p.y + 0.002, p.z + 0.008)), circle(0.0034, 6)), m.chrome, arm, false);
      add(taper([point(0, 0.01, 0.03), point(0.05, 0.06, 0.032), point(0.2, 0.16, 0.026), point(0.38, 0.225, 0.018)].map(p => p.sub(pivot)), [0.0075, 0.0058, 0.0035, 0.0032]), m.chrome, arm, false);
      add(new THREE.CylinderGeometry(0.009, 0.012, 0.03, 16), m.chrome, b, false).position.copy(point(0, -0.03, 0.024));
    }
    // rear view mirror
    // on a chrome foot in the middle of the dash, steadied by a thin rod from the frame
    const barrel = (g, w) => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * (1 - 0.27 * (p.getX(i) / w) ** 2)); g.computeVertexNormals(); return g; };
    const pill = (w, h, d) => { const g = new THREE.BoxGeometry(w, h, d, 24, 8, 4), p = g.attributes.position, r = 0.01; for (let i = 0; i < p.count; i++) { const q = [w, h, d].map((s, k) => { const v = p.getComponent(i, k); return clamp(v, r - s / 2, s / 2 - r); }), e = V(p.getX(i) - q[0], p.getY(i) - q[1], p.getZ(i) - q[2]); if (e.length()) e.setLength(r); p.setXYZ(i, q[0] + e.x, q[1] + e.y, q[2] + e.z); } return g; };
    const rv = add(barrel(pill(0.178, 0.074, 0.03).translate(0, 0, 0.007), 0.091), m.chrome, b, false);
    // turned to the driver, and tipped up a little: it shows the road behind
    rv.position.set(0.045, 1.033, 0.092); rv.rotation.set(0.09, -0.34, 0, 'YXZ');
    const mirror = add(barrel(new THREE.PlaneGeometry(0.160, 0.057, 20, 1), 0.081), new THREE.MeshBasicMaterial({ color: 0xdde6e6 }), b, false);
    mirror.position.copy(V(0, 0, -0.0106).applyEuler(rv.rotation).add(rv.position));
    mirror.rotation.set(-0.09, Math.PI - 0.34, 0, 'YXZ');
    mirror.visible = false;
    this.mirror = mirror;
    // silvered glass for every other view, just behind the live picture
    const silver = add(mirror.geometry, m.silver, b, false);
    silver.position.copy(mirror.position); silver.position.z += 0.0004; silver.rotation.copy(mirror.rotation);
    { // the bright bezel round the glass: straight ends, bowed long sides, tight corners
      const W = 0.0838, H = 0.0322, half = (x) => H * (1 - 0.27 * (x / 0.091) ** 2), loop = [], C = 0.0045;
      for (let i = 0; i <= 16; i++) { const x = lerp(-W + C, W - C, i / 16); loop.push(V(x, half(x), 0)); }
      loop.push(V(W - C * 0.3, half(W) - C * 0.3, 0)); for (let i = 0; i <= 4; i++) loop.push(V(W, lerp(half(W) - C, C - half(W), i / 4), 0));
      loop.push(V(W - C * 0.3, C * 0.3 - half(W), 0)); for (let i = 16; i >= 0; i--) { const x = lerp(-W + C, W - C, i / 16); loop.push(V(x, -half(x), 0)); }
      loop.push(V(C * 0.3 - W, C * 0.3 - half(W), 0)); for (let i = 0; i <= 4; i++) loop.push(V(-W, lerp(C - half(W), half(W) - C, i / 4), 0));
      loop.push(V(C * 0.3 - W, half(W) - C * 0.3, 0));
      const rim = add(sweep(loop, circle(0.0037, 10), true, true), m.chrome, b, false);
      rim.position.copy(V(0, 0, -0.0104).applyEuler(rv.rotation).add(rv.position)); rim.rotation.copy(rv.rotation); }
    { // the dark seam between the glass and its frame
      const seam = add(barrel(new THREE.PlaneGeometry(0.1655, 0.0635, 20, 1), 0.083), m.rubber, b, false);
      seam.position.copy(V(0, 0, -0.0101).applyEuler(rv.rotation).add(rv.position)); seam.rotation.copy(mirror.rotation); }
    add(sweep([V(0, 0.95, 0.225), V(0, 0.968, 0.212), V(0.016, 0.99, 0.16), V(0.042, 1.027, 0.104)], circle(0.0068, 12)), m.chrome, b, false);
    add(new RoundedBoxGeometry(0.05, 0.012, 0.07, 3, 0.005), m.chrome, b, false).position.set(0, 0.958, 0.225);
    add(sweep([V(0, 0.965, 0.235), V(0, 1.13, 0.145), V(0, 1.313, 0.008)], circle(0.0025, 6)), m.chrome, b, false);
    for (const o of b.children.slice(screenFrom)) this.variant(o, (h) => !h.aero);
    { // the racing car's little curved screen, in front of the driver only
      const aero = new THREE.Group(), edge = [], N = 24, p = [], ix = []; b.add(aero);
      for (let i = 0; i <= N; i++) {
        const u = i / N * 2 - 1, x = 0.33 + 0.3 * u, z = 0.36 - 0.12 * u * u, y0 = 0.885, y1 = 1.045 - 0.1 * u ** 4;
        p.push(x, y0, z, x, y1, z - 0.085); edge.push(V(x, y1, z - 0.085));
        if (i) { const a = i * 2; ix.push(a - 2, a, a - 1, a, a + 1, a - 1); }
      }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix); g.computeVertexNormals();
      add(g, m.glass, aero, false).renderOrder = 2;
      add(sweep(edge, circle(0.004, 8)), m.chrome, aero, false);
      this.variant(aero, (h) => h.aero);
    }
    // windscreen corners in the cabin frame, for the glare on the glass:
    // lower left, lower right, upper right, upper left as the driver sees them
    this.wsCorners = [V(0.665, 0.94, 0.21), V(-0.665, 0.94, 0.21), V(-0.592, 1.24, -0.09), V(0.592, 1.24, -0.09)];
    // ---------- interior ----------
    const floor = add(new THREE.BoxGeometry(1.4, 0.02, 1.2), m.carpet, b, false);
    floor.position.set(0, 0.345, -0.36);
    for (const s of [-1, 1]) {
      const dp = add(new RoundedBoxGeometry(0.04, 0.52, 0.99, 2, 0.015), m.leather, b, false);
      dp.position.set(s * 0.702, 0.65, -0.235); // clear of the shell, which would hide it
      // padded top, a welt round the panel, and the chrome that is touched
      const cap = add(sweep([V(s * 0.691, 0.868, 0.2), V(s * 0.69, 0.89, 0.13), V(s * 0.69, 0.899, 0.02), V(s * 0.692, 0.902, -0.3), V(s * 0.687, 0.893, -0.72)], rrect(0.056, 0.074, 20)), m.leather, b, false); cap.receiveShadow = true;
      // piping round the edge of the panel, where it is tucked in
      const welt = roundPoly([[0.252, 0.405], [0.252, 0.862], [-0.715, 0.862], [-0.715, 0.405]], 0.03, true);
      add(sweep(welt.map(([z, y]) => V(s * 0.6815, y, z)), circle(0.0042, 8), true), m.leather, b, false);
      const X = (d) => s * (0.682 - d);
      // chrome that is touched: each on a stepped round plate, all as on the car
      const plate = (y, z, r) => { const g = new THREE.LatheGeometry([[0, 0.017], [0.45, 0.0165], [0.62, 0.014], [0.66, 0.009], [0.86, 0.008], [0.97, 0.005], [1, 0]].map(([a, h]) => new THREE.Vector2(a * r, h)).reverse(), 32);
        const o = add(g.rotateZ(s * Math.PI / 2), m.bright, b, false); o.position.set(X(0), y, z); };
      plate(0.708, 0.075, 0.022); plate(0.586, -0.004, 0.026); plate(0.728, -0.05, 0.022);
      // the latch lever lies forward, slim in the middle and turned up at its end
      add(taper([V(X(0.014), 0.708, 0.075), V(X(0.026), 0.706, 0.09), V(X(0.027), 0.704, 0.109), V(X(0.027), 0.707, 0.128), V(X(0.03), 0.714, 0.14)], [0.0085, 0.0075, 0.0052, 0.0062, 0.0045]), m.bright, b, false);
      // the lock: a ribbed bar across its plate
      { const bar = add(new RoundedBoxGeometry(0.011, 0.011, 0.031, 2, 0.004), m.bright, b, false); bar.position.set(X(0.019), 0.728, -0.05); }
      // the window winder: a cranked arm, thick at its boss, with a turning knob
      add(taper([V(X(0.012), 0.586, -0.004), V(X(0.031), 0.585, -0.004), V(X(0.035), 0.573, -0.014), V(X(0.028), 0.556, -0.032), V(X(0.027), 0.54, -0.053), V(X(0.033), 0.528, -0.069)], [0.014, 0.013, 0.0105, 0.0075, 0.0065, 0.0075]), m.bright, b, false);
      { const turn = add(new THREE.LatheGeometry([[0, 0], [0.006, 0], [0.0065, 0.008], [0.0095, 0.014], [0.0105, 0.024], [0.008, 0.03], [0, 0.031]].map(([r, y]) => new THREE.Vector2(r, y)), 20).rotateZ(s * Math.PI / 2), m.bright, b, false); turn.position.set(X(0.033), 0.528, -0.069); }
      // press studs for the cockpit cover, along the padded top
      for (const [y, z] of [[0.891, 0.115], [0.899, -0.13], [0.9, -0.36], [0.894, -0.6]]) { const stud = add(new THREE.LatheGeometry([[0, 0.0062], [0.003, 0.006], [0.0052, 0.0042], [0.0062, 0.0015], [0.0064, 0]].map(([r, h]) => new THREE.Vector2(r, h)).reverse(), 16).rotateZ(s * Math.PI / 2), m.chrome, b, false); stud.position.set(s * 0.6635, y, z); }
      // the arm rest: a padded shelf that runs out into the panel below, with a
      // chrome strip round its edge
      const rim = (d, z0, z1, y) => Array.from({ length: 29 }, (_, i) => { const t = i / 28, u = 0.5 - 0.5 * Math.cos(t * Math.PI), k = Math.pow(Math.max(0, 1 - Math.abs(2 * u - 1) ** 5), 0.5); return V(X(d * k - 0.002), y, z0 + (z1 - z0) * u); });
      const levels = [rim(0.004, -0.17, -0.40, 0.43), rim(0.024, -0.15, -0.42, 0.475), rim(0.047, -0.13, -0.44, 0.52), rim(0.066, -0.115, -0.455, 0.555), rim(0.074, -0.11, -0.46, 0.575), rim(0.079, -0.107, -0.463, 0.59), rim(0.077, -0.108, -0.462, 0.603), rim(0.066, -0.115, -0.455, 0.612), rim(0.03, -0.14, -0.43, 0.616), rim(0.0, -0.17, -0.40, 0.616)];
      { const pos = [], ix = [], n = 29; for (const L of levels) for (const p of L) pos.push(p.x, p.y, p.z);
        for (let a = 1; a < levels.length; a++) for (let i = 1; i < n; i++) { const c = a * n + i, d = c - n; ix.push(...(s > 0 ? [d - 1, c - 1, d, d, c - 1, c] : [d - 1, d, c - 1, d, c, c - 1])); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals(); const arm = add(g, m.leather, b, false); arm.receiveShadow = true; }
      add(sweep(rim(0.081, -0.105, -0.465, 0.578).slice(1, -1), circle(0.0048, 8)), m.chrome, b, false);
    }
    // seats: a domed cushion and a pillow of a backrest, each piped round its edge,
    // with five pleats down the middle between plain borders
    this.seats = [];
    const PW = 0.27;
    // Padding inside a rounded outline (half width PW, from v0 to v1, corner radii
    // r0 and r1). lift(e, v, x) is the height at a distance e from the edge.
    const padding = (v0, v1, r0, r1, PLEAT, place) => {
      const MID = PLEAT * 2.5;
      const half = (v) => { const d = v > v1 - r1 ? v - v1 + r1 : v < v0 + r0 ? v0 + r0 - v : 0, r = v > v1 - r1 ? r1 : r0; return PW - r + Math.sqrt(Math.max(0, r * r - d * d)); };
      const edge = (x, v) => { x = Math.abs(x); const r = v > (v0 + v1) / 2 ? r1 : r0, a = x - PW + r, c = Math.max(v - v1, v0 - v) + r; return Math.max(0, r - Math.hypot(Math.max(a, 0), Math.max(c, 0)) - Math.min(Math.max(a, c), 0)); };
      const B = 11, N = 34, cols = [], pos = [], ix = [], seams = Array.from({ length: 6 }, () => []);
      for (let i = 0; i < B; i++) cols.push([-1, Math.sin((1 - i / B) * Math.PI / 2)]);
      for (let i = 0; i <= 40; i++) cols.push([0, -MID + (Math.floor(i / 8) + [0, 0.035, 0.12, 0.28, 0.5, 0.72, 0.88, 0.965][i % 8]) * PLEAT]);
      for (let i = 1; i <= B; i++) cols.push([1, Math.sin(i / B * Math.PI / 2)]);
      for (let j = 0; j <= N; j++) {
        const v = lerp(v0, v1, 0.5 - 0.5 * Math.cos(j / N * Math.PI)), h = half(v);
        cols.forEach(([side, t], i) => {
          const x = side ? side * lerp(MID, h, t) : t, seam = side ? 9 : Math.abs(((t + MID) / PLEAT + 0.5) % 1 - 0.5) * PLEAT;
          const e = edge(x, v), groove = (side ? 0.0065 * Math.exp(-Math.abs(x - side * MID) / 0.006) : 0.0085 * Math.exp(-seam / 0.0075)) * Math.min(1, e / 0.025);
          // the borders are firmer than the pleats: a very slight step down
          const p = place(x, v, e, groove + (side ? 0 : 0.002)); pos.push(p.x, p.y, p.z);
          if (!side && (i - B) % 8 === 0) seams[(i - B) / 8].push(p);
        });
      }
      const W = cols.length;
      for (let j = 1; j <= N; j++) for (let i = 1; i < W; i++) { const c = j * W + i, d = c - W; ix.push(d - 1, d, c - 1, d, c, c - 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals();
      const ring = roundPoly([[-PW, v0], [PW, v0], [PW, v1], [-PW, v1]], r1, true, 12).flatMap((p, i, P) => { const q = P[(i + 1) % P.length], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.04)); return Array.from({ length: n }, (_, k) => [lerp(p[0], q[0], k / n), lerp(p[1], q[1], k / n)]); });
      g.userData = { seams, ring }; return g;
    };
    const facing = (g, dir) => { // turn a sheet so that it faces dir
      const n = g.attributes.normal; let d = 0; for (let i = 0; i < n.count; i++) d += n.getX(i) * dir.x + n.getY(i) * dir.y + n.getZ(i) * dir.z;
      if (d < 0) { const ix = g.index.array; for (let i = 0; i < ix.length; i += 3) { const k = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = k; } g.computeVertexNormals(); }
      return g;
    };
    // the panel between two closed lines: the side of a cushion, or a flat back
    const band = (rings) => {
      const n = rings[0].length, pos = [], ix = []; for (const r of rings) for (let i = 0; i <= n; i++) pos.push(...r[i % n].toArray());
      for (let j = 1; j < rings.length; j++) for (let i = 1; i <= n; i++) { const c = j * (n + 1) + i, d = c - n - 1; ix.push(d - 1, d, c - 1, d, c, c - 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
    };
    const stitch = (pad, to) => { for (const line of pad.geometry.userData.seams) add(sweep(line.slice(1, -1), circle(0.0017, 5)), m.leatherDark, to, false); };
    const R1 = 0.095;
    // the front stands high under the thighs; behind them the piping sweeps down
    const cushEdge = (v) => 0.138 + 0.078 * smooth(-0.1, 0.17, v) + 0.024 * smooth(0.1, 0.36, v);
    const cushTop = padding(-0.215, 0.385, R1, R1, 0.064, (x, v, e, g) => V(x, cushEdge(v) + 0.04 * (1 - Math.exp(-e / 0.036)) + 0.009 * smooth(0.02, 0.2, e) - g - 0.005 * Math.exp(-(((v - 0.05 - 0.05 * x * x) / 0.013) ** 2)) * smooth(0.05, 0.14, e), v));
    facing(cushTop, V(0, 1, 0));
    const cushRing = cushTop.userData.ring.map(([x, v]) => V(x, cushEdge(v), v));
    const cushSide = band([0, 0.12, 0.4, 0.7, 1].map((t) => cushRing.map((p) => { const k = 1 + 0.035 * Math.sin(t * Math.PI) - 0.05 * t; return V(p.x * k, lerp(p.y, 0.02, t), 0.085 + (p.z - 0.085) * k); })));
    { const n = cushSide.attributes.normal, p = cushSide.attributes.position; let d = 0; for (let i = 0; i < n.count; i++) d += n.getX(i) * p.getX(i); if (d < 0) { cushSide.index.array.reverse(); cushSide.computeVertexNormals(); } }
    const BACKZ = -0.05;
    const backFront = padding(0.02, 0.597, R1, R1, 0.074, (x, v, e, g) => { const k = 1 - Math.min(1, e / 0.085); return V(x, v, BACKZ + 0.106 * Math.sqrt(1 - k * k) + 0.014 * (1 - Math.exp(-e / 0.12)) - g); });
    facing(backFront, V(0, 0, 1));
    const backRing = backFront.userData.ring.map(([x, v]) => V(x, v, BACKZ));
    const backRear = facing(band([1, 0.9, 0.5, 0.001].map((k) => backRing.map((p) => V(p.x * k, 0.3085 + (p.y - 0.3085) * k, BACKZ - 0.012 * (1 - k * k))))), V(0, 0, -1));
    for (const s of [-1, 1]) {
      const seat = new THREE.Group();
      seat.position.set(s * 0.33, 0.32, -0.45); seat.scale.y = 0.92;
      b.add(seat);
      stitch(add(cushTop.clone(), m.leather, seat), seat); add(cushSide.clone(), m.leather, seat);
      add(sweep(cushRing, circle(0.0046, 8), true), m.leather, seat, false);
      const backrest = new THREE.Group();
      backrest.position.set(0, 0.14, -0.16); backrest.rotation.x = -0.22; backrest.scale.y = 0.8; // its top just clears the door
      seat.add(backrest);
      stitch(add(backFront.clone(), m.leather, backrest), backrest); add(backRear.clone(), m.leather, backrest);
      add(sweep(backRing, circle(0.0046, 8), true), m.leather, backrest, false);
      this.seats.push(seat);
    }
    // tunnel + rear transverse seat / shelf
    const tun = add(new RoundedBoxGeometry(0.23, 0.16, 1.0, 4, 0.07), m.carpet, b, false);
    tun.position.set(0, 0.355, -0.2);
    const shelf = add(new RoundedBoxGeometry(0.82, 0.22, 0.3, 3, 0.05), m.leather, b, false);
    shelf.position.set(0, 0.5, -0.95);
    buildDash(this, { add, b, m, sweep, circle, rrect, roundPoly, gaugeTexture });
    // steering wheel (ivory, thin rim, chrome horn ring)
    const sw = new THREE.Group();
    sw.position.set(0.318, 0.872, -0.036);
    sw.rotation.x = 0.5;
    b.add(sw);
    const sws = new THREE.Group(); sw.add(sws); this.wheelSteer = sws;
    buildWheel({ add, m, sweep, circle }, sws, starGeometry(0.0195, 0.0008, 0.13));
    const col = add(new THREE.CylinderGeometry(0.025, 0.03, 0.5), m.black, sw, false); col.rotation.x = Math.PI / 2; col.position.z = 0.25;
    // the indicator switch: a black moulded box on the column, a chrome stalk with an ivory end
    { const box = add(new RoundedBoxGeometry(0.086, 0.05, 0.04, 4, 0.009), new THREE.MeshPhysicalMaterial({ color: 0x1b1917, roughness: 0.34, clearcoat: 0.5, clearcoatRoughness: 0.12 }), sw, false); box.position.set(0.062, 0.016, 0.046); box.rotation.z = 0.1;
      const stalk = [V(0.1, 0.018, 0.044), V(0.15, 0.012, 0.043), V(0.2, 0.002, 0.04), V(0.212, 0, 0.039)];
      add(taper(stalk, [0.0052, 0.0036, 0.0034, 0.0034]), m.chrome, sw, false);
      add(taper([V(0.208, 0.001, 0.0395), V(0.214, 0, 0.039), V(0.236, -0.004, 0.038), V(0.243, -0.005, 0.0375)], [0.0035, 0.0062, 0.0066, 0.003]), m.ivory, sw, false);
      const screw = add(new THREE.CylinderGeometry(0.0034, 0.0034, 0.002, 14), m.chrome, sw, false); screw.rotation.x = Math.PI / 2; screw.position.set(0.082, 0.014, 0.0255); }
    // gear lever: a slim chrome rod with a flattened ivory knob on a chrome collar
    const lever = [V(0.01, 0.43, -0.03), V(0.005, 0.506, -0.043), V(0, 0.578, -0.055)];
    add(sweep(lever, circle(0.0046, 14)), m.bright, b, false);
    const collar = add(new THREE.CylinderGeometry(0.0085, 0.006, 0.014, 16), m.ivory, b, false); collar.position.copy(lever[2]); collar.rotation.x = -0.18;
    const knob = add(new THREE.SphereGeometry(0.0205, 28, 18), m.ivory, b, false); knob.scale.y = 0.9; knob.rotation.x = -0.18; knob.position.set(0, 0.599, -0.059);
    // where it leaves the tunnel: a shallow chrome dish in a rubber ring, with a
    // second, raised ring round the rod
    const dish = add(new THREE.LatheGeometry([[0, 0.018], [0.008, 0.018], [0.0105, 0.021], [0.0135, 0.021], [0.015, 0.015], [0.022, 0.0125], [0.034, 0.008], [0.041, 0.0]].map(([r, y]) => new THREE.Vector2(r, y)).reverse(), 44), m.bright, b, false);
    dish.position.set(0.01, 0.438, -0.03); dish.rotation.x = -0.05;
    const seat0 = add(new THREE.TorusGeometry(0.043, 0.005, 8, 40), m.rubber, b, false); seat0.position.set(0.01, 0.438, -0.03); seat0.rotation.x = Math.PI / 2 - 0.05;

    // ---------- driver ----------
    this.driver = this.buildDriver();
    this.passenger = this.buildDriver(true);
    this.passenger.position.x = -0.66;
    b.add(this.driver, this.passenger);
    this.driver.position.z -= 0.034; // hands stay on the rim

    b = fr;
    // ---------- wheels ----------
    this.wheels = [];
    const wheel = this.wheelGeoms();
    for (const [x, z, front] of [[-DIM.trackF, DIM.axleF, 1], [DIM.trackF, DIM.axleF, 1], [-DIM.trackR, DIM.axleR, 0], [DIM.trackR, DIM.axleR, 0]]) {
      const pivot = new THREE.Group(); pivot.position.set(x, DIM.wheelR, z);
      this.root.add(pivot);
      const spin = new THREE.Group(); pivot.add(spin);
      const s = Math.sign(x);
      for (const [g, mat] of wheel) { const mesh = add(g, mat, spin); mesh.scale.x = s; mesh.castShadow = false; }
      // a wheel's shadow is that of a plain drum
      const drum = add(new THREE.CylinderGeometry(DIM.wheelR, DIM.wheelR, 0.15, 20).rotateZ(Math.PI / 2), unseen, spin);
      drum.receiveShadow = false; drum.userData.caster = true;
      const corner = (front ? 0 : 2) + (x < 0 ? 1 : 0);
      this.parts['wheel'+corner] = [pivot];
      this.wheels.push({ pivot, spin, front, x, corner, restY: pivot.position.y });
    }

    // black wheel-house liners behind the wheels, clear of the outer skin
    const linerMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.95, side: THREE.DoubleSide }), liners = [];
    for (const [az, ra, out] of [[AXLE_F, 0.334, 0.74], [AXLE_R, 0.329, 0.775]]) for (const s of [-1, 1]) {
      const N = 30, pos = [], idx = [], wy = DIM.wheelR + 0.012;
      for (let i = 0; i <= N; i++) {
        const th = -0.12 + (i / N) * (Math.PI + 0.24), z = az + Math.cos(th) * ra, y = wy + Math.sin(th) * ra;
        pos.push(0.43 * s, y, z, lerp(0.68, out, smooth(0.32, 0.45, y)) * s, y, z);
      }
      pos.push(0.43 * s, wy, az);
      for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2, 2 * N + 2, a, a + 2); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      liners.push(g);
    }
    add(mergeGeometries(liners), linerMat, b, false).receiveShadow = false;
    // ---------- tops ----------
    b = cab;
    const softGeo = roofGeometry(SOFT);
    const fitRearGlass = (geo, mat, parent, round, ...rects) => {
      // Complementary masks keep the glass confined to the actual aperture.
      const mask = (inside, outside, rect) => new THREE.CanvasTexture(canvasTex(512, 512, (ctx,w,h) => {
        ctx.fillStyle = outside; ctx.fillRect(0, 0, w, h);
        const [x0,x1,y0,y1] = rect;
        ctx.fillStyle = inside;
        ctx.beginPath(); ctx.roundRect(x0*w, y0*h, (x1-x0)*w, (y1-y0)*h, round); ctx.fill();
      }));
      const maps = rects.map((r) => ({ shell: mask('black', 'white', r), glass: mask('white', 'black', r) }));
      mat.alphaMap = maps[0].shell; mat.alphaTest = 0.5;
      const pane = m.glass.clone();
      pane.color.set(0x7e9099);
      pane.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
        diffuseColor.a *= mix(0.9, 3.7, pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 3.0));
        #include <opaque_fragment>`); };
      pane.alphaMap = maps[0].glass; pane.alphaTest = 0.1;
      const glassMesh = add(geo, pane, parent, false);
      glassMesh.renderOrder = 2; glassMesh.userData.maps = maps;
      return glassMesh;
    };
    const opening = [0.28, 0.72, 0.125, 0.292];
    m.soft.map = canvasWeave(opening);
    m.soft.bumpMap = m.soft.roughnessMap = null; m.soft.roughness = 0.97; // taut cloth: no hide grain
    this.softTop = add(softGeo, m.soft, b, false);
    // a single sheet would shade itself in blotches: a copy just inside it casts
    { const inner = add(softGeo, unseen, this.softTop); inner.scale.set(0.91, 1, 0.93); inner.position.set(0, -0.07, -0.05); inner.receiveShadow = false; inner.userData.caster = true; }
    this.softPane = fitRearGlass(softGeo, m.soft, this.softTop, 46, opening);
    { // the bound edge of the cloth, and the studs that hold it: only when it is up
      shapeRoof(softGeo, 0, false);
      const { NS, NU } = softGeo.userData, row = NU + 1, at = (i, j) => V().fromBufferAttribute(softGeo.attributes.position, i * row + j), hem = this.softHem = new THREE.Group(), to = Math.round(NS * 0.6);
      cab.add(hem);
      for (const j of [0, NU]) add(sweep(Array.from({ length: to + 1 }, (_, i) => at(i, j)), circle(0.011, 8)), m.soft, hem, false);
      add(sweep(Array.from({ length: NU + 1 }, (_, j) => at(0, j).add(V(0, -0.002, 0.004))), circle(0.014, 8)), m.soft, hem, false);
      add(sweep([...Array.from({ length: NS - to + 1 }, (_, i) => at(to + i, 0)), ...Array.from({ length: NU - 1 }, (_, j) => at(NS, j + 1)), ...Array.from({ length: NS - to + 1 }, (_, i) => at(NS - i, NU))], circle(0.007, 6)), m.soft, hem, false);
      { // over the hoop the cloth is folded into a lip that overhangs the rear
        // panel; it ends in a chrome cap each side, and a seam runs on to the deck
        const i = Math.round(NS * HOOP), hoop = Array.from({ length: NU + 1 }, (_, j) => at(i, j)), pos = [], idx = [];
        let a = 0; while (hoop[a].y < 1.248) a++;
        const over = hoop.slice(a, NU + 1 - a), lip = [[0.001, 0.04], [0.005, 0.018], [0.0075, 0], [0.006, -0.012], [-0.001, -0.017], [-0.012, -0.014], [-0.012, -0.004]];
        over.forEach((q, j) => {
          const n = V(q.x * 0.9, (q.y - 0.95) * 0.9, 0).normalize(), end = smooth(0, 3, Math.min(j, over.length - 1 - j));
          for (const [up, back] of lip) pos.push(q.x + n.x * up * (0.6 + 0.4 * end), q.y + n.y * up * (0.6 + 0.4 * end), q.z + back * (0.5 + 0.5 * end));
          if (j) for (let k = 0; k < lip.length - 1; k++) { const c = j * lip.length + k, d = c - lip.length; idx.push(d, d + 1, c, c, d + 1, c + 1); }
        });
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
        g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2).fill(0.02), 2));
        add(g, m.soft, hem);
        for (const [e, side] of [[0, 1], [NU, -1]]) {
          const seam = Array.from({ length: a + 1 }, (_, k) => hoop[e + side * k].clone().add(V(-side * 0.001, 0, 0)));
          add(sweep(seam, circle(0.0022, 5)), m.rubber, hem, false);
          const cap = add(new THREE.CapsuleGeometry(0.0085, 0.022, 4, 10).rotateX(Math.PI / 2), m.chrome, hem, false);
          cap.position.copy(hoop[e + side * a]).add(V(-side * 0.004, 0.002, -0.004));
        }
      }
      const stud = [];
      for (const s of [0.63, 0.74, 0.87, 0.97]) for (const j of [0, NU]) { const i = Math.round(NS * s), p = at(i, j), q = at(i, j ? NU - 1 : 1); stud.push(p.lerp(q, 0.12).add(V(j ? 0.004 : -0.004, 0.004, -0.002))); }
      for (const j of [14, 20, 26]) stud.push(at(NS, j).lerp(at(NS - 1, j), 0.6).add(V(0, 0.005, -0.004)));
      add(mergeGeometries(stud.map((p) => new THREE.SphereGeometry(0.0065, 10, 8).translate(p.x, p.y, p.z))), m.chrome, hem, false); }
    const hardGeo = roofGeometry(HARD);
    shapeRoof(hardGeo, 0, true);
    this.hardTop = new THREE.Group();
    cab.add(this.hardTop);
    add(hardGeo, m.hard, this.hardTop);
    this.hardPane = fitRearGlass(hardGeo, m.hard, this.hardTop, 24, [0.37, 0.63, 0.12, 0.31], [0.27, 0.73, 0.09, 0.36]);
    this.hardWindow = this.hardPane.userData.maps;
    const { NS, NU: roofColumns } = hardGeo.userData;
    for (const j of [0, roofColumns]) {
      const rail = [];
      for (let i = 0; i <= NS; i++) rail.push(V(0,0,0).fromBufferAttribute(hardGeo.attributes.position, i * (roofColumns + 1) + j));
      add(sweep(rail, circle(0.008, 8)), m.chrome, this.hardTop, false);
    }
    // cover of the folded top: one loose hide in a horseshoe round the back of
    // the cockpit, lying on the body, slack over the folded hood, piped at the
    // edges and held by press studs
    this.boot = new THREE.Group();
    fr.add(this.boot);
    {
      const mirrorZ = (q) => new THREE.CatmullRomCurve3([...q.slice(1).reverse().map(([x, z]) => V(-x, 0, z)), ...q.map(([x, z]) => V(x, 0, z))], false, 'centripetal');
      const inner = mirrorZ([[0, -0.76], [0.3, -0.745], [0.48, -0.69], [0.555, -0.58], [0.585, -0.45], [0.625, -0.375], [0.675, -0.352]]);
      const outer = mirrorZ([[0, -1.15], [0.3, -1.125], [0.5, -1.04], [0.625, -0.9], [0.7, -0.72], [0.738, -0.52], [0.725, -0.385]]);
      const skin = (x, z) => { let lo = 0.78, hi = 1.02; for (let k = 0; k < 11; k++) { const y = (lo + hi) / 2; if (sdf(x, y, z) < 0) lo = y; else hi = y; } return hi; };
      const NU = 120, NV = 16, base = 0.9, pos = [], idx = [], rim = [], lip = [], rows = [];
      for (let i = 0; i <= NU; i++) {
        const t = i / NU, a = inner.getPoint(t), o = outer.getPoint(t), along = (t - 0.5) * 2, back = 1 - smooth(0.35, 0.95, Math.abs(along));
        const yo = skin(o.x, o.z), yi = lerp(0.898, 0.925, back), row = [];
        for (let k = 0; k <= NV; k++) {
          const v = Math.max(0, k - 2) / (NV - 2), x = lerp(a.x, o.x, v), z = lerp(a.z, o.z, v), hump = Math.pow(Math.sin(Math.PI * Math.pow(v, 0.8)), 0.7);
          // long soft folds over the hood sticks, short puckers running in from the studs
          const long = Math.sin(v * 11 + Math.sin(along * 5.3 + 1) * 1.6 + along * 2.2) * 0.0055, tuck = Math.sin(along * 34 + Math.sin(along * 9.1) * 2.5 + v * 2.4) * 0.0035 * smooth(0.35, 1, v);
          let y = lerp(yi, yo + 0.005, v) + hump * (lerp(0.012, 0.034, back) + long) + (tuck + 0.0035) * smooth(0, 0.2, v);
          y = Math.max(y, skin(x, z) + 0.004);
          if (k < 2) y -= [0.055, 0.012][k]; // the front edge rolls over and hangs into the car
          const p = V(x, y - base, z); if (k === 0) { p.x -= a.x * 0.02; p.z -= 0.012; }
          pos.push(p.x, p.y, p.z); row.push(p);
          if (i < NU && k < NV) { const q = i * (NV + 1) + k, w = q + NV + 1; idx.push(q, w, q + 1, w, w + 1, q + 1); }
        }
        rows.push(row); lip.push(row[0]); rim.push(row[NV]);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
      if (g.attributes.normal.getY((NU / 2) * (NV + 1) + 8) < 0) { g.setIndex(idx.map((_, n) => idx[n - n % 3 + 2 - n % 3])); g.computeVertexNormals(); }
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
      add(g, m.leather, this.boot);
      const ends = [rows[0], rows[NU]];
      for (const e of [rim, lip, ...ends]) add(sweep(e, circle(0.0042, 6)), m.leather, this.boot, false);
      for (const t of [0.03, 0.14, 0.26, 0.38, 0.5, 0.62, 0.74, 0.86, 0.97]) {
        const st = add(new THREE.SphereGeometry(0.0075, 12, 6), m.chrome, this.boot, false); st.scale.y = 0.5; st.position.copy(rows[Math.round(t * NU)][NV - 2]).y += 0.002;
      }
      this.boot.position.y = base;
    }
    // side windows
    this.windows = [];
    for (const s of [-1, 1]) {
      const shp = new THREE.Shape();
      shp.moveTo(-0.1, 0.786); shp.lineTo(-0.085, 1.185); shp.quadraticCurveTo(-0.26, 1.225, -0.56, 1.215); shp.lineTo(-0.71, 1.075); shp.lineTo(-0.79, 0.749); shp.closePath();
      const g = new THREE.ShapeGeometry(shp, 8);
      g.rotateY(-Math.PI / 2);
      const pane = new THREE.Group(); pane.position.x = s * 0.85; pane.rotation.z = s * 0.17;
      b.add(pane);
      const glass = add(g, m.glass, pane, false); glass.renderOrder = 2;
      const outline = shp.getPoints(6).map((p) => new THREE.Vector3(0, p.y, p.x));
      add(sweep(outline.slice(0, -1), circle(0.009, 6), true), m.chrome, pane, false);
      this.windows.push(pane);
    }

    b = fr;
    // contact shadow
    const cs = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 5.2), new THREE.MeshBasicMaterial({ map: radialShadowTex(), transparent: true, depthWrite: false, opacity: 0.75 }));
    cs.rotation.x = -Math.PI / 2; cs.position.set(0, 0.025, SHIFT); cs.renderOrder = 1;
    this.root.add(cs);
    this.contactShadow = cs;

    // headlight beams
    this.beams = [];
    this.beamFx = headBeams();
    for (const s of [-1, 1]) {
      const sl = new THREE.SpotLight(0xfff0d0, 0, 110, 0.8, 1, 1.25);
      sl.position.set(0.585 * s, LAMP.head.y, 2.0);
      sl.target.position.set(0.585 * s + s * 1.2, 0, 25);
      fr.add(sl, sl.target);
      this.beams.push(sl);
      // the same beam made visible in night air
      const bc = this.beamFx.cones[(s + 1) / 2];
      bc.position.copy(sl.position);
      const dir = sl.target.position.clone().sub(sl.position).normalize();
      bc.quaternion.setFromUnitVectors(V(0, -1, 0), dir);
      bc.userData.dir = dir; bc.userData.noDamage = true;
      fr.add(bc);
    }
    this.applyRoof(true);
    this.wreck = new Wreck(this);
    this.variant(this.wreck.glass, (h) => !h.aero);
    for (const o of new Set([...this.parts.front, ...this.parts.rear])) this.variant(o, (h) => h.bumpers);
    this.setModel('1957');
  }

  // A part only some years carry. Its layers are switched rather than its
  // visibility, which belongs to the damage and to the moving roof.
  variant(o, on) {
    (this.variants ||= []).push({ list: (() => { const l = []; o.traverse((q) => l.push(q)); return l; })(), on });
  }
  setModel(id) {
    const model = modelOf(id), h = has(model);
    if (this.model === model) return;
    this.model = model;
    this.batch?.split();
    const off = new Set(), all = new Set();
    for (const { list, on } of this.variants) for (const o of list) { all.add(o); if (!on(h)) off.add(o); }
    for (const o of all) { o.userData.layers ??= o.layers.mask; o.layers.mask = off.has(o) ? 0 : o.userData.layers; }
    for (const g of this.tailLamps) g.scale.setScalar(h.largeTail ? 1 : 0.76);
    this.mats.turn.color.set(h.amber ? 0xf08a24 : 0xd4d6d2);
    const w = this.hardWindow[h.wideWindow ? 1 : 0];
    this.mats.hard.alphaMap = w.shell; this.hardPane.material.alphaMap = w.glass;
    for (const mat of [this.plateMat, this.rearPlate]) { mat.map = this.plates[model.year] ||= plateTexture(model.year + ' SL 06'); if (mat.emissiveMap) mat.emissiveMap = mat.map; }
    this.bareScreen = h.aero;
    if (h.aero) this.setRoof('open');
  }

  wheelGeoms() {
    const m = this.mats;
    const lathe = (pts, seg = 48) => { const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg); g.rotateZ(-Math.PI / 2); return g; };
    // 6.40-13 crossply after the photographs: a smooth, round-shouldered
    // section, circumferential ribs on the tread, a broad white band on the side
    // a 13 inch rim: its flange is 0.60 of the tyre's radius, the white band ends at 0.80
    const side = [[0.184, 0.066], [0.196, 0.0735], [0.216, 0.079], [0.24, 0.0818], [0.262, 0.081], [0.282, 0.0755], [0.297, 0.066], [0.3065, 0.056], [0.31, 0.047]];
    const crown = [[0.3125, 0.038], [0.3125, 0.034], [0.306, 0.033], [0.306, 0.029], [0.3145, 0.028], [0.315, 0.013], [0.308, 0.012], [0.308, 0.008], [0.3155, 0.007]];
    const tire = lathe([...side.map(([r, x]) => [r, -x]), ...crown.map(([r, x]) => [r, -x]), ...[...crown].reverse(), ...[...side].reverse()], 72);
    const wall = lathe([[0.2515, 0.0803], [0.2505, 0.0828], [0.24, 0.0838], [0.225, 0.0828], [0.211, 0.0799], [0.199, 0.0764], [0.188, 0.0712]], 96);
    const beads = [0.193, 0.2545, 0.283].map(r =>
      new THREE.TorusGeometry(r, 0.0014, 5, 72).rotateY(Math.PI / 2).translate(r > 0.27 ? 0.0755 : r > 0.23 ? 0.0815 : 0.0735, 0, 0));
    const rim = lathe([[0.0, 0.03], [0.105, 0.046], [0.13, 0.05], [0.15, 0.062]].reverse(), 64);
    // the ring round the rim is stepped: a wide band, a dark groove, a bright edge
    const trim = lathe([[0.138, 0.06], [0.1425, 0.074], [0.152, 0.083], [0.1625, 0.082], [0.1685, 0.073], [0.174, 0.075], [0.182, 0.0855], [0.1875, 0.082], [0.1905, 0.0765]].reverse(), 80);
    // painted dome hubcap with a narrow chrome lip (as delivered, body colour)
    const cap = lathe([[0.0, 0.118], [0.05, 0.1165], [0.078, 0.112], [0.096, 0.106], [0.1045, 0.1015]].reverse(), 80);
    const lip = lathe([[0.1035, 0.1025], [0.106, 0.103], [0.115, 0.098], [0.1245, 0.089], [0.129, 0.078], [0.1305, 0.066]].reverse(), 80);
    const st = starGeometry(0.056, 0.007).rotateY(Math.PI / 2).translate(0.118, 0, 0);
    const ringStar = new THREE.TorusGeometry(0.057, 0.003, 6, 32); ringStar.rotateY(Math.PI / 2); ringStar.translate(0.121, 0, 0);
    this.wallMat = m.white.clone();
    // the back of the wheel is a dark dish: nothing bright shows through from behind
    const dish = lathe([[0.0, -0.01], [0.13, -0.02], [0.17, -0.045], [0.186, -0.064]], 40);
    return [[mergeGeometries([tire, dish, ...beads]), m.tyre], [wall, this.wallMat], [rim, m.paintPlain], [trim, m.chrome], [cap, m.paintPlain], [lip, m.chrome], [st, m.chrome], [ringStar, m.chrome]];
  }

  // The driver is an original man; the passenger is a woman with a silk headscarf.
  // Both are built in people.js; the passenger's scarf is simulated here.
  buildDriver(passenger = false) {
    if (!passenger) return buildDriverFigure();
    const g = buildPassengerFigure();
    this.scarf = new Scarf(g, g.userData.silk);
    return g;
  }

  // ---------- configuration ----------
  setPaint(p) {
    for (const mat of [this.mats.paint, this.mats.paintPlain]) {
      mat.color.set(p.hex);
      // even fresh white enamel gives back little over half of the light: more
      // than that burns out in the sun and takes the shape of the body with it
      const peak = mat.color.r * 0.2126 + mat.color.g * 0.7152 + mat.color.b * 0.0722; // how pale, not how vivid
      if (peak > 0.3) mat.color.multiplyScalar((0.3 + (peak - 0.3) * 0.5) / peak);
      mat.metalness = p.metal ? 0.82 : 0; // flakes: a wide glow of the paint's own colour
      mat.roughness = p.metal ? 0.44 : p.hex === '#0a0b0d' ? 0.12 : 0.2;
    }
    this.paint = p;
    this.setHardtop(this.hardSpec);
  }
  setLeather(l) {
    this.mats.leather.color.set(l.hex); seatHide.value.copy(this.mats.leather.color);
    this.mats.leatherDark.color.set(l.hex).multiplyScalar(0.6);
    const c = new THREE.Color(l.hex);
    // charcoal rubber mats and haircord, only a breath of the trim colour
    this.mats.carpet.color.copy(c).multiplyScalar(0.4).lerp(new THREE.Color(0x4b4842), 0.86);
    this.mats.paint.userData.trim.value.copy(c); this.mats.paint.userData.mat.value.copy(this.mats.carpet.color);
  }
  setSoftTop(t) { this.mats.soft.color.set(t.hex); }
  setHardtop(h) {
    this.hardSpec = h || { hex: null };
    const src = this.hardSpec.hex ? this.hardSpec : this.paint || { hex: '#0a0b0d' };
    this.mats.hard.color.set(src.hex);
    this.mats.hard.metalness = src.metal ? 0.5 : 0;
    this.mats.hard.roughness = src.metal ? 0.46 : 0.2;
  }
  setWhitewall(on) { this.wallMat.color.set(on ? 0xbabab6 : 0x2b2724); this.wallMat.roughness = on ? 0.75 : 0.92; }
  setRoof(mode) { this.target.roof = this.bareScreen ? 'open' : mode; }
  cycleRoof() {
    const order = ['open', 'soft', 'hard'];
    this.setRoof(order[(order.indexOf(this.target.roof) + 1) % 3]);
    return this.target.roof;
  }

  applyRoof(force) {
    const s = this.state;
    shapeRoof(this.softTop.geometry, s.fold, false);
    this.softTop.visible = s.fold < 0.995; this.softHem.visible = s.fold < 0.01;
    const bs = smooth(0.75, 1, s.fold);
    const bv = bs * smooth(0.3, 0.7, s.hard);
    this.well.visible = bv > 0.01;
    this.boot.visible = bv > 0.01;
    this.boot.scale.set(1, Math.max(bv, 0.01), 1);
    const hy = s.hard;
    this.hardTop.visible = hy < 0.999;
    this.hardTop.position.set(0, hy * 1.6, -hy * 0.6);
    this.hardTop.rotation.x = -hy * 0.25;
    for (const w of this.windows) { w.position.y = -0.32 * (1 - s.win); w.visible = s.win > 0.02; }
    for (const v of this.vent) v.visible = s.win > 0.6; // part of the raised window, gone when it is down
  }

  // headlamp beams in the air: air is 0 by day, up to 1 on a dark night
  updateBeams(camPos, air) {
    const fr = this.frame;
    for (const c of this.beamFx.cones) {
      c.visible = air > 0.01;
      if (!c.visible) continue;
      const u = c.material.uniforms;
      u.air.value = air;
      u.toCar.value.copy(fr.matrixWorld).invert();
      u.camC.value.copy(camPos).applyMatrix4(u.toCar.value);
      u.lamp.value.copy(c.position);
      u.dir.value.copy(c.userData.dir);
    }
  }
  // world positions of the lamps, for lens flare
  lampWorld() {
    const v = (o) => o.getWorldPosition(new THREE.Vector3());
    return { head: this.lampFront.map((l) => v(l.isObject3D ? l : l.group || l)), tail: (this.tailLamps || []).map(v) };
  }

    // ---------- persistent body damage ----------
  // Every body-side mesh (shell, chrome, lamps, plates) that sits near an
  // impact is pushed in along the blow with a crumpled fall-off; the paint
  // around it is scraped. Hits are stored so they can be replayed later.
  damageTargets() {
    if (this._dmgT) return this._dmgT;
    this.frame.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.frame.matrixWorld).invert();
    const seen = new Set(), out = [];
    const walk = (o) => {
      if (o === this.cab) return;
      // a geometry shared by both sides must dent on one side only
      if (o.userData.noDamage) return;
      if (o.isMesh && seen.has(o.geometry)) o.geometry = o.geometry.clone();
      if (o.isMesh && !seen.has(o.geometry) && o.geometry.attributes.position) {
        seen.add(o.geometry);
        const rel = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
        const g = o.geometry;
        if (!g.boundingSphere) g.computeBoundingSphere();
        const c = g.boundingSphere.center.clone().applyMatrix4(rel);
        const r = g.boundingSphere.radius * rel.getMaxScaleOnAxis();
        out.push({ g, rel, rel3: new THREE.Matrix3().setFromMatrix4(rel), inv: rel.clone().invert(), c, r });
      }
      for (const k of o.children) walk(k);
    };
    walk(this.frame);
    return (this._dmgT = out);
  }

  // p, dir in frame coordinates (dir points into the car); sev 0..1
  dent(p, dir, sev, batch = false, width = 1.4) {
    this.batch?.split();
    dir = dir.clone().setY(0).normalize();
    // A grille aperture or a wheel arch can let a ray reach the opposite
    // skin. Anchor such blows at the actual bumper or sill instead.
    const h = this._hitN(p.clone().addScaledVector(dir,-1.5),dir);
    const cp = h && h.p.distanceTo(p)<0.38 ? h.p : p;
    const end = Math.abs(dir.z)>0.62 && Math.abs(cp.z)>1.4;
    const narrow = width < 1.3;
    const R = 0.23 + (narrow ? 0.49 : 0.83)*sev;
    const depth = 0.21 + (end ? 1.02 : 0.58)*sev;
    const height = 0.17 + 0.46*sev;
    const D = 0.006 + (end ? 0.53 : 0.265)*sev*sev;
    const MAXD = end ? 0.61 : 0.3;
    // crease spacing: more, finer folds on a harder blow
    const PLEAT = 3 + 2.2*sev;
    // a sheet can fold but not pass through itself: how far the ridges may lag
    // behind the hollows depends on how close together they stand
    const fold = Math.min(0.5, 0.33 / (D*PLEAT + 1e-3));
    const v = new THREE.Vector3(), w = new THREE.Vector3(), dl = new THREE.Vector3();
    for (const t of this.damageTargets()) {
      if (t.c.distanceTo(cp) > t.r + Math.max(R,depth)*1.5) continue;
      const g = t.g, pa = g.attributes.position, arr = pa.array;
      const ud = g.userData;
      if (!ud.rest) { ud.rest = arr.slice(); ud.restN = g.attributes.normal ? g.attributes.normal.array.slice() : null; ud.moved = new Uint8Array(pa.count); }
      const dmg = g.attributes.aDmg, crk = g.attributes.aCrk;
      const m3 = new THREE.Matrix3().setFromMatrix4(t.inv);
      let any = false;
      for (let i = 0; i < pa.count; i++) {
        v.fromArray(arr, i * 3).applyMatrix4(t.rel);
        const dx = v.x-cp.x, dy = v.y-cp.y, dz = v.z-cp.z;
        const along = dx*dir.x+dz*dir.z;
        const across = dx*dir.z-dz*dir.x;
        const d2 = (across/R)**2 + (dy/height)**2 + (Math.max(0,along)/depth)**2;
        if (d2 >= 1 || along < -0.38) continue;
        const f = (1-d2)**2;
        // Folded sheet metal: the panel buckles along straight creases
        // across the blow. The triangle wave has sharp kinks at each crease,
        // so the normals break into ridges instead of a smooth crater.
        const pl = along*PLEAT + across*1.1 + 0.28*Math.sin(across*6.3+dy*4.1) + 0.16*Math.sin(across*14.7-dy*9.3+1.7), tri = Math.abs(2*(pl-Math.floor(pl+0.5)));
        const crease = 1 - fold*(1 - tri);
        // paint only breaks on the crease lines themselves (kinks at tri 0 and 1)
        const cl = Math.max(1-smooth(0,0.2,tri), smooth(0.8,1,tri));
        const buckle = Math.sin(13*along+5*across)*0.5+0.5;
        w.copy(dir).multiplyScalar(D*f*crease*(1+0.08*buckle));
        const ridge = smooth(0.08,0.38,along)*smooth(0.02,0.19,dy);
        w.y = D*f*crease*(-0.12 + (end ? 1.28 : 0.4)*ridge) + Math.min(0.035, D*0.19)*f*(tri-0.5);
        const spread = D*f*across/R*0.36;
        w.x += dir.z*spread;
        w.z -= dir.x*spread;
        dl.copy(w).applyMatrix3(m3);
        let x = arr[i * 3] + dl.x, y = arr[i * 3 + 1] + dl.y, z = arr[i * 3 + 2] + dl.z;
        const rx = x - ud.rest[i * 3], ry = y - ud.rest[i * 3 + 1], rz = z - ud.rest[i * 3 + 2];
        const rl = w.set(rx,ry,rz).applyMatrix3(t.rel3).length();
        if (rl > MAXD) { const k = MAXD / rl; x = ud.rest[i * 3] + rx * k; y = ud.rest[i * 3 + 1] + ry * k; z = ud.rest[i * 3 + 2] + rz * k; }
        arr[i * 3] = x; arr[i * 3 + 1] = y; arr[i * 3 + 2] = z;
        ud.moved[i] = 1; any = true;
        if (dmg) dmg.array[i] = Math.min(1, dmg.array[i] + f * (0.05 + 0.45 * sev) * (0.3 + 0.7 * cl));
        if (crk) {
          // crack amount, spoke angle and normalised radius for the paint shader
          const c = f * (0.2 + 0.8 * sev) * cl;
          if (c > crk.array[i * 3]) {
            crk.array[i * 3] = Math.min(1, c);
            crk.array[i * 3 + 1] = Math.atan2(across / R, Math.max(along, 0) / depth + 1e-3);
            crk.array[i * 3 + 2] = Math.min(1.5, Math.sqrt(d2));
          }
        }
      }
      if (any) { ud.dirty = true; pa.needsUpdate = true; if (dmg) dmg.needsUpdate = true; if (crk) crk.needsUpdate = true; }
    }
    if (!batch) this.finishDamage();
    this.wreck?.onDent(cp, dir, sev);
    return true;
  }

  // paint only: a slide along a wall
  scrape(p, dir, amt) {
    this.batch?.split();
    dir = dir.clone().setY(0).normalize();
    const h = this._hitN(p.clone().addScaledVector(dir, -1.5), dir);
    const cp = h && h.p.distanceTo(p)<0.4 ? h.p : p, R = 0.65, v = new THREE.Vector3();
    for (const t of this.damageTargets()) {
      const dmg = t.g.attributes.aDmg, scr = t.g.attributes.aScr;
      if (!dmg || t.c.distanceTo(cp) > t.r + R) continue;
      const arr = t.g.attributes.position.array, slide = Math.atan2(dir.z, dir.x);
      for (let i = 0; i < dmg.count; i++) {
        v.fromArray(arr, i * 3).applyMatrix4(t.rel);
        // a long, low band: the scrape follows the wall along the flank
        const dy = (v.y - cp.y) * 5.2, d2 = (v.x - cp.x) ** 2 + dy * dy + (v.z - cp.z) ** 2;
        if (d2 < R * R) {
          dmg.array[i] = Math.min(1, dmg.array[i] + amt * (1 - d2 / (R * R)));
          if (scr) scr.array[i] = slide;
        }
      }
      dmg.needsUpdate = true;
      if (scr) scr.needsUpdate = true;
    }
    return true;
  }

  finishDamage() {
    for (const t of this.damageTargets()) {
      const g = t.g, ud = g.userData;
      if (!ud.dirty) continue;
      ud.dirty = false;
      if (g.attributes.normal) {
        g.computeVertexNormals();
        // keep the original (field-gradient) normals where nothing moved
        if (ud.restN) { const n = g.attributes.normal.array; for (let i = 0; i < ud.moved.length; i++) if (!ud.moved[i]) { n[i * 3] = ud.restN[i * 3]; n[i * 3 + 1] = ud.restN[i * 3 + 1]; n[i * 3 + 2] = ud.restN[i * 3 + 2]; } }
      }
      g.computeBoundingSphere();
    }
  }

  // hits: [[x, y, z, dx, dz, sev], ...] in frame coordinates
  applyHits(hits) {
    this.batch?.split();
    for (const [x, y, z, dx, dz, sv, sc, width] of hits) {
      if (sc) this.scrape(new THREE.Vector3(x, y, z), new THREE.Vector3(dx, 0, dz), sc);
      else this.dent(new THREE.Vector3(x, y, z), new THREE.Vector3(dx, 0, dz), sv, true, width);
    }
    this.finishDamage();
  }

  repair() {
    this.batch?.split();
    for (const t of this.damageTargets()) {
      const g = t.g, ud = g.userData;
      // Paint-only scrapes do not allocate a rest-position buffer.
      if (g.attributes.aDmg) { g.attributes.aDmg.array.fill(0); g.attributes.aDmg.needsUpdate = true; }
      if (g.attributes.aCrk) { g.attributes.aCrk.array.fill(0); g.attributes.aCrk.needsUpdate = true; }
      if (g.attributes.aScr) { g.attributes.aScr.array.fill(0); g.attributes.aScr.needsUpdate = true; }
      if (!ud.rest) continue;
      g.attributes.position.array.set(ud.rest); g.attributes.position.needsUpdate = true;
      if (ud.restN) { g.attributes.normal.array.set(ud.restN); g.attributes.normal.needsUpdate = true; }
      ud.moved.fill(0); g.computeBoundingSphere();
    }
    this.damage = intact();
    this.wreck?.reset();
    this.syncParts();
    this.batch?.join();
  }

  syncParts() {
    for (const [key,parts] of Object.entries(this.parts)) {
      for (const part of parts) part.visible = !this.damage.detached.includes(key);
    }
  }

  update(dt, d) {
    const s = this.state, t = this.target.roof;
    // roof sequencing
    const wantFold = t === 'soft' ? 0 : 1, wantHard = t === 'hard' ? 0 : 1, wantWin = t === 'open' ? 0 : 1;
    let moved = false;
    const step = (cur, to, rate) => { const n = cur + clamp(to - cur, -rate * dt, rate * dt); if (n !== cur) moved = true; return n; };
    if (wantHard === 0) {
      s.fold = step(s.fold, 1, 0.45);
      if (s.fold > 0.99) s.hard = step(s.hard, 0, 0.7);
    } else {
      s.hard = step(s.hard, 1, 0.7);
      if (s.hard > 0.99) s.fold = step(s.fold, wantFold, 0.4);
    }
    s.win = step(s.win, wantWin, 0.8);
    if (moved) this.applyRoof();
    this.roofBusy = moved;

    this.drops.visible = !!d.rain;
    this.wipeTime = d.rain ? (this.wipeTime || 0) + dt : 0;
    for (const arm of this.wipers) arm.quaternion.setFromAxisAngle(this.wipeAxis, 0.5 * (1 - Math.cos(this.wipeTime * 5.4)));

    // wheels
    s.spin += (d.speed / DIM.wheelR) * dt;
    for (const w of this.wheels) {
      w.spin.rotation.x = s.spin;
      w.pivot.rotation.z = -Math.sign(w.x)*this.damage.wheels[w.corner]*0.32;
      if (w.front) {
        // Ackermann steering gives the inside tyre a tighter turning arc.
        const tangent = Math.tan(d.steer * 0.55);
        w.pivot.rotation.y = Math.atan(tangent / (1 - w.x*tangent/DIM.wheelbase));
      }
    }
    this.wheelSteer.rotation.z = -d.steer * 0.55 * 14 / 3;
    // gauges
    const A = (o, v) => o.a0 + ((Math.min(v, o.max * 1.02) - o.min) / (o.max - o.min)) * o.sweep;
    this.needles.speed.rotation.z = A(SPEED, Math.abs(d.speed) * 3.6);
    this.needles.rpm.rotation.z = A(TACH, d.rpm / 100);
    this.needles.oil.rotation.z = -Math.PI * 0.6 + Math.PI * 1.2 * (d.rpm < 300 ? 0 : Math.min(0.9, (1.5 + d.rpm / 1400) / 6));
    this.needles.fuel.rotation.z = Math.PI * 0.2;
    this.needles.water.rotation.z = Math.PI * 0.12;
    this.chargeLamp.emissiveIntensity = d.rpm < 700 ? 2 : 0;
    if (d.clock !== undefined) { this.clockHands[0].rotation.z = ((d.clock % 12) / 12) * Math.PI * 2; this.clockHands[1].rotation.z = (d.clock % 1) * Math.PI * 2; }
    // lights
    const L = d.lights;
    this.rearPlate.emissiveIntensity = L * 0.32;
    this.mats.head.emissiveIntensity = L * 2.5;
    this.mats.amber.emissiveIntensity = L * 1.2;
    this.mats.clearLens.emissiveIntensity = this.mats.turn.emissiveIntensity = L * 0.9;
    this.mats.tail.emissiveIntensity = L * 0.8 + d.brake * 3;
    this.tailLamps?.forEach((o, i) => { if (i < 2) { const e = o.matrixWorld.elements; tailGlow.value[i].set(e[12], e[13], e[14], L * 0.35 + d.brake * 0.9); } });
    for (const g of this.gaugeFaces) g.emissiveIntensity = L * 0.42;
    this.radioDial.emissiveIntensity = L * 0.15;
    this.beams.forEach((beam,i) => {
      beam.intensity = this.damage.detached.includes('front'+(i ? 1 : -1)) ? 0 : L*380;
    });
    this.fabricTime=(this.fabricTime||0)+dt;
    animateHair(this.driver, dt, d.speed, smooth(.7,1,Math.min(s.fold,s.hard)));
    const hidden=!this.passenger.visible || Math.min(s.fold,s.hard)<.7;
    if(this.fabricTime >= (hidden?.125:d.distant?1/24:0)) {
      this.scarf.update(this.fabricTime,d,smooth(.7,1,Math.min(s.fold,s.hard)));
      this.fabricTime=0;
    }
    this.wreck?.update(dt, d);
    this.batch?.update(dt);
  }
}
