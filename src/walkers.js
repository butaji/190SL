// People on foot: lofted bodies on a small skeleton, one draw call each.
// Eight joints (hips, knees, shoulders, elbows) are enough for a natural walk.
// Metres, +Z forward, feet at y = 0.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SEG = 9;
// bones: 0 body, 1/2 thighs, 3/4 shins, 5/6 upper arms, 7/8 forearms
const JOINTS = [
  [-1, 0, 0, 0], [0, 0.088, 0.9, 0], [0, -0.088, 0.9, 0], [1, 0.088, 0.49, 0.008], [2, -0.088, 0.49, 0.008],
  [0, 0.192, 1.39, -0.01], [0, -0.192, 1.39, -0.01], [5, 0.21, 1.11, -0.012], [6, -0.21, 1.11, -0.012],
];

// rings: [x, y, z, half width, half depth, bone, other bone, its share]
function loft(rings, color) {
  const pos = [], col = [], si = [], sw = [], idx = [], c = new THREE.Color(color);
  for (const [x, y, z, a, b, bone = 0, other = 0, share = 0] of rings) for (let i = 0; i < SEG; i++) {
    const t = i / SEG * Math.PI * 2;
    pos.push(x + Math.cos(t) * a, y, z + Math.sin(t) * b); col.push(c.r, c.g, c.b);
    si.push(bone, other, 0, 0); sw.push(1 - share, share, 0, 0);
  }
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < SEG; i++) {
    const p = j * SEG + i, q = j * SEG + (i + 1) % SEG;
    // rings run from the top down
    idx.push(p, q, p + SEG, q, q + SEG, p + SEG);
  }
  return finish(pos, col, si, sw, idx);
}
function finish(pos, col, si, sw, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function ball(x, y, z, a, b, c, bone, color, down = Math.PI, tilt = 0) {
  const s = new THREE.SphereGeometry(1, 10, 7, 0, Math.PI * 2, 0, down).rotateX(tilt).scale(a, b, c).translate(x, y, z);
  const n = s.attributes.position.count, k = new THREE.Color(color);
  return finish([...s.attributes.position.array], Array(n).fill([k.r, k.g, k.b]).flat(), Array(n).fill([bone, 0, 0, 0]).flat(), Array(n).fill([1, 0, 0, 0]).flat(), [...s.index.array]);
}

function figure({ skin, hair, top, legs, shoes, skirt, hat, bun }) {
  const out = [];
  const w = skirt ? 0.92 : 1;
  out.push(loft([
    [0, 1.488, -0.012, 0.064, 0.062], [0, 1.455, -0.014, 0.118 * w, 0.072], [0, 1.405, -0.014, 0.172 * w, 0.088], [0, 1.34, -0.006, 0.18 * w, 0.104],
    [0, 1.24, 0.004, 0.166 * w, skirt ? 0.118 : 0.112], [0, 1.12, 0, 0.142 * w, 0.1], [0, 1.03, 0, (skirt ? 0.13 : 0.15), 0.102], [0, 0.95, -0.004, skirt ? 0.176 : 0.186, 0.124], [0, 0.87, -0.004, skirt ? 0.176 : 0.19, 0.128],
  ], top));
  out.push(loft([[0, 1.585, 0.004, 0.056, 0.06], [0, 1.525, -0.004, 0.056, 0.058], [0, 1.45, -0.014, 0.075, 0.066]], skin));
  // head, jaw, nose, ears
  out.push(ball(0, 1.665, 0.006, 0.074, 0.104, 0.094, 0, skin), ball(0, 1.612, 0.03, 0.054, 0.052, 0.062, 0, skin), ball(0, 1.652, 0.102, 0.012, 0.022, 0.016, 0, skin));
  for (const s of [-1, 1]) out.push(ball(s * 0.075, 1.655, -0.004, 0.01, 0.026, 0.018, 0, skin));
  out.push(ball(0, 1.676, -0.006, 0.083, 0.107, 0.101, 0, hair, Math.PI * 0.53, -0.62));
  if (bun) out.push(ball(0, 1.69, -0.115, 0.042, 0.042, 0.038, 0, hair));
  if (hat) {
    out.push(loft([[0, 1.822, -0.004, 0.002, 0.002], [0, 1.82, -0.004, 0.07, 0.082], [0, 1.80, -0.004, 0.083, 0.097], [0, 1.728, -0.002, 0.088, 0.104], [0, 1.722, 0, 0.148, 0.165], [0, 1.714, 0, 0.148, 0.165], [0, 1.716, 0, 0.085, 0.1]], hat));
  }
  for (const s of [1, -1]) {
    const T = s > 0 ? 1 : 2, S = T + 2, U = T + 4, F = T + 6, x = s * 0.088, wide = skirt ? 0.88 : 1.06;
    out.push(loft([
      [x, 0.93, -0.004, 0.068 * wide, 0.074 * wide, 0, T, 0.5], [x, 0.84, 0, 0.082 * wide, 0.088 * wide, T], [x, 0.7, 0.004, 0.073 * wide, 0.079 * wide, T], [x, 0.56, 0.008, 0.058 * wide, 0.063 * wide, T, S, 0.15],
      [x, 0.49, 0.008, 0.053 * wide, 0.058 * wide, T, S, 0.5], [x, 0.42, 0, 0.05 * wide, 0.056 * wide, S, T, 0.15], [x, 0.31, -0.01, 0.052 * wide, 0.06 * wide, S], [x, 0.18, -0.006, skirt ? 0.034 : 0.05, skirt ? 0.038 : 0.056, S], [x, 0.085, 0, skirt ? 0.03 : 0.052, skirt ? 0.034 : 0.06, S],
    ], legs));
    out.push(ball(x, 0.045, 0.05, 0.046, 0.05, 0.132, S, shoes), ball(x, 0.07, -0.01, 0.041, 0.055, 0.055, S, shoes));
    // sleeve to above the elbow, then the bare arm
    const a = s * 0.192, b = s * 0.212, d = s * 0.222;
    out.push(ball(s * 0.178, 1.392, -0.012, 0.062, 0.056, 0.062, U, top));
    out.push(loft([[s * 0.158, 1.425, -0.012, 0.03, 0.05, 0, U, 0.4], [a, 1.4, -0.012, 0.05, 0.057, U], [a, 1.3, -0.012, 0.053, 0.056, U], [b, 1.2, -0.012, 0.05, 0.053, U], [b, 1.195, -0.012, 0.03, 0.03, U]], top));
    out.push(loft([[b, 1.24, -0.012, 0.038, 0.041, U], [b, 1.14, -0.012, 0.035, 0.038, U, F, 0.2], [b, 1.09, -0.012, 0.034, 0.036, F, U, 0.35], [d, 1.02, -0.008, 0.034, 0.036, F], [d, 0.9, 0, 0.024, 0.028, F], [d, 0.84, 0, 0.021, 0.026, F]], skin));
    out.push(ball(d, 0.79, 0.004, 0.018, 0.062, 0.036, F, skin));
  }
  if (skirt) {
    // a full skirt hangs from the waist and swings with both legs
    const g = loft([[0, 1.04, 0, 0.133, 0.106], [0, 0.95, 0, 0.185, 0.15], [0, 0.8, 0, 0.225, 0.195], [0, 0.62, 0, 0.268, 0.245], [0, 0.49, 0, 0.292, 0.27], [0, 0.485, 0, 0.27, 0.25]], skirt);
    const p = g.attributes.position, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
    for (let i = 0; i < p.count; i++) {
      const pull = Math.max(0, 0.95 - p.getY(i)) * 1.1, l = Math.min(1, Math.max(0, 0.5 + p.getX(i) / 0.3));
      si.setXYZW(i, 0, 1, 2, 0); sw.setXYZW(i, 1 - pull, pull * l, pull * (1 - l), 0);
    }
    out.push(g);
  }
  const g = mergeGeometries(out);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.3);
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-0.8, 0, -0.8), new THREE.Vector3(0.8, 2, 0.8));
  return g;
}

