import * as THREE from 'three';
import { canvasTex } from './util.js';
import { SUN } from './gi.js';

// Material shader patches for the car: 1957 cellulose lacquer, chrome,
// tyres, leather and headlamp glass. Each patch is a few ALU ops per
// fragment; no extra passes and no transmission.

// GLSL value noise and a cheap hash shared by the patches below.
const GLSL_NOISE = `
float fhash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float vnoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(fhash(i), fhash(i + vec3(1,0,0)), f.x), mix(fhash(i + vec3(0,1,0)), fhash(i + vec3(1,1,0)), f.x), f.y);
  float b = mix(mix(fhash(i + vec3(0,0,1)), fhash(i + vec3(1,0,1)), f.x), mix(fhash(i + vec3(0,1,1)), fhash(i + vec3(1,1,1)), f.x), f.y);
  return mix(a, b, f.z);
}`;

// Chain onto any onBeforeCompile already set on the material.
function patch(mat, fn) {
  const prev = mat.onBeforeCompile, own = Object.hasOwn(mat, 'customProgramCacheKey') ? mat.customProgramCacheKey() : '';
  mat.onBeforeCompile = (sh, r) => { if (prev) prev(sh, r); fn(sh); };
  // every finish names its own program, or two alike in all else would share one
  const key = own + '|' + mat.userData.finishKey + (mat.userData.surround || '') + fn.toString().length;
  mat.customProgramCacheKey = () => key;
}

// Lacquer: base colour with road film, fine metallic pigment, edge
// darkening, fine orange peel in the clearcoat normal only, and the
// scrape / crack / flake marks from the damage model.
// `axles` gives the frame z of the front and rear axle (for wheel wake).
// Metallic paint as measured on real cars (Guenther et al. 2005, a goniometer
// and three fitted lobes): hardly any pigment, a wide glow and a tighter one
// from flakes that lie almost flat, and the varnish as a sharp mirror on top.
const flakes = THREE.ShaderChunk.lights_physical_pars_fragment.replace(
  'reflectedLight.directSpecular += irradiance * BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material );', `
  if (metalness > 0.3) {
    PhysicalMaterial wide = material; wide.roughness = 0.62;
    reflectedLight.directSpecular += irradiance * (0.6 * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, material) + 0.45 * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, wide));
  } else reflectedLight.directSpecular += irradiance * BRDF_GGX(directLight.direction, geometryViewDir, geometryNormal, material);`);
if (!flakes.includes('wide.roughness')) console.error('light chunk changed: flake patch not applied');

