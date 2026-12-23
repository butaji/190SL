// Seated occupants of the 190 SL: the driver, and a passenger in a headscarf.
// The figures are built by tools/people.py from CC0 human base meshes and
// stored as tex/people/<sex>.bin (car space: +X left, +Y up, +Z forward).
// Groups are returned at once; their meshes arrive when the file has loaded.
import * as THREE from 'three';
import { rng } from './util.js';
import { lite } from './device.js';
import { thinShadow } from './lighten.js';

const BASE = 'tex/people/';
const HINGE = new THREE.Vector3(0.3287, 1.2561, -0.4828); // printed by tools/people.py

function parse(buf) {
  const dv = new DataView(buf), dec = new TextDecoder(), parts = [];
  let o = 8;
  for (let i = dv.getUint32(4, true); i > 0; i--) {
    const name = dec.decode(new Uint8Array(buf, o, 8)).replace(/\0+$/, '');
    const nv = dv.getUint32(o + 12, true), ni = dv.getUint32(o + 16, true);
    const box = Array.from({ length: 6 }, (_, k) => dv.getFloat32(o + 20 + 4 * k, true));
    o += 44;
    const q = new Uint16Array(buf, o, nv * 3); o += (nv * 6 + 3) & ~3;
    const pos = new Float32Array(nv * 3);
    for (let k = 0; k < pos.length; k++) pos[k] = box[k % 3] + q[k] / 65535 * (box[3 + k % 3] - box[k % 3]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(buf, o, nv * 4), 4, true)); o += nv * 4;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(buf, o, nv * 2), 2)); o += nv * 8;
    const c = new Uint8Array(buf, o, nv * 4), col = new Float32Array(nv * 3); o += nv * 4;
    for (let k = 0; k < nv; k++) for (let j = 0; j < 3; j++) col[k * 3 + j] = Math.pow(c[k * 4 + j] / 255, 2.2);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(buf, o, ni), 1)); o += ni * 4;
    parts.push({ name, geo: g });
  }
  return parts;
}

