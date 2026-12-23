// Car merging, thinned shadows and the walk cycle.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

registerHooks({
  resolve(name, context, next) {
    if (name === 'three' || name.startsWith('three/addons/')) {
      const file = name === 'three' ? 'three/three.module.min.js' : name;
      return { shortCircuit: true, url: new URL('../vendor/' + file, import.meta.url).href };
    }
    return next(name, context);
  },
});
const THREE = await import('three');
const { mergeFixedParts, thinIndex } = await import('../src/lighten.js');
const { walker, stride } = await import('../src/walkers.js');

test('fixed parts merge in place while moving parts stay separate', () => {
  const root = new THREE.Group(), door = new THREE.Group(), mat = new THREE.MeshStandardMaterial();
  root.add(door); door.position.x = 2;
  const box = (parent, x) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat); m.position.x = x; parent.add(m); return m; };
  box(root, -3); box(root, 3).scale.x = -1;
  const held = box(root, 9);
  box(door, 0); box(door, 1);
  mergeFixedParts({ root, door, parts: { lamp: [held] } });
  const meshes = [];
  root.traverse((o) => { if (o.isMesh) meshes.push(o); });
  assert.equal(meshes.length, 3);
  assert.equal(held.parent, root);
  const body = meshes.find((m) => m.parent === root && m !== held);
  body.geometry.computeBoundingBox();
  assert.deepEqual([body.geometry.boundingBox.min.x, body.geometry.boundingBox.max.x], [-3.5, 3.5]);
  // every triangle still faces the way its normals point, the mirrored box too
  const { position: p, normal: n } = body.geometry.attributes, ix = body.geometry.index;
  const v = [0, 1, 2].map(() => new THREE.Vector3()), face = new THREE.Vector3(), nm = new THREE.Vector3();
  for (let i = 0; i < ix.count; i += 3) {
    v.forEach((q, k) => q.fromBufferAttribute(p, ix.getX(i + k)));
    face.crossVectors(v[1].sub(v[0]), v[2].sub(v[0]));
    assert.ok(face.dot(nm.fromBufferAttribute(n, ix.getX(i))) > 0);
  }
});

test('the shadow copy is far lighter and keeps the outline', () => {
  const g = new THREE.SphereGeometry(1, 96, 64), ix = thinIndex(g, 0.2), p = g.attributes.position;
  assert.ok(ix.length < g.index.count / 5);
  let top = -1, side = -1;
  for (const i of ix) { top = Math.max(top, p.getY(i)); side = Math.max(side, p.getX(i)); }
  assert.ok(top > 0.9 && side > 0.9);
});

test('walkers differ, plant their feet and stand upright at rest', () => {
  const people = Array.from({ length: 6 }, (_, i) => walker(i));
  assert.equal(new Set(people.map((p) => p.group.children[0].geometry)).size, 6);
  for (const person of people) {
    const { group, bones } = person, sole = new THREE.Vector3();
    const lowest = () => { group.updateMatrixWorld(true); return Math.min(...[3, 4].map((b) => bones[b].localToWorld(sole.set(0, -0.49, 0)).y)); };
    for (let way = 0; way < 1.4; way += 0.1) { stride(person, way, 1); assert.ok(Math.abs(lowest()) < 0.09, `foot at ${lowest()}`); }
    stride(person, 0.4, 0);
    assert.ok(Math.abs(lowest()) < 0.01);
  }
});
