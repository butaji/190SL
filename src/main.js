import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { Rally, STAGES, bestTime, stamp } from './rally.js';
import { timingBoards } from './gate.js';
import { TyreEffects } from './tyres.js';
import { Rain } from './rain.js';
import { CarReflections } from './reflections.js';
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
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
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
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new OutputPass());
// bloom on the tone-mapped image so only genuinely bright things glow
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.5, 0.82);
composer.addPass(bloom);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, warmth: { value: 0.5 }, vig: { value: 0.52 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time, warmth, vig; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233)) + time) * 43758.5453); }
    void main(){
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      // gentle film curve + split toning: warm highlights, teal-ish shadows
      float l = dot(c, vec3(0.299,0.587,0.114));
      c = mix(c, c * vec3(1.06, 1.0, 0.9), warmth * smoothstep(0.35, 1.0, l));
      c = mix(c, c * vec3(0.92, 1.0, 1.06), warmth * 0.6 * (1.0 - smoothstep(0.0, 0.35, l)));
      c = mix(vec3(l), c, 1.015);
      c = c * 1.03 - 0.008;
      vec2 d = vUv - 0.5; c *= 1.0 - vig * dot(d, d) * 0.9;
      c += (h(vUv * 931.7) - 0.5) * 0.006;
      gl_FragColor = vec4(c, 1.0);
    }`,
});
composer.addPass(grade);

// ------------------------------------------------------------------ state
const saved = (() => { try { return JSON.parse(localStorage.getItem('190sl-config') || '{}'); } catch { return {}; } })();
const cfg = Object.assign({ handling: 'touring', volume: 70, engineVolume: 50, musicOn: true, weather: 'clear', paint: 'DB 040', leather: 'Red', top: 'Beige canvas', hard: 'Body colour', whitewall: true, roof: 'open', start: 17, day: 12 }, saved);
const save = () => { try { localStorage.setItem('190sl-config', JSON.stringify(cfg)); } catch {} };
// crash damage persists between drives and visits
const DKEY = '190sl-damage';
const loadDamage = () => { try { return JSON.parse(localStorage.getItem(DKEY) || 'null') || { hits: [], pull: 0 }; } catch { return { hits: [], pull: 0 }; } };
const saveDamage = () => { try { localStorage.setItem(DKEY, JSON.stringify({ hits: car.damage.hits, pull: car.damage.pull })); } catch {} };
let dentT = 0, scrapeT = 0, saveDmgT = 0;

const profiles = {
  Low:    { cube: 0, samples: 0, ratio: 1, shadow: 1024 },
  Medium: { cube: 128, samples: 0, ratio: 1.25, shadow: 2048 },
  High:   { cube: 256, samples: 4, ratio: 1.5, shadow: 2048 },
  Ultra:  { cube: 256, samples: 4, ratio: 2, shadow: 4096 },
};
let reflections, maxRatio, rain, tyres, boards, rally = null, route = -1;
function setQuality(name) {
  cfg.quality = name;
  const q = profiles[name];
  reflections.configure(q.cube);
  for (const target of [composer.renderTarget1, composer.renderTarget2]) {
    target.dispose();
    target.samples = Math.min(renderer.capabilities.maxSamples, q.samples);
  }
  const shadow = sky.sun.shadow;
  shadow.mapSize.setScalar(q.shadow);
  shadow.map?.dispose();
  shadow.map = null;
  maxRatio = Math.min(devicePixelRatio, q.ratio);
  pixelRatio = maxRatio;
  resize();
  document.querySelectorAll('[data-quality]').forEach(b => {
    b.classList.toggle('on', b.dataset.quality === name);
    b.setAttribute('aria-pressed', String(b.dataset.quality === name));
  });
}
$('#quality').addEventListener('click', e => {
  if (e.target.dataset.quality) { setQuality(e.target.dataset.quality); save(); }
});

let world, car, vehicle, sky, audio, scen;
const keys = new Set();
let mode = 'loading'; // loading | garage | drive | paused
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
  rain = new Rain(scene);
  boards = timingBoards(scene);
  tyres = new TyreEffects(scene);
  reflections = new CarReflections(renderer, scene, car);
  setQuality(Object.hasOwn(profiles, cfg.quality) ? cfg.quality :
    matchMedia('(pointer: coarse)').matches ? 'Low' : 'High');
  car.root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  applyConfig();
  car.state.fold = cfg.roof === 'soft' ? 0 : 1; car.state.hard = cfg.roof === 'hard' ? 0 : 1; car.state.win = cfg.roof === 'open' ? 0 : 1;
  car.setRoof(cfg.roof); car.applyRoof();
  vehicle = new Vehicle(world);
  { const d = loadDamage(); if (d.hits.length) { status('Hammering out yesterday\'s dents…'); car.applyHits(d.hits); } car.damage = { hits: d.hits, pull: d.pull || 0 }; vehicle.pull = car.damage.pull; syncRepair(); }
  const startIdx = nearestRoadIndex(-330, coastZ(-330) - 50);
  vehicle.placeOnRoad(startIdx);
  audio = new Audio();
  audio.onError = toast;
  audio.onTrack = updateRadio;
  audio.musicOn = cfg.musicOn;
  for (const key of ['volume', 'engineVolume']) {
    const slider = $('#' + key);
    slider.value = cfg[key];
    setVolume(key, +slider.value);
    slider.addEventListener('input', () => {
      setVolume(key, +slider.value);
      if (key === 'volume' && !audio.musicOn && cfg.volume) toggleMusic();
      save();
    });
  }
  updateRadio();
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
  mode = 'garage';
  updateCamera(0, true);
  composer.render();
  $('#loading').classList.add('done');
  $('#garage').classList.add('open');
  window.DONE = true;
  window.__g = { renderer, audio, vehicle, sky, world, car, scen, cfg, nearestRoadIndex, setCam: (m) => { camMode = m; cineCam = null; }, tp: (x, z) => { vehicle.placeOnRoad(nearestRoadIndex(x, z)); placeCar(0); car.root.updateMatrixWorld(true); camYaw = vehicle.yaw; updateCamera(0.016, true); } };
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
function routeMenu() {
  for (const button of document.querySelectorAll('[data-route]')) {
    const selected = Number(button.dataset.route) === route;
    button.classList.toggle('on', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  const stage = STAGES[route];
  const best = stage && bestTime(stage, cfg.weather);
  $('#route-info').textContent = stage
    ? stage.name + ' · ' + (stage.metres/1000).toFixed(1) + ' km · Gold ' + stamp(stage.gold) +
      (best ? ' · Best ' + stamp(best) : '') + ' · Pass each numbered gate. Tap the timer to restart.'
    : 'Explore the Riviera at your own pace.';
  $('#go').innerHTML = (stage ? 'START TRIAL' : 'EN ROUTE') + ' <span>↵</span>';
}
$('#routes').addEventListener('click', e => {
  if (e.target.dataset.route !== undefined) {
    route = Number(e.target.dataset.route);
    routeMenu();
  }
});
function syncControls() {
  routeMenu();
  vehicle.touring = cfg.handling !== 'sport';
  document.querySelectorAll('[data-handling]').forEach(b => {
    b.classList.toggle('on', cfg.handling === b.dataset.handling);
    b.setAttribute('aria-pressed', String(cfg.handling === b.dataset.handling));
  });
  document.querySelectorAll('[data-weather]').forEach(b => {
    b.classList.toggle('on', b.dataset.weather === cfg.weather);
    b.setAttribute('aria-pressed', String(b.dataset.weather === cfg.weather));
  });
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
  if (e.target.dataset.handling) {
    cfg.handling = e.target.dataset.handling;
    save(); syncControls(); return;
  }
  if (e.target.dataset.weather) {
    cfg.weather = e.target.dataset.weather;
    reflections.invalidate();
    save(); syncControls(); return;
  }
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
function cycleCam() { camMode = CAMS[(CAMS.indexOf(camMode) + 1) % CAMS.length]; cineCam = null; if (mode === 'drive') updateCamera(0, true); toast({ chase: 'Chase camera', cockpit: 'Cockpit', cinema: 'Cinéma — roadside cameras', far: 'Wide chase' }[camMode]); }
function cycleLights() { lightsMode = { auto: 'on', on: 'off', off: 'auto' }[lightsMode]; $('#k-lights').classList.toggle('on', lightsMode === 'on'); toast(`Headlights: ${lightsMode}`); }
$('#rmute').addEventListener('click', () => toggleMusic());

function setRoof(m) {
  car.setRoof(m); cfg.roof = m; save(); syncControls();
  toast({ open: 'Top down — le vent dans les cheveux', soft: 'Soft top up', hard: 'Hardtop on' }[m]);
}
function restartTrial() {
  const stage = STAGES[route];
  if (!stage) return;
  const start = nearestRoadIndex(stage.x, stage.z);
  rally = new Rally(world, stage, start, cfg.weather);
  vehicle.placeOnRoad(start);
  placeCar(0);
  car.root.updateMatrixWorld(true);
  reflections.invalidate();
  cineCam = null;
  updateCamera(0, true);
  toast('Accelerate to start · Pass every gate');
}
$('#timing').addEventListener('click', restartTrial);
function startDriving() {
  audio.start();
  if (vehicle.gear === 0) vehicle.gear = 1;
  mode = 'drive';
  look.yaw = look.pitch = 0;
  updateCamera(0, true);
  $('#garage').classList.remove('open');
  $('#hud').classList.add('on');
  if (route >= 0) restartTrial();
  else toast('Bonne route ! Arrows / WASD to drive');
}
function openGarage() {
  rally = null;
  mode = 'garage';
  hideUI = false;
  document.body.classList.remove('photo');
  look.yaw = look.pitch = 0;
  $('#garage').classList.add('open');
  $('#hud').classList.remove('on');
  syncControls();
}
function setVolume(key, percent) {
  cfg[key] = percent;
  $('#' + key + '-out').textContent = percent + '%';
  audio[key] = percent / 100;
  audio.updateVolume();
}
function updateRadio() {
  const track = TRACKS[audio.trackIdx];
  $('#track').textContent = audio.musicOn ? track.title : 'Radio off';
  $('#track').title = track.title;
  $('#style').textContent = audio.musicOn ? track.style : 'M · Resume';
  $('#needle').style.left = (8 + 84 * audio.trackIdx / (TRACKS.length - 1)) + '%';
  $('#rmute').classList.toggle('on', !audio.musicOn);
  $('#rmute').setAttribute('aria-pressed', String(!audio.musicOn));
}
function toggleMusic() {
  audio.setMusic(!audio.musicOn);
  cfg.musicOn = audio.musicOn;
  save();
  updateRadio();
  toast(audio.musicOn ? 'Radio on' : 'Radio off');
}
$('#rmute').addEventListener('wheel', e => {
  e.preventDefault();
  const slider = $('#volume');
  slider.value = clamp(+slider.value - 5 * Math.sign(e.deltaY), 0, 100);
  slider.dispatchEvent(new Event('input'));
  toast('Radio · ' + slider.value + '%');
}, { passive: false });

let toastT;
function toast(t) {
  const el = $('#toast');
  el.textContent = t; el.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 2600);
}
const fmtTime = (t) => { const h = Math.floor(t) % 24, m = Math.floor((t % 1) * 60); return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`; };

