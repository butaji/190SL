// Leaf sheet, step 1: models four kinds of twig in 3D, each leaf at its true
// size and with its own direction, and renders every clump from the front.
//   node tools/twigs.js OUTDIR    (needs playwright; serves nothing itself)
// Writes c0..c3.png (colour) and n0..n3.png (direction in RG, height in B),
// which tools/twigs.py packs into tex/trees/crown_atlas.webp and crown_n.webp.
const { chromium } = require('playwright'), fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..'), out = process.argv[2] || '.';

const page = `<!doctype html><script type=importmap>{"imports":{"three":"/three.js"}}</script><script type=module>
import * as T from 'three';
const V = (x, y, z) => new T.Vector3(x, y, z);
let seed = 1; const R = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const S = (a) => (R() * 2 - 1) * a;
let P, N, C, I;
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
// outline: half width along the leaf, 0..1; lobes: extra teeth for a plane leaf
function leaf(at, dir, face, len, wid, outline, fold, droop, col, back, seg = 8) {
  const d = dir.clone().normalize(), s = d.clone().cross(face).normalize(), up = s.clone().cross(d).normalize();
  for (const h of [-1, 1]) {
    const base = P.length / 3;
    for (let i = 0; i <= seg; i++) {
      const t = i / seg, w = outline(t) * wid * 0.5, bend = -droop * t * t * len;
      const mid = at.clone().addScaledVector(d, t * len).addScaledVector(up, bend);
      const edge = mid.clone().addScaledVector(s, h * w * Math.cos(fold)).addScaledVector(up, w * Math.sin(fold));
      const n = up.clone().multiplyScalar(Math.cos(fold)).addScaledVector(s, -h * Math.sin(fold)).addScaledVector(d, 2 * droop * t).normalize();
      const flip = n.z < 0, c0 = flip ? back : col, rib = mix(c0, [0.62, 0.66, 0.42], 0.45);
      if (flip) n.negate();
      P.push(...mid.toArray(), ...edge.toArray()); N.push(...n.toArray(), ...n.toArray()); C.push(...rib, ...c0.map((v) => v * (0.92 + 0.12 * R())));
      if (i) { const a = base + 2 * (i - 1); I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
  }
}
function twig(a, b, r0, r1, col) {
  const d = b.clone().sub(a).normalize(), s = d.clone().cross(V(0, 0, 1)).normalize(), base = P.length / 3;
  for (const [p, r] of [[a, r0], [b, r1]]) for (const h of [-1, 0, 1]) {
    P.push(...p.clone().addScaledVector(s, h * r).toArray()); const n = s.clone().multiplyScalar(h * 0.9).add(V(0, 0, 0.5)).normalize(); N.push(...n.toArray()); C.push(...col.map((v) => v * (1 - 0.25 * h)));
  }
  I.push(base, base + 1, base + 3, base + 1, base + 4, base + 3, base + 1, base + 2, base + 4, base + 2, base + 5, base + 4);
}
// a branching spray that fills the card unevenly; calls tip(point, direction)
// The rim is loose: single shoots stand out past the mass of the clump.
function spray(n, reach, bark, tip, spread = 1) {
  const hubs = Array.from({ length: 5 }, (_, i) => V(Math.cos(i * 1.257 + 1.57) * 0.17 + S(0.05), Math.sin(i * 1.257 + 1.57) * 0.15 - 0.06 + S(0.05), -0.16));
  for (let k = 0; k < n; k++) {
    const a = R() * 6.283, out = k % 4 === 1, rad = reach * (out ? 0.95 + 0.27 * R() : 0.93 * Math.sqrt(0.06 + 0.94 * R())) * (0.8 + 0.2 * Math.sin(a * 3 + 1.3) + 0.1 * Math.sin(a * 5));
    const end = V(Math.cos(a) * rad * spread, Math.sin(a) * rad, S(0.13) + 0.05 - 0.22 * rad);
    const hub = hubs.reduce((b, h) => (h.distanceTo(end) + R() * 0.06 < b.distanceTo(end) ? h : b));
    const mid = hub.clone().lerp(end, 0.5 + 0.2 * R()).add(V(S(0.05), S(0.05), -0.03));
    if (k % 3 === 0 || out) { twig(hub, mid, 0.0045, 0.003, bark); twig(mid, end, 0.003, 0.0014, bark); }
    const d = end.clone().sub(mid).setZ(0).normalize().add(V(S(0.5), S(0.5) + 0.25, R() * 0.7)).normalize();
    if (out) d.set(Math.cos(a) + S(0.5), Math.sin(a) + S(0.5) + 0.2, S(0.4)).normalize();
    tip(end, d, out ? 0.45 : 1);
  }
}
const lance = (t) => Math.sin(Math.PI * Math.pow(t, 0.8)) ** 0.8, oval = (t) => Math.sin(Math.PI * Math.pow(t, 0.75)) ** 0.62;
// plane leaf: five pointed lobes around the end of the stalk, each a little folded
function palm(at, dir, face, size, col, back) {
  const d = dir.clone().normalize(), s = d.clone().cross(face).normalize(), up = s.clone().cross(d).normalize(), c0 = at.clone().addScaledVector(d, size * 0.55), K = 60;
  twig(at, c0, 0.0012, 0.0008, [0.5, 0.45, 0.25]);
  const flip = up.z < 0, col0 = flip ? back : col, base = P.length / 3, cup = 0.2 + 0.3 * R();
  for (let i = 0; i <= K; i++) {
    const a = -2.55 + 5.1 * i / K, L = a / 1.02, f = Math.abs(L - Math.round(L)) * 2, long = [1.15, 1.02, 0.66][Math.min(2, Math.abs(Math.round(L)))];
    const rad = size * long * (1 - 0.56 * f ** 0.75 + 0.05 * Math.sin(a * 23)), dirn = d.clone().multiplyScalar(Math.cos(a)).addScaledVector(s, Math.sin(a));
    const ridge = Math.sign(L - Math.round(L) || 1) * 0.3, n = up.clone().addScaledVector(dirn, cup).addScaledVector(d.clone().multiplyScalar(-Math.sin(a)).addScaledVector(s, Math.cos(a)), ridge).normalize();
    if (flip) n.negate();
    P.push(...c0.toArray(), ...c0.clone().addScaledVector(dirn, rad * 0.55).toArray(), ...c0.clone().addScaledVector(dirn, rad).addScaledVector(up, -cup * rad * 0.4).toArray());
    const vein = mix(col0, [0.6, 0.62, 0.36], 0.55 * Math.max(0, 1 - f * 5));
    for (const c of [mix(col0, [0.6, 0.62, 0.36], 0.4), vein, col0]) { N.push(...n.toArray()); C.push(...c); }
    if (i) { const b = base + 3 * (i - 1); I.push(b, b + 4, b + 1, b + 1, b + 4, b + 5, b + 1, b + 5, b + 2); }
  }
}
const kinds = [
  // stone pine: bunches of long needles at the ends of bare twigs
  () => spray(200, 0.35, [0.36, 0.27, 0.2], (p, d, full) => {
    const tone = 0.7 + 0.6 * R(), yellow = R() < 0.03;
    twig(p.clone().addScaledVector(d, -0.07), p, 0.003, 0.002, [0.4, 0.3, 0.2]);
    for (let i = 0; i < 40 * full; i++) {
      const s = p.clone().addScaledVector(d, -0.05 * R()), q = d.clone().add(V(S(1), S(1), S(1)).multiplyScalar(0.95)).normalize();
      const c = (yellow ? [0.5, 0.45, 0.2] : mix([0.2, 0.31, 0.11], [0.34, 0.42, 0.17], R())).map((v) => v * tone);
      leaf(s, q, V(S(1), S(1), 1), 0.08 + 0.065 * R(), 0.0032, (t) => 1 - t * t * 0.7, 0.5, 0.1, c, c, 3);
    }
  }),
  // plane: broad lobed leaves on long stalks, hanging a little
  () => spray(290, 0.385, [0.42, 0.36, 0.26], (p, d, full) => {
    const tone = 0.7 + 0.55 * R(), c = mix([0.2, 0.33, 0.09], [0.36, 0.44, 0.13], R() ** 2).map((v) => v * tone), q = d.clone().add(V(0, -0.5, 0));
    palm(p, q, V(S(0.8), S(0.8), 1), 0.045 + 0.028 * R(), c, mix(c, [0.5, 0.55, 0.36], 0.5));
  }),
  // olive: narrow leaves in pairs, grey-green above and silver below
  () => spray(140, 0.40, [0.45, 0.42, 0.36], (p, d, full) => {
    const L = 0.12 + 0.08 * R(), a = p.clone().addScaledVector(d, -L), s = d.clone().cross(V(S(1), S(1), 1)).normalize(); twig(a, p, 0.0022, 0.001, [0.5, 0.48, 0.38]);
    for (let i = 0; i < 9; i++) for (const h of [-1, 1]) {
      if (R() > full + 0.25) continue;
      const c = mix([0.24, 0.31, 0.16], [0.38, 0.43, 0.24], R()).map((v) => v * (0.8 + 0.4 * R()));
      leaf(a.clone().lerp(p, (i + R() * 0.5) / 9), d.clone().multiplyScalar(0.8).addScaledVector(s, h * 0.8).add(V(S(0.35), S(0.35), S(0.5))), V(S(0.9), S(0.9), 0.8), 0.045 + 0.022 * R(), 0.0125, lance, 0.3, 0.1 * R(), c, [0.56, 0.6, 0.5], 6);
    }
  }),
  // holm oak and the garrigue: small stiff dark leaves packed round each twig
  () => spray(270, 0.385, [0.34, 0.3, 0.25], (p, d, full) => {
    const L = 0.09 + 0.06 * R(), a = p.clone().addScaledVector(d, -L), young = R() < 0.16, tone = 0.75 + 0.5 * R(); twig(a, p, 0.0024, 0.001, [0.4, 0.35, 0.28]);
    for (let i = 0; i < 17; i++) {
      if (R() > full + 0.1) continue;
      const t = (i + R()) / 17, th = i * 2.4 + S(0.4), s = d.clone().cross(V(0.31, 0.2, 0.9)).normalize(), u = d.clone().cross(s);
      const o = s.multiplyScalar(Math.cos(th)).addScaledVector(u, Math.sin(th));
      const c = (young ? mix([0.36, 0.42, 0.16], [0.46, 0.46, 0.22], R()) : mix([0.15, 0.22, 0.09], [0.29, 0.35, 0.16], R())).map((v) => v * tone);
      leaf(a.clone().lerp(p, t), d.clone().multiplyScalar(0.55 + 0.6 * t).add(o), d.clone().multiplyScalar(-0.4).add(o).add(V(S(0.5), S(0.5), 0.9)), 0.028 + 0.02 * R(), 0.015 + 0.007 * R(), oval, 0.25 + 0.2 * R(), 0.25 * R(), c, mix(c, [0.5, 0.52, 0.42], 0.6), 6);
    }
  }),
];
const Z = 2048, r = new T.WebGLRenderer({ alpha: true, preserveDrawingBuffer: true, premultipliedAlpha: false }); r.setSize(Z, Z); r.outputColorSpace = T.LinearSRGBColorSpace;
const cam = new T.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0, 4); cam.position.z = 2;
window.draw = (k, normals) => {
  P = []; N = []; C = []; I = []; seed = 1957 + k * 97; kinds[k]();
  const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(N, 3)); g.setAttribute('color', new T.Float32BufferAttribute(C, 3)); g.setIndex(I);
  const m = new T.ShaderMaterial({ side: T.DoubleSide, vertexShader: 'attribute vec3 color; varying vec3 c, n; varying float z; void main(){ c = color; n = normal; z = position.z; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying vec3 c, n; varying float z; void main(){ gl_FragColor = vec4(' + (normals ? 'normalize(n).xy * .5 + .5, clamp(z * 1.4 + .5, 0., 1.)' : 'c') + ', 1.); }' });
  const s = new T.Scene(), o = new T.Mesh(g, m); o.frustumCulled = false; s.add(o); r.setClearColor(0, 0); r.render(s, cam);
  return [I.length / 3, r.domElement.toDataURL('image/png')];
};
window.ready = 1;
</script>`;

