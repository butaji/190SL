import * as THREE from 'three';
import { probe } from './finish.js';

// One infinite or undefined pixel would spread over the whole car once the
// cube is blurred. The sun itself reads about 28, so 64 cuts nothing real.
const cleaner = new THREE.ShaderMaterial({
  uniforms: { map: { value: null } }, depthTest: false, depthWrite: false, toneMapped: false,
  vertexShader: 'void main() { gl_Position = vec4(position.xy, 0., 1.); }',
  fragmentShader: `uniform sampler2D map;
    float safe(float v) { return v > 64. ? 64. : v >= 0. ? v : 0.; }
    void main() { vec4 c = texelFetch(map, ivec2(gl_FragCoord.xy), 0); gl_FragColor = vec4(safe(c.r), safe(c.g), safe(c.b), 1.); }`,
});
const copy = new THREE.Scene(), flat = new THREE.Camera();
const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), cleaner);
sheet.frustumCulled = false;
copy.add(sheet);

// Keep the sky's diffuse lighting on the landscape. Only the car needs a
// local environment. Freeze the probe origin while recording its six faces.
export class CarReflections {
  constructor(renderer, scene, car) {
    this.renderer = renderer;
    this.scene = scene;
    this.car = car;
    this.materials = ['paint', 'paintPlain', 'hard', 'chrome', 'brushed', 'darkChrome',
      'silver', 'mirrorGlass', 'glass', 'head', 'clearLens', 'turn', 'amber', 'tail'].map(k => car.mats[k]);
    this.materials.push(car.softPane.material, car.hardPane.material);
    this.rear = new THREE.PerspectiveCamera(24, 2.85, 0.1, 40000);
    this.mirror = new THREE.WebGLRenderTarget(512, 180, { type: THREE.HalfFloatType });
    this.mirror.texture.repeat.x = -1;
    this.mirror.texture.offset.x = 1;
    car.sideMirror.material.map = car.mirror.material.map = this.mirror.texture;
    this.tick = this.wait = 0;
  }

  configure(size) {
    this.bind(null);
    probe.on.value = 0; probe.cube.value = null;
    this.target?.dispose(); this.raw?.dispose();
    this.target = size ? new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearMipmapLinearFilter, depthBuffer: false }) : null;
    this.raw = size ? new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }) : null;
    if (size) {
      this.camera = new THREE.CubeCamera(0.12, 40000, this.target);
      this.camera.coordinateSystem = this.renderer.coordinateSystem;
      this.camera.updateCoordinateSystem();
    }
    this.invalidate();
  }

  // Hide what the car draws but leave its lamps in the scene: a different
  // number of lights would make three compile every landscape shader again.
  hideCar(on) {
    if (on) {
      this.hidden = [];
      this.car.root.traverse((o) => { if ((o.isMesh || o.isPoints || o.isSprite || o.isLine) && o.layers.mask) { this.hidden.push(o, o.layers.mask); o.layers.mask = 0; } });
    } else for (let i = 0; i < this.hidden.length; i += 2) this.hidden[i].layers.mask = this.hidden[i + 1];
  }

  invalidate() {
    this.face = 0; this.hurry = 6; // a new place: all six sides at once
    this.lastHour = -100;
  }

  bind(texture) {
    for (const m of this.materials) {
      m.envMap = texture;
      m.needsUpdate = true;
    }
  }

  update(hour, cockpit, tier, rain) {
    const { car, renderer, scene, camera, target } = this;
    const balanced=tier==='Medium';
    const rear = cockpit && (!car.mirror.visible || ++this.tick % (low?4:balanced?3:2) === 0);
    car.sideMirror.visible = car.mirror.visible = cockpit;
    const p = car.root.position;
    // The smallest machines take one look around at once, then renew it a side
    // at a time, far apart: without surroundings chrome is black and paint plastic.
    const low = tier === 'Low', resting = low && !this.hurry && probe.on.value && rain === this.rain && ++this.wait < 24;
    if (!resting) this.wait = 0;
    const capture = target && !resting && (this.face || rain!==this.rain || Math.abs(hour - this.lastHour) > (balanced?.11:.06) ||
      Math.hypot(p.x - camera.position.x, p.z - camera.position.z) > (low?12:balanced?4:1.5));
    if (!capture && !rear) return;
    const old = renderer.getRenderTarget(), shadows = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    this.hideCar(true);
    try {
      if (rear) {
        this.rear.position.set(0, 1.22, 0.11).applyMatrix4(car.cab.matrixWorld);
        this.rear.quaternion.setFromRotationMatrix(car.cab.matrixWorld);
        this.rear.rotateX(-0.045);
        renderer.setRenderTarget(this.mirror);
        renderer.render(scene, this.rear);
      }
      if (capture) {
        if (!this.face) {
          camera.position.copy(p).y += 0.96;
          camera.updateMatrixWorld();
          this.lastHour = hour;
          this.rain = rain;
        }
        renderer.setRenderTarget(this.raw);
        renderer.render(scene, camera.children[this.face]);
        cleaner.uniforms.map.value = this.raw.texture;
        // the mip chain is made once, with the last face
        target.texture.generateMipmaps = this.face === 5;
        renderer.setRenderTarget(target, this.face);
        renderer.render(copy, flat);
        if (this.hurry) this.hurry--;
        if (++this.face === 6) {
          this.face = 0;
          // Three's PMREM cache filters the complete cube once, on next use.
          target.texture.needsPMREMUpdate = true;
          probe.cube.value = target.texture; probe.on.value = 1; probe.at.value.copy(camera.position);
          if (this.materials[0].envMap !== target.texture) this.bind(target.texture);
        }
      }
    } finally {
      renderer.setRenderTarget(old);
      renderer.shadowMap.autoUpdate = shadows;
      this.hideCar(false);
    }
  }
}
