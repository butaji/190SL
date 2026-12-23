// Driving model for the 190 SL: 1897 cc M121 four, 105 PS, 4-speed manual,
// 1160 kg. Dynamic bicycle model with saturating tyres; kinematic at crawl.
import { clamp, lerp, smooth, table } from './util.js';
import { DIM } from './car.js';

const TORQUE = table([[600, 70], [1000, 100], [1800, 122], [2600, 136], [3200, 142], [4200, 139], [5000, 132], [5700, 124], [6200, 95], [6600, 40]]);
const GEARS = [-3.72, 3.52, 2.32, 1.52, 1.0];
const FINAL = 3.9, MASS = 1160, G = 9.81, R = DIM.wheelR, L = DIM.wheelbase, A = 1.17, B = 1.23, IZ = 2100;
const CG = 0.52;           // height of the mass centre, m
const BIAS = 0.7;          // share of the braking done by the front drums
const SLIDE = 0.82;        // grip left once a tyre slides
const IDLE = 820, REDLINE = 6000;

export class Vehicle {
  constructor(world) {
    this.world = world;
    this.x = 0; this.z = 0; this.y = 0; this.yaw = 0;
    this.vx = 0; this.vy = 0; this.r = 0;
    this.gear = 1; this.rpm = IDLE; this.auto = true;
    this.touring = true; this.inputSteer = 0;
    this.steer = 0; this.throttle = 0; this.brake = 0; this.hand = 0;
    this.pitch = 0; this.roll = 0; this.ax = 0; this.ay = 0;
    this.slip = 0; this.offroad = 0; this.bump = 0; this.shiftT = 0;
    this.impacts = []; this.pull = 0; // pull: steering knocked off-centre by crash damage
    this.travel = new Float32Array(4);
    this.load = 0;             // longitudinal acceleration as the springs feel it
    this.spin = this.lock = 0; // 0..1: driven wheels spinning, wheels locked
    this.susp = { pitch: 0, roll: 0, vp: 0, vr: 0, h: 0, vh: 0 };
  }

  placeOnRoad(i, dir = 1) {
    const R0 = this.world.road[i], R1 = this.world.road[(i + dir + this.world.road.length) % this.world.road.length];
    this.x = R0.x + R0.nx * 1.8 * dir; this.z = R0.z + R0.nz * 1.8 * dir; // right-hand lane
    this.yaw = Math.atan2(R1.x - R0.x, R1.z - R0.z);
    this.vx = this.vy = this.r = 0; this.gear = 1;
    this.y = this.world.heightAt(this.x, this.z);
    this.throttle = this.brake = this.inputSteer = this.steer = this.shiftT = 0;
    this.ax = this.ay = this.bump = this.offroad = this.slip = 0;
    this.impacts.length = 0;
    this.load = this.spin = this.lock = 0;
    this.lastY = this.lastBump = undefined; this.climb = 0;
    this.rpm = IDLE;
    for (const key in this.susp) this.susp[key] = 0;
    this.updateSuspension(0);
  }

  shift(d) {
    this.auto = false;
    const g = clamp(this.gear + d, 0, 4);
    if (g === 0 && this.vx > 2) return;
    if (g !== this.gear) { this.gear = g; this.shiftT = 0.25; }
  }

  steerInput(dt, input) {
    const speed = Math.abs(this.vx);
    const turn = clamp(input, -1, 1);
    const returning = turn * this.inputSteer < 0 || Math.abs(turn) < Math.abs(this.inputSteer);
    const rate = returning ? 6.8 : this.touring ? 2.45 : 3.8;
    this.inputSteer += clamp(turn - this.inputSteer, -dt * rate, dt * rate);
    // Limit lateral acceleration, retaining full steering lock at parking
    // speeds. The second term accounts for the front/rear tyre stiffness.
    const ratio = L / Math.max(1, speed * speed) + MASS / L * (B / 62000 - A / 72000);
    const lock = Math.min(0.55, Math.atan(ratio * (this.touring ? 8.6 : 11.5)));
    const demand = this.inputSteer * (0.58 + 0.42 * Math.abs(this.inputSteer));
    let assist = 0;
    if (this.touring && !this.hand && this.vx > 4) {
      const q = this.world.roadQuery(this.x, this.z);
      if (q.d < 4.4) {
        const road = this.world.road;
        const sign = Math.cos(this.yaw) * q.tz + Math.sin(this.yaw) * q.tx >= 0 ? 1 : -1;
        const look = Math.round(speed * 0.19);
        const p = road[(q.i + sign * look + road.length) % road.length];
        const error = Math.sin(Math.atan2(sign * p.tx, sign * p.tz) - this.yaw);
        // Ease out of a correction and nudge away from the shoulder.
        // Leave lane changes and tighter bends to the driver.
        const edge = sign * (q.side - clamp(q.side, -2.1, 2.1));
        const correction = speed * error * 2.6 + edge * 2.3;
        assist = clamp(correction, -3.6, 3.6) * ratio * smooth(4, 10, speed)
          * (1 - smooth(0.25, 0.65, Math.abs(error))) * (1 - Math.abs(demand));
      }
    }
    const target = clamp((demand + this.pull) * lock + assist, -lock, lock);
    this.steer = lerp(this.steer, target / 0.55, 1 - Math.exp(-dt * 24));
  }

