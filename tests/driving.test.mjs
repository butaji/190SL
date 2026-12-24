// Run with Node 22.15+ from the repository root.
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Collection, tours } from '../src/souvenirs.js';
import { intact, damageSystems, crush } from '../src/damage.js';
import { PerformanceMeter, initialTier } from '../src/quality.js';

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

test('Down selects reverse from rest and Up drives forward again', () => {
  for (const fps of [20,60,120]) {
    const car = new Vehicle(straight());
    const down = { throttle: 0, steer: 0, brake: 1 };
    car.update(1/fps, down);
    assert.equal(car.gear, 0);
    for (let i=0; i<fps/2; i++) car.update(1/fps, down);
    assert.ok(car.z < -0.2);
    for (let i=0; i<fps*2; i++) car.update(1/fps, { throttle: 1, steer: 0, brake: 0 });
    assert.equal(car.gear, 1);
    assert.ok(car.vx > 0);
  }
});

test('holding Down brakes to a stop before reversing, including on a grade', () => {
  for (const grade of [0,-0.16,0.16]) {
    const road = straight();
    road.heightAt = (x,z) => 5 + grade*z;
    const car = new Vehicle(road);
    car.vx = 12;
    car.gear = 2;
    const pedal = { throttle: 0, steer: 0, brake: 1 };
    for (let i = 0; i < 240 && car.vx > 0.01; i++) {
      car.update(1/60, pedal);
      assert.ok(car.gear > 0);
    }
    assert.ok(Math.abs(car.vx) <= 0.01);
    car.update(1/60, pedal);
    assert.equal(car.gear, 0);
    for (let i = 0; i < 300; i++) car.update(1/60, pedal);
    assert.ok(car.vx < -1 && car.vx >= -6);
    car.placeOnRoad(0);
    assert.equal(car.gear, 1);
  }
});

test('souvenirs wrap around the road, never duplicate and persist across replays', () => {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => store.get(k), setItem: (k,v) => store.set(k,v),
  }});
  const road = straight().road;
  const tour = new Collection(road,790,tours[0]);
  const cross = p => tour.collect(p.x,p.z-2,{ ...p,z:p.z+2 });
  assert.equal(tour.resumeIndex,790);
  assert.equal(tour.items[1].i,2);
  for (const p of tour.items.slice(0,6)) {
    assert.ok(cross(p));
    assert.equal(cross(p),undefined);
  }
  assert.equal(tour.stars.size,1);
  cross(tour.items[7]);
  assert.equal(tour.chain,0);
  const loaded = new Collection(road,790,tours[0]);
  assert.equal(loaded.total,7);
  assert.equal(loaded.resumeIndex,28);
  for (const p of tour.items) cross(p);
  assert.ok(tour.complete);
  assert.equal(tour.stars.size,5);
  tour.replay();
  assert.equal(tour.total,0);
  assert.equal(tour.stars.size,5);
});

test('a perfect six attracts only the next three rings and replay clears the bonus', () => {
  const tour = new Collection(straight().road,0,tours[1]);
  const pass = (n,offset) => {
    const p = tour.items[n], x = p.x+offset;
    return tour.collect(x,p.z-2,{x,y:p.y,z:p.z+2});
  };
  assert.equal(pass(0,3),undefined);
  for (let n=0;n<6;n++) assert.ok(pass(n,0));
  assert.equal(pass(6,4),undefined);
  for (let n=6;n<9;n++) assert.ok(pass(n,3));
  assert.equal(pass(9,3),undefined);
  tour.replay();
  assert.equal(pass(6,3),undefined);
});

test('normal speed, impact width and contact point govern damage and disabling', () => {
  const d = intact();
  assert.deepEqual(damageSystems(d,0,2.1,crush(3,0.6),0.6),[]);
  assert.ok(!d.disabled);
  assert.ok(crush(14,0.6)>crush(14,4));
  const lost = damageSystems(d,0,2.1,crush(29,0.6),0.6);
  assert.ok(lost.includes('front'));
  assert.ok(!lost.includes('rear'));
  assert.equal(d.disabled,'Engine failure');
  assert.equal(damageSystems(d,0,2.1,1,0.6).length,0);
  const car = new Vehicle(straight());
  car.damage=d;
  car.placeOnRoad(100);
  car.update(0.05,{steer:1,throttle:1,brake:0});
  assert.equal(car.vx,0);
  assert.equal(car.rpm,0);
  const corner=intact();
  damageSystems(corner,-0.77,1.45,crush(24,0.7),0.7);
  assert.deepEqual(corner.detached,['wheel1']);
  assert.equal(corner.disabled,'Wheel torn off');
});

