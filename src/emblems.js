// The Mercedes stars and lettering of the 190 SL, modelled after photographs of
// the cars: ridged arms with crisp facets, never a flat plate.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTex } from './util.js';

// Three arms, each a ridge falling to a sharp edge on both sides. Every facet
// is flat, so one side of an arm catches the sky while the other is dark.
export function starGeometry(R, h, valley = 0.135) {
  const pos = [], tip = [], dip = [];
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + i * Math.PI * 2 / 3, b = a + Math.PI / 3;
    tip.push([Math.cos(a) * R, Math.sin(a) * R, h * 0.12]); dip.push([Math.cos(b) * R * valley, Math.sin(b) * R * valley, 0]);
  }
  const top = [0, 0, h], back = (p) => [p[0], p[1], -h * 0.25];
  for (let i = 0; i < 3; i++) for (const [e, turn] of [[dip[i], 1], [dip[(i + 2) % 3], -1]]) {
    const edge = [tip[i][0], tip[i][1], 0], face = turn > 0 ? [top, tip[i], e] : [top, e, tip[i]];
    // a hair of width at the point keeps it from vanishing into nothing
    pos.push(...face.flat());
    for (const t of turn > 0 ? [[e, tip[i], back(edge)], [e, back(edge), back(e)]] : [[tip[i], e, back(edge)], [e, back(e), back(edge)]]) pos.push(...t.flat());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// A ring turned about the axis from [radius, height] points.
export function ringGeometry(points, seg = 72) {
  const g = new THREE.LatheGeometry(points.map(([r, z]) => new THREE.Vector2(r, z)), seg);
  return g.rotateX(Math.PI / 2);
}

// Star and ring in one: inside radius `r`, ring width `w`, height `h`.
export function ringStar(R, w, h, seg = 72) {
  const r = R - w, star = starGeometry(r + w * 0.45, h * 0.95);
  const ring = ringGeometry([[r, 0], [r + w * 0.06, h * 0.62], [r + w * 0.3, h * 0.95], [R - w * 0.3, h], [R - w * 0.05, h * 0.7], [R, 0]].reverse(), seg).toNonIndexed();
  ring.deleteAttribute('uv');
  return mergeGeometries([star, ring]);
}

// "190 SL" as raised chrome strokes standing on their bar, `W` wide in all.
export function scriptGeometry(W) {
  const u = W / 30, parts = [], H = 3.1 * u;
  const stroke = (pts, closed = false) => {
    const curve = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x * u, y * u, 0)), closed, 'centripetal');
    const tube = new THREE.TubeGeometry(curve, pts.length * 4, 0.3 * u, 6, closed);
    tube.deleteAttribute('uv'); parts.push(tube.toNonIndexed());
  };
  const line = (...p) => { for (let i = 0; i < p.length - 1; i++) stroke([p[i], p[i + 1]]); };
  // wide, low figures: superelliptic bowls
  const bowl = (cx, cy, a, b, from = 0, to = Math.PI * 2, n = 18) => Array.from({ length: n + 1 }, (_, i) => {
    const t = from + (to - from) * i / n, c = Math.cos(t), s = Math.sin(t), k = (c ** 4 + s ** 4) ** -0.16;
    return [cx + a * c * k, cy + b * s * k];
  });
  const h = 3.1, y0 = 0.9;
  line([-10.6, y0 + h * 0.72], [-9.2, y0 + h], [-9.2, y0]);                                       // 1
  stroke(bowl(-5.9, y0 + h * 0.67, 1.75, h * 0.33).slice(0, -1), true);                                // 9
  stroke([[-4.15, y0 + h * 0.67], [-4.25, y0 + h * 0.3], [-5.1, y0 + 0.05], [-7.4, y0]]);
  stroke(bowl(-0.9, y0 + h / 2, 2.05, h / 2).slice(0, -1), true);                                     // 0
  stroke([[7.0, y0 + h], [4.7, y0 + h], [3.75, y0 + h * 0.76], [4.5, y0 + h * 0.53], [6.2, y0 + h * 0.49], [7.0, y0 + h * 0.25], [6.1, y0], [3.7, y0]]);   // S
  line([9.0, y0 + h], [9.0, y0], [11.9, y0]);                                                        // L
  const bar = (w, y, t, z) => { const b = new THREE.BoxGeometry(w * u, t * u, z * u).translate(0, y * u, 0).toNonIndexed(); b.deleteAttribute('uv'); parts.push(b); };
  bar(24.6, 0.35, 0.5, 0.5); bar(30, -0.1, 0.55, 0.75);
  return mergeGeometries(parts).translate(0, -H * 0.2, 0);
}

// The enamel badge on the bonnet: MERCEDES over BENZ in silver on blue, laurel
// either side, and a star on pebbled silver.
export function enamelBadge() {
  const S = 512, C = S / 2;
  const t = new THREE.CanvasTexture(canvasTex(S, S, (x) => {
    const silver = '#c9cbc8', disc = (r, c) => { x.fillStyle = c; x.beginPath(); x.arc(C, C, r, 0, 7); x.fill(); };
    disc(256, silver); disc(240, '#141d63');
    x.fillStyle = silver; x.textAlign = 'center'; x.textBaseline = 'middle'; x.font = '700 62px Arial, Helvetica, sans-serif';
    const word = (s, mid, step, up) => { for (let i = 0; i < s.length; i++) { const a = mid + (i - (s.length - 1) / 2) * step; x.save(); x.translate(C + Math.sin(a) * 197, C - Math.cos(a) * 197 * 1); x.rotate(up ? a : a + Math.PI); x.fillText(s[i], 0, 0); x.restore(); } };
    word('MERCEDES', 0, 0.262, true); word('BENZ', Math.PI, -0.255, false);
    // laurel: pairs of leaves along a stem on each side
    for (const s of [-1, 1]) {
      x.strokeStyle = silver; x.lineWidth = 5; x.beginPath(); x.arc(C, C, 197, s < 0 ? 2.18 : -0.18, s < 0 ? 3.3 : 0.96); x.stroke();
      for (let i = 0; i < 6; i++) for (const side of [-1, 1]) {
        const a = 2.42 - i * 0.185; x.save(); x.translate(C + s * Math.sin(a) * 197, C - Math.cos(a) * 197); x.rotate(s * (a - Math.PI / 2) + (s < 0 ? 0 : 0));
        x.translate(side * 17, -8); x.rotate(side * 0.55); x.beginPath(); x.ellipse(0, 0, 9, 21, 0, 0, 7); x.fill(); x.restore();
      }
    }
    disc(152, silver); disc(144, '#8f918e');
    x.save(); x.beginPath(); x.arc(C, C, 144, 0, 7); x.clip();
    for (let j = -15; j <= 15; j++) for (let i = -15; i <= 15; i++) {
      const px = C + (i + (j & 1) * 0.5) * 11.5, py = C + j * 10;
      x.fillStyle = '#5f615f'; x.beginPath(); x.arc(px + 1, py + 1.5, 5.4, 0, 7); x.fill();
      x.fillStyle = '#d6d7d3'; x.beginPath(); x.arc(px - 0.7, py - 0.9, 3.6, 0, 7); x.fill();
    }
    x.restore();
  }));
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