function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  return new THREE.CanvasTexture(c);
}
// Locks of strands: opaque at the root, breaking into single hairs at the tip.
function strandTexture() {
  const r = rng(77);
  const t = canvas(256, 256, (x, w, h) => {
    for (let i = 0; i < 620; i++) {
      const x0 = r() * w, end = h * (0.55 + 0.45 * r()), v = 120 + r() * 135, sway = (r() - 0.5) * 9;
      x.strokeStyle = `rgb(${v | 0},${v | 0},${v | 0})`; x.lineWidth = 0.8 + r() * 1.5;
      x.beginPath(); x.moveTo(x0, 0); x.quadraticCurveTo(x0 + sway, end * 0.6, x0 + sway * 0.4, end); x.stroke();
    }
  });
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4;
  t.flipY = true;
  return t;
}
// Cotton: crumpled folds as a bump in object space, and a fine weave close up.
function cotton(m) {
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOP; varying mat3 vNM;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvOP = position; vNM = normalMatrix;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vOP; varying mat3 vNM;
      float ch(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
      float cn(vec3 p) { vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(ch(i), ch(i + vec3(1,0,0)), f.x), mix(ch(i + vec3(0,1,0)), ch(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(ch(i + vec3(0,0,1)), ch(i + vec3(1,0,1)), f.x), mix(ch(i + vec3(0,1,1)), ch(i + vec3(1,1,1)), f.x), f.y), f.z); }
      float crumple(vec3 p) {
        p += 0.022 * sin(p.yzx * 23.0) + 0.009 * sin(p.zxy * 61.0);
        float a = 1.0 - abs(2.0 * cn(p * vec3(9.0, 20.0, 11.0)) - 1.0), b = 1.0 - abs(2.0 * cn(p * vec3(27.0, 41.0, 25.0) + 5.0) - 1.0);
        return a * a * 0.0062 + b * b * 0.0018; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 wq = vOP * 5200.0;
        diffuseColor.rgb *= 1.0 + 0.10 * clamp(1.0 - length(fwidth(wq)) * 0.7, 0.0, 1.0) * sin(wq.x + wq.z) * sin(wq.y);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float fold0 = crumple(vOP), fe = 0.0015;
        vec3 fg = (vec3(crumple(vOP + vec3(fe, 0, 0)), crumple(vOP + vec3(0, fe, 0)), crumple(vOP + vec3(0, 0, fe))) - fold0) / fe;
        vec3 fv = vNM * fg;
        normal = normalize(normal - 0.5 * (fv - normal * dot(fv, normal)));
        diffuseColor.rgb *= 0.90 + 18.0 * min(fold0, 0.006);`);
  };
  return m;
}
let strands;
function materials(silk) {
  strands ||= strandTexture();
  // soft light through skin: a little red at the shadow edge
  const skin = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.56, sheen: 0.12, sheenRoughness: 0.5, sheenColor: new THREE.Color(0.55, 0.2, 0.12) });
  return {
    body: skin,
    fabric: cotton(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, side: THREE.DoubleSide })),
    hair: new THREE.MeshStandardMaterial({ map: strands, vertexColors: true, roughness: 0.46, alphaTest: 0.42, side: THREE.DoubleSide }),
    lens: new THREE.MeshPhysicalMaterial({ color: 0x0b0a09, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.88, side: THREE.DoubleSide }),
    silk,
    frame: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.25, side: THREE.DoubleSide }),
  };
}

async function fill(sex, g, mats) {
  const res = await fetch(BASE + sex + '.bin');
  if (!res.ok) throw new Error(sex + '.bin ' + res.status);
  for (const { name, geo } of parse(await res.arrayBuffer())) {
    const mesh = new THREE.Mesh(geo, mats[name === 'lock' ? 'hair' : name]);
    mesh.castShadow = name !== 'lens'; mesh.receiveShadow = true;
    if (name === 'lock') {
      geo.translate(-HINGE.x, -HINGE.y, -HINGE.z);
      const pivot = g.userData.lock = new THREE.Group();
      pivot.position.copy(HINGE); pivot.add(mesh); g.add(pivot);
    } else {
      g.add(mesh);
      if (lite && mesh.castShadow) thinShadow(mesh, 0.03);
    }
  }
}

// The driver's hands go round with the rim as far as the arms allow, then
// slide, and the forearms follow. From the driver's own eyes everything close
// to the head is left out, so the arms can stay in view.
function atTheWheel(m, held) {
  const prev = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.onBeforeCompile = function (sh, renderer) {
    prev.call(this, sh, renderer);
    sh.uniforms.turn = held.turn; sh.uniforms.ownEyes = held.eye;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float turn; varying vec3 vSeat;
        // about the steering column, which leans back 0.5 rad
        vec3 aboutColumn(vec3 v, float a) {
          const vec3 k = vec3(0.0, -0.4794, 0.8776);
          return v * cos(a) + cross(k, v) * sin(a) + k * dot(k, v) * (1.0 - cos(a));
        }`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        float hold = turn * smoothstep(-0.24, -0.02, position.z) * smoothstep(0.68, 0.80, position.y);
        objectNormal = aboutColumn(objectNormal, hold);`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSeat = position;
        const vec3 wheel = vec3(0.33, 0.87, 0.0);
        transformed = wheel + aboutColumn(transformed - wheel, hold);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float ownEyes; varying vec3 vSeat;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        if (ownEyes > 0.5 && (vSeat.z < -0.40 || distance(vSeat, vec3(0.33, 1.19, -0.57)) < 0.36)) discard;`);
  };
  m.customProgramCacheKey = () => key + '+wheel';
}
export function steerHands(fig, turn) {
  const { held } = fig.userData;
  if (held) held.turn.value = 0.7 * Math.tanh(turn / 0.7);
}
export function seeThroughOwnEyes(fig, on) {
  fig.userData.held.eye.value = on ? 1 : 0;
  if (fig.userData.lock) fig.userData.lock.visible = !on;
}

export function buildDriverFigure() {
  const g = new THREE.Group(); g.name = 'driver';
  const mats = materials(null);
  const held = g.userData.held = { turn: { value: 0 }, eye: { value: 0 } };
  for (const m of new Set(Object.values(mats))) if (m) atTheWheel(m, held);
  g.userData.ready = fill('man', g, mats).catch((e) => console.warn('driver', e));
  return g;
}

export function buildPassengerFigure() {
  const g = new THREE.Group(); g.name = 'passenger';
  const t = canvas(128, 128, (x) => {
    x.fillStyle = '#b3201f'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#f0e2c4';
    for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { x.beginPath(); x.arc(i * 16 + (j % 2) * 8 + 4, j * 16 + 8, 2.5, 0, 7); x.fill(); }
  });
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const silk = g.userData.silk = new THREE.MeshPhysicalMaterial({ map: t, roughness: 0.42, sheen: 0.6, sheenRoughness: 0.35, side: THREE.DoubleSide });
  g.userData.ready = fill('woman', g, materials(silk)).catch((e) => console.warn('passenger', e));
  return g;
}

// The wind lifts the loose lock over the driver's forehead. open: 0..1, roof down.
let clock = 0;
export function animateHair(fig, dt, speed, open) {
  const p = fig.userData.lock;
  if (!p) return;
  clock += dt;
  const gust = Math.min(1, Math.abs(speed) / 28) * open;
  p.rotation.x = -gust * (0.42 + 0.10 * Math.sin(clock * 11) + 0.06 * Math.sin(clock * 17.3)) + 0.015 * Math.sin(clock * 1.3);
  p.rotation.z = 0.10 * gust * Math.sin(clock * 8.2);
}