test('a glancing scrape retains forward motion and an offset hit induces yaw', () => {
  const car = new Vehicle(straight());
  car.vx=30; car.vy=0.4;
  car.resolve({nx:-1,nz:0,pen:0.01},()=>{},0,0,0.86,0);
  assert.ok(car.vx>29 && car.impacts[0].scrape>29);
  car.resolve({nx:0,nz:-1,pen:0.1},()=>{},0,0,0.59,1.93);
  assert.ok(car.r>0 && car.vx<12);
});

test('automatic quality backs off promptly and recovers only after sustained headroom', () => {
  assert.equal(initialTier(4,2,true,2e6),0);
  const m=new PerformanceMeter(2);
  const sample=(fps,seconds,hidden=false)=>{
    for(let i=0;i<fps*seconds;i++) m.sample(1/fps,hidden);
  };
  sample(16,5,true);
  assert.equal(m.level,2);
  sample(16,5);
  assert.equal(m.level,1);
  sample(60,6);
  assert.equal(m.level,1);
  sample(60,7);
  assert.equal(m.level,2);
});

test('automatic quality settles instead of going back and forth', () => {
  // smooth on level 0, too slow on level 1, as on an older tablet
  const m=new PerformanceMeter(0);
  let changes=0;
  for(let t=0;t<300;) { const dt=1/(m.level?42:60); t+=dt; if(m.sample(dt,false)) changes++; }
  assert.equal(m.level,0);
  assert.equal(changes,2);
});

test('guided Sierra drive crosses the closed loop without leaving its lane', async () => {
  const { World } = await import('../src/world.js');
  const { sierra } = await import('../src/sierra.js');
  const { rideAlong } = await import('../src/ride.js');
  const world=Object.assign(Object.create(World.prototype),sierra);
  world.buildRoad();
  world.heightAt=(x,z)=>world.roadQuery(x,z).y+0.03;
  const v=new Vehicle(world);
  v.placeOnRoad(0);
  let last=0, distance=0;
  for(let f=0; f<13000 && distance<world.roadLen+20; f++) {
    assert.ok(rideAlong(world,v,0.05));
    const q=world.roadQuery(v.x,v.z);
    assert.ok(q.d<2 && q.d>1.4);
    const progress=2*(q.i+q.t);
    const ds=progress-last;
    distance+=ds-Math.round(ds/world.roadLen)*world.roadLen;
    last=progress;
  }
  assert.ok(distance>world.roadLen, 'distance travelled '+distance);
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

test('each Riviera route awards a different keepsake and saves postcards even out of order', () => {
  const store = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => store.get(k), setItem: (k,v) => store.set(k,v)
  }});
  const road = straight().road;
  const kinds = ['croissant','lemon','lavender'];
  tours.forEach((tour,i) => {
    const trail = new Collection(road,0,tour);
    assert.equal(tour.notes.length,tour.count/6);
    assert.equal(new Set(tour.notes).size,tour.notes.length);
    assert.deepEqual(trail.items.slice(0,6).map(p=>p.kind), [...Array(5).fill(kinds[i]),'champagne']);
    for (const n of [5,0,2,3,4,1]) {
      const p=trail.items[n];
      const item=trail.collect(p.x,p.z-1,{...p,z:p.z+1});
      assert.equal(item.postcard,n===1?0:null);
    }
    assert.equal(trail.stars.size,0);
    trail.replay();
    const saved = new Collection(road,0,tour);
    assert.equal(saved.total,0);
    assert.deepEqual([...saved.cards],[0]);
  });
  delete globalThis.localStorage;
});

const {tileIndices,behindRidge}=await import('../src/stream.js');

test('terrain LOD preserves every perimeter edge and covers the tile without gaps',()=>{
  const size=12, stride=25;
  for(const step of [1,2,4]) {
    const ids=tileIndices(4,4,size,stride,step);
    const edges=new Set();
    let area=0;
    for(let i=0;i<ids.length;i+=3) {
      const [a,b,c]=ids.slice(i,i+3);
      const x=n=>n%stride, z=n=>Math.floor(n/stride);
      const twice=(z(b)-z(a))*(x(c)-x(a))-(x(b)-x(a))*(z(c)-z(a));
      assert.ok(twice>0);
      area+=twice/2;
      for(const [u,v] of [[a,b],[b,c],[c,a]]) {
        if(!edges.delete(v+','+u)) edges.add(u+','+v);
      }
    }
    assert.equal(area,size*size);
    assert.equal(edges.size,4*size);
    for(const key of edges) {
      const [u,v]=key.split(',').map(Number);
      assert.ok([1,stride].includes(Math.abs(u-v)));
    }
    if(step>1) assert.ok(ids.length<6*size*size);
  }
});

