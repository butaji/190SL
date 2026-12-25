import { wind } from './weather.js';
// The south of France: a coast road (corniche) above the Mediterranean,
// a perched village, lavender on the plateau and hairpins back down.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, lerp, smooth, noise, fbm, rng, canvasTex } from './util.js';
import { terrainMaterial, addWorldDetail, NOISE, FOLIAGE } from './pbr.js';
import { probe, tailGlow } from './finish.js';
import { buildGI, patchGI, patchAerial, SUN } from './gi.js';

const SIZE = 3800, N = 720, CELL = SIZE / N, HALF = SIZE / 2;

export const coastZ = (x) => 360 + 95 * Math.sin(x / 310 + 1) + 45 * Math.sin(x / 127 + 2) + 35 * noise(x / 230, 7.3);
const beachiness = (x) => smooth(0.25, 0.6, noise(x / 260, 3.1));

function rawHeight(x, z) {
  const d = coastZ(x) - z;
  if (d < 0) return Math.max(-45, -1.5 + d * (0.12 - 0.08 * beachiness(x)));
  const beach = beachiness(x);
  const cliff = (14 + 16 * (0.5 + 0.5 * noise(x / 150, z / 150))) * smooth(0, lerp(30, 140, beach), d) * lerp(1, 0.5, beach);
  const hills = (150 + 120 * smooth(400, 1900, d)) * smooth(60, 1300, d) * (0.55 + 0.45 * fbm(x / 650, z / 650, 4));
  const detail = 14 * fbm(x / 170 + 9, z / 170, 4) * smooth(10, 120, d);
  return cliff + hills + detail + 0.6 * smooth(0, 6, d);
}

const ROAD_W = 3.6; // lane width; road half width = ROAD_W
export const PLACES = [
  { name: 'Port-Bleu', x: -330, z: 0, kind: 'coast' },
  { name: 'Saint-Amour-des-Lavandes', x: 620, z: -700, kind: 'village' },
  { name: 'Cap Soleil', x: 1330, z: 0, kind: 'cape' },
  { name: 'Col des Cigales', x: -1230, z: -260, kind: 'pass' },
];

// Albedo breakup from the shared noise texture.
const BREAKUP_GLSL = NOISE + /* glsl */`
  float bkNoise(vec2 p){ return pbN(p + 17.3); }
  float bkFbm(vec2 p){ return pbFbm(p); }
  // one stone to a cell, set off its centre: its shade and tint, dark between
  vec3 pebbles(vec2 p){
    vec2 i = floor(p - 0.5); float near = 9.0, id = 0.0;
    for (int k = 0; k < 4; k++) {
      vec2 c = i + vec2(k & 1, k >> 1); vec3 h = fract(vec3(c.xyx) * vec3(0.1031, 0.1030, 0.0973)); h += dot(h, h.yzx + 33.33); h = fract((h.xxy + h.yzz) * h.zyx);
      vec2 q = p - c - 0.5 - (h.xy - 0.5) * 0.9; float d = length(q * mix(vec2(0.85, 1.25), vec2(1.25, 0.85), h.z)) / (0.72 + 0.5 * h.x);
      if (d < near) { near = d; id = h.y; } }
    float lit = 0.62 + 0.92 * id * id;
    return mix(vec3(0.40), lit * mix(vec3(1.10, 0.99, 0.88), vec3(0.98, 1.0, 1.05), fract(id * 7.3)), 1.0 - smoothstep(0.34, 0.62, near)) * 1.12; }
`;
// Garrigue on the hills: one dome-shaped shrub per cell, with its own lit and
// shaded side and a cast shadow, at no geometry cost. Real bushes stand near
// the camera; from there to the horizon this takes over, and it settles to
// its average tone where a shrub becomes smaller than a pixel.
const SCRUB_GLSL = FOLIAGE + /* glsl */`
  vec4 scrub(vec2 q, float cell, float cover, vec3 sun, float leaves) {
    // bend the grid and gather the shrubs in thickets, so no rows show
    float w1 = pbN(q / cell * 0.55), w2 = pbN(q.yx / cell * 0.55 + 31.0);
    vec2 g = q / cell + (vec2(w1, w2) - 0.5) * 2.6, id = floor(g), f = fract(g);
    cover *= 0.40 + 1.05 * smoothstep(0.34, 0.6, pbFbm(q / cell * 0.21));
    vec2 h = textureLod(tNoise, (id + 0.5) / 256.0, 0.0).ba, k = textureLod(tNoise, (id + 101.5) / 256.0, 0.0).ba;
    float r = 0.20 + 0.32 * k.y, there = step(k.x, cover);
    vec2 c = 0.5 + (h - 0.5) * (1.0 - 1.9 * r), d = (f - c) / r;
    float wob = 0.25 + 0.75 * pbN(q / cell * 3.1) + 0.45 * pbN(q / cell * 9.0) + 0.65 * leaves;
    vec2 gx = dFdx(g), gy = dFdy(g);
    float px = sqrt(abs(gx.x * gy.y - gx.y * gy.x)), soft = 0.05 + px / r;
    float body = there * (1.0 - smoothstep(1.0 - soft, 1.0 + soft, length(d) / wob));
    vec2 off = sun.xz / max(sun.y, 0.3) * 0.75;
    float shade = there * (1.0 - smoothstep(0.8, 1.25, length(d + off) / wob)) * (1.0 - body);
    float far = smoothstep(0.45, 1.2, px), mean = cover * 0.5;
    return vec4(d * body * (1.0 - far) * (0.6 + 0.8 * k.y), mix(body, mean, far), mix(shade, mean * 0.8, far));
  }
`;