// ------------------------------------------------------------------ input
addEventListener('keydown', (e) => {
  if (mode === 'garage' && e.target.type === 'range' && e.key.startsWith('Arrow')) return;
  const k = e.key.toLowerCase();
  keys.add(k);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (mode === 'loading') return;
  if (e.repeat) return;
  if (k === 'enter' && mode === 'garage') { e.preventDefault(); startDriving(); return; }
  if (k === 'g' || k === 'escape') { if (mode === 'drive') openGarage(); else if (mode === 'garage' && k === 'g') startDriving(); return; }
  if (k === 'r') setRoof(car.cycleRoof());
  if (k === 'c') cycleCam();
  if (k === 'l') cycleLights();
  if (k === 't') cycleDay();
  if (k === 'n') audio.next();
  if (k === 'm') toggleMusic();
  if (k === 'h') { hideUI = !hideUI; document.body.classList.toggle('photo', hideUI); }
  if (k === 'y' && rally) restartTrial();
  if (k === 'b') recover();
  if (k === 'e' || k === 'shift') { vehicle.shift(1); }
  if (k === 'f' || k === 'control') { vehicle.shift(-1); }
  if (k === 'x') toggleBox();
  if (k === '[') { sky.time = (sky.time + 23) % 24; }
  if (k === ']') { sky.time = (sky.time + 1) % 24; }
});
function recover() {
  if (rally && !rally.finished) {
    rally.recover(vehicle);
    toast(rally.running ? 'Recovered · +3s' : 'At the start');
  } else {
    const q = world.roadQuery(vehicle.x, vehicle.z);
    const i = q.i < 0 ? nearestRoadIndex(vehicle.x, vehicle.z) : q.i;
    const point = world.road[i];
    vehicle.placeOnRoad(i, Math.cos(vehicle.yaw - Math.atan2(point.tx, point.tz)) >= 0 ? 1 : -1);
    toast('Back on the road');
  }
  reflections.invalidate();
  cineCam = null;
  placeCar(0);
  car.root.updateMatrixWorld(true);
  updateCamera(0, true);
}
$('#recover').addEventListener('click', recover);
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => {
  keys.clear();
  touch.left = touch.right = touch.gas = touch.brake = 0;
  drag = null;
  document.querySelectorAll('[data-touch]').forEach(b => b.classList.remove('on'));
});
// touch controls
const touch = { left: 0, right: 0, gas: 0, brake: 0 };
document.querySelectorAll('[data-touch]').forEach(b => {
  const key = b.dataset.touch;
  b.addEventListener('pointerdown', e => {
    e.preventDefault();
    b.setPointerCapture(e.pointerId);
    touch[key] = 1;
    b.classList.add('on');
  });
  b.addEventListener('lostpointercapture', () => {
    touch[key] = 0;
    b.classList.remove('on');
  });
});
if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('touch');
// look around with the mouse
let drag = null, look = { yaw: 0, pitch: 0 };
renderer.domElement.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, yaw: look.yaw, pitch: look.pitch }; });
addEventListener('pointerup', () => { drag = null; });
addEventListener('pointermove', (e) => { if (!drag) return; look.yaw = drag.yaw - (e.clientX - drag.x) * 0.006; look.pitch = clamp(drag.pitch + (e.clientY - drag.y) * 0.004, -0.4, 0.8); });

