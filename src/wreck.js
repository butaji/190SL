import * as THREE from 'three';
import { canvasTex, rng, clamp } from './util.js';
import { LAMP } from './body.js';

// Visible crash damage that is derived from the stored hits and the
// damage state, so it comes back on reload (the hits are replayed through
// Car.dent) and is cleared by Car.repair.
//  - windscreen: spider cracks from front impacts, one star per blow
//  - headlamps: a lens smashed by a blow near it goes dark and broken
//  - bonnet: steam from a badly damaged engine
//  - front wheels: wobble when a front wheel is bent

// A spider crack: a jittered star with ringed arcs, drawn in two strokes
// so it reads as a dark fracture with a light edge.
function drawStar(ctx, x, y, r, seed, dark, light) {
  const R = rng(seed);
  const spokes = 8 + Math.floor(R() * 6);
  const paths = [];
  for (let k = 0; k < spokes; k++) {
    let a = (k / spokes) * Math.PI * 2 + (R() - 0.5) * 0.35;
    const len = r * (0.5 + 0.6 * R());
    const pts = [[x, y]];
    let cx = x, cy = y;
    for (let s = 0; s < 4; s++) {
      const step = len / 4;
      a += (R() - 0.5) * 0.4;
      cx += Math.cos(a) * step; cy += Math.sin(a) * step;
      pts.push([cx, cy]);
      if (R() < 0.3) {
        const ba = a + (R() > 0.5 ? 1 : -1) * (0.5 + R() * 0.4);
        paths.push([[cx, cy], [cx + Math.cos(ba) * step * 1.2, cy + Math.sin(ba) * step * 1.2]]);
      }
    }
    paths.push(pts);
  }
  for (let q = 1; q <= 3; q++) {
    const rr = r * (0.22 + 0.2 * q), n = spokes * 2;
    let arc = [];
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2;
      const jr = rr * (1 + (R() - 0.5) * 0.14);
      if (R() < 0.18) { if (arc.length > 1) paths.push(arc); arc = []; continue; }
      arc.push([x + Math.cos(a) * jr, y + Math.sin(a) * jr]);
    }
    if (arc.length > 1) paths.push(arc);
  }
  for (const [stroke, w] of [[dark, 2.6], [light, 1.3]]) {
    ctx.strokeStyle = stroke; ctx.lineWidth = w; ctx.lineJoin = 'round';
    for (const p of paths) {
      ctx.beginPath();
      p.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.stroke();
    }
  }
}

export class Wreck {
  constructor(car) {
    this.car = car;
    this.cracks = [];          // [canvas x, canvas y, radius, seed]
    this.wobbleT = 0;

    // windscreen: transparent crack overlay on the glass geometry
    const crackCanvas = () => {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 256;
      return c;
    };
    this.glassCanvas = crackCanvas();
    this.glassCanvas.width = 1024; this.glassCanvas.height = 512;
    this.glassCanvas.getContext('2d').scale(2, 2);
    this.glassTex = new THREE.CanvasTexture(this.glassCanvas);
    this.glassTex.anisotropy = 4;
    this.glassTex.colorSpace = THREE.SRGBColorSpace;
    this.glassMat = new THREE.MeshStandardMaterial({ map: this.glassTex, transparent: true, depthWrite: false,
      roughness: 0.06, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.glass = new THREE.Mesh(car.windscreenGeo, this.glassMat);
    this.glass.castShadow = false; this.glass.receiveShadow = false;
    this.glass.visible = false;
    this.glass.renderOrder = 3;
    car.frame.add(this.glass);

    // headlamps: a dark shattered lens replaces the clear one
    this.lenses = car.lampFront.map((g) => {
      let lens = null;
      g.traverse((o) => { if (o.userData.lens) lens = o; });
      return lens;
    });
    this.lensOrig = this.lenses.map((l) => l?.material);
    const shard = crackCanvas(); shard.width = shard.height = 256;
    const sx = shard.getContext('2d');
    sx.fillStyle = '#1b1e21'; sx.fillRect(0, 0, 256, 256);
    drawStar(sx, 128, 128, 110, 77, 'rgba(8,9,10,0.9)', 'rgba(150,158,166,0.75)');
    const shardTex = new THREE.CanvasTexture(shard);
    shardTex.colorSpace = THREE.SRGBColorSpace;
    this.smashMat = new THREE.MeshStandardMaterial({ map: shardTex, color: 0xffffff, roughness: 0.2, metalness: 0.1 });
    this.smashed = [false, false];

    // bonnet steam: world-space points, spawned from the bonnet
    const N = 40;
    this.steamN = N;
    this.steamPos = new Float32Array(N * 3).fill(-1000);
    this.steamVel = new Float32Array(N * 3);
    this.steamAge = new Float32Array(N).fill(99);
    this.steamLife = new Float32Array(N);
    this.steamSpawn = 0;
    const puff = document.createElement('canvas');
    puff.width = puff.height = 64;
    const px = puff.getContext('2d');
    const grd = px.createRadialGradient(32, 32, 2, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,0.9)');
    grd.addColorStop(0.5, 'rgba(240,242,244,0.45)');
    grd.addColorStop(1, 'rgba(240,242,244,0)');
    px.fillStyle = grd; px.fillRect(0, 0, 64, 64);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.steamPos, 3));
    this.steam = new THREE.Points(geo, new THREE.PointsMaterial({
      map: new THREE.CanvasTexture(puff), size: 0.55, transparent: true, opacity: 0,
      depthWrite: false, sizeAttenuation: true, color: 0xf0f2f4,
    }));
    this.steam.frustumCulled = false;
    this.steam.visible = false;
  }

