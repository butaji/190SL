import './headlamps.js'; // before anything that brings in the shadow library
import { profiler, estimateBytes } from './performance.js';
import { sierra, overlooks, scrubland } from './sierra.js';
import { rideAlong, director } from './ride.js';
import { crush, damageSystems } from './damage.js';
import { Debris } from './debris.js';
import { PerformanceMeter, initialTier, tiers } from './quality.js';
import { configureShadows } from './shadows.js';
import { Traffic } from './traffic.js';
import { updateWind, wind } from './weather.js';
import { addOptics } from './optics.js';
import { LensPass, TyreMarks } from './fx.js';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { Collection, tours } from './souvenirs.js';
import { badges } from './badges.js';
import { TyreEffects } from './tyres.js';
import { Feel, AMOUNT } from './feel.js';
import { CarBatch } from './batch.js';
import { MODELS, modelOf } from './models.js';
import { Rain } from './rain.js';
import { carFrame } from './finish.js';
import { CarReflections } from './reflections.js';
import { Car, SHIFT, DIM } from './car.js';
import { patchProps } from './gi.js';
import { World, PLACES, coastZ, HALF } from './world.js';
import { buildScenery } from './scenery.js';
import { loadScans } from './scans.js';
import { DaySky } from './sky.js';
import { Vehicle } from './vehicle.js';
import { Audio, TRACKS } from './audio.js';
import { PAINTS, LEATHERS, SOFTTOPS, HARDTOPS, PRESETS } from './palette.js';
import { clamp, lerp, smooth } from './util.js';
import { terrainTiles, Roster } from './stream.js';
import { loadTextures, textureStream, TEX } from './pbr.js';
import { Cluster, GloveClock, RoundMap, setTheme } from './hud.js';
import { PhotoMode } from './photo.js';
import { lite, savedLevel, rememberLevel } from './device.js';

const $ = (s) => document.querySelector(s);
const wait = () => new Promise((r) => setTimeout(r, 16));
// let the loading screen actually repaint before the next blocking step
const paint = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
// Loading is a drive down the coast road: each stage is a stop, weighted by
// how long it really takes, and the car keeps creeping on during long waits.
const STAGES = [
  ['ATELIER', 'Downloading stone, tile and earth textures', 18],
  ['PINÈDE', 'Shaping the hills and planting the pines', 26],
  ['LUMIÈRES', 'Lighting the sky and the villages', 6],
  ['CHROME', 'Building the 190 SL', 20],
  ['MOTEUR', 'Preparing shaders for your graphics card', 25],
  ['DÉPART', 'Rolling out', 5],
];
const stageStart = STAGES.map((_, i) => STAGES.slice(0, i).reduce((a, s) => a + s[2], 0));
let stage = 0, stageFrac = 0, loadShown = 0;
const stopEls = STAGES.map(([name], i) => {
  const li = document.createElement('li');
  li.textContent = name;
  li.style.left = ((i + 1) / STAGES.length * 100) + '%'; // evenly spaced stops
  document.querySelector('#load-road .stops').appendChild(li);
  return li;
});
const loadAnim = () => {
  const finished = document.querySelector('#loading').classList.contains('done');
  // within a stage: real progress where we have it, otherwise ease towards 90% of it
  if (stageFrac < 0.9) stageFrac += (0.9 - stageFrac) * 0.004;
  if (finished) { stage = STAGES.length - 1; stageFrac = 1; loadShown = 100; }
  const target = stageStart[stage] + STAGES[stage][2] * stageFrac;
  loadShown += (target - loadShown) * 0.1;
  const p = Math.min(100, loadShown);
  // true (time-weighted) progress mapped onto the evenly spaced road
  let k = STAGES.length - 1;
  while (k > 0 && p < stageStart[k]) k--;
  const x = Math.min(100, (k + Math.min(1, (p - stageStart[k]) / STAGES[k][2])) / STAGES.length * 100);
  document.querySelector('#load-road .done').style.width = x + '%';
  document.querySelector('#load-road .car').style.left = x + '%';
  document.querySelector('#load-pct').textContent = Math.floor(p) + '\u2009%';
  document.querySelector('#load-road').setAttribute('aria-valuenow', Math.floor(p));
  stopEls.forEach((li, i) => { li.classList.toggle('passed', p >= stageStart[i] + STAGES[i][2] - 0.5); li.classList.toggle('here', i === stage); });
  if (!finished) requestAnimationFrame(loadAnim);
};
loadAnim();
// status(i): move to stage i; status(text): only change the caption
const status = (s) => {
  if (typeof s === 'number') { stage = Math.min(s, STAGES.length - 1); stageFrac = 0; loadShown = Math.max(loadShown, stageStart[stage]); s = STAGES[stage][1] + '…'; }
  document.querySelector('#load-step').textContent = s;
};
// texture downloads report real per-file progress
THREE.DefaultLoadingManager.onProgress = (url, done, total) => { if (stage === 0 && total) stageFrac = Math.max(stageFrac, Math.min(1, done / total)); };
// show any failure on the loading screen instead of leaving it waiting
const fail = (msg) => { if (!$('#loading').classList.contains('done')) $('#load-step').textContent = 'Something went wrong: ' + msg; };
addEventListener('error', (e) => fail(e.message || 'script error'));
addEventListener('unhandledrejection', (e) => fail(String(e.reason && e.reason.message || e.reason)));

// ------------------------------------------------------------------ renderer
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
let pixelRatio = Math.min(window.devicePixelRatio, 1.5);
renderer.setPixelRatio(pixelRatio);
renderer.setSize(innerWidth, innerHeight);
// Asking for a shader's error log makes the browser finish it on the spot,
// one after another. Only do that when debugging.
renderer.debug.checkShaderErrors = new URLSearchParams(location.search).has('debug');
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.55;
// Solid things first, then leaves and grass with holes in them, nearest first.
// A tablet's chip skips hidden solid surfaces for free, but a surface that may
// have holes has to be shaded to find out, so let the solid ones hide it.
renderer.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder ||
  (a.material.alphaTest > 0) - (b.material.alphaTest > 0) ||
  (a.material.alphaTest > 0 ? a.z - b.z : a.material.id - b.material.id || a.z - b.z) || a.id - b.id);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('#stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
// Run something over the whole scene, out of range plants included.
scene.userData.whole = (fn) => { world.roster?.restore(); fn(); world.roster?.update(); };
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.08, 40000);

camera.layers.enable(1);
let streamMaps;
const composer = new EffectComposer(renderer);
composer.setPixelRatio(1);
const scenePass=new RenderPass(scene,camera);
composer.addPass(scenePass);
const optics = addOptics(composer, camera);
// Everything the camera does to the light, in one step: lens flare, glare
// scattered in the glass, exposure, film curve and grading. Edges are
// smoothed last, straight to the screen.
const lens = new LensPass(camera, renderer);
lens.depth = () => optics.input.depthTexture;
composer.addPass(lens);
const grade = lens.mat;
optics.fxaa.needsSwap = false; // the scene must always land in the buffer with the depth
composer.addPass(optics.fxaa);
let updateShadows;
const stats=profiler(renderer,composer,()=>{
  let active=0;
  regions.get(world.desert).land.traverseVisible(o=>{
    if(o.isMesh) active+=o.isInstancedMesh?o.count:1;
  });
  const targets=[composer.readBuffer,composer.writeBuffer,optics.input,sky.envRT,
    reflections.mirror,reflections.target,...lens.glow];
  const bytes=estimateBytes(scene,targets,[...Object.values(TEX),optics.history],renderer);
  const {mb,goal}=profiles[activeTier];
  return {tier:activeTier,mb,goal,active,bytes,input:optics.input};
});

