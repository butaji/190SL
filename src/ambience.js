// The sounds around the car: surf below the corniche, other people's engines
// going by, the car's own exhaust thrown back by walls and houses, tyres on
// tarmac, and the gear lever. All synthesised from noise and oscillators.
import { clamp, smooth } from './util.js';

export class Ambience {
  constructor(ctx, out, noise, engine) {
    this.ctx = ctx; this.out = out; this.noise = noise;
    const loop = (rate = 1) => {
      const n = ctx.createBufferSource();
      n.buffer = noise; n.loop = true; n.playbackRate.value = rate; n.start(0, Math.random());
      return n;
    };
    const filter = (type, frequency, Q = 0.7) => { const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = frequency; f.Q.value = Q; return f; };
    const gain = (v = 0) => { const g = ctx.createGain(); g.gain.value = v; return g; };

    // surf: a low wash, and hiss that swells as each wave runs out
    this.seaG = gain(); this.seaPan = ctx.createStereoPanner();
    this.wash = gain(0.5); this.hiss = gain(0.1);
    loop(0.6).connect(filter('lowpass', 420)).connect(this.wash).connect(this.seaG);
    loop(0.83).connect(filter('bandpass', 2300, 0.4)).connect(this.hiss).connect(this.seaG);
    this.seaG.connect(this.seaPan).connect(out);

    // the nearest car: exhaust note, tyre roar, pan and Doppler shift
    this.carG = gain(); this.carPan = ctx.createStereoPanner();
    this.note = ctx.createOscillator(); this.note.type = 'sawtooth'; this.note.frequency.value = 70; this.note.start();
    this.noteLP = filter('lowpass', 380, 1);
    this.note.connect(this.noteLP).connect(gain(0.5)).connect(this.carG);
    this.roar = loop(0.9); this.roar.connect(filter('bandpass', 700, 0.5)).connect(gain(0.9)).connect(this.carG);
    this.carG.connect(this.carPan).connect(out);

    // echo: two short reflections, one from each side of the road
    this.echo = [-1, 1].map((side) => {
      const delay = ctx.createDelay(0.25), g = gain(), pan = ctx.createStereoPanner();
      pan.pan.value = side * 0.7;
      engine.connect(delay).connect(filter('bandpass', 900, 0.4)).connect(g).connect(pan).connect(out);
      return { delay, g };
    });

    // tyres rolling
    this.rollLP = filter('lowpass', 300); this.rollG = gain();
    loop(0.7).connect(this.rollLP).connect(this.rollG).connect(out);
    this.gear = 1; this.t = 0; this.look = 0; this.wall = [Infinity, Infinity];
  }

  // The lever finds the gate: a soft click, then a thud through the tunnel.
  clunk(level) {
    const C = this.ctx, t = C.currentTime;
    for (const [at, hz, len, v] of [[0, 1700, 0.018, 0.10], [0.07, 240, 0.05, 0.3], [0.09, 900, 0.022, 0.12]]) {
      const n = C.createBufferSource(), f = C.createBiquadFilter(), g = C.createGain();
      n.buffer = this.noise; f.type = 'bandpass'; f.frequency.value = hz; f.Q.value = 2.5;
      g.gain.setValueAtTime(v * level, t + at); g.gain.exponentialRampToValueAtTime(0.0001, t + at + len * 3);
      n.connect(f).connect(g).connect(this.out); n.start(t + at, Math.random()); n.stop(t + at + len * 3 + 0.01);
    }
  }

  // ear: camera position and heading; coast(x, z): metres to the waterline
  update(dt, v, { world, traffic, ear, heading, coast, open, volume }) {
    const t = this.ctx.currentTime, set = (p, x, k = 0.1) => p.setTargetAtTime(x, t, k);
    const right = (dx, dz) => -(dx * Math.cos(heading) - dz * Math.sin(heading));
    this.t += dt;
    const cabin = open ? 1 : 0.4, speed = Math.abs(v.vx);

    if (v.gear !== this.gear) { this.gear = v.gear; this.clunk(volume * (open ? 0.7 : 1)); }

    // sea
    const d = coast ? Math.hypot(Math.max(0, coast(ear.x, ear.z)), ear.y) : Infinity;
    const near = 1 - smooth(25, 330, d);
    set(this.seaG.gain, near * near * 0.2 * cabin, 0.4);
    const wave = 0.5 + 0.5 * Math.sin(this.t * 0.78 + 0.7 * Math.sin(this.t * 0.21));
    set(this.wash.gain, 0.35 + 0.5 * wave, 0.3);
    set(this.hiss.gain, 0.04 + 0.3 * wave ** 3, 0.25);
    set(this.seaPan.pan, clamp(right(0, 1) * 0.7, -0.7, 0.7), 0.3);

    // passing car
    let best = null, bd = 90;
    for (const c of traffic?.cars || []) {
      const p = c.group.position, r = Math.hypot(p.x - ear.x, p.y - ear.y, p.z - ear.z);
      if (r < bd) { bd = r; best = c; }
    }
    if (best) {
      const p = best.group.position, closing = best === this.near && dt > 0 ? clamp((this.range - bd) / dt, -60, 60) : 0;
      const shift = 343 / (343 - closing);
      set(this.note.frequency, (46 + best.speed * 3.1) * shift, 0.06);
      set(this.roar.playbackRate, 0.9 * shift, 0.06);
      set(this.noteLP.frequency, 240 + 5200 / (6 + bd), 0.1);
      set(this.carG.gain, 0.9 * (1 - smooth(55, 90, bd)) / (3 + bd) * (0.35 + best.speed / 14) * cabin, 0.08);
      set(this.carPan.pan, clamp(right(p.x - ear.x, p.z - ear.z) / (bd + 1), -0.9, 0.9), 0.06);
    } else set(this.carG.gain, 0, 0.2);
    this.near = best; this.range = bd;

    // walls and houses beside the road, looked for a few times a second
    if ((this.look -= dt) <= 0) {
      this.look = 0.12;
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw), q = world.roadQuery(v.x, v.z), p = world.road[q.i];
      this.wall = [1, -1].map((side) => { // left, then right of the car
        for (const r of [3, 5, 7.5, 10.5, 14]) if (world.collide(v.x + side * c * r, v.z - side * s * r, 1.2)) return r;
        if (!p) return Infinity;
        const along = Math.sign(s * p.nz * -1 + c * p.nx) * side; // which verge this side faces
        return (along > 0 ? p.wallL : p.wallR) ? Math.max(1, 5.2 - along * q.side) + 3 : Infinity;
      });
    }
    this.echo.forEach(({ delay, g }, i) => {
      const r = this.wall[i];
      if (r < Infinity) set(delay.delayTime, clamp(2 * r / 343, 0.005, 0.2), 0.15);
      set(g.gain, r < Infinity ? 0.75 * cabin / (1 + r * 0.22) : 0, 0.12);
    });

    set(this.rollLP.frequency, 180 + speed * 14);
    set(this.rollG.gain, Math.min(0.2, speed * 0.006) * (1 - v.offroad) * (1 + 0.7 * world.wetness.value));
  }
}
