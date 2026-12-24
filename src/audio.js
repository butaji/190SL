// Locally hosted recordings by Kevin MacLeod (CC BY 4.0). See README for credits.
import { rng, clamp, smooth } from './util.js';

export const TRACKS = [
  { file: 'bossa', title: 'Bossa Antigua', style: 'Bossa nova' },
  { file: 'shuffle', title: 'George Street Shuffle', style: 'Swing' },
  { file: 'spring', title: 'Shades of Spring', style: 'Lounge' },
  { file: 'osaka', title: 'Off to Osaka', style: 'Big band' },
  { file: 'docks', title: 'Night on the Docks - Sax', style: 'Late night jazz' },
];

export class Audio {
  constructor() {
    this.ctx = null;
    this.trackIdx = 0;
    this.musicOn = true;
    this.volume = 0.7;
    this.engineVolume = 0.5;
    this.failures = 0;
    this.onTrack = () => {};
    this.onError = () => {};
  }

  chime(count, complete, perfect) {
    const c = this.ctx;
    if (!c || !this.engineVolume) return;
    const notes = [523.25,659.25,784,880,1046.5,1318.5];
    for (const [i,hz] of (complete ? [784,988,1175,1568] : perfect ? [1318.5,1568,2093] : [notes[Math.max(0,count-1)%6]]).entries()) {
      const t = c.currentTime + i*0.105, osc = c.createOscillator(), g = c.createGain();
      osc.frequency.value = hz;
      g.gain.setValueAtTime(0,t);
      g.gain.linearRampToValueAtTime(0.105*this.engineVolume,t+0.008);
      g.gain.exponentialRampToValueAtTime(0.0001,t+0.45);
      osc.connect(g).connect(this.master);
      osc.start(t); osc.stop(t+0.46);
    }
  }

  start() {
    if (this.ctx) {
      this.ctx.resume();
      if (this.musicOn && this.player.paused) this.tune();
      return;
    }
    const C = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = C.createGain();
    this.master.gain.value = 0.9;
    const comp = C.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 3;
    this.master.connect(comp).connect(C.destination);

    // Let the browser stream and decode one track at a time, independently
    // of the render loop. The engine shares the output limiter only.
    this.player = new window.Audio();
    this.music = C.createGain();
    this.music.gain.value = 0;
    C.createMediaElementSource(this.player).connect(this.music).connect(this.master);
    this.player.onended = () => this.next();
    this.player.onplaying = () => {
      this.failures = 0;
      this.updateVolume();
    };
    this.player.onerror = () => {
      if (++this.failures < TRACKS.length) this.next();
      else this.onError('Radio unavailable. Press N to retry.');
    };
    this.noiseBuf = this.makeNoise(2);
    this.buildEngine();
    if (this.musicOn) this.tune();
  }

  tune() {
    const t = TRACKS[this.trackIdx];
    this.onTrack(t);
    if (!this.player || !this.musicOn) return;
    const url = new URL('../music/' + t.file + '.mp3', import.meta.url).href;
    if (this.player.src !== url || this.player.error) {
      this.music.gain.setValueAtTime(0, this.ctx.currentTime);
      this.player.src = url;
    }
    this.player.play().catch(err => {
      // Switching tracks cancels pending play requests. Network errors
      // advance the station through the media element's error handler.
      if (err.name === 'NotAllowedError') this.onError('Tap the tuning knob to play.');
    });
  }

  next() {
    this.trackIdx = (this.trackIdx + 1) % TRACKS.length;
    this.tune();
  }

  setMusic(on) {
    this.musicOn = on;
    clearTimeout(this.pauseTimer);
    if (on) this.tune();
    else if (this.player) {
      this.updateVolume();
      this.pauseTimer = setTimeout(() => this.player.pause(), 160);
    }
  }

  updateVolume() {
    if (!this.music) return;
    this.music.gain.setTargetAtTime(this.musicOn ? this.volume : 0, this.ctx.currentTime, 0.028);
  }

