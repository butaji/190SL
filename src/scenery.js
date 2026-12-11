// Trees, lavender, Provençal houses, the perched village, harbour café,
// lighthouse, sailing boats and roadside furniture.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, smooth, noise, rng, canvasTex } from './util.js';
import { coastZ, ROAD_W, HALF, PLACES } from './world.js';

const tmpM = new THREE.Matrix4(), tmpQ = new THREE.Quaternion(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), tmpE = new THREE.Euler();

function colorize(g, color) {
  g = g.index ? g : g;
  const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function clean(g) { // keep only position/normal/color so geometries merge
  const o = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'color'].includes(k)) o.deleteAttribute(k);
  return o;
}
function lumpy(g, amt, freq, seed = 0) {
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'color') g.deleteAttribute(k);
  g = mergeVertices(g, 1e-3);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = noise(x * freq + seed, z * freq + y * freq * 0.7) * 0.6 + noise(y * freq * 2 + seed, x * freq * 2) * 0.4;
    const len = Math.hypot(x, y, z) || 1;
    const k = 1 + n * amt;
    p.setXYZ(i, x * k, y * (1 + n * amt * 0.6), z * k);
  }
  g.computeVertexNormals();
  return g;
}
// shade canopy vertices darker underneath (cheap AO)
function canopyAO(g, y0, y1, dark = 0.55) {
  const p = g.attributes.position, c = g.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const k = lerp(dark, 1.08, smooth(y0, y1, p.getY(i)));
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return g;
}

function treeGeoms() {
  const T = {};
  // Italian cypress
  {
    const pts = [];
    for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector2(0.95 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.7) * (1 - 0.55 * t) + 0.01, t * 10 + 0.8)); }
    const c = lumpy(new THREE.LatheGeometry(pts, 10), 0.22, 1.3, 2);
    const trunk = new THREE.CylinderGeometry(0.12, 0.18, 1.2, 6).translate(0, 0.6, 0);
    T.cypress = { parts: [[canopyAO(colorize(clean(c), 0x2c3a20), 1, 8)], [colorize(clean(trunk), 0x4a3a2a)]], r: 0.5 };
  }
  // stone (umbrella) pine
  {
    const blobs = [];
    const r = rng(4);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2, d = i === 0 ? 0 : 2.6 + r() * 1.2;
      const s = new THREE.IcosahedronGeometry(2.6 + r() * 0.9, 2);
      s.scale(1, 0.42, 1).translate(Math.cos(a) * d, 9.6 + r() * 0.8, Math.sin(a) * d);
      blobs.push(colorize(clean(lumpy(s, 0.14, 0.8, i)), 0x3b5528));
    }
    const can = canopyAO(mergeGeometries(blobs), 8.8, 10.6, 0.5);
    const trunk = new THREE.CylinderGeometry(0.22, 0.38, 9.6, 7).translate(0, 4.8, 0);
    const b1 = new THREE.CylinderGeometry(0.1, 0.16, 3.4, 5).rotateZ(0.8).translate(1.2, 8.6, 0);
    const b2 = new THREE.CylinderGeometry(0.1, 0.16, 3.4, 5).rotateZ(-0.8).rotateY(2).translate(-0.6, 8.6, -1);
    T.pine = { parts: [[can], [colorize(clean(trunk), 0x6b4a36), colorize(clean(b1), 0x5a3e2c), colorize(clean(b2), 0x5a3e2c)]], r: 0.45 };
  }
  // olive
  {
    const blobs = [];
    for (let i = 0; i < 4; i++) {
      const s = new THREE.IcosahedronGeometry(1.4, 1);
      s.translate(Math.cos(i * 1.7) * 1.0, 2.6 + (i % 2) * 0.5, Math.sin(i * 1.7) * 1.0);
      blobs.push(colorize(clean(lumpy(s, 0.22, 1.1, i)), 0x7b8a5c));
    }
    const can = canopyAO(mergeGeometries(blobs), 1.8, 3.6);
    const trunk = new THREE.CylinderGeometry(0.16, 0.32, 2.6, 6).translate(0, 1.3, 0);
    const p = trunk.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + Math.sin(p.getY(i) * 2.2) * 0.18);
    trunk.computeVertexNormals();
    T.olive = { parts: [[can], [colorize(clean(trunk), 0x5e5145)]], r: 0.4 };
  }
  // plane tree (platane) — the village square and avenue tree
  {
    const blobs = [];
    const r = rng(11);
    for (let i = 0; i < 6; i++) {
      const s = new THREE.IcosahedronGeometry(3 + r(), 2);
      s.translate((r() - 0.5) * 4, 10 + r() * 3, (r() - 0.5) * 4);
      blobs.push(colorize(clean(lumpy(s, 0.16, 0.5, i)), 0x50692f));
    }
    const can = canopyAO(mergeGeometries(blobs), 8, 14);
    const trunk = new THREE.CylinderGeometry(0.3, 0.45, 10, 8).translate(0, 5, 0);
    T.plane = { parts: [[can], [colorize(clean(trunk), 0x8a8570)]], r: 0.55 };
  }
  // garrigue scrub
  {
    const s = lumpy(new THREE.IcosahedronGeometry(0.9, 2).scale(1, 0.6, 1).translate(0, 0.35, 0), 0.3, 1.8, 1);
    T.bush = { parts: [[canopyAO(colorize(clean(s), 0x4f5d32), 0, 0.8)]], r: 0 };
  }
  // Canary palm
  {
    const trunk = new THREE.CylinderGeometry(0.32, 0.42, 7, 8, 6).translate(0, 3.5, 0);
    const fr = [];
    for (let i = 0; i < 14; i++) {
      const f = new THREE.PlaneGeometry(0.7, 4.2, 1, 6);
      const p = f.attributes.position;
      for (let k = 0; k < p.count; k++) { const y = p.getY(k) + 2.1; p.setXYZ(k, p.getX(k) * (1 - y / 4.4), y, -0.12 * y * y); }
      f.rotateX(-0.6 - (i % 3) * 0.25).rotateY((i / 14) * Math.PI * 2).translate(0, 7, 0);
      fr.push(colorize(clean(f), i % 2 ? 0x4c6b2a : 0x5a7a32));
    }
    T.palm = { parts: [[mergeGeometries(fr)], [colorize(clean(trunk), 0x8a7458)]], r: 0.4, double: true };
  }
  return T;
}