  // Called from Car.dent for every blow, live or replayed from storage.
  // cp and dir are in frame coordinates; sev is 0..1.
  onDent(cp, dir, sev) {
    if (cp.z > 1.5 && sev > 0.18) {
      // stones and debris thrown up from a front impact
      const x = clamp(cp.x / 0.7, -0.85, 0.85);
      const hsh = Math.abs(Math.sin(cp.x * 12.9898 + cp.z * 78.233) * 43758.5453) % 1;
      const y = 0.2 + 0.6 * hsh;
      const seed = Math.round(cp.x * 1000) * 31 + Math.round(cp.y * 1000) * 7 + Math.round(cp.z * 100);
      this.cracks.push([(x + 1) / 2 * 512, (1 - y) * 256, 26 + 70 * sev, seed]);
      this.cracks = this.cracks.slice(-14);
      this.paintGlass();
    }
    [-1, 1].forEach((s, i) => {
      if (this.smashed[i] || !this.lenses[i]) return;
      const lx = LAMP.head.x * s, ly = LAMP.head.y;
      const near = Math.hypot(cp.x - lx, cp.y - ly) < 0.26 && cp.z > 1.4;
      if (near && sev > 0.12) {
        this.smashed[i] = true;
        this.lenses[i].material = this.smashMat;
      }
    });
  }

  paintGlass() {
    const c = this.glassCanvas.getContext('2d');
    c.clearRect(0, 0, 512, 256);
    for (const [x, y, r, seed] of this.cracks) drawStar(c, x, y, r, seed, 'rgba(24,28,32,0.55)', 'rgba(246,250,255,0.95)');
    this.glassTex.needsUpdate = true;
    this.glass.visible = this.cracks.length > 0;
  }

  reset() {
    this.cracks = [];
    this.glass.visible = false;
    this.glassCanvas.getContext('2d').clearRect(0, 0, 512, 256);
    this.glassTex.needsUpdate = true;
    this.lenses.forEach((l, i) => { if (l && this.lensOrig[i]) l.material = this.lensOrig[i]; });
    this.smashed = [false, false];
    this.steamPos.fill(-1000);
    this.steamAge.fill(99);
    this.steam.visible = false;
  }

  update(dt, d) {
    const car = this.car, dmg = car.damage;
    const speed = Math.abs(d.speed || 0);

    // front wheel wobble: a bent wheel shimmies at speed
    const bent = Math.max(dmg.wheels[0], dmg.wheels[1]);
    if (bent > 0.25) {
      this.wobbleT += dt * (7 + speed * 0.7);
      const amp = (bent - 0.25) * 0.06 * clamp(speed / 12, 0, 1);
      for (const w of car.wheels) if (w.front) w.pivot.rotation.y += Math.sin(this.wobbleT) * amp;
    }

    // steam from the bonnet once the engine is badly hurt
    const hot = clamp((dmg.engine - 0.4) / 0.4, 0, 1) * (dmg.disabled ? 0 : 1);
    if (!hot) { if (this.steam.visible) { this.steam.visible = false; } return; }
    if (!this.steam.parent && car.root.parent) car.root.parent.add(this.steam);
    this.steam.visible = true;
    this.steam.material.opacity = 0.38 * hot;
    const yaw = car.root.rotation.y;
    const back = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const emit = car.frame.localToWorld(new THREE.Vector3(0, 0.98, 1.25));
    const N = this.steamN;
    this.steamSpawn += dt * 22 * hot;
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      if (this.steamAge[i] > this.steamLife[i]) {
        if (this.steamSpawn < 1) { this.steamPos[o + 1] = -1000; continue; }
        this.steamSpawn -= 1;
        this.steamAge[i] = 0; this.steamLife[i] = 1.6 + Math.random() * 1.2;
        this.steamPos[o] = emit.x + (Math.random() - 0.5) * 0.2;
        this.steamPos[o + 1] = emit.y;
        this.steamPos[o + 2] = emit.z + (Math.random() - 0.5) * 0.2;
        this.steamVel[o] = back.x * 0.6 + (Math.random() - 0.5) * 0.2;
        this.steamVel[o + 1] = 0.5 + Math.random() * 0.4;
        this.steamVel[o + 2] = back.z * 0.6 + (Math.random() - 0.5) * 0.2;
      }
      this.steamAge[i] += dt;
      this.steamPos[o] += this.steamVel[o] * dt;
      this.steamPos[o + 1] += this.steamVel[o + 1] * dt;
      this.steamPos[o + 2] += this.steamVel[o + 2] * dt;
      this.steamVel[o + 1] *= 1 - 0.3 * dt;
    }
    this.steam.geometry.attributes.position.needsUpdate = true;
  }
}
