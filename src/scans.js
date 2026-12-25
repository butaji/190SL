// Scanned roadside props (Poly Haven, CC0): limestone boulders, verge stones,
// shrubs and ground plants. Built by tools/scans.py into tex/scans/.
// loadScans() runs once in the loading path; placeScans() is called from the
// ground-cover builder and replaces the procedural rocks near the road.
// Any failure leaves LIB unset and the procedural scenery is used unchanged.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './util.js';
import { ROAD_W, coastZ } from './world.js';
import { texURL } from './device.js';
import { outcropMaterial } from './pbr.js';

const BASE = 'tex/scans/';
let LIB = null; // { geo: {key: BufferGeometry}, mat: {key: Material}, radius: {key: r} }

// IEEE half to float for the UV stream
function half(h) {
  const sg = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023;
  if (e === 0) return sg * m * 2 ** -24;
  if (e === 31) return m ? NaN : sg * Infinity;
  return sg * (1 + m / 1024) * 2 ** (e - 15);
}

function decode(bin, g) {
  const v = g.v, nIdx = g.n;
  const q = new Int16Array(bin, g.po, v * 3), nq = new Int8Array(bin, g.no, v * 3);
  const tq = new Uint16Array(bin, g.to, v * 2), iq = new Uint16Array(bin, g.io, nIdx);
  const pos = new Float32Array(v * 3), nor = new Float32Array(v * 3), uv = new Float32Array(v * 2);
  for (let i = 0; i < v; i++) {
    for (let k = 0; k < 3; k++) {
      pos[i * 3 + k] = g.c[k] + (q[i * 3 + k] / 32767) * g.e[k];
      nor[i * 3 + k] = nq[i * 3 + k] / 127;
    }
    uv[i * 2] = half(tq[i * 2]); uv[i * 2 + 1] = half(tq[i * 2 + 1]);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(new Uint16Array(iq), 1));
  geo.computeBoundingSphere();
  return geo;
}