export function patchPaint(mat, axles) {
  mat.userData.finishKey = 'paint';
  patch(mat, (sh) => {
    sh.uniforms.uTrim = mat.userData.trim; sh.uniforms.uRug = mat.userData.mat;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aDmg; attribute vec3 aCrk; attribute float aScr;
        varying float vDmg; varying vec3 vDP; varying vec3 vCrk; varying float vScr;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vDmg = aDmg; vDP = position; vCrk = aCrk; vScr = aScr;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uTrim, uRug;
        varying float vDmg; varying vec3 vDP; varying vec3 vCrk; varying float vScr;
        ${GLSL_NOISE}
        vec3 peelNormal(vec3 pos, vec3 n, float h, float s) {
          vec3 dpx = dFdx(pos), dpy = dFdy(pos);
          float dhx = dFdx(h) * s, dhy = dFdy(h) * s;
          vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
          float det = dot(dpx, r1);
          // on a sliver of a triangle det is nothing: dividing by it made white sparks
          vec3 g = sign(det) * (dhx * r1 + dhy * r2) / max(abs(det), 1e-12);
          return normalize(n - clamp(g, -0.3, 0.3));
        }`)
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= metalnessCabin;')
      .replace('#include <lights_physical_pars_fragment>', flakes)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float px = length(fwidth(vDP));
        float closeUp = 1.0 - smoothstep(0.001, 0.004, px);
        // road film on the lower sills and in the wake behind each wheel
        float dust = 1.0 - smoothstep(0.19, 0.49, vDP.y);
        float wheelWake = max(exp(-pow((vDP.z - ${axles.front.toFixed(4)}) * 2.6, 2.0)), exp(-pow((vDP.z - ${axles.rear.toFixed(4)}) * 2.6, 2.0)));
        wheelWake *= (1.0 - smoothstep(0.08, 0.42, vDP.y)) * smoothstep(0.35, 0.6, abs(vDP.x));
        dust = max(dust, wheelWake * 0.8);
        // fine metallic pigment: only metallic colours have it (metalness > 0)
        float fleck = fhash(floor(vDP * 720.0));
        diffuseColor.rgb *= 1.0 + (fleck - 0.5) * closeUp * metalness * 0.16;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.21, 0.17, 0.12), dust * 0.055);

        // the wheel wells and the grille mouth are black undercoat, not paint
        float cavity = 0.0, metalnessCabin = 1.0;
        { float ax = abs(vDP.x);
          float f = length(vDP.zy - vec2(${axles.front.toFixed(4)}, 0.327)), r = length(vDP.zy - vec2(${axles.rear.toFixed(4)}, 0.327));
          cavity = max(step(ax, 0.762) * step(f, 0.368) * step(vDP.y, 0.66), step(ax, 0.785) * step(r, 0.36) * step(vDP.y, 0.60));
          // and so is the inside of the arch right up to its rolled edge, an exact circle
          vec2 rim = vec2(0.3445, 0.3395), soft = fwidth(vec2(f, r)) + 1e-4, lie = smoothstep(rim + soft, rim - soft, vec2(f, r));
          cavity = max(cavity, step(0.43, ax) * max(lie.x * step(vDP.y, 0.636), lie.y * step(vDP.y, 0.589 + 0.047 * (vDP.z - ${axles.rear.toFixed(4)}))));
          vec2 m = vec2(ax / ${axles.mouthA}, 0.0); float up = vDP.y - ${axles.mouthY}; m.y = up > 0.0 ? up / max(0.03, ${axles.mouthB} - 0.047 * m.x * m.x) : -up / 0.107; if (up < 0.0) m.x /= 1.0 - 0.13 * min(1.5, m.y * m.y); m = pow(m, vec2(up > 0.0 ? 5.0 : 2.5));
          cavity = max(cavity, step(dot(m, m), vDP.z < ${(axles.mouth - 0.006).toFixed(4)} - 0.5 * ax * ax ? 1.12 : 0.94) * step(vDP.z, ${(axles.mouth + 0.012).toFixed(4)} - 0.5 * ax * ax) * step(1.0, vDP.z));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.006), cavity);
          // the cabin side of the same shell: plain leather door panels,
          // carpet on the floor, the kick panels and the toe board
          float cabin = step(ax, 0.7) * step(0.32, vDP.y) * step(vDP.y, mix(0.8, 0.872, smoothstep(-0.85, -0.6, vDP.z))) * step(-1.01, vDP.z) * step(vDP.z, 0.7) * step(0.44, r);
          float rug = max(step(vDP.y, 0.45), step(ax > 0.55 ? 0.5 : 0.24, vDP.z) * step(vDP.y, 0.7)); // trimmed up to the dash, and above it by the screen
          vec3 lining = mix(uTrim, uRug * (0.75 + 0.5 * mix(vnoise(vDP * 620.0) * 0.7 + 0.3 * vnoise(vDP * 210.0), clamp((vnoise(vDP * 300.0) - 0.5) * 1.4 + 0.5, 0.0, 1.0), smoothstep(0.0007, 0.0018, length(fwidth(vDP))))), rug);
          diffuseColor.rgb = mix(diffuseColor.rgb, lining, cabin * (1.0 - cavity));
          metalnessCabin = 1.0 - cabin; cavity = max(cavity, cabin); }

        float dmg = clamp(vDmg, 0.0, 1.0);
        float sa = vScr, run = cos(sa) * vDP.x + sin(sa) * vDP.z;
        // a flank slides along its own length: lines keep their height and drift slowly
        float edgeHash = vnoise(vec3(run * 5.0, vDP.y * 70.0, 3.0));
        float scrape = smoothstep(0.25, 0.8, dmg * (0.7 + 0.5 * edgeHash));
        // scratches run along the direction the body slid
        float yy = vDP.y + 0.004 * vnoise(vec3(run * 3.0, 2.0, 5.0));
        float fine = vnoise(vec3(run * 2.2, yy * 620.0, 1.0)), broad = vnoise(vec3(run * 1.1, yy * 150.0, 8.0));
        float gap = smoothstep(0.25, 0.6, vnoise(vec3(run * 6.0, yy * 45.0, 4.0)));
        float scratch = clamp(smoothstep(0.62, 0.8, fine) + 0.8 * smoothstep(0.62, 0.78, broad), 0.0, 1.0) * gap;
        vec3 bare = mix(vec3(0.17, 0.165, 0.16), vec3(0.42, 0.41, 0.4), scratch);
        diffuseColor.rgb = mix(diffuseColor.rgb, bare, max(scrape * 0.5 * smoothstep(0.35, 0.65, broad), smoothstep(0.08, 0.3, dmg) * scratch));

        // radiating cracks at the creases: grey primer, then bare metal in flakes
        float spokes = 1.0 - smoothstep(0.0, 0.12, abs(sin(vCrk.y * 7.0 + 0.9 * sin(vCrk.z * 11.0))));
        float span = smoothstep(0.12, 0.35, vCrk.z) * (1.0 - smoothstep(0.9, 1.3, vCrk.z));
        float crackMask = vCrk.x * spokes * span;
        float primer = smoothstep(0.12, 0.35, crackMask);
        float bareMask = primer * step(0.55, fhash(floor(vDP * 260.0))) * smoothstep(0.35, 0.8, vCrk.x);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.20, 0.19, 0.18), primer * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.27, 0.27, 0.28), bareMask);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor + dust * 0.15 + primer * 0.35, 0.7, clamp(vDmg * 1.4, 0.0, 1.0));`)
      .replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>
        // orange peel: a few millimetres of waviness in the coat only
        float peel = vnoise(vDP * 160.0) * 0.6 + vnoise(vDP * 60.0) * 0.4;
        float peelFade = 1.0 - smoothstep(0.004, 0.012, px);
        clearcoatNormal = peelNormal(-vViewPosition, clearcoatNormal, peel, 0.15e-4 * peelFade);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        // slight edge darkening of the lacquer on surfaces turning away
        material.diffuseColor *= 1.0 - 0.12 * pow(1.0 - ndv, 3.0);
        material.clearcoat *= 1.0 - cavity; material.clearcoatF0 = vec3(0.045); // varnish: any more and the sky turns red into pink
        material.roughness = mix(material.roughness, 1.0, cavity); material.specularColor *= 1.0 - cavity;
        // pigment under lacquer has no surface of its own to shine: only the coat
        // mirrors. A second mirror below it is what makes enamel look like metal.
        // metallic paint: every flake lies at its own slight angle and glints alone
        if (metalness > 0.0) {
          float flakeSeen = 1.0 - smoothstep(0.0004, 0.0011, px);
          vec3 cell = floor(vDP * 1500.0);
          vec3 tilt = vec3(fhash(cell), fhash(cell + 17.0), fhash(cell + 31.0)) - 0.5;
          normal = normalize(normal + tilt * 0.09 * flakeSeen);
        }
        material.specularColor *= mix(0.09, 1.0, smoothstep(0.0, 0.3, metalness));
        material.clearcoat *= (1.0 - clamp(vDmg * 1.5, 0.0, 1.0)) * (1.0 - primer);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // film is exposed for the car: a pale one in full sun keeps its colour
        reflectedLight.directDiffuse *= 1.0 - 0.38 * smoothstep(0.1, 0.4, dot(material.diffuseColor, vec3(0.2126, 0.7152, 0.0722)));`);
  });
}

// Chrome: slightly blurred broad reflections, faint fine scratches and dust,
// and a floor so the reflections never crush to black.
export function patchChrome(mat) {
  mat.userData.finishKey = 'chrome';
  patch(mat, (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vDP;
        ${GLSL_NOISE}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float scratchLine = step(0.9, fhash(vec3(floor(vDP.y * 1400.0), floor(vDP.x * 40.0), floor(vDP.z * 40.0))));
        float chromeDust = vnoise(vDP * 35.0);
        roughnessFactor = max(roughnessFactor, 0.045) + 0.02 * scratchLine + 0.03 * chromeDust;`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        gl_FragColor.rgb = max(gl_FragColor.rgb, vec3(0.008, 0.009, 0.012));`);
  });
}

// The inside mirror as anyone but the driver sees it: a sharp picture of what
// lies behind, and below the horizon the seats and the hood cover, not the road.
export function patchSilver(mat) {
  mat.userData.finishKey = 'silver';
  patch(mat, (sh) => {
    sh.uniforms.uCarInv = carFrame; sh.uniforms.uTrim = mat.userData.trim;
    sh.uniforms.tSharp = probe.cube; sh.uniforms.uSharp = probe.on; sh.uniforms.uProbe = probe.at;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <envmap_physical_pars_fragment>', mirrored)
      .replace('#include <common>', `#include <common>
        uniform mat4 uCarInv; uniform samplerCube tSharp; uniform float uSharp; uniform vec3 uProbe, uTrim; ${GLSL_NOISE}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        { mat3 toCar = mat3(uCarInv) * transpose(mat3(viewMatrix));
          vec3 from = (uCarInv * vec4(cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition, 1.0)).xyz, d = toCar * reflect(-geometryViewDir, normal);
          // past the tail the low rays run out along the road: a calm grey
          if (d.y < 0.0) radiance = mix(radiance, textureLod(tSharp, normalize(vec3(reflect(-geometryViewDir, normal) * mat3(viewMatrix)) * vec3(1.0, 0.0, 1.0) + vec3(0.0, 0.03, 0.0)), 3.0).rgb * 0.7, uSharp * smoothstep(0.0, 0.04, -d.y));
          float drop = max(0.0, from.y - 0.86) / max(-d.y, 1e-3); vec3 hit = from + d * drop;
          float inside = smoothstep(0.0, 0.03, -d.y) * smoothstep(-1.5, -1.3, hit.z) * smoothstep(0.85, 0.75, abs(hit.x));
          float folds = 0.8 + 0.3 * smoothstep(-0.9, -0.3, hit.z);
          radiance = mix(radiance, uTrim * iblIrradiance * folds * 0.6, inside); }`);
  });
}

// world to car, shared by every car material and refreshed each frame
export const carFrame = { value: new THREE.Matrix4() };
// the surroundings as captured, and where from: see reflections.js
// the car's own tail lamps, for their red streaks in a wet road (w: how bright)
export const tailGlow = { value: [new THREE.Vector4(0, -99, 0, 0), new THREE.Vector4(0, -99, 0, 0)] };
export const probe = { cube: { value: null }, on: { value: 0 }, at: { value: new THREE.Vector3() } };

// Three filters an environment before use, which leaves a mirror slightly out
// of focus. Polished parts read the captured cube itself, and rays that go
// down meet the road where it really is, a hand's breadth below the bumper.
const mirrored = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(
  'vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );', `
  vec4 envMapColor = textureCubeUV( envMap, envMapRotation * reflectVec, roughness );
  float polish = uSharp * (1.0 - smoothstep(0.1, 0.24, roughness));
  if (polish > 0.0) {
    vec3 at = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
    float fall = dot(vec3(uCarInv[0][1], uCarInv[1][1], uCarInv[2][1]), reflectVec);
    float above = (uCarInv * vec4(at, 1.0)).y;
    // sharpness is chosen from the unbent ray: at the horizon, where rays start
    // to bend down to the road, it would jump and draw a dotted line
    vec3 ray = reflectVec, rx = dFdx(reflectVec), ry = dFdy(reflectVec);
    float lod = log2(max(sqrt(max(dot(rx, rx), dot(ry, ry))) * float(textureSize(tSharp, 0).x) * 0.5, 1.0)) + roughness * 6.0 + 0.6 * smoothstep(0.03, 0.2, -fall);
    if (fall < -0.03) ray = mix(ray, normalize(at + reflectVec * (above / -fall) - uProbe), smoothstep(0.03, 0.12, -fall));
    envMapColor.rgb = mix(envMapColor.rgb, textureLod(tSharp, ray, lod).rgb, polish);
  }`);
if (!mirrored.includes('tSharp')) console.error('environment chunk changed: mirror patch not applied');

// What a real car mirrors and a cube map taken above it cannot: the dark
// road under its own sills, and its own body in the bumpers. Both are found by
// following the reflected ray in the car's frame. Paint also takes a greyer
// ambient light, because open shade is filled by road and dust, not only sky.
// Lamps: a silvered bowl behind glass gathers light from the whole view ahead,
// so it is never darker than its surroundings, even on the shaded side.
export function patchLamp(mat, gain) {
  mat.userData.finishKey = 'lamp' + gain;
  patch(mat, (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      reflectedLight.indirectDiffuse *= ${gain.toFixed(2)};`);
  });
}

