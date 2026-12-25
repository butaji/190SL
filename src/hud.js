// Interface instruments copied from the 190 SL's own dashboard (reference:
// Wikimedia Commons photos of original cars): black dials with white
// numerals, a thin inner ring, cream needle on a domed silver cap and a
// thick chrome bezel; rev counter "RPM x100 UPM" 5-70, speedometer 0-210 km/h
// with odometer and trip drums, small oil-pressure and water gauges, red
// charge lamp and jewel tell-tales, all set in a body-colour painted panel
// under a padded cowl. The glovebox clock has a black face and gold hands.
import { clamp, lerp } from './util.js';

const TAU = Math.PI * 2;
export const FONT = '"Barlow", "Helvetica Neue", Arial, sans-serif';
const FONTC = '"Barlow Condensed", "Arial Narrow", sans-serif';
const DAYS = ['DIMANCHE', 'LUNDI', 'MARDI', 'MERCREDI', 'JEUDI', 'VENDREDI', 'SAMEDI'];
const NUM = '#dcd7c8', NEEDLE = '#ded5bb', FACE = '#24282c';

export const theme = { leather: '#8e1c1c', paint: '#0a0b0d', ivory: '#ece3c8' };
const listeners = [];
export function setTheme(t) { Object.assign(theme, t); for (const f of listeners) f(); }

