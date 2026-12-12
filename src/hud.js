// Instrument-style HUD: engraved bezel dials with a lever needle, a header
// plaque and a round moving map. Materials follow the 190 SL cabin: ivory
// hubs like the steering wheel, chrome, and the chosen leather as accent.
import { clamp, lerp } from './util.js';

const TAU = Math.PI * 2;
const FONT = '"Barlow Condensed", "Roboto Condensed", "Arial Narrow", sans-serif';
const DAYS = ['DIMANCHE', 'LUNDI', 'MARDI', 'MERCREDI', 'JEUDI', 'VENDREDI', 'SAMEDI'];

export const theme = { leather: '#8e1c1c', paint: '#0a0b0d', ivory: '#ece3c8' };
export function setTheme(t) { Object.assign(theme, t); for (const d of dials) d.cache = null; }
const dials = [];

const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const mix = (hex, to, t) => {
  const a = parseInt(hex.slice(1), 16), b = parseInt(to.slice(1), 16);
  const c = (s) => Math.round(lerp((a >> s) & 255, (b >> s) & 255, t));
  return `rgb(${c(16)},${c(8)},${c(0)})`;
};

// ---------------------------------------------------------------- dial base
export class Dial {
  constructor(canvas, opts) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.o = opts; this.cache = null;
    dials.push(this);
  }
  fit() {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = this.c.clientWidth;
    if (!w) return false;
    const px = Math.round(w * dpr);
    if (this.c.width !== px) { this.c.width = this.c.height = px; this.cache = null; }
    this.S = px; this.R = px / 2;
    return true;
  }
  ang(v) { const o = this.o; return o.a0 + ((v - o.min) / (o.max - o.min)) * o.sweep; } // radians, 0 = up, clockwise
  // static layers: paper rim, engraved bezel with labels, face
  base() {
    if (this.cache) return this.cache;
    const S = this.S, R = this.R, cv = document.createElement('canvas'); cv.width = cv.height = S;
    const x = cv.getContext('2d'), o = this.o;
    x.translate(R, R);
    // paper rim with a soft drop shadow
    x.save(); x.shadowColor = 'rgba(40,35,25,0.45)'; x.shadowBlur = R * 0.08; x.shadowOffsetY = R * 0.03;
    x.fillStyle = '#efe9da'; x.beginPath(); x.arc(0, 0, R * 0.985, 0, TAU); x.fill(); x.restore();
    x.strokeStyle = 'rgba(150,135,105,0.55)'; x.lineWidth = R * 0.012; x.beginPath(); x.arc(0, 0, R * 0.975, 0, TAU); x.stroke();
    // bezel
    const b0 = R * 0.80, b1 = R * 0.95;
    const g = x.createLinearGradient(0, -R, 0, R); g.addColorStop(0, '#6b6b6a'); g.addColorStop(0.5, '#4b4b4a'); g.addColorStop(1, '#3a3a39');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, b1, 0, TAU); x.arc(0, 0, b0, 0, TAU, true); x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.35)'; x.lineWidth = R * 0.008;
    x.beginPath(); x.arc(0, 0, b1 - R * 0.006, Math.PI * 1.1, Math.PI * 1.9); x.stroke();
    x.strokeStyle = '#2c2c2b'; x.lineWidth = R * 0.01; x.beginPath(); x.arc(0, 0, b1, 0, TAU); x.stroke();
    // ticks + labels
    x.fillStyle = '#efefeb'; x.strokeStyle = 'rgba(240,240,235,0.85)';
    x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = `500 ${Math.round(R * o.labelSize)}px ${FONT}`;
    for (let v = o.min; v <= o.max + 1e-6; v += o.minor) {
      const a = this.ang(v), major = Math.abs((v - o.min) / o.major - Math.round((v - o.min) / o.major)) < 1e-6;
      if (o.full && v >= o.max - 1e-6) continue;
      x.save(); x.rotate(a);
      x.lineWidth = major ? R * 0.012 : R * 0.007;
      x.beginPath(); x.moveTo(0, -b1 + R * 0.01); x.lineTo(0, -b1 + R * (major ? 0.05 : 0.03)); x.stroke();
      if (major) {
        x.fillText(o.label(v), 0, -(b0 + b1) / 2 + R * 0.012);
        x.lineWidth = R * 0.006; x.beginPath(); x.moveTo(0, -b0); x.lineTo(0, -b0 - R * 0.025); x.stroke();
      }
      x.restore();
    }
    // face: pale with fine concentric rings and hairlines
    const f0 = R * 0.735;
    const fg = x.createRadialGradient(0, -R * 0.2, R * 0.1, 0, 0, f0);
    fg.addColorStop(0, '#f7f6f0'); fg.addColorStop(1, '#e6e4da');
    x.fillStyle = fg; x.beginPath(); x.arc(0, 0, f0, 0, TAU); x.fill();
    x.strokeStyle = 'rgba(60,70,70,0.06)'; x.lineWidth = Math.max(1, R * 0.004);
    for (let r = R * 0.3; r < f0; r += R * 0.028) { x.beginPath(); x.arc(0, 0, r, 0, TAU); x.stroke(); }
    // ring between face and bezel (chrome lip)
    const cg = x.createLinearGradient(0, -R, 0, R); cg.addColorStop(0, '#ffffff'); cg.addColorStop(0.5, '#b9b9b4'); cg.addColorStop(1, '#f4f4f0');
    x.strokeStyle = cg; x.lineWidth = R * 0.016; x.beginPath(); x.arc(0, 0, b0, 0, TAU); x.stroke();
    this.cache = cv;
    return cv;
  }
  // value arc in the accent ring (between face and bezel)
  arc(a0, a1, style, w = 0.055) {
    const x = this.x, R = this.R;
    x.strokeStyle = style; x.lineWidth = R * w; x.lineCap = 'butt';
    x.beginPath(); x.arc(0, 0, R * 0.765, a0 - Math.PI / 2, a1 - Math.PI / 2); x.stroke();
  }
  blob(scale, col, phase, lobes = 9) {
    const x = this.x, R = this.R, r0 = R * 0.34 * scale;
    x.save();
    x.strokeStyle = rgba('#4b6f86', 0.16); x.lineWidth = Math.max(1, R * 0.004);
    for (let i = 0; i < 96; i++) { const a = (i / 96) * TAU; const r1 = r0 * (0.75 + 0.5 * ((i * 37) % 11) / 11); x.beginPath(); x.moveTo(Math.cos(a) * R * 0.2, Math.sin(a) * R * 0.2); x.lineTo(Math.cos(a) * r1 * 1.2, Math.sin(a) * r1 * 1.2); x.stroke(); }
    x.fillStyle = col; x.beginPath();
    for (let i = 0; i <= 120; i++) {
      const a = (i / 120) * TAU, r = r0 * (1 + 0.09 * Math.sin(lobes * a + phase));
      if (i) x.lineTo(Math.cos(a) * r, Math.sin(a) * r); else x.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    x.fill(); x.restore();
  }
  lever(a) {
    const x = this.x, R = this.R, kr = R * 0.87;
    const kx = Math.sin(a) * kr, ky = -Math.cos(a) * kr;
    x.save();
    x.shadowColor = 'rgba(0,0,0,0.35)'; x.shadowBlur = R * 0.04; x.shadowOffsetY = R * 0.015;
    x.strokeStyle = '#595958'; x.lineWidth = R * 0.04; x.lineCap = 'round';
    x.beginPath(); x.moveTo(0, 0); x.lineTo(kx, ky); x.stroke();
    // knob
    const kg = x.createRadialGradient(kx - R * 0.03, ky - R * 0.04, R * 0.01, kx, ky, R * 0.12);
    kg.addColorStop(0, '#7a7a79'); kg.addColorStop(1, '#3f3f3e');
    x.fillStyle = kg; x.beginPath(); x.arc(kx, ky, R * 0.115, 0, TAU); x.fill();
    x.restore();
    x.strokeStyle = '#2e2e2d'; x.lineWidth = R * 0.012; x.beginPath(); x.arc(kx, ky, R * 0.115, 0, TAU); x.stroke();
    x.save(); x.translate(kx, ky); x.rotate(a + Math.PI / 4);
    x.strokeStyle = 'rgba(25,25,25,0.7)'; x.lineWidth = R * 0.01;
    for (const d of [-0.03, 0, 0.03]) { x.beginPath(); x.moveTo(-R * 0.045, d * R); x.lineTo(R * 0.045, d * R); x.stroke(); }
    x.restore();
  }
  hub(top, big, small, k = 0.3) {
    const x = this.x, R = this.R, hr = R * k;
    x.save(); x.shadowColor = 'rgba(0,0,0,0.4)'; x.shadowBlur = R * 0.07; x.shadowOffsetY = R * 0.025;
    x.fillStyle = '#4a4a49'; x.beginPath(); x.arc(0, 0, hr, 0, TAU); x.fill(); x.restore();
    const g = x.createLinearGradient(0, -hr, 0, hr); g.addColorStop(0, '#fbf8ef'); g.addColorStop(1, theme.ivory);
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, hr * 0.9, 0, TAU); x.fill();
    x.strokeStyle = 'rgba(255,255,255,0.9)'; x.lineWidth = R * 0.006; x.beginPath(); x.arc(0, 0, hr * 0.86, Math.PI * 1.15, Math.PI * 1.85); x.stroke();
    x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = '#6a6862';
    x.font = `500 ${Math.round(hr * 0.27)}px ${FONT}`; x.fillText(top, 0, -hr * 0.45);
    x.fillStyle = '#555450'; x.font = `300 ${Math.round(hr * 0.7)}px ${FONT}`; x.fillText(big, 0, hr * 0.12);
    if (small) { x.fillStyle = '#8a877e'; x.font = `500 ${Math.round(hr * 0.22)}px ${FONT}`; x.fillText(small, 0, hr * 0.6); }
  }
  begin() {
    if (!this.fit()) return false;
    const x = this.x;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, this.S, this.S);
    x.drawImage(this.base(), 0, 0);
    x.translate(this.R, this.R);
    return true;
  }
}

