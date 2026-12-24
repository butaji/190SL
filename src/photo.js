// Photo mode: stop the car, freeze the day, and take one accumulated still.
//
// A shot is N raw renders of the scene, each with its own sub-pixel jitter
// (anti-aliasing), lens position (depth of field), sun direction inside a
// widened solar disc (soft shadows) and, for every third sample, a
// shadow-casting "sky" light drawn from the cosine-weighted hemisphere that
// carries the ambient light (sky occlusion). The samples are averaged in
// linear HDR, then tone mapped with the live exposure and curve.
import * as THREE from 'three';
import { clamp, lerp } from './util.js';

const STOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16];
const QUALITY_SAMPLES = { Low: 64, Medium: 64, High: 128, Ultra: 256 };
const FOCAL = { min: 28, max: 135 };
const SENSOR_H = 24;             // mm, full-frame height; vertical fov = 2 atan(12 / f)
const COC = 0.00003;             // circle of confusion, m, for the depth readout
const SUN_CONE = 1.2 * Math.PI / 180; // widened solar disc (true sun is ~0.27 deg)
const SKY_SHARE = 1 / 3;         // share of samples that carry the sky light
const PIVOT_LIFT = 0.6;          // orbit around the middle of the car, m

const EPS = 1e-6;

// low-discrepancy sequence: spreads samples evenly over the lens, pixel and sun
function halton(i, base) {
  let f = 1, r = 0;
  while (i > 0) { f /= base; r += f * (i % base); i = Math.floor(i / base); }
  return r;
}

const quadGeo = new THREE.PlaneGeometry(2, 2);
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const averageMat = () => new THREE.ShaderMaterial({
  uniforms: { tNew: { value: null }, tPrev: { value: null }, w: { value: 1 } },
  vertexShader: VERT,
  fragmentShader: `uniform sampler2D tNew, tPrev; uniform float w; varying vec2 vUv;
    void main(){ vec3 s = min(texture2D(tNew, vUv).rgb, vec3(4096.0));
      gl_FragColor = vec4(mix(texture2D(tPrev, vUv).rgb, s, w), 1.0); }`,
  depthTest: false, depthWrite: false,
});

const outputMat = () => new THREE.ShaderMaterial({
  uniforms: { tSrc: { value: null }, toneMappingExposure: { value: 1 }, warmth: { value: 0.45 }, punch: { value: 1 } },
  vertexShader: VERT,
  fragmentShader: `uniform sampler2D tSrc; uniform float warmth, punch; varying vec2 vUv;
    #include <tonemapping_pars_fragment>
    vec3 toSRGB(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
    void main(){
      // the live tone curve and exposure, then sRGB, then a gentle grade
      vec3 c = toSRGB(ACESFilmicToneMapping(texture2D(tSrc, vUv).rgb));
      float y0 = dot(c, vec3(0.2126, 0.7152, 0.0722)), y1 = clamp(y0 * y0 / (y0 + 0.078 * punch + 1e-4) / (1.0 - 0.18 * punch), 0.0, 1.0);
      y1 = mix(y1, y1 * y1 * (3.0 - 2.0 * y1), 0.56 * punch);
      y1 += 0.42 * punch * smoothstep(0.72, 0.90, y1) * (1.0 - y1);
      // on brightness alone: per channel it would push the greens and blues too far
      c = clamp(mix(vec3(y1), c * (y1 / max(y0, 0.001)), 1.0 - 0.14 * punch), 0.0, 1.0);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, 1.04);
      c = mix(c, c * vec3(1.03, 1.0, 0.94), warmth * smoothstep(0.4, 1.0, l));
      c = clamp(mix(c, c * c * (3.0 - 2.0 * c), 0.12), 0.0, 1.0);
      gl_FragColor = vec4(c, 1.0);
    }`,
  depthTest: false, depthWrite: false,
});

const hudHidden = () => document.body.classList.add('shooting');