// ------------------------------------------------------------------ state
const saved = (() => { try { return JSON.parse(localStorage.getItem('190sl-config') || '{}'); } catch { return {}; } })();
const cfg = Object.assign({ handling: 'touring', motion: 'natural', volume: 70, engineVolume: 50, musicOn: true, weather: 'clear', model: '1957', paint: 'DB 040', leather: 'Red', top: 'Beige canvas', hard: 'Body colour', whitewall: true, roof: 'open', passenger: true, start: 17, day: 12 }, saved);
const save = () => { try { localStorage.setItem('190sl-config', JSON.stringify(cfg)); } catch {} };
// crash damage persists between drives and visits
const DKEY = '190sl-damage';
const loadDamage = () => { try { return JSON.parse(localStorage.getItem(DKEY) || 'null') || { hits: [], pull: 0 }; } catch { return { hits: [], pull: 0 }; } };
const saveDamage = () => { try { localStorage.setItem(DKEY, JSON.stringify(car.damage)); } catch {} };
let debris, dentT = 0, scrapeT = 0, saveDmgT = 0;
let marks;
// the last hard knock, for the camera, the screen and the ears
const shock = { t: 99, sev: 0, dx: 0, dz: 0, chase: 0 };
const motionScale = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.2 : 1;
const head = { x: 0, z: 0, roll: 0, pitch: 0 }, feel = new Feel();

// The reflection cube matches the sky's (256), so the car's shaders fit both.
const profiles = {
  Low: { detail: .65, mb: 300, goal: 30, cube: 256, samples: 0, ratio: 1.25, shadow: 1536 },
  Medium: { detail: .9, mb: 600, goal: 60, cube: 256, samples: 0, ratio: 1.5, shadow: 2048 },
  High: { detail: 1.1, mb: 1024, goal: 60, cube: 512, samples: 4, ratio: 1.5, shadow: 2048 },
  Ultra: { detail: 1.5, mb: 2048, goal: 60, cube: 512, samples: 4, ratio: 2, shadow: 4096 },
};
let reflections, rain, tyres, drawBadges, trails, run = null, route = 0;
let activeTier;
// the window can change size (a turned tablet, sliding browser bars) while
// the game is still loading, before setQuality() has run
let meter = new PerformanceMeter(0);
function setQuality(name) {
  cfg.quality = name;
  meter = new PerformanceMeter(savedLevel ?? initialTier(navigator.hardwareConcurrency || 6,
    navigator.deviceMemory || 8, matchMedia('(pointer: coarse)').matches,
    innerWidth*innerHeight*devicePixelRatio**2));
  applyTier();
}
function applyTier() {
  const name = cfg.quality === 'Auto' ? tiers[meter.level] : cfg.quality;
  const previous = profiles[activeTier];
  activeTier = name;
  streamMaps?.(tiers.indexOf(name),world.desert);
  const q = profiles[name];
  if (previous?.cube !== q.cube) reflections.configure(q.cube);
  updateShadows?.setSize?.(q.shadow);
  const samples=cfg.quality==='Auto' && meter.scale<1 ? 0 : Math.min(renderer.capabilities.maxSamples,q.samples);
  if (composer.readBuffer.samples !== samples) {
    // Resolve multisampling at the scene pass. The temporal pass copies
    // its output from the single-sample buffer into frame history.
    const target = composer.readBuffer;
    target.dispose();
    target.samples = samples;
  }
  const shadow = sky.sun.shadow;
  if (previous?.shadow !== q.shadow) {
    shadow.mapSize.setScalar(q.shadow);
    shadow.map?.dispose();
    shadow.map = null;
  }
  $('#v-picture').textContent = cfg.quality === 'Auto' ? 'Auto · ' + name : name;
  resize();
  document.querySelectorAll('[data-quality]').forEach(b => {
    b.classList.toggle('on', b.dataset.quality === cfg.quality);
    b.setAttribute('aria-pressed', String(b.dataset.quality === cfg.quality));
  });
}
$('#quality').addEventListener('click', e => {
  if (e.target.dataset.quality) { cfg.graphicsMode = e.target.dataset.quality; setQuality(cfg.graphicsMode); save(); }
});

let world, car, vehicle, sky, audio, scen;
const keys = new Set();
let mode = 'loading'; // loading | garage | drive | paused
let camMode = 'chase';
const CAMS = ['chase', 'cockpit', 'cinema', 'far'];
let lightsMode = 'auto';
let cluster, gloveClock, roundMap, dayIdx = 0, odo = 0, photo;
let hideUI = false;

const regions = new Map();
let places, shotDistance = 0, guided = false;
// The old region goes before the new one is built, so a tablet never holds both.
// Its materials wait in `retired`: the new region reuses many of their shaders.
let retired = [];
function landscape(desert) {
  for (const [key,r] of regions) if(key!==desert) {
    scene.remove(r.land);
    r.map.roster?.restore();
    const assets=new Set();
    r.land.traverse(o=>{
      if(o.isInstancedMesh) assets.add(o);
      if(o.geometry) assets.add(o.geometry);
      if(o.material) for(const mat of [o.material].flat()) {
        assets.add(mat);
        if(mat.map) assets.add(mat.map);
      }
    });
    for(const item of Object.values(TEX)) assets.delete(item);
    if(r.map.seaUniforms) assets.add(r.map.seaUniforms.depthTex.value);
    r.map.releaseTerrain();
    for(const asset of assets) asset.isMaterial ? retired.push(asset) : asset.dispose();
    regions.delete(key);
  }
  if (!regions.has(desert)) {
    const land = new THREE.Group();
    const map = new World(land, desert ? sierra : {});
    const scenery = desert ? scrubland(map,land) : buildScenery(map,land);
    if (!desert) scenery.traffic = new Traffic(map, land, scenery, map.roadQuery(scenery.port.x,scenery.port.z).i);
    terrainTiles(map);
    // Instance transforms live in the GPU buffers. Their parent matrices
    // are fixed, even as individual plants enter and leave the pool.
    land.traverse(o=>{
      if(o.isInstancedMesh) {o.updateMatrix(); o.matrixAutoUpdate=false;}
    });
    updateShadows?.register?.(land);
    regions.set(desert,{land,map,scenery});
    patchProps(land);
    scene.add(land);
  }
  streamMaps?.(tiers.indexOf(activeTier),desert);
  const region = regions.get(desert);
  world = region.map;
  scen = region.scenery;
  places = desert ? overlooks : PLACES;
  if (!desert && !trails) trails = tours.map(t => new Collection(world.road,nearestRoadIndex(t.x,t.z),t));
  if (vehicle) {
    vehicle.world = debris.world = world;
    vehicle.placeOnRoad(desert ? 0 : trails[0].start);
    roundMap = new RoundMap($('#map'),world,places,HALF);
    reflections.invalidate();
    sky.time = desert ? 6.7 : cfg.start;
    lastPlace = null;
    placeCar(0);
  }
}

function setGuided(on) {
  guided = on;
  document.body.classList.toggle('guided',guided);
  if (guided) $('#toast').classList.remove('on');
  $('#ride').textContent = on ? 'Take the wheel' : 'Ride along';
  $('#ride').setAttribute('aria-pressed',String(on));
  if (!on) {
    camYaw = vehicle.yaw;
    if (mode === 'drive') updateCamera(0,true);
  }
}
$('#ride').addEventListener('click',()=>setGuided(!guided));

