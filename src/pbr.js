import { sway } from './weather.js';
// Photographic surface detail. The textures in tex/ are CC0 scans from
// Poly Haven, normalised so their mean is 1 (stored as mid grey): the
// scene's own colours stay in charge of the overall palette and the scans
// add the grain, cracks, tiles and stones on top.
import * as THREE from 'three';
import { canvasTex, noise, rng } from './util.js';
import { lite, texURL } from './device.js';
import { SUN } from './gi.js';

export const TEX = {};
const NAMES = ['grass', 'dry', 'rock', 'sand', 'asphalt', 'plaster', 'roof', 'stone', 'bark'];

function flat(rgb) {
  const t = new THREE.DataTexture(new Uint8Array([...rgb, 255]), 1, 1);
  t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export async function loadTextures(renderer) {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(lite ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const jobs = [];
  for (const name of ['afternoon','sunset','coast_diff','coast_nor_gl']) {
    jobs.push(loader.loadAsync(texURL('tex/hd/'+name+'.jpg')).then(t=>{
      if (name !== 'coast_nor_gl') t.colorSpace = THREE.SRGBColorSpace;
      if (name === 'sunset' || name === 'afternoon') t.wrapS = THREE.RepeatWrapping;
      t.anisotropy = aniso;
      TEX[name] = t;
    }).catch(()=>{}));
  }
  jobs.push(fetch('tex/hd/limestone.bin').then(async response=>{
    if (!response.ok) return;
    // Interleaved position, normal and UV in Three.js coordinates.
    const data = new Float32Array(await response.arrayBuffer());
    if (data.length%24) return;
    const buffer = new THREE.InterleavedBuffer(data,8);
    const geo = new THREE.BufferGeometry();
    for (const [name,size,offset] of [['position',3,0],['normal',3,3],['uv',2,6]]) {
      geo.setAttribute(name,new THREE.InterleavedBufferAttribute(buffer,size,offset));
    }
    TEX.outcrop = geo;
  }).catch(()=>{}));
  // Tree maps: CC0 Poly Haven pine twigs, island-tree leaf cards and pine bark (see tex/trees).
  for (const [key, file] of [['leafAtlas', 'trees/crown_atlas.webp'], ['leafDir', 'trees/crown_n.webp'], ['treeBark', 'trees/bark.jpg'], ['treeBark_n', 'trees/bark_n.jpg']]) {
    jobs.push(loader.loadAsync(texURL('tex/' + file)).then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
      if (key === 'leafDir') t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
      else if (key === 'leafAtlas') { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.colorSpace = THREE.SRGBColorSpace; }
      else if (key === 'treeBark') t.colorSpace = THREE.SRGBColorSpace;
      TEX[key] = t;
    }).catch(() => {}));
  }
  for (const n of NAMES) for (const s of ['', '_n']) {
    const file = n+s+'.jpg';
    const job = loader.loadAsync(texURL('tex/'+file));
    jobs.push(job.then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
      if (!s) t.colorSpace = THREE.SRGBColorSpace;
      TEX[n + s] = t;
    }, () => { TEX[n + s] = s ? flat([128, 128, 255]) : flat([188, 188, 188]); }));
  }
  await Promise.all(jobs);
  TEX.rough = flat([235,235,235]);
  TEX.leafDir ||= flat([128, 128, 200]);
  Object.assign(baseMaps,TEX);
}

const baseMaps={};
const maps = [
  ['asphalt','asphalt_4k'], ['asphalt_n','asphalt_gl'], ['rough','asphalt_rough'],
  ...['grass','rock','dry','stone','plaster','roof'].flatMap(k=>[[k,k],[k+'_n',k+'_n']])
];
const sampler = key => ({ get value(){ return TEX[key]; } });

// Stream into existing materials. Keep a single decode in flight, even when
// the quality controller changes its mind while a download is pending.
export function textureStream(renderer,scene) {
  let wanted=[],busy=false,codec;
  const smallSkies={};
  function skySize(small) {
    for(const name of ['afternoon','sunset']) {
      const full=baseMaps[name];
      if(!full) continue;
      if(small && !smallSkies[name]) {
        const canvas=document.createElement('canvas');
        canvas.width=2048;
        canvas.height=512;
        canvas.getContext('2d').drawImage(full.image,0,0,2048,512);
        const texture=smallSkies[name]=new THREE.CanvasTexture(canvas);
        texture.wrapS=THREE.RepeatWrapping;
        texture.colorSpace=THREE.SRGBColorSpace;
      }
      const next=small?smallSkies[name]:full;
      if(TEX[name]!==next) {
        TEX[name].dispose();
        TEX[name]=next;
      }
    }
  }
  const jpeg=new THREE.TextureLoader();
  const extensions=renderer.extensions;
  const compressed=['WEBGL_compressed_texture_s3tc','WEBGL_compressed_texture_astc',
    'EXT_texture_compression_bptc','WEBGL_compressed_texture_etc'].some(k=>extensions.has(k));
  const swap=(key,t)=>{
    const old=TEX[key];
    TEX[key]=t;
    const seen=new Set();
    scene.userData.whole(()=>scene.traverse(o=>{
      if(!o.material || seen.has(o.material)) return;
      seen.add(o.material);
      for(const mat of [o.material].flat()) {
        if(mat.map===old) mat.map=t;
        if(mat.normalMap===old) mat.normalMap=t;
      }
    }));
    old.dispose();
  };
  async function read(file) {
    if(lite && file==='asphalt_4k') return jpeg.loadAsync(texURL('tex/asphalt_4k.jpg'));
    if(compressed && codec!==false) {
      try {
        if(!codec) {
          const {KTX2Loader}=await import('three/addons/loaders/KTX2Loader.js');
          codec=new KTX2Loader().setTranscoderPath('vendor/three/addons/libs/basis/')
            .setWorkerLimit(1).detectSupport(renderer);
        }
        return await codec.loadAsync('tex/gpu/'+file+'.ktx2');
      } catch {
        if(codec) codec.dispose();
        codec=false;
      }
    }
    return jpeg.loadAsync((file.startsWith('asphalt')?'tex/':'tex/hd/')+file+'.jpg');
  }
  async function pump(){
    busy=true;
    const failed=new Set();
    while(true) {
      const next=wanted.find(([k])=>TEX[k]===baseMaps[k]&&!failed.has(k));
      if(!next) break;
      const [key,file]=next;
      try {
        const t=await read(file);
        if(!wanted.includes(next)) { t.dispose(); continue; }
        t.wrapS=t.wrapT=THREE.RepeatWrapping;
        t.anisotropy=Math.min(lite?4:8,renderer.capabilities.getMaxAnisotropy());
        t.colorSpace=key.endsWith('_n')||key==='rough'?THREE.NoColorSpace:THREE.SRGBColorSpace;
        swap(key,t);
      } catch { failed.add(key); }
      await new Promise(requestAnimationFrame);
    }
    if(codec) {codec.dispose();codec=null;}
    busy=false;
  }
  return (tier,desert)=>{
    // Tablets get the HD set when it arrives GPU-compressed (ASTC/ETC): a
    // quarter of the memory of plain images, and far sharper than the base maps.
    const hd=renderer.capabilities.maxTextureSize>=4096 && (!matchMedia('(pointer: coarse)').matches || compressed);
    skySize(tier===0 || !hd);
    wanted=maps.filter(([k],i)=>hd && tier>0 && (lite ? i===0 || (tier>1 && compressed && !k.endsWith('_n')) : tier>1 || i<3)
      && !(desert && /^(grass|stone|plaster|roof)/.test(k)));
    for(const entry of maps) {
      const key=entry[0];
      if(!wanted.includes(entry) && TEX[key]!==baseMaps[key]) swap(key,baseMaps[key]);
    }
    if(!busy && wanted.length) pump();
  };
}

