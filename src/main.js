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

const $ = (s) => document.querySelector(s);
const wait = () => new Promise((r) => setTimeout(r, 16));
const status = (t) => { $('#load-step').textContent = t; };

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
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, warmth: { value: 0.5 }, vig: { value: 0.9 } },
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
      c = mix(vec3(l), c, 1.06);
      c = c * 1.03 - 0.008;
      vec2 d = vUv - 0.5; c *= 1.0 - vig * dot(d, d) * 0.9;
      c += (h(vUv * 931.7) - 0.5) * 0.028;
      gl_FragColor = vec4(c, 1.0);
    }`,
});
composer.addPass(grade);

// ------------------------------------------------------------------ state
const saved = (() => { try { return JSON.parse(localStorage.getItem('190sl-config') || '{}'); } catch { return {}; } })();
const cfg = Object.assign({ paint: 'DB 040', leather: 'Red', top: 'Beige canvas', hard: 'Body colour', whitewall: true, roof: 'open', start: 17, day: 12 }, saved);
const save = () => { try { localStorage.setItem('190sl-config', JSON.stringify(cfg)); } catch {} };

let world, car, vehicle, sky, audio, scen;
const keys = new Set();
let mode = 'loading'; // loading | garage | drive | paused
let camMode = 'chase';
const CAMS = ['chase', 'cockpit', 'cinema', 'far'];
let lightsMode = 'auto';
let hideUI = false;

async function init() {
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
  const startIdx = nearestRoadIndex(-330, coastZ(-330) - 50);
  vehicle.placeOnRoad(startIdx);
  audio = new Audio();
  audio.onTrack = (t) => { $('#track').textContent = t.title; $('#style').textContent = t.style; };
  drawMap();
  buildGarageUI();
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
  $('#presets').innerHTML = PRESETS.map((p, i) => `<button class="preset" data-i="${i}" style="--c:${PAINTS.find((x) => x.code === p.paint).hex};--l:${LEATHERS.find((x) => x.name === p.leather).hex}"><i></i>${p.name}</button>`).join('');
  syncControls();
}
function syncControls() {
  document.querySelectorAll('.chip').forEach((b) => b.classList.toggle('on', cfg[b.dataset.k] === b.dataset.v));
  document.querySelectorAll('[data-roof]').forEach((b) => b.classList.toggle('on', car.target.roof === b.dataset.roof));
  $('#ww').checked = cfg.whitewall;
  $('#start').value = cfg.start;
  $('#start-out').textContent = fmtTime(cfg.start);
  document.querySelectorAll('[data-day]').forEach((b) => b.classList.toggle('on', +b.dataset.day === cfg.day));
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
  $('#rmute').textContent = audio.musicOn ? 'Mute' : 'Play';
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
  if (k === 'c') { camMode = CAMS[(CAMS.indexOf(camMode) + 1) % CAMS.length]; toast({ chase: 'Chase camera', cockpit: 'Cockpit', cinema: 'Cinéma — roadside cameras', far: 'Wide chase' }[camMode]); cineCam = null; }
  if (k === 'l') { lightsMode = { auto: 'on', on: 'off', off: 'auto' }[lightsMode]; toast(`Headlights: ${lightsMode}`); }
  if (k === 't') { const opts = [6, 12, 24, 48, 0]; cfg.day = opts[(opts.indexOf(cfg.day) + 1) % opts.length]; save(); syncControls(); toast(cfg.day ? `A day lasts ${cfg.day} min` : 'Time stands still'); }
  if (k === 'n') audio.next();
  if (k === 'm') toggleMusic();
  if (k === 'h') { hideUI = !hideUI; document.body.classList.toggle('photo', hideUI); }
  if (k === 'b') { vehicle.placeOnRoad(world.roadQuery(vehicle.x, vehicle.z).i, Math.cos(vehicle.yaw - Math.atan2(world.road[world.roadQuery(vehicle.x, vehicle.z).i].tx, world.road[world.roadQuery(vehicle.x, vehicle.z).i].tz)) >= 0 ? 1 : -1); toast('Back on the road'); }
  if (k === 'e' || k === 'shift') { vehicle.shift(1); }
  if (k === 'f' || k === 'control') { vehicle.shift(-1); }
  if (k === 'x') { vehicle.auto = !vehicle.auto; if (vehicle.auto && vehicle.gear === 0) vehicle.gear = 1; toast(vehicle.auto ? 'Automatic gearbox' : 'Manual gearbox: E / Shift up, F / Ctrl down'); }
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
$('#t-roof').addEventListener('click', () => setRoof(car.cycleRoof()));
$('#t-cam').addEventListener('click', () => { camMode = CAMS[(CAMS.indexOf(camMode) + 1) % CAMS.length]; cineCam = null; });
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
  if (mode === 'garage') {
    garageAng += dt * 0.12;
    const a = vehicle.yaw + garageAng + look.yaw;
    want.set(p.x + Math.sin(a) * 6.8, p.y + 1.6 + look.pitch * 3, p.z + Math.cos(a) * 6.8);
    target.set(p.x, p.y + 0.6, p.z);
    fov = 38;
    snap = snap || false;
  } else if (camMode === 'cockpit') {
    const m = car.body.matrixWorld;
    car.driver.visible = false;
    want.set(0.33, 1.17, -0.48).applyMatrix4(m);
    target.set(0.33 + Math.sin(look.yaw) * 10, 1.05 - look.pitch * 6, 10 * Math.cos(look.yaw)).applyMatrix4(m);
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
  camera.lookAt(camLook);
  camera.fov = lerp(camera.fov, fov, snap ? 1 : 0.08); camera.updateProjectionMatrix();
  if (!drag) { look.yaw *= Math.exp(-dt * (mode === 'garage' ? 0.2 : 1.5)); look.pitch *= Math.exp(-dt * 1.5); }
}

// ------------------------------------------------------------------ HUD
const gauge = $('#gauge'), gx = gauge.getContext('2d');
function drawGauge() {
  const w = gauge.width, h = gauge.height, r = w / 2, kmh = Math.abs(vehicle.kmh);
  gx.clearRect(0, 0, w, h);
  const grd = gx.createRadialGradient(r, r * 0.8, 10, r, r, r);
  grd.addColorStop(0, '#f6eed8'); grd.addColorStop(1, '#dccca4');
  gx.fillStyle = grd; gx.beginPath(); gx.arc(r, r, r - 10, 0, 7); gx.fill();
  gx.lineWidth = 9; gx.strokeStyle = '#b9b3a6'; gx.beginPath(); gx.arc(r, r, r - 6, 0, 7); gx.stroke();
  gx.lineWidth = 2; gx.strokeStyle = '#7f7a70'; gx.beginPath(); gx.arc(r, r, r - 11, 0, 7); gx.stroke();
  gx.fillStyle = '#2a211b'; gx.strokeStyle = '#2a211b';
  gx.textAlign = 'center'; gx.textBaseline = 'middle';
  for (let v = 0; v <= 200; v += 10) {
    const a = Math.PI * 0.75 + (v / 200) * Math.PI * 1.5, major = v % 20 === 0;
    gx.lineWidth = major ? 3 : 1.5;
    gx.beginPath(); gx.moveTo(r + Math.cos(a) * (r - 18), r + Math.sin(a) * (r - 18)); gx.lineTo(r + Math.cos(a) * (r - (major ? 32 : 25)), r + Math.sin(a) * (r - (major ? 32 : 25))); gx.stroke();
    if (major) { gx.font = '600 15px Fraunces, Georgia, serif'; gx.fillText(v, r + Math.cos(a) * (r - 48), r + Math.sin(a) * (r - 48)); }
  }
  // rpm arc
  const rf = clamp(vehicle.rpm / 6500, 0, 1);
  gx.lineWidth = 5; gx.strokeStyle = vehicle.rpm > 5600 ? '#b3261e' : '#c8553d';
  gx.beginPath(); gx.arc(r, r, r - 62, Math.PI * 0.75, Math.PI * 0.75 + rf * Math.PI * 1.5); gx.stroke();
  gx.font = 'italic 13px Fraunces, Georgia, serif'; gx.fillStyle = '#5b5045';
  gx.fillText('km/h', r, r + 38);
  gx.font = '700 22px Fraunces, Georgia, serif'; gx.fillStyle = '#2a211b';
  gx.fillText(vehicle.gear === 0 ? 'R' : String(vehicle.gear), r, r + 62);
  gx.font = '600 10px Jost, sans-serif'; gx.fillStyle = '#7a6e62';
  gx.fillText(vehicle.auto ? 'AUTO' : 'MANUEL', r, r + 80);
  const a = Math.PI * 0.75 + (Math.min(kmh, 210) / 200) * Math.PI * 1.5;
  gx.strokeStyle = '#b3261e'; gx.lineWidth = 3.5; gx.lineCap = 'round';
  gx.beginPath(); gx.moveTo(r - Math.cos(a) * 14, r - Math.sin(a) * 14); gx.lineTo(r + Math.cos(a) * (r - 26), r + Math.sin(a) * (r - 26)); gx.stroke();
  gx.fillStyle = '#c9c2b2'; gx.beginPath(); gx.arc(r, r, 9, 0, 7); gx.fill();
  $('#kmh').textContent = Math.round(kmh);
}

const mapC = $('#map'), mx = mapC.getContext('2d');
let mapImg;
function drawMap() {
  const S = 360, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d');
  const toPx = (wx) => ((wx + HALF) / (2 * HALF)) * S;
  const img = x.createImageData(S, S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const wx = -HALF + (i / S) * 2 * HALF, wz = -HALF + (j / S) * 2 * HALF, h = world.heightRaw(wx, wz);
    let r, g, b;
    if (h < 0.2) { const d = clamp(-h / 25, 0, 1); r = lerp(150, 92, d); g = lerp(205, 160, d); b = lerp(214, 196, d); }
    else { const t = clamp(h / 300, 0, 1); r = lerp(244, 214, t); g = lerp(232, 205, t); b = lerp(196, 168, t); if (((i + j) % 5 === 0) && t > 0.4) { r -= 12; g -= 12; } }
    const k = (j * S + i) * 4; img.data[k] = r; img.data[k + 1] = g; img.data[k + 2] = b; img.data[k + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const path = () => { x.beginPath(); world.road.forEach((p, i) => (i ? x.lineTo : x.moveTo).call(x, toPx(p.x), toPx(p.z))); x.closePath(); };
  path(); x.strokeStyle = '#7a1d14'; x.lineWidth = 6; x.stroke();
  path(); x.strokeStyle = '#f2c230'; x.lineWidth = 3.5; x.stroke();
  x.font = 'italic 600 13px Fraunces, Georgia, serif'; x.fillStyle = '#3a2a22'; x.textAlign = 'center';
  for (const p of PLACES) { const px = toPx(p.x), pz = toPx(p.z); x.fillStyle = '#b3261e'; x.beginPath(); x.arc(px, pz, 4, 0, 7); x.fill(); x.fillStyle = '#2b2019'; x.fillText(p.name, clamp(px, 70, S - 70), pz + (p.kind === 'coast' ? -10 : 16)); }
  x.font = 'italic 16px Fraunces, Georgia, serif'; x.fillStyle = '#3e6f86'; x.fillText('Mer Méditerranée', S / 2, S - 18);
  mapImg = c;
}
function updateMap() {
  const w = mapC.width;
  mx.clearRect(0, 0, w, w);
  mx.drawImage(mapImg, 0, 0, w, w);
  const px = ((vehicle.x + HALF) / (2 * HALF)) * w, pz = ((vehicle.z + HALF) / (2 * HALF)) * w;
  mx.save(); mx.translate(px, pz); mx.rotate(-vehicle.yaw + Math.PI);
  mx.fillStyle = '#1d2a4a'; mx.strokeStyle = '#fff'; mx.lineWidth = 2;
  mx.beginPath(); mx.moveTo(0, -9); mx.lineTo(6, 7); mx.lineTo(0, 3); mx.lineTo(-6, 7); mx.closePath(); mx.fill(); mx.stroke();
  mx.restore();
}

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
  if (mode === 'drive') vehicle.update(dt, readInput());
  else vehicle.update(dt, { throttle: 0, brake: 0, steer: 0, hand: true });
  if (cfg.day > 0) sky.time = (sky.time + dt * (24 / (cfg.day * 60))) % 24;
  const focus = new THREE.Vector3(vehicle.x, vehicle.y, vehicle.z);
  sky.update(dt, focus);
  const lightsOn = lightsMode === 'on' || (lightsMode === 'auto' && sky.env.elev < 5);
  car.update(dt, { speed: vehicle.vx, steer: vehicle.steer, rpm: vehicle.rpm, lights: lightsOn ? 1 : 0, brake: vehicle.brake > 0.1 && vehicle.vx > 0.2 ? 1 : 0 });
  placeCar(dt);
  car.root.updateMatrixWorld(true);
  world.update(dt, sky.env);
  updateCamera(dt);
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
    drawGauge(); updateMap(); checkPlaces();
    $('#clock').textContent = fmtTime(sky.time);
    $('#sunmoon').className = sky.env.elev > -2 ? 'sun' : 'moon';
  }
  // adaptive resolution
  fpsAcc += dt; fpsN++;
  if (fpsAcc > 3) {
    const fps = fpsN / fpsAcc;
    if (fps < 38 && pixelRatio > 0.7) { pixelRatio = Math.max(0.7, pixelRatio - 0.15); resize(); }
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