// Compile the shaders of a list of objects, lit as they are in the scene, and
// wait for them without blocking. A material can be disposed meanwhile, when
// the player picks another region.
async function compile(objects) {
  const list = { traverse: (f) => objects.forEach(f), traverseVisible() {} };
  renderer.setRenderTarget(composer.readBuffer);
  let pending = [];
  try { pending = [...renderer.compile(list, camera, scene)]; } catch (e) { console.warn('shader warm-up', e); }
  renderer.setRenderTarget(null);
  // Without this extension three calls every shader ready at once, and the first
  // frame would stop to finish them all: finish them here, a few at a time.
  if (!renderer.extensions.has('KHR_parallel_shader_compile')) {
    let since = performance.now();
    for (const m of pending) {
      renderer.properties.get(m).currentProgram?.getUniforms();
      if (performance.now() - since > 60) { await new Promise((r) => setTimeout(r, 0)); since = performance.now(); }
    }
    return;
  }
  for (const end = performance.now() + 30000; pending.length && performance.now() < end;) {
    await new Promise((r) => setTimeout(r, 10));
    pending = pending.filter((m) => renderer.properties.get(m).currentProgram?.isReady() === false);
  }
}
// Everything drawable, split into what the camera sees now and the rest.
function drawables() {
  scene.updateMatrixWorld();
  camera.updateMatrixWorld();
  const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const seen = [], rest = [];
  const walk = (o, shown) => {
    shown &&= o.visible;
    if (o.material) (shown && (!o.frustumCulled || o.isSprite || view.intersectsObject(o)) ? seen : rest).push(o);
    for (const c of o.children) walk(c, shown);
  };
  scene.userData.whole(() => walk(scene, true));
  return { seen, rest };
}
// The first frame of a region, ready to be compiled and drawn.
function stageScene() {
  const origin = new THREE.Vector3(vehicle.x, vehicle.y, vehicle.z), detail = profiles[activeTier].detail, was = mode;
  world.updateTerrain(origin,detail);
  world.updateGroundCover?.(origin,detail);
  scen.traffic?.update(0,vehicle,0);
  sky.update(0, origin);
  placeCar(0);
  mode = 'garage'; // the camera of the menu
  updateCamera(0, true);
  mode = was;
  updateShadows();
}
// While the menu is open, prepare the shaders of everything out of sight, a
// few objects at a time. The reflections wait: they look in every direction.
let warm = false, started = false, warming = false;
async function warmUp(rest) {
  if (warming) return; // it goes on with the new region by itself
  warming = true;
  for (let region = null; region !== world; rest = drawables().rest) {
    region = world;
    const seen = new Set();
    const todo = rest.filter((o) => {
      const key = [o.material].flat().map((m) => m.uuid) + (o.isInstancedMesh ? '-many' : '');
      return !seen.has(key) && seen.add(key);
    });
    while (todo.length && region === world) {
      if (mode === 'loading') { await wait(); continue; }
      await compile(todo.splice(0, 6));
      await new Promise(requestAnimationFrame);
    }
  }
  warming = false;
  warm = true;
}
async function init() {
  status(0);
  await Promise.all([loadTextures(renderer), loadScans(renderer)]);
  status(1); await paint();
  landscape(route===3);
  status(2); await paint();
  sky = new DaySky(scene, renderer);
  sky.time = world.desert ? 6.7 : cfg.start;
  status(3); await paint();
  car = new Car();
  scene.add(car.root);
  rain = new Rain(scene);
  drawBadges = badges(scene);
  tyres = new TyreEffects(scene);
  marks = new TyreMarks(scene, world);
  reflections = new CarReflections(renderer, scene, car);
  setQuality(Object.hasOwn(profiles, cfg.graphicsMode) ? cfg.graphicsMode : 'Auto');
  car.root.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  applyConfig();
  car.state.fold = cfg.roof === 'soft' ? 0 : 1; car.state.hard = cfg.roof === 'hard' ? 0 : 1; car.state.win = cfg.roof === 'open' ? 0 : 1;
  car.setRoof(cfg.roof); car.applyRoof();
  car.batch = new CarBatch(car);
  vehicle = new Vehicle(world);
  debris = new Debris(scene,world);
  const savedDamage = loadDamage();
  if (savedDamage.hits?.length) {
    status('Restoring the bodywork as you left it…');
    car.applyHits(savedDamage.hits);
    Object.assign(car.damage,savedDamage);
    car.syncParts();
  }
  car.batch.join();
  syncRepair();
  vehicle.placeOnRoad(trails[0].start);
  if (car.damage.disabled) vehicle.rpm = 0;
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
  roundMap = new RoundMap($('#map'), world, places, HALF);
  syncRotary();
  buildGarageUI();
  updateShadows = configureShadows(scene,camera,sky);
  updateShadows.setSize?.(profiles[activeTier].shadow);
  photo = new PhotoMode({
    renderer, camera, scene, sky, composer: { render: () => composer.render() },
    car: () => car, vehicle: () => vehicle, world: () => world, mode: () => mode,
    tier: () => activeTier, shadows: (t) => updateShadows?.(t), audio: () => audio, toast,
  });
  window.__photo = photo;
  status(4); await paint();
  // Put the scene in its first-frame state, then compile every shader in
  // parallel. The composer's own buffer must be bound: shaders for the screen
  // differ (tone mapping, colour space) and would all be compiled twice.
  stageScene();
  mode = 'garage';
  const { seen, rest } = drawables();
  await compile(seen);
  status(5); await paint();
  composer.render();
  started = true;
  $('#loading').classList.add('done');
  $('#garage').classList.add('open');
  warmUp(rest).then(() => {
    streamMaps=textureStream(renderer,scene);
    streamMaps(tiers.indexOf(activeTier),world.desert);
  });
  window.DONE = true;
  window.__g = { TEX, rush() { warm = true; }, get probe() { return reflections; }, get trails(){return trails}, renderer, camera, audio, vehicle, sky, get world(){return world}, car, get scen(){return scen}, get traffic(){return scen.traffic}, cfg, nearestRoadIndex, setCam: (m) => { camMode = m; cineCam = null; }, tp: (x, z) => { vehicle.placeOnRoad(nearestRoadIndex(x, z)); placeCar(0); car.root.updateMatrixWorld(true); camYaw = vehicle.yaw; updateCamera(0.016, true); } };
}

function nearestRoadIndex(x, z) {
  let bi = 0, bd = 1e9;
  world.road.forEach((p, i) => { const d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; bi = i; } });
  return bi;
}