// Terrain albedo: dry straw, maquis, bare limestone and red earth on the
// slopes, broken up at several scales, and greyer with altitude.
function terrainDetail(mat, desert) {
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (sh, renderer) {
    prev.call(this, sh, renderer);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + BREAKUP_GLSL + SCRUB_GLSL)
      .replace('#include <lights_physical_fragment>', `
        {
          vec2 q = vGIW.xz;
          float big = bkFbm(q / 430.0 + 3.0);
          float straw = smoothstep(0.50, 0.66, bkFbm(q / 240.0 + 11.0));
          float maquis = smoothstep(0.55, 0.72, bkFbm(q / 130.0 + 27.0));
          float slope = 1.0 - clamp(vGIN.y, 0.0, 1.0);
          float bare = smoothstep(${desert ? '0.42, 0.6' : '0.55, 0.75'}, slope * 1.1 + (big - 0.5) * 0.5);
          float fine = bkNoise(q / 6.0) * 0.6 + bkNoise(q / 1.7) * 0.4;
          vec3 base = diffuseColor.rgb;
          base *= mix(vec3(1.0), vec3(0.8, 0.85, 0.74), maquis * 0.55);
          base = mix(base, base * vec3(1.14, 1.04, 0.84), straw * 0.45);
          base = mix(base, base * ${desert ? 'vec3(1.18, 0.92, 0.8)' : 'vec3(0.96, 0.90, 0.84)'}, bare * ${desert ? '0.35' : '0.6'});
          base = mix(vec3(dot(base, vec3(0.3, 0.59, 0.11))), base, 0.9);
          base *= 0.88 + 0.24 * fine;
          base *= mix(1.0, 0.86, smoothstep(40.0, 180.0, vGIW.y) * ${desert ? "0.0" : "1.0"});
          float eye = distance(vGIW, cameraPosition), open = (1.0 - 0.25 * smoothstep(0.3, 0.6, slope)) * (1.0 - ws) * (1.0 - 0.35 * bare) * (1.0 - 0.45 * wr);
          float thick = clamp(${desert ? '0.78' : '1.05'} + 0.5 * maquis + 0.5 * (big - 0.5) - ${desert ? '0.4' : '0.15'} * straw, 0.0, 1.0) * open;
          vec2 sq = q + vec2(0.37, 0.61) * vGIW.y * 0.6;
          float leaves = foliage(sq, 0.07);
          base *= mix(1.0, 0.62 + 0.76 * leaves, 0.75 * (1.0 - ws) * smoothstep(6.0, 30.0, eye));
          // between the tufts lie last year's leaves and shadow
          // (soft-edged close by, where real tufts and stones do the work)
          float hard = smoothstep(10.0, 34.0, eye);
          base *= 1.0 - ${desert ? '0.0' : 'mix(0.24, 0.5, hard)'} * smoothstep(mix(0.62, 0.46, hard), mix(0.12, 0.26, hard), leaves) * open * (1.0 - smoothstep(30.0, 90.0, eye));
          // painted shrubs only where they can be seen: far beyond the real ones
          vec4 low = vec4(0.0), tall = vec4(0.0);
          if (eye > ${desert ? '78.0' : '95.0'}) {
            low = scrub(sq, 2.6, thick * ${desert ? '0.35' : '1.0'}, giSun, leaves) * smoothstep(${desert ? '80.0, 170.0' : '100.0, 260.0'}, eye) * (1.0 - ${desert ? '0.8' : '0.15'} * smoothstep(0.12, 0.35, slope));
            tall = scrub(sq + 71.0, 7.5, (0.45 + 0.55 * maquis) * open * ${desert ? '0.0' : '0.8'}, giSun, leaves) * smoothstep(${desert ? '130.0, 260.0' : '190.0, 420.0'}, eye);
          }
          vec3 tuft = vec3(0.3 + 1.4 * leaves);
          // each shrub has a lit and a shaded flank
          vec2 toSun = normalize(giSun.xz + 1e-4);
          vec2 flank = 0.68 + 0.62 * smoothstep(-0.55, 0.65, vec2(dot(low.xy, toSun), dot(tall.xy, toSun)));
          base *= 1.0 - 0.28 * thick * smoothstep(60.0, 160.0, eye);
          ${desert ? '' : `// garrigue: knee-high thyme, broom and kermes oak close over the soil,
          // and from across a valley a hillside reads as green, not as earth
          float low3 = thick * smoothstep(45.0, 130.0, eye) * smoothstep(0.30, 0.52, 0.55 * leaves + 0.5 * bkNoise(sq / 5.0));
          base = mix(base, mix(vec3(0.052, 0.066, 0.030), vec3(0.118, 0.122, 0.056), bkNoise(sq / 7.0 + 19.0)) * (0.1 + 1.85 * leaves), 0.78 * low3);`}
          base *= 1.0 - 0.34 * max(low.w, tall.w);
          // holm oak, rosemary, broom, heather: no two bushes the same green
          float kind = bkNoise(sq / 3.4) * 0.6 + bkNoise(sq / 11.0) * 0.4;
          tuft *= mix(vec3(0.75, 0.86, 0.80), vec3(1.75, 1.55, 1.15), smoothstep(0.3, 0.72, kind));
          base = mix(base, vec3(${desert ? '0.13, 0.125, 0.075' : '0.046, 0.053, 0.028'}) * tuft * flank.x, low.z * 0.92);
          base = mix(base, vec3(0.036, 0.044, 0.023) * tuft * flank.y, tall.z * 0.92);
          base *= ${desert ? '0.80' : 'mix(0.80, 0.62, smoothstep(40.0, 160.0, eye))'};
          vec2 dome = low.xy + tall.xy;
          normal = normalize(normal + (viewMatrix * vec4(dome.x, 0.0, dome.y, 0.0)).xyz * 0.3 * smoothstep(0.1, 0.6, leaves));
          diffuseColor.rgb = base;
        }
        #include <lights_physical_fragment>`);
  };
  mat.customProgramCacheKey = function () { return (key ? key.call(this) : 'terrain') + '+detail'; };
  return mat;
}

