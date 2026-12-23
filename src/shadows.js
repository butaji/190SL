import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';

// One sun shadow for touch devices. It lies ahead of the camera rather than
// around the car, moves in whole texels so edges stand still, and thins out
// towards its border, so shadows ahead arrive softly instead of being cut off.
function singleShadow(camera, sky) {
  const HALF = 72, AHEAD = 42, chunk = 'shadowmap_pars_fragment', end = 'return mix( 1.0, shadow, shadowIntensity );';
  // the first match is the sun's; the second belongs to point lights
  THREE.ShaderChunk[chunk] = THREE.ShaderChunk[chunk].replace(end, `vec2 rim = abs( shadowCoord.xy - 0.5 ) * 2.0;
    shadow = mix( shadow, 1.0, smoothstep( 0.72, 0.98, max( rim.x, rim.y ) ) );
    ${end}`);
  const { sun } = sky, cam = sun.shadow.camera;
  cam.left = cam.bottom = -HALF; cam.right = cam.top = HALF; cam.updateProjectionMatrix();
  sun.shadow.normalBias = 0.026;
  const to = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3();
  return () => {
    const ld = sky.env.lightDir;
    camera.getWorldDirection(to).setY(0).normalize();
    at.copy(camera.position).addScaledVector(to, AHEAD);
    const texel = 2 * HALF / sun.shadow.mapSize.x;
    right.crossVectors(Y, ld).normalize(); up.crossVectors(ld, right);
    const x = at.dot(right), y = at.dot(up);
    at.addScaledVector(right, Math.round(x / texel) * texel - x).addScaledVector(up, Math.round(y / texel) * texel - y);
    sun.target.position.copy(at); sun.position.copy(at).addScaledVector(ld, 300);
  };
}

// Touch devices keep one sun shadow. On desktop concentrate the first
// cascade on the car and the second on the next section of road.
export function configureShadows(scene, camera, sky) {
  if (matchMedia('(pointer: coarse)').matches) return singleShadow(camera, sky);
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
