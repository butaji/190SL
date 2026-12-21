// Camera and road effects: lens flare and veiling glare, the live interior
// mirror, tyre marks, dust and tyre smoke, and headlight beams in the night air.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { clamp, lerp, smooth, canvasTex } from './util.js';

const NSRC = 8;
const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

// ------------------------------------------------------------------ lens
// Runs on the linear HDR scene, before tone mapping, so the flare is part of
// the exposure and the bloom like any other light. Each bright source is
// tested against the depth buffer with a ring of taps, so trees, the
// windscreen frame or a house cut the flare off smoothly.
export class LensPass extends Pass {
  constructor(camera) {
    super();
    this.camera = camera;
    this.needsSwap = true;
    this.srcA = Array.from({ length: NSRC }, () => new THREE.Vector4());
    this.srcB = Array.from({ length: NSRC }, () => new THREE.Vector4());
    this.count = 0;
    this.occRT = new THREE.WebGLRenderTarget(NSRC, 1, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
    const common = { tDepth: { value: null }, near: { value: 0.1 }, far: { value: 1000 }, srcA: { value: this.srcA }, srcB: { value: this.srcB }, count: { value: 0 }, aspect: { value: 1 } };
    this.occMat = new THREE.ShaderMaterial({
      uniforms: common,
      vertexShader: VERT,
      fragmentShader: `
        #include <packing>
        uniform sampler2D tDepth; uniform float near, far, aspect; uniform vec4 srcA[${NSRC}], srcB[${NSRC}]; uniform int count;
        varying vec2 vUv;
        void main(){
          int i = int(floor(vUv.x * ${NSRC}.0));
          if (i >= count) { gl_FragColor = vec4(0.0); return; }
          vec4 a = srcA[i]; float tol = srcB[i].w, vis = 0.0;
          // 1 + 2 rings of taps across the source's apparent disc
          for (int k = 0; k < 17; k++) {
            float ang = float(k) * 2.39996, rr = k == 0 ? 0.0 : sqrt(float(k) / 16.0);
            vec2 uv = a.xy + vec2(cos(ang) / aspect, sin(ang)) * rr * a.w;
            if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) continue;
            float d = texture2D(tDepth, uv).x;
            float lin = -perspectiveDepthToViewZ(d, near, far);
            vis += (d >= 0.99999 || lin > a.z - tol) ? 1.0 : 0.0;
          }
          gl_FragColor = vec4(vis / 17.0);
        }`,
    });
    this.mat = new THREE.ShaderMaterial({
      uniforms: Object.assign({}, common, {
        tDiffuse: { value: null }, tOcc: { value: this.occRT.texture },
        veil: { value: 0 }, veilCol: { value: new THREE.Color() }, sunUv: { value: new THREE.Vector2() },
        glass: { value: [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()] },
        tSmudge: { value: smudgeTexture() },
      }),
      vertexShader: VERT,
      fragmentShader: `
        #include <packing>
        uniform sampler2D tDiffuse, tDepth, tOcc, tSmudge;
        uniform float near, far, aspect, veil; uniform vec3 veilCol; uniform vec2 sunUv; uniform vec2 glass[4];
        uniform vec4 srcA[${NSRC}], srcB[${NSRC}]; uniform int count;
        varying vec2 vUv;
        float cross2(vec2 a, vec2 b){ return a.x * b.y - a.y * b.x; }
        float insideGlass(vec2 p){
          float s = 1.0;
          for (int i = 0; i < 4; i++) { vec2 a = glass[i], b = glass[(i + 1) - 4 * ((i + 1) / 4)]; s *= smoothstep(-0.004, 0.006, cross2(b - a, p - a)); }
          return s;
        }
        void main(){
          vec3 col = texture2D(tDiffuse, vUv).rgb;
          vec2 asp = vec2(aspect, 1.0);
          vec2 q = (vUv - 0.5) * asp;
          vec3 add = vec3(0.0);
          for (int i = 0; i < ${NSRC}; i++) {
            if (i >= count) break;
            float vis = texture2D(tOcc, vec2((float(i) + 0.5) / ${NSRC}.0, 0.5)).r;
            if (vis <= 0.0) continue;
            vec4 a = srcA[i]; vec3 c = srcB[i].rgb * vis;
            vec2 p = (vUv - a.xy) * asp; float r = length(p);
            // glare around the source, scattered in the eye and the glass
            float core = 1.0 / (1.0 + r * r * 9000.0) + 0.05 * exp(-r * 9.0);
            // a thin horizontal streak, the red end reaching further
            vec3 streak = exp(-abs(p.x) * vec3(7.0, 9.0, 11.5)) * exp(-abs(p.y) * 380.0) * 0.35;
            // six-bladed aperture: three crossed diffraction spikes
            float star = 0.0;
            for (int k = 0; k < 3; k++) {
              float an = 0.26 + float(k) * 1.0472;
              star += exp(-abs(dot(p, vec2(-sin(an), cos(an)))) * 650.0);
            }
            star *= 0.22 * exp(-r * 11.0);
            // ghosts of the aperture along the line through the centre,
            // each colour focused at a slightly different place
            vec2 axis = (a.xy - 0.5) * asp;
            vec3 gh = vec3(0.0);
            for (int g = 0; g < 4; g++) {
              float t = g == 0 ? -0.32 : g == 1 ? -0.62 : g == 2 ? -1.05 : 0.42;
              float rad = g == 0 ? 0.035 : g == 1 ? 0.085 : g == 2 ? 0.05 : 0.02;
              vec3 tint = g == 0 ? vec3(0.5, 0.9, 0.7) : g == 1 ? vec3(0.9, 0.6, 0.35) : g == 2 ? vec3(0.45, 0.55, 1.0) : vec3(1.0, 0.8, 0.6);
              vec3 d = vec3(length(q - axis * t * 0.985), length(q - axis * t), length(q - axis * t * 1.015));
              vec3 disc = smoothstep(vec3(rad), vec3(rad * 0.72), d);
              vec3 rim = exp(-pow((d - rad) * 90.0, vec3(2.0)));
              gh += tint * (disc * 0.5 + rim * 0.5);
            }
            add += c * (vec3(core) + streak + vec3(star) + gh * 0.04);
          }
          col += add;
          // dust and wiper arcs on the windscreen catch the sun from the cockpit
          if (veil > 0.0) {
            float m = insideGlass(vUv);
            vec2 sp = (vUv - sunUv) * asp;
            float near2 = 0.35 + 2.5 * exp(-length(sp) * 3.0);
            vec3 s = texture2D(tSmudge, vUv * vec2(aspect * 0.8, 1.0) * 1.15).rgb;
            col += veilCol * veil * m * near2 * (0.01 + s.r * 0.35 + s.g * 0.18 + s.b * 0.25);
          }
          gl_FragColor = vec4(col, 1.0);
        }`,
      depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.mat);
    this.occQuad = new FullScreenQuad(this.occMat);
  }

  // sources: [{ pos: Vector3 world, dir: true for a direction (sun), col: Color (linear, scaled), size: metres or radians, tol }]
  setSources(list) {
    const cam = this.camera, v = new THREE.Vector3(), w = new THREE.Vector3();
    cam.updateMatrixWorld();
    let n = 0;
    for (const s of list) {
      if (n >= NSRC) break;
      if (s.col.r + s.col.g + s.col.b < 1e-4) continue;
      let dist, uvR;
      if (s.dir) {
        v.copy(cam.position).addScaledVector(s.pos, 1000);
        dist = 1e9; uvR = s.size;
      } else {
        v.copy(s.pos);
        dist = v.distanceTo(cam.position);
        uvR = s.size / dist;
      }
      w.copy(v).applyMatrix4(cam.matrixWorldInverse);
      if (w.z > -0.2) continue; // behind the camera
      v.project(cam);
      const x = v.x * 0.5 + 0.5, y = v.y * 0.5 + 0.5;
      // fade out as the source leaves the frame
      const edge = smooth(-0.15, 0.04, Math.min(x, y, 1 - x, 1 - y));
      if (edge <= 0) continue;
      const fovR = 1 / Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / 2;
      this.srcA[n].set(x, y, s.dir ? 1e9 : dist, clamp(uvR * fovR, 0.002, 0.03));
      this.srcB[n].set(s.col.r * edge, s.col.g * edge, s.col.b * edge, s.tol || Math.max(0.6, dist * 0.02));
      n++;
    }
    this.count = n;
    // nothing to add: skip the pass (and its full-screen copy) altogether
    this.enabled = n > 0 || this.mat.uniforms.veil.value > 0;
  }

  setVeil(amount, col, sunUv, glassUv) {
    this.mat.uniforms.veil.value = amount;
    if (amount > 0) this.enabled = true;
    if (amount > 0) { this.mat.uniforms.veilCol.value.copy(col); this.mat.uniforms.sunUv.value.copy(sunUv); glassUv.forEach((g, i) => this.mat.uniforms.glass.value[i].copy(g)); }
  }

  render(renderer, writeBuffer, readBuffer) {
    const u = this.mat.uniforms, cam = this.camera;
    u.tDepth.value = readBuffer.depthTexture;
    u.near.value = cam.near; u.far.value = cam.far;
    u.aspect.value = readBuffer.width / readBuffer.height;
    u.count.value = this.count;
    if (this.count > 0) {
      renderer.setRenderTarget(this.occRT);
      this.occQuad.render(renderer);
    }
    u.tDiffuse.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  dispose() { this.occRT.dispose(); this.mat.dispose(); this.occMat.dispose(); this.quad.dispose(); this.occQuad.dispose(); }
}

// dust, a few wiper arcs and old fingerprints, as seen on a lit windscreen
function smudgeTexture() {
  const c = canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = '#000'; x.fillRect(0, 0, w, h);
    // fine dust
    for (let i = 0; i < 9000; i++) {
      const a = Math.random() * 0.22;
      x.fillStyle = `rgba(255,0,0,${a})`;
      x.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 1.5, 1 + Math.random() * 1.5);
    }
    // wiper arcs from two pivots at the bottom
    x.lineWidth = 1;
    for (const px of [0.3 * w, 0.72 * w]) {
      for (let k = 0; k < 70; k++) {
        const r = h * (0.25 + Math.random() * 0.62);
        x.strokeStyle = `rgba(0,255,0,${0.05 + Math.random() * 0.12})`;
        x.beginPath(); x.arc(px, h * 1.02, r, Math.PI * 1.12, Math.PI * 1.88); x.stroke();
      }
    }
    // smears
    for (let i = 0; i < 26; i++) {
      const g = x.createRadialGradient(0, 0, 0, 0, 0, 40);
      g.addColorStop(0, 'rgba(255,255,0,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      x.save(); x.translate(Math.random() * w, Math.random() * h); x.rotate(Math.random() * 3); x.scale(1 + Math.random() * 2.5, 0.5 + Math.random());
      x.fillStyle = g; x.beginPath(); x.arc(0, 0, 40, 0, Math.PI * 2); x.fill(); x.restore();
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ------------------------------------------------------------------ mirror
// The interior mirror shows a live view: a camera at the driver's eye
// reflected in the mirror plane, looking through the glass, clipped at it.
export class LiveMirror {
  constructor(glass) {
    this.glass = glass;
    this.rt = new THREE.WebGLRenderTarget(384, 112, { type: THREE.HalfFloatType });
    this.cam = new THREE.PerspectiveCamera(10, 384 / 112, 0.5, 600);
    glass.material.map = this.rt.texture;
    glass.material.needsUpdate = true;
    this.frame = 0;
  }
  update(renderer, scene, eye, hide = []) {
    // a small image a glance away: a third of the frame rate is plenty
    if (this.frame++ % 3) return;
    const g = this.glass;
    g.updateMatrixWorld();
    const c = new THREE.Vector3().setFromMatrixPosition(g.matrixWorld);
    const n = new THREE.Vector3(0, 0, 1).transformDirection(g.matrixWorld); // glass faces the driver
    const e = eye.clone();
    // virtual eye: the driver's eye mirrored through the glass plane
    const d = e.clone().sub(c).dot(n);
    const ve = e.clone().addScaledVector(n, -2 * d);
    const dist = ve.distanceTo(c);
    const cam = this.cam;
    cam.position.copy(ve);
    cam.up.set(0, 1, 0).transformDirection(g.matrixWorld);
    cam.lookAt(c);
    const hw = g.userData.w / 2, hh = g.userData.h / 2;
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(hh / dist));
    cam.aspect = hw / hh;
    cam.near = dist + 0.01;
    cam.updateProjectionMatrix();
    const sm = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    const vis = hide.map((o) => o.visible);
    hide.forEach((o) => (o.visible = false));
    g.visible = false;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(this.rt);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev);
    g.visible = true;
    hide.forEach((o, i) => (o.visible = vis[i]));
    renderer.shadowMap.autoUpdate = sm;
  }
}

// ------------------------------------------------------------------ tyre marks
// Rubber laid down on tarmac when the tyres slide or lock, and dark ruts in
// the dry grass and earth off the road. A ring buffer of ribbon segments.
export class TyreMarks {
  constructor(scene, world, n = 5000) {
    this.world = world; this.n = n; this.i = 0;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 4 * 3);
    this.col = new Float32Array(n * 4 * 4);
    const idx = new Uint32Array(n * 6);
    for (let k = 0; k < n; k++) { const a = k * 4; idx.set([a, a + 1, a + 2, a + 2, a + 1, a + 3], k * 6); }
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
    scene.add(this.mesh);
    this.last = [null, null, null, null];
    this.dirty = false;
  }
  // wheels: [{ x, z, ax, az (axle direction, unit), w (0..1 rubber), dirt (0..1) }]
  update(wheels) {
    const W = 0.085;
    wheels.forEach((wh, k) => {
      const amt = Math.max(wh.rubber, wh.dirt);
      const L = this.last[k];
      if (amt < 0.02) { this.last[k] = null; return; }
      const y = this.world.heightAt(wh.x, wh.z) + 0.03;
      const lx = wh.x - wh.ax * W, lz = wh.z - wh.az * W, rx = wh.x + wh.ax * W, rz = wh.z + wh.az * W;
      // rubber is near black; off-road the earth shows darker and browner
      const r = lerp(0.05, 0.2, wh.dirt / (amt + 1e-3)), gg = lerp(0.05, 0.15, wh.dirt / (amt + 1e-3)), b = lerp(0.05, 0.09, wh.dirt / (amt + 1e-3));
      const a = clamp(amt, 0, 1) * 0.6;
      if (L && Math.hypot(wh.x - L.x, wh.z - L.z) < 0.25) return;
      if (L && Math.hypot(wh.x - L.x, wh.z - L.z) < 3) {
        const s = this.i, o = s * 12, c = s * 16;
        this.pos.set([L.lx, L.y, L.lz, L.rx, L.y, L.rz, lx, y, lz, rx, y, rz], o);
        this.col.set([L.r, L.g, L.b, L.a, L.r, L.g, L.b, L.a, r, gg, b, a, r, gg, b, a], c);
        this.i = (this.i + 1) % this.n;
        this.dirty = true;
      }
      this.last[k] = { x: wh.x, z: wh.z, lx, lz, rx, rz, y, r, g: gg, b, a };
    });
    if (this.dirty) {
      this.mesh.geometry.attributes.position.needsUpdate = true;
      this.mesh.geometry.attributes.color.needsUpdate = true;
      this.dirty = false;
    }
  }
}

// ------------------------------------------------------------------ dust & smoke
// Soft sprites, lit by the sun and the sky: pale Provençal dust off the road,
// white-grey smoke from sliding tyres, a puff at every impact.
export class Dust {
  constructor(scene, n = 900) {
    this.n = n; this.i = 0;
    this.p = new Float32Array(n * 3); this.v = new Float32Array(n * 3);
    this.age = new Float32Array(n).fill(1e9); this.life = new Float32Array(n).fill(1);
    this.size0 = new Float32Array(n); this.grow = new Float32Array(n); this.kind = new Float32Array(n);
    this.size = new Float32Array(n); this.alpha = new Float32Array(n);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('kind', new THREE.BufferAttribute(this.kind, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.u = { light: { value: new THREE.Color() }, sky: { value: new THREE.Color() }, scale: { value: 800 }, fogCol: { value: new THREE.Color() }, fogD: { value: 0.0003 } };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.u,
      vertexShader: `
        attribute float size, alpha, kind; uniform float scale;
        varying float vA, vK, vFog;
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float z = -mv.z;
          gl_PointSize = size * scale / max(z, 0.1);
          // fade sprites that would fill the view right in front of the lens
          vA = alpha * smoothstep(0.6, 2.5, z); vK = kind; vFog = z;
        }`,
      fragmentShader: `
        uniform vec3 light, sky, fogCol; uniform float fogD;
        varying float vA, vK, vFog;
        void main(){
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(c, c); if (r2 > 1.0) discard;
          float soft = (1.0 - r2) * (1.0 - r2);
          // a little self-shading: lit from above
          float lit = 0.75 + 0.25 * (-c.y);
          vec3 base = vK < 0.5 ? vec3(0.78, 0.69, 0.56) : vec3(0.86, 0.86, 0.85);
          vec3 col = base * (light * lit + sky * 0.55);
          float f = 1.0 - exp(-fogD * fogD * vFog * vFog);
          gl_FragColor = vec4(mix(col, fogCol, f), vA * soft);
        }`,
      transparent: true, depthWrite: false,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false; this.points.renderOrder = 2;
    scene.add(this.points);
  }
  emit(x, y, z, vx, vy, vz, kind, size, life) {
    const i = this.i; this.i = (this.i + 1) % this.n;
    this.p[i * 3] = x; this.p[i * 3 + 1] = y; this.p[i * 3 + 2] = z;
    this.v[i * 3] = vx; this.v[i * 3 + 1] = vy; this.v[i * 3 + 2] = vz;
    this.idleSince = 0;
    this.age[i] = 0; this.life[i] = life; this.size0[i] = size; this.grow[i] = size * (kind ? 2.2 : 3.2); this.kind[i] = kind;
  }
  update(dt, env, viewH, fov) {
    if (this.idleSince > 1) return; // nothing alive: no work, no upload
    this.u.light.value.copy(env.lightCol); this.u.sky.value.copy(env.skyCol);
    this.u.fogCol.value.copy(env.fogCol); this.u.fogD.value = env.fogDensity;
    this.u.scale.value = viewH / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
    let alive = 0;
    for (let i = 0; i < this.n; i++) {
      const a = this.age[i];
      if (a > this.life[i]) { this.alpha[i] = 0; continue; }
      alive++;
      const t = (this.age[i] += dt), k = t / this.life[i];
      const drag = Math.exp(-dt * 1.6);
      this.v[i * 3] *= drag; this.v[i * 3 + 2] *= drag;
      this.v[i * 3 + 1] = this.v[i * 3 + 1] * drag + (this.kind[i] ? 0.35 : -0.08) * dt; // smoke rises, dust settles
      this.p[i * 3] += this.v[i * 3] * dt; this.p[i * 3 + 1] += this.v[i * 3 + 1] * dt; this.p[i * 3 + 2] += this.v[i * 3 + 2] * dt;
      this.size[i] = this.size0[i] + this.grow[i] * Math.sqrt(k);
      this.alpha[i] = (this.kind[i] ? 0.35 : 0.42) * Math.min(1, t * 6) * Math.pow(1 - k, 1.5);
    }
    this.idleSince = alive ? 0 : (this.idleSince || 0) + 1;
    const g = this.points.geometry.attributes;
    g.position.needsUpdate = g.size.needsUpdate = g.alpha.needsUpdate = g.kind.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ beams
// Light from each headlamp made visible in the night air. The back faces of
// a cone run a short integral of the beam's density along the view ray, in
// the car's frame (road at y = 0), stopping at the road.
export function headBeams() {
  const cones = [];
  const group = new THREE.Group();
  const LEN = 26, ANG = 0.25, TA = Math.tan(ANG).toFixed(4);
  for (const s of [-1, 1]) {
    const geo = new THREE.ConeGeometry(Math.tan(ANG) * LEN * 1.05, LEN, 24, 1, true);
    geo.translate(0, -LEN / 2, 0); // apex at the lamp, opening along -y
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        air: { value: 0 }, toCar: { value: new THREE.Matrix4() }, camC: { value: new THREE.Vector3() },
        lamp: { value: new THREE.Vector3() }, dir: { value: new THREE.Vector3(0, 0, 1) }, col: { value: new THREE.Color(1.0, 0.92, 0.78) },
      },
      vertexShader: `
        varying vec3 vW;
        void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: `
        uniform float air; uniform mat4 toCar; uniform vec3 camC, lamp, dir, col;
        varying vec3 vW;
        void main(){
          vec3 b = (toCar * vec4(vW, 1.0)).xyz, a = camC;
          float L = length(b - a), sum = 0.0;
          for (int k = 0; k < 12; k++) {
            vec3 p = mix(a, b, (float(k) + 0.5) / 12.0);
            vec3 r = p - lamp;
            float t = dot(r, dir);
            float rad = length(r - dir * t) / max(t * ${TA}, 1e-3);
            float inBeam = t > 0.0 ? smoothstep(1.0, 0.3, rad) : 0.0;
            // bright near the glass, falling away with distance; none below the road
            sum += inBeam / (1.0 + t * t * 0.015) * smoothstep(0.0, 0.6, t) * step(0.0, p.y);
          }
          gl_FragColor = vec4(col * air * sum * L / 12.0 * 0.05, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide,
    });
    const m = new THREE.Mesh(geo, mat);
    m.userData.side = s;
    m.frustumCulled = false;
    group.add(m); cones.push(m);
  }
  return { group, cones };
}