export class PhotoMode {
  constructor(ctx) {
    this.ctx = ctx;
    this.camera = ctx.camera;
    this.renderer = ctx.renderer;
    this.active = false;
    this.focal = 35;
    this.apertureIdx = 2;
    this.quality = 'Medium';
    this.debugSamples = 0;        // tests only: overrides the sample count
    this.calib = { sun: 1, sky: 1 }; // energy trim, 1 = matched to the live light
    this.pivot = new THREE.Vector3();
    this.focusPoint = new THREE.Vector3();
    this.yaw = 0; this.pitch = 0.2; this.radius = 12;
    this.pose = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
    this.pointers = new Map();
    this.dirty = true;
    this.job = null;
    this.resultUrl = null;
    this.blob = null;
    this.bind();
  }

  // ------------------------------------------------------------- DOM
  bind() {
    const $ = (s) => document.querySelector(s);
    this.el = $('#photo');
    this.view = $('#photo-view');
    this.cam = $('#photo-cam');
    this.result = $('#photo-result');
    this.img = $('#ph-img');
    this.reticle = $('#ph-reticle');
    this.focusOut = $('#ph-focus-out');
    this.progress = $('#ph-progress');
    this.bar = $('#ph-progress i');
    this.barLabel = $('#ph-progress span');
    this.shutter = $('#ph-shutter');
    $('#ph-focal').addEventListener('input', (e) => { this.focal = +e.target.value; this.syncLabels(); this.dirty = true; });
    $('#ph-aper').addEventListener('input', (e) => { this.apertureIdx = +e.target.value; this.syncLabels(); this.dirty = true; });
    document.querySelectorAll('#ph-quality [data-q]').forEach((b) => b.addEventListener('click', () => {
      this.quality = b.dataset.q; this.syncQuality();
    }));
    $('#photo-close').addEventListener('click', () => this.close());
    this.shutter.addEventListener('click', () => this.shoot());
    $('#ph-cancel').addEventListener('click', () => this.cancel());
    $('#ph-save').addEventListener('click', () => this.save());
    $('#ph-back').addEventListener('click', () => this.back());

    const v = this.view;
    v.addEventListener('pointerdown', (e) => {
      v.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: 0 });
    });
    v.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      const prev = { x: p.x, y: p.y };
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        const before = this.lastSpan || Math.hypot(a.x - b.x, a.y - b.y);
        p.x = e.clientX; p.y = e.clientY;
        const span = Math.hypot(a.x - b.x, a.y - b.y);
        if (before > 1) this.dolly(before / Math.max(1, span));
        this.lastSpan = span;
      } else {
        p.x = e.clientX; p.y = e.clientY;
        this.lastSpan = 0;
        this.yaw -= (p.x - prev.x) * 0.006;
        this.pitch = clamp(this.pitch + (p.y - prev.y) * 0.004, -0.15, 1.3);
        this.dirty = true;
      }
      p.moved += Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
    });
    const up = (e) => {
      const p = this.pointers.get(e.pointerId);
      this.pointers.delete(e.pointerId);
      this.lastSpan = 0;
      if (p && this.pointers.size === 0 && p.moved < 12 && performance.now() - p.t < 450) this.focusAt(e.clientX, e.clientY);
    };
    v.addEventListener('pointerup', up);
    v.addEventListener('pointercancel', (e) => { this.pointers.delete(e.pointerId); this.lastSpan = 0; });
    v.addEventListener('wheel', (e) => { e.preventDefault(); this.dolly(Math.exp(e.deltaY * 0.0015)); }, { passive: false });
  }

  syncLabels() {
    const f = this.focal, N = STOPS[this.apertureIdx];
    document.querySelector('#ph-focal-out').textContent = f + ' mm';
    document.querySelector('#ph-aper-out').textContent = 'f/' + (N < 10 ? N.toFixed(1) : N);
    document.querySelector('#ph-aper').value = this.apertureIdx;
    document.querySelector('#ph-focal').value = f;
    this.updateFocusReadout();
  }
  syncQuality() {
    document.querySelectorAll('#ph-quality [data-q]').forEach((b) => {
      const on = b.dataset.q === this.quality;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
  updateFocusReadout() {
    const d = this.focusDistance();
    const N = STOPS[this.apertureIdx], fm = this.focal / 1000;
    const H = fm * fm / (N * COC);           // hyperfocal distance
    const near = d * H / (H + d), far = d < H ? d * H / (H - d) : Infinity;
    this.focusOut.textContent = `Focus ${d.toFixed(1)} m · sharp ${near.toFixed(1)} to ${far === Infinity ? 'far' : far.toFixed(1)} m`;
  }

  // ------------------------------------------------------------- state
  toggle() {
    if (this.active) this.close();
    else if (this.ctx.mode() === 'drive') this.open();
  }

  // Keys while the camera is up. Returns true if the key was used.
  key(k) {
    if (k === 'escape' || k === 'p') { if (this.job) this.cancel(); else if (this.result.hidden) this.close(); else this.back(); return true; }
    if ((k === 'enter' || k === ' ') && this.result.hidden) { this.shoot(); return true; }
    return false;
  }

  open() {
    const ctx = this.ctx, car = ctx.car(), v = ctx.vehicle();
    if (car.damage?.disabled) { ctx.toast('The car is out of action'); return; }
    if (Math.abs(v.vx) > 1 || Math.abs(v.vy || 0) > 1) { ctx.toast('Stop the car to take a photo'); return; }
    const cam = this.camera;
    this.saved = {
      pos: cam.position.clone(), quat: cam.quaternion.clone(), fov: cam.fov, aspect: cam.aspect,
      view: cam.view ? { ...cam.view } : null,
    };
    const car0 = car.root.position;
    this.pivot.set(car0.x, car0.y + PIVOT_LIFT, car0.z);
    this.focusPoint.copy(this.pivot);
    const off = cam.position.clone().sub(this.pivot);
    this.radius = clamp(off.length(), 3, 250);
    this.yaw = Math.atan2(off.x, off.z);
    this.pitch = clamp(Math.asin(clamp(off.y / Math.max(EPS, off.length()), -1, 1)), -0.1, 1.2);
    this.focal = clamp(this.focal, FOCAL.min, FOCAL.max);
    // game markers do not belong in a photograph
    this.markers = ctx.scene.getObjectByName('souvenirs');
    this.markersOn = this.markers?.visible;
    if (this.markers) this.markers.visible = false;
    this.active = true;
    this.applyPreview();
    this.dirty = true;
    this.resultUrl && this.clearResult();
    this.el.hidden = false;
    this.cam.hidden = false;
    this.result.hidden = true;
    this.progress.hidden = true;
    this.shutter.disabled = false;
    hudHidden();
    this.syncLabels();
    this.syncQuality();
    this.reticle.hidden = false;
    ctx.audio()?.ctx?.suspend?.();
    document.getElementById('k-photo')?.classList.add('on');
  }

  close() {
    if (!this.active) return;
    if (this.job) this.stopJob();
    this.clearResult();
    this.restoreCamera();
    if (this.markers) this.markers.visible = this.markersOn;
    this.active = false;
    this.el.hidden = true;
    document.body.classList.remove('shooting');
    this.ctx.audio()?.ctx?.resume?.();
    this.ctx.shadows(this.ctx.tier()); // shadow caches see the live camera again
    document.getElementById('k-photo')?.classList.remove('on');
    this.ctx.onClose?.();
  }

  restoreCamera() {
    const cam = this.camera, s = this.saved;
    if (!s) return;
    cam.position.copy(s.pos); cam.quaternion.copy(s.quat);
    cam.fov = s.fov; cam.aspect = s.aspect;
    if (s.view) Object.assign(cam.view ||= {}, s.view); else cam.clearViewOffset();
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
  }

  // ------------------------------------------------------------- pose
  fovFor(f) { return THREE.MathUtils.radToDeg(2 * Math.atan(SENSOR_H / 2 / f)); }
  apertureN() { return STOPS[this.apertureIdx]; }

  // the camera orbits the car and always looks at it; the focal length and
  // aperture set the lens
  applyPreview() {
    const cam = this.camera;
    const cp = Math.cos(this.pitch);
    cam.position.set(
      this.pivot.x + this.radius * cp * Math.sin(this.yaw),
      this.pivot.y + this.radius * Math.sin(this.pitch),
      this.pivot.z + this.radius * cp * Math.cos(this.yaw));
    const ground = this.ctx.world().heightRaw(cam.position.x, cam.position.z) + 0.4;
    if (cam.position.y < ground) {
      cam.position.y = ground;
      // keep the view looking at the car from above the ground
      this.pitch = Math.asin(clamp((ground - this.pivot.y) / this.radius, -1, 1));
    }
    cam.up.set(0, 1, 0);
    cam.lookAt(this.pivot);
    cam.clearViewOffset();
    cam.fov = this.fovFor(this.focal);
    cam.aspect = innerWidth / innerHeight;
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    this.pose.pos.copy(cam.position);
    this.pose.quat.copy(cam.quaternion);
  }

  focusDistance() {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.pose.quat);
    return Math.max(0.3, this.focusPoint.clone().sub(this.pose.pos).dot(fwd));
  }

  // tap on the picture: the nearest of the car and the ground under the tap
  focusAt(x, y) {
    if (this.job) return;
    const ndc = new THREE.Vector2(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    let best = Infinity;
    const hit = ray.intersectObject(this.ctx.car().root, true)[0];
    if (hit) best = hit.distance;
    const o = ray.ray.origin, d = ray.ray.direction, world = this.ctx.world();
    let prevT = 0.5, prevAbove = o.y - world.heightRaw(o.x, o.z) > 0;
    for (let t = 0.5; t < Math.min(best, 3000); t += Math.max(0.25, t * 0.01)) {
      const above = o.y + d.y * t - world.heightRaw(o.x + d.x * t, o.z + d.z * t) > 0;
      if (prevAbove && !above) {
        let a = prevT, b = t;
        for (let k = 0; k < 10; k++) {
          const m = (a + b) / 2;
          const up = o.y + d.y * m - world.heightRaw(o.x + d.x * m, o.z + d.z * m) > 0;
          if (up) a = m; else b = m;
        }
        best = Math.min(best, (a + b) / 2);
        break;
      }
      prevT = t; prevAbove = above;
    }
    if (!isFinite(best)) return;
    this.focusPoint.copy(o).addScaledVector(d, best);
    this.dirty = true;
    this.updateFocusReadout();
  }

  dolly(k) {
    this.radius = clamp(this.radius * k, 2.5, 320);
    this.dirty = true;
  }

  placeReticle() {
    const v = this.focusPoint.clone().project(this.camera);
    const onScreen = v.z < 1;
    this.reticle.hidden = !onScreen || !!this.job;
    this.reticle.style.left = ((v.x + 1) / 2 * innerWidth) + 'px';
    this.reticle.style.top = ((1 - v.y) / 2 * innerHeight) + 'px';
  }

  // ------------------------------------------------------------- frame loop
  // called from the main loop in place of the game's own frame while active
  tick() {
    if (!this.active) return;
    if (this.job) { this.step(); return; }
    if (!this.result.hidden) return;
    if (this.dirty) {
      this.applyPreview();
      this.ctx.composer.render();
      this.dirty = false;
      this.updateFocusReadout();
    }
    this.placeReticle();
  }

  // ------------------------------------------------------------- shooting
  size() {
    const cssW = innerWidth, cssH = innerHeight, dpr = devicePixelRatio || 1;
    const cap = matchMedia('(pointer: coarse)').matches ? 4e6 : 8e6;
    const k = Math.min(2 * dpr, Math.sqrt(cap / (cssW * cssH)));
    return { W: Math.max(16, Math.round(cssW * k)), H: Math.max(16, Math.round(cssH * k)) };
  }

  shoot() {
    if (!this.active || this.job) return;
    this.dirty = false;
    const { W, H } = this.size();
    const N = this.debugSamples || QUALITY_SAMPLES[this.quality] || 64;
    const mk = () => new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, colorSpace: THREE.LinearSRGBColorSpace });
    const sampleRT = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: true, generateMipmaps: false, colorSpace: THREE.LinearSRGBColorSpace });
    const job = {
      W, H, N, i: 0, sampleRT, A: mk(), B: mk(), out: null, cancelled: false, t0: performance.now(),
      f: this.focal, aperture: this.apertureN(), fwd: new THREE.Vector3(0, 0, -1).applyQuaternion(this.pose.quat),
      base: this.pose.pos.clone(), quat: this.pose.quat.clone(), focus: this.focusDistance(),
      ...this.captureLight(),
    };
    job.lensR = job.f / 1000 / job.aperture / 2;
    job.avg = averageMat(); job.tone = outputMat();
    job.A.texture.generateMipmaps = false;
    job.cur = job.A; job.nxt = job.B;
    this.job = job;
    this.shutter.disabled = true;
    this.progress.hidden = false;
    this.reticle.hidden = true;
    this.setProgress(0);
    this.renderer.setRenderTarget(null);
    // all the light is shared across samples: switch it off on the sky samples' side
    this.ctx.sky.hemi.intensity = 0;
  }

  captureLight() {
    const sky = this.ctx.sky;
    return {
      sunColor: sky.sun.color.clone(), sunIntensity: sky.sun.intensity,
      hemiColor: sky.hemi.color.clone(), hemiIntensity: sky.hemi.intensity,
      sunDir: sky.env.lightDir.clone(), sunPos: sky.sun.position.clone(), targetPos: sky.sun.target.position.clone(),
    };
  }

  step() {
    const job = this.job;
    const t0 = performance.now();
    do {
      if (job.cancelled) break;
      this.sample(job, job.i);
      job.i++;
    } while (job.i < job.N && performance.now() - t0 < 22);
    this.setProgress(job.i / job.N);
    if (job.cancelled) { this.stopJob(false); return; }
    if (job.i >= job.N) this.finish();
  }

  sample(job, i) {
    const { W, H, f, lensR, sunDir, hemiIntensity } = job;
    const cam = this.camera, ctx = this.ctx, sky = ctx.sky;
    const n = i + 1;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(job.quat);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(job.quat);
    // thin lens: the lens sample moves the eye across the aperture while the
    // view window shifts back so the focal plane stays put
    const r = lensR * Math.sqrt(halton(n, 2)), a = 2 * Math.PI * halton(n, 3);
    const lx = r * Math.cos(a), ly = r * Math.sin(a);
    const fpx = H * f / SENSOR_H;
    const sx = -lx * fpx / job.focus + (halton(n, 5) - 0.5);
    const sy = ly * fpx / job.focus + (halton(n, 7) - 0.5);
    cam.position.copy(job.base).addScaledVector(right, lx).addScaledVector(up, ly);
    cam.quaternion.copy(job.quat);
    cam.updateMatrixWorld(true);
    cam.fov = this.fovFor(f);
    cam.aspect = W / H;
    cam.setViewOffset(W, H, sx, sy, W, H);

    const pivot = this.focusPoint;
    if (i % 3 === 2) { // one sample in three carries the sky (SKY_SHARE = 1/3)
      // sky sample: a cosine-weighted direction from the sky dome, sky coloured
      const u1 = halton(n, 11), u2 = halton(n, 13);
      const ct = Math.sqrt(1 - u1), st = Math.sqrt(u1), phi = 2 * Math.PI * u2;
      const dir = new THREE.Vector3(st * Math.cos(phi), ct, st * Math.sin(phi));
      // irradiance of the hemisphere light, carried by the sky samples
      // (2/3 is the mean cosine of a cosine-weighted direction on a flat surface)
      const k = hemiIntensity * 1.5 / SKY_SHARE * this.calib.sky;
      this.setLight(dir, job.hemiColor, k, pivot);
    } else {
      // sun sample: a direction inside the widened solar disc
      const u1 = halton(n, 17), u2 = halton(n, 19);
      const rr = Math.sqrt(u1) * Math.tan(SUN_CONE), th = 2 * Math.PI * u2;
      const t1 = new THREE.Vector3(0, 1, 0).cross(sunDir).normalize();
      if (!isFinite(t1.x)) t1.set(1, 0, 0);
      const t2 = new THREE.Vector3().crossVectors(sunDir, t1);
      const dir = sunDir.clone().addScaledVector(t1, rr * Math.cos(th)).addScaledVector(t2, rr * Math.sin(th)).normalize();
      this.setLight(dir, job.sunColor, job.sunIntensity / (1 - SKY_SHARE) * this.calib.sun, pivot);
    }
    sky.sun.updateMatrixWorld(true);
    sky.sun.target.updateMatrixWorld(true);
    this.ctx.shadows(this.ctx.tier());
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.setRenderTarget(job.sampleRT);
    this.renderer.render(this.ctx.scene, cam);
    // running mean in linear HDR
    job.avg.uniforms.tNew.value = job.sampleRT.texture;
    job.avg.uniforms.tPrev.value = job.cur.texture;
    job.avg.uniforms.w.value = 1 / n;
    this.quad(job.avg, job.nxt);
    [job.cur, job.nxt] = [job.nxt, job.cur];
  }

  setLight(dir, color, intensity, focus) {
    const sky = this.ctx.sky;
    sky.env.lightDir.copy(dir);
    sky.sun.position.copy(focus).addScaledVector(dir, 300);
    sky.sun.target.position.copy(focus);
    sky.sun.color.copy(color);
    sky.sun.intensity = intensity;
  }

  quad(material, target) {
    const mesh = this._quad || (this._quad = new THREE.Mesh(quadGeo));
    mesh.material = material;
    const scene = this._quadScene || (this._quadScene = new THREE.Scene());
    scene.clear(); scene.add(mesh);
    this.renderer.setRenderTarget(target);
    this.renderer.render(scene, quadCam);
  }

  finish() {
    const job = this.job;
    this.setProgress(1);
    this.barLabel.textContent = 'Developing';
    // restore the live light and camera before reading the result
    this.restoreLight(job);
    job.out = new THREE.WebGLRenderTarget(job.W, job.H, { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: false, colorSpace: THREE.LinearSRGBColorSpace });
    job.tone.uniforms.tSrc.value = job.cur.texture;
    job.tone.uniforms.toneMappingExposure.value = this.renderer.toneMappingExposure;
    this.quad(job.tone, job.out);
    const px = new Uint8Array(job.W * job.H * 4);
    this.renderer.readRenderTargetPixels(job.out, 0, 0, job.W, job.H, px);
    const cv = document.createElement('canvas');
    cv.width = job.W; cv.height = job.H;
    const g = cv.getContext('2d');
    const img = g.createImageData(job.W, job.H);
    const row = job.W * 4;
    for (let y = 0; y < job.H; y++) img.data.set(px.subarray((job.H - 1 - y) * row, (job.H - y) * row), y * row);
    g.putImageData(img, 0, 0);
    this.disposeJob(job);
    this.job = null;
    this.restoreCamera();
    this.ctx.shadows(this.ctx.tier());
    this.renderer.setRenderTarget(null);
    cv.toBlob((blob) => {
      this.blob = blob;
      this.resultUrl = URL.createObjectURL(blob);
      this.img.src = this.resultUrl;
      this.cam.hidden = true;
      this.result.hidden = false;
      this.progress.hidden = true;
      this.shutter.disabled = false;
      this.reticle.hidden = true;
    }, 'image/png');
  }

  restoreLight(job) {
    const sky = this.ctx.sky;
    sky.env.lightDir.copy(job.sunDir);
    sky.sun.position.copy(job.sunPos);
    sky.sun.target.position.copy(job.targetPos);
    sky.sun.color.copy(job.sunColor);
    sky.sun.intensity = job.sunIntensity;
    sky.sun.updateMatrixWorld(true);
    sky.sun.target.updateMatrixWorld(true);
    sky.hemi.intensity = job.hemiIntensity;
  }

  cancel() {
    if (this.job) this.job.cancelled = true;
  }

  // abandon a shot in progress and return to the viewfinder
  stopJob() {
    const job = this.job;
    if (!job) return;
    this.restoreLight(job);
    this.disposeJob(job);
    this.job = null;
    this.renderer.setRenderTarget(null);
    this.progress.hidden = true;
    this.shutter.disabled = false;
    this.dirty = true;
    this.ctx.shadows(this.ctx.tier());
  }

  disposeJob(job) {
    job.sampleRT.dispose(); job.A.dispose(); job.B.dispose(); job.out?.dispose();
    job.avg.dispose(); job.tone.dispose();
  }

  setProgress(p) {
    this.bar.style.width = (p * 100).toFixed(1) + '%';
    if (this.job) this.barLabel.textContent = `Exposing ${this.job.i} / ${this.job.N}`;
  }

  // ------------------------------------------------------------- result
  back() {
    this.clearResult();
    this.result.hidden = true;
    this.cam.hidden = false;
    this.dirty = true;
  }

  clearResult() {
    if (this.resultUrl) URL.revokeObjectURL(this.resultUrl);
    this.resultUrl = null; this.blob = null;
    this.img.removeAttribute('src');
  }

  async save() {
    const blob = this.blob;
    if (!blob) return;
    const name = `190sl-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
    if (file && matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: '190 SL photograph' }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
}
