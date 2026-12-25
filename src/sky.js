import { lite } from './device.js';
import { TEX } from './pbr.js';
// Day/night cycle for the Côte d'Azur in high summer (lat 43.5° N).
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { clamp, lerp, smooth, rng } from './util.js';
import { setSun } from './gi.js';

export const SUN_FULL = 7.2;
const SKY_FILL = 6.0, WHITE = new THREE.Color(0.66, 0.66, 0.64);
const LAT = THREE.MathUtils.degToRad(43.5), DEC = THREE.MathUtils.degToRad(20);

// keyed by sun elevation in degrees
const KEYS = [
  { e: -18, fog: 0x0a0f1e, hemiSky: 0x2a3a66, hemiGround: 0x0c0d12, light: 0x9fb4e0, exp: 1.4, amb: 0.5 },
  { e: -8, fog: 0x2a2a44, hemiSky: 0x40446a, hemiGround: 0x1a1414, light: 0xa4a8d8, exp: 1.15, amb: 0.45 },
  { e: -2, fog: 0x8a6a78, hemiSky: 0x8a7aa0, hemiGround: 0x3a2a24, light: 0xff9a6a, exp: 0.8, amb: 0.6 },
  { e: 3, fog: 0xe2a27a, hemiSky: 0xb3a4b8, hemiGround: 0x5a4030, light: 0xffa060, exp: 0.68, amb: 0.75 },
  { e: 10, fog: 0xe6c6a2, hemiSky: 0xbfc6d6, hemiGround: 0x6a5a40, light: 0xffd2a0, exp: 0.63, amb: 0.9 },
  { e: 25, fog: 0xafcbe8, hemiSky: 0xb6cde6, hemiGround: 0x7a6a4c, light: 0xfff0dc, exp: 0.6, amb: 1 },
  { e: 70, fog: 0xa6c6ea, hemiSky: 0xadc8ea, hemiGround: 0x7d6e50, light: 0xfffaf0, exp: 0.58, amb: 1 },
];
const cA = new THREE.Color(), cB = new THREE.Color(), roadGrey = new THREE.Color(0x8d8a84), ridgeTint = new THREE.Color(0.2, 0.24, 0.12);
function sample(e, key) {
  let i = 0;
  while (i < KEYS.length - 2 && e > KEYS[i + 1].e) i++;
  const a = KEYS[i], b = KEYS[i + 1], t = clamp((e - a.e) / (b.e - a.e), 0, 1);
  if (typeof a[key] === 'number' && key !== 'fog' && key !== 'hemiSky' && key !== 'hemiGround' && key !== 'light') return lerp(a[key], b[key], t);
  return cA.set(a[key]).lerp(cB.set(b[key]), t).clone();
}