test('occlusion requires an unbroken terrain barrier across the batch',()=>{
  const n=200, hgt=new Float32Array((n+1)**2);
  const world={hgt,terrain:{geometry:{parameters:{widthSegments:n,width:2000}}}};
  const eye={x:-450,y:4,z:0}, sphere={center:{x:450,y:4,z:0},radius:20};
  assert.equal(behindRidge(world,eye,sphere),false);
  for(let row=80;row<120;row++) hgt.fill(60,row*201+83,row*201+99);
  assert.equal(behindRidge(world,eye,sphere),true);
  hgt.fill(0,100*201,101*201);
  assert.equal(behindRidge(world,eye,sphere),false);
});

test('Auto drops effects before resolution, so the picture stays sharp',()=>{
  const meter=new PerformanceMeter(2);
  for(let i=0;i<7*44;i++) meter.sample(1/44,false);
  assert.equal(meter.scale,1);
  assert.equal(meter.level,1);
  // the render scale only gives way once every effect tier is spent
  for(let i=0;i<40*25;i++) {
    meter.sample(1/25,false);
    if(meter.level>0) assert.equal(meter.scale,1);
  }
  assert.equal(meter.level,0);
  assert.equal(meter.scale,.85);
  for(let i=0;i<60*14;i++) meter.sample(1/60,false);
  assert.equal(meter.scale,1);
});

test('all GPU textures have complete mip chains and the correct transfer function',async()=>{
  const {readFileSync,readdirSync}=await import('node:fs');
  const {read}=await import('../vendor/three/addons/libs/ktx-parse.module.js');
  const names=readdirSync('tex/gpu');
  assert.equal(names.length,15);
  for(const name of names) {
    const ktx=read(readFileSync('tex/gpu/'+name));
    assert.equal(ktx.levels.length,Math.log2(ktx.pixelWidth)+1,name);
    const linear=/_n\.|_gl\.|_rough\./.test(name);
    assert.equal(ktx.dataFormatDescriptor[0].transferFunction,linear?1:2,name);
  }
});

test('the car speaks through its weight: lifting off tucks the nose in, and Touring never spins', () => {
  const bend = (touring, throttle, brake, steer, seconds = 5) => {
    const car = new Vehicle(straight());
    car.world.roadQuery = () => ({ d: 0, side: 0, tx: 0, tz: 1, i: 0, t: 0 }); // an endless tarmac square
    car.touring = touring; car.vx = 22; car.gear = 3;
    let turned = 0, worst = 0, peak = 0;
    for (let i = 0; i < 60 * seconds; i++) {
      const easy = i < 60;
      car.update(1/60, { steer, throttle: easy ? 0.4 : throttle, brake: easy ? 0 : brake });
      if (i === 60) turned = car.yaw;
      worst = Math.max(worst, Math.abs(car.vy) / Math.max(4, Math.abs(car.vx)));
      peak = Math.max(peak, car.load);
    }
    return { car, turned: car.yaw - turned, worst, peak };
  };
  for (const [throttle, brake] of [[1,0],[0,0],[0,0.5],[0,1]]) assert.ok(bend(true, throttle, brake, 1).worst < 0.35, 'touring '+throttle+' '+brake);
  for (const [throttle, brake] of [[1,0],[0,0]]) assert.ok(bend(false, throttle, brake, 0.8).worst < 0.6, 'sport '+throttle+' '+brake);
  const on = bend(false,1,0,0.8,2), off = bend(false,0,0,0.8,2);
  assert.ok(off.turned / off.car.vx > on.turned / on.car.vx);
  assert.ok(on.peak > 0.6);
});

test('the camera is still on a steady straight, leans out of bends and settles after them', async () => {
  const { Feel } = await import('../src/feel.js');
  const feel = new Feel(), v = { vx: 25, ax: 0, ay: 0, r: 0, load: 0.02, offroad: 0 };
  const run = (seconds) => { let most = 0; for (let i = 0; i < seconds*60; i++) { feel.update(1/60, v, 1); most = Math.max(most, Math.abs(feel.sx)); } return most; };
  assert.ok(run(3) < 1e-6 && Math.abs(feel.a.x) < 1e-6);
  Object.assign(v, { ay: 8, r: 0.32, load: 0.82 });
  assert.ok(run(2) > 0.2 && Math.abs(feel.a.x - 8) < 0.3);
  Object.assign(v, { ay: 0, r: 0, load: 0 });
  run(3);
  assert.ok(Math.abs(feel.a.x) < 0.01 && Math.abs(feel.sx) < 0.001);
});