// Headlamp: one looks through fluted glass into a parabolic mirror. Each ray is
// bent by the flutes, follows to the bowl, and leaves for the real surroundings:
// ground in the upper half, sky in the lower, and a dark band where they meet.
export function patchBowl(mat) {
  mat.userData.finishKey = 'bowl';
  patch(mat, (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAX, vAY; varying vec2 vDisc;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vAX = (modelViewMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz; vAY = (modelViewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz; vDisc = uv * 2.0 - 1.0;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAX, vAY; varying vec2 vDisc;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #ifdef ENVMAP_TYPE_CUBE_UV
      { vec3 X = normalize(vAX), Y = normalize(vAY), Z = cross(X, Y), I = -normalize(vViewPosition);
        vec3 r = normalize(vec3(vec2(dot(I, X), dot(I, Y)) / 1.5 - vec2(dot(normal, X), dot(normal, Y)) * 0.3, -1.0));
        vec2 q = vDisc + r.xy * 0.62 * max(1.0 - dot(vDisc, vDisc), 0.0);
        float far = length(q); q *= min(1.0, 0.97 / max(far, 0.01));
        vec3 o = reflect(r, normalize(vec3(-1.24 * q, 1.0))); o.z = abs(o.z);
        vec3 seen = textureCubeUV(envMap, envMapRotation * inverseTransformDirection(X * o.x + Y * o.y + Z * o.z, viewMatrix), 0.16).rgb * envMapIntensity;
        // silver, seen through slightly green glass; the bulb's shield; the pressed flutes
        float d = length(q), pressed = clamp(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)) / 0.40, 0.35, 1.7);
        // a hundred flutes blend the view: paler than any one reflection in it
        seen = mix(vec3(dot(seen, vec3(0.2126, 0.7152, 0.0722))), seen, 0.4) * 1.3;
        seen *= vec3(0.78, 0.84, 0.82) * pressed * mix(0.30, 1.0, smoothstep(0.13, 0.17, d)) * mix(1.0, 0.45, smoothstep(0.80, 0.98, length(vDisc)));
        reflectedLight.directDiffuse *= 0.10; reflectedLight.indirectDiffuse *= 0.12; reflectedLight.directSpecular *= 0.35;
        reflectedLight.indirectSpecular = seen; }
      #endif`);
  });
}