export async function loadScans(renderer) {
  LIB = null;
  try {
    const meta = await fetch(BASE + 'scans.json').then((r) => { if (!r.ok) throw new Error('scans.json'); return r.json(); });
    const bin = await fetch(BASE + 'scans.bin').then((r) => { if (!r.ok) throw new Error('scans.bin'); return r.arrayBuffer(); });
    const tl = new THREE.TextureLoader();
    const aniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    const tex = async (url, srgb) => {
      const t = await tl.loadAsync(texURL(BASE + url.replace(BASE, '')));
      t.flipY = false; // glTF UVs: v = 0 is the top row of the image
      t.anisotropy = aniso;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const mat = {};
    await Promise.all(Object.entries(meta.materials).map(async ([key, m]) => {
      try {
        const map = await tex(m.diffuse, true);
        if (m.kind === 'foliage') {
          mat[key] = new THREE.MeshStandardMaterial({ map, alphaTest: m.alphaTest ?? 0.45, side: THREE.DoubleSide, roughness: m.roughness ?? 0.8, metalness: 0 });
        } else {
          const normalMap = m.normal && !key.startsWith('boulder') ? await tex(m.normal, false).catch(() => null) : null;
          mat[key] = key.startsWith('boulder') ? outcropMaterial(map) : new THREE.MeshStandardMaterial({ map, normalMap, roughness: m.roughness ?? 0.86, metalness: 0 });
          // bring every scan to the same pale Provence limestone
          const mean = MEAN[key] || [0.25, 0.21, 0.18];
          mat[key].color.setRGB(0.40 / mean[0], 0.365 / mean[1], 0.31 / mean[2]);
        }
      } catch (e) { /* texture missing: that set is skipped */ }
    }));
    const geo = {}, radius = {};
    for (const g of meta.groups) {
      if (!mat[g.mat]) continue;
      const name = g.name.startsWith('stones_') ? 'stones' : g.name;
      const gg = decode(bin, g);
      geo[name] = geo[name] ? mergeGeometries([geo[name], gg]) : gg;
      radius[name] = Math.max(radius[name] || 0, g.radius);
    }
    // 'stones' is the five verge stone pieces merged into one pile
    LIB = { geo, mat, radius, kinds: { boulder_01: 'rock', boulder_02: 'rock', pebble_09: 'stone', stones: 'stone', shrub_02: 'shrub', shrub_03: 'shrub', shrub_04: 'shrub', weed_02: 'weed' } };
  } catch (e) {
    LIB = null; // fall back silently to the procedural scenery
  }
}

// Scale of one model unit in the game; the scans are in metres at scale 1.
// Gravel models are small, so they are scaled up; shrub_03 and the weed are tiny in the scan.
// mean linear colour of each scan's texture
const MEAN = { boulder_01: [0.252, 0.212, 0.178], boulder_02: [0.209, 0.166, 0.132], pebble_09: [0.113, 0.09, 0.068], stones: [0.264, 0.189, 0.128] };
const UNIT = { boulder_01: 1.8, boulder_02: 1.8, pebble_09: 3, stones: 0.35, shrub_02: 0.9, shrub_03: 2.2, shrub_04: 1.6, weed_02: 2.5 };

// Limestone tints: pale grey-cream, with some warmer and darker stones.
// by the sea the ground is red porphyry, and so are the stones lying on it
const PORPHYRY = [0xcbaa8e, 0xbb987e, 0xd2b398, 0xaf8d75];
const ROCKS = new Set(['boulder_01', 'boulder_02', 'pebble_09', 'stones']);
const LIMESTONE = [0xe6dccb, 0xd6cab2, 0xc9bca2, 0xbdb29b, 0xddd0bb];
const SHRUB_TINT = [[0.86, 0.9, 0.78], [0.95, 0.98, 0.86], [0.78, 0.86, 0.7], [1.0, 0.95, 0.8]];

// Places scanned props and returns the procedural rock list minus the rocks replaced.
export function placeScans(world, scene, detailMeshes, rocks) {
  if (!LIB) return rocks;
  try {
    return place(world, scene, detailMeshes, rocks);
  } catch (e) {
    return rocks;
  }
}

function place(world, scene, detailMeshes, rocks) {
  const R = world.road;
  const rnd = rng(2026);
  const C = 135;
  const bucket = new Map();
  const put = (key, x, y, z, s, yaw, col) => {
    if (!world.desert && ROCKS.has(key) && coastZ(x) - z < 330) col = PORPHYRY[bucket.size % PORPHYRY.length];
    const ck = key + '|' + Math.floor(x / C) + ',' + Math.floor(z / C);
    let b = bucket.get(ck);
    if (!b) bucket.set(ck, (b = { key, items: [] }));
    b.items.push({ x, y, z, s: s * UNIT[key], yaw, col });
  };
  const slopeN = (x, z) => {
    const dx = (world.heightRaw(x + 2, z) - world.heightRaw(x - 2, z)) / 4;
    const dz = (world.heightRaw(x, z + 2) - world.heightRaw(x, z - 2)) / 4;
    return new THREE.Vector3(-dx, 1, -dz).normalize();
  };
  const limestone = () => LIMESTONE[Math.floor(rnd() * LIMESTONE.length)];
  const roadD = (x, z) => world.roadQuery(x, z).d;

  // 1. Procedural rocks near the road are replaced by scanned ones.
  const left = [];
  for (const it of rocks) {
    if (roadD(it.x, it.z) > 45 || it.s < 0.15) { left.push(it); continue; }
    const y = world.heightRaw(it.x, it.z);
    if (it.s > 0.6) {
      const key = rnd() < 0.5 ? 'boulder_01' : 'boulder_02';
      const s = it.s * 0.9, r = LIB.radius[key] * s * UNIT[key];
      // keep the procedural rock where a scanned one of this size would reach the road
      if (!LIB.geo[key] || roadD(it.x, it.z) < ROAD_W + r + 1) { left.push(it); continue; }
      put(key, it.x, y - s * 0.3, it.z, s, rnd() * Math.PI * 2, limestone());
      if (it.s > 0.9) world.addObstacle({ x: it.x, z: it.z, r: r * 0.8 });
    } else {
      const key = rnd() < 0.5 ? 'pebble_09' : 'stones';
      put(key, it.x, y - 0.02, it.z, (0.5 + it.s) * (0.6 + rnd() * 0.8), rnd() * Math.PI * 2, limestone());
    }
  }

  // 2. Verge stones and gravel: spread along both edges, partly buried.
  for (let i = 0; i < R.length; i += 3) {
    const p = R[i];
    for (const side of [-1, 1]) {
      if (rnd() < 0.45) continue;
      const d = ROAD_W + 1.1 + rnd() * 4.5;
      const x = p.x + p.nx * d * side + p.tx * (rnd() - 0.5) * 2;
      const z = p.z + p.nz * d * side + p.tz * (rnd() - 0.5) * 2;
      const y = world.heightRaw(x, z);
      if (y < 1.5 || roadD(x, z) < ROAD_W + 0.9 || world.collide(x, z, 1)) continue;
      const key = rnd() < 0.35 ? 'pebble_09' : 'stones';
      put(key, x, y - 0.03, z, 0.6 + rnd() * 0.8, rnd() * Math.PI * 2, limestone());
    }
  }

  // 3. Boulders in road cuts (uphill side), sunk into the slope.
  for (let i = 0; i < R.length; i += 22) {
    const p = R[i];
    const side = rnd() < 0.5 ? -1 : 1;
    const d = ROAD_W + 4 + rnd() * 14;
    const x = p.x + p.nx * d * side, z = p.z + p.nz * d * side;
    const y = world.heightRaw(x, z);
    if (y < p.y + 1.8 || world.collide(x, z, 2)) continue;
    const s = 0.8 + rnd() * 1.1;
    const key = rnd() < 0.5 ? 'boulder_01' : 'boulder_02';
    if (!LIB.geo[key]) continue;
    const turn = rnd() * Math.PI * 2;
    if (roadD(x, z) < ROAD_W + LIB.radius[key] * s * UNIT[key] + 0.8) continue;
    put(key, x, y - s * 0.3, z, s, turn, limestone());
    world.addObstacle({ x, z, r: LIB.radius[key] * s * UNIT[key] * 0.72 });
  }

  // 4. Shrub clusters and ground plants in the garrigue, off the road.
  for (let i = 0; i < R.length; i += 9) {
    const p = R[i];
    if (rnd() < 0.3) continue;
    const side = rnd() < 0.5 ? -1 : 1;
    const d = ROAD_W + 5 + rnd() * 26;
    const cx = p.x + p.nx * d * side, cz = p.z + p.nz * d * side;
    const cy = world.heightRaw(cx, cz);
    if (cy < 1.5 || world.collide(cx, cz, 3) || roadD(cx, cz) < ROAD_W + 4) continue;
    const n = 2 + Math.floor(rnd() * 4);
    for (let j = 0; j < n; j++) {
      const x = cx + (rnd() - 0.5) * 7, z = cz + (rnd() - 0.5) * 7;
      const y = world.heightRaw(x, z);
      if (world.collide(x, z, 0.8) || roadD(x, z) < ROAD_W + 3) continue;
      const pick = rnd();
      const key = pick < 0.4 ? 'shrub_02' : pick < 0.7 ? 'shrub_04' : 'shrub_03';
      if (!LIB.geo[key]) continue;
      const t = SHRUB_TINT[Math.floor(rnd() * SHRUB_TINT.length)];
      const dust = roadD(x, z) < ROAD_W + 7 ? 0.86 : 1;
      put(key, x, y - 0.05, z, 0.8 + rnd() * 0.8, rnd() * Math.PI * 2, [t[0] * dust, t[1] * dust, t[2] * dust]);
    }
    if (rnd() < 0.6 && LIB.geo.weed_02) {
      for (let j = 0; j < 3; j++) {
        const x = cx + (rnd() - 0.5) * 5, z = cz + (rnd() - 0.5) * 5;
        if (world.collide(x, z, 0.5)) continue;
        put('weed_02', x, world.heightRaw(x, z) - 0.02, z, 0.8 + rnd() * 0.6, rnd() * Math.PI * 2, [0.95, 1, 0.82]);
      }
    }
  }

  // Build one InstancedMesh per geometry and chunk, as the procedural detail does.
  const limit = { rock: 230, stone: 120, shrub: 115, weed: 70 };
  const UP = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), qy = new THREE.Quaternion();
  const m = new THREE.Matrix4(), sc = new THREE.Vector3(), pt = new THREE.Vector3(), c = new THREE.Color();
  for (const { key, items } of bucket.values()) {
    const geo = LIB.geo[key], material = LIB.mat[key];
    if (!geo || !material) continue;
    const kind = LIB.kinds[key] || 'rock';
    const mesh = new THREE.InstancedMesh(geo, material, items.length);
    items.forEach((it, i) => {
      const up = slopeN(it.x, it.z);
      // lean half-way towards the slope normal, then turn about the vertical
      q.setFromUnitVectors(UP, up.lerp(UP, 0.5).normalize());
      q.multiply(qy.setFromAxisAngle(UP, it.yaw));
      pt.set(it.x, it.y, it.z);
      const sj = 0.9 + rnd() * 0.2;
      sc.set(it.s * sj, it.s * (0.85 + rnd() * 0.3), it.s * (0.9 + rnd() * 0.2));
      mesh.setMatrixAt(i, m.compose(pt, q, sc));
      if (kind === 'shrub' || kind === 'weed') c.setRGB(it.col[0], it.col[1], it.col[2]);
      else { c.set(it.col); if (PORPHYRY.includes(it.col)) c.multiplyScalar(1.7); } // weathered limestone is a mid grey; the red stones keep their own shade
      mesh.setColorAt(i, c);
    });
    mesh.castShadow = key.startsWith('boulder');
    mesh.receiveShadow = true;
    mesh.layers.set(1);
    mesh.computeBoundingSphere();
    mesh.userData.limit = limit[kind];
    detailMeshes.push(mesh);
    scene.add(mesh);
  }
  return left;
}