// UVs for merged architecture, from each face's dominant axis (in the
// object's own frame, before it is placed). ridge: 'x' | 'z' for roofs so the
// canal tiles run down the slope.
export function boxUV(g, scale, ridge) {
  const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u, v;
    if (ay > 0.5 && ay >= ax && ay >= az) { if (ridge === 'z') { u = z; v = x; } else { u = x; v = z; } }
    else if (ax > az) { u = z; v = y; } else { u = x; v = y; }
    uv[i * 2] = u / scale; uv[i * 2 + 1] = v / scale;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}

// vertex-coloured material with a normalised photo map
export function detailMaterial(name, o = {}) {
  const m = new THREE.MeshStandardMaterial({
    vertexColors: true, map: TEX[name], normalMap: TEX[name + '_n'],
    normalScale: new THREE.Vector2(o.normal ?? 1, o.normal ?? 1), roughness: o.roughness ?? 0.9, metalness: 0,
  });
  m.color.setScalar(2);
  return m;
}

// Smooth noise as one small texture lookup. The ground used to work out some
// sixty pseudo-random numbers for every pixel; this is the same pattern, baked.
//   r: value noise (64 cells across)   g: three octaves (32 cells)   b, a: white noise
let _noise;
export function noiseTexture() {
  if (_noise) return _noise;
  const N = 256, r = rng(5), px = new Uint8Array(N * N * 4), grid = (n) => Float32Array.from({ length: n * n }, () => r());
  const at = (g, n, x, y) => {
    const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u *= u * (3 - 2 * u); v *= v * (3 - 2 * v);
    const q = (a, b) => g[(b % n) * n + a % n];
    return (q(i, j) * (1 - u) + q(i + 1, j) * u) * (1 - v) + (q(i, j + 1) * (1 - u) + q(i + 1, j + 1) * u) * v;
  };
  const g64 = grid(64), a = grid(32), b = grid(64), c = grid(128);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = (j * N + i) * 4, x = (i + 0.5) / N, y = (j + 0.5) / N;
    px[k] = 255 * at(g64, 64, x * 64, y * 64);
    px[k + 1] = 255 * (0.55 * at(a, 32, x * 32, y * 32) + 0.3 * at(b, 64, x * 64, y * 64) + 0.15 * at(c, 128, x * 128, y * 128));
    px[k + 2] = 255 * r(); px[k + 3] = 255 * r();
  }
  _noise = new THREE.DataTexture(px, N, N);
  _noise.wrapS = _noise.wrapT = THREE.RepeatWrapping;
  _noise.magFilter = THREE.LinearFilter; _noise.minFilter = THREE.LinearMipmapLinearFilter;
  _noise.generateMipmaps = true; _noise.needsUpdate = true;
  return _noise;
}
export const NOISE = `
  #ifndef NOISE_TEX
  #define NOISE_TEX
  uniform sampler2D tNoise;
  float pbN(vec2 p){ return texture2D(tNoise, p / 64.0).r; }
  float pbFbm(vec2 p){ return texture2D(tNoise, p / 32.0).g; }
  #endif`;

// Leaf-scale contrast at any distance. Averaged mip levels turn far foliage
// into smooth paint; a photograph keeps light and dark clumps down to the last
// pixel. Two octaves around three pixels wide are blended as the scale changes,
// never finer than `leaf` metres.
export const FOLIAGE = NOISE + `
  #ifndef FOLIAGE_FN
  #define FOLIAGE_FN
  // one random value per unit, for leaves and grit: crisp where value noise is soft
  float grain(vec2 p){ return texture2D(tNoise, p / 256.0).b; }
  // Grit on ground seen at a low angle. Sized by the pixel's long footprint it
  // turned into brush strokes lying across the view, so its size is chosen
  // along and across separately. q has to run along and across the view: the
  // road's own directions, or for open ground the nearer of two fixed grids.
  float gritTap(vec2 p){ return textureLod(tNoise, p / 256.0, 0.0).b - 0.5; }
  float gritOn(vec2 q, float least){
    vec2 l = max(log2(fwidth(q) * 1.2 + 1e-6), log2(least)), f = floor(l), t = l - f, u = 1.0 - t;
    vec2 a = q * exp2(-f), b = a * 0.5 + vec2(31.3, 87.7);
    float n = mix(mix(gritTap(a), gritTap(vec2(b.x, a.y)), t.x), mix(gritTap(vec2(a.x, b.y)), gritTap(b), t.x), t.y);
    return n / sqrt((t.x * t.x + u.x * u.x) * (t.y * t.y + u.y * u.y));
  }
  float grit(vec2 q, float least){
    vec2 a = dFdx(q), b = dFdy(q), m = dot(a, a) > dot(b, b) ? a : b;
    m = abs(m) / (length(m) + 1e-6);
    // 1 when the view runs along a diagonal of the grid
    float k = smoothstep(0.25, 0.45, m.x * m.y);
    float n = 0.0;
    if (k < 1.0) n += (1.0 - k) * gritOn(q, least);
    if (k > 0.0) n += k * gritOn(mat2(0.7071, 0.7071, -0.7071, 0.7071) * q, least);
    return n / sqrt(k * k + (1.0 - k) * (1.0 - k));
  }
  float foliage(vec2 q, float leaf){
    float l = max(log2(length(fwidth(q)) * 2.2 + 1e-5), log2(leaf)), f = floor(l), s = exp2(-f), t = l - f;
    float fine = mix(grain(q * s), grain(q * s * 0.5 + 13.0), t), broad = pbN(q * s * 0.19 + 26.0);
    return smoothstep(0.22, 0.78, fine * 0.62 + broad * 0.38);
  }
  #endif`;

