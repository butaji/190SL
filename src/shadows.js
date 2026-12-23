import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';

// One map for tablets and phones. It covers the car and the road the camera
// looks at rather than the land behind it, and it moves in whole texels, so
// edges stay put on the ground instead of crawling as the car drives.
const REACH = 36;
function singleShadow(camera, sky, focus) {
  const { sun } = sky, cam = sun.shadow.camera;
  cam.left = cam.bottom = -REACH; cam.right = cam.top = REACH;
  cam.updateProjectionMatrix();
  sun.shadow.normalBias = .02;
  const dir = new THREE.Vector3(), ahead = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  return () => {
    dir.copy(sun.position).sub(sun.target.position).normalize();
    camera.getWorldDirection(ahead).setY(0).normalize();
    const centre = sun.target.position.copy(focus()).addScaledVector(ahead, REACH * .6);
    x.crossVectors(up, dir).normalize();
    y.crossVectors(dir, x);
    const texel = 2 * REACH / sun.shadow.mapSize.x;
    for (const axis of [x, y]) {
      const at = centre.dot(axis);
      centre.addScaledVector(axis, Math.round(at / texel) * texel - at);
    }
    sun.position.copy(centre).addScaledVector(dir, 300);
    sun.updateMatrixWorld();
    sun.target.updateMatrixWorld();
  };
}

// Keep one sun shadow on touch devices. On desktop concentrate the first
// cascade on the car and the second on the next section of road.
export function configureShadows(scene, camera, sky, focus) {
  if (matchMedia('(pointer: coarse)').matches) return singleShadow(camera, sky, focus);
  scene.remove(sky.sun, sky.sun.target);
  const csm = new CSM({
    parent: scene, camera, cascades: 2, maxFar: 135, lightFar: 600,
    shadowMapSize: 1536, shadowBias: -.00012, mode: 'custom',
    customSplitsCallback: (_, near, far, breaks) => breaks.push(21 / far, 1)
  });
  csm.fade = true;
  csm.lights[0].shadow.normalBias = .012;
  csm.lights[1].shadow.normalBias = .065;
  const registered = new WeakSet();
  function register(root) {
    const materials = new Set();
    root.traverse(o => {
      if (o.material) for (const mat of [o.material].flat()) {
        if (mat.isMeshStandardMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial) materials.add(mat);
      }
    });
    for (const mat of materials) {
      if (registered.has(mat)) continue;
      registered.add(mat);
      // Preserve the terrain, foliage, damage and road shader customizations.
      const setup = mat.onBeforeCompile;
      const key = mat.customProgramCacheKey();
      csm.setupMaterial(mat);
      mat.addEventListener('dispose',()=>csm.shaders.delete(mat));
      const cascade = mat.onBeforeCompile;
      mat.customProgramCacheKey = () => key + '-csm';
      mat.onBeforeCompile = function (shader, renderer) {
        setup.call(this, shader, renderer);
        cascade.call(this, shader, renderer);
      };
    }
  }
  register(scene);
  let fov = 0, aspect = 0;
  // Keep dynamic near shadows current. Cache the outer cascade in world
  // space until motion, sunlight, or the refresh deadline invalidates it.
  const far=csm.lights[1].shadow;
  far.autoUpdate=false;
  const eye=camera.position.clone(), view=camera.quaternion.clone(), sun=sky.env.lightDir.clone();
  let age=0;
  const update = tier => {
    camera.updateMatrixWorld();
    if (Math.abs(camera.fov - fov) > .5 || aspect !== camera.aspect) {
      fov = camera.fov;
      aspect = camera.aspect;
      csm.updateFrustums();
      far.needsUpdate=true;
    }
    for (const light of csm.lights) {
      light.color.copy(sky.sun.color);
      light.intensity = sky.sun.intensity;
    }
    csm.lightDirection.copy(sky.env.lightDir).negate();
    csm.update();
    const interval=tier==='Ultra'?1:tier==='High'?3:6;
    if(!far.map || ++age>=interval || far.needsUpdate || eye.distanceToSquared(camera.position)>4 ||
      Math.abs(view.dot(camera.quaternion))<.9998 || sun.distanceToSquared(sky.env.lightDir)>.00001) {
      far.needsUpdate=true;
      eye.copy(camera.position);
      view.copy(camera.quaternion);
      sun.copy(sky.env.lightDir);
      age=0;
    }
  };
  update.setSize = size => {
    if (size === csm.shadowMapSize) return;
    csm.shadowMapSize = size;
    for (const {shadow} of csm.lights) {
      shadow.mapSize.setScalar(size);
      shadow.map?.dispose();
      shadow.map = null;
    }
  };
  update.register = register;
  return update;
}