let allowGamepad = !!navigator.getGamepads;
function readInput() {
  const k = (...a) => a.some((x) => keys.has(x));
  let gamepad;
  if (allowGamepad) {
    try { gamepad = Array.from(navigator.getGamepads()).find(p => p?.mapping === 'standard'); }
    catch { allowGamepad = false; } // An embedded page may disallow controllers.
  }
  const stick = gamepad?.axes[0] || 0;
  const analog = -Math.sign(stick) * Math.max(0, Math.abs(stick) - 0.1) / 0.9;
  return {
    throttle: k('w', 'arrowup', 'z') ? 1 : Math.max(touch.gas, gamepad?.buttons[7]?.value || 0),
    brake: k('s', 'arrowdown') ? 1 : Math.max(touch.brake, gamepad?.buttons[6]?.value || 0),
    steer: clamp((k('a', 'q', 'arrowleft') ? 1 : 0) - (k('d', 'arrowright') ? 1 : 0) + touch.left - touch.right + analog, -1, 1),
    hand: k(' ') || gamepad?.buttons[0]?.pressed,
  };
}

// ------------------------------------------------------------------ camera
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let reversing = false, camYaw = 0, cineCam = null, garageAng = 0.78, zoom = 1;
renderer.domElement.addEventListener('wheel', e => {
  if (mode === 'garage') zoom = clamp(zoom * Math.exp(e.deltaY * 0.001), 0.42, 1.24);
});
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
      // fold nearby scrapes together so the saved list stays short
      const last = H[H.length - 1];
      if (last && last[6] && Math.hypot(last[0] - p.x, last[2] - p.z) < 0.12) last[6] = Math.min(1, last[6] + amt);
      else if (H.length < 400) H.push([r(p.x), r(p.y), r(p.z), r(d.x), r(d.z), 0, r(amt)]);
    } else {
      if (dentT > 0 || im.v < 2.5) continue;
      dentT = 0.25;
      const sev = Math.min(1, Math.max(0.06, (im.v - 2.5) / 16));
      if (!car.dent(p, d, sev)) continue;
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

function placeCar(dt) {
  car.root.position.set(vehicle.x, vehicle.y, vehicle.z);
  car.root.rotation.set(-vehicle.pitch, vehicle.yaw, vehicle.roll, 'YXZ');
  car.body.rotation.set(vehicle.susp.pitch, 0, vehicle.susp.roll);
  car.body.position.y = vehicle.susp.h;
  for (const w of car.wheels) w.pivot.position.y = w.restY + vehicle.travel[w.corner];
}
function updateCamera(dt, snap) {
  const p = car.root.position, f = new THREE.Vector3(Math.sin(vehicle.yaw), 0, Math.cos(vehicle.yaw));
  let want = new THREE.Vector3(), target = new THREE.Vector3();
  let fov = 55;
  car.driver.visible = mode !== 'garage';
  if (camera.view?.enabled && mode !== 'garage') camera.clearViewOffset();
  if (mode === 'garage') {
    if (!drag && zoom > 0.85 && !hideUI) garageAng += dt * 0.075;
    const a = vehicle.yaw + garageAng + look.yaw;
    const panel = !hideUI && innerWidth > 720 ? $('#garage').offsetWidth + 16 : 0;
    // Compose in the space beside the atelier, including on narrow laptops.
    const bottom = !hideUI && innerWidth <= 720 ? innerHeight * 0.61 : 0;
    camera.setViewOffset(innerWidth, innerHeight, -panel / 2, bottom / 2, innerWidth, innerHeight);
    const distance = 7.6;
    want.set(p.x + Math.sin(a) * distance, p.y + 1.28 + look.pitch * 2, p.z + Math.cos(a) * distance);
    target.set(p.x - f.x * 0.36, p.y + 0.65, p.z - f.z * 0.36);
    fov = THREE.MathUtils.radToDeg(2 * Math.atan(zoom * Math.max(0.167 * innerHeight / (innerHeight - bottom), 0.35 * innerHeight / (innerWidth - panel))));
    snap = true;
  } else if (camMode === 'cockpit') {
    const m = car.cab.matrixWorld;
    car.driver.visible = false;
    want.set(0.33, 1.19, -0.57).applyMatrix4(m);
    target.set(0.33 + Math.sin(look.yaw) * 10, 1.05 - look.pitch * 6, 10 * Math.cos(look.yaw)).applyMatrix4(m);
    camera.position.copy(want); camera.lookAt(target);
    camera.fov = 68; camera.updateProjectionMatrix();
    return;
  } else if (camMode === 'cinema') {
    const q = world.roadQuery(p.x, p.z);
    if (!cineCam || cineCam.pos.distanceTo(p) > 95 || cineCam.t > 14) {
      const R = world.road;
      const i = q.i < 0 ? nearestRoadIndex(p.x, p.z) : q.i;
      const dirSign = Math.sign(vehicle.vx || 1) * (Math.cos(vehicle.yaw - Math.atan2(R[i].tx, R[i].tz)) >= 0 ? 1 : -1);
      let pos = null;
      for (let k = 0; k < 8 && !pos; k++) {
        const ahead = R[((i + dirSign * (30 + Math.floor(Math.random() * 25))) % R.length + R.length) % R.length];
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
    camYaw += Math.atan2(Math.sin(moveYaw - camYaw), Math.cos(moveYaw - camYaw)) * (snap ? 1 : 1 - Math.exp(-dt * 5.6));
    const rearward = vehicle.gear === 0 && (reversing || vehicle.vx < -0.25);
    if (rearward !== reversing) { reversing = rearward; snap = true; }
    const back = reversing ? -1 : 1;
    const a = camYaw + look.yaw + (back < 0 ? Math.PI : 0);
    const dist = (far ? 11 : 6.85) + Math.abs(vehicle.vx) * 0.03;
    // Match the slope beneath the wheels. Keep the next bend in view on
    // descents and look slightly into a turn before the car completes it.
    const slope = Math.sin(vehicle.pitch) * Math.cos(a - vehicle.yaw);
    const lift = (far ? 3.6 : 2.06) + Math.min(0.56, Math.abs(vehicle.vx)*0.022);
    want.set(p.x - Math.sin(a) * dist, p.y + lift - slope * dist + look.pitch * 3, p.z - Math.cos(a) * dist);
    // keep the camera out of houses and trees
    for (let k = 0; k < 6 && world.collide(want.x, want.z, 0.5); k++) want.lerp(new THREE.Vector3(p.x, want.y, p.z), 0.3);
    const gh = world.heightRaw(want.x, want.z) + 0.6;
    if (want.y < gh) want.y = gh;
    const lead = a + clamp(vehicle.r * 0.35, -0.22, 0.22);
    target.set(p.x + Math.sin(lead) * 3.5, p.y + 0.64 + 3.5 * slope, p.z + Math.cos(lead) * 3.5);
    fov = 52 + Math.min(14, Math.abs(vehicle.vx) * 0.25);
  }
  if (snap) { camPos.copy(want); camLook.copy(target); }
  else { camPos.lerp(want, 1 - Math.exp(-dt * 7)); camLook.lerp(target, 1 - Math.exp(-dt * 10)); }
  camera.position.copy(camPos);
  camera.lookAt(camLook);
  camera.fov = lerp(camera.fov, fov, snap ? 1 : 1 - Math.exp(-dt * 5)); camera.updateProjectionMatrix();
  if (!drag && mode !== 'garage') { look.yaw *= Math.exp(-dt * 1.5); look.pitch *= Math.exp(-dt * 1.5); }
}

// ------------------------------------------------------------------ HUD
function updateHeader() {
  $('#place').hidden = !!rally;
  $('#timing').hidden = !rally;
  if (rally) {
    const time = stamp(rally.total);
    const title = rally.finished ? rally.medal + ' · ' + time : time + (rally.penalty ? ' (+' + rally.penalty + 's)' : '');
    setText('#timing strong', title);
    setText('#timing span', rally.finished ? 'Tap to retry · G for tours' :
      rally.running ? rally.paceNote(vehicle.vx) : 'Gold ' + stamp(rally.stage.gold));
  }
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
  const elapsed = clock.getDelta();
  // Resize before drawing. A resize clears the WebGL drawing buffer.
  fpsAcc += elapsed; fpsN++;
  if (fpsAcc > 3) {
    const fps = fpsN / fpsAcc;
    if (!hideUI && fps < 38 && pixelRatio > 0.85) { pixelRatio = Math.max(0.85, pixelRatio - 0.15); resize(); }
    else if (fps > 58 && pixelRatio < maxRatio) { pixelRatio = Math.min(maxRatio, pixelRatio + 0.1); resize(); }
    fpsAcc = 0; fpsN = 0;
  }
  const dt = Math.min(elapsed, 0.05);
  const x0 = vehicle.x, z0 = vehicle.z;
  world.wetness.value = cfg.weather === 'clear' ? 0 : 1;
  if (mode === 'drive') {
    const input = readInput();
    if (rally && !rally.running && !input.throttle) { input.hand = true; input.brake = 0; }
    vehicle.update(dt, input);
    odo += Math.abs(vehicle.vx) * dt;
  }
  else vehicle.update(dt, { throttle: 0, brake: 0, steer: 0, hand: true });
  if (rally) {
    const wasRunning = rally.running;
    const message = rally.update(dt, vehicle);
    if (!wasRunning && rally.running) $('#toast').classList.remove('on');
    if (message) toast(message);
  }
  boards(rally);
  takeImpacts(dt);
  const prevT = sky.time;
  if (cfg.day > 0) sky.time = (sky.time + dt * (24 / (cfg.day * 60))) % 24;
  if (sky.time < prevT - 12) dayIdx++; else if (sky.time > prevT + 12) dayIdx = (dayIdx + 6) % 7;
  const focus = new THREE.Vector3(vehicle.x, vehicle.y, vehicle.z);
  const raining = cfg.weather === 'rain';
  sky.update(dt, focus, raining);
  rain.update(dt, focus, raining, sky.night);
  tyres.update(dt, vehicle, world.wetness.value, sky.night, renderer.domElement.height);
  const lightsOn = lightsMode === 'on' || (lightsMode === 'auto' && (raining || sky.env.elev < 5));
  car.update(dt, { rain: raining, clock: sky.time, speed: vehicle.vx, steer: vehicle.steer, rpm: vehicle.rpm, lights: lightsOn ? 1 : 0, brake: (vehicle.gear === 0 && vehicle.auto ? vehicle.throttle : vehicle.brake) > 0.1 ? 1 : 0 });
  placeCar(dt);
  car.root.updateMatrixWorld(true);
  world.update(dt, sky.env);
  // Follow translation directly, leaving the camera springs to handle turns
  // and bumps. Otherwise smoothing pulls the camera back metres at speed.
  if (mode === 'drive' && (camMode === 'chase' || camMode === 'far')) {
    camPos.x += vehicle.x - x0; camPos.z += vehicle.z - z0;
    camLook.x += vehicle.x - x0; camLook.z += vehicle.z - z0;
  }
  updateCamera(dt);
  document.body.classList.toggle('cockpit', mode === 'drive' && camMode === 'cockpit');
  car.contactShadow.material.opacity = 0.75 * (1 - sky.night * 0.6);
  grade.uniforms.time.value = (grade.uniforms.time.value + dt) % 100;
  grade.uniforms.warmth.value = lerp(0.45, 0.2, sky.night);
  bloom.strength = lerp(0.12, 0.5, sky.night);
  bloom.threshold = lerp(0.97, 0.72, sky.night);
  reflections.update(sky.time, mode === 'drive' && camMode === 'cockpit');
  composer.render();
  if (audio) audio.updateCar(vehicle, car.state.fold > 0.9 && car.state.hard > 0.9, camMode === 'cockpit', 1 - sky.night);
  hudT += dt;
  if (mode === 'drive' && hudT > 0.05) {
    hudT = 0;
    cluster.draw(vehicle, { odo, lights: lightsOn, night: sky.env.elev < 5 && lightsMode !== 'off', brake: vehicle.hand });
    gloveClock.draw(dayIdx); roundMap.draw(vehicle, rally); updateHeader(); if (!rally) checkPlaces();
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