// Road: polished wheel tracks along the lanes and tone breakup, added to the
// canvas wear. The lateral offset comes in as an attribute.
function roadDetail(mat) {
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (sh, renderer) {
    prev.call(this, sh, renderer);
    sh.uniforms.tAround = probe.cube; sh.uniforms.uAround = probe.on; sh.uniforms.uAroundAt = probe.at; sh.uniforms.uTail = tailGlow;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLat; varying float vLat;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n vLat = aLat;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vLat; uniform samplerCube tAround; uniform float uAround; uniform vec3 uAroundAt; uniform vec4 uTail[2];\n' + BREAKUP_GLSL + FOLIAGE)
      .replace('#include <lights_physical_fragment>', `
        {
          float tracks = exp(-pow((abs(vLat) - 1.2) / 0.35, 2.0)) + exp(-pow((abs(vLat) - 2.6) / 0.35, 2.0));
          float edge = smoothstep(3.1, 3.7, abs(vLat));
          // measured on street photographs: a worn road varies by about 5 % from
          // patch to patch, and what marks it has run along it, not across
          float streak = bkNoise(vec2(vLat * 5.0, vMapUv.y * 9.0)) * 0.6 + bkNoise(vec2(vLat * 13.0 + 7.0, vMapUv.y * 21.0)) * 0.4;
          float tone = 0.93 + 0.07 * bkFbm(vGIW.xz / 9.0) + 0.09 * streak * (1.0 - edge);
          float patchMask = smoothstep(0.62, 0.74, bkFbm(vGIW.xz / 22.0 + 4.0));
          diffuseColor.rgb *= tone * (1.0 - 0.06 * tracks) * (1.0 - 0.1 * patchMask);
          // the outer strip is gravel and rolled earth
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.12, 1.03, 0.88), edge * 0.7);
          diffuseColor.rgb = min(diffuseColor.rgb * mix(vec3(1.36, 1.31, 1.18), vec3(0.9, 0.9, 0.93), edge), vec3(0.62));
          // pale chippings in dark binder, then hairline cracks and tar seams,
          // each fading out where it gets finer than a pixel
          vec2 rq = vGIW.xz; float rpx = length(fwidth(rq));
          // grit is as fine as the pixels allow and never blotchy
          float chips = clamp(gritOn(vec2(vLat, vMapUv.y * 64.0), 0.006), -0.6, 0.6);
          diffuseColor.rgb *= 1.0 + chips * mix(mix(0.85, 0.54, smoothstep(0.004, 0.05, rpx)), 0.24, smoothstep(0.04, 0.16, rpx)); // from a car the grains melt into one grey
          // repairs: rectangles of younger, darker asphalt with a tar seam
          float al = vMapUv.y * 64.0, cell = floor(al / 17.0);
          vec4 h = textureLod(tNoise, (vec2(cell, 3.0) + 0.5) / 256.0, 0.0), h2 = textureLod(tNoise, (vec2(cell, 9.0) + 0.5) / 256.0, 0.0);
          vec2 pc = vec2((cell + 0.35 + 0.3 * h.b) * 17.0, (h.a > 0.5 ? 1.0 : -1.0) * (1.75 + 0.5 * h2.a));
          vec2 pd = abs(vec2(al, vLat) - pc) - vec2(0.7 + 4.0 * h2.b * h2.b, 0.45 + 0.75 * h2.a);
          float rd = max(pd.x, pd.y) + 0.05 * (bkNoise(rq * 5.0) - 0.5), has = step(fract(h.b * 7.0), 0.46);
          float mend = has * (1.0 - smoothstep(-0.02 - rpx, 0.02 + rpx, rd));
          float seam = has * (1.0 - smoothstep(0.012, 0.035 + rpx, abs(rd))) * min(1.0, 0.05 / (rpx + 0.03));
          diffuseColor.rgb *= (1.0 - 0.24 * mend) * (1.0 - 0.5 * seam);
          vec2 cq = rq + 0.5 * vec2(bkNoise(rq * 1.3), bkNoise(rq.yx * 1.3 + 9.0))
            + 0.22 * vec2(bkNoise(rq * 5.3 + 3.0), bkNoise(rq.yx * 5.3 + 17.0)) + 0.07 * vec2(bkNoise(rq * 17.0), bkNoise(rq.yx * 17.0 + 5.0));
          float cw = 0.005 + rpx * 0.6; // hairlines, a finger wide at most
          float cr = 1.0 - smoothstep(0.0, cw, abs(bkNoise(cq * 0.62) - 0.5));
          float cr2 = 1.0 - smoothstep(0.0, cw * 1.6, abs(bkNoise(cq * 1.9 + 40.0) - 0.5));
          float tired = smoothstep(0.46, 0.62, bkFbm(rq / 31.0 + 7.0));
          float cracks = max(cr * (0.25 + 0.75 * tired), cr2 * tired * 0.8) * min(1.0, 0.014 / cw) * (1.0 - edge) * (1.0 - mend);
          diffuseColor.rgb *= 1.0 - 0.66 * clamp(cracks, 0.0, 1.0);
          // the verge: no clean ribbon, but weeds and leaf litter creeping in
          float ragged = smoothstep(0.40, 0.56, bkFbm(rq / 2.3) + 0.34 * smoothstep(3.7, 4.5, abs(vLat)) - 0.08) * edge;
          float stones = bkNoise(rq * 17.0) * 0.6 + bkNoise(rq * 41.0) * 0.4;
          diffuseColor.rgb *= mix(1.0, 0.5 + 0.8 * stones, edge * (1.0 - smoothstep(0.02, 0.12, rpx)));
          // fine tan grit swept off the road, then the first lying straw
          // the painted line stays on top, chipped where the grit has worn it
          float paint = smoothstep(0.23, 0.36, sampledDiffuseColor.b) * smoothstep(0.12, 0.36, stones);
          vec3 grit3 = vec3(0.214, 0.177, 0.137) * (0.87 + 0.6 * chips + 0.26 * stones), peb = vec3(1.0);
          if (edge > 0.01) { // loose stones, two sizes, each with its own shade
            float big = 1.0 - smoothstep(0.03, 0.10, rpx), small = 1.0 - smoothstep(0.010, 0.04, rpx);
            peb = mix(vec3(1.0), pebbles(rq * 23.0), big) * mix(vec3(1.0), pebbles(rq * 51.0 + 5.0), 0.8 * small);
            // where they melt together, drifts of coarser and finer grit remain
            peb *= mix(0.80 + 0.4 * bkNoise(rq * 6.0), 1.0, big);
            grit3 *= peb; }
          diffuseColor.rgb = mix(diffuseColor.rgb, grit3, 0.92 * edge * (1.0 - paint));
          diffuseColor.rgb = mix(diffuseColor.rgb, straw(rq) * mix(vec3(0.9), peb, 0.75), 0.72 * max(ragged * 0.9, smoothstep(4.0, 4.7, abs(vLat) + 0.5 * (bkNoise(rq * 3.0) - 0.5))) * edge * (1.0 - paint));
          roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.8, tracks * (1.0 - edge));
          // water darkens the stone and deepens its colour
          if (wetness > 0.0) { film *= 1.0 - 0.85 * edge; diffuseColor.rgb = pow(diffuseColor.rgb, vec3(1.0 + 0.22 * wetness)) * (1.0 - 0.22 * wetness); }
        }
        #include <lights_physical_fragment>`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        // A wet road is a rough mirror: trees, walls, sky and lit windows stand
        // in it upside down, drawn out towards the eye by the ripples of the film.
        // The picture is the one the car's paint already mirrors.
        if (wetness * uAround > 0.0) {
          vec3 eye = normalize(vGIW - cameraPosition), from = vGIW - uAroundAt, seen = vec3(0.0);
          vec2 slope = (vec2(bkNoise(vGIW.xz * 3.1), bkNoise(vGIW.zx * 3.7 + 11.0)) - 0.5) * 0.035;
          for (int k = 0; k < 6; k++) {
            float lean = (float(k) - 2.0) * 0.042;
            vec3 up = normalize(vec3(slope.x, 1.0, slope.y) + vec3(-eye.x, 0.0, -eye.z) * lean), d = reflect(eye, up);
            d.y = max(d.y, 0.015);
            // what stands beside the road is some sixteen metres off, not at infinity
            float h = dot(from, d); d = from + d * (-h + sqrt(max(h * h - dot(from, from) + 256.0, 0.0)));
            d.y = max(d.y, 0.9); // never the lit road itself
            seen += textureLod(tAround, d, 1.5).rgb;
          }
          float face = clamp(-eye.y, 0.0, 1.0), mirror = 0.02 + 0.98 * pow(1.0 - face, 5.0);
          reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, seen / 6.0 * mirror * 1.1, film);
        }
        // the tail lamps: a red streak below each, narrow and long
        if (wetness * uTail[0].w > 0.0) for (int k = 0; k < 2; k++) {
          vec3 to = uTail[k].xyz - vGIW, look = vGIW - cameraPosition; float far = length(to.xz) + 0.02, near = length(look.xz) + 0.02;
          vec2 ahead = look.xz / near; float side = dot(to.xz, vec2(-ahead.y, ahead.x)) + 0.10 * (bkNoise(vGIW.xz * 7.0) - 0.5), on = dot(to.xz, ahead);
          float rise = to.y / far - -look.y / near, wide = 0.055 + 0.05 * far;
          float streak = exp(-side * side / (wide * wide)) * exp(-rise * rise / 0.3) * smoothstep(0.0, 0.15, on) / (1.0 + far);
          reflectedLight.indirectSpecular += vec3(1.0, 0.045, 0.02) * uTail[k].w * streak * film * (0.6 + 0.8 * bkNoise(vGIW.xz * 19.0));
        }`);
  };
  mat.customProgramCacheKey = function () { return (key ? key.call(this) : 'road') + '+road'; };
  return mat;
}

export class World {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.size = SIZE;
    this.desert = !!opts.desert;
    this.relief = opts.relief || rawHeight;
    this.controls = opts.controls;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.obstacles = new Map();
    this.nightMats = [];
    this.progress = opts.progress || (() => {});
    this.buildRoad();
    // the bundle is filled after the terrain bake; patches read it at compile time
    this.gi = { uniforms: {} };
    this.buildTerrain();
    const gi = buildGI(this);
    Object.assign(this.gi.uniforms, gi.uniforms);
    this.gi.bakeMs = gi.bakeMs;
    if (!this.desert) this.buildSea();
    this.buildRoadMesh();
    this.buildFar();
  }

  // ---------------------------------------------------------------- road
  buildRoad() {
    const coastPt = (x, off = 52) => [x, coastZ(x) - off];
    const ctrl = this.controls || [
      coastPt(-1450, 60), coastPt(-1150), coastPt(-850, 48), coastPt(-560), coastPt(-330, 40), coastPt(-60), coastPt(240, 46), coastPt(540), coastPt(820, 46), coastPt(1080), coastPt(1300, 70),
      [1520, 130], [1480, -130], [1260, -330], [980, -420], [760, -560], [600, -700], [380, -820], [80, -760], [-220, -880], [-560, -840], [-880, -700],
      [-1130, -520], [-1000, -350], [-1260, -240], [-1060, -120], [-1380, -10], [-1560, 140], [-1580, 270],
    ];
    const curve = new THREE.CatmullRomCurve3(ctrl.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
    const len = curve.getLength();
    const n = Math.floor(len / 2);
    const pts = curve.getSpacedPoints(n);
    pts.pop();
    const H = pts.map((p) => this.relief(p.x, p.z));
    // smooth the vertical profile so gradients stay drivable
    let h = H.slice();
    for (let pass = 0; pass < 4; pass++) {
      const out = new Array(h.length);
      const R = 30;
      for (let i = 0; i < h.length; i++) {
        let s = 0;
        for (let k = -R; k <= R; k++) s += h[(i + k + h.length) % h.length];
        out[i] = s / (2 * R + 1);
      }
      h = out;
    }
    for (let i = 0; i < h.length; i++) h[i] = Math.max(h[i], 7 + 2 * Math.sin(i * 0.01));
    this.road = pts.map((p, i) => ({ x: p.x, z: p.z, y: h[i] }));
    this.roadLen = n * 2;
    // tangents + seaward wall flags
    const R = this.road;
    for (let i = 0; i < R.length; i++) {
      const a = R[(i - 1 + R.length) % R.length], b = R[(i + 1) % R.length];
      const tx = b.x - a.x, tz = b.z - a.z, l = Math.hypot(tx, tz);
      R[i].tx = tx / l; R[i].tz = tz / l;
    }
    for (const r of R) {
      // left = (tz, -tx) in xz... define side normal n = (-tz, tx)
      r.nx = -r.tz; r.nz = r.tx;
      const hl = this.relief(r.x + r.nx * 14, r.z + r.nz * 14), hr = this.relief(r.x - r.nx * 14, r.z - r.nz * 14);
      const coastal = this.desert || coastZ(r.x) - r.z < 320;
      r.wallL = coastal && hl < r.y - 3.5; r.wallR = coastal && hr < r.y - 3.5;
    }
    // segment hash for nearest-road queries
    this.segHash = new Map();
    const C = 24;
    for (let i = 0; i < R.length; i++) {
      const a = R[i], b = R[(i + 1) % R.length];
      const x0 = Math.floor(Math.min(a.x, b.x) / C) - 1, x1 = Math.floor(Math.max(a.x, b.x) / C) + 1;
      const z0 = Math.floor(Math.min(a.z, b.z) / C) - 1, z1 = Math.floor(Math.max(a.z, b.z) / C) + 1;
      for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
        const k = gx * 100000 + gz;
        let arr = this.segHash.get(k);
        if (!arr) this.segHash.set(k, (arr = []));
        arr.push(i);
      }
    }
  }

  // nearest point on the road: {d, y, i, t, side}
  roadQuery(x, z) {
    const C = 24, k = Math.floor(x / C) * 100000 + Math.floor(z / C);
    const arr = this.segHash.get(k);
    const R = this.road;
    let best = null;
    if (!arr) return { d: 1e9, y: 0, i: -1 };
    for (const i of arr) {
      const a = R[i], b = R[(i + 1) % R.length];
      const ex = b.x - a.x, ez = b.z - a.z;
      const t = clamp(((x - a.x) * ex + (z - a.z) * ez) / (ex * ex + ez * ez), 0, 1);
      const px = a.x + ex * t, pz = a.z + ez * t;
      const d = Math.hypot(x - px, z - pz);
      if (!best || d < best.d) {
        const side = (x - px) * a.nx + (z - pz) * a.nz;
        best = { d, y: lerp(a.y, b.y, t), i, t, side, tx: a.tx, tz: a.tz };
      }
    }
    return best;
  }

  // ---------------------------------------------------------------- terrain
  buildTerrain() {
    const V = N + 1;
    const hgt = new Float32Array(V * V);
    const rd = new Float32Array(V * V).fill(1e9);
    const ry = new Float32Array(V * V);
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) hgt[j * V + i] = this.relief(-HALF + i * CELL, -HALF + j * CELL);
    // rasterise road distance
    const R = this.road, REACH = 40;
    for (let s = 0; s < R.length; s++) {
      const a = R[s], b = R[(s + 1) % R.length];
      const ex = b.x - a.x, ez = b.z - a.z, el = ex * ex + ez * ez;
      const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) - REACH + HALF) / CELL)), i1 = Math.min(N, Math.ceil((Math.max(a.x, b.x) + REACH + HALF) / CELL));
      const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) - REACH + HALF) / CELL)), j1 = Math.min(N, Math.ceil((Math.max(a.z, b.z) + REACH + HALF) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = -HALF + i * CELL, z = -HALF + j * CELL;
        const t = clamp(((x - a.x) * ex + (z - a.z) * ez) / el, 0, 1);
        const d = Math.hypot(x - a.x - ex * t, z - a.z - ez * t);
        const k = j * V + i;
        if (d < rd[k]) { rd[k] = d; ry[k] = lerp(a.y, b.y, t); }
      }
    }
    for (let k = 0; k < V * V; k++) {
      if (rd[k] < REACH) {
        const w = 1 - smooth(ROAD_W + 3.5, REACH - 2, rd[k]);
        hgt[k] = lerp(hgt[k], ry[k] - 0.18, w);
      }
    }
    this.hgt = hgt; this.roadDist = rd;

    const geo = new THREE.PlaneGeometry(SIZE, SIZE, N, N);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position.array, col = new Float32Array(V * V * 3), uv = geo.attributes.uv.array, spl = new Float32Array(V * V * 3);
    const c = new THREE.Color();
    const sand = new THREE.Color(0xd2c3a2), rock = new THREE.Color(0x9c9383), red = new THREE.Color(0xa5653f), porphyry = new THREE.Color(0xc87c42), dry = new THREE.Color(0x938a68), green = new THREE.Color(0x5f6446), dark = new THREE.Color(0x3f4533), dust = new THREE.Color(0xaaa089), straw = new THREE.Color(0xa99a74);
    for (let j = 0; j < V; j++) for (let i = 0; i < V; i++) {
      const k = j * V + i, x = -HALF + i * CELL, z = -HALF + j * CELL, y = hgt[k];
      pos[k * 3 + 1] = y;
      uv[k * 2] = x / 9; uv[k * 2 + 1] = z / 9;
      const hx = hgt[j * V + Math.min(N, i + 1)] - hgt[j * V + Math.max(0, i - 1)];
      const hz = hgt[Math.min(N, j + 1) * V + i] - hgt[Math.max(0, j - 1) * V + i];
      const slope = Math.hypot(hx, hz) / (2 * CELL);
      const n1 = fbm(x / 90, z / 90, 3), n2 = noise(x / 23, z / 23);
      c.copy(green).lerp(dry, clamp(0.5 + n1 * 1.4, 0, 1)).lerp(dark, clamp(n2 * 0.6, 0, 0.5)).lerp(straw, clamp(-n1 * 2 - 0.2, 0, 0.6));
      const coastD = coastZ(x) - z;
      const rockAmt = smooth(0.55, 0.95, slope);
      c.lerp(coastD < 330 && noise(x / 400, 1) > -0.45 ? porphyry : rock, rockAmt);
      // between the bushes the coast shows its orange earth, not grey
      if (!this.desert && coastD < 330) c.lerp(porphyry, (0.22 + 0.4 * smooth(0.22, 0.5, slope)) * (1 - rockAmt));
      if (y < 2.6) c.copy(sand).lerp(rock, smooth(0.3, 0.7, slope));
      if (y < 0.2) c.multiplyScalar(0.8);
      const dustAmt = rd[k] < ROAD_W + 4 ? 1 - smooth(ROAD_W + 1, ROAD_W + 4, rd[k]) : 0;
      if (dustAmt) c.lerp(dust, dustAmt);
      // texture layers: dry earth, rock, sand (grass is the remainder)
      let wd = clamp(0.25 + n1 * 1.6, 0, 1) * 0.85 + clamp(-n1 * 2 - 0.2, 0, 0.6) * 0.5, wr = rockAmt, ws = 1 - smooth(1.8, 3.0, y);
      wd = Math.max(wd, dustAmt); wr *= 1 - ws; wd *= (1 - wr) * (1 - ws);
      if (this.desert) {
        wr = smooth(0.28,0.76,slope);
        wd = 1-wr; ws = 0;
        c.copy(dust).lerp(red,clamp(0.21+n1*0.6,0,0.7)).lerp(rock,wr);
        c.multiplyScalar(0.78+0.22*n2);
        // sun-baked iron earth; the bare faces stand brighter than on the coast
        const lit = lerp(1, 1.45, wr); c.r *= 1.62 * lit; c.g *= 1.02 * lit; c.b *= 0.47 * lit;
      }
      spl[k * 3] = wd; spl[k * 3 + 1] = wr; spl[k * 3 + 2] = ws;
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('splat', new THREE.BufferAttribute(spl, 3));
    geo.computeVertexNormals();
    const mat = terrainDetail(patchAerial(patchGI(terrainMaterial(), this.gi)), this.desert);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.terrain = mesh;
  }

  heightRaw(x, z) {
    const fx = (x + HALF) / CELL, fz = (z + HALF) / CELL;
    if (fx < 0 || fz < 0 || fx >= N || fz >= N) return this.relief(x, z);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, V = N + 1, H = this.hgt;
    // match the triangle split used by PlaneGeometry (a-b-d / b-c-d)
    const h00 = H[j * V + i], h10 = H[j * V + i + 1], h01 = H[(j + 1) * V + i], h11 = H[(j + 1) * V + i + 1];
    if (u + v < 1) return h00 + (h10 - h00) * u + (h01 - h00) * v;
    return h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
  }
  // height the car drives on (road surface when on the road)
  heightAt(x, z, q) {
    q = q || this.roadQuery(x, z);
    const th = this.heightRaw(x, z);
    if (q.d < ROAD_W + 1.2) return q.y + 0.03;
    if (q.d < ROAD_W + 3) return lerp(q.y + 0.03, Math.max(th, q.y - 0.4), smooth(ROAD_W + 1.2, ROAD_W + 3, q.d));
    return th;
  }

  // ---------------------------------------------------------------- road mesh
  buildRoadMesh() {
    const R = this.road, n = R.length;
    const random = rng(1958);
    const tex = canvasTex(512, 4096, (x, w, h) => {
      x.fillStyle = '#5d5a55'; x.fillRect(0, 0, w, h);
      const img = x.getImageData(0, 0, w, h);
      for (let i = 0; i < w * h; i++) { const v = (random() - 0.5) * 9; img.data[i * 4] += v; img.data[i * 4 + 1] += v; img.data[i * 4 + 2] += v; }
      x.putImageData(img, 0, 0);
      // Faded paint, soft wheel tracks and broken gravel shoulders.
      for (const center of [0.175, 0.342, 0.658, 0.825]) {
        const left = (center-0.064)*w;
        const track = x.createLinearGradient(left,0,left+w*0.128,0);
        track.addColorStop(0, 'rgba(32,29,26,0)');
        track.addColorStop(0.5, 'rgba(32,29,26,0.28)');
        track.addColorStop(1, 'rgba(32,29,26,0)');
        x.fillStyle = track; x.fillRect(left,0,w*0.128,h);
      }
      for (let y = 0; y < h; y++) {
        const edge = 44 + noise(1.4,y*0.021)*5 + random()*5;
        x.fillStyle = '#a79a7c'; x.fillRect(0,y,edge,1); x.fillRect(w-edge,y,edge,1);
        x.fillStyle = 'rgba(232,225,205,'+(0.57+random()*0.28)+')';
        // French corniche: three-metre strokes, both on the axis and the edges
        const stroke = this.desert ? y % (h/4) < h/4*0.61 : y % (h/10) < h/10*0.47;
        if (this.desert || (y + h/20) % (h/10) < h/10*0.47) for (const offset of [55,w-55]) x.fillRect(offset-3+random(),y,6+random(),1);
        if (stroke) x.fillRect(w/2-3+random(),y,6+random(),1);
      }
      for (let i=0; i<11000; i++) {
        x.fillStyle = random()>0.45 ? '#635e55' : '#968d7b';
        const side = random()>0.5 ? 0 : w;
        x.fillRect(side+(side ? -1 : 1)*random()**1.5*68,random()*h,random()*3,random()*3);
      }
      // Break up the paint and cut fine branching seams through the aggregate.
      x.fillStyle='rgba(72,67,61,.47)';
      for (let i=0;i<18000;i++) { const a=random()*w; if (Math.min(Math.abs(a-w/2),Math.abs(a-55),Math.abs(a-w+55))<6) x.fillRect(a,random()*h,random()*4,1+random()*6); else if (i%9===0) x.fillRect(a,random()*h,1,1); } // wear on the paint, not stains on the road
      x.strokeStyle='rgba(48,45,41,.42)';
      for (let i=0;i<30;i++) {
        let a=random()*w, b=random()*h;
        const drift=random()*6-3;
        x.lineWidth=.4+random()*.7;
        x.beginPath(); x.moveTo(a,b);
        for (let j=0;j<26;j++) {
          a+=drift+random()*10-5; b+=random()*7;
          x.lineTo(a,b);
          if (random()<.11) { x.lineTo(a+random()*26-13,b+12); x.moveTo(a,b); }
        }
        x.stroke();
      }
      x.fillStyle = 'rgba(40,36,30,0.09)'; x.fillRect(w * 0.22, 0, w * 0.1, h); x.fillRect(w * 0.68, 0, w * 0.1, h);
    });
    const t = new THREE.CanvasTexture(tex);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; t.colorSpace = THREE.SRGBColorSpace;
    const pos = [], uv = [], idx = [];
    const half = ROAD_W + 0.9;
    for (let i = 0; i <= n; i++) {
      const r = R[i % n];
      for (const s of [-1, 1]) {
        pos.push(r.x + r.nx * half * s, r.y + 0.03, r.z + r.nz * half * s);
        uv.push(s < 0 ? 0 : 1, (i * 2) / 64);
      }
    }
    for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    const lat = []; for (let i = 0; i <= n; i++) for (const s of [-1, 1]) lat.push(s * half);
    g.setAttribute('aLat', new THREE.Float32BufferAttribute(lat, 1));
    g.setIndex(idx);
    g.computeVertexNormals();
    // make sure normals face up
    const nm = g.attributes.normal;
    if (nm.getY(0) < 0) { for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]; g.setIndex(idx); g.computeVertexNormals(); }
    const mesh = new THREE.Mesh(g, addWorldDetail(new THREE.MeshStandardMaterial({ map: t, roughness: 0.88, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), 'asphalt', 3.5, 0.3, 0.45));
    this.wetness = { value: 0 };
    const detail = mesh.material.onBeforeCompile;
    mesh.material.onBeforeCompile = sh => {
      detail(sh);
      sh.uniforms.wetness = this.wetness;
      sh.fragmentShader = 'uniform float wetness;\n' + sh.fragmentShader
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          // Aggregate, faded repairs and varying polish along the road.
          float wear = texture2D(dMap, vDW.xz*0.029).r;
          float repairMask = smoothstep(0.58,0.65,wear);
          diffuseColor.rgb *= 0.97 + 0.05*wear - 0.06*repairMask;
          roughnessFactor = clamp(texture2D(dRough,duv).r - .08 - .12*repairMask,.1,.96);
          float basin = texture2D(dMap, vDW.xz*0.043).g;
          float film = wetness * (0.72 + 0.28*smoothstep(0.40,0.80,basin));
          diffuseColor.rgb *= 1.0 - 0.42*film;
          roughnessFactor = mix(roughnessFactor,0.085,film);`)
        .replace('vec3 wn = normalize', 'tn.xy *= 1.0 - 0.94*film; vec3 wn = normalize');
    };
    roadDetail(patchAerial(patchGI(mesh.material, this.gi)));
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // ---------------------------------------------------------------- sea
  buildSea() {
    // depth texture for shallow-water colour and shore foam
    const D = 512;
    const data = new Uint8Array(D * D * 4);
    for (let j = 0; j < D; j++) for (let i = 0; i < D; i++) {
      const x = -HALF + (i / (D - 1)) * SIZE, z = -HALF + (j / (D - 1)) * SIZE;
      const h = this.heightRaw(x, z);
      const k = (j * D + i) * 4;
      data[k] = clamp(((h + 30) / 40) * 255, 0, 255);
      data[k + 3] = 255;
    }
    const depthTex = new THREE.DataTexture(data, D, D);
    depthTex.magFilter = depthTex.minFilter = THREE.LinearFilter;
    depthTex.needsUpdate = true;
    this.seaUniforms = {
      wind,
      time: { value: 0 }, depthTex: { value: depthTex }, worldHalf: { value: HALF },
      lightDir: { value: new THREE.Vector3(0, 1, 0) }, lightCol: { value: new THREE.Color(1, 1, 1) },
      skyCol: { value: new THREE.Color(0.5, 0.7, 1) }, horizonCol: { value: new THREE.Color(0.8, 0.85, 0.9) },
      fogCol: { value: new THREE.Color() }, fogDensity: { value: 0.0003 }, ambient: { value: 1 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.seaUniforms,
      vertexShader: /* glsl */`
        varying vec3 vW;
        void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
      fragmentShader: /* glsl */`
        uniform vec2 wind;
        uniform float time, worldHalf, fogDensity, ambient;
        uniform sampler2D depthTex;
        uniform vec3 lightDir, lightCol, skyCol, horizonCol, fogCol;
        varying vec3 vW;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
        float vn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
          return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y); }
        // ripples as fine as a pixel can hold at any distance: two neighbouring
        // sizes cross-fade, so nothing pops or shimmers as the car moves
        float rip(vec2 p,float size){
          float l = log2(max(size, 0.12)), k = floor(l), a = exp2(-k);
          return mix(vn(p*a + k*17.0), vn(p*a*0.5 + (k+1.0)*17.0), l - k) - 0.5;
        }
        vec2 waveGrad(vec2 p,float dist){
          vec2 g = vec2(0.0);
          vec2 dirs[5]; dirs[0]=vec2(0.8,0.6); dirs[1]=vec2(-0.5,0.86); dirs[2]=vec2(0.2,-0.98); dirs[3]=vec2(-0.9,-0.3); dirs[4]=vec2(0.6,-0.8);
          float fr[5]; fr[0]=0.21; fr[1]=0.37; fr[2]=0.71; fr[3]=1.3; fr[4]=2.3;
          for(int i=0;i<5;i++){ if(i>=2 && dist>480.) break; float ph = dot(dirs[i], p) * fr[i] + time * sqrt(9.8*fr[i]) + vn(p*0.02 + float(i)*7.0)*6.0; g += dirs[i] * cos(ph) * (0.16 / (1.0 + float(i)*0.9)); }
          if(dist>210.) return g;
          float e = 0.5;
          vec2 q = p*0.8 + time*vec2(0.4,0.25);
          g += vec2(vn(q+vec2(e,0.0))-vn(q-vec2(e,0.0)), vn(q+vec2(0.0,e))-vn(q-vec2(0.0,e))) * 0.5;
          if(dist>95.) return g;
          vec2 q2 = p*2.3 - time*vec2(0.3,0.5);
          g += vec2(vn(q2+vec2(e,0.0))-vn(q2-vec2(e,0.0)), vn(q2+vec2(0.0,e))-vn(q2-vec2(0.0,e))) * 0.3;
          return g;
        }
        // small breaking crests: a few to the hectare, each living some seconds.
        // From a low shore road one is a short bright dash, wider than it is tall;
        // it is kept a pixel high and its cell grows with the distance to match.
        float crests(vec2 p, vec2 view, float across, float along){
          float s = 11.0 * exp2(max(0.0, ceil(log2(max(along, 0.01) / 2.6))));
          vec2 c = floor(p / s), h = vec2(h21(c + 9.0), h21(c + 21.0));
          float life = fract(h21(c + 3.7) * 9.0 + time * 0.045), born = step(0.80, h21(c + floor(h21(c + 3.7) * 9.0 + time * 0.045)));
          vec2 d = (fract(p / s) - 0.5 - (h - 0.5) * 0.55) * s;
          float u = dot(d, vec2(-view.y, view.x)), v = dot(d, view);
          float wide = (0.5 + 1.1 * h.x) * sqrt(s / 11.0) + across, tall = max(0.22, along * 0.55);
          float r = length(vec2(u / wide, v / tall)) + (vn(p * 2.7) - 0.5) * 0.7;
          return born * smoothstep(0.0, 0.12, life) * (1.0 - smoothstep(0.3, 0.75, life)) * (1.0 - smoothstep(0.55, 1.05, r)) * (1.0 - smoothstep(30.0, 70.0, along));
        }
        void main(){
          vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
          float fade = clamp(1.0 - dist/1800.0, 0.15, 1.0);
          // Dampen subpixel wavelets before evaluating the sun reflection.
          float footprint = max(length(dFdx(vW.xz)),length(dFdy(vW.xz)));
          vec2 g = waveGrad(vW.xz,dist) * fade * (.78 + .075*length(wind)) * mix(1.0,0.13,smoothstep(0.25,6.0,footprint));
          vec3 N = normalize(vec3(-g.x*0.35, 1.0, -g.y*0.35));
          vec2 uv = (vW.xz + worldHalf) / (2.0*worldHalf);
          float ground = (uv.x>0.0&&uv.x<1.0&&uv.y>0.0&&uv.y<1.0) ? texture2D(depthTex, uv).r * 40.0 - 30.0 : -40.0;
          float depth = max(0.0, -ground);
          float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
          vec3 R = reflect(-V, N);
          // far off the waves are finer than a pixel, but their faces still lean
          // towards us: the sea there mirrors the blue sky well above the horizon,
          // and lets more of its own dark blue through than a flat mirror would
          float day = smoothstep(0.08, 0.4, lightDir.y), chop = smoothstep(60.0, 500.0, dist) * day;
          fres = min(fres, mix(1.0, 0.62, chop));
          vec3 refl = mix(horizonCol, skyCol * mix(vec3(1.0), vec3(0.78, 1.0, 1.22), chop), max(smoothstep(0.0, 0.5, R.y), 0.92 * chop));
          vec3 deep = vec3(0.008, 0.055, 0.19), mid = vec3(0.015, 0.18, 0.34), shallow = vec3(0.12, 0.62, 0.62);
          vec3 water = mix(shallow, mid, smoothstep(0.5, 6.0, depth));
          water = mix(water, deep, smoothstep(6.0, 30.0, depth));
          vec3 sand = vec3(0.75, 0.68, 0.52);
          water = mix(sand*0.8, water, smoothstep(0.0, 1.6, depth));
          float sunAmt = max(lightDir.y, 0.0);
          vec3 lit = water * (lightCol * (0.25 + 0.75*sunAmt) * 0.9 + skyCol * 0.35) * ambient;
          float caustic = pow(1.-abs(vn(vW.xz*1.3+g*2.)-.5),18.);
          lit += shallow*caustic*.28*sunAmt*(1.-smoothstep(.4,4.,depth));
          float swell = vn(vW.xz*.054+g*.8);
          vec2 wp = vW.xz + time*vec2(.5,.32);
          float ripple = rip(wp, footprint*1.3)*.5 + rip(wp*1.03+40., footprint*3.2)*.42 + rip(wp*.97+90., footprint*8.)*.4;
          lit *= .77+.53*swell;
          refl *= mix(vec3(.4,.76,.97),vec3(.88,1.,1.1),swell);
          vec3 col = mix(lit, refl, fres*.84);
          // faces turned to the sky are pale, those turned to us show the deep water
          col *= 1.0 + ripple * mix(.34, .62, day);
          vec3 H = normalize(lightDir + V);
          float spec = pow(max(dot(N, H), 0.0), 420.0) * 22.0 + pow(max(dot(N, H), 0.0), 60.0) * 0.5;
          col += lightCol * spec * step(0.0, lightDir.y + 0.03);
          float foamBand = (1.0-smoothstep(.12,1.6+.24*sin(time+vn(vW.xz*.2)*5.),depth)) * (0.55 + 0.45*sin(time*1.6 - depth*4.0 + vn(vW.xz*0.3)*6.0));
          float foamTex = vn(vW.xz*2.0 + time*0.3) * vn(vW.xz*0.7 - time*0.2);
          col = mix(col, vec3(0.95) * (lightCol*0.6 + skyCol*0.4) * ambient, clamp(foamBand * (0.4 + foamTex*1.4), 0.0, 0.9) * step(0.02, depth));
          float crest = crests(vW.xz + time * vec2(.9, .6), normalize(V.xz), length(dFdx(vW.xz)), length(dFdy(vW.xz))) * smoothstep(3.0, 9.0, depth) * clamp(0.35 + 0.15 * length(wind), 0.0, 0.9);
          col = mix(col, vec3(0.9) * (lightCol*0.5 + skyCol*0.45) * ambient, crest);
          float f = (1.0 - exp(-pow(fogDensity * dist, 2.0))) * mix(1.0, 0.27, day);   // a crisp horizon in clear air
          float towards = smoothstep(-0.1, 1.0, dot(-V, lightDir));
          vec3 aerial = mix(fogCol * vec3(0.9, 0.97, 1.1), fogCol * vec3(1.1, 0.99, 0.86), towards);
          col = mix(col, aerial, f);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000, 1, 1).rotateX(-Math.PI / 2), mat);
    sea.position.y = 0;
    this.group.add(sea);
    this.sea = sea;
  }

  // distant hills (Alpes-Maritimes) so the land doesn't stop at the edge
  buildFar() {
    const S = 16000, M = this.desert ? 224 : 128;
    const g = new THREE.PlaneGeometry(S, S, M, M).rotateX(-Math.PI / 2);
    const p = g.attributes.position.array, col = [];
    const c = new THREE.Color(), a = new THREE.Color(0x6e7448), b = new THREE.Color(0x8b8575);
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i], z = p[i + 2];
      const inside = Math.abs(x) < HALF - 30 && Math.abs(z) < HALF - 30;
      let h = this.relief(x, z);
      const d = coastZ(x) - z;
      if (this.desert) {
        const r = Math.max(Math.abs(x),Math.abs(z));
        h += 375*smooth(1950,3650,r)*(0.69+0.42*fbm(x/1220,z/900,3));
      }
      else if (d > 0) h += 700 * smooth(1800, 6000, d) * (0.6 + 0.4 * noise(x / 1500, z / 1500));
      if (inside) h = -60;
      p[i + 1] = h;
      if (this.desert) c.set(0x785343).lerp(b,clamp(h/750,0,1));
      else c.copy(a).lerp(b, clamp(h / 900, 0, 1));
      col.push(c.r, c.g, c.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, patchAerial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 })));
    m.position.y = -0.3;
    this.group.add(m);
  }

  // ---------------------------------------------------------------- obstacles
  addObstacle(o) {
    const C = 20;
    const r = o.r || Math.hypot(o.hw, o.hd);
    for (let gx = Math.floor((o.x - r) / C); gx <= Math.floor((o.x + r) / C); gx++)
      for (let gz = Math.floor((o.z - r) / C); gz <= Math.floor((o.z + r) / C); gz++) {
        const k = gx * 100000 + gz;
        let arr = this.obstacles.get(k);
        if (!arr) this.obstacles.set(k, (arr = []));
        arr.push(o);
      }
  }
  // push a circle out of obstacles; returns normal of the last hit or null
  collide(x, z, r) {
    const C = 20, arr = this.obstacles.get(Math.floor(x / C) * 100000 + Math.floor(z / C));
    if (!arr && !this.moving?.length) return null;
    let hit = null;
    const moving=this.moving?.length||0, count=moving+(arr?.length||0);
    for(let i=0;i<count;i++) {
      const o=i<moving?this.moving[i]:arr[i-moving];
      if (o.r) {
        const dx = x - o.x, dz = z - o.z, d = Math.hypot(dx, dz), m = o.r + r;
        if (d < m && d > 1e-4) { hit = { nx: dx / d, nz: dz / d, pen: m - d, width: o.r * 2 }; }
      } else {
        const c = Math.cos(o.rot), s = Math.sin(o.rot);
        const lx = (x - o.x) * c - (z - o.z) * s, lz = (x - o.x) * s + (z - o.z) * c;
        const qx = clamp(lx, -o.hw, o.hw), qz = clamp(lz, -o.hd, o.hd);
        const dx = lx - qx, dz = lz - qz, d = Math.hypot(dx, dz);
        if (d < r) {
          let nx, nz, pen;
          if (d > 1e-4) { nx = dx / d; nz = dz / d; pen = r - d; } else { nx = Math.sign(lx) || 1; nz = 0; pen = r; }
          hit = { nx: nx * c + nz * s, nz: -nx * s + nz * c, pen, width: 4 };
        }
      }
    }
    return hit;
  }

  update(dt, env) {
    for (const f of this.nightMats) f(env.night, dt);
    const u = this.seaUniforms;
    if (!u) return;
    u.time.value += dt;
    u.lightDir.value.copy(env.lightDir);
    u.lightCol.value.copy(env.lightCol);
    u.skyCol.value.copy(env.skyCol);
    u.horizonCol.value.copy(env.fogCol);
    u.fogCol.value.copy(env.fogCol);
    u.fogDensity.value = env.fogDensity;
    u.ambient.value = env.ambient;
  }
}

export { rawHeight, ROAD_W, HALF };
