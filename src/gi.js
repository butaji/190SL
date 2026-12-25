// Precomputed terrain light transport and aerial perspective.
//
// At load, every cell of a coarse grid over the height field gets eight
// horizon angles (one per 45 degrees of azimuth) and a sky visibility
// value. A cell's nearby terrain albedo is kept as a bounce colour. The
// three textures are sampled by world xz in a shared shader patch, so a
// valley reads darker and warmer near sunlit limestone while a ridge
// opens to the sky. The sun term uses the horizon at the sun's azimuth,
// so it follows the time of day without per-frame ray marching.
import * as THREE from 'three';
import { clamp } from './util.js';

export const GI_RES = 128;
const AZ = 8;
const HEIGHT_MAX = 1400; // metres searched for blocking ridges

// Sun state, written once per frame by the sky. Shared by every patch.
export const SUN = { dir: new THREE.Vector3(0, 1, 0), col: new THREE.Color(1, 1, 1) };

// Build the three coarse textures for a world. Returns a bundle whose
// uniforms feed patchGI(); the bake is kept below ~300 ms on desktop.
export function buildGI(world) {
  const t0 = performance.now();
  const R = GI_RES, SIZE = world.size, HALF = SIZE / 2, cell = SIZE / R;
  const A = new Uint8Array(R * R * 4), B = new Uint8Array(R * R * 4), C = new Uint8Array(R * R * 4);
  // Terrain albedo sampled on the coarse grid from the baked vertex colours
  const geo = world.terrain.geometry, colAttr = geo.attributes.color;
  const V = world.hgt ? Math.round(Math.sqrt(world.hgt.length)) : 0;
  const vcell = SIZE / (V - 1);
  const alb = new Float32Array(R * R * 3);
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    const vi = clamp(Math.round((i + 0.5) * cell / vcell), 0, V - 1), vj = clamp(Math.round((j + 0.5) * cell / vcell), 0, V - 1);
    const k = vj * V + vi, o = (j * R + i) * 3;
    alb[o] = colAttr.getX(k); alb[o + 1] = colAttr.getY(k); alb[o + 2] = colAttr.getZ(k);
  }
  // box blur of albedo over about 3 cells: the light bouncing into a valley
  const bounce = new Float32Array(R * R * 3);
  const rad = 3;
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let dj = -rad; dj <= rad; dj++) for (let di = -rad; di <= rad; di++) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= R || jj >= R) continue;
      const o = (jj * R + ii) * 3;
      r += alb[o]; g += alb[o + 1]; b += alb[o + 2]; n++;
    }
    const o = (j * R + i) * 3;
    bounce[o] = r / n; bounce[o + 1] = g / n; bounce[o + 2] = b / n;
  }
  const enc = (v) => clamp(Math.round(v * 255), 0, 255);
  // bilinear height from the terrain grid, inlined for the horizon march
  const V1 = V, H = world.hgt, fastH = (x, z) => {
    const fx = (x + HALF) / (SIZE / (V1 - 1)), fz = (z + HALF) / (SIZE / (V1 - 1));
    if (fx < 0 || fz < 0 || fx >= V1 - 1 || fz >= V1 - 1) return world.heightRaw(x, z);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * V1 + i;
    const h00 = H[k], h10 = H[k + 1], h01 = H[k + V1], h11 = H[k + V1 + 1];
    return u + v < 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  };
  const horizon = new Float32Array(AZ);
  for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
    const x = -HALF + (i + 0.5) * cell, z = -HALF + (j + 0.5) * cell;
    const y0 = fastH(x, z);
    let vis = 0;
    for (let a = 0; a < AZ; a++) {
      const th = a * Math.PI / 4, dx = Math.cos(th), dz = Math.sin(th);
      let maxT = 0;
      for (let s = 5; s < HEIGHT_MAX; s *= 1.16) {
        const t = (fastH(x + dx * s, z + dz * s) - y0) / s;
        if (t > maxT) maxT = t;
      }
      horizon[a] = Math.atan(maxT);
      vis += 1 - Math.sin(horizon[a]);
    }
    vis /= AZ;
    const k = (j * R + i) * 4;
    for (let a = 0; a < 4; a++) { A[k + a] = enc(horizon[a] / (Math.PI / 2)); B[k + a] = enc(horizon[a + 4] / (Math.PI / 2)); }
    const o = (j * R + i) * 3;
    C[k] = enc(bounce[o]); C[k + 1] = enc(bounce[o + 1]); C[k + 2] = enc(bounce[o + 2]); C[k + 3] = enc(vis);
  }
  const tex = (data) => {
    const t = new THREE.DataTexture(data, R, R, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.magFilter = t.minFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    return t;
  };
  const uniforms = {
    giA: { value: tex(A) }, giB: { value: tex(B) }, giC: { value: tex(C) },
    giOrigin: { value: new THREE.Vector2(-HALF, -HALF) }, giSize: { value: SIZE },
    giSun: { value: SUN.dir }, giSunCol: { value: SUN.col },
  };
  return { uniforms, bakeMs: performance.now() - t0 };
}