// Multiplies an existing material by a world-space (top-down) photo map;
// used for the asphalt grain on the road.
export function addWorldDetail(mat, name, scale, strength = 1, normal = 1) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { dRough: sampler('rough'), tNoise: { value: noiseTexture() }, tStraw: { value: strawTexture() } });
    sh.uniforms.dMap = sampler(name); sh.uniforms.dNor = sampler(name+'_n');
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vDW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvDW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vDW; uniform sampler2D dMap, dNor, dRough;
      ${NOISE}
      ${STRAW}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 duv = vDW.xz / ${scale.toFixed(2)};
      diffuseColor.rgb *= mix(vec3(1.0), texture2D(dMap, duv).rgb * 2.0, ${strength.toFixed(2)});
      // the stones themselves, within a few metres of the eye
      float nearBy = ${lite ? '0.0' : '1.0 - smoothstep(2.5, 13.0, length(vDW - cameraPosition))'};
      vec2 fuv = mat2(0.8, 0.6, -0.6, 0.8) * duv * 5.3;
      float wearPattern = pbN(vDW.xz*.18) * .62 + pbN(vDW.xz*1.8)*.38;

      float shoulder = smoothstep(.385,.43,abs(vMapUv.x-.5)+.035*(pbN(vDW.xz*4.)-.5));
      diffuseColor.rgb *= (.96+.06*wearPattern);
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.33,.275,.195)*(.55+wearPattern),shoulder*.6);
      if (nearBy > 0.0) diffuseColor.rgb *= mix(1.0, 0.35 + 1.3 * dot(texture2D(dMap, fuv).rgb, vec3(0.6667)), (0.3 + 0.6 * shoulder) * nearBy);
      // the gravel gives way to earth in a ragged edge, not along a ruler
      float ragged = pbN(vDW.xz * 0.7) * 0.42 + pbN(vDW.xz * 3.1) * 0.24 + pbN(vDW.xz * 13.0) * 0.18 + pbN(vDW.xz * 47.0) * 0.16;
      if (abs(vMapUv.x - 0.5) > 0.5 - 0.075 * smoothstep(0.3, 0.72, ragged)) discard;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 tn = (texture2D(dNor, duv).xyz * 2.0 - 1.0);
        if (nearBy > 0.0) tn.xy += (texture2D(dNor, fuv).xy * 2.0 - 1.0) * 0.8 * nearBy;
        vec3 wn = normalize(vec3(tn.x * ${normal.toFixed(2)}, 1.0, -tn.y * ${normal.toFixed(2)}));
        normal = normalize(normal + (viewMatrix * vec4(wn - vec3(0,1,0), 0.0)).xyz); }`);
  };
  mat.customProgramCacheKey = () => 'wd-' + name;
  return mat;
}

// A summer verge seen from above, 1.7 m of it: straw lying every way over dry
// earth, each strand with its shadow, bleached on top and brown underneath,
// with a few green blades coming through. Alpha is how much of it is straw.
let _straw;
export function strawTexture() {
  if (_straw) return _straw;
  const N = lite ? 512 : 1024, r = rng(8086), k = N / 1024;
  const c = canvasTex(N, N, (x) => {
    x.fillStyle = '#7b6341'; x.fillRect(0, 0, N, N);
    const dot = (px, py, s, col) => { x.fillStyle = col; for (const a of [0, -N]) for (const b of [0, -N]) x.fillRect(px + a, py + b, s, s); };
    for (let i = 0; i < 26000 * k; i++) { const v = 70 + 110 * r(); dot(r() * N, r() * N, (1 + 2.2 * r() ** 3) * k + 0.4, `rgba(${v | 0},${v * 0.82 | 0},${v * 0.58 | 0},.55)`); }
    for (let i = 0; i < 90; i++) { const v = 150 + 60 * r(), s = (3 + 5 * r()) * k, a = r() * N, b = r() * N; dot(a + 1.5 * k, b + 2 * k, s, 'rgba(35,25,14,.6)'); dot(a, b, s, `rgb(${v | 0},${v * 0.93 | 0},${v * 0.82 | 0})`); }
    x.lineCap = 'round';
    const heart = Array.from({ length: 34 }, () => [r() * N, r() * N, r() * 6.283]);
    const n = lite ? 2600 : 5200;
    for (let i = 0; i < n; i++) {
      const up = i / n, h = heart[(r() * 34) | 0], near = r() < 0.72, d = (10 + 95 * r()) * k;
      const a = near ? h[2] + (r() - 0.5) * 2.6 : r() * 6.283, L = (26 + 95 * r() * r()) * k, bend = (r() - 0.5) * 0.7;
      const x0 = near ? h[0] + Math.cos(a * 1.7) * d : r() * N, y0 = near ? h[1] + Math.sin(a * 1.7) * d : r() * N;
      const green = r() < 0.10, t = 0.45 + 0.55 * up * (0.5 + 0.5 * r()), w = (1.2 + 1.1 * r()) * k + (lite ? 0.35 : 0);
      const col = green ? [118, 128, 62] : r() < 0.3 ? [232, 212, 158] : r() < 0.55 ? [206, 172, 104] : [170, 134, 78];
      const line = (ox, oy, style, lw) => { x.strokeStyle = style; x.lineWidth = lw; for (const sx of [-N, 0, N]) for (const sy of [-N, 0, N]) {
        const X = x0 + ox + sx, Y = y0 + oy + sy; if (X < -L || Y < -L || X > N + L || Y > N + L) continue;
        x.beginPath(); x.moveTo(X, Y); x.quadraticCurveTo(X + Math.cos(a) * L * 0.5, Y + Math.sin(a) * L * 0.5, X + Math.cos(a + bend) * L, Y + Math.sin(a + bend) * L); x.stroke(); } };
      line(1.3 * k, 1.9 * k, 'rgba(38,26,12,.42)', w * 1.3); line(0, 0, `rgb(${col.map((v) => v * t | 0)})`, w);
    }
  });
  const t = _straw = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = lite ? 4 : 8;
  return t;
}
// two readings at different scales and angles, so the tile never shows
export const STRAW = `uniform sampler2D tStraw;
  vec3 straw(vec2 p) { vec2 q = mat2(0.36, 0.93, -0.93, 0.36) * p;
    return ${lite ? 'texture2D(tStraw, p / 1.7).rgb' : 'mix(texture2D(tStraw, p / 1.7).rgb, texture2D(tStraw, q / 2.6 + 0.37).rgb, smoothstep(0.42, 0.58, pbN(p * 0.9)))'}; }`;

// Terrain: four scanned ground layers blended by a per-vertex weight
// (dry earth, rock, sand; grass is what is left), each sampled at two
// rotated scales so the tiling never lines up.
export function terrainMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: TEX.grass, roughness: 0.95 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      tNoise: { value: noiseTexture() }, tDry: sampler('dry'), tRock: sampler('rock'), tSand: sampler('sand'),
      nGrass: sampler('grass_n'), nDry: sampler('dry_n'), nRock: sampler('rock_n'), tStraw: { value: strawTexture() },
    });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 splat;\nvarying vec3 vSplat;\nvarying vec3 vTW;\nvarying vec3 vTN;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSplat = splat; vTW = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vSplat; varying vec3 vTW; varying vec3 vTN;
      uniform sampler2D tDry, tRock, tSand, nGrass, nDry, nRock;
      ${FOLIAGE}
      ${STRAW}
      const mat2 ROT = mat2(0.8, 0.6, -0.6, 0.8);
      vec3 two(sampler2D t, vec2 a, vec2 b, float k){ return mix(texture2D(t, a).rgb, texture2D(t, b).rgb, k); }`)
      .replace('#include <map_fragment>', `
      // on a slope seen from the road, a map laid from above smears into brush
      // strokes: there the ground is read from the side, with a frayed boundary
      vec2 flat2 = vTW.xz;
      if (vTN.y + 0.16 * (pbN(vTW.xz * 0.9) - 0.5) < 0.83) flat2 = abs(vTN.x) > abs(vTN.z) ? vec2(vTW.z, vTW.y * 1.25 + vTW.x * 0.4) : vec2(vTW.x, vTW.y * 1.25 + vTW.z * 0.4);
      vec2 ua = flat2 / 3.2, ub = ROT * flat2 / 11.0;
      float mixk = 0.35 + 0.3 * pbN(vTW.xz / 40.0);
      // steep faces: sample the rock from the side so it does not smear
      vec2 ur = abs(vTN.x) > abs(vTN.z) ? vec2(vTW.z, vTW.y) / 5.0 : vec2(vTW.x, vTW.y) / 5.0;
      float wr = vSplat.y, ws = vSplat.z;
      float wd = clamp(vSplat.x + (pbN(vTW.xz*.64)-.5)*.46,0.,max(0.,1.-wr-ws));
      float wg = max(0.0, 1.0 - wd - wr - ws);
      vec3 alb = vec3(0.0); vec3 tn = vec3(0.0);
      if (wg > 0.01) { alb += wg * two(map, ua, ub, mixk); tn += wg * (texture2D(nGrass, ua).xyz * 2.0 - 1.0); }
      if (wd > 0.01) { alb += wd * two(tDry, ua * 0.8, ub, mixk); tn += wd * (texture2D(nDry, ua * 0.8).xyz * 2.0 - 1.0); }
      if (wr > 0.01) { alb += wr * two(tRock, ur, ur * 0.37 + 0.3, 0.4); tn += wr * (texture2D(nRock, ur).xyz * 2.0 - 1.0); }
      if (ws > 0.01) { alb += ws * two(tSand, ua, ub, mixk); tn += ws * (texture2D(nDry, ua).xyz * 2.0 - 1.0); }
      float fade = smoothstep(150.0, 900.0, length(vTW - cameraPosition));
      vec3 det = max(mix(vec3(1.0), alb * 2.0, 1.45), vec3(0.15));
      // a bare face is broken into blocks, taller than wide: each tilts its own
      // way to the light, and the joints between them lie in shade
      vec2 tip = vec2(0.0);
      // the inland cliffs are pale limestone: smoother than the red coast, few
      // deep cracks, washed with ochre where water runs down them
      float pale = wr * (1.0 - smoothstep(1.2, 1.45, vColor.r / max(vColor.g, 0.01)));
      det = mix(det, vec3(1.0), 0.35 * pale);
      if (wr > 0.05) {
        vec2 f = ur * 5.0; float fpx = length(fwidth(f)), joint = 1.0;
        f += 2.6 * vec2(pbN(f * 0.17), pbN(f * 0.17 + 31.0)) + 0.5 * vec2(pbN(f * 0.9 + 7.0), pbN(f * 0.9 + 53.0)); f.x += 0.35 * f.y;
        for (int i = 0; i < ${lite ? 1 : 2}; i++) {
          vec2 size = i == 0 ? vec2(3.3, 5.6) : vec2(1.05, 1.5); float keep = 1.0 - smoothstep(0.3, 0.9, fpx / size.x);
          if (keep <= 0.0) break;
          vec2 q = f / size + float(i) * 13.7, c = floor(q), id = c; float a = 9.0, b = 9.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 g = c + vec2(x, y), o = fract(sin(vec2(dot(g, vec2(127.1, 311.7)), dot(g, vec2(269.5, 183.3)))) * 437.58), d = abs(g + o - q);
            float l = max(d.x + 0.3 * d.y, d.y); if (l < a) { b = a; a = l; id = g; } else if (l < b) b = l;
          }
          vec2 h = fract(sin(vec2(dot(id, vec2(41.3, 289.1)), dot(id, vec2(157.7, 73.9)))) * 437.58);
          tip += (h - 0.5) * keep * (i == 0 ? 1.15 : 0.6);
          joint *= mix(1.0, mix(0.42, 1.0, smoothstep(0.0, 0.13 + fpx / size.x, b - a)) * (0.84 + 0.32 * h.y), keep * (i == 0 ? 1.0 : 0.75));
        }
        det *= mix(1.0, joint * 1.18, wr * (1.0 - 0.35 * pale)); tip *= wr * (1.0 - 0.5 * pale);
      }
      // ledges, clefts and their shade on a bare face
      if (wr > 0.05) { float led = dot(two(tRock, ur * vec2(0.23, 0.55), ur * 0.9 + 0.17, 0.45), vec3(0.6667)); det *= mix(1.0, clamp(led * led * 2.0, 0.24, 1.7), 0.5 * wr * (1.0 - 0.6 * pale));
        // red banks by the sea are loose broken stone: each piece with its own
        // tone and lit edge, dark gaps between, a few large among many small
        float scree = smoothstep(1.7, 2.3, vColor.r / max(vColor.g, 0.01)) * smoothstep(0.05, 0.4, wr);
        if (scree > 0.0) {
          float seen = 0.0, tone = 0.0, spx = length(fwidth(ur)) * 5.0;
          for (int i = 0; i < ${lite ? 1 : 2}; i++) {
            float size = i == 0 ? 0.42 : 0.15, keep = 1.0 - smoothstep(0.25, 0.8, spx / size);
            if (keep <= 0.0) break;
            vec2 q = ur * 5.0 / size + 0.7 * vec2(pbN(ur * 9.0), pbN(ur * 9.0 + 40.0)), c = floor(q), id = c; float a = 9.0, b = 9.0; vec2 to = vec2(0.0);
            for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
              vec2 g = c + vec2(x, y), o = fract(sin(vec2(dot(g, vec2(127.1, 311.7)), dot(g, vec2(269.5, 183.3)))) * 437.58), d = g + o - q;
              d = abs(d) + 0.35 * abs(d.yx); float l = max(d.x, d.y);
              if (l < a) { b = a; a = l; id = g; to = g + o - q; } else if (l < b) b = l;
            }
            float gap = smoothstep(0.0, 0.16 + spx / size, b - a), h = fract(sin(dot(id, vec2(41.3, 289.1))) * 437.58);
            tone += (i == 0 ? 0.55 : 0.8) * keep * ((0.42 + 0.58 * gap) * (0.72 + 0.6 * h) * (1.0 - 0.45 * clamp(to.y, -0.6, 0.6)) - 0.92);
          }
          det *= 1.0 + 0.6 * scree * clamp(tone + 0.55, -0.6, 1.5);
        }
      }
      // crumbs of earth and gravel close to the eye, from the same scans
      float nearBy = ${lite ? '0.0' : '1.0 - smoothstep(3.0, 16.0, length(vTW - cameraPosition))'};
      if (nearBy > 0.0) {
        vec2 uf = ROT * vTW.xz / 0.62;
        float fine = dot(texture2D(tDry, uf).rgb, vec3(0.6667));
        det *= mix(1.0, 0.3 + 1.4 * fine, 0.35 * nearBy);
        tn.xy += (texture2D(nDry, uf).xy * 2.0 - 1.0) * 0.9 * nearBy * (1.0 - wr);
      }
      // patchy macro variation so big slopes are not one flat colour
      float mac = pbN(vTW.xz / 23.0) * 0.6 + pbN(vTW.xz / 7.0) * 0.4;
      diffuseColor.rgb *= mix(det, vec3(1.0), fade * 0.6) * (0.59 + 0.76 * mac);
      // measured: a sunlit bank gives back about a third of the light, never white
      diffuseColor.rgb *= (1.0 - 0.48 * wr) * (1.0 + 1.05 * pale);
      if (pale > 0.0) { float run = pbN(ur * vec2(2.3, 0.35)) * 0.6 + pbN(ur * vec2(6.1, 0.9) + 11.0) * 0.4; diffuseColor.rgb *= mix(vec3(1.0), vec3(1.03, 0.90, 0.68), pale * smoothstep(0.45, 0.68, run)) * mix(1.0, 0.62, pale * smoothstep(0.60, 0.74, pbN(ur * vec2(3.7, 0.5) + 27.0))); }
      diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.85);
      { // the dry grass itself, worn through to earth here and there
        float eyeD = length(vTW - cameraPosition);
        float mat = (1.0 - wr) * (1.0 - ws) * (1.0 - 0.75 * smoothstep(0.6, 0.95, vSplat.x)) * (1.0 - smoothstep(70.0, 170.0, eyeD)) * smoothstep(0.55, 0.85, vTN.y);
        if (mat > 0.01) {
          float worn = ${lite ? 'mac' : 'pbN(vTW.xz * 0.45) * 0.6 + pbN(vTW.xz * 1.9) * 0.4'}, fresh = smoothstep(0.52, 0.75, pbN(vTW.xz * 0.21 + 9.0));
          // sun-bleached stalks lie close in tone: photographs hold about half the
          // fine contrast of the drawn mat
          vec3 s = mix(vec3(0.205, 0.158, 0.082), straw(flat2), 0.6) * mix(vec3(1.0), vec3(0.66, 0.83, 0.42), 0.75 * fresh);
          float shadeV = clamp(dot(vColor.rgb, vec3(0.3, 0.59, 0.11)) / 0.27, 0.68, 1.15);
          // (the vertex colour is multiplied in just after this, so take it out)
          diffuseColor.rgb = mix(diffuseColor.rgb, s * 1.9 * shadeV / max(vColor.rgb, vec3(0.04)), mat * (0.55 + 0.43 * smoothstep(0.3, 0.5, worn)));
        }
        diffuseColor.rgb *= 1.0 + clamp(grit(flat2, 0.006) * mix(1.15, 0.6, mat) * (1.0 + 0.7 * (1.0 - smoothstep(8.0, 30.0, eyeD))), -0.62, 0.8) * (1.0 - smoothstep(40.0, 140.0, eyeD));
      }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { float k = 1.0 - fade;
        vec3 up = normalize(vTN);
        vec3 T = normalize(cross(vec3(0.0, 0.0, 1.0), up)), B = cross(up, T);
        vec3 wn = normalize(up + (T * tn.x - B * tn.y) * 0.9 * k + (abs(vTN.x) > abs(vTN.z) ? vec3(0.0, tip.y, tip.x) : vec3(tip.x, tip.y, 0.0)));
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }`);
  };
  m.customProgramCacheKey = () => 'terrain-splat';
  return m;
}

