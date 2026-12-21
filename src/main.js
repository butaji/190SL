import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Car } from './car.js';
import { World, PLACES, coastZ, HALF } from './world.js';
import { buildScenery } from './scenery.js';
import { DaySky } from './sky.js';
import { Vehicle } from './vehicle.js';
import { Audio, TRACKS } from './audio.js';
import { PAINTS, LEATHERS, SOFTTOPS, HARDTOPS, PRESETS } from './palette.js';
import { clamp, lerp, smooth } from './util.js';
import { loadTextures } from './pbr.js';
import { Cluster, GloveClock, RoundMap, setTheme, drawLoading } from './hud.js';
import { LensPass, LiveMirror, TyreMarks, Dust } from './fx.js';
import { DIM } from './car.js';

const $ = (s) => document.querySelector(s);
const wait = () => new Promise((r) => setTimeout(r, 16));
// loading: the speedometer needle sweeps as each step completes
let loadP = 0, loadShown = 0;
(function loadAnim() {
  if ($('#loading').classList.contains('done')) return;
  loadShown += (loadP - loadShown) * 0.12;
  drawLoading($('#load-dial'), loadShown);
  requestAnimationFrame(loadAnim);
})();
const status = (t) => { $('#load-step').textContent = t; loadP = Math.min(100, loadP + 12); };
// show any failure on the loading screen instead of leaving it waiting
const fail = (msg) => { if (!$('#loading').classList.contains('done')) $('#load-step').textContent = 'Something went wrong: ' + msg; };
addEventListener('error', (e) => fail(e.message || 'script error'));
addEventListener('unhandledrejection', (e) => fail(String(e.reason && e.reason.message || e.reason)));

