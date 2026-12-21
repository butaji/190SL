// Procedural soundtrack: an original "jazz manouche" / bal-musette band
// played live by Web Audio, plus a synthesized M121 four-cylinder engine.
import { rng, clamp, lerp } from './util.js';

const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const QUAL = {
  'maj7': [0, 4, 7, 11], 'm7b5': [0, 3, 6, 10], 'm6': [0, 3, 7, 9], 'm7': [0, 3, 7, 10], 'dim': [0, 3, 6, 9],
  '7b9': [0, 4, 7, 10, 13], '69': [0, 4, 7, 9, 14], '6': [0, 4, 7, 9], '7': [0, 4, 7, 10], '9': [0, 4, 7, 10, 14], 'm': [0, 3, 7], '': [0, 4, 7],
};
function chord(sym) {
  const m = /^([A-G])([b#]?)(.*)$/.exec(sym);
  let root = NOTE[m[1]] + (m[2] === 'b' ? -1 : m[2] === '#' ? 1 : 0);
  const q = Object.keys(QUAL).find((k) => k === m[3]) ?? '';
  const iv = QUAL[q];
  const minor = q.startsWith('m') && q !== 'maj7';
  // scale for melodies
  let scale;
  if (q === '7' || q === '9' || q === '7b9') scale = q === '7b9' ? [0, 1, 4, 5, 7, 8, 10] : [0, 2, 4, 5, 7, 9, 10];
  else if (q === 'm7b5') scale = [0, 1, 3, 5, 6, 8, 10];
  else if (q === 'dim') scale = [0, 2, 3, 5, 6, 8, 9, 11];
  else if (minor) scale = q === 'm6' ? [0, 2, 3, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10];
  else scale = [0, 2, 4, 5, 7, 9, 11];
  return { root: (root + 12) % 12, iv, scale, sym };
}

export const TRACKS = [
  {
    title: 'Corniche Swing', style: 'Swing manouche', bpm: 196, meter: 4, lead: 'violin', key: 57,
    form: ['Am6', 'Am6', 'Dm6', 'Dm6', 'E7', 'E7', 'Am6', 'E7', 'Am6', 'Am6', 'Dm6', 'Dm6', 'Bm7b5', 'E7', 'Am6', 'Am6',
      'Dm6', 'Dm6', 'Am6', 'Am6', 'B7', 'B7', 'E7', 'E7b9', 'Am6', 'Am6', 'Dm6', 'Dm6', 'Bm7b5', 'E7', 'Am6', 'Am6'],
  },
  {
    title: 'Valse des Lavandes', style: 'Valse musette', bpm: 168, meter: 3, lead: 'accordion', key: 62,
    form: ['Dm', 'Dm', 'A7', 'A7', 'A7', 'A7', 'Dm', 'Dm', 'D7', 'D7', 'Gm', 'Gm', 'Dm', 'A7', 'Dm', 'Dm',
      'F', 'F', 'C7', 'C7', 'C7', 'C7', 'F', 'F', 'F7', 'F7', 'Bb', 'Bb', 'F', 'C7', 'F', 'A7'],
  },
  {
    title: 'Soleil de Saint-Amour', style: 'Swing', bpm: 160, meter: 4, lead: 'clarinet', key: 67,
    form: ['Gmaj7', 'E7', 'Am7', 'D7', 'Bm7', 'E7', 'Am7', 'D7', 'Gmaj7', 'G7', 'Cmaj7', 'Cm6', 'Bm7', 'E7', 'Am7 D7', 'G6'],
  },
  {
    title: 'Bohème', style: 'Swing manouche', bpm: 212, meter: 4, lead: 'guitar', key: 62,
    form: ['Dm6', 'Dm6', 'Gm6', 'Gm6', 'A7', 'A7', 'Dm6', 'A7', 'Dm6', 'Dm6', 'Gm6', 'Gm6', 'Em7b5 A7', 'Dm6', 'Em7b5 A7', 'Dm6'],
  },
  {
    title: 'Nuit à Cap Soleil', style: 'Ballade', bpm: 82, meter: 4, lead: 'violin', key: 65, ballad: true,
    form: ['Fmaj7', 'Dm7', 'Gm7', 'C7', 'Am7', 'D7', 'Gm7', 'C7', 'Fmaj7', 'F7', 'Bbmaj7', 'Bbm6', 'Am7', 'D7', 'Gm7 C7', 'F6'],
  },
];

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

export class Audio {
  constructor() {
    this.ctx = null;
    this.musicOn = true;
    this.trackIdx = 0;
    this.onTrack = () => {};
  }

  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const C = (this.ctx = new (window.AudioContext || window.webkitAudioContext)());
    this.master = C.createGain(); this.master.gain.value = 0.9;
    const comp = C.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 3;
    this.master.connect(comp).connect(C.destination);
    this.music = C.createGain(); this.music.gain.value = 0.55;
    this.radioFilter = C.createBiquadFilter(); this.radioFilter.type = 'highshelf'; this.radioFilter.frequency.value = 5000; this.radioFilter.gain.value = -6;
    this.music.connect(this.radioFilter).connect(this.master);
    this.verb = C.createConvolver(); this.verb.buffer = this.impulse(2.2);
    this.verbSend = C.createGain(); this.verbSend.gain.value = 0.28;
    this.verbSend.connect(this.verb).connect(this.music);
    this.noiseBuf = this.makeNoise(2);
    this.ks = new Map();
    this.buildEngine();
    this.nextTime = C.currentTime + 0.2;
    this.playTrack(this.trackIdx);
    setInterval(() => this.schedule(), 25);
  }

  impulse(sec) {
    const C = this.ctx, len = Math.floor(C.sampleRate * sec), b = C.createBuffer(2, len, C.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
    return b;
  }
  makeNoise(sec) {
    const C = this.ctx, b = C.createBuffer(1, C.sampleRate * sec, C.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return b;
  }
  // Karplus–Strong plucked string, cached per note
  pluckBuf(midi, bright = 0.5, dur = 1.6) {
    const key = midi + ':' + bright;
    if (this.ks.has(key)) return this.ks.get(key);
    const C = this.ctx, sr = C.sampleRate, f = mtof(midi);
    const N = Math.max(2, Math.round(sr / f));
    const len = Math.floor(sr * dur), b = C.createBuffer(1, len, sr), d = b.getChannelData(0);
    const buf = new Float32Array(N);
    let last = 0;
    for (let i = 0; i < N; i++) { const n = Math.random() * 2 - 1; last = last + bright * (n - last); buf[i] = last; }
    const decay = 0.996 - (f > 400 ? 0.002 : 0);
    let p = 0, prev = buf[0];
    for (let i = 0; i < len; i++) {
      const cur = buf[p];
      const nxt = 0.5 * (cur + prev) * decay;
      prev = cur; buf[p] = nxt; d[i] = cur;
      p = (p + 1) % N;
    }
    this.ks.set(key, b);
    return b;
  }

  playTrack(i) {
    this.trackIdx = (i + TRACKS.length) % TRACKS.length;
    const t = TRACKS[this.trackIdx];
    this.track = t;
    this.bar = 0; this.beat = 0; this.chorus = 0;
    this.bars = t.form.flatMap((b) => { const parts = b.split(' '); return [parts.map(chord)]; });
    this.rand = rng(this.trackIdx * 977 + 3);
    this.head = this.composeChorus(rng(this.trackIdx * 131 + 7), true);
    this.solo = this.composeChorus(this.rand, false);
    this.onTrack(t);
  }
  next() { this.playTrack(this.trackIdx + 1); if (this.ctx) this.nextTime = this.ctx.currentTime + 0.3; }
  setMusic(on) { this.musicOn = on; if (this.music) this.music.gain.setTargetAtTime(on ? 0.55 : 0, this.ctx.currentTime, 0.3); }

  // compose a melody for one pass of the form: list of {bar, beat, dur, midi}
  composeChorus(r, isHead) {
    const t = this.track, beats = t.meter;
    const notes = [];
    let cur = t.key + 16;
    const lo = t.key + 7, hi = t.key + 27;
    const rhythms4 = isHead
      ? [[[0, 1], [1, 1], [2, 2]], [[0, 0.67], [0.67, 0.33], [1, 1], [2, 1], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 2]], [[0, 3]], [[0.67, 0.33], [1, 0.67], [1.67, 0.33], [2, 2]]]
      : [[[0, 0.67], [0.67, 0.33], [1, 0.67], [1.67, 0.33], [2, 0.67], [2.67, 0.33], [3, 1]], [[0, 0.33], [0.33, 0.33], [0.67, 0.33], [1, 1], [2.67, 0.33], [3, 1]], [[0, 1], [1, 0.67], [1.67, 0.33], [2, 0.67], [2.67, 0.33], [3, 0.67], [3.67, 0.33]], [[0.67, 0.33], [1, 0.67], [1.67, 0.33], [2, 2]], [[0, 2], [2.67, 0.33], [3, 1]]];
    const rhythms3 = isHead
      ? [[[0, 1], [1, 1], [2, 1]], [[0, 2], [2, 1]], [[0, 3]], [[0, 1.5], [1.5, 0.5], [2, 1]]]
      : [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5], [2, 1]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 1]], [[0, 2], [2, 0.5], [2.5, 0.5]]];
    const lib = beats === 3 ? rhythms3 : rhythms4;
    const pickNear = (target, pcs) => {
      let best = target, bd = 99;
      for (let m = target - 7; m <= target + 7; m++) if (pcs.includes(((m % 12) + 12) % 12)) { const d = Math.abs(m - target) + (m < lo || m > hi ? 20 : 0); if (d < bd) { bd = d; best = m; } }
      return best;
    };
    // a two-bar motif reused (transposed to chord) in the head
    const motifs = [lib[Math.floor(r() * lib.length)], lib[Math.floor(r() * lib.length)]];
    const contour = [r() < 0.5 ? 1 : -1, r() < 0.5 ? 1 : -1];
    this.bars.forEach((parts, bi) => {
      const phraseEnd = bi % 4 === 3, rest = !isHead && r() < 0.12;
      if (rest && !phraseEnd) return;
      let rh = isHead ? motifs[bi % 2] : lib[Math.floor(r() * lib.length)];
      if (phraseEnd) rh = beats === 3 ? [[0, 2.5]] : r() < 0.5 ? [[0, 3]] : [[0, 1], [1, 2.5]];
      let dir = isHead ? contour[(bi >> 1) % 2] : r() < 0.5 ? 1 : -1;
      rh.forEach(([b, d], k) => {
        const part = parts[Math.min(parts.length - 1, Math.floor((b / beats) * parts.length))];
        const pcs = part.iv.map((i) => (part.root + i) % 12);
        const scale = part.scale.map((i) => (part.root + i) % 12);
        const strong = Math.abs(b - Math.round(b)) < 0.01 && (Math.round(b) % 2 === 0 || d >= 1);
        let target = cur + dir * (strong ? 2 + Math.floor(r() * 3) : 1 + Math.floor(r() * 2));
        if (cur > hi - 3) dir = -1; if (cur < lo + 3) dir = 1;
        let m = pickNear(target, strong || k === rh.length - 1 ? pcs : scale);
        if (!strong && r() < 0.15) m = m + (dir > 0 ? -1 : 1); // chromatic approach
        if (r() < 0.25) dir = -dir;
        cur = m;
        notes.push({ bar: bi, beat: b, dur: d, midi: m, vel: strong ? 1 : 0.8 });
      });
    });
    return notes;
  }

  schedule() {
    const C = this.ctx;
    if (!C || C.state !== 'running') return;
    const t = this.track, spb = 60 / t.bpm;
    while (this.nextTime < C.currentTime + 0.15) {
      if (this.musicOn) this.playBeat(this.nextTime, spb);
      this.nextTime += spb;
      this.beat++;
      if (this.beat >= t.meter) {
        this.beat = 0; this.bar++;
        if (this.bar >= this.bars.length) {
          this.bar = 0; this.chorus++;
          if (this.chorus % 2 === 1) this.solo = this.composeChorus(this.rand, false);
          if (this.chorus >= (t.ballad ? 2 : 4)) { this.playTrack(this.trackIdx + 1); return; }
        }
      }
    }
  }

  playBeat(time, spb) {
    const t = this.track, beat = this.beat, bar = this.bar;
    const parts = this.bars[bar];
    const part = parts[Math.min(parts.length - 1, Math.floor((beat / t.meter) * parts.length))];
    const swing = (x) => x; // rhythms already written with triplet swing
    // rhythm guitar
    if (t.meter === 4) {
      if (t.ballad) { if (beat % 2 === 1) this.strum(time, part, 0.18, 0.35); }
      else this.strum(time, part, beat % 2 === 0 ? 0.09 : 0.06, beat % 2 === 0 ? 0.5 : 0.75, beat % 2 === 1);
    } else {
      if (beat > 0) this.strum(time, part, 0.08, 0.55, true);
    }
    // bass
    const root = 33 + part.root + (part.root > 7 ? -12 : 0) + 12;
    if (t.meter === 3) { if (beat === 0) this.bass(time, root, spb * 2.6); }
    else if (t.ballad || beat % 2 === 0) {
      let n = root;
      if (beat === 2) n = root + (this.rand() < 0.5 ? 7 : -5);
      if (!t.ballad && beat === 2 && this.rand() < 0.3) n = root + 4 - 1 + (part.iv[1] === 3 ? 0 : 1);
      this.bass(time, n, spb * (t.ballad ? 0.95 : 1.7));
    }
    // brushes
    this.brush(time, beat, spb);
    // lead
    const mel = this.chorus % 2 === 0 ? this.head : this.solo;
    for (const n of mel) {
      if (n.bar !== bar || n.beat < beat || n.beat >= beat + 1) continue;
      const nt = time + (n.beat - beat) * spb;
      this.lead(nt, n.midi, n.dur * spb, n.vel);
    }
  }

  voicing(part) {
    const notes = part.iv.slice(0, 4).map((i) => part.root + i);
    return notes.map((n) => { let m = 52 + ((n - 52) % 12 + 12) % 12; return m; }).sort((a, b) => a - b);
  }
  strum(time, part, len, vel, up) {
    const C = this.ctx;
    const v = this.voicing(part);
    const order = up ? v.slice().reverse() : v;
    const out = C.createGain(); out.gain.value = vel * 0.085;
    const body = C.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 1800; body.gain.value = 5; body.Q.value = 0.8;
    const lp = C.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200;
    out.connect(body).connect(lp).connect(this.music); lp.connect(this.verbSend);
    order.forEach((m, i) => {
      const s = C.createBufferSource(); s.buffer = this.pluckBuf(m, 0.75);
      const g = C.createGain();
      const st = time + i * 0.011;
      g.gain.setValueAtTime(1, st);
      g.gain.setTargetAtTime(0, st + len, 0.02);
      s.connect(g).connect(out);
      s.start(st); s.stop(st + len + 0.2);
    });
  }
  bass(time, midi, len) {
    const C = this.ctx;
    const s = C.createBufferSource(); s.buffer = this.pluckBuf(midi, 0.25, 2.2);
    const lp = C.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
    const g = C.createGain(); g.gain.setValueAtTime(0.32, time); g.gain.setTargetAtTime(0, time + len * 0.85, 0.05);
    const sub = C.createOscillator(); sub.type = 'sine'; sub.frequency.value = mtof(midi);
    const sg = C.createGain(); sg.gain.setValueAtTime(0.0, time); sg.gain.linearRampToValueAtTime(0.14, time + 0.01); sg.gain.setTargetAtTime(0, time + 0.04, len * 0.25);
    s.connect(lp).connect(g).connect(this.music);
    sub.connect(sg).connect(this.music);
    s.start(time); s.stop(time + len + 0.3); sub.start(time); sub.stop(time + len + 0.3);
  }
  brush(time, beat, spb) {
    const C = this.ctx, t = this.track;
    const s = C.createBufferSource(); s.buffer = this.noiseBuf;
    const bp = C.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 5200; bp.Q.value = 0.6;
    const g = C.createGain(); g.gain.value = 0;
    const accent = t.meter === 4 ? beat % 2 === 1 : beat === 0;
    const peak = (accent ? 0.06 : 0.025) * (t.ballad ? 0.8 : 1);
    if (t.ballad || !accent) { g.gain.setValueAtTime(0, time); g.gain.linearRampToValueAtTime(peak, time + spb * 0.5); g.gain.linearRampToValueAtTime(0, time + spb * 0.95); }
    else { g.gain.setValueAtTime(peak, time); g.gain.setTargetAtTime(0, time + 0.01, 0.05); }
    s.connect(bp).connect(g).connect(this.music);
    s.start(time, Math.random()); s.stop(time + spb);
    if (!t.ballad && t.meter === 4 && beat % 2 === 1) { // swung skip note
      const s2 = C.createBufferSource(); s2.buffer = this.noiseBuf;
      const bp2 = C.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 5600; bp2.Q.value = 0.7;
      const g2 = C.createGain(); const t2 = time + spb * 0.67;
      g2.gain.value = 0; g2.gain.setValueAtTime(0.03, t2); g2.gain.setTargetAtTime(0, t2 + 0.01, 0.03);
      s2.connect(bp2).connect(g2).connect(this.music); s2.start(t2, Math.random()); s2.stop(t2 + 0.2);
    }
  }
  lead(time, midi, dur, vel) {
    const C = this.ctx, kind = this.track.lead, f = mtof(midi);
    const out = C.createGain();
    const end = time + Math.max(0.08, dur * 0.95);
    out.connect(this.music); out.connect(this.verbSend);
    if (kind === 'guitar') {
      const s = C.createBufferSource(); s.buffer = this.pluckBuf(midi + 12, 0.9);
      const g = C.createGain(); g.gain.setValueAtTime(0.7 * vel, time); g.gain.setTargetAtTime(0, end, 0.04);
      const pk = C.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 2500; pk.gain.value = 6;
      s.connect(pk).connect(g).connect(out); s.start(time); s.stop(end + 0.3);
      return;
    }
    const env = C.createGain(); env.gain.value = 0;
    const lp = C.createBiquadFilter(); lp.type = 'lowpass';
    const vib = C.createOscillator(); vib.frequency.value = kind === 'violin' ? 5.6 : 5;
    const vg = C.createGain(); vg.gain.value = 0;
    vib.connect(vg);
    const oscs = [];
    const mk = (type, det, gain) => { const o = C.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = det; vg.connect(o.detune); const g = C.createGain(); g.gain.value = gain; o.connect(g).connect(lp); oscs.push(o); };
    let att = 0.03, rel = 0.06, peak = 0.12;
    if (kind === 'violin') {
      mk('sawtooth', 0, 1); mk('sawtooth', 4, 0.4);
      lp.frequency.value = 3200; lp.Q.value = 2;
      const f1 = C.createBiquadFilter(); f1.type = 'peaking'; f1.frequency.value = 2800; f1.gain.value = 7; f1.Q.value = 1.5;
      lp.disconnect(); lp.connect(f1).connect(env);
      att = 0.07; rel = 0.12; peak = 0.2;
      vg.gain.setValueAtTime(0, time); vg.gain.linearRampToValueAtTime(18, time + Math.min(0.35, dur * 0.6));
    } else if (kind === 'accordion') {
      mk('sawtooth', 0, 0.6); mk('sawtooth', 14, 0.5); mk('sawtooth', -12, 0.5); mk('square', 1200, 0.12);
      lp.frequency.value = 2400; att = 0.025; rel = 0.05; peak = 0.15;
      vg.gain.value = 3;
      lp.connect(env);
    } else { // clarinet
      mk('square', 0, 0.8); mk('triangle', 0, 0.5);
      lp.frequency.value = 1900; att = 0.04; rel = 0.08; peak = 0.1;
      vg.gain.setValueAtTime(0, time); vg.gain.linearRampToValueAtTime(9, time + Math.min(0.4, dur * 0.7));
      lp.connect(env);
    }
    env.connect(out);
    env.gain.setValueAtTime(0, time);
    env.gain.linearRampToValueAtTime(peak * vel, time + att);
    env.gain.setTargetAtTime(peak * vel * 0.8, time + att, 0.15);
    env.gain.setTargetAtTime(0, end, rel / 3);
    for (const o of oscs) { o.start(time); o.stop(end + rel * 3); }
    vib.start(time); vib.stop(end + rel * 3);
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
    this.windG.gain.setTargetAtTime(Math.min(0.5, sp * sp * 0.00022) * (open ? 1.4 : 0.45), t, 0.1);
    const sq = clamp((v.slip - 0.08) * 4, 0, 1) * clamp(sp / 8, 0, 1) * (1 - v.offroad);
    this.squealG.gain.setTargetAtTime(sq * 0.12, t, 0.05);
    this.squealBP.frequency.setTargetAtTime(900 + sp * 8, t, 0.1);
    this.gravelG.gain.setTargetAtTime(v.offroad * clamp(sp / 15, 0, 1) * 0.25, t, 0.1);
    this.engBus.gain.setTargetAtTime(cockpit ? 1.1 : 0.85, t, 0.2);
    this.cicadaG.gain.setTargetAtTime(day * 0.02 * (open ? 1 : 0.4), t, 0.5);
    if (v.bump > 0.45 && !this._bumped) { this._bumped = true; this.thud(v.lastHit || 0.5); }
    if (v.bump < 0.1) this._bumped = false;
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
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.35);
  }
}