// Tail lamp glass: one looks through it, bent by the ribs on its inner face, at
// a silvered bowl with its bulb, dark side walls, and the moulded shelves that
// part the colours. All in the lamp's own metres: x across, y up, z out.
export function patchLens(mat, red) {
  mat.userData.finishKey = 'lens' + red;
  mat.customProgramCacheKey = () => 'lens' + red;
  patch(mat, (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>
      #ifndef USE_TANGENT
      attribute vec4 tangent;
      #endif
      varying vec3 vAcross, vLens;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      vAcross = (modelViewMatrix * vec4(tangent.xyz, 0.0)).xyz; vLens = vec3(uv, tangent.w);`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vAcross, vLens;')
      .replace('#include <map_fragment>', `
      float inside = 0.5;
      if (dot(vAcross, vAcross) > 0.1) {
        vec3 X = normalize(vAcross), N0 = normalize(vNormal), Y = normalize(cross(N0, X)), Z = cross(X, Y), D = -normalize(vViewPosition);
        vec3 p = vLens, d = vec3(dot(D, X), dot(D, Y), dot(D, Z)), n = vec3(dot(N0, X), 0.0, dot(N0, Z));
        float px = length(fwidth(p.xy)), rib = 1.0 - smoothstep(0.0012, 0.004, px), ph = p.x / 0.0042 * 6.2832;
        n.x += 0.22 * rib * sin(ph); n = normalize(n);
        vec3 r = refract(d, n, 0.72); r.z = min(r.z, -0.22);
        // which of the three glasses, and its shelf below and above
        vec2 sec = p.y > 0.0061 ? vec2(0.0065, 0.074) : p.y > -0.0306 ? vec2(-0.0302, 0.0057) : vec2(-0.080, -0.031);
        float c = (sec.x + sec.y) * 0.5, t = (p.z - 0.005) / -r.z;
        vec2 q = p.xy + r.xy * t;
        float w = 0.0325 - 0.024 * q.y, soft = 0.002 + px;
        vec3 bowl = normalize(vec3(-(q.x) * 34.0, -(q.y - c) * 38.0, 1.0));
        inside = 0.22 + 0.55 * smoothstep(0.35, 0.95, dot(bowl, normalize(vec3(0.25, 0.65, 0.7)))) + 0.30 * smoothstep(0.90, 0.99, dot(bowl, normalize(vec3(-0.45, -0.35, 0.8))));
        inside = mix(inside, 0.09, smoothstep(w - soft, w + soft, abs(q.x)));
        inside = mix(inside, 0.48, max(1.0 - smoothstep(sec.x - soft, sec.x + soft, q.y), smoothstep(sec.y - soft, sec.y + soft, q.y)));
        // the bulb, standing out from the bowl
        vec3 e = p - vec3(0.0, c, 0.021); float b = length(e - r * dot(e, r) / dot(r, r));
        inside = mix(inside, 0.80 - 0.45 * smoothstep(0.002, 0.0085, b), 0.75 * (1.0 - smoothstep(0.0060, 0.0100 + px, b)));
        // ribs gather light on one flank; the glass edge glows, with a dark join
        inside *= 1.0 + 0.32 * rib * sin(ph + 1.1);
        float rim = min(p.y - sec.x, sec.y - p.y);
        inside = mix(inside, 0.95, 0.7 * (1.0 - smoothstep(0.0016, 0.0024 + px, rim))) * mix(0.35, 1.0, smoothstep(0.0, 0.0005 + px * 0.5, rim));
      }
      diffuseColor.rgb = ${red ? 'vec3(0.62 * inside, 0.030 * inside * inside, 0.026 * inside)' : 'vec3(0.50, 0.485, 0.46) * inside * (0.35 + 0.65 * inside)'};`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= 0.35 + 1.3 * inside;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      reflectedLight.indirectDiffuse *= ${red ? '2.60' : '1.60'};`);
  });
}