  update(dt, inp) {
    if (!(dt > 0)) return;
    if (this.damage?.disabled) {
      // Cut power immediately, but keep rebound and sliding momentum
      // until tyre friction and damaged running gear bring the car to rest.
      this.hand = this.brake = 1;
      this.throttle = this.rpm = 0;
      if (Math.hypot(this.vx,this.vy)>0.2) {
        const steps = Math.ceil(120*dt);
        for (let i=0; i<steps; i++) this.step(dt/steps,0,0.7);
        this.rpm = 0;
      } else {
        this.vx = this.vy = this.r = this.slip = 0;
        this.ax = this.ay = 0;
        this.bump = Math.max(0,this.bump-dt);
      }
      this.updateSuspension(dt);
      return;
    }
    this.hand = inp.hand ? 1 : 0;

    this.throttle = lerp(this.throttle, inp.throttle, 1 - Math.exp(-dt * 8));
    this.brake = lerp(this.brake, inp.brake, 1 - Math.exp(-dt * 14));
    let thr = this.throttle, brk = this.brake;
    if (this.auto) {
      // Down brakes while travelling forward, then drives backwards.
      // Switch at the stop, clearing any downshift or stale pedal pressure.
      if (this.gear > 0 && this.vx <= 0.01 && inp.brake > 0.1 && !inp.throttle && !this.hand) {
        this.gear = 0;
        this.shiftT = this.throttle = 0;
      } else if (this.gear === 0 && this.vx >= -0.01 && inp.throttle > 0.1 && !inp.brake) {
        this.gear = 1;
        this.shiftT = this.brake = brk = 0;
      }
      if (this.gear === 0) {
        const limit = smooth(4, 6, -this.vx);
        thr = inp.brake && !this.hand ? this.brake * (1 - limit) : 0;
        brk = Math.max(this.throttle, inp.brake ? 0 : 0.35, limit * 0.65);
      }
    }
    const sub = Math.max(2, Math.ceil(dt * 120)), h = dt / sub;
    for (let s = 0; s < sub; s++) {
      this.steerInput(h, inp.steer);
      this.step(h, thr, brk);
    }
    this.shiftT = Math.max(0, this.shiftT - dt);
    this.autoShift();
    this.updateSuspension(dt);
  }