// Shared uniform objects for the aerial fog (sun-tinted, height-aware).
const AER = { sun: { value: SUN.dir }, col: { value: SUN.col } };

const GI_FRAG = /* glsl */`
  uniform sampler2D giA, giB, giC;
  uniform vec2 giOrigin; uniform float giSize;
  uniform vec3 giSun, giSunCol;
  varying vec3 vGIW; varying vec3 vGIN;
  float giH(vec4 a, vec4 b, int k){ k = k - 8*(k/8); return k < 4 ? a[k] : b[k-4]; }
`;

// Adds the baked occlusion, horizon sun visibility and bounce light to a
// standard material. Call with the object's bundle from buildGI().
export function patchGI(material, bundle) {
  const prev = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.onBeforeCompile = function (sh, renderer) {
    if (prev) prev.call(this, sh, renderer);
    Object.assign(sh.uniforms, bundle.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGIW; varying vec3 vGIN;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        { vec4 gw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            gw = instanceMatrix * gw;
          #endif
          vGIW = (modelMatrix * gw).xyz; vGIN = normalize(mat3(modelMatrix) * objectNormal); }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GI_FRAG)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec2 guv = clamp((vGIW.xz - giOrigin) / giSize, 0.0, 1.0);
          vec4 ga = texture2D(giA, guv), gb = texture2D(giB, guv), gc = texture2D(giC, guv);
          float sv = gc.a;
          // horizon at the sun azimuth, interpolated between the eight samples
          float idx = mod(atan(giSun.z, giSun.x) + 6.2831853, 6.2831853) * 1.2732395;
          int i0 = int(floor(idx));
          float f = fract(idx);
          float hz = mix(giH(ga, gb, i0), giH(ga, gb, i0 + 1), f) * 1.5707963;
          float se = asin(clamp(giSun.y, -1.0, 1.0));
          float sunVis = smoothstep(hz - 0.025, hz + 0.025, se);
          // near the camera the cascaded shadows already answer; far away use the horizon
          float far = smoothstep(90.0, 230.0, distance(vGIW, cameraPosition));
          reflectedLight.directDiffuse *= mix(1.0, mix(0.2, 1.0, sunVis), far);
          // skylight is blue in shade and open ground is brighter
          vec3 shadeTint = vec3(0.93, 0.98, 1.05);
          reflectedLight.indirectDiffuse *= mix(shadeTint, vec3(1.0), sv) * mix(0.5, 1.0, sv) * 1.3;
          float sunUp = max(giSun.y, 0.0);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * gc.rgb * giSunCol * sunUp * (1.0 - sv) * 0.14 * (0.3 + 0.7 * sunVis);
        }`);
  };
  material.customProgramCacheKey = function () { return (key ? key.call(this) : 'std') + '+gi'; };
  return material;
}

// Sun-tinted aerial perspective: fog is warm towards the sun, blue away from
// it, thinner close to the lens and thinning with altitude.
export function patchAerial(material) {
  const prev = material.onBeforeCompile;
  const key = material.customProgramCacheKey;
  material.onBeforeCompile = function (sh, renderer) {
    if (prev) prev.call(this, sh, renderer);
    Object.assign(sh.uniforms, { aerSun: AER.sun, aerCol: AER.col });
    sh.vertexShader = sh.vertexShader
      .replace('#include <fog_pars_vertex>', '#include <fog_pars_vertex>\nvarying vec3 vAW;')
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        { vec4 aw = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            aw = instanceMatrix * aw;
          #endif
          vAW = (modelMatrix * aw).xyz; }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <fog_pars_fragment>', `#include <fog_pars_fragment>
        uniform vec3 aerSun, aerCol; varying vec3 vAW;`)
      .replace('#include <fog_fragment>', `#ifdef USE_FOG
          #ifdef FOG_EXP2
            float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          #else
            float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
          #endif
          vec3 aV = normalize(vAW - cameraPosition);
          float towards = clamp(dot(aV, aerSun), -1.0, 1.0);
          float warm = smoothstep(-0.1, 1.0, towards) * (0.35 + 0.65 * smoothstep(0.0, 0.5, aerCol.r + aerCol.g));
          float fwdScatter = pow(max(towards, 0.0), 8.0);
          vec3 sunFog = fogColor * vec3(1.10, 0.99, 0.86);
          vec3 skyFog = fogColor * vec3(0.95, 0.985, 1.02);
          vec3 tint = mix(skyFog, sunFog, clamp(warm + fwdScatter * 0.25, 0.0, 1.0));
          // thin near the lens, thicker in the valleys (height falloff)
          float nearThin = smoothstep(20.0, 260.0, vFogDepth);
          float alt = exp(-max(vAW.y, 0.0) / 420.0);
          fogFactor *= mix(0.45, 1.0, nearThin) * mix(0.55, 1.0, alt);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, tint, clamp(fogFactor, 0.0, 1.0));
        #endif`);
  };
  material.customProgramCacheKey = function () { return (key ? key.call(this) : 'std') + '+aer'; };
  return material;
}