// ------------------------------------------------------------------ renderer
// no multisampling on the canvas: every pass drawn to it is a full-screen quad.
// The scene itself is multisampled in the composer's target instead (see msaa).
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
let pixelRatio = Math.min(window.devicePixelRatio, 1.5);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('#stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.08, 40000);

const composer = new EffectComposer(renderer);
// the scene's depth stays readable for the lens pass (flare occlusion, glass glare)
for (const rt of [composer.renderTarget1, composer.renderTarget2]) rt.depthTexture = new THREE.DepthTexture(rt.width, rt.height);
// 4x MSAA on the scene; the first thing given up if the frame rate struggles
let msaa = 4;
const setMsaa = (n) => { msaa = n; for (const rt of [composer.renderTarget1, composer.renderTarget2]) { rt.samples = n; rt.dispose(); } };
setMsaa(4);
composer.addPass(new RenderPass(scene, camera));
const lens = new LensPass(camera);
composer.addPass(lens);
composer.addPass(new OutputPass());
// bloom on the tone-mapped image so only genuinely bright things glow
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.5, 0.82);
composer.addPass(bloom);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, warmth: { value: 0.5 }, vig: { value: 0.9 }, fringe: { value: 1 }, flash: { value: 0 }, blink: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time, warmth, vig, fringe, flash, blink; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + time) * 43758.5453); }
    void main(){
      // lateral colour of a simple lens: red and blue land a little apart towards the edges
      vec2 dd = (vUv - 0.5) * dot(vUv - 0.5, vUv - 0.5) * 0.012 * fringe;
      vec3 c = vec3(texture2D(tDiffuse, vUv + dd).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - dd).b);
      // gentle film curve + split toning: warm highlights, teal-ish shadows
      float l = dot(c, vec3(0.299,0.587,0.114));
      c = mix(c, c * vec3(1.06, 1.0, 0.9), warmth * smoothstep(0.35, 1.0, l));
      c = mix(c, c * vec3(0.92, 1.0, 1.06), warmth * 0.6 * (1.0 - smoothstep(0.0, 0.35, l)));
      c = mix(vec3(l), c, 1.06);
      c = c * 1.03 - 0.008;
      vec2 d = vUv - 0.5; c *= 1.0 - vig * dot(d, d) * 0.9;
      // a hard knock: blood rushes to the edges of vision
      if (flash > 0.0) {
        float gl = flash * (0.12 + 0.88 * smoothstep(0.02, 0.38, dot(d, d)));
        c *= vec3(1.0, 1.0 - 0.3 * gl, 1.0 - 0.32 * gl); c += vec3(0.07, 0.0, 0.0) * gl;
      }
      // and on the worst ones the eyes shut for a moment: soft lids, the
      // upper one travelling further, both curving down to the temples
      if (blink > 0.0) {
        float e = 4.0 * d.x * d.x, gap = 1.0 - blink, soft = 0.09 + 0.06 * gap;
        float up = 0.45 - 0.05 * e + gap * (0.75 - 0.25 * e), lo = 0.45 - 0.05 * e - gap * (0.62 - 0.2 * e);
        float open = (1.0 - smoothstep(up - soft, up + soft, vUv.y)) * smoothstep(lo - soft, lo + soft, vUv.y);
        c *= open * open * (1.0 - 0.3 * blink);
      }
      c += (h(vUv * 931.7 + floor(time * 24.0)) - 0.5) * 0.028;
      gl_FragColor = vec4(c, 1.0);
    }`,
});
composer.addPass(grade);

// ------------------------------------------------------------------ state
const saved = (() => { try { return JSON.parse(localStorage.getItem('190sl-config') || '{}'); } catch { return {}; } })();
const cfg = Object.assign({ paint: 'DB 040', leather: 'Red', top: 'Beige canvas', hard: 'Body colour', whitewall: true, roof: 'open', start: 17, day: 12 }, saved);
const save = () => { try { localStorage.setItem('190sl-config', JSON.stringify(cfg)); } catch {} };
// crash damage persists between drives and visits
const DKEY = '190sl-damage';
const loadDamage = () => { try { return JSON.parse(localStorage.getItem(DKEY) || 'null') || { hits: [], pull: 0 }; } catch { return { hits: [], pull: 0 }; } };
const saveDamage = () => { try { localStorage.setItem(DKEY, JSON.stringify({ hits: car.damage.hits, pull: car.damage.pull })); } catch {} };
let dentT = 0, scrapeT = 0, saveDmgT = 0;

let world, car, vehicle, sky, audio, scen;
const keys = new Set();
let mode = 'loading'; // loading | garage | drive | paused
let mirror, marks, dust;
// the last hard knock, for the camera, the screen and the ears
const shock = { t: 99, sev: 0, dx: 0, dz: 0, chase: 0 };
const motionScale = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.2 : 1;
const head = { x: 0, z: 0, roll: 0, pitch: 0 };
let camMode = 'chase';
const CAMS = ['chase', 'cockpit', 'cinema', 'far'];
let lightsMode = 'auto';
let cluster, gloveClock, roundMap, dayIdx = 0, odo = 0;
let hideUI = false;

async function init() {
  status('Unpacking stone, tiles and earth…');
  await loadTextures(renderer);
  status('Drawing the coastline…'); await wait();
  world = new World(scene);
  status('Planting stone pines, cypress and lavender…'); await wait();
  scen = buildScenery(world, scene);
  status('Hanging the evening lights…'); await wait();
  sky = new DaySky(scene, renderer);
  sky.time = cfg.start;
  status('Polishing the chrome…'); await wait();
  car = new Car();
  scene.add(car.root);
  car.root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  applyConfig();
  car.state.fold = cfg.roof === 'soft' ? 0 : 1; car.state.hard = cfg.roof === 'hard' ? 0 : 1; car.state.win = cfg.roof === 'open' ? 0 : 1;
  car.setRoof(cfg.roof); car.applyRoof();
  vehicle = new Vehicle(world);
  mirror = new LiveMirror(car.mirrorGlass);
  marks = new TyreMarks(scene, world);
  dust = new Dust(scene);
  { const d = loadDamage(); if (d.hits.length) { status('Hammering out yesterday\'s dents…'); car.applyHits(d.hits); } car.damage = { hits: d.hits, pull: d.pull || 0 }; vehicle.pull = car.damage.pull; syncRepair(); }
  const startIdx = nearestRoadIndex(-330, coastZ(-330) - 50);
  vehicle.placeOnRoad(startIdx);
  audio = new Audio();
  audio.onTrack = (t) => { $('#track').textContent = t.title; $('#style').textContent = t.style; };
  cluster = new Cluster($('#cluster'));
  gloveClock = new GloveClock($('#clock'), sky, (t) => { sky.time = t; });
  roundMap = new RoundMap($('#map'), world, PLACES, HALF);
  syncRotary();
  buildGarageUI();
  status('Warming up the engine…'); await wait();
  // compile every shader before the first frame; in parallel where the browser allows it
  try { await renderer.compileAsync(scene, camera); } catch (e) { renderer.compile(scene, camera); }
  status('Prêt.');
  // warm-up render
  sky.update(0, new THREE.Vector3(vehicle.x, 0, vehicle.z));
  placeCar(0);
  updateCamera(0, true);
  composer.render();
  $('#loading').classList.add('done');
  mode = 'garage';
  $('#garage').classList.add('open');
  window.DONE = true;
  window.__g = { renderer, audio, vehicle, sky, world, car, scen, cfg, nearestRoadIndex, lens, marks, dust, shock, grade, setCam: (m) => { camMode = m; cineCam = null; }, tp: (x, z) => { vehicle.placeOnRoad(nearestRoadIndex(x, z)); placeCar(0); car.root.updateMatrixWorld(true); camYaw = vehicle.yaw; updateCamera(0.016, true); } };
}

function nearestRoadIndex(x, z) {
  let bi = 0, bd = 1e9;
  world.road.forEach((p, i) => { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; bi = i; } });
  return bi;
}

function applyConfig() {
  car.setPaint(PAINTS.find((p) => p.code === cfg.paint) || PAINTS[0]);
  car.setLeather(LEATHERS.find((l) => l.name === cfg.leather) || LEATHERS[0]);
  car.setSoftTop(SOFTTOPS.find((t) => t.name === cfg.top) || SOFTTOPS[0]);
  car.setHardtop(HARDTOPS.find((h) => h.name === cfg.hard) || HARDTOPS[0]);
  car.setWhitewall(cfg.whitewall);
  const L = (LEATHERS.find((l) => l.name === cfg.leather) || LEATHERS[0]).hex, P = (PAINTS.find((p) => p.code === cfg.paint) || PAINTS[0]).hex;
  setTheme({ leather: L, paint: P });
  document.documentElement.style.setProperty('--leather', L);
  document.documentElement.style.setProperty('--paint', P);
  save();
}

// ------------------------------------------------------------------ garage UI
function buildGarageUI() {
  const sw = (list, key, val, label) => list.map((it) => {
    const v = it[val];
    const hex = it.hex || (cfg.paint && (PAINTS.find((p) => p.code === cfg.paint) || {}).hex);
    return `<button class="chip${cfg[key] === v ? ' on' : ''}${it.metal ? ' metal' : ''}" data-k="${key}" data-v="${v}" style="--c:${hex || '#888'}" title="${label(it)}"><i></i><span>${label(it)}</span></button>`;
  }).join('');
  $('#paints').innerHTML = sw(PAINTS, 'paint', 'code', (p) => `${p.name}<small>${p.code}${p.special ? ' · special order' : ''}${p.metal ? ' · metallic' : ''}</small>`);
  $('#leathers').innerHTML = sw(LEATHERS, 'leather', 'name', (l) => `${l.name}<small>leather ${l.code}</small>`);
  $('#tops').innerHTML = sw(SOFTTOPS, 'top', 'name', (t) => t.name);
  $('#hards').innerHTML = sw(HARDTOPS, 'hard', 'name', (h) => h.name);
  $('#presets').innerHTML = PRESETS.map((p, i) => `<button class="preset key" data-i="${i}" style="--c:${PAINTS.find((x) => x.code === p.paint).hex};--l:${LEATHERS.find((x) => x.name === p.leather).hex}"><i></i>${p.name}</button>`).join('');
  syncControls();
}
function syncControls() {
  document.querySelectorAll('.chip').forEach((b) => b.classList.toggle('on', cfg[b.dataset.k] === b.dataset.v));
  document.querySelectorAll('[data-roof]').forEach((b) => b.classList.toggle('on', car.target.roof === b.dataset.roof));
  $('#ww').checked = cfg.whitewall;
  $('#start').value = cfg.start;
  $('#start-out').textContent = fmtTime(cfg.start);
  document.querySelectorAll('[data-day]').forEach((b) => b.classList.toggle('on', +b.dataset.day === cfg.day));
  if (cluster) syncRotary();
  const p = PAINTS.find((x) => x.code === cfg.paint);
  $('#paint-name').textContent = `${p.name} · ${p.de} · ${p.code}`;
  $('#hards').closest('section').style.opacity = 1;
}
document.addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (c) { cfg[c.dataset.k] = c.dataset.v; applyConfig(); syncControls(); if (c.dataset.k === 'hard' && car.target.roof !== 'hard') setRoof('hard'); if (c.dataset.k === 'top' && car.target.roof !== 'soft') setRoof('soft'); return; }
  const p = e.target.closest('.preset');
  if (p) { const pr = PRESETS[+p.dataset.i]; cfg.paint = pr.paint; cfg.leather = pr.leather; cfg.top = pr.top; applyConfig(); syncControls(); return; }
  const r = e.target.closest('[data-roof]');
  if (r) { setRoof(r.dataset.roof); return; }
  const d = e.target.closest('[data-day]');
  if (d) { cfg.day = +d.dataset.day; save(); syncControls(); return; }
});
$('#ww').addEventListener('change', (e) => { cfg.whitewall = e.target.checked; applyConfig(); });
$('#start').addEventListener('input', (e) => { cfg.start = +e.target.value; sky.time = cfg.start; save(); syncControls(); });
$('#go').addEventListener('click', () => startDriving());
$('#atelier-btn').addEventListener('click', () => openGarage());
$('#rnext').addEventListener('click', () => audio.next());
document.querySelectorAll('.keysrow button, .seg button').forEach((b) => b.classList.add('key'));
$('#k-roof').addEventListener('click', () => setRoof(car.cycleRoof()));
$('#k-cam').addEventListener('click', () => cycleCam());
$('#k-lights').addEventListener('click', () => cycleLights());
$('#help-btn').addEventListener('click', () => $('#help').classList.toggle('on'));
$('#help').addEventListener('click', () => $('#help').classList.remove('on'));
$('#rotary').addEventListener('click', () => cycleDay());
$('#k-box').addEventListener('click', () => toggleBox());
function toggleBox() { vehicle.auto = !vehicle.auto; if (vehicle.auto && vehicle.gear === 0) vehicle.gear = 1; toast(vehicle.auto ? 'Automatic gearbox' : 'Manual gearbox: E / Shift up, F / Ctrl down'); }
const DAYOPTS = [6, 12, 24, 48, 0];
function cycleDay() { cfg.day = DAYOPTS[(DAYOPTS.indexOf(cfg.day) + 1) % DAYOPTS.length]; save(); syncControls(); toast(cfg.day ? `A day lasts ${cfg.day} min` : 'Time stands still'); }
function syncRotary() { $('#day-lab').textContent = cfg.day ? String(cfg.day) : '∞'; }
function cycleCam() { camMode = CAMS[(CAMS.indexOf(camMode) + 1) % CAMS.length]; cineCam = null; toast({ chase: 'Chase camera', cockpit: 'Cockpit', cinema: 'Cinéma — roadside cameras', far: 'Wide chase' }[camMode]); }
function cycleLights() { lightsMode = { auto: 'on', on: 'off', off: 'auto' }[lightsMode]; $('#k-lights').classList.toggle('on', lightsMode === 'on'); toast(`Headlights: ${lightsMode}`); }
$('#rmute').addEventListener('click', () => toggleMusic());

function setRoof(m) {
  car.setRoof(m); cfg.roof = m; save(); syncControls();
  toast({ open: 'Top down — le vent dans les cheveux', soft: 'Soft top up', hard: 'Hardtop on' }[m]);
}
function startDriving() {
  audio.start();
  if (vehicle.gear === 0) vehicle.gear = 1;
  mode = 'drive';
  $('#garage').classList.remove('open');
  $('#hud').classList.add('on');
  toast('Bonne route ! Arrows / WASD to drive');
}
function openGarage() {
  mode = 'garage';
  $('#garage').classList.add('open');
  $('#hud').classList.remove('on');
  syncControls();
}
function toggleMusic() {
  audio.setMusic(!audio.musicOn);
  $('#rmute').classList.toggle('on', !audio.musicOn);
  toast(audio.musicOn ? 'Radio on' : 'Radio off');
}

let toastT;
function toast(t) {
  const el = $('#toast');
  el.textContent = t; el.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 2600);
}
const fmtTime = (t) => { const h = Math.floor(t) % 24, m = Math.floor((t % 1) * 60); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };

// ------------------------------------------------------------------ input
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' && e.target.type === 'range') return;
  const k = e.key.toLowerCase();
  keys.add(k);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (mode === 'loading') return;
  if (k === 'enter' && mode === 'garage') { startDriving(); return; }
  if (k === 'g' || k === 'escape') { if (mode === 'drive') openGarage(); else if (mode === 'garage' && k === 'g') startDriving(); return; }
  if (e.repeat) return;
  if (k === 'r') setRoof(car.cycleRoof());
  if (k === 'c') cycleCam();
  if (k === 'l') cycleLights();
  if (k === 't') cycleDay();
  if (k === 'n') audio.next();
  if (k === 'm') toggleMusic();
  if (k === 'h') { hideUI = !hideUI; document.body.classList.toggle('photo', hideUI); }
  if (k === 'b') { vehicle.placeOnRoad(world.roadQuery(vehicle.x, vehicle.z).i, Math.cos(vehicle.yaw - Math.atan2(world.road[world.roadQuery(vehicle.x, vehicle.z).i].tx, world.road[world.roadQuery(vehicle.x, vehicle.z).i].tz)) >= 0 ? 1 : -1); toast('Back on the road'); }
  if (k === 'e' || k === 'shift') { vehicle.shift(1); }
  if (k === 'f' || k === 'control') { vehicle.shift(-1); }
  if (k === 'x') toggleBox();
  if (k === '[') { sky.time = (sky.time + 23) % 24; }
  if (k === ']') { sky.time = (sky.time + 1) % 24; }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());
// touch controls
const touch = { steer: 0, gas: 0, brake: 0 };
document.querySelectorAll('[data-touch]').forEach((b) => {
  const k = b.dataset.touch;
  const on = (v) => (e) => { e.preventDefault(); if (k === 'left') touch.steer = v ? 1 : 0; if (k === 'right') touch.steer = v ? -1 : 0; if (k === 'gas') touch.gas = v; if (k === 'brake') touch.brake = v; b.classList.toggle('on', !!v); };
  b.addEventListener('pointerdown', on(1)); b.addEventListener('pointerup', on(0)); b.addEventListener('pointerleave', on(0)); b.addEventListener('pointercancel', on(0));
});
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
// look around with the mouse
let drag = null, look = { yaw: 0, pitch: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: look.yaw, pitch: look.pitch }; });
addEventListener('pointerup', () => { drag = null; });
addEventListener('pointermove', (e) => { if (!drag) return; look.yaw = drag.yaw - (e.clientX - drag.x) * 0.006; look.pitch = clamp(drag.pitch + (e.clientY - drag.y) * 0.004, -0.4, 0.8); });

function readInput() {
  const k = (...a) => a.some((x) => keys.has(x));
  return {
    throttle: k('w', 'arrowup', 'z') ? 1 : touch.gas,
    brake: k('s', 'arrowdown') ? 1 : touch.brake,
    steer: clamp((k('a', 'q', 'arrowleft') ? 1 : 0) - (k('d', 'arrowright') ? 1 : 0) + touch.steer, -1, 1),
    hand: k(' '),
  };
}

// ------------------------------------------------------------------ camera
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let camYaw = 0, cineCam = null, garageAng = 0.7;
// turn the vehicle's collisions into dents and scrapes on the body
function takeImpacts(dt) {
  dentT -= dt; scrapeT -= dt; saveDmgT -= dt;
  const list = vehicle.impacts; vehicle.impacts = [];
  if (!list.length) { if (saveDmgT < 0 && saveDmgT > -1) { saveDamage(); saveDmgT = -2; } return; }
  placeCar(0); car.root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(car.frame.matrixWorld).invert();
  const H = car.damage.hits;
  for (const im of list) {
    // contact height in the car's own frame: bumper-to-wing height
    const p = new THREE.Vector3(im.x, vehicle.y, im.z).applyMatrix4(inv).setY(0.4 + 0.22 * Math.random());
    const d = new THREE.Vector3(im.nx, 0, im.nz).transformDirection(inv);
    const r = (v) => Math.round(v * 1000) / 1000;
    if (im.scrape) {
      if (scrapeT > 0) continue;
      scrapeT = 0.08;
      const amt = Math.min(0.25, im.scrape / 60);
      if (!car.scrape(p, d, amt)) continue;
      if (audio) audio.scrape(amt);
      shock.chase = Math.max(shock.chase, 0.15);
      dust.emit(im.x, vehicle.y + 0.4, im.z, (Math.random() - 0.5), 0.5, (Math.random() - 0.5), 0, 0.25, 1.2);
      // fold nearby scrapes together so the saved list stays short
      const last = H[H.length - 1];
      if (last && last[6] && Math.hypot(last[0] - p.x, last[2] - p.z) < 0.12) last[6] = Math.min(1, last[6] + amt);
      else if (H.length < 400) H.push([r(p.x), r(p.y), r(p.z), r(d.x), r(d.z), 0, r(amt)]);
    } else {
      if (dentT > 0 || im.v < 2.5) continue;
      dentT = 0.25;
      const sev = Math.min(1, Math.max(0.06, (im.v - 2.5) / 16));
      if (!car.dent(p, d, sev)) continue;
      if (sev > shock.sev * Math.max(0, 1 - shock.t)) Object.assign(shock, { t: 0, sev, dx: d.x, dz: d.z });
      for (let k = 0; k < 6 + sev * 30; k++) dust.emit(im.x, vehicle.y + 0.3 + Math.random() * 0.4, im.z, (Math.random() - 0.5) * 3 + im.nx * 2, 0.4 + Math.random() * 1.6, (Math.random() - 0.5) * 3 + im.nz * 2, 0, 0.35 + Math.random() * 0.4, 1.5 + Math.random() * 1.5);
      if (audio) audio.crunch(sev);
      if (H.length < 400) H.push([r(p.x), r(p.y), r(p.z), r(d.x), r(d.z), r(sev), 0]);
      vehicle.pull = car.damage.pull;
      saveDamage();
      if (sev > 0.45) toast(sev > 0.8 ? 'Aïe ! That will need a panel beater' : 'Ouch — a fresh dent');
      syncRepair();
    }
  }
  saveDmgT = 0.5;
}
function repairCar() {
  car.repair(); vehicle.pull = 0; saveDamage(); syncRepair();
  toast('Carrosserie restored — like new from Sindelfingen');
}
function syncRepair() {
  const n = car.damage.hits.length, el = $('#repair');
  if (!el) return;
  el.disabled = !n;
  el.querySelector('em').textContent = n ? `${car.damage.hits.filter((h) => !h[6]).length} dents, ${car.damage.hits.filter((h) => h[6]).length} scrapes${Math.abs(car.damage.pull) > 0.01 ? ', steering pulls' : ''}` : 'not a scratch';
}
$('#repair').addEventListener('click', repairCar);

// ------------------------------------------------------------------ effects
const tmpV = new THREE.Vector3(), tmpW = new THREE.Vector3();
function updateFx(dt, lightsOn) {
  shock.t += dt; shock.chase = Math.max(0, shock.chase - dt * 2);
  const s = Math.sin(vehicle.yaw), c = Math.cos(vehicle.yaw), sp = Math.abs(vehicle.vx);
  const fwd = new THREE.Vector3(s, 0, c);
  // tyres: rubber from slides and locked wheels, ruts off the road
  const slide = clamp((vehicle.slip - 0.12) * 4, 0, 1) * clamp(sp / 6, 0, 1);
  const lock = smooth(0.82, 1, vehicle.brake) * clamp(sp / 5, 0, 1) * 0.8;
  const onRoad = 1 - vehicle.offroad, dirt = vehicle.offroad * clamp(sp / 2, 0, 1) * 0.6;
  const wheels = [[-DIM.trackF, DIM.axleF, 0], [DIM.trackF, DIM.axleF, 0], [-DIM.trackR, DIM.axleR, 1], [DIM.trackR, DIM.axleR, 1]].map(([lx, lz, rear]) => {
    const rubber = onRoad * Math.max(slide * (rear ? 1 : 0.7), lock, rear && vehicle.hand && sp > 3 ? 0.8 : 0);
    return { x: vehicle.x + lx * c + lz * s, z: vehicle.z - lx * s + lz * c, ax: c, az: -s, rubber, dirt, rear };
  });
  if (mode === 'drive') marks.update(wheels);
  // dust off the road, smoke from sliding rubber
  for (const w of wheels) {
    if (!w.rear) continue;
    const y = world.heightAt(w.x, w.z);
    const nd = dirt * sp * 1.1 * dt, ns = w.rubber * 26 * dt;
    for (let k = Math.floor(nd + Math.random()); k > 0; k--)
      dust.emit(w.x - fwd.x * 0.4, y + 0.15, w.z - fwd.z * 0.4, -fwd.x * sp * 0.18 + (Math.random() - 0.5) * 1.4, 0.5 + Math.random() * 0.9, -fwd.z * sp * 0.18 + (Math.random() - 0.5) * 1.4, 0, 0.5 + Math.random() * 0.4, 2.2 + Math.random() * 1.5);
    for (let k = Math.floor(ns + Math.random()); k > 0; k--)
      dust.emit(w.x - fwd.x * 0.3, y + 0.2, w.z - fwd.z * 0.3, (Math.random() - 0.5) * 0.8, 0.4 + Math.random() * 0.5, (Math.random() - 0.5) * 0.8, 1, 0.45 + Math.random() * 0.3, 1.4 + Math.random());
  }
  dust.update(dt, sky.env, renderer.domElement.height, camera.fov);

  // lens: the sun, and at night the lighthouse, village squares and the car's own lamps
  const src = [];
  const elev = THREE.MathUtils.radToDeg(Math.asin(sky.sunDir.y));
  const sunUp = smooth(-1.5, 3, elev);
  if (sunUp > 0) src.push({ pos: sky.sunDir, dir: true, size: 0.012, col: sky.sun.color.clone().multiplyScalar(5.5 * sunUp * lerp(1.25, 0.8, smooth(5, 40, elev))) });
  const night = sky.night;
  if (night > 0.05) {
    const lamps = (world.flares || []).map((f) => ({ ...f, d: f.pos.distanceTo(camera.position) })).filter((f) => f.d < 2500).sort((a, b) => a.d - b.d).slice(0, 4);
    for (const f of lamps) src.push({ pos: f.pos, size: f.size, tol: f.tol, col: f.col.clone().multiplyScalar(night * f.gain * 2.2) });
    const L = car.lampWorld(), toCam = (p) => tmpW.copy(camera.position).sub(p).normalize().dot(fwd);
    const brake = vehicle.brake > 0.1 && vehicle.vx > 0.2 ? 1 : 0;
    if (lightsOn) for (const p of L.head) src.push({ pos: p, size: 0.09, tol: 0.25, col: new THREE.Color(1, 0.93, 0.82).multiplyScalar(4 * smooth(0.2, 0.8, toCam(p))) });
    for (const p of L.tail) src.push({ pos: p, size: 0.05, tol: 0.2, col: new THREE.Color(1, 0.08, 0.03).multiplyScalar(((lightsOn ? 0.5 : 0) + brake * 1.6) * smooth(0.2, 0.8, -toCam(p))) });
  }
  lens.setSources(src);
  // dusty windscreen lit by a low sun, seen from the driver's seat
  if (camMode === 'cockpit' && mode === 'drive' && sunUp > 0) {
    const m = car.cab.matrixWorld;
    const glass = car.wsCorners.map((p) => { tmpV.copy(p).applyMatrix4(m).project(camera); return new THREE.Vector2(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5); });
    tmpV.copy(camera.position).addScaledVector(sky.sunDir, 1000).project(camera);
    const facing = smooth(0.05, 0.75, sky.sunDir.dot(fwd)) * (tmpV.z < 1 ? 1 : 0.4);
    lens.setVeil(facing * sunUp, sky.sun.color.clone().multiplyScalar(sky.sun.intensity * 0.7), new THREE.Vector2(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5), glass);
  } else lens.setVeil(0);
  // the headlamps' light hangs in the night air
  car.updateBeams(camera.position, lightsOn ? smooth(0.25, 0.95, night) : 0);
  // the interior mirror, live, only when we sit behind it
  if (camMode === 'cockpit' && mode === 'drive') mirror.update(renderer, scene, camera.position.clone());
  // the screen after a hard knock
  const S = shock.sev, t = shock.t;
  grade.uniforms.flash.value = S > 0.3 ? S * smooth(0, 0.06, t) * (1 - smooth(0.18, 0.95, t)) * lerp(0.4, 1, motionScale) * (camMode === 'cockpit' ? 1 : 0.5) : 0;
  grade.uniforms.blink.value = S > 0.75 && camMode === 'cockpit' ? smooth(0.06, 0.16, t) * (1 - smooth(0.35, 1.15, t)) : 0;
}

function placeCar(dt) {
  car.root.position.set(vehicle.x, vehicle.y, vehicle.z);
  car.root.rotation.set(-vehicle.pitch, vehicle.yaw, vehicle.roll, 'YXZ');
  car.body.rotation.set(vehicle.susp.pitch, 0, vehicle.susp.roll);
  car.body.position.y = vehicle.susp.h;
}
function updateCamera(dt, snap) {
  const p = car.root.position, f = new THREE.Vector3(Math.sin(vehicle.yaw), 0, Math.cos(vehicle.yaw));
  let want = new THREE.Vector3(), target = new THREE.Vector3();
  let fov = 55;
  car.driver.visible = true;
  camera.up.set(0, 1, 0);
  if (mode === 'garage') {
    garageAng += dt * 0.12;
    const a = vehicle.yaw + garageAng + look.yaw;
    want.set(p.x + Math.sin(a) * 6.8, p.y + 1.6 + look.pitch * 3, p.z + Math.cos(a) * 6.8);
    target.set(p.x, p.y + 0.6, p.z);
    fov = 38;
    snap = snap || false;
  } else if (camMode === 'cockpit') {
    const m = car.cab.matrixWorld;
    car.driver.visible = false;
    // The head is a mass on the neck: it swings out in bends, nods under
    // braking, and the road comes up through the seat.
    const k = 1 - Math.exp(-dt * 6), M = motionScale;
    head.x = lerp(head.x, clamp(-vehicle.ay * 0.0042, -0.05, 0.05) * M, k);
    head.z = lerp(head.z, clamp(-vehicle.ax * 0.0035, -0.025, 0.04) * M, k);
    head.roll = lerp(head.roll, clamp(-vehicle.ay * 0.0022, -0.03, 0.03) * M, k);
    head.pitch = lerp(head.pitch, clamp(vehicle.ax * 0.0025, -0.03, 0.02) * M, k);
    const sp = clamp(Math.abs(vehicle.vx) / 30, 0, 1), o = odo;
    const rough = (0.0009 + vehicle.offroad * 0.006) * sp * M * (Math.sin(o * 7.3) + 0.6 * Math.sin(o * 13.1 + 1) + 0.35 * Math.sin(o * 23.7 + 2));
    // a crash throws the head towards the obstacle, then back into the seat
    const t = shock.t, S = shock.sev * M;
    const fwd = S * (smooth(0, 0.11, t) * Math.exp(-Math.max(0, t - 0.11) * 5) - 0.35 * (t > 0.11 ? Math.sin((t - 0.11) * 13) * Math.exp(-(t - 0.11) * 5) : 0));
    const ex = head.x - shock.dx * fwd * 0.13, ez = head.z - shock.dz * fwd * 0.13;
    const nod = head.pitch + rough * 0.6 + shock.dz * fwd * 0.35;
    const roll = head.roll + rough * 0.4 - shock.dx * fwd * 0.25;
    want.set(0.33 + ex, 1.19 + rough - Math.abs(fwd) * 0.04, -0.57 + ez).applyMatrix4(m);
    target.set(0.33 + ex + Math.sin(look.yaw) * 10, 1.05 - (look.pitch + nod) * 10 + rough, -0.57 + ez + 10 * Math.cos(look.yaw)).applyMatrix4(m);
    camera.up.set(Math.sin(roll), Math.cos(roll), 0).transformDirection(m);
    camera.position.copy(want); camera.lookAt(target);
    camera.fov = 68; camera.updateProjectionMatrix();
    return;
  } else if (camMode === 'cinema') {
    const q = world.roadQuery(p.x, p.z);
    if (!cineCam || cineCam.pos.distanceTo(p) > 95 || cineCam.t > 14) {
      const R = world.road;
      const dirSign = Math.sign(vehicle.vx || 1) * (Math.cos(vehicle.yaw - Math.atan2(R[q.i].tx, R[q.i].tz)) >= 0 ? 1 : -1);
      let pos = null;
      for (let k = 0; k < 8 && !pos; k++) {
        const ahead = R[((q.i + dirSign * (30 + Math.floor(Math.random() * 25))) % R.length + R.length) % R.length];
        const side = Math.random() < 0.5 ? -1 : 1, off = 9 + Math.random() * 14;
        const x = ahead.x + ahead.nx * off * side, z = ahead.z + ahead.nz * off * side;
        if (!world.collide(x, z, 3) || k === 7) pos = new THREE.Vector3(x, Math.max(world.heightRaw(x, z), ahead.y) + 2.2 + Math.random() * 5, z);
      }
      cineCam = { pos, t: 0, fov: 22 + Math.random() * 18 };
    }
    cineCam.t += dt;
    camera.position.copy(cineCam.pos);
    camLook.lerp(new THREE.Vector3(p.x, p.y + 0.7, p.z), snap ? 1 : 1 - Math.exp(-dt * 6));
    camera.lookAt(camLook);
    camera.fov = cineCam.fov; camera.updateProjectionMatrix();
    return;
  } else {
    const far = camMode === 'far';
    const moveYaw = Math.abs(vehicle.vx) > 1 ? vehicle.yaw + Math.atan2(vehicle.vy, Math.abs(vehicle.vx)) * 0.5 * Math.sign(vehicle.vx) : vehicle.yaw;
    camYaw += Math.atan2(Math.sin(moveYaw - camYaw), Math.cos(moveYaw - camYaw)) * (snap ? 1 : 1 - Math.exp(-dt * 3.2));
    const back = vehicle.vx < -1 ? -1 : 1;
    const a = camYaw + look.yaw + (back < 0 ? Math.PI : 0);
    const dist = (far ? 11 : 6.4) + Math.abs(vehicle.vx) * 0.03;
    want.set(p.x - Math.sin(a) * dist, p.y + (far ? 3.6 : 1.85) + look.pitch * 4, p.z - Math.cos(a) * dist);
    // keep the camera out of houses and trees
    for (let k = 0; k < 6 && world.collide(want.x, want.z, 0.5); k++) want.lerp(new THREE.Vector3(p.x, want.y, p.z), 0.3);
    const gh = world.heightRaw(want.x, want.z) + 0.6;
    if (want.y < gh) want.y = gh;
    target.set(p.x + Math.sin(a) * 2.5, p.y + 0.95, p.z + Math.cos(a) * 2.5);
    fov = 52 + Math.min(14, Math.abs(vehicle.vx) * 0.25);
  }
  if (snap) { camPos.copy(want); camLook.copy(target); }
  else { camPos.lerp(want, 1 - Math.exp(-dt * 7)); camLook.lerp(target, 1 - Math.exp(-dt * 10)); }
  camera.position.copy(camPos);
  // impacts shake the chase camera, as if it were bolted to a following car
  const sh = (shock.sev * Math.exp(-shock.t * 6) + shock.chase) * motionScale * 0.3;
  if (sh > 0.002) {
    const tt = performance.now() * 0.001;
    camera.position.x += sh * Math.sin(tt * 47); camera.position.y += sh * 0.6 * Math.sin(tt * 53 + 1); camera.position.z += sh * Math.sin(tt * 41 + 2);
  }
  camera.lookAt(camLook);
  camera.fov = lerp(camera.fov, fov, snap ? 1 : 0.08); camera.updateProjectionMatrix();
  if (!drag) { look.yaw *= Math.exp(-dt * (mode === 'garage' ? 0.2 : 1.5)); look.pitch *= Math.exp(-dt * 1.5); }
}

// ------------------------------------------------------------------ HUD
function updateHeader() {
  let best = null, bd = 520;
  for (const p of PLACES) { const d = Math.hypot(p.x - vehicle.x, p.z - vehicle.z); if (d < bd) { bd = d; best = p; } }
  const name = best ? best.name : vehicle.y > 120 ? 'Route des Crêtes' : coastZ(vehicle.x) - vehicle.z < 420 ? 'Corniche du Soleil' : 'Arrière-pays';
  setText('#place', name.toUpperCase());
  setText('#box-lab', vehicle.auto ? 'A' : 'M');
  $('#k-roof').classList.toggle('on', car.target.roof !== 'open');
  $('#k-lights').classList.toggle('on', lightsMode === 'on');
  $('#k-cam').classList.toggle('on', camMode === 'cockpit');
}
const textCache = new Map();
function setText(sel, v) { if (textCache.get(sel) !== v) { textCache.set(sel, v); $(sel).textContent = v; } }

let lastPlace = null;
function checkPlaces() {
  for (const p of PLACES) {
    const d = Math.hypot(p.x - vehicle.x, p.z - vehicle.z);
    if (d < 160 && lastPlace !== p) { lastPlace = p; toast(p.kind === 'village' ? `Bienvenue à ${p.name}` : p.name); }
  }
}

// ------------------------------------------------------------------ loop
const clock = new THREE.Clock();
let fpsAcc = 0, fpsN = 0, hudT = 0;
function frame() {
  requestAnimationFrame(frame);
  if (mode === 'loading') return;
  const dt = Math.min(clock.getDelta(), 0.05);
  if (mode === 'drive') { vehicle.update(dt, readInput()); odo += Math.abs(vehicle.vx) * dt; }
  else vehicle.update(dt, { throttle: 0, brake: 0, steer: 0, hand: true });
  takeImpacts(dt);
  const prevT = sky.time;
  if (cfg.day > 0) sky.time = (sky.time + dt * (24 / (cfg.day * 60))) % 24;
  if (sky.time < prevT - 12) dayIdx++; else if (sky.time > prevT + 12) dayIdx = (dayIdx + 6) % 7;
  const focus = new THREE.Vector3(vehicle.x, vehicle.y, vehicle.z);
  sky.update(dt, focus);
  const lightsOn = lightsMode === 'on' || (lightsMode === 'auto' && sky.env.elev < 5);
  car.update(dt, { clock: sky.time, speed: vehicle.vx, steer: vehicle.steer, rpm: vehicle.rpm, lights: lightsOn ? 1 : 0, brake: vehicle.brake > 0.1 && vehicle.vx > 0.2 ? 1 : 0 });
  placeCar(dt);
  car.root.updateMatrixWorld(true);
  world.update(dt, sky.env);
  updateCamera(dt);
  updateFx(dt, lightsOn);
  car.contactShadow.material.opacity = 0.75 * (1 - sky.night * 0.6);
  grade.uniforms.time.value = (grade.uniforms.time.value + dt) % 100;
  grade.uniforms.warmth.value = lerp(0.45, 0.2, sky.night);
  bloom.strength = lerp(0.12, 0.5, sky.night);
  bloom.threshold = lerp(0.97, 0.72, sky.night);
  composer.render();
  if (audio) audio.updateCar(vehicle, car.state.fold > 0.9 && car.state.hard > 0.9, camMode === 'cockpit', 1 - sky.night);
  hudT += dt;
  if (mode === 'drive' && hudT > 0.05) {
    hudT = 0;
    cluster.draw(vehicle, { odo, lights: lightsOn, night: sky.env.elev < 5 && lightsMode !== 'off', brake: vehicle.hand });
    gloveClock.draw(dayIdx); roundMap.draw(vehicle); updateHeader(); checkPlaces();
  }
  // adaptive resolution
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 3) {
    const fps = fpsN / fpsAcc;
    if (fps < 38 && msaa > 0) setMsaa(0);
    else if (fps < 38 && pixelRatio > 0.7) { pixelRatio = Math.max(0.7, pixelRatio - 0.15); resize(); }
    else if (fps > 58 && pixelRatio >= Math.min(devicePixelRatio, 1.5) && msaa === 0) setMsaa(4);
    else if (fps > 58 && pixelRatio < Math.min(devicePixelRatio, 1.5)) { pixelRatio = Math.min(devicePixelRatio, 1.5, pixelRatio + 0.1); resize(); }
    fpsAcc = 0; fpsN = 0;
  }
}
function resize() {
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(innerWidth, innerHeight);
  composer.setPixelRatio(pixelRatio);
  composer.setSize(innerWidth, innerHeight);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

init().catch((e) => { console.error(e); status('Something went wrong: ' + e.message); });
frame();