function applyConfig() {
  car.setModel(cfg.model);
  car.setPaint(PAINTS.find((p) => p.code === cfg.paint) || PAINTS[0]);
  car.setLeather(LEATHERS.find((l) => l.name === cfg.leather) || LEATHERS[0]);
  car.setSoftTop(SOFTTOPS.find((t) => t.name === cfg.top) || SOFTTOPS[0]);
  car.setHardtop(HARDTOPS.find((h) => h.name === cfg.hard) || HARDTOPS[0]);
  car.setWhitewall(cfg.whitewall);
  car.passenger.visible = !!cfg.passenger;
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
  $('#models').innerHTML = MODELS.map((m) => `<button data-model="${m.id}"><b>${m.name}</b><small>${m.note}</small></button>`).join('');
  $('#presets').innerHTML = PRESETS.map((p, i) => `<button class="preset" data-i="${i}" style="--c:${PAINTS.find((x) => x.code === p.paint).hex};--l:${LEATHERS.find((x) => x.name === p.leather).hex}"><i></i>${p.name}</button>`).join('');
  syncControls();
}
function showPostcard(el, trail, i) {
  const tour = trail.tour;
  el.hidden = false;
  el.style.setProperty('--enamel', tour.enamel);
  const heading = document.createElement('strong');
  heading.textContent = tour.name + ' · ' + String(i+1).padStart(2,'0') + ' / ' + tour.notes.length;
  const note = document.createElement('p');
  note.textContent = tour.notes[i];
  el.replaceChildren(heading, note);
}
let memoryTime = 0;
function routeMenu() {
  for (const button of document.querySelectorAll('[data-route]')) {
    const selected = Number(button.dataset.route) === route;
    button.classList.toggle('on', selected);
    button.setAttribute('aria-pressed', String(selected));
  }
  const trail = trails?.[route];
  $('#route-info').textContent = world.desert ? '11 km of desert and mountain bends, alone.' : trail
    ? trail.tour.title + ' & champagne to collect on the way · ' + trail.total + ' of ' + trail.tour.count
    : 'The whole Riviera, nothing to collect.';
  $('#album').hidden = true;
  $('#passport').hidden = !trail || !(trail.total || trail.cards.size);
  if (trail) {
    if (trail.cards.size) showPostcard($('#album'),trail,[...trail.cards].at(-1));
    $('#passport').style.setProperty('--enamel',trail.tour.enamel);
    $('#passport').replaceChildren(...Array.from({length:trail.tour.count/6},(_,i)=>{
      const mark = document.createElement('button');
      mark.disabled = !trail.cards.has(i);
      mark.onclick = () => showPostcard($('#album'), trail, i);
      const earned = trail.stars.has(i);
      const count = trail.items.slice(i*6,i*6+6).filter(p=>p.taken).length;
      mark.innerHTML = earned ? '<i class="star"></i>' : trail.cards.has(i) ? '<i class="card"></i>' : count ? count+'/6' : '·';
      mark.className = earned ? 'earned' : trail.cards.has(i) ? 'filled' : '';
      mark.title = 'Postcard '+(i+1)+' · '+(mark.disabled ? count+' of 6' : 'Read again');
      mark.setAttribute('aria-label',mark.title);
      return mark;
    }));
  }
  const action = world.desert ? 'DRIVE' : !trail ? 'DRIVE' : trail.complete ? 'DRIVE AGAIN' : trail.total ? 'RESUME' : 'DRIVE';
  $('#go').classList.toggle('stop', !!car.damage.disabled);
  $('#go').innerHTML = (car.damage.disabled ? 'REPAIR CAR' : action) + ' <span>ENTER</span>';
}
$('#routes').addEventListener('click', e => {
  if (e.target.dataset.route !== undefined && mode !== 'loading') {
    route = Number(e.target.dataset.route);
    if (mode === 'garage' && world.desert !== (route===3)) travel(route===3).catch((e) => fail(e.message));
    else routeMenu();
  }
});
// To another region: the road back on screen, and the same steps as at the
// start, so the page answers while the land is built and its shaders compile.
async function travel(desert) {
  const screen = $('#loading');
  mode = 'loading'; warm = false;
  loadShown = 0;
  screen.style.transition = 'none';
  screen.classList.remove('done');
  status(1); loadAnim(); await paint();
  landscape(desert);
  status(2); await paint();
  syncControls();
  stageScene();
  status(4); await paint();
  const { seen, rest } = drawables();
  await compile(seen);
  for (const material of retired.splice(0)) material.dispose();
  status(5); await paint();
  composer.render(); await paint(); // the picture is there before the road goes
  screen.style.transition = '';
  mode = 'garage';
  clock.getDelta();
  screen.classList.add('done');
  warmUp(rest);
}
function syncControls() {
  routeMenu();
  vehicle.touring = cfg.handling !== 'sport';
  document.querySelectorAll('[data-handling]').forEach(b => {
    b.classList.toggle('on', cfg.handling === b.dataset.handling);
    b.setAttribute('aria-pressed', String(cfg.handling === b.dataset.handling));
  });
  document.querySelectorAll('[data-motion]').forEach(b => {
    b.classList.toggle('on', cfg.motion === b.dataset.motion);
    b.setAttribute('aria-pressed', String(cfg.motion === b.dataset.motion));
  });
  $('#k-rain').classList.toggle('on', cfg.weather === 'rain');
  document.querySelectorAll('[data-weather]').forEach(b => {
    b.classList.toggle('on', b.dataset.weather === cfg.weather);
    b.setAttribute('aria-pressed', String(b.dataset.weather === cfg.weather));
  });
  document.querySelectorAll('.chip').forEach((b) => b.classList.toggle('on', cfg[b.dataset.k] === b.dataset.v));
  document.querySelectorAll('[data-roof]').forEach((b) => b.classList.toggle('on', car.target.roof === b.dataset.roof));
  document.querySelectorAll('[data-model]').forEach((b) => { const on = b.dataset.model === car.model.id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  $('#ww').checked = cfg.whitewall;
  $('#passenger').checked = !!cfg.passenger;
  const start = world.desert ? sky.time : cfg.start;
  $('#start').value = start;
  document.querySelectorAll('[data-day]').forEach((b) => b.classList.toggle('on', +b.dataset.day === cfg.day));
  if (cluster) syncRotary();
  const p = PAINTS.find((x) => x.code === cfg.paint);
  $('#v-paint').title = `${p.de} · ${p.code}`;
  const look = PRESETS.find((x) => x.paint === cfg.paint && x.leather === cfg.leather && x.top === cfg.top);
  const words = {
    paint: p.name, leather: cfg.leather, top: cfg.top, hard: cfg.hard, look: look ? look.name : 'Your own',
    roof: { open: 'Open', soft: 'Soft top', hard: 'Hardtop' }[car.target.roof],
    model: modelOf(cfg.model).name, ww: cfg.whitewall ? 'On' : 'Off', passenger: cfg.passenger ? 'On' : 'Off',
    time: fmtTime(start), day: cfg.day ? cfg.day + ' min' : 'Stopped',
    weather: { clear: 'Clear', rain: 'Rain', wet: 'After rain' }[cfg.weather],
    steer: cfg.handling === 'sport' ? 'Direct' : 'Assisted', motion: { calm: 'Low', natural: 'Normal', strong: 'High' }[cfg.motion],
    keys: 'Show', credits: 'Show',
  };
  for (const key in words) setText('#v-' + key, words[key]);
}
document.addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (c) { cfg[c.dataset.k] = c.dataset.v; applyConfig(); syncControls(); if (c.dataset.k === 'hard' && car.target.roof !== 'hard') setRoof('hard'); if (c.dataset.k === 'top' && car.target.roof !== 'soft') setRoof('soft'); return; }
  const p = e.target.closest('.preset');
  if (p) { const pr = PRESETS[+p.dataset.i]; cfg.paint = pr.paint; cfg.leather = pr.leather; cfg.top = pr.top; applyConfig(); syncControls(); return; }
  const y = e.target.closest('[data-model]');
  if (y) { cfg.model = y.dataset.model; if (modelOf(cfg.model).aero) cfg.roof = 'open'; applyConfig(); reflections.invalidate(); syncControls(); return; }
  if (e.target.dataset.handling) {
    cfg.handling = e.target.dataset.handling;
    save(); syncControls(); return;
  }
  if (e.target.dataset.motion) {
    cfg.motion = e.target.dataset.motion;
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
$('#passenger').addEventListener('change', (e) => { cfg.passenger = e.target.checked; applyConfig(); });
$('#ww').addEventListener('change', (e) => { cfg.whitewall = e.target.checked; applyConfig(); });
$('#start').addEventListener('input', (e) => { cfg.start = +e.target.value; sky.time = cfg.start; save(); syncControls(); });
$('#go').addEventListener('click', () => startDriving());
// Every cell shows its setting; pressing one opens the choices under its row,
// and only one is ever open.
const cells = [...document.querySelectorAll('.cell[data-cell]')];
function openCell(cell) {
  for (const c of cells) {
    const open = c === cell && c.getAttribute('aria-expanded') !== 'true', choice = $('#c-' + c.dataset.cell);
    c.setAttribute('aria-expanded', String(open));
    choice.hidden = !open;
    if (!open) continue;
    const row = [...c.parentNode.querySelectorAll('.cell')], i = row.indexOf(c);
    (row[i | 1] || c).after(choice);
    choice.scrollIntoView({ block: 'nearest' });
  }
}
cells.forEach((c) => c.addEventListener('click', () => openCell(c)));
$('#atelier-btn').addEventListener('click', () => openGarage());
$('#rnext').addEventListener('click', () => audio.next());
document.querySelectorAll('.keysrow button').forEach((b) => b.classList.add('key'));
$('#k-roof').addEventListener('click', () => setRoof(car.bareScreen ? 'soft' : car.cycleRoof()));
$('#k-cam').addEventListener('click', () => cycleCam());
$('#k-photo').addEventListener('click', () => photo?.toggle());
function toggleRain() {
  cfg.weather = cfg.weather === 'rain' ? 'clear' : 'rain';
  reflections.invalidate();
  save();
  syncControls();
  toast(cfg.weather === 'rain' ? 'Rain approaching' : 'Clearing skies');
}
$('#k-rain').addEventListener('click', toggleRain);
$('#k-lights').addEventListener('click', () => cycleLights());
$('#help-btn').addEventListener('click', () => $('#help').classList.toggle('on'));
$('#help').addEventListener('click', () => $('#help').classList.remove('on'));
$('#rotary').addEventListener('click', () => cycleDay());
$('#k-box').addEventListener('click', () => toggleBox());
function toggleBox() { vehicle.auto = !vehicle.auto; if (vehicle.auto && vehicle.gear === 0) vehicle.gear = 1; toast(vehicle.auto ? 'Automatic gearbox' : 'Manual gearbox: E / Shift up, F / Ctrl down'); }
const DAYOPTS = [6, 12, 24, 48, 0];
function cycleDay() { cfg.day = DAYOPTS[(DAYOPTS.indexOf(cfg.day) + 1) % DAYOPTS.length]; save(); syncControls(); toast(cfg.day ? `A day lasts ${cfg.day} min` : 'Time stands still'); }
function syncRotary() { $('#day-lab').textContent = cfg.day ? String(cfg.day) : 'STOP'; }
function cycleCam() { if (guided) setGuided(false); camMode = CAMS[(CAMS.indexOf(camMode) + 1) % CAMS.length]; cineCam = null; if (mode === 'drive') updateCamera(0, true); toast({ chase: 'Chase camera', cockpit: 'Cockpit', cinema: 'Cinéma — roadside cameras', far: 'Wide chase' }[camMode]); }
function cycleLights() { lightsMode = { auto: 'on', on: 'off', off: 'auto' }[lightsMode]; $('#k-lights').classList.toggle('on', lightsMode === 'on'); toast(`Headlights: ${lightsMode}`); }
$('#rmute').addEventListener('click', () => toggleMusic());

function setRoof(m) {
  if (car.bareScreen && m !== 'open') { toast('The Sport was sold without a roof'); return; }
  car.setRoof(m); cfg.roof = m; save(); syncControls();
  toast({ open: 'Top down — le vent dans les cheveux', soft: 'Soft top up', hard: 'Hardtop on' }[m]);
}
function findBadge() {
  if (!run || car.damage.disabled) return;
  run.chain = 0;
  if (run.complete) run.replay();
  vehicle.placeOnRoad(run.resumeIndex);
  const target = run.items.find(p=>!p.taken);
  const lane = world.roadQuery(target.x,target.z).side;
  const start = world.road[run.resumeIndex];
  vehicle.x = start.x+start.nx*lane;
  vehicle.z = start.z+start.nz*lane;
  vehicle.updateSuspension(0);
  placeCar(0);
  car.root.updateMatrixWorld(true);
  reflections.invalidate();
  cineCam = null;
  updateCamera(0, true);
  toast(run.tour.title + ' · Six for a postcard');
}
$('#collection').addEventListener('click', findBadge);
function startDriving() {
  if (car.damage.disabled) { repairCar(); return; }
  audio.start();
  if (vehicle.gear === 0) vehicle.gear = 1;
  mode = 'drive';
  look.yaw = look.pitch = 0;
  updateCamera(0, true);
  $('#garage').classList.remove('open');
  $('#hud').classList.add('on');
  run = trails?.[route];
  $('#ride').hidden = !world.desert;
  if (world.desert) {
    vehicle.placeOnRoad(0);
    placeCar(0);
    reflections.invalidate();
    camYaw = vehicle.yaw;
    shotDistance = 0;
    setGuided(false);
    updateCamera(0,true);
    toast('Drive or press V for a cinematic ride');
    return;
  }
  if (run) findBadge();
  else toast('Bonne route ! Arrows / WASD to drive');
}
function openGarage() {
  $('#memory').hidden = true;
  run = null;
  setGuided(false);
  debris.clear();
  mode = 'garage';
  vehicle.vx = vehicle.vy = vehicle.r = vehicle.slip = 0;
  vehicle.throttle = vehicle.brake = vehicle.ax = vehicle.ay = 0;
  vehicle.rpm = car.damage.disabled ? 0 : 820;
  vehicle.bump = 0;
  hideUI = false;
  document.body.classList.remove('photo');
  look.yaw = look.pitch = 0;
  $('#garage').classList.add('open');
  $('#hud').classList.remove('on');
  syncControls();
}
function setVolume(key, percent) {
  cfg[key] = percent;
  $('#v-' + { volume: 'radio', engineVolume: 'engine' }[key]).textContent = percent ? percent + '%' : 'Off';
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
let tabbed = false;
addEventListener('pointerdown', () => { tabbed = false; });
addEventListener('keydown', (e) => {
  if (mode === 'garage' && e.target.type === 'range' && e.key.startsWith('Arrow')) return;
  if(e.key==='F3') {
    e.preventDefault();
    if(!e.repeat) stats.toggle();
    return;
  }
  const k = e.key.toLowerCase();
  if (k === 'tab') tabbed = true;
  // a control reached with Tab answers to Space and Enter itself
  if (mode === 'garage' && (k === ' ' || k === 'enter') && tabbed && e.target.id !== 'go' && e.target.matches?.('#garage :is(button, input, a)')) return;
  keys.add(k);
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  if (mode === 'loading') return;
  if (e.repeat) return;
  if (photo.active) { if (photo.key(k)) e.preventDefault(); return; }
  if (k === 'p') { photo.toggle(); return; }
  if (k === 'enter' && mode === 'garage') { e.preventDefault(); startDriving(); return; }
  if (k === 'g' || k === 'escape') { if (mode === 'drive') openGarage(); else if (mode === 'garage' && k === 'g') startDriving(); return; }
  if (k === 'v' && !world.desert) toggleRain();
  if (k === 'r') setRoof(car.bareScreen ? 'soft' : car.cycleRoof());
  if (k === 'c') cycleCam();
  if (k === 'v' && mode==='drive' && world.desert) setGuided(!guided);
  if (k === 'l') cycleLights();
  if (k === 't') cycleDay();
  if (k === 'n') audio.next();
  if (k === 'm') toggleMusic();
  if (k === 'h') { hideUI = !hideUI; document.body.classList.toggle('photo', hideUI); }
  if (k === 'y' && run) findBadge();
  if (k === 'b') recover();
  if (k === 'e' || k === 'shift') { vehicle.shift(1); }
  if (k === 'f' || k === 'control') { vehicle.shift(-1); }
  if (k === 'x') toggleBox();
  if (k === '[') { sky.time = (sky.time + 23) % 24; }
  if (k === ']') { sky.time = (sky.time + 1) % 24; }
});
function recover() {
  if (car.damage.disabled) { openGarage(); return; }
  if (guided) setGuided(false);
  if (run) run.chain = 0;
  const q = world.roadQuery(vehicle.x, vehicle.z);
  const i = q.i < 0 ? nearestRoadIndex(vehicle.x, vehicle.z) : q.i;
  const point = world.road[i];
  vehicle.placeOnRoad(i, Math.cos(vehicle.yaw - Math.atan2(point.tx, point.tz)) >= 0 ? 1 : -1);
  toast('Back on the road');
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
let reach = 0;
for (const type of ['pointermove', 'pointerdown']) addEventListener(type, (e) => { if (!e.target.closest?.('.touchpad')) reach = performance.now(); });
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
    hand: k(' ') || gamepad?.buttons[0]?.pressed, pad: gamepad,
  };
}

// ------------------------------------------------------------------ camera
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let reversing = false, camYaw = 0, cineCam = null, garageAng = 2.15, zoom = 1;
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
  // Several contact circles can report the same strike in one frame.
  // Process the strongest normal impulse before lower energy contacts.
  list.sort((a,b) => b.v-a.v);
  const round = v => Math.round(v*1000)/1000;
  for (const im of list) {
    const width = im.width || 4;
    const p = im.lx === undefined
      ? new THREE.Vector3(im.x,vehicle.y,im.z).applyMatrix4(inv)
      : new THREE.Vector3(im.lx,0,im.lz-SHIFT);
    p.y = im.wall ? 0.44 : width < 1.3 ? 0.54 : 0.49;
    const d = im.dx === undefined ? new THREE.Vector3(im.nx,0,im.nz).transformDirection(inv)
      : new THREE.Vector3(im.dx,0,im.dz);
    p.set(round(p.x),p.y,round(p.z));
    d.set(round(d.x),0,round(d.z));
    if (im.scrape) {
      if (scrapeT > 0) continue;
      scrapeT = 0.12;
      const amt = round(Math.min(0.52,im.scrape/41));
      car.scrape(p,d,amt);
      if (audio) audio.scrape(amt);
      shock.chase = Math.max(shock.chase, 0.15);
      const last = H.at(-1);
      if (last?.[6] && Math.hypot(last[0]-p.x,last[2]-p.z)<0.1) last[6] = Math.min(3,last[6]+amt);
      else if (H.length < 320) H.push([p.x,p.y,p.z,d.x,d.z,0,amt]);
    } else {
      if (dentT > 0 || im.v < 2.5) continue;
      dentT = 0.16;
      const energy = crush(im.v,width);
      if (run) run.chain = 0;
      const sev = round(Math.min(1,Math.sqrt(energy)));
      car.dent(p,d,sev,false,width);
      if (sev > shock.sev * Math.max(0, 1 - shock.t)) Object.assign(shock, { t: 0, sev, dx: d.x, dz: d.z });
      if (audio) audio.crunch(sev);
      if (H.length < 400) H.push([p.x,p.y,p.z,d.x,d.z,sev,0,width]);
      const lost = damageSystems(car.damage,p.x,p.z,energy,width);
      for (const key of lost) debris.shed(car.parts[key],im,key);
      car.syncParts();
      saveDamage();
      if (car.damage.disabled) {
        vehicle.throttle = vehicle.rpm = 0;
        toast('Drive ended · Return to the Atelier');
      } else if (lost.length) toast('Parts lost · G to repair');
      else if (sev > 0.45) toast('Body damage · G to inspect');
    }
    syncRepair();
  }
  saveDmgT = 0.5;
}
function repairCar() {
  debris.clear();
  car.repair();
  vehicle.rpm = 820;
  saveDamage(); syncRepair(); routeMenu();
  toast('Repaired, like new from Sindelfingen');
}
function syncRepair() {
  vehicle.damage = car.damage;
  vehicle.pull = car.damage.pull;
  const failure = car.damage.disabled;
  $('#breakdown').hidden = !failure;
  $('#breakdown strong').textContent = failure;
  const n = car.damage.hits.length, el = $('#repair');
  if (!el) return;
  el.disabled = !n;
  const lost = car.damage.detached.length;
  const summary = [failure, lost && lost+' parts lost', car.damage.engine>0.15 && !failure && 'power loss',
    Math.abs(car.damage.pull)>0.01 && 'steering pulls'].filter(Boolean);
  el.querySelector('em').textContent = summary.join(' · ') || (n ? n+' body marks' : 'not a scratch');
}
$('#breakdown').addEventListener('click',openGarage);
$('#repair').addEventListener('click', repairCar);

function placeCar(dt) {
  car.root.position.set(vehicle.x, vehicle.y, vehicle.z);
  car.root.rotation.set(-vehicle.pitch, vehicle.yaw, vehicle.roll, 'YXZ');
  car.root.updateMatrix(); carFrame.value.copy(car.root.matrix).invert();
  const [fl,fr,rl,rr] = car.damage.wheels;
  const sag = Math.max(fl,fr,rl,rr);
  car.body.rotation.set(vehicle.susp.pitch+0.035*(fl+fr-rl-rr),0,vehicle.susp.roll+0.054*(fr+rr-fl-rl));
  car.body.position.y = vehicle.susp.h-0.045*sag;
  for (const w of car.wheels) w.pivot.position.y = w.restY + vehicle.travel[w.corner];
}
// Seen from outside nothing comes close to the lens. A nearer clip plane there
// wastes depth precision, and distant shutters and walls flicker through each other.
function setNear(near) {
  if (camera.near === near) return;
  camera.near = near; camera.updateProjectionMatrix();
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
  } else if (guided) {
    director(camera,world,vehicle,shotDistance);
    return;
  } else if (camMode === 'cockpit') {
    const m = car.cab.matrixWorld;
    car.driver.visible = false;
    // The head is a mass on the neck: it swings out in bends, nods under
    // braking, and the road comes up through the seat.
    const M = motionScale, F = feel.amount || 0, lat = feel.a.x, lon = feel.b.x;
    head.x = clamp(-lat * 0.0068 * F, -0.085, 0.085) + feel.sx * 0.0022;
    head.z = clamp(-lon * 0.0062 * F, -0.035, 0.075);
    head.roll = clamp(-lat * 0.0036 * F, -0.055, 0.055) + feel.sr * 0.002;
    head.pitch = clamp(lon * 0.0038 * F, -0.045, 0.025) + feel.sy * 0.002;
    const sp = clamp(Math.abs(vehicle.vx) / 30, 0, 1), o = odo;
    const rough = (0.0009 + vehicle.offroad * 0.006) * sp * M * // waves of 5 to 18 m: anything shorter is faster than the screen can show
      (Math.sin(o * 0.35) + 0.6 * Math.sin(o * 0.77 + 1) + 0.35 * Math.sin(o * 1.27 + 2));
    // a crash throws the head towards the obstacle, then back into the seat
    const t = shock.t, S = shock.sev * M;
    const fwd = S * (smooth(0, 0.11, t) * Math.exp(-Math.max(0, t - 0.11) * 5) - 0.35 * (t > 0.11 ? Math.sin((t - 0.11) * 13) * Math.exp(-(t - 0.11) * 5) : 0));
    const ex = head.x - shock.dx * fwd * 0.13, ez = head.z - shock.dz * fwd * 0.13;
    const nod = head.pitch + rough * 0.6 + shock.dz * fwd * 0.35;
    const roll = head.roll + rough * 0.4 - shock.dx * fwd * 0.25;
    want.set(0.33 + ex, 1.19 + rough - Math.abs(fwd) * 0.04, -0.57 + ez).applyMatrix4(m);
    const eyes = look.yaw + feel.turn * Math.min(1, F); // the eyes go to where the bend leads
    target.set(0.33 + ex + Math.sin(eyes) * 10, 1.05 - (look.pitch + nod) * 10 + rough, -0.57 + ez + 10 * Math.cos(eyes)).applyMatrix4(m);
    camera.up.set(Math.sin(roll), Math.cos(roll), 0).transformDirection(m);
    camera.position.copy(want); camera.lookAt(target);
    camera.up.set(0, 1, 0);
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
    const dist = (far ? 11 : 6.45) + Math.abs(vehicle.vx) * 0.03;
    // Match the slope beneath the wheels. Keep the next bend in view on
    // descents and look slightly into a turn before the car completes it.
    const slope = Math.sin(vehicle.pitch) * Math.cos(a - vehicle.yaw);
    const lift = (far ? 3.6 : 1.87) + Math.min(0.56, Math.abs(vehicle.vx)*0.022);
    want.set(p.x - Math.sin(a) * dist, p.y + lift - slope * dist + look.pitch * 3, p.z - Math.cos(a) * dist);
    // keep the camera out of houses and trees
    for (let k = 0; k < 6 && world.collide(want.x, want.z, 0.5); k++) want.lerp(new THREE.Vector3(p.x, want.y, p.z), 0.3);
    const gh = world.heightRaw(want.x, want.z) + 0.6;
    if (want.y < gh) want.y = gh;
    const lead = a + clamp(vehicle.r * 0.35, -0.22, 0.22);
    target.set(p.x + Math.sin(lead) * 3.5, p.y + 0.64 + 3.5 * slope, p.z + Math.cos(lead) * 3.5);
    fov = 49 + Math.min(14, Math.abs(vehicle.vx) * 0.25);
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
  if (mode === 'drive') feel.chase(camera, Math.cos(camYaw + look.yaw - vehicle.yaw) * (reversing ? -1 : 1));
  camera.fov = lerp(camera.fov, fov, snap ? 1 : 1 - Math.exp(-dt * 5)); camera.updateProjectionMatrix();
  if (!drag && mode !== 'garage') { look.yaw *= Math.exp(-dt * 1.5); look.pitch *= Math.exp(-dt * 1.5); }
}

// ------------------------------------------------------------------ HUD
function updateHeader() {
  $('#place').hidden = !!run;
  $('#collection').hidden = !run;
  if (run) {
    setText('#collection strong', run.total + ' / ' + run.tour.count + '  ·  ' + (run.complete ? 'Bravo !' : 'Souvenirs'));
    const beads = run.chain + ' of 6';
    const close = run.items.some(p=>!p.taken && Math.hypot(vehicle.x-p.x,vehicle.z-p.z)<80);
    setText('#collection span', run.complete ? 'Stars: '+run.stars.size+' · Tap to replay' :
      run.chain && close ? beads+'  ·  Stars: '+run.stars.size : 'Tap to find a souvenir');
  }
  let best = null, bd = 520;
  for (const p of places) { const d = Math.hypot(p.x - vehicle.x, p.z - vehicle.z); if (d < bd) { bd = d; best = p; } }
  const name = best ? best.name : world.desert ? 'Sierra del Sol' : vehicle.y > 120 ? 'Route des Crêtes' : coastZ(vehicle.x) - vehicle.z < 420 ? 'Corniche du Soleil' : 'Arrière-pays';
  setText('#place', name.toUpperCase());
  setText('#box-lab', vehicle.gear === 0 ? 'R' : vehicle.auto ? 'A' : 'M');
  $('#k-roof').classList.toggle('on', car.target.roof !== 'open');
  $('#k-lights').classList.toggle('on', lightsMode === 'on');
  $('#k-cam').classList.toggle('on', camMode === 'cockpit');
  // on the move the secondary controls step back until the hand reaches for them
  document.body.classList.toggle('quiet', Math.abs(vehicle.vx) > 6 && performance.now() - reach > 5000);
}
const textCache = new Map();
function setText(sel, v) { if (textCache.get(sel) !== v) { textCache.set(sel, v); $(sel).textContent = v; } }

let lastPlace = null;
function checkPlaces() {
  for (const p of places) {
    const d = Math.hypot(p.x - vehicle.x, p.z - vehicle.z);
    if (d < 160 && lastPlace !== p) { lastPlace = p; toast(p.kind === 'village' ? `Bienvenue à ${p.name}` : p.name); }
  }
}

// ------------------------------------------------------------------ effects
const tmpV = new THREE.Vector3(), tmpW = new THREE.Vector3();
function updateFx(dt, lightsOn) {
  shock.t += dt; shock.chase = Math.max(0, shock.chase - dt * 2);
  const s = Math.sin(vehicle.yaw), c = Math.cos(vehicle.yaw), sp = Math.abs(vehicle.vx);
  const fwd = tmpW.set(s, 0, c).clone();
  // tyres: rubber from slides and locked wheels, ruts off the road
  const slide = clamp((vehicle.slip - 0.12) * 4, 0, 1) * clamp(sp / 6, 0, 1);
  const lock = smooth(0.82, 1, vehicle.brake) * clamp(sp / 5, 0, 1) * 0.8;
  const onRoad = 1 - vehicle.offroad, dirt = vehicle.offroad * clamp(sp / 2, 0, 1) * 0.6;
  if (mode === 'drive') marks.update([[-DIM.trackF, DIM.axleF, 0], [DIM.trackF, DIM.axleF, 0], [-DIM.trackR, DIM.axleR, 1], [DIM.trackR, DIM.axleR, 1]].map(([lx, lz, rear]) => ({
    x: vehicle.x + lx * c + lz * s, z: vehicle.z - lx * s + lz * c, ax: c, az: -s, dirt,
    rubber: onRoad * Math.max(slide * (rear ? 1 : 0.7), lock, rear && vehicle.hand && sp > 3 ? 0.8 : 0),
  })));
  // lens: the sun, and at night the lighthouse, village squares and the car's own lamps
  const src = [];
  const elev = THREE.MathUtils.radToDeg(Math.asin(sky.sunDir.y));
  const sunUp = smooth(-1.5, 3, elev);
  if (sunUp > 0) src.push({ pos: sky.sunDir, dir: true, size: 0.012, col: sky.sun.color.clone().multiplyScalar(5.5 * sunUp * lerp(1.25, 0.8, smooth(5, 40, elev))) });
  const night = sky.night;
  if (night > 0.05) {
    const lamps = (world.flares || []).map((f) => ({ ...f, d: f.pos.distanceTo(camera.position) })).filter((f) => f.d < 2500).sort((a, b) => a.d - b.d).slice(0, 4);
    for (const f of lamps) src.push({ pos: f.pos, size: f.size, tol: f.tol, col: f.col.clone().multiplyScalar(night * f.gain * 2.2) });
    const L = car.lampWorld(), toCam = (p) => tmpV.copy(camera.position).sub(p).normalize().dot(fwd);
    const brake = vehicle.brake > 0.1 && vehicle.vx > 0.2 ? 1 : 0;
    if (lightsOn) for (const p of L.head) src.push({ pos: p, size: 0.09, tol: 0.25, col: new THREE.Color(1, 0.93, 0.82).multiplyScalar(4 * smooth(0.2, 0.8, toCam(p))) });
    for (const p of L.tail) src.push({ pos: p, size: 0.05, tol: 0.2, col: new THREE.Color(1, 0.08, 0.03).multiplyScalar(((lightsOn ? 0.35 : 0) + brake * 1.4) * smooth(0.2, 0.8, -toCam(p))) });
  }
  lens.setSources(src);
  // dusty windscreen lit by a low sun, seen from the driver's seat
  if (camMode === 'cockpit' && mode === 'drive' && !guided && sunUp > 0 && !car.bareScreen) {
    const m = car.cab.matrixWorld;
    const glass = car.wsCorners.map((p) => { tmpV.copy(p).applyMatrix4(m).project(camera); return new THREE.Vector2(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5); });
    tmpV.copy(camera.position).addScaledVector(sky.sunDir, 1000).project(camera);
    const facing = smooth(0.05, 0.75, sky.sunDir.dot(fwd)) * (tmpV.z < 1 ? 1 : 0.4);
    lens.setVeil(facing * sunUp, sky.sun.color.clone().multiplyScalar(sky.sun.intensity * 0.38), new THREE.Vector2(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5), glass);
  } else lens.setVeil(0);
  // the headlamps' light hangs in the night air
  car.updateBeams(camera.position, lightsOn ? smooth(0.25, 0.95, night) : 0);
  // the screen after a hard knock
  const S = shock.sev, t = shock.t;
  grade.uniforms.flash.value = S > 0.3 ? S * smooth(0, 0.06, t) * (1 - smooth(0.18, 0.95, t)) * lerp(0.4, 1, motionScale) * (camMode === 'cockpit' ? 1 : 0.5) : 0;
  grade.uniforms.blink.value = S > 0.75 && camMode === 'cockpit' ? smooth(0.06, 0.16, t) * (1 - smooth(0.35, 1.15, t)) : 0;
}

// ------------------------------------------------------------------ loop
const clock = new THREE.Clock();
let hudT = 0;
const focus=new THREE.Vector3();
// Safari rounds its clock to whole milliseconds, so equal frames look unequal
// and the world advances in uneven steps. Use the average frame time while
// frames stay close to it, and pay the difference back gradually.
let pace = 0, owed = 0;
function steady(elapsed) {
  if (Math.abs(elapsed - pace) > 0.004) { pace += (elapsed - pace) * 0.5; owed = 0; return elapsed; }
  pace += (elapsed - pace) * 0.05;
  owed += elapsed - pace;
  const paid = owed * 0.1;
  owed -= paid;
  return pace + paid;
}
function frame() {
  requestAnimationFrame(frame);
  if (mode === 'loading') return;
  const elapsed = clock.getDelta();
  if(document.hidden || !started) return;
  if (photo?.active) { setNear(0.08); photo.tick(); return; }
  stats.begin(elapsed);
  if (cfg.quality === 'Auto' && meter.sample(elapsed, document.hidden)) { applyTier(); rememberLevel(meter.level); }
  const dt = Math.min(steady(elapsed), 0.05);
  const x0 = vehicle.x, z0 = vehicle.z;
  world.wetness.value = cfg.weather === 'clear' ? Math.max(0,world.wetness.value-dt*.08) : 1;
  if (mode === 'drive') {
    const input = readInput();
    if (guided && (input.throttle || input.brake || input.steer || input.hand || !rideAlong(world,vehicle,dt))) setGuided(false);
    if (!guided) vehicle.update(dt, input);
    if (guided) {
      const q = world.roadQuery(vehicle.x,vehicle.z);
      shotDistance = (q.i+q.t)*2;
    }
    odo += Math.abs(vehicle.vx) * dt;
    feel.update(dt, vehicle, AMOUNT[cfg.motion] * motionScale);
    if (cfg.motion !== 'calm') feel.rumble(input.pad, dt, shock.sev * Math.exp(-shock.t * 5));
  }
  else vehicle.updateSuspension(dt);
  if (memoryTime>0 && (memoryTime-=dt)<=0) $('#memory').hidden = true;
  const hit = !car.damage.disabled && run?.collect(x0,z0,vehicle);
  if (hit) {
    audio.chime(run.chain,run.complete,hit.perfect);
    if (hit.postcard !== null) {
      showPostcard($('#memory'),run,hit.postcard);
      memoryTime = 5;
    }
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      $('#collection strong').animate([{transform:'scale(1.17)',color:'#fff'},{transform:'scale(1)'}],{duration:290});
    }
    if (run.complete) toast(run.tour.name + ' · Collection complete !');
    else if (hit.perfect) toast('Perfect six !  ·  Stars: '+run.stars.size+(run.magnetStart >= 0 ? '  ·  Magnet ×3' : ''));
    else if (run.total === 1) $('#toast').classList.remove('on');
  }
  drawBadges(dt,mode === 'garage' ? trails[route] : run,vehicle,hit,sky.night);
  takeImpacts(dt);
  debris.update(dt);
  const prevT = sky.time;
  if (guided && cfg.day > 0) {
    const lap = shotDistance/world.roadLen;
    sky.time = 6.7 + 14.15*smooth(0,1,lap);
  }
  else if (cfg.day > 0) sky.time = (sky.time + dt * (24 / (cfg.day * 60))) % 24;
  if (sky.time < prevT - 12) dayIdx++; else if (sky.time > prevT + 12) dayIdx = (dayIdx + 6) % 7;
  focus.set(vehicle.x,vehicle.y,vehicle.z);
  const raining = cfg.weather === 'rain';
  updateWind(dt,raining);
  sky.update(dt, focus, raining);
  if (world.desert && !raining) scene.fog.density = 0.00034;

  tyres.update(dt, vehicle, world.wetness.value, sky.night, renderer.domElement.height);
  const lightsOn = lightsMode === 'on' || (lightsMode === 'auto' && (raining || sky.env.elev < 5));
  car.update(dt, { distant: camera.position.distanceToSquared(focus)>24**2, wind: wind.value, lateral: vehicle.vy, yaw: vehicle.yaw, rain: raining, clock: sky.time, speed: vehicle.vx, steer: vehicle.steer + feel.kick, rpm: vehicle.rpm, lights: lightsOn ? 1 : 0, brake: (vehicle.gear === 0 && vehicle.auto ? vehicle.throttle : vehicle.brake) > 0.1 ? 1 : 0 });
  placeCar(dt);
  car.root.updateMatrixWorld(true);
  scen.traffic?.update(mode === 'drive' ? dt : 0, vehicle, sky.night);
  world.update(dt, sky.env);
  // Follow translation directly, leaving the camera springs to handle turns
  // and bumps. Otherwise smoothing pulls the camera back metres at speed.
  if (!guided && mode === 'drive' && (camMode === 'chase' || camMode === 'far')) {
    camPos.x += vehicle.x - x0; camPos.z += vehicle.z - z0;
    camLook.x += vehicle.x - x0; camLook.z += vehicle.z - z0;
  }
  updateCamera(dt);
  setNear(mode === 'drive' && (guided || camMode !== 'cockpit') ? 0.3 : 0.08);
  updateFx(dt, lightsOn);
  const detail=profiles[activeTier].detail;
  if (!world.roster) (world.roster = new Roster(regions.get(world.desert).land)).update();
  world.updateGroundCover?.(focus,detail,vehicle,camera.position);
  world.updateTerrain(camera.position,detail);
  rain.update(dt, camera.position, raining, sky.night, detail);
  document.body.classList.toggle('cockpit', mode === 'drive' && !guided && camMode === 'cockpit');
  car.contactShadow.material.opacity = 0.75 * (1 - sky.night * 0.6);
  grade.uniforms.time.value = (grade.uniforms.time.value + dt) % 100;
  grade.uniforms.warmth.value = lerp(0.45, 0.2, sky.night);
  // full contrast in daylight, gentler as the light goes
  grade.uniforms.punch.value = smooth(-2, 14, sky.env.elev) * (raining ? 0.6 : 1);
  grade.uniforms.glow.value = lerp(0.035, 0.075, sky.night);
  stats.mark('Reflections');
  if (warm) reflections.update(sky.time, mode === 'drive' && !guided && camMode === 'cockpit', activeTier, raining);
  const cinematic = mode === 'garage' || camMode === 'cinema';
  updateShadows(activeTier);
  optics.update(cinematic ? 0 : vehicle.vx, cinematic ? camera.position.distanceTo(car.root.position) : 0, sky);
  composer.render();
  stats.mark('HUD + audio');
  if (audio) audio.updateCar(vehicle, car.state.fold > 0.9 && car.state.hard > 0.9, camMode === 'cockpit', 1 - sky.night);
  hudT += dt;
  if (mode === 'drive' && !guided && hudT > 0.05) {
    hudT = 0;
    cluster.draw(vehicle, { odo, lights: lightsOn, night: sky.env.elev < 5 && lightsMode !== 'off', brake: vehicle.hand });
    gloveClock.draw(dayIdx); roundMap.draw(vehicle, run); updateHeader(); if (!run && !guided) checkPlaces();
  }
  stats.end();
}
function resize() {
  if (activeTier) {
    const maxRatio = activeTier === 'Ultra' && cfg.quality !== 'Auto'
      ? Math.min(2,Math.max(devicePixelRatio,Math.min(1.5,Math.sqrt(6000000/(innerWidth*innerHeight)))))
      : Math.min(devicePixelRatio, profiles[activeTier].ratio);
    const budget = [1400000,2300000,3500000,6000000][meter.level];
    pixelRatio = cfg.quality === 'Auto'
      ? Math.min(maxRatio,Math.sqrt(budget/(innerWidth*innerHeight)))*meter.scale : maxRatio;
  }
  const upscale=cfg.quality==='Auto' && meter.scale<1 && optics.temporal;
  const output=upscale ? pixelRatio/meter.scale : pixelRatio;
  renderer.setPixelRatio(output);
  renderer.setSize(innerWidth, innerHeight);
  // Composer sizes are integer drawing-buffer dimensions.
  composer.setSize(renderer.domElement.width,renderer.domElement.height);
  optics.resize(upscale?meter.scale:1);
  // below the screen's own density, sharpen the upscaled image a little
  grade.uniforms.sharp.value = output < devicePixelRatio - 0.2 ? clamp((devicePixelRatio - output) * 0.45, 0, 0.6) : activeTier === 'Low' ? 0 : 0.42;   // a lens this good leaves a crisp pixel
  grade.uniforms.px.value.set(1 / renderer.domElement.width, 1 / renderer.domElement.height);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);

init().catch((e) => { console.error(e); status('Something went wrong: ' + e.message); });
frame();