export class DaySky {
  constructor(scene, renderer) {
    this.scene = scene; this.renderer = renderer;
    this.time = 9.5; // hours
    this.sky = new Sky();
    this.sky.scale.setScalar(20000);
    const u = this.sky.material.uniforms;
    u.turbidity.value = 4; u.rayleigh.value = 1.2; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.82;
    // Project wind-driven layers onto the sky in world directions so the
    // background and the two reflection paths share the same cloud pattern.
    u.drift = { value: 0 };
    u.overcast = { value: 0 };
    this.sky.material.fragmentShader = this.sky.material.fragmentShader
      .replace('uniform vec3 up;', `uniform vec3 up;
        uniform float drift, overcast;
        float cloudHash(vec2 p) {
          vec3 a = fract(p.xyx * vec3(0.1031, 0.1030, 0.0973));
          a += dot(a, a.yzx + 33.33);
          return fract((a.x + a.y) * a.z);
        }
        float cloudNoise(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f*f*(3.0-2.0*f);
          return mix(mix(cloudHash(i), cloudHash(i+vec2(1,0)), f.x),
            mix(cloudHash(i+vec2(0,1)), cloudHash(i+vec2(1,1)), f.x), f.y);
        }
        float clouds(vec2 p) {
          float a = 0.52, v = 0.0;
          for (int i=0; i<5; i++) {
            v += cloudNoise(p) * a;
            p = mat2(1.61,1.23,-1.23,1.61)*p;
            a *= 0.5;
          }
          return v;
        }`)
      .replace('gl_FragColor = vec4( retColor, 1.0 );', `
        // after dusk the model turns brown: a moonlit sky is a deep, dim blue
        retColor = mix(retColor, mix(vec3(0.020,0.030,0.062),vec3(0.005,0.009,0.026),pow(clamp(direction.y,0.0,1.0),0.5)), 1.0-smoothstep(-0.15,-0.02,vSunDirection.y));
        float day = smoothstep(-0.09,0.18,vSunDirection.y);
        float rise = smoothstep(-0.05,0.36,direction.y);
        vec3 clearSky = mix(vec3(1.23,1.76,2.35),vec3(0.14,0.53,1.34),rise);
        retColor = mix(retColor,clearSky,day*0.87*(1.0-smoothstep(0.74,1.0,cosTheta)));
        vec2 p = direction.xz * 1.45 / max(0.06, direction.y + 0.085) + vec2(drift,0.0);
        float density = clouds(p);
        float relief = density - clouds(p + vSunDirection.xz*0.14);
        retColor = mix(retColor, mix(vec3(0.02,0.028,0.054),vec3(0.59,0.71,0.85),day),overcast*0.85);
        float cloud = smoothstep(0.53-overcast*0.38,0.72-overcast*0.38,density);
        vec3 light = mix(vec3(0.04,0.05,0.09),vec3(3.5,3.45,3.25),day);
        light += vec3(1.5,0.55,0.23)*smoothstep(-0.09,0.0,vSunDirection.y)*(1.0-day);
        vec3 veil = light * (1.31-density*0.75-relief*0.95) * (1.0-0.74*overcast);
        retColor = mix(retColor,veil,cloud*smoothstep(0.0,0.1,direction.y)*0.93);
        gl_FragColor = vec4(retColor,1.0);`);
    // Align the photographic skies to the solar azimuth. Keep the sun disc
    // from the physical sky so it tracks the shadows and the time of day.
    if (TEX.afternoon && TEX.sunset) {
      u.noonMap = {get value(){return TEX.afternoon;}};
      u.duskMap = {get value(){return TEX.sunset;}};
      this.sky.material.fragmentShader = 'uniform sampler2D noonMap, duskMap;\n' +
        this.sky.material.fragmentShader.replace('gl_FragColor = vec4(retColor,1.0);', `
          float azimuth = atan(direction.z,direction.x)-atan(vSunDirection.z,vSunDirection.x);
          float elevation = asin(clamp(direction.y,0.,1.))*.63661977;
          vec2 polar = vec2(.598 + azimuth*.15915494, elevation);
          float daylight = smoothstep(.035,.44,vSunDirection.y);
          vec3 photo = mix(texture2D(duskMap,polar).rgb*1.65,
            (texture2D(noonMap,polar+vec2(.0013,.0011)).rgb+texture2D(noonMap,polar-vec2(.0013,.0011)).rgb)*.975,daylight);
          // The Riviera's own sky, measured on photographs of the Esterel
          // corniche: a clean azure that deepens overhead. The photographed
          // sky only lends its clouds.
          vec3 hue = photo;
          // the photograph stores colour in squares: read it from a wider patch
          if (daylight > 0.0) hue = texture2D(noonMap,polar+vec2(.0044,.0019)).rgb+texture2D(noonMap,polar+vec2(-.0044,-.0019)).rgb
            +texture2D(noonMap,polar+vec2(-.0016,.0068)).rgb+texture2D(noonMap,polar+vec2(.0016,-.0068)).rgb${lite ? '' : `
            +texture2D(noonMap,polar+vec2(.0028,-.0034)).rgb+texture2D(noonMap,polar+vec2(-.0028,.0034)).rgb+texture2D(noonMap,polar+vec2(-.0052,.0040)).rgb+texture2D(noonMap,polar+vec2(.0052,-.0040)).rgb`};
          float whiteness = smoothstep(.80,1.0,hue.r/max(hue.b,1e-3));
          float up1 = clamp(direction.y,0.,1.);
          vec3 azure = mix(vec3(.13,.55,1.66),vec3(.11,.42,1.32),pow(up1,.42));
          azure = mix(vec3(.46,.88,1.60),azure*.90,smoothstep(0.,.038,up1));
          azure += vec3(.42,.42,.38)*pow(max(cosTheta,0.),22.);
          photo = mix(photo,mix(azure,vec3(1.03,1.,.97)*dot(photo,vec3(.3,.5,.2))*1.6,whiteness*.7*smoothstep(.02,.22,up1)),daylight);
          float halo = pow(max(cosTheta,0.),90.);
          photo += vec3(1.,.77,.44)*halo*(.65+3.*sundisk);
          float altitude = smoothstep(-.11,.04,vSunDirection.y);
          vec3 radiance = mix(retColor,photo,altitude*(1.-overcast)*.92);
          radiance += vec3(1.,.83,.52)*sundisk*10.*altitude*(1.-overcast);
          gl_FragColor=vec4(radiance,1.);`);
    }
    scene.add(this.sky);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -55; sc.right = sc.top = 55; sc.near = 1; sc.far = 600;
    this.sun.shadow.bias = -0.00012; this.sun.shadow.normalBias = 0.018;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xb6cde6, 0x7a6a4c, 1);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0xc6d2dc, 0.00032);

    // stars
    const r = rng(42), N = 2600, pos = [], col = [];
    for (let i = 0; i < N; i++) {
      const u1 = r() * 2 - 1, th = r() * Math.PI * 2, s = Math.sqrt(1 - u1 * u1);
      const y = Math.abs(u1) * 0.98 + 0.02;
      pos.push(Math.cos(th) * s * 15000, y * 15000, Math.sin(th) * s * 15000);
      const t = r(); const c = new THREE.Color().setHSL(0.6 - t * 0.5, 0.4, 0.86).multiplyScalar(0.07 + 0.93 * r() ** 6); // many faint, a few bright
      col.push(c.r, c.g, c.b);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    sg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    this.starMat = new THREE.PointsMaterial({ size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, fog: false });
    this.starMat.onBeforeCompile = (sh) => { sh.vertexShader = sh.vertexShader.replace('gl_PointSize = size;', 'gl_PointSize = size * (0.75 + 0.9 * color.g);'); };
    this.stars = new THREE.Points(sg, this.starMat);
    this.stars.frustumCulled = false;
    scene.add(this.stars);
    // moon
    // full, with the seas where they are seen from the north, and Tycho's rays
    const mc = document.createElement('canvas'); mc.width = mc.height = 256;
    const x = mc.getContext('2d'), R = 60, blot = (cx, cy, r, c, a) => { const g = x.createRadialGradient(128 + cx * R, 128 + cy * R, 0, 128 + cx * R, 128 + cy * R, r * R); g.addColorStop(0, `rgba(${c},${a})`); g.addColorStop(0.62, `rgba(${c},${a * 0.8})`); g.addColorStop(1, `rgba(${c},0)`); x.fillStyle = g; x.fillRect(0, 0, 256, 256); };
    x.save(); x.beginPath(); x.arc(128, 128, R, 0, 7); x.clip();
    x.fillStyle = '#d9d5c8'; x.fillRect(0, 0, 256, 256);
    for (const [a, b, r] of [[-0.62, -0.12, 0.42], [-0.5, 0.18, 0.3], [-0.3, -0.5, 0.36], [0.2, -0.42, 0.24], [0.38, -0.14, 0.28], [0.62, 0.08, 0.2], [0.5, 0.28, 0.17], [0.78, -0.3, 0.13], [-0.22, 0.38, 0.26], [-0.52, 0.42, 0.16], [0.02, -0.82, 0.16]]) blot(a, b, r, '116,116,116', 0.42);
    blot(-0.12, 0.7, 0.2, '250,248,240', 0.75); blot(-0.33, -0.16, 0.1, '240,238,230', 0.6);
    { // ragged shores and a mottled ground: many small spots, dark near the seas, pale elsewhere
      const h = (n) => { const v = Math.sin(n * 127.1) * 43758.5453; return v - Math.floor(v); };
      for (let i = 0; i < 260; i++) { const a = h(i) * 6.283, d = Math.sqrt(h(i + 500)), u = Math.cos(a) * d, v = Math.sin(a) * d;
        const sea = Math.min(Math.hypot(u + 0.5, v + 0.05) - 0.42, Math.hypot(u - 0.4, v + 0.15) - 0.34, Math.hypot(u + 0.25, v + 0.45) - 0.3);
        blot(u, v, 0.05 + 0.09 * h(i + 900), sea < 0.06 ? '112,112,113' : v > 0.3 ? '238,235,226' : '205,201,190', sea < 0.06 ? 0.26 : 0.22); } }
    x.restore();
    { // a breath of glow in the air around it
      x.globalCompositeOperation = 'destination-over'; const g = x.createRadialGradient(128, 128, R * 0.9, 128, 128, 126);
      g.addColorStop(0, 'rgba(205,215,245,0.10)'); g.addColorStop(0.3, 'rgba(200,210,245,0.03)'); g.addColorStop(1, 'rgba(200,210,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 256, 256); }
    this.moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(mc), transparent: true, depthWrite: false, fog: false, opacity: 0 }));
    this.moon.scale.setScalar(480); this.moon.material.map.colorSpace = THREE.SRGBColorSpace;
    scene.add(this.moon);

    // environment for reflections
    this.envScene = new THREE.Scene();
    this.envSky = new Sky(); this.envSky.scale.setScalar(1000);
    this.envSky.material = this.sky.material;
    this.envScene.add(this.envSky);
    this.envGround = new THREE.Mesh(new THREE.SphereGeometry(250, 16, 8, 0, Math.PI * 2, Math.PI / 2 + 0.02, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x40382c, side: THREE.BackSide }));
    this.envScene.add(this.envGround);
    // a ragged line of trees and hills on the horizon: without it lacquer and
    // chrome mirror a clean gradient and look like plastic
    const ridge = new THREE.CylinderGeometry(240, 240, 40, 128, 1, true), rp = ridge.attributes.position;
    for (let i = 0; i < rp.count; i++) if (rp.getY(i) > 0) { const a = Math.atan2(rp.getZ(i), rp.getX(i)); rp.setY(i, 14 + 7 * Math.sin(a * 3 + 1) + 5 * Math.sin(a * 11) + 5 * Math.sin(a * 29 + 2) * Math.sin(a * 5)); }
    this.envRidge = new THREE.Mesh(ridge, new THREE.MeshBasicMaterial({ side: THREE.BackSide }));
    this.envScene.add(this.envRidge);
    this.envNight = new THREE.Mesh(new THREE.SphereGeometry(300, 16, 8), new THREE.MeshBasicMaterial({ color: 0x060a16, side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false }));
    this.envScene.add(this.envNight);
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.envTimer = 99;
    this.lastEnvTime = -1;
    this.sunDir = new THREE.Vector3();
    this.env = { lightDir: new THREE.Vector3(), lightCol: new THREE.Color(), skyCol: new THREE.Color(), fogCol: new THREE.Color(), fogDensity: 0.00032, night: 0, ambient: 1 };
  }

  sunDirAt(t) {
    const H = ((t - 13.5) / 24) * Math.PI * 2;
    const sinE = Math.sin(LAT) * Math.sin(DEC) + Math.cos(LAT) * Math.cos(DEC) * Math.cos(H);
    const e = Math.asin(sinE);
    const cosA = (Math.sin(DEC) - Math.sin(e) * Math.sin(LAT)) / (Math.cos(e) * Math.cos(LAT));
    let A = Math.acos(clamp(cosA, -1, 1)); // from north
    if (H > 0) A = Math.PI * 2 - A;
    return new THREE.Vector3(Math.cos(e) * Math.sin(A), sinE, -Math.cos(e) * Math.cos(A));
  }

  update(dt, focus, rain = false) {
    const d = this.sunDirAt(this.time);
    this.sunDir.copy(d);
    const elev = THREE.MathUtils.radToDeg(Math.asin(d.y));
    const u = this.sky.material.uniforms;
    u.drift.value += dt * 0.012;
    if (u.overcast.value !== Number(rain)) this.lastEnvTime = -1;
    u.overcast.value = Number(rain);
    u.sunPosition.value.copy(d);
    u.rayleigh.value = lerp(3.2, 2.6, smooth(-2, 20, elev));
    u.turbidity.value = lerp(7, 1.8, smooth(0, 25, elev));
    u.mieCoefficient.value = lerp(0.006, 0.0022, smooth(0, 25, elev));
    const night = 1 - smooth(-9, -1, elev);
    this.night = night;

    // the moon: full, opposite the sun with a tilt
    const md = d.clone().multiplyScalar(-1); md.y = Math.abs(md.y) * 0.8 + 0.12; md.x += 0.3; md.normalize();
    this.moon.position.copy(focus).addScaledVector(md, 14000);
    this.moon.material.opacity = night * (rain ? 0.14 : 1);
    this.stars.position.copy(focus);
    this.starMat.opacity = night * (rain ? 0.04 : 0.74);
    this.stars.rotation.y = this.time * 0.02;

    const sunUp = smooth(-4, 2, elev);
    const ld = sunUp > 0.02 ? d : md;
    this.sun.position.copy(focus).addScaledVector(ld, 300);
    this.sun.target.position.copy(focus);
    const lc = sample(elev, 'light');
    if (sunUp > 0.02) { this.sun.color.copy(lc); // In clear air the sun gives about five times the light of the whole sky.
      this.sun.intensity = SUN_FULL * sunUp * lerp(0.55, 1, smooth(0, 20, elev)); }
    else { this.sun.color.set(0x9fb4e0); this.sun.intensity = 1.5 * night; }
    if (rain) this.sun.intensity *= 0.12; // under cloud nearly all light comes from the whole sky
    // Shade is lit by the whole sky, its pale horizon and the sunlit land around,
    // not by the blue overhead alone. On six photographs of roads half in shade
    // it keeps a sixth of the sunlight, 0.84 of its red and 1.17 of its blue.
    const skyBlue = sample(elev, 'hemiSky').clone();
    this.hemi.color.copy(skyBlue).lerp(WHITE, 0.7 * smooth(0, 20, elev));
    this.hemi.groundColor.copy(sample(elev, 'hemiGround'));
    const amb = sample(elev, 'amb');
    // Open shade on a clear day keeps 10 to 20 % of the sunlit brightness,
    // measured on shaded roads in street photographs of the Esterel.
    this.hemi.intensity = (0.5 + 0.3 * smooth(4, 25, elev)) * amb * lerp(1, rain ? 4.2 : SKY_FILL, smooth(-6, 4, elev));
    const fog = sample(elev, 'fog');
    this.scene.fog.density = rain ? 0.0032 : lerp(0.00135, 0.00095, smooth(0, 20, elev));
    this.scene.fog.color.copy(fog);
    this.renderer.toneMappingExposure = lerp(this.renderer.toneMappingExposure,
      sample(elev, 'exp') * (rain ? 1.08 : lerp(1, 0.89, smooth(-6, 4, elev))), dt ? 1-Math.exp(-dt*3) : 1);

    const e = this.env;
    e.lightDir.copy(ld); e.lightCol.copy(this.sun.color).multiplyScalar(this.sun.intensity / (sunUp > 0.02 ? 5.6 : 3));
    e.skyCol.copy(skyBlue).multiplyScalar(lerp(0.25, 1, 1 - night));
    e.fogCol.copy(fog); e.fogDensity = this.scene.fog.density; e.night = night; e.ambient = lerp(0.35, 1, 1 - night);
    e.elev = elev;

    // refresh the reflection environment every so often
    this.envTimer += dt;
    const jump = Math.abs(this.time - this.lastEnvTime) > 0.25;
    setSun(ld, this.sun.color, this.sun.intensity);
    this.scene.environmentIntensity = lerp(lerp(0.95, 0.45, smooth(2, 26, elev)), 0.55, night);
    if ((this.envTimer > 1.2 && Math.abs(this.time - this.lastEnvTime) > 0.02) || jump) {
      this.envTimer = 0; this.lastEnvTime = this.time;
      // what chrome sees below the horizon is mostly sunlit road, a warm grey
      this.envGround.material.color.copy(this.hemi.groundColor).lerp(roadGrey, 0.7 * sunUp).multiplyScalar(1.3);
      this.envRidge.material.color.copy(this.envGround.material.color).multiply(ridgeTint);
      this.envNight.material.opacity = night * 0.97;
      const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 2000);
      if (this.envRT) this.envRT.dispose();
      this.envRT = rt;
      this.scene.environment = rt.texture;
      this.scene.environmentIntensity = lerp(lerp(0.95, 0.45, smooth(2, 26, elev)), 0.55, night);
    }
  }
}