// the hide of the seats, which everything polished in the cabin looks at
export const seatHide = { value: new THREE.Color(0x8e1c1c) };
export function patchSurround(mat, paint) {
  mat.userData.surround = paint ? 'paint' : 'metal';
  patch(mat, (sh) => {
    sh.uniforms.uCarInv = carFrame; sh.uniforms.uHide = seatHide; sh.uniforms.uSunAt = { value: SUN.dir }; sh.uniforms.uSunCol = { value: SUN.col };
    sh.uniforms.tSharp = probe.cube; sh.uniforms.uSharp = probe.on; sh.uniforms.uProbe = probe.at;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <envmap_physical_pars_fragment>', mirrored)
      .replace('#include <common>', `#include <common>
        uniform mat4 uCarInv; uniform samplerCube tSharp; uniform float uSharp; uniform vec3 uProbe, uHide, uSunAt, uSunCol;
        float roadH(vec2 p) { p = fract(p * vec2(0.1031, 0.1130)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
        float roadN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(roadH(i), roadH(i + vec2(1, 0)), f.x), mix(roadH(i + vec2(0, 1)), roadH(i + vec2(1, 1)), f.x), f.y); }
        vec2 castTo = vec2(0.0); // where the sun throws the car's own shadow
        float underCar(vec2 q) {
          vec2 e = abs(q - vec2(0.0, -0.27) - castTo) - vec2(0.62, 1.8);
          return 1.0 - smoothstep(0.0, 0.42, length(max(e, 0.0)));
        }
        float seenByCar(vec3 p, vec3 d) {
          float k = 1.0;
          if (d.y < -0.02) k = mix(1.0, 0.1, underCar(p.xz - d.xz * (p.y / d.y)));
          // inside the cabin a downward ray meets lit seats, not the road
          if (p.y > 0.66 && abs(p.x) < 0.74 && p.z > -1.0 && p.z < 0.36) k = max(k, 0.7);
          // the dash looks back at seats and people, and above them at the sky
          if (p.y > 0.6 && p.y < 0.95 && abs(p.x) < 0.7 && p.z > 0.2 && p.z < 0.28 && d.z < 0.0) k *= mix(0.3, 1.0, smoothstep(0.25, 0.6, d.y));
          ${paint ? '' : `// the body as an ellipsoid; rays that start inside it are on its skin
          vec3 h = vec3(0.8, 0.45, 2.08), o = (p - vec3(0.0, 0.56, -0.27)) / h, v = d / h;
          float a = dot(v, v), b = dot(o, v), c = dot(o, o) - 1.0, q = b * b - a * c;
          if (c > 0.0 && b < 0.0) k *= mix(1.0, 0.22, smoothstep(0.0, 0.25 * a, q));
          // the door mirror stands over a bright wing, not over dark road
          if (p.y > 0.79 && abs(p.x) > 0.72 && p.z > 0.2 && p.z < 0.5) k = max(k, 0.7);`}
          return k;
        }`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
        {
          mat3 toWorld = transpose(mat3(viewMatrix));
          vec3 cp = (uCarInv * vec4(cameraPosition - toWorld * vViewPosition, 1.0)).xyz;
          mat3 toCar = mat3(uCarInv) * toWorld;
          vec3 cn = toCar * normal, cs = mat3(uCarInv) * uSunAt;
          castTo = -cs.xz / max(cs.y, 0.35) * 0.4;
          // until the surroundings are captured the plain sky stands in for them
          if (uSharp < 0.5) { radiance *= 2.2; iblIrradiance *= 1.5;
            #ifdef USE_CLEARCOAT
              clearcoatRadiance *= 2.2;
            #endif
          }
          float mirrorSeen = seenByCar(cp, toCar * reflect(-geometryViewDir, normal));
          // the ground itself, where the mirrored ray meets it: chippings, stains
          // and the darker wheel tracks slide along the metal
          vec3 rw = toWorld * reflect(-geometryViewDir, normal), ww = cameraPosition - toWorld * vViewPosition;
          float below = smoothstep(0.02, -0.2, rw.y);
          if (below > 0.0) {
            vec2 g = ww.xz - rw.xz * (max(cp.y, 0.05) / min(rw.y, -0.03)); float gp = length(fwidth(g));
            float mott = (roadN(g * 1.7) - 0.5) * 0.45 + (roadN(g * 6.0) - 0.5) * 0.5 * (1.0 - smoothstep(0.06, 0.2, gp)) + (roadN(g * 31.0) - 0.5) * 0.7 * (1.0 - smoothstep(0.012, 0.04, gp));
            mirrorSeen *= 1.0 + below * mott * ${paint ? "0.45" : "1.0"};
          }
          radiance *= ${paint ? 'max(mirrorSeen, 0.45)' : 'mirrorSeen'};
          #ifdef USE_CLEARCOAT
            clearcoatRadiance *= mirrorSeen;
          #endif
          float low = underCar(cp.xz + cn.xz * 0.5) * (1.0 - smoothstep(0.1, 0.75, cp.y)) * (0.55 - 0.45 * cn.y);
          iblIrradiance *= 1.0 - ${paint ? '0.40' : '0.75'} * clamp(low, 0.0, 1.0);
          ${paint ? `// sunlit road round the car lights what faces down and outwards: the
          // captured surroundings know only the shaded road right below
          { vec3 road = vec3(0.30, 0.27, 0.22) * uSunCol * max(uSunAt.y, 0.0) * smoothstep(0.1, -0.7, cn.y) * (0.5 - 0.5 * cn.y)
              * (1.0 - underCar(cp.xz + cn.xz * 1.1)) * (1.0 - smoothstep(0.35, 0.7, cp.y));
            iblIrradiance += road * 0.09; }` : ''}
          // the dashboard is lit by the sunny seats and floor in front of it
          if (cn.z < -0.3 && cp.y > 0.66 && cp.y < 0.93 && abs(cp.x) < 0.74 && cp.z > 0.05 && cp.z < 0.36) iblIrradiance *= 3.2;
          ${paint ? `// what a polished panel shows is the sharp picture in its top coat; the
          // soft glow of the pigment below only tints it
          radiance = mix(vec3(dot(radiance, vec3(0.2126, 0.7152, 0.0722))), radiance, 0.55) * mix(0.14, 1.0, smoothstep(0.0, 0.3, metalness)); // flakes of metal do glow
          clearcoatRadiance *= mix(1.67, 0.9, below); // the road in a door is never brighter than the road
          // the summer sky in a photographed bonnet is milky, not deep blue
          clearcoatRadiance = mix(clearcoatRadiance, mix(vec3(dot(clearcoatRadiance, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.03, 1.0, 0.96), clearcoatRadiance, 0.42), smoothstep(0.0, 0.3, rw.y));
          // the glossy dashboard looks back into the cabin: two lit seat backs with
          // a dark gap between them, and bright sky over their tops
          { vec3 dd = toCar * rw;
            if (cp.z > 0.05 && cp.z < 0.36 && cp.y > 0.6 && cp.y < 0.93 && abs(cp.x) < 0.72 && dd.z < -0.05) {
              vec2 h = cp.xy + dd.xy * ((-0.25 - cp.z) / dd.z); float top = 0.9 - 0.06 * pow(abs(abs(h.x) - 0.33) / 0.27, 4.0);
              float seatIn = smoothstep(0.31, 0.23, abs(abs(h.x) - 0.33)) * smoothstep(top + 0.04, top - 0.04, h.y);
              float lum = dot(iblIrradiance, vec3(0.2126, 0.7152, 0.0722)) * 0.42;
              vec3 inCar = mix(vec3(0.10), (uHide + 0.06) * (0.55 + 1.6 * smoothstep(0.35, 0.86, h.y)), seatIn) * lum;
              clearcoatRadiance = mix(clearcoatRadiance * 1.7, inCar * 0.95, smoothstep(top + 0.05, top - 0.03, h.y)); } }
          iblIrradiance = mix(vec3(dot(iblIrradiance, vec3(0.2126, 0.7152, 0.0722))), iblIrradiance, 0.5) * 1.25 * mix(0.42, 1.0, smoothstep(-0.45, 0.75, cn.y)); // a side sees dark ground, a shoulder the sky: that fall of light is the shape
          // the blue in it leans to cyan, as in the photographs, never to violet
          clearcoatRadiance.g += 0.1 * max(clearcoatRadiance.b - clearcoatRadiance.r, 0.0); iblIrradiance.g += 0.12 * max(iblIrradiance.b - iblIrradiance.r, 0.0); radiance.g += 0.12 * max(radiance.b - radiance.r, 0.0);
          if (metalness > 0.3) radiance = mix(radiance, iblIrradiance * 0.3183, 0.42); // the wide glow of the flakes` : `// chrome in the photographs runs from near black to white: the captured
          // surroundings have less range than the real ones, so give it back
          float back = clamp(pow(max(dot(radiance, vec3(0.2126, 0.7152, 0.0722)), 1e-3) / 0.32, 0.45), 0.35, 1.9);
          // but the road in a bumper is never brighter than the road
          radiance *= mix(back, min(back, 1.0) * 0.6, below);
          radiance = mix(radiance, vec3(dot(radiance, vec3(0.2126, 0.7152, 0.0722))) * vec3(1.02, 1.0, 0.96), 0.55 * max(below, smoothstep(0.0, 0.25, rw.y)));
          // photographed chrome holds a pale sky, blue leaning to cyan: ours was
          // twice as blue and violet with it
          radiance = mix(radiance, vec3(dot(radiance, vec3(0.2126, 0.7152, 0.0722))), 0.42) * mix(0.86, 1.0, below);
          radiance.g += 0.12 * max(radiance.b - radiance.r, 0.0);`}
        }`);
  });
}

// Tyres: matte rubber with subtle sidewall relief and a dusty tread.
export function makeTyreMaterial() {
  const bump = new THREE.CanvasTexture(canvasTex(256, 64, (x, w, h) => {
    x.fillStyle = '#808080'; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {
      x.fillStyle = `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${0.05 + Math.random() * 0.08})`;
      x.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 14, 1 + Math.random() * 2);
    }
    for (let j = 0; j < h; j += 6) { x.fillStyle = 'rgba(0,0,0,0.12)'; x.fillRect(0, j, w, 1); }
  }));
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  const mat = new THREE.MeshStandardMaterial({ color: 0x45423f, roughness: 0.78, bumpMap: bump, bumpScale: 0.04 });
  mat.userData.finishKey = 'tyre';
  patch(mat, (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vDP;
        ${GLSL_NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float wheelR = length(vDP.yz), ax = abs(vDP.x), px = fwidth(vDP.y) + fwidth(vDP.z);
        float turn = atan(vDP.y, vDP.z) * 11.459; // 72 sipes to the turn
        // sipes across the ribs, and the notched shoulder
        float sipe = smoothstep(0.32, 0.42, abs(fract(turn + ax * 30.0) - 0.5)) * smoothstep(0.297, 0.302, wheelR);
        diffuseColor.rgb *= 1.0 - 0.75 * sipe * (1.0 - smoothstep(0.004, 0.012, px)) - 0.2 * smoothstep(0.004, 0.012, px) * smoothstep(0.297, 0.302, wheelR);
        // the sidewall outside the white band: moulded rings and a ribbed shoulder
        float wallN = (1.0 - smoothstep(0.292, 0.297, wheelR)) * (1.0 - smoothstep(0.0015, 0.004, px));
        diffuseColor.rgb *= 1.0 + 0.12 * (1.0 - smoothstep(0.292, 0.297, wheelR)) * step(0.0, vDP.x) + wallN * (0.35 * sin(wheelR * 1650.0) + 0.18 * step(0.5, fract(turn * 2.5)) * smoothstep(0.283, 0.288, wheelR));
        // a little dry dust, thicker low on the tread, never in speckles
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.23, 0.2, 0.165), 0.1 + 0.1 * vnoise(vDP * 14.0));
        // the side that faces the axle never sees the sky
        diffuseColor.rgb *= vDP.x < -0.045 ? 0.35 : 1.0;`);
  });
  return mat;
}

