// What the seat of the trousers tells a driver, told through the camera, the
// steering wheel and the gamepad instead: which way the weight is leaning, how
// much grip is left, and what the road is made of. On a straight, smooth road
// at a steady speed all of it is silent; it speaks up only when the car does.
import { clamp, smooth } from './util.js';

const spring = (s, target, w, z, dt) => {
  const n = Math.max(1, Math.ceil(dt / 0.012)), h = dt / n;
  for (let i = 0; i < n; i++) { s.v += ((target - s.x) * w * w - 2 * z * w * s.v) * h; s.x += s.v * h; }
  return s.x;
};
// a tremble with no beat to it, slow enough for a 60 Hz screen to draw
const tremble = (t, k) => 0.5 * Math.sin(t * 39 + k) + 0.32 * Math.sin(t * 57 + k * 2.3) + 0.18 * Math.sin(t * 71 + k * 4.1);

export const AMOUNT = { calm: 0.3, natural: 1, strong: 1.7 };

export class Feel {
  constructor() { this.reset(); this.t = 0; this.rumbleT = 0; }
  reset() {
    this.a = { x: 0, v: 0 }; this.b = { x: 0, v: 0 };   // sideways and fore-and-aft pull, in m/s2, after the springs
    this.edge = this.rough = this.kick = this.sx = this.sy = this.sr = this.turn = 0;
  }
  update(dt, v, amount) {
    if (!(dt > 0)) return;
    this.t += dt;
    const sp = Math.abs(v.vx), ease = (k) => 1 - Math.exp(-dt * k);
    // a little loose, so the weight arrives late and swings past on the way out
    spring(this.a, clamp(v.ay, -10, 10) * smooth(2, 7, sp), 7.5, 0.55, dt);
    spring(this.b, clamp(v.ax, -9, 6), 7, 0.6, dt);
    this.edge += (smooth(0.5, 0.97, v.load) * smooth(5, 13, sp) - this.edge) * ease(9);
    this.rough += (v.offroad * smooth(1, 9, sp) - this.rough) * ease(10);
    this.turn += (clamp(v.r * 0.2, -0.15, 0.15) * smooth(3, 9, sp) - this.turn) * ease(4);
    const shake = (this.edge * 0.8 + this.rough) * amount, t = this.t;
    this.sx = shake * tremble(t, 0); this.sy = shake * tremble(t, 2.1); this.sr = shake * tremble(t, 4.7);
    this.kick = (this.edge * 0.009 + this.rough * 0.022) * tremble(t, 1.3);
    this.amount = amount;
  }
  // the camera behind the car: a mass on an arm, left wide by every bend
  chase(camera, side) {
    const A = this.amount || 0;
    camera.translateX(this.a.x * 0.045 * A * side + this.sx * 0.012);
    camera.translateY(this.b.x * -0.012 * A + this.sy * 0.012);
    camera.translateZ(this.b.x * 0.065 * A);
    camera.rotateZ(-this.a.x * 0.0046 * A * side + this.sr * 0.0022);
    camera.rotateX(this.sy * 0.0022);
  }
  // both motors of a gamepad: the slow one for the ground, the fast one for the tyres
  rumble(pad, dt, hit) {
    const motor = pad?.vibrationActuator;
    if (!motor?.playEffect || (this.rumbleT -= dt) > 0) return;
    const strong = clamp(this.rough * 0.5 + hit, 0, 1), weak = clamp(this.edge * 0.55 + this.rough * 0.3, 0, 1);
    if (strong + weak < 0.04) return;
    this.rumbleT = 0.09;
    motor.playEffect('dual-rumble', { duration: 110, strongMagnitude: strong, weakMagnitude: weak }).catch(() => {});
  }
}
