// The car is some three hundred parts, most of them bolted to the same body.
// Everything that moves together and shares a material is drawn as one piece.
// A knock takes the pieces apart, so dents and lost parts work on the
// originals; when it has been quiet for a moment they are joined again as
// they now are.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FILL = { normal: 3, uv: 2 };

function placed(mesh, inverse, names) {
  const src = mesh.geometry, g = new THREE.BufferGeometry(), n = src.attributes.position.count;
  for (const k of names) {
    const a = src.attributes[k];
    // plain copies: interleaved or integer data would not join
    const out = new Float32Array(n * (a?.itemSize ?? FILL[k]));
    if (a) for (let i = 0; i < n; i++) for (let c = 0; c < a.itemSize; c++) out[i * a.itemSize + c] = a.getComponent(i, c);
    g.setAttribute(k, new THREE.BufferAttribute(out, a?.itemSize ?? FILL[k]));
  }
  const index = src.index ? Array.from(src.index.array) : Array.from({ length: n }, (_, i) => i);
  const m = new THREE.Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
  // a mirrored part turns its triangles inside out
  if (m.determinant() < 0) for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  g.setIndex(index);
  return g.applyMatrix4(m);
}

export class CarBatch {
  constructor(car) {
    this.car = car; this.joined = false; this.pieces = null; this.wait = 0;
    // whatever turns, slides, folds or is hidden on its own stays its own root
    this.movers = new Set([car.root, car.body, car.softTop, car.softHem, car.well, car.boot, car.hardTop, car.driver, car.passenger, car.drops,
      car.wheelSteer, car.contactShadow, ...car.wipers, ...car.vent, ...car.windows, ...Object.values(car.needles), ...car.clockHands,
      ...car.wheels.flatMap((w) => [w.pivot, w.spin])]);
  }
  build() {
    const { car, movers } = this, sets = new Map();
    car.root.updateMatrixWorld(true);
    car.root.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || movers.has(o) || !o.layers.mask || o.userData.caster || Array.isArray(o.material) || o.material.transparent || o.children.length) return;
      if (Object.hasOwn(o, 'onBeforeRender') || o.geometry.attributes.color || o.geometry.attributes.aDmg || o.geometry.morphAttributes.position) return;
      let root = o.parent, shown = o.visible;
      while (root && !movers.has(root)) { shown &&= root.visible; root = root.parent; }
      if (!shown || !root || root === car.driver || root === car.passenger) return;
      const names = Object.keys(o.geometry.attributes).filter((k) => !(k in FILL) && k !== 'position').sort();
      const key = [root.id, o.material.uuid, o.castShadow, o.receiveShadow, o.renderOrder, o.layers.mask, names].join();
      if (!sets.has(key)) sets.set(key, { root, names: ['position', ...Object.keys(FILL), ...names], list: [] });
      sets.get(key).list.push(o);
    });
    this.pieces = [];
    for (const { root, names, list } of sets.values()) {
      if (list.length < 2) continue;
      const inverse = root.matrixWorld.clone().invert(), a = list[0];
      const g = mergeGeometries(list.map((o) => placed(o, inverse, names)));
      if (!g) continue;
      const mesh = new THREE.Mesh(g, a.material);
      mesh.castShadow = a.castShadow; mesh.receiveShadow = a.receiveShadow; mesh.renderOrder = a.renderOrder;
      mesh.layers.mask = a.layers.mask; mesh.frustumCulled = false; mesh.userData.noDamage = true;
      this.pieces.push({ mesh, root, list, masks: list.map((o) => o.layers.mask) });
    }
  }
  join() {
    if (this.joined) return;
    if (!this.pieces) this.build();
    for (const { mesh, root, list } of this.pieces) { root.add(mesh); for (const o of list) o.layers.mask = 0; }
    this.joined = true;
  }
  update(dt) { if (!this.joined && (this.wait -= dt) <= 0) this.join(); }
  split() {
    this.wait = 1.5;
    if (!this.joined) return;
    for (const { mesh, list, masks } of this.pieces) { mesh.removeFromParent(); list.forEach((o, i) => { o.layers.mask = masks[i]; }); mesh.geometry.dispose(); }
    this.pieces = null; this.joined = false;
  }
}