const hex = (h) => { const n = parseInt(h.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const shade = (h, k) => { const [r, g, b] = hex(h); const f = (v) => Math.round(clamp(k > 0 ? lerp(v, 255, k) : v * (1 + k), 0, 255)); return `rgb(${f(r)},${f(g)},${f(b)})`; };

function hidpi(c, aspect = 1) {
  const dpr = Math.min(devicePixelRatio || 1, 2), w = c.clientWidth;
  if (!w) return null;
  const W = Math.round(w * dpr), H = Math.round(W * aspect);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  return { W, H };
}

// ------------------------------------------------------------ painted metal
export function paintPanel(x, X, Y, W, H, r) {
  const g = x.createLinearGradient(0, Y, 0, Y + H);
  g.addColorStop(0, shade(theme.paint, 0.16)); g.addColorStop(0.45, theme.paint); g.addColorStop(1, shade(theme.paint, -0.35));
  x.fillStyle = g; x.beginPath(); x.roundRect(X, Y, W, H, r); x.fill();
  const s = x.createLinearGradient(X, Y, X + W * 0.6, Y + H);
  s.addColorStop(0, 'rgba(255,255,255,0.13)'); s.addColorStop(0.35, 'rgba(255,255,255,0.02)'); s.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = s; x.fill();
}
export function chromeStroke(x, w, y0 = -1, y1 = 1) {
  const g = x.createLinearGradient(0, y0, 0, y1);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.3, '#9aa0a6'); g.addColorStop(0.5, '#eef0f2'); g.addColorStop(0.72, '#5d6268'); g.addColorStop(1, '#d9dde0');
  x.strokeStyle = g; x.lineWidth = w;
}

// ------------------------------------------------------------ dial parts
// angles: 0 = up, clockwise
const pol = (a, r) => [Math.sin(a) * r, -Math.cos(a) * r];

function bezel(x, R) {
  x.save();
  x.shadowColor = 'rgba(0,0,0,0.55)'; x.shadowBlur = R * 0.08; x.shadowOffsetY = R * 0.03;
  x.fillStyle = '#222'; x.beginPath(); x.arc(0, 0, R, 0, TAU); x.fill(); x.restore();
  chromeStroke(x, R * 0.1, -R, R); x.beginPath(); x.arc(0, 0, R * 0.95, 0, TAU); x.stroke();
  x.strokeStyle = 'rgba(255,255,255,0.8)'; x.lineWidth = R * 0.012; x.beginPath(); x.arc(0, 0, R * 0.995, Math.PI * 1.1, Math.PI * 1.75); x.stroke();
  x.strokeStyle = '#0b0b0b'; x.lineWidth = R * 0.02; x.beginPath(); x.arc(0, 0, R * 0.9, 0, TAU); x.stroke();
}
function face(x, R) {
  const f = R * 0.89;
  const g = x.createRadialGradient(0, -R * 0.3, R * 0.05, 0, 0, f);
  g.addColorStop(0, engraved ? '#403f3a' : brown ? '#5a4531' : '#3a4046'); g.addColorStop(1, engraved ? '#2e2d2a' : brown ? '#35271b' : FACE);
  x.fillStyle = g; x.beginPath(); x.arc(0, 0, f, 0, TAU); x.fill();
  x.strokeStyle = 'rgba(255,255,255,0.025)'; x.lineWidth = Math.max(1, R * 0.004);
  for (let r = R * 0.15; r < f; r += R * 0.022) { x.beginPath(); x.arc(0, 0, r, 0, TAU); x.stroke(); }
  if (engraved) for (let r = R * 0.53, i = 0; r < R * 0.84; r += R * 0.0135, i++) { x.strokeStyle = i % 2 ? 'rgba(0,0,0,0.42)' : 'rgba(226,220,200,0.17)'; x.lineWidth = R * 0.0075; x.beginPath(); x.arc(0, 0, r, 0, TAU); x.stroke(); }
}
function innerRing(x, R, k = 0.5) {
  x.strokeStyle = 'rgba(214,214,206,0.8)'; x.lineWidth = Math.max(1, R * 0.011);
  x.beginPath(); x.arc(0, 0, R * k, 0, TAU); x.stroke();
}
function scale(x, R, o) {
  const A = (v) => o.a0 + ((v - o.min) / (o.max - o.min)) * o.sweep;
  if (o.red) {
    x.strokeStyle = '#c8281e'; x.lineWidth = R * 0.07;
    x.beginPath(); x.arc(0, 0, R * 0.8, A(o.red[0]) - Math.PI / 2, A(o.red[1]) - Math.PI / 2); x.stroke();
  }
  x.strokeStyle = NUM; x.fillStyle = NUM; x.lineCap = 'butt';
  for (let v = o.min; v <= o.max + 1e-6; v += o.minor) {
    const major = Math.abs((v - o.min) / o.major - Math.round((v - o.min) / o.major)) < 1e-6;
    const mid = o.mid && Math.abs(v / o.mid - Math.round(v / o.mid)) < 1e-6;
    const a = A(v), r0 = R * 0.86, r1 = R * (major ? 0.765 : mid ? 0.79 : 0.81);
    x.lineWidth = R * (major ? 0.03 : 0.014);
    const [ax, ay] = pol(a, r0), [bx, by] = pol(a, r1);
    x.beginPath(); x.moveTo(ax, ay); x.lineTo(bx, by); x.stroke();
  }
  x.font = `500 ${Math.round(R * o.size)}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (const [i, v] of o.labels.entries()) { const [lx, ly] = pol(A(v), R * o.lr); x.fillText(o.names ? o.names[i] : String(v), lx, ly); }
  x.lineWidth = R * 0.012; x.beginPath(); x.arc(0, 0, R * 0.855, A(o.min) - Math.PI / 2, A(o.max) - Math.PI / 2); x.stroke();
  return A;
}
export function needle(x, R, a, len = 0.82, w = 0.035) {
  x.save(); x.rotate(a);
  x.shadowColor = 'rgba(0,0,0,0.6)'; x.shadowBlur = R * 0.04; x.shadowOffsetX = R * 0.015; x.shadowOffsetY = R * 0.02;
  x.fillStyle = NEEDLE;
  x.beginPath(); x.moveTo(-R * w, R * 0.12); x.lineTo(-R * w * 0.35, -R * len); x.lineTo(R * w * 0.35, -R * len); x.lineTo(R * w, R * 0.12); x.closePath(); x.fill();
  x.restore();
  const cr = R * 0.12, g = x.createRadialGradient(-cr * 0.35, -cr * 0.4, cr * 0.1, 0, 0, cr);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, '#b8bcc0'); g.addColorStop(1, '#5b5f63');
  x.save(); x.shadowColor = 'rgba(0,0,0,0.6)'; x.shadowBlur = R * 0.04; x.shadowOffsetY = R * 0.02;
  x.fillStyle = g; x.beginPath(); x.arc(0, 0, cr, 0, TAU); x.fill(); x.restore();
}
function glass(x, R) {
  const g = x.createLinearGradient(-R, -R, R * 0.4, R * 0.4);
  g.addColorStop(0, 'rgba(255,255,255,0.14)'); g.addColorStop(0.4, 'rgba(255,255,255,0.03)'); g.addColorStop(0.41, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.beginPath(); x.arc(0, 0, R * 0.89, 0, TAU); x.fill();
}
function drums(x, cx, cy, h, digits, lastWhite) {
  const w = h * 0.68, n = digits.length;
  x.fillStyle = '#050505'; x.fillRect(cx - (n * w) / 2 - h * 0.12, cy - h * 0.62, n * w + h * 0.24, h * 1.24);
  x.font = `500 ${Math.round(h * 0.9)}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let i = 0; i < n; i++) {
    const X = cx - (n * w) / 2 + w * (i + 0.5), inv = lastWhite && i === n - 1;
    const g = x.createLinearGradient(0, cy - h * 0.6, 0, cy + h * 0.6);
    g.addColorStop(0, '#000'); g.addColorStop(0.5, inv ? '#e9e4d6' : '#1c1d1e'); g.addColorStop(1, '#000');
    x.fillStyle = g; x.fillRect(X - w * 0.44, cy - h * 0.55, w * 0.88, h * 1.1);
    x.fillStyle = inv ? '#1a1a1a' : '#eeeae0';
    x.fillText(digits[i], X, cy + h * 0.04);
  }
}