const CAST = [
  { skin: 0xc08a66, hair: 0x2a1d14, top: 0xe6dfcf, legs: 0x3c4654, shoes: 0x2b1c12, hat: 0xd9c48f, tall: 1.03 },
  { skin: 0xcf9a78, hair: 0x3a2415, top: 0xb5473c, legs: 0xcf9a78, shoes: 0x8d3a2c, skirt: 0xb5473c, bun: true, tall: 0.95 },
  { skin: 0xb67951, hair: 0x15110e, top: 0x7e9aa6, legs: 0x8a7c62, shoes: 0x3d2a1b, tall: 1.0 },
  { skin: 0xd3a384, hair: 0x6b4523, top: 0xf1ead9, legs: 0xd3a384, shoes: 0xd8cdb8, skirt: 0x4b6f8f, hat: 0xe4d3a2, tall: 0.94 },
  { skin: 0xb98663, hair: 0x8b8680, top: 0x4c5a48, legs: 0x4a4038, shoes: 0x231a14, hat: 0x3a3a3c, tall: 0.97 },
  { skin: 0xc8916c, hair: 0x23160f, top: 0xe3c367, legs: 0xc8916c, shoes: 0x5a2f20, skirt: 0xe9e0c8, tall: 0.96 },
];
const shapes = [];
let material;

export function walker(n) {
  const k = n % CAST.length, look = CAST[k];
  material ||= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86 });
  const mesh = new THREE.SkinnedMesh(shapes[k] ||= figure(look), material), bones = [];
  for (const [parent, x, y, z] of JOINTS) {
    const bone = new THREE.Bone(), from = parent < 0 ? [0, 0, 0] : JOINTS[parent].slice(1);
    bone.position.set(x - from[0], y - from[1], z - from[2]);
    (parent < 0 ? mesh : bones[parent]).add(bone);
    bones.push(bone);
  }
  mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.boundingSphere = mesh.geometry.boundingSphere;
  mesh.castShadow = mesh.receiveShadow = true;
  const group = new THREE.Group();
  group.scale.setScalar(look.tall);
  group.add(mesh);
  return { group, bones, stride: 1.42 * look.tall };
}

// way: metres walked. pace: 0 standing .. 1 walking.
export function stride({ bones, stride }, way, pace) {
  const p = way / stride * Math.PI * 2;
  bones[0].position.y = -0.018 * pace * (0.5 - 0.5 * Math.cos(2 * p + Math.PI));
  bones[0].rotation.set(0.03 * pace, 0.05 * pace * Math.sin(p), 0);
  for (const [i, s] of [[0, p], [1, p + Math.PI]]) {
    // the leg swings forward with the knee folded and lands almost straight
    bones[1 + i].rotation.x = -pace * (0.06 + 0.4 * Math.sin(s));
    bones[3 + i].rotation.x = 0.04 + pace * (0.08 + 0.85 * Math.max(0, Math.cos(s + 0.25)) ** 1.6);
    bones[5 + i].rotation.set(pace * 0.36 * Math.sin(s), 0, (i ? -1 : 1) * 0.07);
    bones[7 + i].rotation.x = -0.16 - pace * (0.2 - 0.14 * Math.sin(s));
  }
}
