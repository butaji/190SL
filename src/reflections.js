import * as THREE from 'three';
import { probe } from './finish.js';

// Keep the sky's diffuse lighting on the landscape. Only the car needs a
// local environment. Freeze the probe origin while recording its six faces.
export class CarReflections {
  constructor(renderer, scene, car) {
    this.renderer = renderer;
    this.scene = scene;
    this.car = car;
    this.materials = ['paint', 'paintPlain', 'hard', 'chrome', 'brushed', 'darkChrome',
      'glass', 'head', 'clearLens', 'turn', 'amber', 'tail'].map(k => car.mats[k]);
    this.materials.push(car.softPane.material, car.hardPane.material);
    this.rear = new THREE.PerspectiveCamera(22, 4, 0.1, 40000);
    this.mirror = new THREE.WebGLRenderTarget(512, 128, { type: THREE.HalfFloatType });
    this.mirror.texture.repeat.x = -1;
    this.mirror.texture.offset.x = 1;
    car.sideMirror.material.map = car.mirror.material.map = this.mirror.texture;
    this.tick = 0;
  }

  configure(size) {
    this.bind(null);
    probe.on.value = 0; probe.cube.value = null;
    this.target?.dispose();
    this.target = size ? new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false, minFilter: THREE.LinearMipmapLinearFilter }) : null;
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
    this.face = 0;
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
    const rear = cockpit && (!car.mirror.visible || ++this.tick % (balanced?3:2) === 0);
    car.sideMirror.visible = car.mirror.visible = cockpit;
    const p = car.root.position;
    const capture = target && (this.face || rain!==this.rain || Math.abs(hour - this.lastHour) > (balanced?.11:.06) ||
      Math.hypot(p.x - camera.position.x, p.z - camera.position.z) > (balanced?4:1.5));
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
        // the mip chain is made once, with the last face
        target.texture.generateMipmaps = this.face === 5;
        renderer.setRenderTarget(target, this.face);
        renderer.render(scene, camera.children[this.face]);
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