let engraved = false, brown = false; // the real dials carry fine turned grooves; the small ones on screen would only blur
export const TACH = { min: 0, max: 70, a0: -Math.PI * 0.8, sweep: Math.PI * 1.6, major: 10, mid: 5, minor: 2.5, labels: [5, 10, 20, 30, 40, 50, 60, 70], lr: 0.655, size: 0.155, red: [58, 63] };
export const SPEED = { min: 0, max: 210, a0: -Math.PI * 0.77, sweep: Math.PI * 1.54, major: 30, mid: 10, minor: 5, labels: [0, 30, 60, 90, 120, 150, 180, 210], lr: 0.655, size: 0.15 };
const OIL = { min: 0, max: 6, a0: -Math.PI * 0.6, sweep: Math.PI * 1.2, major: 1, minor: 0.5, labels: [0, 3, 6], lr: 0.55, size: 0.24 };
const WATER = { min: 40, max: 120, a0: -Math.PI * 0.6, sweep: Math.PI * 1.2, major: 20, minor: 10, labels: [40, 80, 120], lr: 0.55, size: 0.22, red: [110, 120] };
const FUEL = { min: 0, max: 1, a0: -Math.PI * 0.36, sweep: Math.PI * 0.72, major: 0.5, minor: 0.25, labels: [0, 0.5, 1], names: ['R', '½', 'F'], lr: 0.6, size: 0.24 };

