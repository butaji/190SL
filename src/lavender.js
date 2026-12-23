// Lavender fields. Near the road each six-metre length of row is six rounded
// bushes with flower spikes; further off the same length becomes a lumpy
// mound, then a plain ridge. Fields are cut into blocks so only the part
// beside the car is drawn in full.
import * as THREE from 'three';
import { noise, rng } from './util.js';

const L = 6, BLOCK = 36;
const LEAF = new THREE.Color(0x56614a), SHADE = new THREE.Color(0x2f3828);
const FLOWER = new THREE.Color(0x8672c2), TIP = new THREE.Color(0xa696da);

function geometry(pos, nor, col) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

// A half tube along z. waves > 0 gives it the outline of separate bushes.
function mound(along, around, waves) {
  const pos = [], nor = [], col = [], c = new THREE.Color();
  const point = (i, j) => {
    const z = -L / 2 + i / along * L, a = j / around * Math.PI;
    const r = 0.46 - (waves ? 0.13 * Math.cos(i / along * waves * 2 * Math.PI) : 0) * 0.9;
    c.copy(SHADE).lerp(FLOWER, Math.sin(a) ** 0.8);
    return { p: [Math.cos(a) * r, Math.sin(a) * r * 1.15, z], n: [Math.cos(a), Math.sin(a) + 0.35, 0], c: c.toArray() };
  };
  for (let i = 0; i < along; i++) for (let j = 0; j < around; j++) {
    const a = point(i, j), b = point(i, j + 1), d = point(i + 1, j), e = point(i + 1, j + 1);
    for (const v of [a, b, d, b, e, d]) { pos.push(...v.p); nor.push(...v.n); col.push(...v.c); }
  }
  return geometry(pos, nor, col);
}

// Foliage cushions with a fan of flower spikes on thin stems.
function bushes() {
  const r = rng(1789), pos = [], nor = [], col = [];
  const tri = (a, b, c, n, ca, cb, cc) => { pos.push(...a, ...b, ...c); nor.push(...n, ...n, ...n); col.push(...ca, ...cb, ...cc); };
  const shade = SHADE.toArray(), leaf = LEAF.toArray();
  for (let k = 0; k < L; k++) {
    const z0 = -L / 2 + 0.5 + k + (r() - 0.5) * 0.18, size = 0.36 + r() * 0.08;
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2, b = (i + 1) / 6 * Math.PI * 2;
      const lo = (t) => [Math.cos(t) * size, 0, z0 + Math.sin(t) * size * 1.15];
      const up = (t) => [Math.cos(t) * size * 0.72, size * 0.72, z0 + Math.sin(t) * size * 0.8];
      const n = [Math.cos((a + b) / 2), 0.7, Math.sin((a + b) / 2)], top = [0, size * 0.95, z0];
      tri(lo(a), up(a), lo(b), n, shade, leaf, shade);
      tri(up(a), up(b), lo(b), n, leaf, leaf, shade);
      tri(up(a), top, up(b), [0, 1, 0], leaf, leaf, leaf);
    }
    for (let i = 0; i < 20; i++) {
      const a = r() * Math.PI * 2, lean = Math.sqrt(r()), w = 0.02 + r() * 0.014, h = size + 0.2 + r() * 0.14;
      const bx = Math.cos(a) * lean * size * 0.75, bz = z0 + Math.sin(a) * lean * size * 0.85, by = size * (0.92 - 0.4 * lean);
      const tx = bx * 1.75, tz = z0 + (bz - z0) * 1.65, ty = h * (1 - 0.28 * lean);
      const f = r() * Math.PI, dx = Math.cos(f) * w, dz = Math.sin(f) * w;
      const c = FLOWER.clone().lerp(TIP, r()).multiplyScalar(0.8 + r() * 0.35).toArray();
      const mx = (bx + tx * 2) / 3, my = (by + ty * 2) / 3, mz = (bz + tz * 2) / 3;
      tri([mx - dx, my, mz - dz], [tx, ty, tz], [mx + dx, my, mz + dz], [bx, 0.8, bz - z0], c, c, c);
      tri([bx, by, bz], [mx - dx, my, mz - dz], [mx + dx, my, mz + dz], [bx, 0.8, bz - z0], leaf, c, c);
    }
  }
  return geometry(pos, nor, col);
}

export function buildLavender(world, scene, rows) {
  const shapes = [bushes(), mound(12, 3, 6), mound(1, 2, 0)];
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
  mat.onBeforeCompile = (sh) => {
    // the back of a spike is lit like its front
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);');
  };
  mat.customProgramCacheKey = () => 'lavender';
  const blocks = new Map();
  for (const row of rows) {
    const key = row[4] + ':' + Math.floor(row[0] / BLOCK) + ':' + Math.floor(row[2] / BLOCK);
    if (!blocks.has(key)) blocks.set(key, []);
    blocks.get(key).push(row);
  }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler(), P = new THREE.Vector3(), S = new THREE.Vector3(), c = new THREE.Color();
  const lods = [];
  for (const list of blocks.values()) {
    const mesh = new THREE.InstancedMesh(shapes[1], mat, list.length);
    list.forEach(([x, y, z, a], i) => {
      const dx = -3 * Math.sin(a), dz = 3 * Math.cos(a);
      const slope = (world.heightRaw(x + dx, z + dz) - world.heightRaw(x - dx, z - dz)) / 6;
      Q.setFromEuler(E.set(-Math.atan(slope), -a, 0, 'YXZ'));
      const grow = 0.92 + 0.2 * noise(x / 9, z / 9) + 0.08 * noise(x, z);
      mesh.setMatrixAt(i, M.compose(P.set(x, y, z), Q, S.set(grow, grow, Math.hypot(1, slope))));
      // some plants flower earlier, some rows are dry
      const v = 0.92 + 0.2 * noise(x / 14 + 7, z / 14), dry = Math.max(0, noise(x / 22, z / 22 + 5)) * 0.3;
      mesh.setColorAt(i, c.setRGB(v * (1 + dry * 0.5), v * (1 + dry * 0.35), v * (1 - dry)));
    });
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    // the bounds must outlive the change of shape
    lods.push({ mesh, bounds: mesh.boundingSphere });
    scene.add(mesh);
  }
  return (eye, q) => {
    for (const { mesh, bounds } of lods) {
      const d = bounds.distanceToPoint(eye);
      mesh.visible = d < 1100 * q;
      mesh.geometry = shapes[d < 24 * q ? 0 : d < 130 * q ? 1 : 2];
    }
  };
}