// Scanned rocks are pulled tall to fill a road cut or blown up to boulders, and
// their own picture is drawn out into fibres. Keep only the broad light and shade of the scan and
// lay the stone itself on afresh, in true size, from whichever side faces out.
export function outcropMaterial(map = TEX.coast_diff) {
  const skirt = map === TEX.coast_diff;   // that scan brought a flat sheet of beach with it
  const m = new THREE.MeshStandardMaterial({ map, roughness: 0.92 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tRock = sampler('rock'); sh.uniforms.nRock = sampler('rock_n');
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOW, vON; varying float vLow;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vLow = position.y;
      vOW = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
      vON = mat3(modelMatrix) * (mat3(instanceMatrix) * (normal / vec3(dot(instanceMatrix[0].xyz, instanceMatrix[0].xyz), dot(instanceMatrix[1].xyz, instanceMatrix[1].xyz), dot(instanceMatrix[2].xyz, instanceMatrix[2].xyz))));`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vOW, vON; varying float vLow; uniform sampler2D tRock, nRock;\nvec3 rockN; vec2 rockUv; vec3 rockAx;')
      .replace('#include <map_fragment>', `
        vec3 on = abs(normalize(vON)); vec3 frayed = on + 0.10 * (texture2D(tRock, vOW.xz * 0.21).rgb - 0.3);
        rockAx = frayed.y > max(frayed.x, frayed.z) ? vec3(0.0, 1.0, 0.0) : frayed.x > frayed.z ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
        rockUv = rockAx.y > 0.5 ? vOW.xz : rockAx.x > 0.5 ? vOW.zy : vOW.xy;
        vec3 fineRock = mix(texture2D(tRock, rockUv / 2.3).rgb, texture2D(tRock, rockUv.yx / 5.9 + 0.31).rgb, 0.4);
        ${skirt ? 'if (vLow + 0.35 * (0.5 - fineRock.g) < 0.31 * smoothstep(0.35, 0.75, normalize(vON).y)) discard;' : ''}
        diffuseColor.rgb *= texture2D(map, vMapUv, ${lite ? '2.0' : '4.0'}).rgb * clamp(mix(vec3(1.0), fineRock * 2.0, 1.25), 0.18, 2.4);`)
      .replace('#include <normal_fragment_maps>', `
        rockN = texture2D(nRock, rockUv / 2.3).xyz * 2.0 - 1.0;
        { vec3 wn = normalize(vON), bend = rockAx.y > 0.5 ? vec3(rockN.x, 0.0, rockN.y) : rockAx.x > 0.5 ? vec3(0.0, rockN.y, rockN.x) : vec3(rockN.x, rockN.y, 0.0);
          normal = normalize((viewMatrix * vec4(normalize(wn + bend * 0.9), 0.0)).xyz); }`);
  };
  m.customProgramCacheKey = () => 'outcrop' + skirt;
  return m;
}

// Leaf atlas: 2x2 clumps (tex/trees/crown_atlas.webp), modelled leaf by leaf
// with tools/twigs.js and twigs.py. Cell 0: pine needles, 1: plane leaves,
// 2: olive, 3: holm oak (also cypress and garrigue). crown_n.webp holds the
// direction of every leaf and how open it is to the sky.
export function leafAtlas() {
  if (TEX.leafAtlas) return TEX.leafAtlas;
  return TEX.leafAtlas = flat([150, 160, 110, 255]);
}

// leaf-card material: alpha-tested, both sides lit with the card's
// outward (canopy-radial) normal so the crown shades like a soft volume
let _leaf;
export const LEAF_GAIN = 2.45;

export function leafMaterial() {
  if (_leaf) return _leaf;
  const m = _leaf = new THREE.MeshStandardMaterial({ vertexColors: true, map: leafAtlas(), alphaTest: 0.31, side: THREE.DoubleSide, roughness: 0.8 });
  m.color.setRGB(LEAF_GAIN * 0.97, LEAF_GAIN * 0.96, LEAF_GAIN * 0.95);
  m.onBeforeCompile = (sh) => {
    sway(sh, 0.003);
    sh.uniforms.tNoise = { value: noiseTexture() };
    sh.vertexShader = 'varying vec2 vLeafQ; varying float vPressed;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      // leaves lie in the plane of their card, so the pattern does too: projected
      // through the crown it stretched into brush strokes. The card's own shade,
      // equal at its corners, picks a different piece of the pattern for each.
      vPressed = step(1.5, length(normal));   // marked by a doubled normal, see T.cypress
      vLeafQ = uv * 1.9 + fract(vec2(color.r * 9173.0, color.g * 6131.0)) * 60.0 + fract(instanceMatrix[3].xz * 0.137) * 40.0;`);
    sh.uniforms.tLeafDir = sampler('leafDir');
    sh.uniforms.leafSun = { value: SUN.dir }; sh.uniforms.leafSunCol = { value: SUN.col };
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vLeafQ; varying float vPressed; ${FOLIAGE}
      uniform sampler2D tLeafDir;
      float leafHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); } uniform vec3 leafSun, leafSunCol;`)
      .replace('#include <map_fragment>', 'diffuseColor *= texture2D(map, vMapUv, -0.8);')
      .replace('#include <alphatest_fragment>', `
      vec2 mipDx = dFdx(vMapUv * 1024.0), mipDy = dFdy(vMapUv * 1024.0);
      float mipLod = 0.5 * log2(max(dot(mipDx, mipDx), dot(mipDy, mipDy)) + 1e-6);
      float close = 1.0 - smoothstep(3.2, 5.2, mipLod);
      float leaves = foliage(vLeafQ, 0.05);
      // scale leaves pressed flat, as on a cypress, hold far less light and
      // shade than loose needles or broad leaves
      float needles = vMapUv.x < 0.5 && vMapUv.y > 0.5 ? 1.0 : 0.0;
      float calm = 1.0 - 0.65 * vPressed - 0.5 * needles * (1.0 - close); // far needles melt together
      if (calm < 0.99) diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * vColor.rgb * texture2D(map, vMapUv, 5.0).rgb, 0.75 * (1.0 - calm));
      // a card seen edge-on is a smear, not a leaf: let it go
      vec3 cardN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
      diffuseColor.a *= smoothstep(0.08, 0.34, abs(dot(cardN, normalize(vViewPosition))));
      diffuseColor.rgb *= mix(1.0, 0.90 + 0.20 * leaves, (1.0 - close) * calm);
      // the sprig thins out towards its rim: from afar a card would otherwise
      // end in a hard scalloped edge, and the crown in a row of scallops
      if (mipLod > 0.2) { vec2 rim = abs(fract(vMapUv * 2.0) - 0.5) * 2.0; float out2 = dot(rim, rim);
        float tear = leafHash(floor(vMapUv * 36.0 + fract(vLeafQ.yx * 0.11))) - 0.5, tear2 = leafHash(floor(vMapUv * 83.0) + 7.0) - 0.5;
        diffuseColor.a *= 1.0 - 0.95 * smoothstep(0.02, 0.62, out2 + 0.6 * tear + 0.6 * tear2) * smoothstep(0.2, 2.2, mipLod);
        // the light side and the dark side of every sprig, lost when it is averaged
        diffuseColor.rgb *= 1.0 + calm * (0.05 * tear + 0.12 * tear2) * smoothstep(1.0, 4.0, mipLod); }
      // Leaves smaller than a pixel: a share of the pixels equal to their cover
      // is kept, picked by a pattern fixed to the card, about a pixel fine. A
      // plain threshold melts the needles of a tuft into one scrap of paper.
      float speck;
      { float lv = max(mipLod - 0.4, -1.0), l0 = floor(lv); vec2 q = vMapUv * 1024.0 + fract(vLeafQ.yx * 0.37) * 7.0;
        float h0 = leafHash(floor(q / exp2(l0))), h1 = leafHash(floor(q / exp2(l0 + 1.0)));
        float h = mix(h0, h1, lv - l0); speck = fract(h0 * 7.31 + h1 * 3.17);
        if (diffuseColor.a < mix(0.35, 0.13 + 0.66 * h, smoothstep(-0.5, 1.0, mipLod))) discard; }
      diffuseColor.a = 1.0;
      // and what is left keeps the light and dark of needles over gaps, which
      // averaging had smoothed into cloth
      { diffuseColor.rgb *= mix(1.0, 0.36 + 1.28 * speck, 0.34 * calm * (1.0 - 0.6 * needles) * smoothstep(-0.8, 0.8, mipLod) * (1.0 - 0.35 * smoothstep(3.0, 6.0, mipLod))); }
      // the sheet's palest leaves would burn out in the sun
      { float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)); diffuseColor.rgb *= min(1.0, (0.13 + 0.5 * lum) / max(lum, 1e-3)); }`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      normal = normalize(vNormal);
      // near by, every leaf turns its own way to the light
      vec3 leafDir = texture2D(tLeafDir, vMapUv, -0.8).xyz;
      { vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition); vec2 ux = dFdx(vMapUv), uy = dFdy(vMapUv);
        float turn = sign(ux.x * uy.y - uy.x * ux.y);
        vec3 T = normalize((px * uy.y - py * ux.y) * turn + 1e-7), B = normalize((py * ux.x - px * uy.x) * turn + 1e-7);
        vec2 tilt = leafDir.xy * 2.0 - 1.0;
        // tilted from the crown's own surface, not the card's: neighbouring
        // cards would show as flat patches, each with its own brightness
        normal = normalize(normal + (T * tilt.x + B * tilt.y) * 1.15 * close); }
      float open = mix(0.75, leafDir.z, close * calm);
`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      // sky light filtering in, and sunlight coming through the leaves: a crown
      // glows yellow-green when the sun stands behind it
      reflectedLight.indirectDiffuse += diffuseColor.rgb * 1.24 * mix(0.75, open, 0.75) * irradiance;
      reflectedLight.directDiffuse *= mix(0.31 + 0.12 * mix(0.45, smoothstep(0.3, 1.0, leaves), calm), 0.27 + 0.36 * open * open, close);
      // a low sun, or the moon, reaches only the outermost leaves
      reflectedLight.directDiffuse *= mix(0.4, 1.0, smoothstep(0.05, 0.4, leafSun.y) * smoothstep(0.4, 2.0, leafSunCol.g));
      reflectedLight.directSpecular *= 0.35; reflectedLight.indirectSpecular *= 0.35;
      // light wandering between the leaves reaches the ones in shade
      reflectedLight.directDiffuse += diffuseColor.rgb * leafSunCol * 0.075 * max(leafSun.y, 0.0);
      { vec3 L = normalize((viewMatrix * vec4(leafSun, 0.0)).xyz);
        float behind = max(0.0, -dot(normal, L)), through = pow(max(0.0, dot(-geometryViewDir, L)), 3.0);
        reflectedLight.directDiffuse += diffuseColor.rgb * vec3(1.15, 1.2, 0.45) * leafSunCol * (0.10 * behind * (1.0 + 1.5 * close) + 0.22 * through) * 0.26 * (0.4 + 0.8 * open); }`);
  };
  m.customProgramCacheKey = () => 'leaf-cards';
  return m;
}

// bark: cylindrical projection around the trunk's own axis
const _bark = {};
// Bark of an old pine: long plates that flake in layers, grey on their faces and
// fox red where they broke, with deep dark fissures between them.
function plateBark() {
  const N = lite ? 256 : 512, M = N * 1.5, CX = 6, CY = 5, q = rng(4111), cell = [];
  for (let i = 0; i < CX * CY; i++) cell.push({ x: 0.15 + 0.7 * q(), y: 0.1 + 0.8 * q(), tone: q(), high: 0.6 + 0.4 * q(), tip: q() - 0.5 });
  const H = new Float32Array(N * M), who = new Uint8Array(N * M);
  // wraps in both directions, so the tile never shows a seam
  const ring = (x, y, f, s) => { const a = x / N * 6.28318, b = y / M * 6.28318, c = f / 6.28318; return noise(Math.cos(a) * c + s, Math.sin(a) * c + 2 * Math.cos(b) * c) * 0.5 + noise(Math.sin(b) * 2 * c + s * 1.7, Math.cos(a) * c + 9) * 0.5; };
  for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
    const u = x / N * CX + 0.22 * ring(x, y, 9, 3) + 0.07 * ring(x, y, 40, 5), v = y / M * CY + 0.20 * ring(x, y, 9, 13) + 0.06 * ring(x, y, 40, 8), cx = Math.floor(u), cy = Math.floor(v);
    let a = 9, b = 9, w = 0;
    for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
      const k = ((cy + j + CY) % CY) * CX + (cx + i + CX) % CX, d = Math.hypot(cx + i + cell[k].x - u, (cy + j + cell[k].y - v) * 0.9);
      if (d < a) { b = a; a = d; w = k; } else if (d < b) b = d;
    }
    const e = b - a, c = cell[w], flake = Math.floor((e * 1.6 + 0.35 * ring(x, y, 26, 21)) * 5) / 5;   // the plate comes off in thin leaves
    H[y * N + x] = smoothstep(0.02, 0.17, e) * c.high * (0.72 + 0.28 * Math.min(1, Math.max(0, flake))) + 0.05 * ring(x, y, 90, 31); who[y * N + x] = w;
  }
  const at = (x, y) => H[((y + M) % M) * N + (x + N) % N];
  const tex = (fill, srgb) => { const t = new THREE.CanvasTexture(canvasTex(N, M, (g) => { const im = g.createImageData(N, M); for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) fill(im.data, (y * N + x) * 4, x, y); g.putImageData(im, 0, 0); }));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = lite ? 4 : 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const map = tex((d, o, x, y) => {
    const h = at(x, y), c = cell[who[y * N + x]], face = smoothstep(0.35, 0.85, h), lit = 0.52 + 0.48 * smoothstep(0.0, 0.5, h), g = (0.86 + 0.28 * q()) * (0.86 + 0.28 * c.tone) * lit;
    d[o] = Math.min(255, (150 + 22 * face) * g); d[o + 1] = Math.min(255, (104 + 50 * face) * g); d[o + 2] = Math.min(255, (78 + 62 * face) * g); d[o + 3] = 255;
  }, true);
  const bump = tex((d, o, x, y) => {
    const gx = (at(x - 1, y) - at(x + 1, y)) * N / 110, gy = (at(x, y - 1) - at(x, y + 1)) * N / 110, l = Math.hypot(gx, gy, 1);
    d[o] = 127.5 + 127.5 * gx / l; d[o + 1] = 127.5 - 127.5 * gy / l; d[o + 2] = 127.5 + 127.5 / l; d[o + 3] = 255;
  });
  return { map, normalMap: bump };
}
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Trunk of a date palm: lozenge scars in crossing spirals, each a pale worn
// cushion with a dark rim, rough brown stubs left on under the crown.
let _palm;
export function palmMaterial() {
  if (_palm) return _palm;
  const m = _palm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tNoise = { value: noiseTexture() };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPalm;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPalm = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPalm;' + NOISE).replace('#include <map_fragment>', `
      { float a = atan(vPalm.z, vPalm.x) * 0.15915, px = length(fwidth(vPalm)) * 17.0; vec2 q = vec2(a * 14.0, vPalm.y * 22.0); // scars are wider than they are tall
        q += 0.7 * (vec2(pbN(vPalm.xy * 2.2 + vPalm.z), pbN(vPalm.zy * 2.2 + 9.0)) - 0.5) + 0.5 * (vec2(pbN(vPalm.xy * 8.0), pbN(vPalm.zy * 8.0 + 9.0)) - 0.5);
        vec2 d = vec2(q.x + q.y * 0.5, q.x - q.y * 0.5), f = fract(d), e = min(f, 1.0 - f); vec2 id = floor(d);
        // the scar of one frond: a worn cushion, its lower lip catching the light,
        // a furrow all round that is deepest under the lip of the scar above
        float up = f.x - f.y, furrow = smoothstep(0.02, 0.24 + min(px, 0.4), min(e.x, e.y) + 0.10 * (pbN(vPalm.xz * 30.0 + vPalm.y * 21.0) - 0.5));
        float h = fract(sin(dot(vec2(id.x - id.y, mod(id.x + id.y, 13.0)), vec2(12.99, 78.23))) * 43758.5);
        float fibre = pbN(vec2(a * 80.0, vPalm.y * 16.0)), far = smoothstep(0.3, 1.0, px), boss = smoothstep(6.6, 7.0, vPalm.y);
        float shade = mix((0.60 + 0.48 * furrow) * (1.0 - 0.30 * up) * (0.80 + 0.36 * h) * (0.68 + 0.6 * fibre), 0.86, far);
        diffuseColor.rgb *= shade * (0.62 + 0.66 * pbN(vPalm.xy * 1.7 + vPalm.z)) * mix(vec3(0.90, 0.98, 1.06), vec3(1.05, 0.78, 0.5), boss); }`);
  };
  m.customProgramCacheKey = () => 'palm';
  return m;
}
export function barkMaterial(plane = false) {
  if (_bark[plane]) return _bark[plane];
  const m = _bark[plane] = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, ...(plane ? { map: TEX.treeBark || TEX.bark, normalMap: TEX.treeBark_n || TEX.bark_n } : plateBark()) });
  m.color.setScalar(plane ? 1.0 : 1.8);
  m.normalScale.set(1.6, 1.6);
  m.onBeforeCompile = (sh) => {
    const limb = !plane;
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vMapUv = vec2(atan(position.z, position.x) * ${plane ? '0.3183' : '0.47746'}, position.y / 1.6);
      vNormalMapUv = vMapUv; vBarkP = position; vBarkQ = vec2(position.x + position.z, position.y) + fract(instanceMatrix[3].xz * 0.137) * 30.0;
      vLimb = ${limb ? 'smoothstep(0.62, 0.95, length(position.xz) - 0.03 * max(position.y, 0.0))' : '0.0'};`)
      .replace('#include <common>', '#include <common>\nvarying vec2 vBarkQ; varying float vLimb; varying vec3 vBarkP;');
    sh.uniforms.tNoise = { value: noiseTexture() };
    // long plates and dark fissures, weathered grey over the brown; a second
    // reading of the scan at another scale hides its repeat
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vBarkQ; varying float vLimb; varying vec3 vBarkP;' + NOISE)
      .replace('#include <normal_fragment_maps>', THREE.ShaderChunk.normal_fragment_maps.replace(/normalScale/g, '(normalScale * (1.0 - 0.9 * vLimb))'))
      .replace('#include <map_fragment>', `#include <map_fragment>
      { vec3 other = texture2D(map, vMapUv * vec2(1.0, 0.37) + vec2(0.31, 0.17)).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * other, ${plane ? '0.45' : '0.12'});
        ${plane ? '' : '// seen across a road the plates run together; drawn at full strength they looked like a net\n        diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * texture2D(map, vMapUv, 6.0).rgb, 0.48 + 0.27 * smoothstep(5.0, 20.0, length(vViewPosition)));'}
        // the branches: thin scaly bark, without the trunk's plates wrapped round them in rings
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * vec3(0.235, 0.206, 0.182) * (0.6 + 0.8 * pbN(vBarkQ * vec2(14.0, 11.0))), vLimb);
        float g = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        ${lite ? '' : `// within a few metres: the flakes and splits of each plate
        float nearBark = 1.0 - smoothstep(4.0, 15.0, length(vViewPosition));
        if (nearBark > 0.0) { float flake = dot(texture2D(map, vMapUv * vec2(3.0, 2.3) + 0.4).rgb, vec3(0.45, 0.65, 0.12)); diffuseColor.rgb *= mix(1.0, 0.45 + 1.15 * flake, 0.6 * nearBark); }`}
        float plates = pbN(vBarkQ * vec2(9.0, 2.2)), old = pbN(vBarkQ * vec2(1.6, 0.7) + 5.0);
        #ifdef PLANE_BARK
          // plane trees shed: cream, olive and grey patches with crisp edges
          // measured round the trunk; along x+z one side of it showed bars
          vec2 girth = vec2(length(vBarkP.xz) < 1.0 ? atan(vBarkP.z, vBarkP.x) * 0.42 : vBarkP.x - vBarkP.z, vBarkP.y) + vBarkQ - vec2(vBarkP.x + vBarkP.z, vBarkP.y);
          // each flake falls on its own: two patterns that know nothing of each
          // other, so no patch is ever ringed by the next
          float shed = pbN(girth * vec2(7.0, 3.8)) * 0.66 + pbN(girth * vec2(21.0, 13.0)) * 0.34;
          float older = pbN(girth * vec2(9.0, 5.2) + 31.0) * 0.62 + pbN(girth * vec2(25.0, 16.0) + 7.0) * 0.38;
          vec3 skin = mix(vec3(0.60, 0.54, 0.41), vec3(0.46, 0.40, 0.31), smoothstep(0.47, 0.51, older));
          skin = mix(skin, vec3(0.31, 0.30, 0.21), smoothstep(0.545, 0.575, shed));
          skin = mix(skin, vec3(0.40, 0.37, 0.32), 0.55 * smoothstep(0.50, 0.75, pbN(girth * vec2(1.1, 0.6) + 3.0)));
          diffuseColor.rgb = skin * (0.6 + 2.2 * g);
        #else
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.08, 1.0, 0.90) * g, 0.38 + 0.42 * old);
          diffuseColor.rgb *= mix(0.80, 1.14, smoothstep(0.22, 0.6, plates)) * (0.85 + 0.3 * old);
        #endif
      }`);
  };
  m.customProgramCacheKey = () => 'bark' + (plane ? '-plane' : '');
  if (plane) m.defines = { ...m.defines, PLANE_BARK: 1 };
  return m;
}

// grass tuft: tapered blades and a few seed heads, white on transparent
export function tuftTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d');
  let seed = 3; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 42; k++) {
    const bx = 128 + (R() - 0.5) * 150, h = 48 + R() * 185, lean = (R() - 0.5) * 154, w = 1.6 + R() * 2;
    const v = 110 + R() * 140;
    x.fillStyle = `rgb(${v | 0},${v | 0},${(v * 0.92) | 0})`;
    x.beginPath(); x.moveTo(bx - w, 256); x.quadraticCurveTo(bx + lean * 0.3, 256 - h * 0.6, bx + lean, 256 - h); x.quadraticCurveTo(bx + lean * 0.3 + w * 0.5, 256 - h * 0.6, bx + w, 256); x.fill();
    if (R() < 0.15) { x.beginPath(); x.ellipse(bx + lean, 256 - h, 3, 9, lean / 200, 0, 7); x.fill(); }
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
