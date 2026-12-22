import * as THREE from 'three';
import { canvasTex } from './util.js';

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
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => { if (prev) prev(sh, r); fn(sh); };
}

// Lacquer: base colour with road film, fine metallic pigment, edge
// darkening, fine orange peel in the clearcoat normal only, and the
// scrape / crack / flake marks from the damage model.
// `axles` gives the frame z of the front and rear axle (for wheel wake).
export function patchPaint(mat, axles) {
  mat.userData.finishKey = 'paint';
  patch(mat, (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aDmg; attribute vec3 aCrk; attribute float aScr;
        varying float vDmg; varying vec3 vDP; varying vec3 vCrk; varying float vScr;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vDmg = aDmg; vDP = position; vCrk = aCrk; vScr = aScr;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vDmg; varying vec3 vDP; varying vec3 vCrk; varying float vScr;
        ${GLSL_NOISE}
        vec3 peelNormal(vec3 pos, vec3 n, float h, float s) {
          vec3 dpx = dFdx(pos), dpy = dFdy(pos);
          float dhx = dFdx(h) * s, dhy = dFdy(h) * s;
          vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
          float det = dot(dpx, r1);
          vec3 g = sign(det) * (dhx * r1 + dhy * r2);
          return normalize(abs(det) * n - g);
        }`)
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
        diffuseColor.rgb *= 1.0 + (fleck - 0.5) * closeUp * metalness * 0.55;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.21, 0.17, 0.12), dust * 0.055);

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
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.52, 0.5, 0.47), primer * 0.85);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.5, 0.53), bareMask);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor + dust * 0.15 + primer * 0.35, 0.7, clamp(vDmg * 1.4, 0.0, 1.0));`)
      .replace('#include <clearcoat_normal_fragment_maps>', `#include <clearcoat_normal_fragment_maps>
        // orange peel: a few millimetres of waviness in the coat only
        float peel = vnoise(vDP * 160.0) * 0.6 + vnoise(vDP * 60.0) * 0.4;
        float peelFade = 1.0 - smoothstep(0.004, 0.012, px);
        clearcoatNormal = peelNormal(-vViewPosition, clearcoatNormal, peel, 0.8e-4 * peelFade);`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        float ndv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        // slight edge darkening of the lacquer on surfaces turning away
        material.diffuseColor *= 1.0 - 0.12 * pow(1.0 - ndv, 3.0);
        material.clearcoat *= (1.0 - clamp(vDmg * 1.5, 0.0, 1.0)) * (1.0 - primer);`);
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
        roughnessFactor = max(roughnessFactor, 0.11) + 0.035 * scratchLine + 0.03 * chromeDust;`)
      .replace('#include <opaque_fragment>', `#include <opaque_fragment>
        gl_FragColor.rgb = max(gl_FragColor.rgb, vec3(0.045, 0.047, 0.05));`);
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
  const mat = new THREE.MeshStandardMaterial({ color: 0x1c1b1a, roughness: 0.92, bumpMap: bump, bumpScale: 0.12 });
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
        float dustD = vnoise(vDP * 140.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.36, 0.33, 0.29), 0.22 * smoothstep(0.55, 0.85, dustD));`);
  });
  return mat;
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
        float crease = smoothstep(0.93, 1.0, sin(vDP.x * 150.0 + 6.0 * vnoise(vDP * 30.0)));
        diffuseColor.rgb *= 1.0 - 0.16 * crease;`)
      .replace('#include <opaque_fragment>', `
        float sheenNdv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
        outgoingLight += vec3(0.06, 0.05, 0.042) * pow(1.0 - sheenNdv, 4.0);
        #include <opaque_fragment>`);
  });
}

// Headlamp reflector: faceted reflector behind the glass, facets read as
// fine rings of roughness on the lamp's axis.
export function patchReflector(mat) {
  mat.userData.finishKey = 'reflector';
  patch(mat, (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vDP;')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        float facet = 0.5 + 0.5 * sin(atan(vDP.y, vDP.x) * 22.0);
        roughnessFactor += 0.05 * facet * step(vDP.z, -0.004);`);
  });
}