// ---------------------------------------------------------------- tachometer
// Like the 190 SL's own rev counter: 0-7 x1000 rpm, red from 5800.
export class Tacho extends Dial {
  constructor(c) {
    super(c, { min: 0, max: 7, a0: -Math.PI * 0.75, sweep: Math.PI * 1.5, major: 1, minor: 0.5, labelSize: 0.1, label: (v) => String(v) });
  }
  draw(v) {
    if (!this.begin()) return;
    const k = clamp(v.rpm / 1000, 0, 7.1), a = this.ang(k);
    this.arc(this.ang(0), this.ang(7), 'rgba(70,70,68,0.12)');
    this.arc(this.ang(5.8), this.ang(7), 'rgba(178,38,30,0.75)');
    const grd = this.x.createConicGradient(-Math.PI / 2 + this.ang(0), 0, 0);
    const span = Math.max(0.001, (a - this.ang(0)) / TAU);
    grd.addColorStop(0, rgba(theme.leather, 0.25)); grd.addColorStop(span, mix(theme.leather, '#ffffff', 0.12)); grd.addColorStop(Math.min(1, span + 0.001), 'rgba(0,0,0,0)');
    this.arc(this.ang(0), Math.min(a, this.ang(5.8)), grd);
    const rf = clamp(v.rpm / 6000, 0, 1.1);
    this.blob(0.55 + 0.55 * rf, rgba(theme.leather, 0.38), performance.now() * 0.002 * (0.4 + rf), 8);
    this.lever(a);
    const gear = v.gear === 0 ? 'R' : String(v.gear);
    this.hub('RAPPORT', gear, `${Math.round(v.rpm / 50) * 50} TR/MIN`, 0.34);
    // tiny engraved legend, as on the real dial
    const x = this.x, R = this.R;
    x.fillStyle = '#8a877e'; x.font = `500 ${Math.round(R * 0.065)}px ${FONT}`; x.textAlign = 'center';
    x.fillText('U/MIN × 1000', 0, R * 0.52);
  }
}

