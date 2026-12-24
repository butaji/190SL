import { intact } from './damage.js';
import { Scarf } from './scarf.js';
import { buildDriverFigure, buildPassengerFigure, animateHair } from './people.js';
// Procedural Mercedes-Benz 190 SL (W121) — body lofted from cross sections
// that follow the real car's proportions (length 4.29 m, width 1.74 m,
// wheelbase 2.40 m, height 1.32 m with the top up).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { table, smooth, clamp, lerp, gauss, canvasTex, noise, rng } from './util.js';
import { faceCanvas, TACH, SPEED } from './hud.js';
import { modelOf, has } from './models.js';
import { bodyGeometry, browGeometry, BROWS, sdf, mouthPoint, LAMP, AXLE_F, AXLE_R, COWL_Z } from './body.js';
import { headBeams } from './fx.js';
import { patchPaint, patchLamp, patchChrome, patchLeather, patchSurround, makeTyreMaterial } from './finish.js';
import { Wreck } from './wreck.js';
import { starGeometry, ringStar, ringGeometry, scriptGeometry, enamelBadge } from './emblems.js';

// The body is modelled around its own origin; physics wants the centre of
// mass (1.17 m behind the front axle) at the origin, so the body is shifted.
export const SHIFT = -(AXLE_F - 1.17);
// The cabin parts (screen, dash, seats, tops) were laid out for a scuttle at
// z 0.31; the real scuttle sits further forward.
const CAB = COWL_Z - 0.31;

export const DIM = {
  front: 2.228 + SHIFT, rear: -1.98 + SHIFT, axleF: AXLE_F + SHIFT, axleR: AXLE_R + SHIFT, wheelR: 0.315,
  trackF: 0.715, trackR: 0.7375, wheelbase: 2.4,
};

// Sweep a closed 2D profile along a 3D path.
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
    flutes((q, y0, p, h, k) => {
      x.fillStyle = `rgba(30,42,48,${0.42 * k})`; x.fillRect(q, y0, p * 0.3, h);
      x.fillStyle = `rgba(255,255,255,${0.5 * k})`; x.fillRect(q + p * 0.42, y0, p * 0.26, h);
    }, (y) => { x.fillStyle = 'rgba(52,62,68,.4)'; x.fillRect(0, y, w, 1.4); }, w);
    x.lineWidth = 9; x.strokeStyle = 'rgba(70,78,82,.6)'; x.beginPath(); x.arc(c, c, c - 5, 0, 7); x.stroke();
  }));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

