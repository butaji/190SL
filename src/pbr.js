import { sway } from './weather.js';
// Photographic surface detail. The textures in tex/ are CC0 scans from
// Poly Haven, normalised so their mean is 1 (stored as mid grey): the
// scene's own colours stay in charge of the overall palette and the scans
// add the grain, cracks, tiles and stones on top.
import * as THREE from 'three';

export const TEX = {};
const NAMES = ['grass', 'dry', 'rock', 'sand', 'asphalt', 'plaster', 'roof', 'stone', 'bark'];

function flat(rgb) {
  const t = new THREE.DataTexture(new Uint8Array([...rgb, 255]), 1, 1);
  t.needsUpdate = true; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export async function loadTextures(renderer) {
  const loader = new THREE.TextureLoader();
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const jobs = [];
  for (const name of ['afternoon','sunset','needles','coast_diff','coast_nor_gl']) {
    jobs.push(loader.loadAsync('tex/hd/'+name+(name==='needles'?'.png':'.jpg')).then(t=>{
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
  for (const n of NAMES) for (const s of ['', '_n']) {
    const file = n+s+'.jpg';
    const job = loader.loadAsync('tex/'+file);
    jobs.push(job.then((t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso;
      if (!s) t.colorSpace = THREE.SRGBColorSpace;
      TEX[n + s] = t;
    }, () => { TEX[n + s] = s ? flat([128, 128, 255]) : flat([188, 188, 188]); }));
  }
  await Promise.all(jobs);
  TEX.rough = flat([235,235,235]);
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
    scene.traverse(o=>{
      if(!o.material || seen.has(o.material)) return;
      seen.add(o.material);
      for(const mat of [o.material].flat()) {
        if(mat.map===old) mat.map=t;
        if(mat.normalMap===old) mat.normalMap=t;
      }
    });
    old.dispose();
  };
  async function read(file) {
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
        t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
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
    wanted=maps.filter(([k],i)=>hd && tier>0 && (tier>1 || i<3 || (compressed && !k.endsWith('_n')))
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

const NOISE = `
  float pbH(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float pbN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(pbH(i), pbH(i+vec2(1,0)), f.x), mix(pbH(i+vec2(0,1)), pbH(i+vec2(1,1)), f.x), f.y); }`;

// Multiplies an existing material by a world-space (top-down) photo map;
// used for the asphalt grain on the road.
export function addWorldDetail(mat, name, scale, strength = 1, normal = 1) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { dRough: sampler('rough') });
    sh.uniforms.dMap = sampler(name); sh.uniforms.dNor = sampler(name+'_n');
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vDW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvDW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vDW; uniform sampler2D dMap, dNor, dRough;
      ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
      vec2 duv = vDW.xz / ${scale.toFixed(2)};
      diffuseColor.rgb *= mix(vec3(1.0), texture2D(dMap, duv).rgb * 2.0, ${strength.toFixed(2)});
      float wearPattern = pbN(vDW.xz*.18) * .62 + pbN(vDW.xz*1.8)*.38;

      float shoulder = smoothstep(.385,.43,abs(vMapUv.x-.5)+.035*(pbN(vDW.xz*4.)-.5));
      diffuseColor.rgb *= (.76+.46*wearPattern);
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.33,.25,.145)*(.55+wearPattern),shoulder*.45);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { vec3 tn = (texture2D(dNor, duv).xyz * 2.0 - 1.0);
        vec3 wn = normalize(vec3(tn.x * ${normal.toFixed(2)}, 1.0, -tn.y * ${normal.toFixed(2)}));
        normal = normalize(normal + (viewMatrix * vec4(wn - vec3(0,1,0), 0.0)).xyz); }`);
  };
  mat.customProgramCacheKey = () => 'wd-' + name;
  return mat;
}

// Terrain: four scanned ground layers blended by a per-vertex weight
// (dry earth, rock, sand; grass is what is left), each sampled at two
// rotated scales so the tiling never lines up.
export function terrainMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, map: TEX.grass, roughness: 0.95 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      tDry: sampler('dry'), tRock: sampler('rock'), tSand: sampler('sand'),
      nGrass: sampler('grass_n'), nDry: sampler('dry_n'), nRock: sampler('rock_n'), nSand: sampler('sand_n'),
    });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 splat;\nvarying vec3 vSplat;\nvarying vec3 vTW;\nvarying vec3 vTN;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSplat = splat; vTW = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vSplat; varying vec3 vTW; varying vec3 vTN;
      uniform sampler2D tDry, tRock, tSand, nGrass, nDry, nRock, nSand;
      ${NOISE}
      const mat2 ROT = mat2(0.8, 0.6, -0.6, 0.8);
      vec3 two(sampler2D t, vec2 a, vec2 b, float k){ return mix(texture2D(t, a).rgb, texture2D(t, b).rgb, k); }`)
      .replace('#include <map_fragment>', `
      vec2 ua = vTW.xz / 3.2, ub = ROT * vTW.xz / 11.0;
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
      if (ws > 0.01) { alb += ws * two(tSand, ua, ub, mixk); tn += ws * (texture2D(nSand, ua).xyz * 2.0 - 1.0); }
      float fade = smoothstep(150.0, 900.0, length(vTW - cameraPosition));
      vec3 det = max(mix(vec3(1.0), alb * 2.0, 1.45), vec3(0.15));
      // patchy macro variation so big slopes are not one flat colour
      float mac = pbN(vTW.xz / 23.0) * 0.6 + pbN(vTW.xz / 7.0) * 0.4;
      diffuseColor.rgb *= mix(det, vec3(1.0), fade * 0.6) * (0.59 + 0.76 * mac);
      diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.85);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      { float k = 1.0 - fade;
        vec3 up = normalize(vTN);
        vec3 T = normalize(cross(vec3(0.0, 0.0, 1.0), up)), B = cross(up, T);
        vec3 wn = normalize(up + (T * tn.x - B * tn.y) * 0.9 * k);
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz); }`);
  };
  m.customProgramCacheKey = () => 'terrain-splat';
  return m;
}

// Leaf atlas: 2x2 cells drawn once on a canvas: stone-pine needle tufts,
// plane-tree leaves, olive leaves, cypress scale sprays. Grey values only;
// the tree's vertex colour supplies the green.
let _atlas;
export function leafAtlas() {
  if (_atlas) return _atlas;
  const S = 1024, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d');
  x.scale(2,2);
  let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const grey = (v, a = 1) => `rgba(${v | 0},${v | 0},${(v * 0.97) | 0},${a})`;
  const cell = (ci, fn) => { x.save(); x.translate((ci % 2) * 256, ((ci / 2) | 0) * 256); x.beginPath(); x.rect(0, 0, 256, 256); x.clip(); fn(); x.restore(); };
  const inDisc = (r) => { for (;;) { const a = R() * 2 - 1, b = R() * 2 - 1; if (a * a + b * b < 1) return [128 + a * r, 128 + b * r]; } };
  // 0: stone pine: needle tufts
  cell(0, () => {
    if (TEX.needles) {
      // The scan includes black padding inside its coarse cutout. Use
      // luminance for fine needle coverage before compositing the sprays.
      const image = TEX.needles.image;
      const twig = document.createElement('canvas');
      twig.width = image.width;
      twig.height = image.height;
      const ctx = twig.getContext('2d');
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, twig.width, twig.height);
      const data = pixels.data;
      for (let i = 0; i < data.length; i += 4) {
        data[i + 3] *= Math.min(1, data[i] / 80);
        data[i] = data[i + 1] = data[i + 2] = 120 + data[i] * .5;
      }
      ctx.putImageData(pixels, 0, 0);
      for (let t=0; t<48; t++) {
        const a = t * 2.4, d = Math.sqrt(R())*82;
        x.save();
        x.translate(128+Math.sin(a)*d,128+Math.cos(a)*d);
        x.rotate(Math.PI-a+R()*.75);
        x.drawImage(twig,-19,-53,38,74);
        x.restore();
      }
      return;
    }
    for (let t = 0; t < 34; t++) {
      const [cx, cy] = inDisc(92), v = 120 + R() * 110;
      for (let k = 0; k < 34; k++) {
        const a = R() * Math.PI * 2, l = 14 + R() * 20;
        x.strokeStyle = grey(v * (0.75 + R() * 0.4)); x.lineWidth = 1.3 + R();
        x.beginPath(); x.moveTo(cx, cy); x.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l * 0.8); x.stroke();
      }
    }
  });
  const leaf = (cx, cy, a, l, w, v) => {
    x.save(); x.translate(cx, cy); x.rotate(a);
    x.fillStyle = grey(v); x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(w, l * 0.45, 0, l); x.quadraticCurveTo(-w, l * 0.45, 0, 0); x.fill();
    x.strokeStyle = grey(v * 0.7, 0.8); x.lineWidth = 0.8; x.beginPath(); x.moveTo(0, 0); x.lineTo(0, l * 0.9); x.stroke();
    x.restore();
  };
  // 1: plane tree: broad lobed leaves
  cell(1, () => {
    for (let k = 0; k < 70; k++) {
      const [cx, cy] = inDisc(96), a = R() * Math.PI * 2, v = 110 + R() * 130;
      for (const d of [-0.7, 0, 0.7]) leaf(cx, cy, a + d, d ? 24 : 32, 13, v);
    }
  });
  // 2: olive: narrow silvery leaves on twigs
  cell(2, () => {
    for (let t = 0; t < 26; t++) {
      let [px, py] = inDisc(80); const a0 = R() * Math.PI * 2;
      x.strokeStyle = grey(70); x.lineWidth = 1.4;
      for (let k = 0; k < 9; k++) {
        const nx = px + Math.cos(a0 + Math.sin(k) * 0.3) * 6, ny = py + Math.sin(a0 + Math.sin(k) * 0.3) * 6;
        x.beginPath(); x.moveTo(px, py); x.lineTo(nx, ny); x.stroke();
        for (const s of [-1, 1]) leaf(nx, ny, a0 + s * 0.9 - Math.PI / 2, 20 + R() * 8, 3.5, 150 + R() * 90);
        px = nx; py = ny;
      }
    }
  });
  // 3: cypress / garrigue: dense scale sprays
  cell(3, () => {
    // Preserve gaps between sprays even in the mipmapped silhouettes.
    for (let k = 0; k < 42; k++) {
      const a = R()*Math.PI*2, len = 56+R()*66;
      const cx = 128+Math.cos(a)*len*0.44, cy = 128+Math.sin(a)*len*0.44;
      for (let j = 0; j < 21; j++) {
        const d = j*len*0.026, v = 120+R()*115;
        leaf(cx+Math.cos(a)*d,cy+Math.sin(a)*d,a-Math.PI/2+(j%2 ? 0.68 : -0.68),12+R()*12,6+R()*7,v);
      }
    }
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  _atlas = t;
  return t;
}

// leaf-card material: alpha-tested, both sides lit with the card's
// outward (canopy-radial) normal so the crown shades like a soft volume
let _leaf, _bark;

export function leafMaterial() {
  if (_leaf) return _leaf;
  const m = _leaf = new THREE.MeshStandardMaterial({ vertexColors: true, map: leafAtlas(), alphaTest: 0.31, side: THREE.DoubleSide, roughness: 0.8 });
  m.color.setScalar(2.2);
  m.onBeforeCompile = (sh) => {
    sway(sh, 0.003);
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
      normal = normalize(vNormal);
      // Preserve the green transmitted light on the shaded side of a spray.
      diffuseColor.rgb = max(diffuseColor.rgb, vColor.rgb*.5);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      // light through the leaves
      reflectedLight.indirectDiffuse += diffuseColor.rgb * 0.29 * irradiance;`);
  };
  m.customProgramCacheKey = () => 'leaf-cards';
  return m;
}

// bark: cylindrical projection around the trunk's own axis
export function barkMaterial() {
  if (_bark) return _bark;
  const m = _bark = new THREE.MeshStandardMaterial({ vertexColors: true, map: TEX.bark, normalMap: TEX.bark_n, roughness: 0.95 });
  m.color.setScalar(2);
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
      vMapUv = vec2(atan(position.z, position.x) * 0.48, position.y / 1.4);
      vNormalMapUv = vMapUv;`);
  };
  m.customProgramCacheKey = () => 'bark';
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