// Polished fittings inside the cabin. They mirror the open sky above, the hide
// and the dark footwells below it, with a hard line between the two.
export function patchFitting(mat, hide) {
  mat.userData.finishKey = 'fitting';
  patch(mat, (sh) => {
    sh.uniforms.hideCol = { value: hide.color };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 hideCol;')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        { vec3 up = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
          float l = dot(reflectedLight.indirectSpecular, vec3(0.3, 0.59, 0.11)), open = smoothstep(0.02, 0.16, up.y);
          // below the sky it mirrors the hide around it, as brightly as that is lit:
          // the lit seats and door tops in a band, the footwell dark beneath
          float lit = dot(irradiance + iblIrradiance, vec3(0.3, 0.59, 0.11)) * RECIPROCAL_PI;
          vec3 room = (hideCol * 0.8 + 0.06) * lit * (0.6 + 2.1 * smoothstep(-0.62, -0.12, up.y));
          reflectedLight.indirectSpecular = mix(room, mix(vec3(l), reflectedLight.indirectSpecular, 0.45) * 1.25, open); }`);
  });
}

// Haircord: short loops in rows, darker between them. From further off than a
// loop can be seen only its unevenness is left.
export function patchCarpet(mat) {
  mat.userData.finishKey = 'carpet';
  patch(mat, (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vDP;
        ${GLSL_NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { float px = length(fwidth(vDP)), near = 1.0 - smoothstep(0.0012, 0.003, px);
          vec2 q = vec2(vDP.x + vDP.y, vDP.z) * 1050.0;
          float loops = 0.5 + 0.5 * sin(q.x + 1.6 * sin(q.y * 0.5)) * sin(q.y);
          float worn = vnoise(vDP * 210.0) * 0.6 + vnoise(vDP * 46.0) * 0.4;
          diffuseColor.rgb *= (0.62 + 0.76 * worn) * mix(1.0, 0.55 + 0.9 * loops, near); }`);
  });
}

