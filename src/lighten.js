// Fewer draw calls and cheaper shadows for the car, with nothing lost to the
// eye: fixed parts that share a finish become one mesh, and small machines
// cast shadows from a thinned copy of the dense surfaces.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Everything the car (or its wreck effects) still holds on to: it may move,
// hide or break off, so it stays a mesh of its own.
function held(...owners) {
  const out = new Set();
  const visit = (v, depth) => {
    if (!v || typeof v !== 'object' || depth > 3) return;
    if (v.isObject3D) { out.add(v); return; }
    if (v.isMaterial || v.isBufferGeometry || v.isTexture || ArrayBuffer.isView(v)) return;
    for (const x of v instanceof Map ? v.values() : v instanceof Set ? v : Object.values(v)) visit(x, depth + 1);
  };
  for (const o of owners) for (const v of Object.values(o)) if (v !== o) visit(v, 0);
  return out;
}

export function mergeFixedParts(car) {
  const keep = held(car, car.wreck || {}), groups = new Map();
  car.root.updateMatrixWorld(true);
  car.root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || keep.has(o) || o.children.length || !o.visible) return;
    if (Array.isArray(o.material) || o.material.transparent || Object.keys(o.userData).length || o.renderOrder) return;
    let anchor = o.parent;
    while (anchor !== car.root && !keep.has(anchor)) anchor = anchor.parent;
    // the driver and passenger look after their own meshes
    for (let a = anchor; a; a = a.parent) if (a === car.driver || a === car.passenger) return;
    const attrs = Object.entries(o.geometry.attributes).map(([k, a]) => k + a.itemSize + a.array.constructor.name + a.normalized).sort();
    const key = [anchor.id, o.material.id, o.castShadow, o.receiveShadow, attrs].join();
    if (!groups.has(key)) groups.set(key, { anchor, list: [] });
    groups.get(key).list.push(o);
  });
  const m = new THREE.Matrix4();
  for (const { anchor, list } of groups.values()) {
    if (list.length < 2) continue;
    const geos = list.map((o) => {
      const g = o.geometry.clone();
      g.morphAttributes = {}; g.userData = {}; g.clearGroups();
      if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
      m.copy(anchor.matrixWorld).invert().multiply(o.matrixWorld);
      g.applyMatrix4(m);
      // a mirrored part turns its triangles inside out
      if (m.determinant() < 0) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) [a[i], a[i + 1]] = [a[i + 1], a[i]]; }
      return g;
    });
    const mesh = new THREE.Mesh(mergeGeometries(geos), list[0].material);
    mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow;
    for (const o of list) o.removeFromParent();
    anchor.add(mesh);
  }
}

// Shadows need the outline, not every ripple. Vertices in the same small cube
// share one representative, and the copy reads the original's positions, so
// it follows every dent.
export function thinIndex(geometry, cell) {
  const p = geometry.attributes.position, src = geometry.index, map = new Map(), rep = new Uint32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const key = Math.round(p.getX(i) / cell) + ',' + Math.round(p.getY(i) / cell) + ',' + Math.round(p.getZ(i) / cell);
    if (!map.has(key)) map.set(key, i);
    rep[i] = map.get(key);
  }
  const out = [], n = src ? src.count : p.count;
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => rep[src ? src.getX(i + k) : i + k]);
    if (a !== b && b !== c && c !== a) out.push(a, b, c);
  }
  return out;
}

const unseen = { [THREE.FrontSide]: null, [THREE.DoubleSide]: null };
export function thinShadow(mesh, cell) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', mesh.geometry.attributes.position);
  g.setIndex(thinIndex(mesh.geometry, cell));
  g.boundingSphere = mesh.geometry.boundingSphere;
  const side = mesh.material.side === THREE.DoubleSide ? THREE.DoubleSide : THREE.FrontSide;
  const mat = unseen[side] ||= new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false, side });
  const caster = new THREE.Mesh(g, mat);
  caster.castShadow = true;
  caster.frustumCulled = false;
  caster.userData.noDamage = true;
  mesh.castShadow = false;
  mesh.add(caster);
  return caster;
}