(async () => {
  const server = http.createServer((q, a) => {
    const js = q.url === '/three.js' || q.url.endsWith('.js');
    a.setHeader('content-type', js ? 'text/javascript' : 'text/html');
    const dir = path.join(root, 'vendor/three');
    const find = (n) => ['', 'build'].map((d) => path.join(dir, d, n)).find((f) => fs.existsSync(f));
    a.end(js ? fs.readFileSync(find(q.url === '/three.js' ? (find('three.module.min.js') ? 'three.module.min.js' : 'three.module.js') : path.basename(q.url))) : page);
  }).listen(0);
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const p = await b.newPage(); p.on('pageerror', (e) => console.log('ERR', e.message)); p.on('console', (m) => m.type() === 'error' && console.log(m.text()));
  await p.goto('http://localhost:' + server.address().port + '/'); await p.waitForFunction('window.ready', null, { timeout: 20000 });
  for (let k = 0; k < 4; k++) for (const n of [0, 1]) {
    const [count, url] = await p.evaluate(([k, n]) => draw(k, n), [k, n]);
    fs.writeFileSync(path.join(out, (n ? 'n' : 'c') + k + '.png'), Buffer.from(url.split(',')[1], 'base64'));
    if (!n) console.log('kind', k, count, 'triangles');
  }
  await b.close(); server.close();
})();