// Per-frame sun state for every patch. dir points towards the sun.
export function setSun(dir, color, intensity) {
  SUN.dir.copy(dir);
  SUN.col.copy(color).multiplyScalar(intensity);
}

// Everything standing on the land: sunlight bounced up from the ground (so
// undersides and backlit faces are not black) and the same air as the terrain.
export function patchProps(root) {
  const seen = new Set();
  root.traverse((o) => {
    for (const m of [o.material].flat()) {
      if (!m || seen.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial)) continue;
      seen.add(m);
      // own key: every wrapper has the same source, so three cannot tell them apart
      const own = Object.hasOwn(m, 'customProgramCacheKey');
      const prev = m.onBeforeCompile, base = own ? m.customProgramCacheKey() : prev.toString();
      if (base.includes('+aer')) continue;
      m.onBeforeCompile = function (sh, renderer) {
        prev.call(this, sh, renderer);
        Object.assign(sh.uniforms, { bncSun: { value: SUN.dir }, bncCol: { value: SUN.col } });
        sh.fragmentShader = sh.fragmentShader
          .replace('#include <common>', '#include <common>\nuniform vec3 bncSun, bncCol;')
          .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
            { float down = 0.5 - 0.5 * inverseTransformDirection(normal, viewMatrix).y;
              reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.34, 0.29, 0.20) * bncCol * max(bncSun.y, 0.0) * (0.12 + 0.88 * down) * 0.318; }`);
      };
      m.customProgramCacheKey = () => base + '+bounce';
      patchAerial(m);
      m.needsUpdate = true;
    }
  });
}