  step(dt, thr, brk) {
    const w = this.world;
    const q = w.roadQuery(this.x, this.z);
    const onRoad = q.d < 4.8;
    this.offroad = lerp(this.offroad, onRoad ? 0 : 1, 1 - Math.exp(-dt * 12));
    const wet = w.wetness.value;
    const mu = lerp(1 - 0.19 * wet, 0.62 - 0.1 * wet, this.offroad);
    const ratio = GEARS[this.gear] * FINAL;
    // engine
    const wheelRpm = (this.vx / R) * 60 / (2 * Math.PI);
    let rpm = Math.abs(wheelRpm * ratio);
    const clutch = this.shiftT > 0 || this.damage?.disabled ? 0 : 1;
    const launch = this.gear !== 0 ? this.gear === 1 : true;
    if (rpm < 1400 && launch) rpm = lerp(rpm, IDLE + thr * 2600, 1 - smooth(0, 1400, rpm));
    rpm = Math.max(rpm, IDLE);
    // spinning wheels let the engine run ahead of the road
    rpm += this.spin * thr * 1500;
    this.rpm = lerp(this.rpm, Math.min(rpm, REDLINE + 250), 1 - Math.exp(-dt * 72));
    const engine = this.damage?.engine || 0;
    const dragDamage = this.damage ? Math.max(...this.damage.wheels) : 0;
    let torque = TORQUE(this.rpm) * thr * (1-0.82*engine);
    if (this.rpm > REDLINE) torque *= 0.1;
    const engineBrake = (1 - thr) * (14 + this.rpm * 0.004);
    let Fdrive = ((torque - engineBrake * (this.rpm > IDLE + 50 ? 1 : 0)) * ratio * 0.88 / R) * clutch;
    const Fz = MASS * G;
    // Braking presses the nose down and unloads the rear axle; accelerating
    // does the opposite. Each axle's grip follows the load on it.
    this.load = lerp(this.load, clamp(this.ax, -10, 6), 1 - Math.exp(-dt * 14));
    const shift = MASS * this.load * CG / L;
    const FzF = Math.max(0.15 * Fz, Fz * B / L - shift), FzR = Math.max(0.15 * Fz, Fz * A / L + shift);
    const gripF = mu * FzF, gripR = mu * FzR;
    const vsign = Math.sign(this.vx) || 0, rolling = Math.abs(this.vx) > 0.5;
    // drive goes to the rear wheels only: ask too much and they spin
    const wheelspin = rolling || thr > 0.3 ? smooth(0.92, 1.18, Math.abs(Fdrive) / gripR) : 0;
    Fdrive = clamp(Fdrive, -gripR, gripR) * (1 - wheelspin * (1 - SLIDE));
    this.spin = lerp(this.spin, wheelspin, 1 - Math.exp(-dt * 10));
    // Drums, ~0.8 g. Touring eases the pedal just short of locking, as a
    // careful driver would; in Sport the wheels lock and stop steering.
    let brakeF = brk * 0.82 * Fz * BIAS, brakeR = brk * 0.82 * Fz * (1 - BIAS), locked = 0;
    if (this.touring) { brakeF = Math.min(brakeF, gripF * 0.92); brakeR = Math.min(brakeR, gripR * 0.88); }
    if (brakeF > gripF) { brakeF = gripF * SLIDE; locked = 1; }
    if (brakeR > gripR) { brakeR = gripR * SLIDE; locked = 1; }
    brakeR = Math.min(gripR, brakeR + this.hand * 0.25 * Fz);
    this.lock = lerp(this.lock, rolling ? locked : 0, 1 - Math.exp(-dt * 16));
    let Fbrake = brakeF + brakeR;
    const drag = 0.5 * 1.2 * 0.44 * 1.75 * this.vx * Math.abs(this.vx);
    const roll = (0.014 + this.offroad * 0.05 + dragDamage * 0.095) * Fz * vsign;
    // slope
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const ahead = w.heightAt(this.x + fx * 1.2, this.z + fz * 1.2), behind = w.heightAt(this.x - fx * 1.2, this.z - fz * 1.2);
    const grade = (ahead - behind) / 2.4;
    const Fgrade = -Fz * grade / Math.sqrt(1 + grade * grade);

    // lateral tyre forces
    const delta = this.steer * 0.55;
    const speed = Math.abs(this.vx);
    // One tyre, one budget of grip: what braking or driving uses is no longer
    // there for cornering (the friction ellipse).
    const left = (grip, used) => Math.sqrt(Math.max(0.06, 1 - (used / grip) ** 2)) * grip;
    const sideF = left(gripF, brakeF);
    const sideR = left(gripR, Math.abs(Fdrive) + brakeR) * (this.hand ? 0.45 : 1);
    let Fyf = 0, Fyr = 0;
    if (speed > 0.5) {
      const af = Math.atan2(this.vy + A * this.r, speed) - delta * Math.sign(this.vx);
      const ar = Math.atan2(this.vy - B * this.r, speed);
      Fyf = -sideF * Math.tanh((62000 * af) / sideF);
      Fyr = -sideR * Math.tanh((72000 * ar) / sideR);
      this.slip = Math.max(Math.abs(af), Math.abs(ar));
    } else this.slip = 0;

    let ax = (Fdrive + Fgrade - drag - roll - Fyf * Math.sin(delta)) / MASS + this.vy * this.r;
    // brakes oppose motion without reversing it
    const bdv = (Fbrake / MASS) * dt;
    let vx = this.vx + ax * dt;
    if (Math.abs(vx) <= bdv) vx = 0; else vx -= Math.sign(vx) * bdv;
    if (this.gear > 0 && vx < 0 && thr < 0.05 && Math.abs(vx) < 0.3) vx = 0;
    this.ax = (vx - this.vx) / dt;
    this.vx = vx;

    const ay = (Fyf * Math.cos(delta) + Fyr) / MASS;
    // a banked or sloping road pulls the car towards its lower edge
    const bank = -G * Math.sin(this.roll);
    const dyn = this.vx > 0 ? smooth(2.5, 5.5, speed) : 0;
    const rKin = (this.vx * Math.tan(delta)) / L;
    this.vy += (ay + bank - this.vx * this.r) * dt * dyn;
    this.vy *= dyn > 0.01 ? 1 : 0.5;
    if (dyn < 1) this.vy = lerp(0, this.vy, dyn);
    const rDyn = this.r + ((A * Fyf * Math.cos(delta) - B * Fyr) / IZ) * dt;
    this.r = lerp(rKin, rDyn, dyn);
    this.ay = ay;

    this.yaw += this.r * dt;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    let nx = this.x + (this.vx * s + this.vy * c) * dt;
    let nz = this.z + (this.vx * c - this.vy * s) * dt;

    // The mass centre is behind the front axle. Sample the bumper
    // ends and sides separately so oblique strikes catch the leading corner.
    this.bump = Math.max(0, this.bump - dt);
    const push = p => { nx += p.x; nz += p.z; };
    for (const [off,radius] of [[1.07,0.86],[-1.5,0.86],[-0.21,0.87]]) {
      const cx = nx+s*off, cz = nz+c*off;
      let hit = w.collide(cx,cz,radius);
      const q = w.roadQuery(cx,cz);
      if (q.i >= 0 && q.d > 4.99-radius && q.d < 6) {
        const rp = w.road[q.i], sign = Math.sign(q.side);
        const pen = q.d + radius - 4.99;
        if ((sign>0 ? rp.wallL : rp.wallR) && (!hit || pen>hit.pen)) {
          hit = { nx:-rp.nx*sign,nz:-rp.nz*sign,pen,width:4,wall:true };
        }
      }
      if (hit) {
        const lx = -radius*(c*hit.nx-s*hit.nz);
        const lz = off-radius*(s*hit.nx+c*hit.nz);
        this.resolve(hit,push,cx-hit.nx*radius,cz-hit.nz*radius,lx,lz);
      }
    }
    if (w.heightRaw(nx + s * 2.2, nz + c * 2.2) < 0.25 || Math.abs(nx) > 1850 || Math.abs(nz) > 1850) {
      nx = this.x; nz = this.z;
      if (Math.abs(this.vx) > 2) this.impacts.push({ x: this.x + s * 2.2 * Math.sign(this.vx), z: this.z + c * 2.2 * Math.sign(this.vx), nx: -s * Math.sign(this.vx), nz: -c * Math.sign(this.vx), v: Math.abs(this.vx) });
      this.vx *= -0.2; this.vy = 0; this.bump = 0.4; this.lastHit = 1;
    }
    this.x = nx; this.z = nz;
  }

