// Run with Node 22.15+ from the repository root.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rally, bestTime, stamp } from '../src/rally.js';

// Resolve the browser's two import-map entries without installing a second Three.
registerHooks({
  resolve(name, context, next) {
    if (name === 'three' || name.startsWith('three/addons/')) {
      const file = name === 'three' ? 'three/three.module.min.js' : name;
      return { shortCircuit: true, url: new URL('../vendor/' + file, import.meta.url).href };
    }
    return next(name, context);
  },
});
const { Vehicle } = await import('../src/vehicle.js');

function straight() {
  const road = Array.from({ length: 800 }, (_, i) => ({
    tx: 0, tz: 1, nx: -1, nz: 0, x: 0, z: 2 * i, y: 5,
  }));
  return {
    road, heightAt: () => 5, heightRaw: () => 5, collide: () => null,
    wetness: { value: 0 },
    roadQuery(x, z) {
      const offset = z / 2;
      return { d: Math.abs(x), side: -x, tx: 0, tz: 1, i: Math.floor(offset), t: offset % 1 };
    },
  };
}

function tap(speed, fps, duration) {
  const car = new Vehicle(straight());
  car.vx = speed / 3.6;
  car.gear = speed > 85 ? 4 : speed > 55 ? 3 : 2;
  for (let i = 0; i < fps * 2; i++) {
    car.update(1 / fps, { steer: i < fps * duration ? 1 : 0, throttle: 0, brake: 0 });
  }
  return car.x;
}

test('Touring keeps taps small and responds consistently to held steering', () => {
  for (const speed of [30, 60, 100, 140]) {
    const held = [20,60,120].map(fps => tap(speed, fps, 0.45));
    assert.ok(Math.max(...held) - Math.min(...held) < 0.12);
    assert.ok(held.every(x => x > 0.7 && x < 2));
    assert.ok(tap(speed,60,0.15) < 0.25);
  }
});

test('automatic brake stops, waits, then reverses at low speed', () => {
  const car = new Vehicle(straight());
  car.vx = 12;
  const pedal = { throttle: 0, steer: 0, brake: 1 };
  for (let i = 0; i < 240 && car.vx > 0; i++) car.update(1/60, pedal);
  assert.equal(car.vx, 0);
  for (let i = 0; i < 30; i++) car.update(1/60, pedal);
  assert.equal(car.gear, 1);
  for (let i = 0; i < 300; i++) car.update(1/60, pedal);
  assert.equal(car.gear, 0);
  assert.ok(car.vx < 0 && car.vx >= -6);
  car.placeOnRoad(0);
  assert.equal(car.vx, 0);
  assert.equal(car.gear, 1);
});

test('trial requires gates in order, supports recovery and saves weather-specific times', () => {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => store.get(k), setItem: (k,v) => store.set(k,v),
  }});
  const w = straight(), car = new Vehicle(w);
  const stage = { name: 'test', metres: 400, gold: 20 };
  const run = new Rally(w, stage, 700, 'clear');
  car.placeOnRoad(700);
  run.update(1,car);
  assert.equal(run.total, 0);
  car.placeOnRoad(4);
  car.vx = 10;
  run.update(1,car);
  assert.equal(run.gate, 1);
  run.recover(car);
  assert.equal(run.penalty, 3);
  car.placeOnRoad(0);
  car.vx = 10;
  run.update(1,car);
  assert.equal(run.gate, 2);
  car.placeOnRoad(100);
  car.vx = 10;
  car.impacts.push({ v: 4 });
  run.update(1,car);
  assert.equal(run.medal, 'Gold');
  assert.equal(bestTime(stage,'clear'), 8);
  assert.equal(bestTime(stage,'rain'), null);
  assert.equal(stamp(59.999), '1:00.00');
});

test('wheel contact follows gradients immediately and resolves diagonal bumps', () => {
  const world = straight();
  world.heightAt = (x, z) => 5 + 0.08*z - 0.04*x;
  const car = new Vehicle(world);
  car.z = 18;
  car.updateSuspension(1/120);
  assert.ok(Math.abs(car.y - 6.44) < 1e-6);
  assert.ok(Math.abs(Math.tan(car.pitch) - 0.08) < 1e-6);
  assert.ok(Math.abs(Math.tan(car.roll) + 0.04) < 1e-6);
  assert.ok(car.travel.every(t => Math.abs(t) < 1e-6));
  world.heightAt = (x, z) => x > 0 && z > car.z ? 5.08 : 5;
  car.updateSuspension(1/60);
  assert.ok(car.travel[0] > 0 && car.travel[1] < 0);
  assert.ok(car.travel[2] < 0 && car.travel[3] > 0);
});