// Static dial faces (also used as textures for the 3D dashboard).
export function drawTachFace(x, R) {
  bezel(x, R); face(x, R); innerRing(x, R, 0.48);
  const A = scale(x, R, TACH);
  x.fillStyle = NUM; x.textAlign = 'center';
  x.font = `600 ${Math.round(R * 0.07)}px ${FONT}`;
  x.fillText('RPM', 0, R * 0.56); x.fillText('x 100', 0, R * 0.64); x.fillText('UPM', 0, R * 0.72);
  return A;
}
export function drawSpeedFace(x, R) {
  bezel(x, R); face(x, R); innerRing(x, R, 0.48);
  const A = scale(x, R, SPEED);
  x.fillStyle = NUM; x.textAlign = 'center'; x.font = `600 ${Math.round(R * 0.075)}px ${FONT}`;
  x.fillText('km/h', 0, R * 0.7);
  return A;
}
export function drawSmallFace(x, R, kind) {
  bezel(x, R); face(x, R);
  const A = scale(x, R, kind === 'oil' ? OIL : kind === 'fuel' ? FUEL : WATER);
  x.fillStyle = NUM; x.textAlign = 'center'; x.font = `600 ${Math.round(R * 0.17)}px ${FONT}`;
  x.fillText(kind === 'oil' ? 'ÖL' : kind === 'fuel' ? 'FUEL' : 'WASSER', 0, R * 0.42);
  x.font = `500 ${Math.round(R * 0.12)}px ${FONT}`; if (kind !== 'fuel') x.fillText(kind === 'oil' ? 'kg/cm²' : '°C', 0, R * 0.62);
  return A;
}
export function drawClockFace(x, R) {
  bezel(x, R); face(x, R);
  x.fillStyle = NUM;
  for (let i = 0; i < 60; i++) {
    const [px, py] = pol((i / 60) * TAU, R * 0.8);
    x.beginPath(); x.arc(px, py, R * (i % 5 ? 0.012 : 0.022), 0, TAU); x.fill();
  }
  x.font = `500 ${Math.round(R * 0.17)}px ${FONT}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let h = 1; h <= 12; h++) { const [px, py] = pol((h / 12) * TAU, R * 0.63); x.fillText(String(h), px, py); }
  innerRing(x, R, brown ? 0.46 : 0.22);
}
export function clockHands(x, R, t) {
  const hand = (a, len, w) => {
    x.save(); x.rotate(a);
    x.shadowColor = 'rgba(0,0,0,0.6)'; x.shadowBlur = R * 0.04; x.shadowOffsetY = R * 0.02;
    const g = x.createLinearGradient(-R * w, 0, R * w, 0); g.addColorStop(0, '#f3c27a'); g.addColorStop(1, '#b8752e');
    x.fillStyle = g; x.beginPath(); x.moveTo(-R * w, R * 0.1); x.lineTo(-R * w * 0.6, -R * len); x.lineTo(0, -R * (len + 0.05)); x.lineTo(R * w * 0.6, -R * len); x.lineTo(R * w, R * 0.1); x.closePath(); x.fill();
    x.restore();
  };
  hand(((t % 12) / 12) * TAU, 0.45, 0.05); hand((t % 1) * TAU, 0.7, 0.035);
  x.fillStyle = '#c48a3e'; x.beginPath(); x.arc(0, 0, R * 0.06, 0, TAU); x.fill();
}
function jewel(x, X, Y, r, col, on) {
  chromeStroke(x, r * 0.45, Y - r, Y + r); x.beginPath(); x.arc(X, Y, r * 1.05, 0, TAU); x.stroke();
  const g = x.createRadialGradient(X - r * 0.3, Y - r * 0.3, r * 0.1, X, Y, r);
  g.addColorStop(0, on ? '#fff' : shade(col, 0.1)); g.addColorStop(0.5, on ? col : shade(col, -0.55)); g.addColorStop(1, shade(col, -0.8));
  x.save(); if (on) { x.shadowColor = col; x.shadowBlur = r * 2.5; }
  x.fillStyle = g; x.beginPath(); x.arc(X, Y, r * 0.85, 0, TAU); x.fill(); x.restore();
}

// ------------------------------------------------------------ instrument cluster
// Rev counter left, speedometer right (as seen from the driver's seat), the
// red charge lamp above between them, jewels between, oil and water gauges
// underneath; a padded cowl over the top.
export class Cluster {
  constructor(canvas) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.cache = null; this.water = 45;
    listeners.push(() => { this.cache = null; });
  }
  layout(W, H) {
    return { R: W * 0.205, t: [W * 0.27, H * 0.46], s: [W * 0.73, H * 0.46], o: [W * 0.41, H * 0.83], w: [W * 0.59, H * 0.83], r2: W * 0.062 };
  }
  base(W, H) {
    if (this.cache && this.cache.width === W && this.cache.height === H) return this.cache;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const x = cv.getContext('2d'), L = this.layout(W, H);
    x.save(); x.shadowColor = 'rgba(0,0,0,0.45)'; x.shadowBlur = W * 0.03; x.shadowOffsetY = W * 0.01;
    paintPanel(x, W * 0.015, H * 0.1, W * 0.97, H * 0.86, W * 0.05); x.restore();
    paintPanel(x, W * 0.015, H * 0.1, W * 0.97, H * 0.86, W * 0.05);
    // padded cowl over the two dials (dark grained vinyl), as on the car
    x.save(); x.beginPath();
    x.moveTo(W * 0.015, H * 0.16);
    x.bezierCurveTo(W * 0.02, H * 0.0, W * 0.47, -H * 0.04, W * 0.5, H * 0.07);
    x.bezierCurveTo(W * 0.53, -H * 0.04, W * 0.98, H * 0.0, W * 0.985, H * 0.16);
    x.lineTo(W * 0.985, H * 0.16); x.quadraticCurveTo(W * 0.5, H * 0.21, W * 0.015, H * 0.16); x.closePath();
    const cg = x.createLinearGradient(0, 0, 0, H * 0.25); cg.addColorStop(0, '#444'); cg.addColorStop(1, '#121212');
    x.shadowColor = 'rgba(0,0,0,0.5)'; x.shadowBlur = W * 0.015; x.shadowOffsetY = W * 0.006;
    x.fillStyle = cg; x.fill(); x.restore();
    // chrome strip along the bottom
    chromeStroke(x, H * 0.025, H * 0.91, H * 0.94); x.beginPath(); x.moveTo(W * 0.04, H * 0.925); x.lineTo(W * 0.96, H * 0.925); x.stroke();
    const at = (p, f) => { x.save(); x.translate(p[0], p[1]); const A = f(x); x.restore(); return A; };
    this.At = at(L.t, (c) => drawTachFace(c, L.R));
    this.As = at(L.s, (c) => drawSpeedFace(c, L.R));
    this.Ao = at(L.o, (c) => drawSmallFace(c, L.r2, 'oil'));
    this.Aw = at(L.w, (c) => drawSmallFace(c, L.r2, 'water'));
    this.cache = cv; return cv;
  }
  draw(v, s) {
    const d = hidpi(this.c, 0.62); if (!d) return;
    const { W, H } = d, x = this.x, L = this.layout(W, H);
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H);
    x.drawImage(this.base(W, H), 0, 0);
    // speedometer drums: total above the cap, trip below
    x.save(); x.translate(L.s[0], L.s[1]);
    const km = s.odo / 1000, tot = Math.floor(32276 + km), trip = Math.floor(km * 10) % 10000;
    drums(x, 0, -L.R * 0.25, L.R * 0.12, String(tot).padStart(6, '0').slice(-6), false);
    drums(x, 0, L.R * 0.28, L.R * 0.11, String(trip).padStart(4, '0'), true);
    needle(x, L.R, this.As(clamp(Math.abs(v.kmh), 0, 214)));
    glass(x, L.R); x.restore();
    x.save(); x.translate(L.t[0], L.t[1]);
    needle(x, L.R, this.At(clamp(v.rpm / 100, 0, 71)));
    glass(x, L.R); x.restore();
    // oil pressure follows revs, water warms up as you drive
    this.water = lerp(this.water, 82 + 6 * clamp(v.rpm / 5500, 0, 1), 0.002);
    const oil = v.rpm < 300 ? 0 : clamp(1.5 + v.rpm / 1400, 0, 5.4);
    x.save(); x.translate(L.o[0], L.o[1]); needle(x, L.r2, this.Ao(oil), 0.75, 0.06); glass(x, L.r2); x.restore();
    x.save(); x.translate(L.w[0], L.w[1]); needle(x, L.r2, this.Aw(this.water), 0.75, 0.06); glass(x, L.r2); x.restore();
    // tell-tales: red charge lamp (lit at idle), green side lights, blue main beam, amber handbrake
    jewel(x, W * 0.5, H * 0.27, W * 0.017, '#e0301e', v.rpm < 700);
    jewel(x, W * 0.5, H * 0.43, W * 0.011, '#f0a020', !!s.brake);
    jewel(x, W * 0.47, H * 0.57, W * 0.012, '#35c46a', !!s.lights);
    jewel(x, W * 0.53, H * 0.57, W * 0.012, '#3a7bff', !!(s.lights && s.night));
  }
}

// ------------------------------------------------------------ glovebox clock
export class GloveClock {
  constructor(canvas, sky, onSet) {
    this.c = canvas; this.x = canvas.getContext('2d'); this.sky = sky; this.onSet = onSet; this.cache = null; this.drag = false;
    listeners.push(() => { this.cache = null; });
    const pick = (e) => {
      const r = canvas.getBoundingClientRect();
      return (Math.atan2(e.clientX - (r.left + r.width * 0.5), -(e.clientY - (r.top + r.height * 0.55))) + TAU) % TAU;
    };
    canvas.addEventListener('pointerdown', (e) => { this.drag = true; this.last = pick(e); canvas.setPointerCapture(e.pointerId); e.preventDefault(); });
    canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const a = pick(e); let d = a - this.last; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; this.last = a;
      // dragging turns the minute hand: one turn = one hour
      this.onSet((((this.sky.time + d / TAU) % 24) + 24) % 24);
    });
    const up = () => { this.drag = false; };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  }
  base(W, H) {
    if (this.cache && this.cache.width === W) return this.cache;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const x = cv.getContext('2d');
    x.save(); x.shadowColor = 'rgba(0,0,0,0.45)'; x.shadowBlur = W * 0.05; x.shadowOffsetY = W * 0.02;
    paintPanel(x, W * 0.03, H * 0.03, W * 0.94, H * 0.92, W * 0.07); x.restore();
    paintPanel(x, W * 0.03, H * 0.03, W * 0.94, H * 0.92, W * 0.07);
    x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = W * 0.008; x.beginPath(); x.roundRect(W * 0.07, H * 0.07, W * 0.86, H * 0.84, W * 0.05); x.stroke();
    // chrome glovebox handle
    chromeStroke(x, H * 0.045, H * 0.11, H * 0.155); x.lineCap = 'round';
    x.beginPath(); x.moveTo(W * 0.38, H * 0.133); x.lineTo(W * 0.62, H * 0.133); x.stroke();
    x.save(); x.translate(W * 0.5, H * 0.55); drawClockFace(x, W * 0.35); x.restore();
    this.cache = cv; return cv;
  }
  draw(day) {
    const d = hidpi(this.c, 1.08); if (!d) return;
    const { W, H } = d, x = this.x, t = this.sky.time;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H);
    x.drawImage(this.base(W, H), 0, 0);
    x.save(); x.translate(W * 0.5, H * 0.55);
    x.fillStyle = '#050505'; x.fillRect(-W * 0.08, W * 0.1, W * 0.16, W * 0.065);
    x.fillStyle = '#eeeae0'; x.font = `600 ${Math.round(W * 0.045)}px ${FONTC}`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(DAYS[day % 7].slice(0, 3), 0, W * 0.134);
    clockHands(x, W * 0.35, t); glass(x, W * 0.35); x.restore();
  }
}

// ------------------------------------------------------------ map instrument
// Not on the real car, so it is built like one more of its gauges: black
// face, chrome bezel, the road printed in white.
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
      const h = w.heightRaw(-H + (i / S) * 2 * H, -H + (j / S) * 2 * H);
      let v;
      if (h < 0.2) v = [18, 30, 42]; else { const t = clamp(h / 300, 0, 1); v = [lerp(32, 58, t), lerp(33, 56, t), lerp(34, 50, t)]; }
      const k = (j * S + i) * 4; img.data[k] = v[0]; img.data[k + 1] = v[1]; img.data[k + 2] = v[2]; img.data[k + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    x.beginPath(); w.road.forEach((p, i) => (i ? x.lineTo : x.moveTo).call(x, toPx(p.x), toPx(p.z))); x.closePath();
    x.strokeStyle = NUM; x.lineWidth = 3.5; x.stroke();
    for (const p of this.places) { x.fillStyle = NUM; x.beginPath(); x.arc(toPx(p.x), toPx(p.z), 5, 0, TAU); x.fill(); }
    return c;
  }
  draw(v, run) {
    const d = hidpi(this.c); if (!d) return;
    const px = d.W, x = this.x, R = px / 2, H = this.half, S = this.img.width;
    x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, px, px);
    x.save(); x.translate(R, R);
    x.save(); x.scale(0.96, 0.96); bezel(x, R); x.restore();
    x.beginPath(); x.arc(0, 0, R * 0.84, 0, TAU); x.clip();
    const span = run ? 310 : 1500, k = (R * 2 * 0.84) / (span / (2 * H) * S), a = v.yaw + Math.PI;
    x.save(); x.rotate(a); x.scale(k, k);
    x.translate(-((v.x + H) / (2 * H)) * S, -((v.z + H) / (2 * H)) * S);
    x.drawImage(this.img, 0, 0);
    if (run && !run.complete) {
      x.fillStyle = '#ffd258';
      x.strokeStyle = '#633b16';
      x.lineWidth = 1/k;
      for (const p of run.items) {
        if (p.taken || Math.hypot(p.x-v.x,p.z-v.z) > span/2) continue;
        x.beginPath();
        x.arc((p.x+H)*S/(2*H),(p.z+H)*S/(2*H),R*0.031/k,0,TAU);
        x.fill(); x.stroke();
      }
    }
    x.restore();
    x.font = `500 ${Math.round(R * 0.085)}px ${FONT}`; x.textAlign = 'center'; x.fillStyle = NUM;
    for (const p of this.places) {
      const dx = p.x - v.x, dz = p.z - v.z;
      const rx = dx * Math.cos(a) - dz * Math.sin(a), rz = dx * Math.sin(a) + dz * Math.cos(a);
      const s = (R * 2 * 0.84) / span, X = rx * s, Y = rz * s;
      if (Math.hypot(X, Y) < R * 0.62) x.fillText(p.name.toUpperCase(), X, Y - R * 0.08);
    }
    x.font = `600 ${Math.round(R * 0.11)}px ${FONT}`; x.textBaseline = 'middle';
    for (const [lab, off] of [['N', Math.PI], ['E', -Math.PI / 2], ['S', 0], ['O', Math.PI / 2]]) {
      x.save(); x.rotate(a + off); x.fillStyle = lab === 'N' ? '#e0301e' : NUM; x.fillText(lab, 0, R * 0.74); x.restore();
    }
    x.fillStyle = NEEDLE; x.strokeStyle = '#000'; x.lineWidth = R * 0.012;
    x.beginPath(); x.moveTo(0, -R * 0.1); x.lineTo(R * 0.055, R * 0.06); x.lineTo(0, R * 0.03); x.lineTo(-R * 0.055, R * 0.06); x.closePath(); x.fill(); x.stroke();
    glass(x, R * 0.95);
    x.restore();
  }
}

// ------------------------------------------------------------ loading gauge
export function drawLoading(c, p) {
  const d = hidpi(c); if (!d) return;
  const x = c.getContext('2d'), R = d.W / 2;
  x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, d.W, d.W); x.translate(R, R);
  const A = drawSpeedFace(x, R * 0.97);
  drums(x, 0, -R * 0.24, R * 0.12, '032276', false);
  needle(x, R * 0.97, A(clamp(p, 0, 100) * 2.1)); glass(x, R * 0.97);
}

// ------------------------------------------------------------ 3D textures
export function faceCanvas(kind, size = 512) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const x = c.getContext('2d'); x.translate(size / 2, size / 2);
  x.scale(1.13, 1.13); // the modelled bezel hides the drawn one
  const R = size / 2;
  engraved = kind === 'rpm' || kind === 'speed'; brown = kind === 'clock';
  if (kind === 'rpm') drawTachFace(x, R);
  else if (kind === 'speed') { drawSpeedFace(x, R); drums(x, 0, -R * 0.25, R * 0.12, '032276', false); drums(x, 0, R * 0.28, R * 0.11, '0000', true); }
  else if (kind === 'oil' || kind === 'water' || kind === 'fuel') drawSmallFace(x, R, kind);
  else if (kind === 'clock') drawClockFace(x, R);
  engraved = brown = false;
  return c;
}
export { TAU };