  resolve(hit, push, px, pz, lx, lz) {
    push({x:hit.nx*hit.pen,z:hit.nz*hit.pen});
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const nx = c*hit.nx-s*hit.nz, nz = s*hit.nx+c*hit.nz;
    const arm = lz*nx-lx*nz;
    const vn = this.vy*nx+this.vx*nz+this.r*arm;
    if (vn >= 0) return;
    const tangent = this.vy*nz-this.vx*nx;
    // Off-centre impulses also spin the body. Crumpling absorbs more
    // energy at speed. Limit friction by the normal impulse.
    const bounce = lerp(0.23,0.045,smooth(2,16,-vn));
    const impulse = -(1+bounce)*vn/(1/MASS+arm*arm/IZ);
    const friction = clamp(-tangent*MASS,-0.36*impulse,0.36*impulse);
    this.vx += (impulse*nz-friction*nx)/MASS;
    this.vy += (impulse*nx+friction*nz)/MASS;
    this.r = clamp(this.r+arm*impulse/IZ,-3.6,3.6);
    const event = { x:px,z:pz,lx,lz,nx:hit.nx,nz:hit.nz,dx:nx,dz:nz,width:hit.width || 4,wall:hit.wall };
    if (-vn > 2) {
      this.bump = 0.5;
      this.lastHit = clamp(-vn/15,0.2,1);
      this.susp.vp += nz*this.lastHit*0.42;
      this.susp.vr += nx*this.lastHit*0.46;
      this.impacts.push({...event,v:-vn});
    } else if (Math.abs(tangent)>3) {
      this.impacts.push({...event,v:0,scrape:Math.abs(tangent)});
    }
  }