// Leather: grain with a soft sheen at grazing angles and fine creases.
export function patchLeather(mat) {
  mat.userData.finishKey = 'leather';
  patch(mat, (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vDP;
        ${GLSL_NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        // smooth finished hide: only a breath of unevenness in the dye
        diffuseColor.rgb *= 0.95 + 0.10 * vnoise(vDP * 22.0);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { // hide pulled over padding is never dead flat: slack, and creases along it
          vec3 q = vDP * vec3(5.0, 9.0, 11.0); float e = 0.12, n0 = vnoise(q);
          vec3 slack = vec3(vnoise(q + vec3(e, 0.0, 0.0)), vnoise(q + vec3(0.0, e, 0.0)), vnoise(q + vec3(0.0, 0.0, e))) - n0;
          normal = normalize(normal - mat3(viewMatrix) * slack * 0.55);
          // the grain itself, close to: fine pebbles with creases between
          float seen = 1.0 - smoothstep(0.0009, 0.0028, length(fwidth(vDP)));
          if (seen > 0.0) { vec3 k = vDP * 420.0; float g0 = vnoise(k);
            vec3 pebble = vec3(vnoise(k + vec3(0.4, 0.0, 0.0)), vnoise(k + vec3(0.0, 0.4, 0.0)), vnoise(k + vec3(0.0, 0.0, 0.4))) - g0;
            normal = normalize(normal - mat3(viewMatrix) * pebble * 0.17 * seen); } }`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // coloured surfaces facing each other: in shade the hide stays its own
        // colour, lit by the sunny leather opposite, not only by blue sky
        { float l = dot(reflectedLight.indirectDiffuse, vec3(0.3, 0.59, 0.11)) / max(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)), 0.02);
          reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, diffuseColor.rgb * l * vec3(1.06, 1.0, 0.92), 0.75) * 2.05; }
        // dyed hide has little gloss, which would turn it chalky in the sun
        reflectedLight.directSpecular *= 0.45; reflectedLight.indirectSpecular *= 0.85;
        // full sun leaves it its own depth of colour instead of bleaching it
        reflectedLight.directDiffuse *= 0.5;
        // pale hides would burn out where dark ones are just right
        { float pale = 1.0 - 0.55 * smoothstep(0.1, 0.34, dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)));
          reflectedLight.directDiffuse *= pale; reflectedLight.indirectDiffuse *= pale; }`)
      .replace('#include <opaque_fragment>', `
        float sheenNdv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        outgoingLight += vec3(0.06, 0.05, 0.042) * pow(1.0 - sheenNdv, 4.0);
        #include <opaque_fragment>`);
  });
}