// ---------------------------------------------------------------- day dial (24 h)
export class DayDial extends Dial {
  constructor(c, sky, onSet) {
    super(c, { min: 0, max: 24, a0: 0, sweep: TAU, major: 2, minor: 1, labelSize: 0.08, full: true, label: (v) => `${v}:00` });
    this.sky = sky; this.onSet = onSet; this.drag = false;
    this.span = null;
    const pick = (e) => {
      const r = c.getBoundingClientRect();
      const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
      return { a: (Math.atan2(dx, -dy) + TAU) % TAU, d: Math.hypot(dx, dy) / (r.width / 2) };
    };
    c.addEventListener('pointerdown', (e) => { const p = pick(e); if (p.d < 0.3 || p.d > 1) return; this.drag = true; c.setPointerCapture(e.pointerId); this.set(p.a); e.preventDefault(); });
    c.addEventListener('pointermove', (e) => { if (this.drag) this.set(pick(e).a); });
    const up = () => { this.drag = false; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
  }
  set(a) { const t = (a / TAU) * 24; this.onSet(Math.round(t * 4) / 4); }
  daylight() {
    if (this.span) return this.span;
    let rise = 6, set = 20, prev = this.sky.sunDirAt(0).y;
    for (let i = 1; i <= 24 * 12; i++) {
      const t = i / 12, y = this.sky.sunDirAt(t).y;
      if (prev <= 0 && y > 0) rise = t; if (prev > 0 && y <= 0) set = t; prev = y;
    }
    return (this.span = { rise, set });
  }
  draw(day) {
    if (!this.begin()) return;
    const t = this.sky.time, { rise, set } = this.daylight();
    this.arc(0, TAU, 'rgba(40,52,78,0.55)');
    const a0 = this.ang(rise), a1 = this.ang(set);
    const g = this.x.createConicGradient(-Math.PI / 2, 0, 0);
    g.addColorStop(rise / 24, '#f0b15a'); g.addColorStop(rise / 24 + 0.03, '#6cc6ee'); g.addColorStop(set / 24 - 0.04, '#6cc6ee'); g.addColorStop(set / 24, '#e9875a');
    this.arc(a0, a1, g);
    const night = this.sky.env.night || 0;
    if (this.sky.env.elev > -2) this.blob(0.85, 'rgba(108,198,238,0.5)', t * 0.8, 9);
    else { // crescent moon
      const x = this.x, R = this.R;
      x.fillStyle = 'rgba(70,90,130,0.35)'; x.beginPath(); x.arc(0, 0, R * 0.36, 0, TAU); x.fill();
      x.fillStyle = 'rgba(230,232,222,0.9)'; x.beginPath(); x.arc(R * 0.12, -R * 0.06, R * 0.36, 0, TAU); x.fill();
    }
    this.lever(this.ang(t));
    const h = Math.floor(t), m = Math.floor((t % 1) * 60);
    this.hub(DAYS[day % 7], `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, night > 0.5 ? 'NUIT' : t < 12 ? 'MATIN' : t < 18 ? 'APRÈS-MIDI' : 'SOIR', 0.33);
  }
}

// ---------------------------------------------------------------- round map
export class RoundMap {
  constructor(canvas, world, places, half) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.world = world; this.places = places; this.half = half;
    this.img = this.render();
  }
  render() {
    const S = 640, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d'), H = this.half, w = this.world;
    const toPx = (v) => ((v + H) / (2 * H)) * S;
    const img = x.createImageData(S, S);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const wx = -H + (i / S) * 2 * H, wz = -H + (j / S) * 2 * H, h = w.heightRaw(wx, wz);
      let r, g, b;
      if (h < 0.2) { const d = clamp(-h / 25, 0, 1); r = lerp(170, 120, d); g = lerp(214, 180, d); b = lerp(226, 214, d); }
      else { const t = clamp(h / 300, 0, 1); r = lerp(240, 214, t); g = lerp(238, 214, t); b = lerp(226, 200, t); }
      const k = (j * S + i) * 4; img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    // contour hairlines
    x.strokeStyle = 'rgba(90,85,70,0.12)'; x.lineWidth = 1;
    const path = () => { x.beginPath(); w.road.forEach((p, i) => (i ? x.lineTo : x.moveTo).call(x, toPx(p.x), toPx(p.z))); x.closePath(); };
    path(); x.strokeStyle = '#4a4a49'; x.lineWidth = 6; x.stroke();
    path(); x.strokeStyle = '#f3f1ea'; x.lineWidth = 3; x.stroke();
    for (const p of this.places) { x.fillStyle = '#4a4a49'; x.beginPath(); x.arc(toPx(p.x), toPx(p.z), 5, 0, TAU); x.fill(); }
    return c;
  }
  draw(v, theme2) {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = this.c.clientWidth;
    if (!w) return;
    const px = Math.round(w * dpr);
    if (this.c.width !== px) this.c.width = this.c.height = px;
    const x = this.x, R = px / 2, H = this.half, S = this.img.width;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, px, px);
    x.save(); x.translate(R, R);
    x.beginPath(); x.arc(0, 0, R * 0.79, 0, TAU); x.clip();
    const span = 1500; // metres across
    const k = (R * 2 * 0.79) / (span / (2 * H) * S);
    x.rotate(-v.yaw + Math.PI);
    x.scale(k, k);
    x.translate(-((v.x + H) / (2 * H)) * S, -((v.z + H) / (2 * H)) * S);
    x.drawImage(this.img, 0, 0);
    x.restore();
    // labels for nearby places, upright
    x.save(); x.translate(R, R);
    x.font = `500 ${Math.round(R * 0.09)}px ${FONT}`; x.textAlign = 'center'; x.fillStyle = '#4a4a49';
    for (const p of this.places) {
      const dx = p.x - v.x, dz = p.z - v.z, a = -v.yaw + Math.PI;
      const rx = dx * Math.cos(a) - dz * Math.sin(a), rz = dx * Math.sin(a) + dz * Math.cos(a);
      const s = (R * 2 * 0.79) / span, X = rx * s, Y = rz * s;
      if (Math.hypot(X, Y) < R * 0.65) x.fillText(p.name.toUpperCase(), X, Y - R * 0.07);
    }
    // bezel with N marker
    const g = x.createLinearGradient(0, -R, 0, R); g.addColorStop(0, '#6b6b6a'); g.addColorStop(1, '#3a3a39');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, R * 0.97, 0, TAU); x.arc(0, 0, R * 0.79, 0, TAU, true); x.fill();
    x.strokeStyle = '#d9d8d1'; x.lineWidth = R * 0.016; x.beginPath(); x.arc(0, 0, R * 0.79, 0, TAU); x.stroke();
    const na = -v.yaw + Math.PI; // north is -z
    x.fillStyle = '#efefeb'; x.textBaseline = 'middle'; x.font = `600 ${Math.round(R * 0.1)}px ${FONT}`;
    for (const [lab, off] of [['N', Math.PI], ['E', -Math.PI / 2], ['S', 0], ['O', Math.PI / 2]]) {
      const a = na + off;
      x.save(); x.rotate(a); x.fillText(lab, 0, R * 0.88); x.restore();
    }
    // the car
    x.fillStyle = theme2.leather; x.strokeStyle = '#fbf8ef'; x.lineWidth = R * 0.02;
    x.beginPath(); x.moveTo(0, -R * 0.09); x.lineTo(R * 0.06, R * 0.07); x.lineTo(0, R * 0.035); x.lineTo(-R * 0.06, R * 0.07); x.closePath(); x.fill(); x.stroke();
    x.restore();
  }
}

// ---------------------------------------------------------------- header data