  updateSuspension(dt) {
    const w = this.world, s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const pts = [[DIM.trackF, DIM.axleF], [-DIM.trackF, DIM.axleF], [DIM.trackR, DIM.axleR], [-DIM.trackR, DIM.axleR]].map(([lx, lz]) => w.heightAt(this.x + lx * c + lz * s, this.z - lx * s + lz * c));
    const front = (pts[0] + pts[1]) / 2, rear = (pts[2] + pts[3]) / 2, left = (pts[0] + pts[2]) / 2, right = (pts[1] + pts[3]) / 2;
    const gp = Math.atan2(front - rear, L), gr = Math.atan2(left - right, (DIM.trackF + DIM.trackR));
    // The axle plane must follow the road without damping. Only the
    // sprung body lags behind. Resolve diagonal bumps at individual hubs.
    this.y = (front*B + rear*A)/L;
    const crossSlope = Math.tan(gr);
    for (let i=0; i<4; i++) {
      const frontWheel = i < 2;
      const x = (i%2 ? -1 : 1)*(frontWheel ? DIM.trackF : DIM.trackR);
      this.travel[i] = clamp(pts[i] - (frontWheel ? front : rear) - x*crossSlope, -0.065, 0.065);
    }
    this.pitch = gp; this.roll = gr;
    // body motion: squat / dive and lean on springs
    const S = this.susp;
    const tp = clamp(-this.ax * 0.0045, -0.05, 0.05), tr = clamp(this.ay * 0.0065, -0.06, 0.06);
    S.vp += ((tp - S.pitch) * 90 - S.vp * 11) * dt; S.pitch += S.vp * dt;
    S.vr += ((tr - S.roll) * 80 - S.vr * 10) * dt; S.roll += S.vr * dt;
    if (!(dt > 0)) return;
    // The wheels follow the surface; the body floats over it. Long waves,
    // patches and crests reach the cabin through the springs.
    const b = w.surface ? pts.map((_, i) => {
      const lx = (i % 2 ? -1 : 1) * (i < 2 ? DIM.trackF : DIM.trackR), lz = i < 2 ? DIM.axleF : DIM.axleR;
      return w.surface(this.x + lx * c + lz * s, this.z - lx * s + lz * c, this.offroad);
    }) : [0, 0, 0, 0];
    for (let i = 0; i < 4; i++) this.travel[i] = clamp(this.travel[i] + b[i], -0.075, 0.075);
    const mean = (b[0] + b[1] + b[2] + b[3]) / 4;
    const climb = this.lastY === undefined ? 0 : clamp((this.y - this.lastY) / dt, -12, 12);
    const kick = this.lastY === undefined ? 0 : clamp(climb - this.climb, -0.5, 0.5);
    const rise = this.lastBump === undefined ? 0 : (mean - this.lastBump) / dt;
    this.lastY = this.y; this.climb = climb; this.lastBump = mean;
    S.vh += ((mean - S.h) * 95 + (rise - S.vh) * 7) * dt - kick * 0.35;
    S.h = clamp(S.h + S.vh * dt, -0.06, 0.06);
    if (Math.abs(S.h) === 0.06) S.vh = 0;
    S.vp += (b[2] + b[3] - b[0] - b[1]) / 2 / L * 90 * dt;
    S.vr += (b[0] + b[2] - b[1] - b[3]) / (DIM.trackF + DIM.trackR) * 80 * dt;
  }

  autoShift() {
    if (!this.auto || this.gear === 0 || this.shiftT > 0) return;
    const up = lerp(3200, 5600, this.throttle);
    if (this.rpm > up && this.gear < 4) { this.gear++; this.shiftT = 0.3; }
    else if (this.gear > 1) {
      const lowerRpm = this.rpm * GEARS[this.gear - 1] / GEARS[this.gear];
      if (lowerRpm < lerp(2600, 4500, this.throttle) && this.rpm < 1700 + this.throttle * 1600) { this.gear--; this.shiftT = 0.25; }
    }
  }

  get kmh() { return this.vx * 3.6; }
}
