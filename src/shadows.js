import { CSM } from 'three/addons/csm/CSM.js';

// Keep one sun shadow on touch devices. On desktop concentrate the first
// cascade on the car and the second on the next section of road.
export function configureShadows(scene, camera, sky) {
  if (matchMedia('(pointer: coarse)').matches) return () => {};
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
  const update = () => {
    camera.updateMatrixWorld();
    if (Math.abs(camera.fov - fov) > .5 || aspect !== camera.aspect) {
      fov = camera.fov;
      aspect = camera.aspect;
      csm.updateFrustums();
    }
    for (const light of csm.lights) {
      light.color.copy(sky.sun.color);
      light.intensity = sky.sun.intensity;
    }
    csm.lightDirection.copy(sky.env.lightDir).negate();
    csm.update();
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