  makeNoise(sec) {
    const C = this.ctx, b = C.createBuffer(1, C.sampleRate * sec, C.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }

  // ------------------------------------------------------------- engine
  buildEngine() {
    const C = this.ctx, sr = C.sampleRate;
    // one combustion cycle (2 revs = 4 firings) at 1000 rpm
    const len = Math.round(sr * 0.12), b = C.createBuffer(1, len, sr), d = b.getChannelData(0);
    const r = rng(121);
    const cyl = [1, 0.86, 0.95, 0.9];
    for (let k = 0; k < 4; k++) {
      const st = Math.round((k / 4) * len), amp = cyl[k];
      for (let i = 0; i < len / 4 + 200; i++) {
        const t = i / sr, idx = (st + i) % len;
        const thump = Math.sin(2 * Math.PI * (95 - 40 * t / 0.03) * t) * Math.exp(-t / 0.012);
        const crack = (r() * 2 - 1) * Math.exp(-t / 0.004);
        d[idx] += amp * (thump * 0.9 + crack * 0.35);
      }
    }
    // gentle low-pass smoothing of the loop
    for (let p = 0; p < 2; p++) for (let i = 1; i < len; i++) d[i] = d[i] * 0.6 + d[i - 1] * 0.4;
    const src = C.createBufferSource(); src.buffer = b; src.loop = true;
    this.engSrc = src;
    this.engLP = C.createBiquadFilter(); this.engLP.type = 'lowpass'; this.engLP.frequency.value = 700; this.engLP.Q.value = 1.2;
    const shaper = C.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 1023) * 2 - 1; curve[i] = Math.tanh(x * 2.2); }
    shaper.curve = curve;
    this.engGain = C.createGain(); this.engGain.gain.value = 0.0;
    this.engBus = C.createGain(); this.engBus.gain.value = 0.9;
    src.connect(this.engLP).connect(shaper).connect(this.engGain).connect(this.engBus).connect(this.master);
    src.start();
    // exhaust drone
    this.drone = C.createOscillator(); this.drone.type = 'sawtooth';
    this.droneLP = C.createBiquadFilter(); this.droneLP.type = 'lowpass'; this.droneLP.frequency.value = 200;
    this.droneG = C.createGain(); this.droneG.gain.value = 0;
    this.drone.connect(this.droneLP).connect(this.droneG).connect(this.engBus);
    this.drone.start();
    // carburettor intake hiss
    const n = C.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
    this.intakeBP = C.createBiquadFilter(); this.intakeBP.type = 'bandpass'; this.intakeBP.Q.value = 1.4;
    this.intakeG = C.createGain(); this.intakeG.gain.value = 0;
    n.connect(this.intakeBP).connect(this.intakeG).connect(this.engBus); n.start();
    // wind
    const w = C.createBufferSource(); w.buffer = this.noiseBuf; w.loop = true;
    this.windBP = C.createBiquadFilter(); this.windBP.type = 'lowpass'; this.windBP.frequency.value = 500;
    this.windG = C.createGain(); this.windG.gain.value = 0;
    w.connect(this.windBP).connect(this.windG).connect(this.master); w.start();
    // tyres
    const s = C.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
    this.squealBP = C.createBiquadFilter(); this.squealBP.type = 'bandpass'; this.squealBP.frequency.value = 1100; this.squealBP.Q.value = 9;
    this.squealG = C.createGain(); this.squealG.gain.value = 0;
    s.connect(this.squealBP).connect(this.squealG).connect(this.master); s.start();
    // gravel rumble
    const gr = C.createBufferSource(); gr.buffer = this.noiseBuf; gr.loop = true;
    this.gravelLP = C.createBiquadFilter(); this.gravelLP.type = 'lowpass'; this.gravelLP.frequency.value = 900;
    this.gravelG = C.createGain(); this.gravelG.gain.value = 0;
    gr.connect(this.gravelLP).connect(this.gravelG).connect(this.master); gr.start();
    // the road itself: coarse chippings humming under the tyres, and the scrub of
    // tread blocks being dragged sideways, heard well before anything slides
    const loop = (type, f, Q) => { const n = C.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true; const b = C.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = Q; const g = C.createGain(); g.gain.value = 0; n.connect(b).connect(g).connect(this.master); n.start(0, Math.random()); return [b, g]; };
    [this.roadLP, this.roadG] = loop('lowpass', 220, 0.8);
    [this.scrubBP, this.scrubG] = loop('bandpass', 380, 1.6);
    // cicadas in the daytime
    const ci = C.createBufferSource(); ci.buffer = this.noiseBuf; ci.loop = true;
    const cbp = C.createBiquadFilter(); cbp.type = 'bandpass'; cbp.frequency.value = 6200; cbp.Q.value = 6;
    this.cicadaAM = C.createGain(); this.cicadaAM.gain.value = 0;
    const lfo = C.createOscillator(); lfo.frequency.value = 38; const lg = C.createGain(); lg.gain.value = 0.5; lfo.connect(lg).connect(this.cicadaAM.gain); lfo.start();
    this.cicadaG = C.createGain(); this.cicadaG.gain.value = 0;
    ci.connect(cbp).connect(this.cicadaAM).connect(this.cicadaG).connect(this.master); ci.start();
  }

  updateCar(v, open, cockpit, day) {
    if (!this.ctx || !this.engSrc) return;
    const t = this.ctx.currentTime, k = 0.05;
    const rpm = v.rpm, thr = v.throttle;
    this.engSrc.playbackRate.setTargetAtTime(rpm / 1000, t, 0.03);
    this.engLP.frequency.setTargetAtTime(300 + thr * 1800 + rpm * 0.25, t, k);
    this.engGain.gain.setTargetAtTime(0.16 + thr * 0.28 + rpm / 6000 * 0.12, t, k);
    this.drone.frequency.setTargetAtTime((rpm / 60) * 2 * 0.5, t, 0.03);
    this.droneLP.frequency.setTargetAtTime(150 + thr * 500, t, k);
    this.droneG.gain.setTargetAtTime(0.03 + thr * 0.05, t, k);
    this.intakeBP.frequency.setTargetAtTime(500 + rpm * 0.35, t, k);
    this.intakeG.gain.setTargetAtTime(thr * (rpm / 6000) * 0.12, t, k);
    const sp = Math.abs(v.vx);
    this.windBP.frequency.setTargetAtTime(300 + sp * 30, t, k);
    this.windG.gain.setTargetAtTime(Math.min(0.23, sp * sp * 0.00011) * (open ? 1.4 : 0.45), t, 0.1);
    const tar = 1 - v.offroad, roll = clamp(sp / 8, 0, 1), near = cockpit ? 1.25 : 1;
    this.roadLP.frequency.setTargetAtTime(150 + sp * 11, t, 0.1);
    this.roadG.gain.setTargetAtTime(Math.min(0.24, sp * 0.0075) * tar * near, t, 0.1);
    const work = smooth(0.42, 0.95, v.load) * roll * tar;
    this.scrubBP.frequency.setTargetAtTime(300 + sp * 7 + work * 160, t, 0.08);
    this.scrubG.gain.setTargetAtTime(work * 0.2 * near, t, 0.06);
    // the note rises to the limit, then sags and roughens once the tyre lets go
    const slide = clamp((v.slip - 0.13) * 4, 0, 1), sq = Math.max(0.5 * smooth(0.78, 1, v.load), slide) * roll * tar;
    this.squealG.gain.setTargetAtTime(sq * 0.14, t, 0.05);
    this.squealBP.frequency.setTargetAtTime(860 + sp * 7 + 170 * smooth(0.75, 1, v.load) - 240 * slide, t, 0.07);
    if (v.shiftT > (this._shift || 0) + 0.05 && sp > 1) this.knock();
    this._shift = v.shiftT;
    this.gravelG.gain.setTargetAtTime(v.offroad * clamp(sp / 15, 0, 1) * 0.25, t, 0.1);
    this.engBus.gain.setTargetAtTime(v.damage?.disabled ? 0 : this.engineVolume * (cockpit ? 0.92 : 0.78), t, 0.2);
    this.cicadaG.gain.setTargetAtTime(day * 0.02 * (open ? 1 : 0.4), t, 0.5);
    if (v.bump > 0.45 && !this._bumped) { this._bumped = true; this.thud(v.lastHit || 0.5); }
    if (v.bump < 0.1) this._bumped = false;
  }
  // the lever going home: a small dull knock through the floor
  knock() {
    const C = this.ctx, t = C.currentTime, o = C.createOscillator(), g = C.createGain();
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.06);
    g.gain.setValueAtTime(0.16, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    o.connect(g).connect(this.engBus); o.start(t); o.stop(t + 0.1);
  }
  // Bodywork meeting something hard: a low thump, a burst of torn noise,
  // ringing steel panels and, on the big ones, glass and trim falling.
  crunch(sev) {
    if (!this.ctx) return;
    const C = this.ctx, t = C.currentTime, out = C.createGain();
    out.gain.value = 0.35 + 0.65 * sev; out.connect(this.master);
    if (!this.noiseBuf) this.noiseBuf = this.makeNoise(1.5);
    const n = C.createBufferSource(); n.buffer = this.noiseBuf; n.playbackRate.value = 0.7 + Math.random() * 0.4;
    const bp = C.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900 + sev * 900; bp.Q.value = 0.8;
    const ng = C.createGain(); ng.gain.setValueAtTime(0.9, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.12 + sev * 0.35);
    n.connect(bp).connect(ng).connect(out); n.start(t, Math.random()); n.stop(t + 0.6);
    // the panels ring at a few inharmonic modes
    for (const f of [212, 347, 589, 911, 1433]) {
      const o = C.createOscillator(); o.type = 'triangle'; o.frequency.value = f * (0.92 + Math.random() * 0.16);
      const g = C.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.06 * (0.4 + sev), t + 0.005); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.25 + sev * 0.5 * Math.random());
      o.connect(g).connect(out); o.start(t); o.stop(t + 0.9);
    }
    // the thump through the chassis
    const o = C.createOscillator(); o.frequency.setValueAtTime(95, t); o.frequency.exponentialRampToValueAtTime(34, t + 0.25);
    const g = C.createGain(); g.gain.setValueAtTime(0.9 * (0.3 + sev), t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g).connect(out); o.start(t); o.stop(t + 0.4);
    // glass and chrome bits tinkling down
    if (sev > 0.55) for (let i = 0; i < 6 + sev * 10; i++) {
      const tt = t + 0.05 + Math.random() * 0.6, p = C.createOscillator(); p.type = 'sine'; p.frequency.value = 2600 + Math.random() * 4800;
      const pg = C.createGain(); pg.gain.setValueAtTime(0.0001, tt); pg.gain.linearRampToValueAtTime(0.03 + Math.random() * 0.03, tt + 0.002); pg.gain.exponentialRampToValueAtTime(0.0001, tt + 0.05 + Math.random() * 0.12);
      p.connect(pg).connect(out); p.start(tt); p.stop(tt + 0.2);
    }
    this._crunchT = t;
  }
  // metal dragging along stone: a rasping band of noise while the scrape lasts
  scrape(amt) {
    if (!this.ctx) return;
    const C = this.ctx, t = C.currentTime;
    if (!this.scrapeG) {
      if (!this.noiseBuf) this.noiseBuf = this.makeNoise(1.5);
      const n = C.createBufferSource(); n.buffer = this.noiseBuf; n.loop = true;
      const bp = C.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 2.5;
      this.scrapeG = C.createGain(); this.scrapeG.gain.value = 0;
      n.connect(bp).connect(this.scrapeG).connect(this.master); n.start();
      this.scrapeBP = bp;
    }
    this.scrapeG.gain.cancelScheduledValues(t);
    this.scrapeG.gain.setTargetAtTime(Math.min(0.5, 0.15 + amt * 2), t, 0.02);
    this.scrapeG.gain.setTargetAtTime(0, t + 0.12, 0.08);
    this.scrapeBP.frequency.setTargetAtTime(1800 + Math.random() * 1600, t, 0.05);
  }
  thud(a) {
    if (this.ctx && this._crunchT && this.ctx.currentTime - this._crunchT < 0.3) return; // the crunch already covers it
    const C = this.ctx, t = C.currentTime;
    const o = C.createOscillator(); o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.2);
    const g = C.createGain(); g.gain.setValueAtTime(0.6 * a, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.engBus); o.start(t); o.stop(t + 0.35);
    const noise = C.createBufferSource();
    const buffer = C.createBuffer(1,Math.ceil(C.sampleRate*0.52),C.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i=0; i<data.length; i++) {
      const sec = i/C.sampleRate;
      data[i] = (Math.random()*2-1)*Math.exp(-sec*10)*(0.48+0.32*Math.cos(sec*71));
    }
    noise.buffer = buffer;
    const filter = C.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 900+a*3800;
    const gain = C.createGain(); gain.gain.value = this.engineVolume*a;
    noise.connect(filter).connect(gain).connect(this.master);
    noise.start(t);
  }
}
