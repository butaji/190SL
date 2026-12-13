import { registerHooks } from 'node:module';
import assert from 'node:assert/strict';
import test from 'node:test';

// Resolve the same vendored module as the browser import map.
registerHooks({
  resolve(name, context, next) {
    if (name === 'three') return { shortCircuit: true, url: new URL('../vendor/three/three.module.min.js', import.meta.url).href };
    return next(name, context);
  }
});
const THREE = await import('three');
const { Scarf } = await import('../src/scarf.js');

function simulate(speed, wind, yaw = 0, open = 1, lateral = 0) {
  const scarf = new Scarf(new THREE.Group(), new THREE.MeshStandardMaterial());
  const frame = () => scarf.update(1/60, { speed, wind, yaw, lateral }, open);
  for (let i = 0; i < 120; i++) frame();
  const { position, normal } = scarf.tails[1].geo.attributes;
  const tip = () => new THREE.Vector3().fromBufferAttribute(position, position.count - 4);
  assert.ok(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite));
  const start = tip();
  for (let i = 0; i < 10; i++) frame();
  return { tip: start, flutter: tip().distanceTo(start) };
}

test('speed lifts the tails and increases flutter', () => {
  const still = simulate(0), fast = simulate(30);
  assert.ok(fast.tip.z < still.tip.z - .3);
  assert.ok(fast.tip.y > still.tip.y);
  assert.ok(fast.flutter > still.flutter);
});
test('wind follows world direction and accounts for lateral motion', () => {
  const wind = {x: 8, y: 0};
  assert.ok(simulate(12, wind).tip.x > 0);
  assert.ok(simulate(12, wind, Math.PI).tip.x < 0);
  assert.ok(simulate(12, wind, 0, 1, 8).tip.distanceTo(simulate(12).tip) < .001);
});
test('a closed roof shelters the fabric, even in reverse', () => {
  const sheltered = simulate(-12, {x: 8, y: 2}, 0, 0);
  assert.ok(sheltered.tip.length() < .16);
  assert.equal(sheltered.flutter, 0);
});