// Foliage: world-space noise breaks the canopy into leaf clumps and
// scatters the normals so light dapples instead of showing facets.
let _foliage;
function foliageMaterial() {
  if (_foliage) return _foliage;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vFW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\n vec4 fw = vec4(transformed,1.0);\n #ifdef USE_INSTANCING\n fw = instanceMatrix * fw;\n #endif\n vFW = (modelMatrix * fw).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vFW;
      float fh(vec3 p){ return fract(sin(dot(p, vec3(17.1, 113.7, 59.3))) * 43758.5453); }
      float fn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
        return mix(mix(mix(fh(i), fh(i+vec3(1,0,0)), f.x), mix(fh(i+vec3(0,1,0)), fh(i+vec3(1,1,0)), f.x), f.y),
                   mix(mix(fh(i+vec3(0,0,1)), fh(i+vec3(1,0,1)), f.x), mix(fh(i+vec3(0,1,1)), fh(i+vec3(1,1,1)), f.x), f.y), f.z); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      float clump = fn(vFW * 1.3) * 0.6 + fn(vFW * 4.1) * 0.4;
      diffuseColor.rgb *= 0.62 + 0.75 * clump;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec3 jit = vec3(fn(vFW * 3.7), fn(vFW * 3.7 + 11.0), fn(vFW * 3.7 + 23.0)) - 0.5;
      normal = normalize(normal + jit * 1.3);`);
  };
  _foliage = m;
  return m;
}

export function buildScenery(world, scene) {
  const r = rng(1957);
  const T = treeGeoms();
  const inst = {};
  const put = (type, x, z, s = 1, tilt = 0) => {
    (inst[type] = inst[type] || []).push([x, world.heightRaw(x, z) - 0.15, z, s, r() * Math.PI * 2, tilt]);
    if (T[type].r) world.addObstacle({ x, z, r: T[type].r * s });
  };
  const freeOfRoad = (x, z, m) => world.roadQuery(x, z).d > ROAD_W + m;
  const slopeAt = (x, z) => Math.hypot(world.heightRaw(x + 2, z) - world.heightRaw(x - 2, z), world.heightRaw(x, z + 2) - world.heightRaw(x, z - 2)) / 4;
  const houses = [];

  // ---------- roadside rows: cypress alleys & plane-tree avenue ----------
  const R = world.road;
  for (let i = 0; i < R.length; i += 1) {
    const p = R[i];
    const inland = coastZ(p.x) - p.z;
    // plane trees lining the plateau road
    if (p.z < -650 && p.x > -700 && p.x < 400 && i % 9 === 0) {
      for (const s of [-1, 1]) put('plane', p.x + p.nx * (ROAD_W + 3.2) * s, p.z + p.nz * (ROAD_W + 3.2) * s, 0.9 + r() * 0.2);
    }
    // cypress pairs and groups
    if (inland > 200 && i % 23 === 0 && r() < 0.6) {
      const s = r() < 0.5 ? -1 : 1;
      for (let k = 0; k < 3 + Math.floor(r() * 4); k++) {
        const d = ROAD_W + 6 + k * 4.5;
        put('cypress', p.x + p.nx * d * s + p.tx * (r() - 0.5) * 3, p.z + p.nz * d * s + p.tz * (r() - 0.5) * 3, 0.8 + r() * 0.5);
      }
    }
    // stone pines along the corniche
    if (inland < 200 && i % 9 === 0 && r() < 0.55) {
      const s = r() < 0.5 ? -1 : 1, d = ROAD_W + 6 + r() * 25;
      const x = p.x + p.nx * d * s, z = p.z + p.nz * d * s;
      if (world.heightRaw(x, z) > 2 && freeOfRoad(x, z, 5)) put('pine', x, z, 0.8 + r() * 0.45, (r() - 0.5) * 0.25);
    }
  }
  // ---------- scattered vegetation ----------
  for (let k = 0; k < 22000; k++) {
    const x = (r() - 0.5) * (2 * HALF - 100), z = (r() - 0.5) * (2 * HALF - 100);
    const h = world.heightRaw(x, z);
    if (h < 2.5 || !freeOfRoad(x, z, 4)) continue;
    const inland = coastZ(x) - z, sl = slopeAt(x, z), n = noise(x / 300, z / 300);
    if (sl > 0.9) continue;
    if (inland < 350 && n > -0.1 && r() < 0.35) put('pine', x, z, 0.75 + r() * 0.5, (r() - 0.5) * 0.3);
    else if (n > 0.35 && sl < 0.35 && r() < 0.5) put('olive', x, z, 0.8 + r() * 0.5);
    else if (n < -0.3 && r() < 0.3) put('cypress', x, z, 0.7 + r() * 0.6);
    else if (r() < 0.5) put('bush', x, z, 0.6 + r() * 1.2);
  }
  // olive groves on terraces near the village
  for (let g = 0; g < 10; g++) {
    const cx = -800 + r() * 1800, cz = -500 + r() * 380;
    const a = r() * Math.PI;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 8; j++) {
      const lx = (i - 3) * 9, lz = (j - 4) * 9;
      const x = cx + lx * Math.cos(a) - lz * Math.sin(a), z = cz + lx * Math.sin(a) + lz * Math.cos(a);
      if (world.heightRaw(x, z) > 4 && freeOfRoad(x, z, 5) && slopeAt(x, z) < 0.5) put('olive', x + r(), z + r(), 0.8 + r() * 0.4);
    }
  }

  // ---------- lavender fields ----------
  const rows = [];
  const north = R.filter((p) => p.z < -420);
  const fieldsAt = [];
  for (let f = 0, tries = 0; f < 18 && tries < 1500; tries++) {
    const p = north[Math.floor(r() * north.length)];
    const fw = 50 + r() * 50, fl = 40 + r() * 40;
    const side = r() < 0.5 ? -1 : 1, off = ROAD_W + 8 + fw / 2 + r() * 30;
    const cx = p.x + p.nx * off * side, cz = p.z + p.nz * off * side;
    const a = Math.atan2(p.tx, p.tz) + Math.PI / 2 + (r() - 0.5) * 0.3;
    if (fieldsAt.some((q) => Math.hypot(q[0] - cx, q[1] - cz) < 110)) continue;
    if (world.heightRaw(cx, cz) < 15 || slopeAt(cx, cz) > 0.45) continue;
    let bad = 0;
    for (let i = 0; i < 10; i++) { const x = cx + (r() - 0.5) * fw, z = cz + (r() - 0.5) * fl; if (slopeAt(x, z) > 0.55) bad++; }
    if (bad > 2) continue;
    fieldsAt.push([cx, cz]);
    f++;
    for (let i = 0; i < fw / 1.7; i++) {
      const off = -fw / 2 + i * 1.7;
      const segs = Math.ceil(fl / 6);
      for (let k = 0; k < segs; k++) {
        const along = -fl / 2 + (k + 0.5) * (fl / segs);
        const x = cx + off * Math.cos(a) - along * Math.sin(a), z = cz + off * Math.sin(a) + along * Math.cos(a);
        if (!freeOfRoad(x, z, 2)) continue;
        rows.push([x, world.heightRaw(x, z) - 0.05, z, a, f]);
      }
    }
    if (r() < 0.8) {
      // a stone cabanon at the edge of the field
      const x = cx + (fw / 2 + 8) * Math.cos(a), z = cz + (fw / 2 + 8) * Math.sin(a);
      if (freeOfRoad(x, z, 8)) houses.push({ x, z, w: 5, d: 4, h: 3.2, rot: a, kind: 'stone' });
    }
  }
  world.lavender = rows;
  if (rows.length) {
    // a 6 m clump-row segment
    const L = 6, NL = 12, NA = 5;
    const pos = [], col = [], idx = [];
    const cTop = new THREE.Color(0x8d79c4), cBot = new THREE.Color(0x4b3f6a);
    for (let i = 0; i <= NL; i++) {
      const z = -L / 2 + (i / NL) * L;
      const bump = 0.42 + 0.12 * Math.abs(Math.sin((z / 1.0) * Math.PI));
      for (let j = 0; j <= NA; j++) {
        const a = (j / NA) * Math.PI;
        const x = Math.cos(a) * bump * 0.95, y = Math.sin(a) * bump * 1.1;
        pos.push(x, y, z);
        const c = cBot.clone().lerp(cTop, Math.sin(a));
        col.push(c.r, c.g, c.b);
      }
    }
    for (let i = 0; i < NL; i++) for (let j = 0; j < NA; j++) { const a = i * (NA + 1) + j, b = a + NA + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const lmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    const byField = new Map();
    for (const row of rows) { if (!byField.has(row[4])) byField.set(row[4], []); byField.get(row[4]).push(row); }
    for (const list of byField.values()) {
      const m = new THREE.InstancedMesh(g, lmat, list.length);
      list.forEach(([x, y, z, a], i) => {
        tmpQ.setFromEuler(tmpE.set(0, -a, 0));
        m.setMatrixAt(i, tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(1, 0.9 + 0.2 * noise(x, z), 1)));
      });
      m.receiveShadow = true;
      m.computeBoundingSphere();
      scene.add(m);
    }
  }

  // ---------- village: Saint-Amour-des-Lavandes ----------
  const vil = PLACES.find((p) => p.kind === 'village');
  {
    let best = null;
    for (const p of R) { const d = Math.hypot(p.x - vil.x, p.z - vil.z); if (!best || d < best.d) best = { d, p }; }
    vil.x = best.p.x; vil.z = best.p.z;
  }
  const village = { x: vil.x, z: vil.z };
  const canPlace = (x, z, w, d, margin = 2.5) => {
    if (!freeOfRoad(x, z, Math.max(w, d) * 0.6 + 5)) return false;
    for (const h of houses) if (Math.hypot(h.x - x, h.z - z) < (Math.max(h.w, h.d) + Math.max(w, d)) * 0.55 + margin) return false;
    return world.heightRaw(x, z) > 3;
  };
  for (let k = 0, n = 0; k < 900 && n < 75; k++) {
    const a = r() * Math.PI * 2, d = 14 + Math.pow(r(), 0.8) * 120;
    const x = village.x + Math.cos(a) * d, z = village.z + Math.sin(a) * d;
    const w = 6 + r() * 6, dd = 6 + r() * 5;
    if (!canPlace(x, z, w, dd, 1.2)) continue;
    const q = world.roadQuery(x, z);
    const rot = q.d < 60 ? Math.atan2(q.tx, q.tz) + (r() < 0.5 ? 0 : Math.PI / 2) : r() * Math.PI;
    houses.push({ x, z, w, d: dd, h: 6 + Math.floor(r() * 3) * 3, rot, kind: 'house' });
    n++;
  }
  // church with bell tower
  {
    let placed = false;
    for (let k = 0; k < 200 && !placed; k++) {
      const a = r() * Math.PI * 2, d = 25 + r() * 40;
      const x = village.x + Math.cos(a) * d, z = village.z + Math.sin(a) * d;
      if (canPlace(x, z, 10, 18, 3)) { houses.push({ x, z, w: 10, d: 18, h: 11, rot: r() * Math.PI, kind: 'church' }); placed = true; }
    }
  }
  // square: plane trees and festoon lights
  const square = [];
  for (let k = 0; k < 400 && square.length < 6; k++) {
    const a = r() * Math.PI * 2, d = 8 + r() * 30;
    const x = village.x + Math.cos(a) * d, z = village.z + Math.sin(a) * d;
    if (!freeOfRoad(x, z, 3)) continue;
    if (houses.some((h) => Math.hypot(h.x - x, h.z - z) < Math.max(h.w, h.d) * 0.7 + 3)) continue;
    if (square.some((s) => Math.hypot(s.x - x, s.z - z) < 9)) continue;
    square.push({ x, z });
    put('plane', x, z, 0.85);
  }
  // ---------- coastal villas, Port-Bleu ----------
  const port = PLACES.find((p) => p.kind === 'coast');
  port.z = coastZ(port.x) - 60;
  for (let k = 0, n = 0; k < 2500 && n < 55; k++) {
    const x = -1400 + r() * 2700;
    const nearPort = Math.abs(x - port.x) < 260;
    if (!nearPort && r() < 0.6) continue;
    const z = coastZ(x) - (12 + r() * (nearPort ? 180 : 260));
    const w = 7 + r() * 6, d = 6 + r() * 5;
    if (!canPlace(x, z, w, d, nearPort ? 1.5 : 6)) continue;
    if (slopeAt(x, z) > 0.8) continue;
    houses.push({ x, z, w, d, h: (nearPort ? 6 : 3) + Math.floor(r() * 3) * 3, rot: Math.atan2(1, 0) + (r() - 0.5) * 0.4, kind: nearPort ? 'house' : 'villa' });
    n++;
  }
  // isolated mas (farmhouses) inland
  for (let k = 0, n = 0; k < 3000 && n < 30; k++) {
    const x = (r() - 0.5) * 3000, z = -1600 + r() * 1700;
    if (coastZ(x) - z < 300 || slopeAt(x, z) > 0.3) continue;
    const w = 12 + r() * 8, d = 7 + r() * 3;
    if (!canPlace(x, z, w, d, 20)) continue;
    houses.push({ x, z, w, d, h: 6, rot: r() * Math.PI, kind: 'mas' });
    n++;
    for (let i = 0; i < 2; i++) put('cypress', x + (r() - 0.5) * 30, z + (r() - 0.5) * 30, 0.9);
  }

  const lights = buildHouses(world, scene, houses, r);

  // ---------- trees: instanced ----------
  const chunk = 400;
  for (const [type, list] of Object.entries(inst)) {
    const def = T[type];
    const byChunk = new Map();
    for (const it of list) {
      const k = Math.floor(it[0] / chunk) + ',' + Math.floor(it[2] / chunk);
      if (!byChunk.has(k)) byChunk.set(k, []);
      byChunk.get(k).push(it);
    }
    def.parts.forEach((geos, pi) => {
      const g = geos.length > 1 ? mergeGeometries(geos) : geos[0];
      const mat = pi === 0 && type !== 'palm' ? foliageMaterial() : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: def.double ? THREE.DoubleSide : THREE.FrontSide });
      for (const items of byChunk.values()) {
        const m = new THREE.InstancedMesh(g, mat, items.length);
        const c = new THREE.Color();
        items.forEach(([x, y, z, s, rot, tilt], i) => {
          tmpQ.setFromEuler(tmpE.set(tilt, rot, tilt * 0.5));
          m.setMatrixAt(i, tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(s, s * (0.9 + 0.2 * ((x * 7 + z) % 1 + 1) % 1), s)));
          const v = 0.85 + 0.3 * ((Math.sin(x * 12.9 + z * 78.2) * 43758.5) % 1 + 1) % 1;
          m.setColorAt(i, c.setRGB(v, v, v * 0.95));
        });
        m.castShadow = type !== 'bush';
        m.receiveShadow = true;
        m.computeBoundingSphere();
        scene.add(m);
      }
    });
  }

  // ---------- festoon lights + bunting in the square ----------
  if (square.length > 1) buildFestoon(world, scene, square, lights);

  buildRoadside(world, scene, r, lights);
  buildCoastExtras(world, scene, r, port, lights);
  return { lights, houses, village, port, counts: Object.fromEntries(Object.entries(inst).map(([k, v]) => [k, v.length])), rows: rows.length, fields: rows.length ? rows.slice(0, 1) : [] };
}

function buildHouses(world, scene, houses, r) {
  const walls = [], roofs = [], shutters = [], winDark = [], winLit = [];
  const wallCols = [0xe6b07a, 0xeec9a3, 0xf1e4c8, 0xdca08c, 0xeed39a, 0xe8d9bd, 0xd8b98f, 0xf3ede0];
  const shutCols = [0x6b8fb5, 0x8aa387, 0x4b8a8c, 0x3f6e9e, 0x9a8bb8, 0x6b7b4a, 0xc8b45a, 0x9b5b4a];
  const roofCols = [0xb25a3c, 0xc46e48, 0xa8533a, 0xbd7a52, 0x9e4d35];
  const lit = [];
  for (const h of houses) {
    const y0 = Math.min(world.heightRaw(h.x - h.w / 2, h.z), world.heightRaw(h.x + h.w / 2, h.z), world.heightRaw(h.x, h.z - h.d / 2), world.heightRaw(h.x, h.z + h.d / 2), world.heightRaw(h.x, h.z)) - 0.3;
    const yTop = Math.max(world.heightRaw(h.x, h.z), y0 + 0.3) + h.h;
    const H = yTop - y0 + 3;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(h.x, 0, h.z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, h.rot, 0)), new THREE.Vector3(1, 1, 1));
    const stone = h.kind === 'stone' || h.kind === 'church' || (h.kind === 'mas' && r() < 0.5);
    const wc = stone ? [0xc9b99b, 0xbfae8e, 0xd2c4a6][Math.floor(r() * 3)] : wallCols[Math.floor(r() * wallCols.length)];
    const box = new THREE.BoxGeometry(h.w, H, h.d).translate(0, yTop - H / 2, 0);
    walls.push(colorize(clean(box), wc).applyMatrix4(m));
    world.addObstacle({ x: h.x, z: h.z, hw: h.w / 2, hd: h.d / 2, rot: h.rot });
    // low-pitch roof with overhang (gable, canal tiles)
    const ov = 0.45, rh = Math.min(h.w, h.d) * 0.17;
    const along = h.w >= h.d;
    const L = (along ? h.w : h.d) + ov * 2, Wd = (along ? h.d : h.w) + ov * 2;
    const shape = new THREE.Shape();
    shape.moveTo(-Wd / 2, 0); shape.lineTo(0, rh); shape.lineTo(Wd / 2, 0); shape.lineTo(Wd / 2, -0.15); shape.lineTo(0, rh - 0.15); shape.lineTo(-Wd / 2, -0.15); shape.closePath();
    const roof = new THREE.ExtrudeGeometry(shape, { depth: L, bevelEnabled: false }).translate(0, 0, -L / 2);
    if (along) roof.rotateY(Math.PI / 2);
    roof.translate(0, yTop, 0);
    roofs.push(colorize(clean(roof), roofCols[Math.floor(r() * roofCols.length)]).applyMatrix4(m));
    if (h.kind === 'church') {
      const tw = 3.6, th = 22;
      const tower = new THREE.BoxGeometry(tw, th + 3, tw).translate(h.w / 2 - tw / 2, yTop - 3 + th / 2 - 8, h.d / 2 - tw / 2 + 0.01);
      walls.push(colorize(clean(tower), wc).applyMatrix4(m));
      const cap = new THREE.ConeGeometry(tw * 0.75, 3, 4).rotateY(Math.PI / 4).translate(h.w / 2 - tw / 2, yTop + th - 9.5 + 1.5, h.d / 2 - tw / 2);
      roofs.push(colorize(clean(cap), 0xa8533a).applyMatrix4(m));
      const bell = new THREE.BoxGeometry(tw + 0.05, 2.2, 0.9).translate(h.w / 2 - tw / 2, yTop + th - 12, h.d / 2 - tw / 2);
      winDark.push(colorize(clean(bell), 0x1c1a18).applyMatrix4(m));
    }
    // windows + shutters on the long faces
    const floors = Math.max(1, Math.round(h.h / 3));
    const sc = shutCols[Math.floor(r() * shutCols.length)];
    for (const face of [-1, 1]) for (const side of [0, 1]) {
      const fw = side ? h.d : h.w, depth = side ? h.w : h.d;
      const cols = Math.max(1, Math.floor(fw / 3.2));
      for (let f = 0; f < floors; f++) for (let c = 0; c < cols; c++) {
        if (r() < 0.12) continue;
        const u = (c - (cols - 1) / 2) * (fw / cols), y = yTop - h.h + 1.6 + f * 3;
        if (y < world.heightRaw(h.x, h.z) + 0.8) continue;
        const win = new THREE.BoxGeometry(0.9, 1.3, 0.08);
        const sh1 = new THREE.BoxGeometry(0.48, 1.36, 0.06), sh2 = sh1.clone();
        const open = r() < 0.6;
        sh1.translate(open ? -0.72 : -0.23, 0, open ? 0.06 : 0.1); sh2.translate(open ? 0.72 : 0.23, 0, open ? 0.06 : 0.1);
        const place = (g) => {
          g.translate(u, y, 0);
          g.translate(0, 0, depth / 2 + 0.02);
          if (side) g.rotateY(Math.PI / 2);
          if (face < 0) g.rotateY(Math.PI);
          return g.applyMatrix4(m);
        };
        const isLit = r() < 0.45;
        (isLit ? winLit : winDark).push(place(colorize(clean(win), isLit ? 0xffc27a : 0x1d2226)));
        shutters.push(place(colorize(clean(sh1), sc)), place(colorize(clean(sh2), sc)));
        if (isLit && lit.length < 2000) lit.push(new THREE.Vector3(h.x, y, h.z));
      }
    }
  }
  const mk = (arr, mat, shadow = true) => {
    if (!arr.length) return null;
    const g = mergeGeometries(arr);
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = shadow; mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  const plaster = canvasTex(256, 256, (x, w, h) => {
    const img = x.createImageData(w, h);
    for (let i = 0; i < w * h; i++) { const px = i % w, py = (i / w) | 0; const v = 225 + 25 * noise(px / 20, py / 20) + 10 * noise(px / 4, py / 4) + (Math.random() - 0.5) * 16; img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = clamp(v, 0, 255); img.data[i * 4 + 3] = 255; }
    x.putImageData(img, 0, 0);
  });
  const pt = new THREE.CanvasTexture(plaster); pt.wrapS = pt.wrapT = THREE.RepeatWrapping; pt.colorSpace = THREE.SRGBColorSpace;
  mk(walls, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
  mk(roofs, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
  mk(shutters, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), false);
  mk(winDark, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.3 }), false);
  const litMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, emissive: 0xffb060, emissiveIntensity: 0 });
  mk(winLit, litMat, false);
  world.nightMats.push((night) => { litMat.emissiveIntensity = night * 2.2; litMat.color.setScalar(1 - night * 0.6); });
  return { windows: lit };
}

function buildFestoon(world, scene, pts, lights) {
  const bulbs = [], flags = [], wires = [];
  const pal = [0xc8553d, 0xe0a43a, 0x5b8e7d, 0x8a6bb0, 0xd8a39d, 0x2f5d8a];
  const loop = pts.concat([pts[0]]);
  for (let i = 0; i < loop.length - 1; i++) {
    const a = loop[i], b = loop[i + 1];
    const ya = world.heightRaw(a.x, a.z) + 5.2, yb = world.heightRaw(b.x, b.z) + 5.2;
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    if (d > 45) continue;
    const n = Math.ceil(d / 1.2);
    const P = [];
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      P.push(new THREE.Vector3(lerp(a.x, b.x, t), lerp(ya, yb, t) - Math.sin(Math.PI * t) * d * 0.06, lerp(a.z, b.z, t)));
    }
    wires.push(...P.slice(0, -1).flatMap((p, k) => [p, P[k + 1]]));
    P.forEach((p, k) => {
      if (k % 2 === 0) bulbs.push(p.clone().add(new THREE.Vector3(0, -0.12, 0)));
      else flags.push({ p, c: pal[(k + i) % pal.length], dir: Math.atan2(b.x - a.x, b.z - a.z) });
    });
  }
  const wg = new THREE.BufferGeometry().setFromPoints(wires);
  scene.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x222222 })));
  const bulbMat = new THREE.MeshStandardMaterial({ color: 0xfff2d6, emissive: 0xffc070, emissiveIntensity: 0.2 });
  const bm = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 8, 6), bulbMat, bulbs.length);
  bulbs.forEach((p, i) => bm.setMatrixAt(i, tmpM.makeTranslation(p.x, p.y, p.z)));
  scene.add(bm);
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute([-0.22, 0, 0, 0.22, 0, 0, 0, -0.45, 0], 3));
  fg.computeVertexNormals();
  const fm = new THREE.InstancedMesh(fg, new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.9 }), flags.length);
  const c = new THREE.Color();
  flags.forEach((f, i) => { tmpQ.setFromEuler(tmpE.set(0, f.dir + Math.PI / 2, 0)); fm.setMatrixAt(i, tmpM.compose(f.p, tmpQ, tmpS.set(1, 1, 1))); fm.setColorAt(i, c.set(f.c)); });
  scene.add(fm);
  world.nightMats.push((night) => { bulbMat.emissiveIntensity = 0.2 + night * 5; });
  // a couple of warm point lights for the square
  const pl = new THREE.PointLight(0xffb565, 0, 40, 1.6);
  pl.position.set(pts[0].x, world.heightRaw(pts[0].x, pts[0].z) + 5, pts[0].z);
  scene.add(pl);
  world.nightMats.push((night) => { pl.intensity = night * 260; });
}

function signTexture(name) {
  const c = canvasTex(512, 160, (x, w, h) => {
    x.fillStyle = '#f5f2ea'; x.fillRect(0, 0, w, h);
    x.strokeStyle = '#c0201c'; x.lineWidth = 16; x.strokeRect(10, 10, w - 20, h - 20);
    x.fillStyle = '#151515'; x.textAlign = 'center'; x.textBaseline = 'middle';
    let fs = 62; x.font = `bold ${fs}px "Arial Narrow", Arial, sans-serif`;
    while (x.measureText(name.toUpperCase()).width > w - 70 && fs > 20) { fs -= 2; x.font = `bold ${fs}px "Arial Narrow", Arial, sans-serif`; }
    x.fillText(name.toUpperCase(), w / 2, h / 2 + 2);
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function buildRoadside(world, scene, r, lights) {
  const R = world.road;
  // stone parapet on the drop side of the corniche
  const walls = [];
  for (let i = 0; i < R.length; i += 2) {
    const p = R[i];
    for (const s of [-1, 1]) {
      const flag = s > 0 ? p.wallL : p.wallR;
      if (!flag) continue;
      const d = ROAD_W + 1.6;
      const x = p.x + p.nx * d * s, z = p.z + p.nz * d * s;
      const g = new THREE.BoxGeometry(0.42, 0.62, 4.1);
      g.rotateY(Math.atan2(p.tx, p.tz)).translate(x, p.y + 0.24, z);
      walls.push(colorize(clean(g), [0xc9bc9f, 0xbfb196, 0xd0c4a8][i % 3]));
      const cap = new THREE.BoxGeometry(0.52, 0.08, 4.12);
      cap.rotateY(Math.atan2(p.tx, p.tz)).translate(x, p.y + 0.58, z);
      walls.push(colorize(clean(cap), 0xe6ddc8));
    }
  }
  if (walls.length) {
    const m = new THREE.Mesh(mergeGeometries(walls), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
    m.castShadow = true; m.receiveShadow = true;
    scene.add(m);
  }
  // bornes kilométriques (white with red tops) every 500 m
  const bornes = [], tops = [];
  for (let i = 0; i < R.length; i += 250) {
    const p = R[i], d = ROAD_W + 1.8;
    const x = p.x - p.nx * d, z = p.z - p.nz * d, y = world.heightRaw(x, z);
    const base = new THREE.BoxGeometry(0.42, 0.55, 0.22).translate(0, 0.27, 0).rotateY(Math.atan2(p.tx, p.tz)).translate(x, y, z);
    const top = new THREE.CylinderGeometry(0.21, 0.21, 0.22, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).rotateY(Math.PI / 2).translate(0, 0.55, 0).rotateY(Math.atan2(p.tx, p.tz)).translate(x, y, z);
    bornes.push(colorize(clean(base), 0xf1eee6)); tops.push(colorize(clean(top), 0xc0201c));
    world.addObstacle({ x, z, r: 0.3 });
  }
  scene.add(new THREE.Mesh(mergeGeometries(bornes.concat(tops)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 })));
  // town signs at entries
  for (const place of PLACES) {
    let bi = 0, bd = 1e9;
    R.forEach((p, i) => { const d = Math.hypot(p.x - place.x, p.z - place.z); if (d < bd) { bd = d; bi = i; } });
    for (const off of [-90, 90]) {
      const p = R[(bi + off + R.length) % R.length];
      const s = off > 0 ? -1 : 1;
      const d = ROAD_W + 2.2;
      const x = p.x + p.nx * d * s, z = p.z + p.nz * d * s, y = world.heightRaw(x, z);
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = Math.atan2(p.tx, p.tz) + (off > 0 ? 0 : Math.PI);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.2), new THREE.MeshStandardMaterial({ color: 0x8a8a8a, metalness: 0.6, roughness: 0.4 }));
      post.position.y = 1.1; g.add(post);
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshStandardMaterial({ map: signTexture(place.name), roughness: 0.5 }));
      panel.position.set(0, 2.0, 0.05); panel.rotation.y = Math.PI; g.add(panel);
      const back = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), new THREE.MeshStandardMaterial({ color: 0x777777 }));
      back.position.set(0, 2.0, 0.04); g.add(back);
      g.traverse((o) => { o.castShadow = true; });
      scene.add(g);
      world.addObstacle({ x, z, r: 0.15 });
    }
  }
}

function buildCoastExtras(world, scene, r, port, lights) {
  // lighthouse on Cap Soleil
  const cap = PLACES.find((p) => p.kind === 'cape');
  let lx = cap.x, lz = coastZ(cap.x) - 18;
  for (let k = 0; k < 40 && world.heightRaw(lx, lz) < 6; k++) lz -= 4;
  const ly = world.heightRaw(lx, lz);
  const lh = new THREE.Group();
  lh.position.set(lx, ly - 0.5, lz);
  const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 3, 22, 24), new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.8 }));
  tower.position.y = 11; lh.add(tower);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.3, 1, 24), new THREE.MeshStandardMaterial({ color: 0xb8322a }));
  band.position.y = 22; lh.add(band);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff0c0, emissiveIntensity: 0.3, transparent: true, opacity: 0.85 });
  const lamp = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.5, 2.2, 16), lampMat);
  lamp.position.y = 23.6; lh.add(lamp);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1.7, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, metalness: 0.6, roughness: 0.4 }));
  dome.position.y = 24.7; lh.add(dome);
  lh.traverse((o) => { o.castShadow = true; o.receiveShadow = true; });
  scene.add(lh);
  world.addObstacle({ x: lx, z: lz, r: 3.2 });
  const beam = new THREE.Mesh(new THREE.ConeGeometry(6, 220, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff0c0, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  beam.geometry.translate(0, -110, 0).rotateZ(Math.PI / 2);
  const beamPivot = new THREE.Group(); beamPivot.position.set(lx, ly + 23.1, lz); beamPivot.add(beam);
  scene.add(beamPivot);
  world.nightMats.push((night, dt) => { lampMat.emissiveIntensity = 0.3 + night * 8; beam.material.opacity = night * 0.08; beamPivot.rotation.y += dt * 0.9; });

  // sailing boats offshore
  const boatMat = new THREE.MeshStandardMaterial({ color: 0xf4f1ea, roughness: 0.5 });
  const sailMat = new THREE.MeshStandardMaterial({ color: 0xf8f3e4, side: THREE.DoubleSide, roughness: 0.8 });
  const sailCols = [0xf8f3e4, 0xd9653b, 0xf8f3e4, 0xe7c35a, 0xf8f3e4];
  world.boats = [];
  for (let i = 0; i < 9; i++) {
    const x = -1500 + r() * 3000, z = coastZ(x) + 140 + r() * 900;
    const b = new THREE.Group();
    const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.9, 6, 4, 12), boatMat);
    hull.rotation.x = Math.PI / 2; hull.scale.set(1, 1, 0.55); b.add(hull);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 9), boatMat); mast.position.set(0, 4.6, 0.6); b.add(mast);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.8, 0.5, 0, 8.8, 0.6, 0, 0.9, -3.0, 0, 0.8, 0.9, 0, 7.6, 0.75, 0, 0.8, 3.6], 3));
    sg.computeVertexNormals();
    const sail = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: sailCols[i % 5], side: THREE.DoubleSide, roughness: 0.8 })); b.add(sail);
    b.position.set(x, 0.25, z); b.rotation.y = r() * Math.PI * 2;
    b.traverse((o) => { o.castShadow = true; });
    scene.add(b);
    world.boats.push({ b, x, z, ph: r() * 6, sp: 0.6 + r() * 1.2 });
  }
  world.nightMats.push((n, dt) => {
    const t = performance.now() * 0.001;
    for (const o of world.boats) {
      o.b.position.y = 0.2 + Math.sin(t * 1.1 + o.ph) * 0.12;
      o.b.rotation.z = Math.sin(t * 0.9 + o.ph) * 0.05;
      o.b.translateZ(o.sp * dt);
    }
  });

  // beach café with striped parasols on the nearest beach to Port-Bleu
  let bx = null;
  for (let x = port.x - 400; x < port.x + 600; x += 10) {
    const z = coastZ(x) - 6;
    const h = world.heightRaw(x, z);
    if (h > 0.4 && h < 3 && world.roadQuery(x, z).d > 10) { bx = x; break; }
  }
  if (bx !== null) {
    const stripe = canvasTex(256, 32, (x, w, h) => { for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#f3ede0' : ['#c8553d', '#2f5d8a', '#e0a43a'][Math.floor(i / 2) % 3]; x.fillRect((i * w) / 8, 0, w / 8, h); } });
    const st = new THREE.CanvasTexture(stripe); st.colorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.MeshStandardMaterial({ map: st, side: THREE.DoubleSide, roughness: 0.8 });
    for (let i = 0; i < 10; i++) {
      const x = bx + (r() - 0.5) * 50, z = coastZ(x) - 4 - r() * 12;
      const y = world.heightRaw(x, z);
      if (y < 0.3) continue;
      const g = new THREE.Group(); g.position.set(x, y, z);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.4), new THREE.MeshStandardMaterial({ color: 0xdddddd }));
      pole.position.y = 1.2; g.add(pole);
      const can = new THREE.Mesh(new THREE.ConeGeometry(1.3, 0.5, 8, 1, true), pm); can.position.y = 2.35; g.add(can);
      const towel = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.7), new THREE.MeshStandardMaterial({ color: [0xe0a43a, 0x5b8e7d, 0xc8553d][i % 3] }));
      towel.rotation.x = -Math.PI / 2; towel.position.set(0.9, 0.03, 0.4); towel.rotation.z = r(); g.add(towel);
      g.traverse((o) => { o.castShadow = true; });
      scene.add(g);
      world.addObstacle({ x, z, r: 0.1 });
    }
  }
}
