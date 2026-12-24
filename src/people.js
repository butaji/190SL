// Seated occupants of the 190 SL: the driver, and a passenger in a headscarf.
// The figures are built by tools/people.py from CC0 human base meshes and
// stored as tex/people/<sex>.bin (car space: +X left, +Y up, +Z forward).
// Groups are returned at once; their meshes arrive when the file has loaded.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './util.js';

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
// broad soft hollows, with a few pulled creases where they meet
        p += 0.03 * (vec3(cn(p * 7.0), cn(p * 7.0 + 9.0), cn(p * 7.0 + 21.0)) - 0.5);
        float a = cn(p * vec3(8.0, 13.0, 9.0)), b = cn(p * vec3(19.0, 27.0, 17.0) + 5.0);
        float crease = 1.0 - smoothstep(0.0, 0.22, abs(cn(p * vec3(5.0, 11.0, 6.0) + 40.0) - 0.5));
        // cloth pulled tight from the shoulder and the crook of the elbow: long
        // creases that fan out along the sleeve
        float pull = cn(vec3(p.x * 5.0 + p.y * 16.0, p.y * 6.0 - p.z * 20.0, p.z * 8.0) + 70.0), tight = 1.0 - smoothstep(0.0, 0.16, abs(pull - 0.5));
        return a * 0.0095 + b * 0.0026 + crease * crease * 0.0022 + tight * tight * 0.0030; }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 wq = vOP * 5200.0;
        diffuseColor.rgb *= 1.0 + 0.10 * clamp(1.0 - length(fwidth(wq)) * 0.7, 0.0, 1.0) * sin(wq.x + wq.z) * sin(wq.y);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        float fold0 = crumple(vOP), fe = 0.0015;
        vec3 fg = (vec3(crumple(vOP + vec3(fe, 0, 0)), crumple(vOP + vec3(0, fe, 0)), crumple(vOP + vec3(0, 0, fe))) - fold0) / fe;
        vec3 fv = vNM * fg;
        normal = normalize(normal - 0.85 * (fv - normal * dot(fv, normal)));
        diffuseColor.rgb *= 0.80 + 16.0 * min(fold0, 0.0125);`);
  };
  return m;
}
// Dark glass still mirrors the sky and the road ahead.
const shades = (o) => { const m = new THREE.MeshPhysicalMaterial(o);
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectSpecular *= 3.0;'); };
  m.customProgramCacheKey = () => 'shades'; return m; };
let strands;
function materials(silk) {
  strands ||= strandTexture();
  // soft light through skin: a little red at the shadow edge
  const skin = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.56, sheen: 0.12, sheenRoughness: 0.5, sheenColor: new THREE.Color(0.55, 0.2, 0.12) });
  // sunlit road, bonnet and red leather throw light up under the chin and brow
  skin.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= vec3(1.95, 1.72, 1.55);'); };
  skin.customProgramCacheKey = () => 'skin-bounce';
  return {
    body: skin,
    fabric: cotton(new THREE.MeshStandardMaterial({ color: 0xcfccc6, vertexColors: true, roughness: 0.93, side: THREE.DoubleSide })),
    hair: new THREE.MeshStandardMaterial({ map: strands, vertexColors: true, roughness: 0.6, bumpMap: strands, bumpScale: 1.6, envMapIntensity: 0.6, alphaTest: 0.42, side: THREE.DoubleSide }),
    lens: shades({ color: 0x0b0a09, roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.97, side: THREE.DoubleSide }),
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
    } else g.add(mesh);
  }
}

export function buildDriverFigure() {
  const g = new THREE.Group(); g.name = 'driver';
  g.userData.ready = fill('man', g, materials(null)).catch((e) => console.warn('driver', e));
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

// ---- walkers beside the road: tools/walkers.py, one skinned mesh per person --------
// Joints in the rest pose (left side; the right mirrors it), as in the tool.
const JOINTS = {
  man: { hips: [0, 0.885, 0], chest: [0, 1.02, -0.005], head: [0, 1.395, -0.012], upper: [0.185, 1.345, -0.012], fore: [0.3, 1.085, -0.01], thigh: [0.092, 0.885, 0], shin: [0.128, 0.475, -0.005], foot: [0.172, 0.085, -0.05] },
  woman: { hips: [0, 0.885, 0], chest: [0, 1.0, 0], head: [0, 1.355, 0], upper: [0.155, 1.32, -0.015], fore: [0.248, 1.065, -0.022], thigh: [0.09, 0.885, 0], shin: [0.103, 0.475, 0], foot: [0.124, 0.09, -0.035] },
};
const BONES = ['hips', 'chest', 'head', 'upperL', 'foreL', 'thighL', 'shinL', 'footL', 'upperR', 'foreR', 'thighR', 'shinR', 'footR'];
const PARENT = { chest: 'hips', head: 'chest', upper: 'chest', fore: 'upper', thigh: 'hips', shin: 'thigh', foot: 'shin' };
const loaded = {};
const load = (sex) => loaded[sex] ||= fetch(`${BASE}walk_${sex}.bin`).then((r) => { if (!r.ok) throw new Error('walk_' + sex + ' ' + r.status); return r.arrayBuffer(); }).then(parse);
let cloth;
export function buildWalker({ sex, top, bottom, hat, tall = 1 }) {
  const group = new THREE.Group(), bones = {}, J = JOINTS[sex];
  const joint = (n) => { const p = J[n.replace(/[LR]$/, '')]; return new THREE.Vector3(n.endsWith('R') ? -p[0] : p[0], p[1], p[2]); };
  const list = BONES.map((n) => { const b = bones[n] = new THREE.Bone(); b.name = n; return b; });
  for (const n of BONES) {
    const kind = n.replace(/[LR]$/, ''), up = PARENT[kind], parent = up && (bones[up] ? up : up + n.slice(-1));
    bones[n].position.copy(joint(n)); if (parent) { bones[n].position.sub(joint(parent)); bones[parent].add(bones[n]); }
  }
  group.scale.setScalar(tall);
  bones.hips.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(list);   // measured before the first step
  load(sex).then((parts) => {
    const tint = { top: new THREE.Color(top), bottom: new THREE.Color(bottom) }, geos = [];
    for (const { name, geo } of parts) {
      if (name === 'hat' && !hat) continue;
      const g = geo.clone(), uv = g.attributes.uv, n = uv.count, si = new Uint8Array(n * 4), sw = new Float32Array(n * 4), c = g.attributes.color;
      for (let i = 0; i < n; i++) {
        const a = Math.floor(uv.getX(i)), w = uv.getX(i) - a;
        si[i * 4] = a; si[i * 4 + 1] = uv.getY(i); sw[i * 4] = w; sw[i * 4 + 1] = 1 - w;
        if (tint[name]) c.setXYZ(i, c.getX(i) * tint[name].r, c.getY(i) * tint[name].g, c.getZ(i) * tint[name].b);
      }
      g.deleteAttribute('uv');
      g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
      geos.push(g);
    }
    cloth ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide });
    const mesh = new THREE.SkinnedMesh(mergeGeometries(geos), cloth);
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.add(bones.hips);
    mesh.bind(skeleton, new THREE.Matrix4());
    // roomy enough for every phase of the stride, so culling never clips a leg
    mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.3);
    group.add(mesh);
  }).catch((e) => console.warn('walker', e));
  // one stride per 2 pi of phase; the leg swings forward bent and lands straight
  const walk = (phase, open = 1) => {
    const rest = J.hips[1];
    bones.hips.position.y = rest - 0.012 + 0.014 * Math.cos(phase * 2);
    bones.hips.rotation.set(0, 0.07 * open * Math.sin(phase), 0.025 * Math.cos(phase));
    bones.chest.rotation.set(0.03, -0.13 * open * Math.sin(phase), -0.02 * Math.cos(phase));
    bones.head.rotation.set(-0.02, 0.06 * Math.sin(phase), 0);
    for (const [s, k] of [['L', 1], ['R', -1]]) {
      const a = phase + (k < 0 ? Math.PI : 0), sw = Math.sin(a), lift = Math.max(0, Math.cos(a));
      bones['thigh' + s].rotation.x = -0.40 * open * sw - 0.10 * lift + 0.02;
      bones['shin' + s].rotation.x = 0.06 + 0.85 * open * lift * lift + 0.10 * Math.max(0, -Math.cos(a));
      bones['foot' + s].rotation.x = 0.16 * open * -sw + 0.12 * lift;
      bones['upper' + s].rotation.set(0.36 * open * sw, 0, -k * 0.30);
      bones['fore' + s].rotation.set(-0.22 - 0.16 * Math.max(0, -sw), 0, k * 0.10);
    }
  };
  walk(0);
  return { group, walk };
}