// upright ribs moulded inside the tail lamp glass, one every 3 mm
let _ribs;
function ribTexture() {
  if (_ribs) return _ribs;
  _ribs = new THREE.CanvasTexture(canvasTex(32, 4, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, '#6a6a6a'); g.addColorStop(0.3, '#d0d0d0'); g.addColorStop(0.5, '#ffffff'); g.addColorStop(0.75, '#a8a8a8'); g.addColorStop(1, '#6a6a6a');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  }));
  _ribs.colorSpace = THREE.SRGBColorSpace; _ribs.wrapS = _ribs.wrapT = THREE.RepeatWrapping; _ribs.repeat.set(1 / 0.003, 1); _ribs.anisotropy = 8;
  return _ribs;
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
// valve radio fascia: chrome, black dial glass with a scale, two knobs, piano keys
function radioTexture() {
  const c = canvasTex(512, 160, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#fff'); g.addColorStop(0.3, '#9aa0a6'); g.addColorStop(0.5, '#eef0f2'); g.addColorStop(0.72, '#5d6268'); g.addColorStop(1, '#d9dde0');
    x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = '#0b0c0d'; x.fillRect(96, 14, 320, 70);
    x.strokeStyle = '#d8ccaa'; x.fillStyle = '#d8ccaa'; x.font = '500 17px Arial'; x.textAlign = 'center';
    ['52', '60', '70', '80', '100', '120', '160'].forEach((t, i) => x.fillText(t, 118 + i * 46, 40));
    for (let i = 0; i < 44; i++) { x.fillRect(110 + i * 6.9, 60, 1.5, i % 5 ? 8 : 14); }
    x.fillStyle = '#e0301e'; x.fillRect(250, 20, 4, 58);
    for (const cx of [48, 464]) {
      x.fillStyle = '#111'; x.beginPath(); x.arc(cx, 52, 34, 0, Math.PI * 2); x.fill();
      x.fillStyle = '#6c7075'; x.beginPath(); x.arc(cx, 52, 8, 0, Math.PI * 2); x.fill();
    }
    x.fillStyle = '#0d0d0e'; x.fillRect(96, 100, 320, 48);
    for (let i = 0; i < 5; i++) { x.fillStyle = g; x.fillRect(102 + i * 63, 104, 57, 40); x.strokeStyle = 'rgba(0,0,0,0.5)'; x.strokeRect(102 + i * 63, 104, 57, 40); }
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function canvasWeave(windowRect) {
  const c = canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = '#ffffff'; x.fillRect(0, 0, w, h);
    const img = x.getImageData(0, 0, w, h);
    for (let i = 0; i < w * h; i++) {
      const px = i % w, py = (i / w) | 0;
      const v = 225 + 18 * ((px + py) % 2) + 14 * noise(px * 0.05, py * 0.05);
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    }
    x.putImageData(img, 0, 0);
    // seams
    x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 3;
    for (const u of [0.2, 0.8]) { x.beginPath(); x.moveTo(u * w, 0); x.lineTo(u * w, h); x.stroke(); }
    if (windowRect) {
      const [u0, u1, v0, v1] = windowRect;
      x.fillStyle = '#0c0e10';
      x.beginPath();
      x.roundRect(u0 * w, v0 * h, (u1 - u0) * w, (v1 - v0) * h, 24);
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
const SOFT = { pts: table([[0, 0.0], [0.15, -0.19], [0.4, -0.5], [0.6, -0.78], [0.8, -1.12], [1, -1.465]]), ys: table([[0, 1.3], [0.15, 1.33], [0.4, 1.335], [0.6, 1.29], [0.8, 1.1], [1, 0.845]]) };
// the hardtop comes down onto the rear deck behind the cockpit
const HARD = { pts: table([[0, 0.0], [0.2, -0.23], [0.45, -0.55], [0.65, -0.86], [0.85, -1.16], [1, -1.465]]), ys: table([[0, 1.3], [0.2, 1.335], [0.45, 1.325], [0.65, 1.235], [0.85, 1.05], [1, 0.845]]) };

function roofGeometry(P, NS = 28, NU = 36) {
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
    const zc = P.pts(s), yc = P.ys(s);
    const drop = lerp(0.07, Math.max(0.07, yc - 0.866), smooth(0.38, 0.62, s));
    const hw = lerp(0.59, 0.744, smooth(0.05, 0.6, s));
    for (let j = 0; j <= NU; j++) {
      const u = (j / NU) * 2 - 1, au = Math.abs(u);
      let x = u * hw;
      let y = yc - smooth(0, 0.23, s) * drop * Math.pow(au, 5) - 0.02 * au * au;
      let z = zc - 0.08 * Math.pow(au, 4) * (1 - s);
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
      chrome: new THREE.MeshStandardMaterial({ color: 0xf2f2f2, metalness: 1, roughness: 0.07, side: THREE.DoubleSide }),
      brushed: new THREE.MeshStandardMaterial({ color: 0xdcdcdc, metalness: 1, roughness: 0.28, side: THREE.DoubleSide }),
      steel: new THREE.MeshStandardMaterial({ color: 0x3a3936, metalness: 0.5, roughness: 0.6 }),
      darkChrome: new THREE.MeshStandardMaterial({ color: 0x8a8d92, metalness: 1, roughness: 0.25 }),
      black: new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.6 }),
      rubber: new THREE.MeshStandardMaterial({ color: 0x222120, roughness: 0.84 }),
      white: new THREE.MeshStandardMaterial({ color: 0xeeeadf, roughness: 0.55 }),
      leather: new THREE.MeshStandardMaterial({ color: 0x8e1c1c, roughness: 0.48 }),
      leatherDark: new THREE.MeshStandardMaterial({ color: 0x5e1212, roughness: 0.6 }),
      carpet: new THREE.MeshStandardMaterial({ color: 0x3a3a38, roughness: 1 }),
      ivory: new THREE.MeshPhysicalMaterial({ color: 0xede3c8, roughness: 0.25, clearcoat: 0.6 }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0x9fb5b8, roughness: 0.02, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 1.6 }),
      head: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.1, metalness: 0.88, map: lampTexture('head'), normalMap: fluteNormals(), normalScale: new THREE.Vector2(0.9, 0.9), emissive: 0xfff1d0, emissiveIntensity: 0 }),
      turn: new THREE.MeshStandardMaterial({ color: 0xd4d6d2, roughness: 0.16, metalness: 0.1, map: lampTexture('turn'), emissive: 0xffe2b0, emissiveIntensity: 0 }),
      clearLens: new THREE.MeshStandardMaterial({ color: 0xf6f2e8, roughness: 0.12, metalness: 0.4, map: ribTexture(), emissive: 0xffe2b0, emissiveIntensity: 0 }),
      amber: new THREE.MeshStandardMaterial({ color: 0xf3d9a8, roughness: 0.15, metalness: 0.6, emissive: 0xffb040, emissiveIntensity: 0 }),
      tail: new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, color: 0xc4100a, roughness: 0.06, map: ribTexture(), emissive: 0xff1a0a, emissiveIntensity: 0 }),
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
      mat.roughness = mat === this.mats.soft ? 1.6 : 0.92;
    }
    // At shallow angles the reflected environment dominates the glass.
    this.mats.glass.forceSinglePass = true;
    this.mats.glass.onBeforeCompile = sh => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `
        float grazing = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 4.0);
        diffuseColor.a = mix(0.095, 0.82, grazing);
        #include <opaque_fragment>`);
    };
    // lacquer, chrome, leather and tyres: see finish.js
    this.mats.paint.userData.trim = { value: new THREE.Color(0x8a2020) };
    this.mats.paint.userData.mat = { value: new THREE.Color(0x3a3a38) };
    patchPaint(this.mats.paint, { front: AXLE_F, rear: AXLE_R, mouth: LAMP.grille.z, mouthY: LAMP.grille.y, mouthA: LAMP.grille.a, mouthB: LAMP.grille.b });
    patchChrome(this.mats.chrome);
    patchLeather(this.mats.leather); patchLeather(this.mats.leatherDark);
    for (const k of ['paint', 'paintPlain', 'hard', 'chrome', 'brushed', 'darkChrome']) patchSurround(this.mats[k], k.startsWith('paint') || k === 'hard');
    patchLamp(this.mats.head, 3.6); patchLamp(this.mats.turn, 1.3); patchLamp(this.mats.clearLens, 1.5); patchLamp(this.mats.tail, 3.0);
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
      const edge = br.P.filter((p) => p.r > 0.006).map((p) => new THREE.Vector3(s * (p.x - 0.003 + 0.86 * p.r), p.y - 0.51 * p.r / 1.8, p.z));
      add(sweep(edge, rrect(0.007, 0.009, 8)), m.chrome, undefined, false);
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
      x.fillStyle = '#050506'; x.fillRect(0, 0, w, h); x.strokeStyle = '#a4a9b0'; x.lineWidth = 8;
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
      const p = barGeo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, G.y + (p.getY(i) - G.y) * (1 - 0.6 * Math.abs(p.getX(i)) / (G.a * 1.085)));
      barGeo.computeVertexNormals();
      add(barGeo, m.chrome);
    }
    const w = 0.0145, r = RING - w, H = front - G.z + DEEP;
    const star = add(mergeGeometries([starGeometry(r + w * 0.4, 0.021, 0.165).translate(0, 0, -0.012),
      ringGeometry([[r, -0.02], [r, -0.002], [r + 0.003, 0.003], [r + 0.008, 0.005], [RING - 0.001, 0.001], [RING, -0.004], [RING, -0.016], [RING - 0.004, -0.018]].reverse(), 80)
        .deleteAttribute('uv').toNonIndexed()]), m.chrome, b);
    star.position.set(0, G.y, front);
    const drum = add(new THREE.CylinderGeometry(r + 0.004, r + 0.004, H, 64, 1, true).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2b2d2f, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }), b, false);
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
      const cup = new THREE.CylinderGeometry(R + 0.012, R + 0.014, 0.12, 40, 1, true); cup.rotateX(Math.PI / 2); cup.translate(0, 0, -0.06);
      add(cup, m.chrome, g, false);
      // shallow bowl with the moulded pattern laid over it from the front
      const small = R < 0.06, pr = [];
      if (!small) for (let i = 0; i <= 6; i++) { const r = (i / 6) * R; pr.push(new THREE.Vector2(r, -0.008 * (r / R) ** 2)); }
      // the indicator is a blunt cone of glass moulded in steps
      else for (let i = 0; i <= 28; i++) { const u = i / 28; pr.push(new THREE.Vector2(u * R, 0.019 * (1 - u ** 1.5) + (i % 4 < 2 ? 0.0011 : 0) * (u < 0.97 ? 1 : 0))); }
      const face = new THREE.LatheGeometry(pr.reverse(), 48); face.rotateX(Math.PI / 2);
      { const p = face.attributes.position, uv = face.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / (2 * R) + 0.5, p.getY(i) / (2 * R) + 0.5); }
      reflMat.side = THREE.DoubleSide; reflMat.emissiveMap = reflMat.map;
      add(face, reflMat, g, false).position.z = -0.003;
      const D = small ? 0.025 : 0.012, SR = (R * R + D * D) / (2 * D);
      const lens = add(new THREE.SphereGeometry(SR, 64, 14, 0, Math.PI * 2, 0, Math.asin(R / SR)), lensMat, g, false);
      lens.userData.lens = true;
      const { position, uv } = lens.geometry.attributes;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, position.getX(i) / (2 * R) + 0.5, position.getZ(i) / (2 * R) + 0.5);
      const seal = add(new THREE.TorusGeometry(small ? R - 0.001 : R - 0.005, small ? 0.0024 : 0.003, 6, 48), small ? m.chrome : m.rubber, g, false);
      seal.position.z = -0.005;
      lens.rotation.x = Math.PI / 2; lens.position.z = D - SR - 0.006; lens.renderOrder = 3;
      if (R > 0.06) { // broad polished rim, falling back towards the wing
        const rim = [[R - 0.003, 0.004], [R + 0.004, 0.013], [R + 0.012, 0.012], [R + 0.02, 0.002], [R + 0.025, -0.016], [R + 0.026, -0.04]].map(([a, z]) => new THREE.Vector2(a, z));
        const ring = new THREE.LatheGeometry(rim.reverse(), 64); ring.rotateX(Math.PI / 2);
        add(ring, m.chrome, g);
      } else { // the indicator sits in a black rubber ring
        const bez = add(new THREE.TorusGeometry(R + 0.003, 0.0042, 10, 40), m.rubber, g); bez.scale.z = 1.5;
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
      { const h = mount(tg, 0.657 * s, 0.56, false), n = h.n.clone(); n.x *= 0.35; tg.lookAt(h.p.clone().add(n)); }
      // one tall glass, narrower and rounded at the top, moulded red, clear
      // and red, in a chrome frame on a rubber seal
      const half = (y) => (0.0405 - 0.045 * Math.max(0, y + 0.02) - 0.004 * smooth(-0.07, -0.098, y)) * Math.sqrt(1 - 0.86 * clamp((y - 0.03) / 0.074, 0, 1) ** 2.4);
      const slab = (y0, y1, grow, depth, bevel, mat, z, cast = false) => {
        const sh = new THREE.Shape(), K = 30;
        for (let i = 0; i <= K; i++) { const y = lerp(y0, y1, Math.sin(i / K * Math.PI / 2)); sh[i ? 'lineTo' : 'moveTo'](half(y) + grow, y); }
        for (let i = K; i >= 0; i--) { const y = lerp(y0, y1, Math.sin(i / K * Math.PI / 2)); sh.lineTo(-half(y) - grow, y); }
        sh.closePath();
        const geo = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 4 });
        const o = add(geo, mat, tg, cast); o.position.z = z; return o;
      };
      slab(-0.106, 0.103, 0.0105, 0.012, 0.004, m.rubber, -0.03);
      slab(-0.104, 0.101, 0.0092, 0.05, 0.008, m.chrome, -0.032, true);
      // the glass bulges out of its frame, one curve through all three colours
      const glass = (y0, y1, mat) => {
        const g = new THREE.PlaneGeometry(2, 1, 16, 14), p = g.attributes.position, uv = g.attributes.uv;
        for (let i = 0; i < p.count; i++) {
          const u = p.getX(i), y = lerp(y0, y1, p.getY(i) + 0.5), x = half(y) * u, e = clamp(Math.min(0.09 - y, y + 0.084) / 0.02, 0, 1);
          p.setXYZ(i, x, y, 0.012 + 0.030 * Math.sqrt(Math.max(0, 1 - u ** 4)) * Math.sqrt(1 - (1 - e) ** 2)); uv.setXY(i, x, y);
        }
        g.computeVertexNormals(); add(g, mat, tg, false);
      };
      glass(0.0128, 0.09, m.tail); glass(-0.0272, 0.0120, m.clearLens); glass(-0.084, -0.028, m.tail);
      (this.tailLamps = this.tailLamps || []).push(tg);
    }

    // ---------- bumpers ----------
    // Overrider: a narrow upright face that flares into a wide foot on the
    // blade, waisted in the middle, its top leaning forward.
    const overrider = (dir) => {
      // a blade: widest where it crosses the bumper, drawn in towards a rounded
      // top that leans outwards, its back hollowed to clear the blade behind
      const g = new RoundedBoxGeometry(0.052, 0.262, 0.086, 7, 0.022), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const v = p.getY(i) / 0.131, up = Math.max(0, v);
        const w = 1 - 0.3 * up ** 1.5 - 0.12 * Math.max(0, -v) ** 2, face = 0.5 + p.getZ(i) / 0.086;
        const lean = 0.02 * up * up - 0.012 * v * v * (v < 0 ? 1 : 0);
        p.setXYZ(i, p.getX(i) * w * (1.08 - 0.24 * face), p.getY(i), (p.getZ(i) * (1 - 0.3 * up) + lean) * dir);
      }
      g.deleteAttribute('uv'); g.deleteAttribute('normal');
      const out = mergeVertices(g), q = out.index;
      if (dir < 0) for (let i = 0; i < q.count; i += 3) { const t = q.getX(i); q.setX(i, q.getX(i + 1)); q.setX(i + 1, t); }
      out.computeVertexNormals(); return out;
    };
    const bumper = (front) => {
      const first = b.children.length;
      const y = front ? 0.364 : 0.44, pts = [];
      // Form the chrome blade from plan-view stations. Ray casting here
      // used to send the rear corners through the gap between the wings.
      const stations = front
        ? [[0, 2.195], [0.36, 2.178], [0.55, 2.158], [0.69, 2.145], [0.782, 2.09], [0.808, 1.99], [0.808, 1.87]]
        : [[0, -1.95], [0.35, -1.94], [0.55, -1.926], [0.696, -1.9], [0.775, -1.852], [0.802, -1.78], [0.803, -1.67]];
      const path = new THREE.CatmullRomCurve3(stations.slice(1).reverse().map(([x,z]) => V(-x,y,z))
        .concat(stations.map(([x,z]) => V(x,y,z))));
      pts.push(...path.getPoints(96));
      // a rolled section, round on its face; the middle piece is slimmer and is
      // held by a clamp at each end
      const roll = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2, c = Math.cos(a), q = Math.sin(a); return [Math.sign(c) * Math.abs(c) ** 0.86 * 0.033, Math.sign(q) * Math.abs(q) ** 0.86 * (front ? 0.046 : 0.054)]; });
      const blade = sweep(pts, roll);
      if (front) { const p = blade.attributes.position, zc = 2.186; for (let i = 0; i < p.count; i++) { const q = 1 - smooth(0.385, 0.41, Math.abs(p.getX(i))), k = 1 - 0.2 * q; if (k < 1) p.setXYZ(i, p.getX(i), y - 0.012 * q + (p.getY(i) - y) * k, zc + (p.getZ(i) - zc) * k); } blade.computeVertexNormals(); }
      add(blade, m.chrome);
      for (const e of [pts[0], pts[pts.length - 1]]) {
        const cap = add(new THREE.SphereGeometry(1, 14, 10), m.chrome, b, false);
        cap.scale.set(0.032, 0.045, 0.032); cap.position.copy(e);
      }
      for (const s of [-1, 1]) {
        // overriders: about 0.25 m tall, from below the bumper to grille height
        const x = (front ? 0.555 : 0.385) * s, zb = front ? 2.172 : -1.957, yc = front ? 0.4 : 0.46;
        const o = add(overrider(front ? 1 : -1), m.chrome);
        o.position.set(x, yc, zb); o.scale.x = 1.12; this.variant(o, (h) => h.overriders);
        if (front) { // slim bands where the blade is bolted through
          const band = add(new RoundedBoxGeometry(0.018, 0.096, 0.064, 2, 0.006), m.chrome, b, false);
          band.scale.y = 0.84; band.position.set(0.235 * s, y - 0.012, 2.183);
          continue;
        }
        { // the end pieces overlap the long middle one: two rolled seams
          for (const [bx, w] of [[0.462, 0.034], [0.437, 0.012]]) { const seam = add(new RoundedBoxGeometry(w, 0.114, 0.074, 3, 0.012), m.chrome, b, false); seam.position.set(bx * s, y, -1.9335); }
        }
        { // licence-plate lamp on the inner face (from July 1957)
          const pl = add(new THREE.BoxGeometry(0.03, 0.05, 0.06), m.chrome, b, false);
          pl.position.set(x - s * 0.036, yc + 0.06, zb + 0.022); this.variant(pl, (h) => h.guardLamps);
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
    pf.position.set(0, 0.335, 2.228);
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
    const gapMat = new THREE.MeshStandardMaterial({ color: 0x030303, roughness: 1, envMapIntensity: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -30 });
    // From afar the gap is thinner than a pixel and would break up into dots:
    // keep it a pixel wide and let it fade by the same measure instead.
    gapMat.customProgramCacheKey = () => 'gap';
    gapMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vThin;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          { float px = -(modelViewMatrix * vec4(position, 1.0)).z * 0.0032 / projectionMatrix[1][1];
            float wide = max(0.0027, px); vThin = min(1.0, 0.0027 / wide); transformed += normal * (wide - 0.0027); }`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vThin;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vThin;');
    };
    const line = (pts, closed = false) => add(sweep(pts, circle(0.0027, 7), closed), gapMat, b, false);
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
    line(onTop(dense(roundPoly([[-0.57, 0.66], [0.57, 0.66], [0.49, 1.65], [0.43, 1.935], [0.2, 2.06], [-0.2, 2.06], [-0.43, 1.935], [-0.49, 1.65]], 0.075, true), true)), true);
    line(onTop(dense(roundPoly([[-0.575, -1.03], [0.575, -1.03], [0.5, -1.655], [0.4, -1.735], [0.2, -1.785], [-0.2, -1.785], [-0.4, -1.735], [-0.5, -1.655]], 0.1, true), true)), true);
    for (const s of [-1, 1]) {
      // door: front and rear edges with a rounded bottom (side view, z / y)
      const dp = dense(roundPoly([[0.61, 0.86], [0.7, 0.785], [0.752, 0.6], [0.758, 0.345], [-0.235, 0.345], [-0.335, 0.6], [-0.35, 0.86]], 0.1, false), false, 0.025);
      line(dp.filter(([z, y]) => { const x = xS(y, z); return x !== 0.86 && x > 0.6; }).map(([z, y]) => V(s * (xS(y, z) + 0.002), y, z)));
      // and on over the shoulder to the cockpit
      for (const z of [0.61, -0.35]) {
        const over = [];
        for (let k = 0; k <= 16; k++) {
          const t = 0.1 + k / 16 * 1.3, h = hitN(V(s * (0.64 + Math.cos(t) * 2), 0.75 + Math.sin(t) * 2, z), V(-s * Math.cos(t), -Math.sin(t), 0));
          if (h && h.p.y > 0.79 && Math.abs(h.p.x) > 0.64) over.push(h.p.clone().addScaledVector(h.n, 0.002));
        }
        if (over.length > 3) line(over);
      }
      // door handle
      // bow-type pull handle with its push button (recessed handles only came
      // in 1960): a grip standing off the door on two feet
      const hp = [];
      for (let i = 0; i <= 16; i++) {
        const u = i / 16, z = lerp(-0.17, -0.3, u);
        const out = 0.027 * Math.pow(Math.sin(Math.PI * u), 0.35);
        hp.push(V(s * (xS(0.71, z) + 0.004 + out), 0.71, z));
      }
      add(sweep(hp, rrect(0.013, 0.021, 8)), m.chrome, b, false);
      const btn = add(new THREE.CylinderGeometry(0.013, 0.016, 0.04, 20), m.chrome, b, false);
      btn.rotation.z = Math.PI / 2; btn.position.set(s * (xS(0.71, -0.312) + 0.018), 0.71, -0.312);
    }
    // blue enamel roundel on the nose of the bonnet bulge
    {
      const h = hitN(V(0, 5, 1.93), V(0, -1, 0)), badge = new THREE.Group();
      const disc = add(new THREE.CylinderGeometry(0.028, 0.029, 0.004, 40).rotateY(Math.PI / 2).rotateX(Math.PI / 2), new THREE.MeshPhysicalMaterial({ map: enamelBadge(), roughness: 0.3, metalness: 0.25, clearcoat: 1 }), badge, false);
      add(starGeometry(0.0158, 0.0028, 0.2), m.chrome, badge, false).position.z = 0.0021;
      add(new THREE.TorusGeometry(0.028, 0.0018, 6, 32), m.chrome, badge, false).position.z = 0.002;
      badge.position.copy(h.p).addScaledVector(h.n, 0.002); badge.lookAt(h.p.clone().add(h.n)); b.add(badge);
      (this.parts.bonnet ||= []).push(badge);
    }
    // trunk handle + badge
    const th = add(new RoundedBoxGeometry(0.035, 0.032, 0.068, 3, 0.012), m.chrome, b, false);
    th.rotation.x = -0.49; th.position.set(0, yT(0, -1.735) + 0.012, -1.735);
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
      const h = hitN(V(0, 5, -1.735), V(0, -1, 0)), dish = new THREE.Group();
      dish.position.copy(h.p); dish.lookAt(h.p.clone().add(h.n)); b.add(dish);
      add(new THREE.TorusGeometry(0.031, 0.004, 8, 36), m.chrome, dish, false);
      add(new THREE.CircleGeometry(0.031, 32), m.darkChrome, dish, false).position.z = 0.0015;
      add(new RoundedBoxGeometry(0.05, 0.013, 0.008, 2, 0.003), m.chrome, dish, false).position.z = 0.003;
      this.variant(dish, (q) => q.recessed); this.variant(th, (q) => !q.recessed);
    }
    const filler = new THREE.Group();
    { const h = mount(filler, -0.505, 0.548, false); filler.lookAt(h.p.clone().add(V(0, 0.4, -1))); filler.translateZ(0.016); }
    // a flat milled cap standing off the panel on a folded rubber neck
    const turned = (pts, mat, seg = 40) => add(new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)).reverse(), seg).rotateX(Math.PI / 2), mat, filler, false);
    turned([[0.05, -0.05], [0.05, -0.008], [0.044, 0], [0.048, 0.008], [0.042, 0.016], [0.044, 0.028]], m.rubber);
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
    onLid(scriptGeometry(0.285), -1.665, 0.004);
    onLid(ringStar(0.066, 0.0062, 0.009), -1.575, 0.0015);
    // chrome frame round the front plate (from July 1957)
    const pz = 2.222;
    for (const [w, h, x, y] of [[0.48, 0.012, 0, 0.416], [0.48, 0.012, 0, 0.304], [0.012, 0.12, 0.236, 0.36], [0.012, 0.12, -0.236, 0.36]]) {
      const surround = add(new THREE.BoxGeometry(w, h, 0.01), m.chrome, b, false);
      surround.position.set(x, y, pz);
      this.parts.front.push(surround);
    }
    // chrome strip along the top of each door
    for (const s of [-1, 1]) {
      const dp = [];
      for (let i = 0; i <= 20; i++) { const z = lerp(0.79, -0.32, i / 20); const hh = hitN(V(s * 0.707, 5, z), V(0, -1, 0)); dp.push(V(s * 0.707, hh.p.y + 0.004, z)); }
      this.variant(add(sweep(dp, rrect(0.034, 0.008, 8)), m.chrome, b, false), (h) => h.doorChrome);
    }
    // side mirror
    const mirrorStart = b.children.length;
    const mir = new THREE.Group();
    mir.position.set(0.735, 0.9, 0.62); b.add(mir);
    const foot = V(0.725, yT(0.725, 0.62), 0.62);
    const mountPlate = add(new THREE.SphereGeometry(1, 16, 8), m.chrome, b, false);
    mountPlate.position.copy(foot); mountPlate.scale.set(0.025, 0.014, 0.038);
    add(sweep([foot, V(0.728, 0.86, 0.62), V(0.735, 0.92, 0.635)], circle(0.008)), m.chrome);
    const mh = add(new THREE.SphereGeometry(0.05, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), m.chrome, mir);
    mh.rotation.x = Math.PI / 2; mh.scale.set(1, 0.55, 1); mh.position.set(0, 0.03, 0.01);
    const sideGlass = add(new THREE.CircleGeometry(0.046, 40), m.chrome, mir, false);
    sideGlass.position.set(0, 0.03, 0.009);
    sideGlass.rotation.y = Math.PI;
    // The driver's mirror looks down the left edge of the rear view.
    const mirrorFace = new THREE.CircleGeometry(0.045, 40);
    const coords = mirrorFace.attributes.uv;
    for (let i = 0; i < coords.count; i++) coords.setX(i, 0.035 + coords.getX(i)*0.25);
    this.sideMirror = add(mirrorFace, new THREE.MeshBasicMaterial({ color: 0xdde6e6 }), mir, false);
    this.sideMirror.rotation.y = Math.PI;
    this.sideMirror.position.set(0, 0.03, 0.008);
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
    box.scale.set(1, 0.7, 1.2); box.position.set(0.2, 0.275, -1.5);

    // chrome sill strip between the arches, and stone guards ahead of the rear wheels
    for (const s of [-1, 1]) {
      const sp = [];
      for (let i = 0; i <= 24; i++) { const z = lerp(AXLE_F - 0.42, AXLE_R + 0.41, i / 24); sp.push(V(s * (xS(0.27, z) + 0.004), 0.27, z)); }
      add(sweep(sp, rrect(0.004, 0.011, 6)), m.chrome, b, false);
      // stone guard: a brushed plate whose front edge stands 0.21 m tall and
      // whose top dips in a concave curve to meet the arch at about a third
      // of that, with a rolled chrome lip along the top (side photos)
      const NU = 12, NV = 8, gp = [], gi = [], lip = [];
      const z0 = AXLE_R + 0.6, z1 = AXLE_R + 0.4, yb = 0.26;
      for (let i = 0; i <= NU; i++) {
        const u = i / NU, z = lerp(z0, z1, u), yt = 0.375 + 0.105 * Math.pow(1 - u, 2);
        for (let j = 0; j <= NV; j++) {
          const y = lerp(yb, yt, j / NV);
          gp.push(s * (xS(y, z) + 0.005), y, z);
        }
        lip.push(V(s * (xS(yt, z) + 0.008), yt, z));
      }
      for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
        const a0 = i * (NV + 1) + j, a1 = a0 + NV + 1;
        if (s > 0) gi.push(a0, a0 + 1, a1, a1, a0 + 1, a1 + 1); else gi.push(a0, a1, a0 + 1, a1, a1 + 1, a0 + 1);
      }
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
      gg.setIndex(gi); gg.computeVertexNormals();
      add(gg, m.brushed, b, false);
      add(sweep(lip, rrect(0.012, 0.012, 8)), m.chrome, b, false);
    }

    // everything from here to the wheels belongs to the cabin
    b = cab;
    // leather cover over the folded-top well behind the seats
    const well = add(new RoundedBoxGeometry(1.1, 0.06, 0.46, 3, 0.025), m.leather, fr, false);
    well.position.set(0, 0.872, -0.78);
    this.well = well;

    // ---------- windscreen ----------
    const screenFrom = b.children.length;
    const wsGeo = new THREE.BufferGeometry();
    const wsPos = [], wsIdx = [], NU = 30, NV = 6;
    const wsPt = (u, v) => {
      const hw = lerp(0.665, 0.592, v);
      const x = u * hw, y = lerp(0.955 - 0.075 * u * u - 0.03 * u ** 6, 1.3 - 0.03 * u * u - 0.055 * u ** 8, v);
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
      if ([-0.19, 0.73].some(x => u < x && Math.hypot((u-x)*0.7, v*0.42) < 0.41 && v > 0.07)) continue;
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
    add(sweep(frame, rrect(0.026, 0.034, 10)), m.chrome);
    add(sweep(fr2, rrect(0.026, 0.034, 10)), m.chrome);
    const bead = [...fr2, ...frame].map((p) => V(p.x * 0.976, p.y - (p.y > 1.21 ? 0.017 : 0), p.z - 0.006));
    add(sweep(bead, rrect(0.012, 0.018, 6)), m.rubber, b, false);
    const gasket = [];
    for (let i = 0; i <= NU; i++) {
      const p = wsPt(2 * i / NU - 1, 0);
      gasket.push(V(p.x, p.y - 0.019, p.z + 0.011));
    }
    add(sweep(gasket, rrect(0.042, 0.032, 10)), m.rubber, cab, false);
    const base = [];
    for (let i = 0; i <= NU; i++) { const p = wsPt((i / NU) * 2 - 1, 0); base.push(V(p.x, p.y + 0.005, p.z)); }
    add(sweep(base, rrect(0.03, 0.012, 8)), m.chrome);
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
    for (const u of [-0.5, 0.42]) {
      const point = (du, v, offset) => wsPt(u + du, v).add(V(0, 0, offset));
      const pivot = point(0.31, 0, 0.014);
      const arm = new THREE.Group();
      arm.position.copy(pivot);
      b.add(arm);
      this.wipers.push(arm);
      const blade = Array.from({ length: 12 }, (_, i) => point(i / 20 - 0.275, 0.055 + i * 0.006, 0.006));
      add(sweep(blade.map(p => p.sub(pivot)), rrect(0.009, 0.009, 6)), m.rubber, arm, false);
      add(sweep([point(0.31, 0, 0.017), point(0.26, 0.04, 0.021), point(0, 0.09, 0.014)].map(p => p.sub(pivot)), circle(0.004, 8)), m.chrome, arm, false);
      add(new THREE.SphereGeometry(0.012, 12, 8), m.chrome, b, false).position.copy(point(0.31, 0, 0.014));
    }
    // rear view mirror
    // on a chrome foot in the middle of the dash, steadied by a thin rod from the frame
    const rv = add(new RoundedBoxGeometry(0.17, 0.052, 0.022, 3, 0.01), m.chrome, b, false);
    rv.position.set(0, 1.025, 0.15);
    const mirror = add(new THREE.PlaneGeometry(0.158, 0.041), new THREE.MeshBasicMaterial({ color: 0xdde6e6 }), b, false);
    mirror.position.copy(rv.position); mirror.position.z -= 0.012;
    mirror.rotation.y = Math.PI;
    mirror.visible = false;
    this.mirror = mirror;
    add(sweep([V(0, 0.955, 0.225), V(0, 0.985, 0.205), V(0, 1.04, 0.165)], circle(0.009, 10)), m.chrome, b, false);
    add(new RoundedBoxGeometry(0.05, 0.012, 0.07, 3, 0.005), m.chrome, b, false).position.set(0, 0.958, 0.225);
    add(sweep([V(0, 0.965, 0.235), V(0, 1.13, 0.145), V(0, 1.3, 0.008)], circle(0.0025, 6)), m.chrome, b, false);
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
      const dp = add(new RoundedBoxGeometry(0.04, 0.5, 0.78, 2, 0.015), m.leather, b, false);
      dp.position.set(s * 0.72, 0.66, -0.34);
      // padded top, a welt round the panel, and the chrome that is touched
      const cap = add(sweep([V(s * 0.69, 0.885, 0.04), V(s * 0.692, 0.888, -0.3), V(s * 0.688, 0.89, -0.72)], rrect(0.05, 0.03, 12)), m.leather, b, false); cap.receiveShadow = true;
      const welt = roundPoly([[0.0, 0.46], [0.0, 0.86], [-0.69, 0.865], [-0.69, 0.46]], 0.05, true);
      add(sweep(welt.map(([z, y]) => V(s * 0.699, y, z)), circle(0.003, 6), true), m.leatherDark, b, false);
      const plate = (y, z, r) => { const o = add(new THREE.CylinderGeometry(r, r * 1.15, 0.008, 24), m.chrome, b, false); o.rotation.z = Math.PI / 2; o.position.set(s * 0.695, y, z); };
      plate(0.8, -0.06, 0.02); plate(0.655, -0.13, 0.021); plate(0.8, -0.2, 0.014);
      add(sweep([V(s * 0.685, 0.8, -0.06), V(s * 0.672, 0.802, -0.075), V(s * 0.67, 0.803, -0.15)], rrect(0.008, 0.013, 8)), m.chrome, b, false);
      add(sweep([V(s * 0.685, 0.655, -0.13), V(s * 0.665, 0.64, -0.138), V(s * 0.66, 0.565, -0.16)], rrect(0.008, 0.013, 8)), m.chrome, b, false);
      const turn = add(new THREE.CylinderGeometry(0.008, 0.01, 0.03, 14), m.ivory, b, false); turn.rotation.z = Math.PI / 2; turn.position.set(s * 0.645, 0.562, -0.161);
      const arm = add(new RoundedBoxGeometry(0.06, 0.05, 0.3, 2, 0.02), m.leather, b, false);
      arm.position.set(s * 0.7, 0.75, -0.5);
    }
    // seats with pleats
    this.seats = [];
    for (const s of [-1, 1]) {
      const seat = new THREE.Group();
      seat.position.set(s * 0.33, 0.32, -0.45); seat.scale.y = 0.92;
      b.add(seat);
      const cush = add(new RoundedBoxGeometry(0.5, 0.14, 0.5, 3, 0.05), m.leather, seat);
      cush.position.set(0, 0.1, 0);
      for (let i = -2.5; i <= 2.5; i++) {   // broad flat pleats with a sewn seam between
        const p = add(new RoundedBoxGeometry(0.0665, 0.03, 0.42, 3, 0.006), m.leather, seat, false);
        p.position.set(i * 0.0668, 0.1615 - 0.0008 * i * i, 0.01);
      }
      const backrest = new THREE.Group();
      backrest.position.set(0, 0.14, -0.24); backrest.rotation.x = -0.22;
      seat.add(backrest);
      const br = add(new RoundedBoxGeometry(0.5, 0.58, 0.12, 3, 0.05), m.leather, backrest);
      br.position.set(0, 0.29, 0);
      for (let i = -2.5; i <= 2.5; i++) {
        const p = add(new RoundedBoxGeometry(0.0665, 0.46, 0.03, 3, 0.006), m.leather, backrest, false);
        p.position.set(i * 0.0668, 0.29, 0.0515 - 0.0008 * i * i);
      }
      const piping = roundPoly([[-0.235, 0.02], [0.235, 0.02], [0.235, 0.565], [-0.235, 0.565]], 0.048, true);
      for (const z of [-0.05, 0.05]) {
        add(sweep(piping.map(([x, y]) => V(x, y, z)), circle(0.004, 6), true), m.leatherDark, backrest, false);
      }
      this.seats.push(seat);
    }
    // tunnel + rear transverse seat / shelf
    const tun = add(new RoundedBoxGeometry(0.2, 0.16, 1.0, 2, 0.05), m.carpet, b, false);
    tun.position.set(0, 0.4, -0.2);
    const shelf = add(new RoundedBoxGeometry(0.82, 0.22, 0.3, 3, 0.05), m.leather, b, false);
    shelf.position.set(0, 0.5, -0.95);
    // dashboard (painted, like the real car) with padded top roll
    // it follows the scuttle, its ends curving back to the doors
    const along = (y, z, half = 0.715, N = 28) => Array.from({ length: N + 1 }, (_, i) => { const x = lerp(half, -half, i / N); return V(x, y, z - 0.055 * smooth(0.6, 0.72, Math.abs(x))); });
    add(sweep(along(0.8, 0.26), rrect(0.14, 0.235, 24)), m.paintPlain, b, false);
    // the padded top and the roll along the lower edge, in the seat leather
    const pad = [[0.085, -0.012], [0.09, 0.012], [0.05, 0.03], [-0.02, 0.034], [-0.062, 0.024], [-0.078, 0.004], [-0.072, -0.016], [-0.045, -0.022]].map(([a, c]) => [-a, c]);
    add(sweep(along(0.918, 0.235, 0.635), pad), m.leather, b, false);
    add(sweep(along(0.683, 0.202, 0.66), circle(0.013, 12)), m.leather, b, false);
    // hood over the two large dials
    const hood = new THREE.CatmullRomCurve3([[0.548, 0.775], [0.541, 0.845], [0.506, 0.905], [0.43, 0.937], [0.33, 0.946], [0.23, 0.937], [0.154, 0.905], [0.119, 0.845], [0.112, 0.775]].map(([x, y]) => V(x, y, 0.178))).getPoints(40);
    add(sweep(hood, rrect(0.075, 0.02, 14)), m.leather, b, false);
    // chrome air vents at both ends
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) add(new RoundedBoxGeometry(0.082, 0.0065, 0.018, 2, 0.003), m.chrome, b, false).position.set(s * 0.605, 0.79 + i * 0.0125, 0.181);
    // instruments as on the real car: rev counter left, speedometer right in
    // front of the driver, oil and water gauges below, clock in the glovebox lid
    this.needles = {};
    const needleMat = new THREE.MeshStandardMaterial({ color: 0xece2c4, roughness: 0.4 });
    const gauge = (x, y, r, kind) => {
      const g = new THREE.Group();
      g.position.set(x, y, 0.188); g.rotation.x = 0.12; b.add(g);
      add(new THREE.TorusGeometry(r * 1.02, r * 0.09, 10, 40), m.chrome, g, false);
      const face = add(new THREE.CircleGeometry(r, 40), new THREE.MeshStandardMaterial({ map: gaugeTexture(kind), roughness: 0.35, emissive: 0xffe0a0, emissiveIntensity: 0, emissiveMap: null }), g, false);
      face.rotation.y = Math.PI;
      const needle = new THREE.Group(); needle.position.z = -0.004; g.add(needle);
      if (kind === 'clock') {
        const gold = new THREE.MeshStandardMaterial({ color: 0xd8994a, metalness: 0.8, roughness: 0.3 });
        const hh = new THREE.Group(), mh = new THREE.Group(); needle.add(hh, mh);
        add(new THREE.BoxGeometry(r * 0.09, r * 0.5, 0.0015), gold, hh, false).position.y = r * 0.2;
        add(new THREE.BoxGeometry(r * 0.06, r * 0.75, 0.0015), gold, mh, false).position.set(0, r * 0.32, -0.001);
        this.clockHands = [hh, mh];
      } else {
        add(new THREE.BoxGeometry(r * 0.06, r * 0.88, 0.002), needleMat, needle, false).position.y = r * 0.34;
        const cap = add(new THREE.SphereGeometry(r * 0.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), m.chrome, needle, false);
        cap.rotation.x = -Math.PI / 2;
      }
      this.needles[kind] = needle;
      this.gaugeFaces = this.gaugeFaces || []; this.gaugeFaces.push(face.material);
      return g;
    };
    gauge(0.425, 0.83, 0.058, 'rpm');
    gauge(0.235, 0.83, 0.058, 'speed');
    gauge(0.365, 0.748, 0.022, 'oil');
    gauge(0.295, 0.748, 0.022, 'water');
    gauge(-0.235, 0.8, 0.032, 'clock');
    // red charge lamp between the big dials
    const chg = add(new THREE.SphereGeometry(0.008, 10, 8), new THREE.MeshStandardMaterial({ color: 0x8a1a10, emissive: 0xff2010, emissiveIntensity: 0 }), b, false);
    chg.position.set(0.33, 0.88, 0.183); this.chargeLamp = chg.material;
    // glovebox lid line and chrome handle
    const gloveLid = roundPoly([[-0.552,0.731],[-0.181,0.731],[-0.181,0.884],[-0.552,0.884]],0.022,true);
    add(sweep(gloveLid.map(([x,y]) => V(x,y,0.189)),circle(0.0016,6),true),m.black,b,false);
    const gh = add(new THREE.CapsuleGeometry(0.008, 0.07, 4, 8), m.chrome, b, false);
    gh.rotation.z = Math.PI / 2; gh.position.set(-0.39, 0.853, 0.18); gh.scale.set(1.25, 1, 1.25);
    const ghp = add(new THREE.SphereGeometry(1, 20, 10), m.chrome, b, false); ghp.scale.set(0.03, 0.013, 0.004); ghp.position.set(-0.39, 0.853, 0.188);
    // black bakelite pull knobs along the lower edge
    for (const kx of [0.585, 0.53, 0.075, 0.025, -0.025, -0.075]) {
      const bezel = add(new THREE.TorusGeometry(0.014,0.0025,6,20),m.chrome,b,false);
      bezel.position.set(kx,0.725,0.187);
      const k = add(new THREE.CylinderGeometry(0.011, 0.013, 0.025, 14), m.black, b, false);
      k.rotation.x = Math.PI / 2; k.position.set(kx, 0.725, 0.178);
    }
    // valve radio in the centre of the dash
    const radio = add(new RoundedBoxGeometry(0.24, 0.075, 0.02, 2, 0.006), m.chrome, b, false);
    radio.position.set(0.0, 0.8, 0.19);
    const dial = add(new THREE.PlaneGeometry(0.235, 0.0734), new THREE.MeshStandardMaterial({ map: radioTexture(), roughness: 0.25, metalness: 0.4, emissive: 0xffc070, emissiveIntensity: 0.0 }), b, false);
    dial.position.set(0.0, 0.8, 0.1795); dial.rotation.y = Math.PI;
    this.radioDial = dial.material;
    for (const sign of [-1,1]) {
      const knob = add(new THREE.CylinderGeometry(0.015,0.016,0.019,24),m.black,b,false);
      knob.rotation.x = Math.PI/2;
      knob.position.set(sign*0.095,0.813,0.17);
      const bezel = add(new THREE.TorusGeometry(0.015,0.0012,6,24),m.chrome,b,false);
      bezel.position.set(sign*0.095,0.813,0.161);
      const button = add(new THREE.SphereGeometry(0.004,12,8),m.brushed,b,false);
      button.position.set(sign*0.095,0.813,0.16);
    }
    for (let i=-2; i<=2; i++) {
      const key = add(new RoundedBoxGeometry(0.025,0.016,0.016,2,0.002),m.ivory,b,false);
      key.position.set(i*0.029,0.78,0.173);
    }
    // steering wheel (ivory, thin rim, chrome horn ring)
    const sw = new THREE.Group();
    sw.position.set(0.33, 0.87, 0.0);
    sw.rotation.x = 0.5;
    b.add(sw);
    const sws = new THREE.Group(); sw.add(sws); this.wheelSteer = sws;
    const rim = add(new THREE.TorusGeometry(0.205, 0.012, 10, 56), m.ivory, sws); rim.rotation.x = 0;
    for (const a of [-0.25, Math.PI + 0.25]) {
      const sp = add(new THREE.CylinderGeometry(0.0115, 0.023, 0.2, 18), m.ivory, sws, false);
      sp.rotation.z = a - Math.PI / 2; sp.scale.z = 0.5; sp.position.set(Math.cos(a) * 0.1, Math.sin(a) * 0.1, 0);
      const edge = add(new THREE.CylinderGeometry(0.002, 0.004, 0.15, 8), m.chrome, sws, false);
      edge.rotation.z = a - Math.PI / 2; edge.position.set(Math.cos(a) * 0.118, Math.sin(a) * 0.118, -0.0095);
    }
    const horn = add(new THREE.TorusGeometry(0.15, 0.0045, 6, 48, Math.PI * 1.15), m.chrome, sws, false); horn.position.z = -0.025; horn.rotation.z = Math.PI * 0.925;
    const hub = add(new THREE.CylinderGeometry(0.04, 0.05, 0.05, 20), m.ivory, sws, false); hub.rotation.x = Math.PI / 2; hub.position.z = -0.01;
    for (const r of [0.026,0.039]) {
      const ring = add(new THREE.TorusGeometry(r,0.0017,6,44),m.chrome,sws,false);
      ring.position.z = -0.036;
    }
    const hs = add(starGeometry(0.0225, 0.004, 0.16), m.chrome, sws, false); hs.position.z = -0.036; hs.rotation.y = Math.PI;
    const col = add(new THREE.CylinderGeometry(0.025, 0.03, 0.5), m.black, sw, false); col.rotation.x = Math.PI / 2; col.position.z = 0.25;
    // gear lever
    const gl = add(new THREE.CylinderGeometry(0.006, 0.008, 0.36), m.chrome, b, false); gl.position.set(0, 0.6, 0.0); gl.rotation.x = -0.35;
    const knob = add(new THREE.SphereGeometry(0.025, 16, 12), m.ivory, b, false); knob.position.set(0, 0.77, -0.06);

    // ---------- driver ----------
    this.driver = this.buildDriver();
    this.passenger = this.buildDriver(true);
    this.passenger.position.x = -0.66;
    b.add(this.driver, this.passenger);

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
    for (const [az, ra, out] of [[AXLE_F, 0.364, 0.74], [AXLE_R, 0.359, 0.775]]) for (const s of [-1, 1]) {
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
    const fitRearGlass = (geo, mat, parent, ...rects) => {
      // Complementary masks keep the glass confined to the actual aperture.
      const mask = (inside, outside, rect) => new THREE.CanvasTexture(canvasTex(512, 512, (ctx,w,h) => {
        ctx.fillStyle = outside; ctx.fillRect(0, 0, w, h);
        const [x0,x1,y0,y1] = rect;
        ctx.fillStyle = inside;
        ctx.beginPath(); ctx.roundRect(x0*w, y0*h, (x1-x0)*w, (y1-y0)*h, 24); ctx.fill();
      }));
      const maps = rects.map((r) => ({ shell: mask('black', 'white', r), glass: mask('white', 'black', r) }));
      mat.alphaMap = maps[0].shell; mat.alphaTest = 0.5;
      const pane = m.glass.clone();
      pane.onBeforeCompile = m.glass.onBeforeCompile;
      pane.alphaMap = maps[0].glass; pane.alphaTest = 0.1;
      const glassMesh = add(geo, pane, parent, false);
      glassMesh.renderOrder = 2; glassMesh.userData.maps = maps;
      return glassMesh;
    };
    const opening = [0.22, 0.78, 0.085, 0.34];
    m.soft.map = canvasWeave(opening);
    this.softTop = add(softGeo, m.soft);
    this.softPane = fitRearGlass(softGeo, m.soft, this.softTop, opening);
    const hardGeo = roofGeometry(HARD);
    shapeRoof(hardGeo, 0, true);
    this.hardTop = new THREE.Group();
    cab.add(this.hardTop);
    add(hardGeo, m.hard, this.hardTop);
    this.hardPane = fitRearGlass(hardGeo, m.hard, this.hardTop, [0.29, 0.71, 0.1, 0.32], [0.17, 0.83, 0.075, 0.36]);
    this.hardWindow = this.hardPane.userData.maps;
    const { NS, NU: roofColumns } = hardGeo.userData;
    for (const j of [0, roofColumns]) {
      const rail = [];
      for (let i = 0; i <= NS; i++) rail.push(V(0,0,0).fromBufferAttribute(hardGeo.attributes.position, i * (roofColumns + 1) + j));
      add(sweep(rail, circle(0.008, 8)), m.chrome, this.hardTop, false);
    }
    // tonneau (folded top boot)
    this.boot = new THREE.Group();
    cab.add(this.boot);
    add(new RoundedBoxGeometry(0.105, 1.39, 0.37, 5, 0.049), m.leather, this.boot, false);
    for (const s of [-1, 1]) {
      const edge = roundPoly([[-0.67, -0.16], [0.67, -0.16], [0.67, 0.16], [-0.67, 0.16]], 0.085, true);
      add(sweep(edge.map(([y, z]) => V(s * 0.044, y, z)), circle(0.004, 6), true), m.leatherDark, this.boot, false);
      for (const y of [0.23, 0.49, 0.65]) add(new THREE.SphereGeometry(0.009, 12, 6), m.chrome, this.boot, false).position.set(0.05, s * y, -0.139);
    }
    this.boot.rotation.z = Math.PI / 2;
    this.boot.position.set(0, 0.888, -1.16);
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
      const sl = new THREE.SpotLight(0xfff0d0, 0, 90, 0.375, 0.8, 1.4);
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
    const side = [[0.17, 0.066], [0.2, 0.074], [0.225, 0.0795], [0.25, 0.0815], [0.27, 0.08], [0.287, 0.0745], [0.299, 0.066], [0.3065, 0.056], [0.31, 0.047]];
    const crown = [[0.3125, 0.038], [0.3125, 0.034], [0.306, 0.033], [0.306, 0.029], [0.3145, 0.028], [0.315, 0.013], [0.308, 0.012], [0.308, 0.008], [0.3155, 0.007]];
    const tire = lathe([...side.map(([r, x]) => [r, -x]), ...crown.map(([r, x]) => [r, -x]), ...[...crown].reverse(), ...[...side].reverse()], 72);
    const wall = lathe([[0.2705, 0.0788], [0.2695, 0.0815], [0.26, 0.0827], [0.246, 0.0831], [0.232, 0.0822], [0.218, 0.0798], [0.206, 0.0765]], 96);
    const beads = [0.215, 0.263, 0.283].map(r =>
      new THREE.TorusGeometry(r, 0.0014, 5, 72).rotateY(Math.PI / 2).translate(r > 0.27 ? 0.0755 : r > 0.23 ? 0.08 : 0.0765, 0, 0));
    const rim = lathe([[0.0, 0.03], [0.12, 0.046], [0.15, 0.05], [0.17, 0.066]].reverse(), 64);
    const trim = lathe([[0.164, 0.058], [0.168, 0.071], [0.176, 0.082], [0.188, 0.087], [0.2, 0.085], [0.209, 0.0775]].reverse(), 80);
    // painted dome hubcap with a chrome lip (as delivered, body colour)
    const cap = lathe([[0.0, 0.118], [0.05, 0.1165], [0.08, 0.112], [0.101, 0.105]].reverse(), 80);
    const lip = lathe([[0.1, 0.106], [0.104, 0.1055], [0.12, 0.099], [0.136, 0.091], [0.148, 0.08], [0.152, 0.07]].reverse(), 80);
    const st = starGeometry(0.056, 0.007).rotateY(Math.PI / 2).translate(0.118, 0, 0);
    const ringStar = new THREE.TorusGeometry(0.057, 0.003, 6, 32); ringStar.rotateY(Math.PI / 2); ringStar.translate(0.121, 0, 0);
    this.wallMat = m.white.clone();
    return [[mergeGeometries([tire, ...beads]), m.tyre], [wall, this.wallMat], [rim, m.rubber], [trim, m.chrome], [cap, m.paintPlain], [lip, m.chrome], [st, m.chrome], [ringStar, m.chrome]];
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
      mat.metalness = p.metal ? 0.5 : 0;
      mat.roughness = p.metal ? 0.46 : p.hex === '#0a0b0d' ? 0.12 : 0.2;
    }
    this.paint = p;
    this.setHardtop(this.hardSpec);
  }
  setLeather(l) {
    this.mats.leather.color.set(l.hex);
    this.mats.leatherDark.color.set(l.hex).multiplyScalar(0.6);
    const c = new THREE.Color(l.hex);
    // charcoal rubber mats and haircord, only a breath of the trim colour
    this.mats.carpet.color.copy(c).multiplyScalar(0.4).lerp(new THREE.Color(0x3a3936), 0.96);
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
  setWhitewall(on) { this.wallMat.color.set(on ? 0xd9d4c8 : 0x2b2724); this.wallMat.roughness = on ? 0.75 : 0.92; }
  setRoof(mode) { this.target.roof = this.bareScreen ? 'open' : mode; }
  cycleRoof() {
    const order = ['open', 'soft', 'hard'];
    this.setRoof(order[(order.indexOf(this.target.roof) + 1) % 3]);
    return this.target.roof;
  }

  applyRoof(force) {
    const s = this.state;
    shapeRoof(this.softTop.geometry, s.fold, false);
    this.softTop.visible = s.fold < 0.995;
    const bs = smooth(0.75, 1, s.fold);
    const bv = bs * smooth(0.3, 0.7, s.hard);
    this.well.visible = bv > 0.01;
    this.boot.visible = bv > 0.01;
    this.boot.scale.set(Math.max(bv, 0.01), 1, Math.max(bv, 0.01));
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
    const PLEAT = 4.5 + 4*sev;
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
        const pl = along*PLEAT + across*0.05, tri = Math.abs(2*(pl-Math.floor(pl+0.5)));
        const crease = 0.5 + 0.5*tri;
        // paint only breaks on the crease lines themselves (kinks at tri 0 and 1)
        const cl = Math.max(1-smooth(0,0.2,tri), smooth(0.8,1,tri));
        const buckle = Math.sin(13*along+5*across)*0.5+0.5;
        w.copy(dir).multiplyScalar(D*f*crease*(1+0.08*buckle));
        const ridge = smooth(0.08,0.38,along)*smooth(0.02,0.19,dy);
        w.y = D*f*crease*(-0.12 + (end ? 1.28 : 0.4)*ridge) + D*f*0.19*(tri-0.5);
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
    for (const arm of this.wipers) arm.quaternion.setFromAxisAngle(this.wipeAxis, -0.52 * (1 - Math.cos(this.wipeTime * 5.4)));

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
    for (const g of this.gaugeFaces) g.emissiveIntensity = L * 0.12;
    this.radioDial.emissiveIntensity = L * 0.15;
    this.beams.forEach((beam,i) => {
      beam.intensity = this.damage.detached.includes('front'+(i ? 1 : -1)) ? 0 : L*590;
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
