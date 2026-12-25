import * as THREE from 'three';
import { clamp, smooth } from './util.js';
import { DIM } from './car.js';

// World-space spray, gravel dust and smoke leave the rear contact patches
// and disperse independently of the vehicle. All particles share one draw.
export class TyreEffects {
  constructor(scene) {
    this.pool = Array.from({ length: 180 }, () => ({
      pos: new THREE.Vector3(), velocity: new THREE.Vector3(), life: 0,
    }));
    this.cursor = 0;
    this.credit = 0;
    const g = new THREE.BufferGeometry();
    for (const [name, n] of [['position',3], ['tint',3], ['size',1], ['opacity',1], ['kind',1]]) {
      g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * this.pool.length), n).setUsage(THREE.DynamicDrawUsage));
    }
    const mat = new THREE.ShaderMaterial({
      depthWrite: false, transparent: true,
      uniforms: { height: { value: 1 } },
      vertexShader: `
        attribute vec3 tint;
        attribute float size, opacity, kind;
        uniform float height;
        varying vec4 colour; varying vec2 own;
        void main() {
          own = vec2(kind, size);
          vec4 eye = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * eye;
          gl_PointSize = clamp(height * size * projectionMatrix[1][1] / max(0.5,-eye.z), 1.0, 140.0);
          colour = vec4(tint,opacity);
        }`,
      fragmentShader: `
        varying vec4 colour; varying vec2 own;
        float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
        float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 xy = gl_PointCoord * 2.0 - 1.0;
          // every puff is turned its own way and torn by its own eddies, more so
          // as it spreads; its upper side catches the light
          float a = own.x * 6.2832, c = cos(a), s = sin(a); vec2 q = mat2(c, s, -s, c) * xy + own.x * 40.0;
          float eddy = n(q * 1.7) * 0.55 + n(q * 3.9 + 7.0) * 0.30 + n(q * 8.3 + 3.0) * 0.15;
          float body = smoothstep(0.0, 0.75, 1.0 - dot(xy, xy) - 1.25 * (1.0 - eddy) * smoothstep(0.1, 0.6, own.y) + 0.35);
          body *= pow(max(0.0, 1.0 - dot(xy, xy)), mix(1.8, 0.8, smoothstep(0.1, 0.7, own.y)));
          gl_FragColor = vec4(colour.rgb * (0.80 + 0.34 * eddy - 0.13 * xy.y), colour.a * body);
          #include <colorspace_fragment>
        }`,
    });
    this.cloud = new THREE.Points(g, mat);
    this.cloud.frustumCulled = false;
    this.cloud.visible = false;
    scene.add(this.cloud);
  }

  update(dt, v, wet, night, height) {
    const speed = Math.abs(v.vx);
    const dust = v.offroad > 0.45 && !wet;
    const slide = v.hand || v.slip > 0.16;
    const strength = smooth(4, 26, speed) * (wet || dust ? 1 : slide ? 0.64 : 0);
    const steam = v.damage?.engine >= 0.85;
    this.credit += (steam ? 19 : strength*144)*dt;
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    while (this.credit >= 1) {
      this.credit--;
      const p = this.pool[this.cursor++ % this.pool.length];
      const side = (this.cursor % 2 ? 1 : -1);
      const x = DIM.trackR * side, z = DIM.axleR - Math.random() * dt * v.vx;
      p.pos.set(v.x + x*c + z*s, v.y + 0.07 + z*v.pitch, v.z - x*s + z*c);
      const spread = side * Math.random() * 1.6;
      const back = v.vx * (Math.random() - 0.62) * 0.24;
      p.velocity.set(c*spread + s*back, 0.6 + Math.random() * 1.9, -s*spread + c*back);
      p.life = p.duration = (wet ? 0.44 : 0.82) * (0.6 + Math.random()*0.7);
      p.steam = steam; p.kind = Math.random();
      if (steam) {
        p.pos.set(v.x+s*1.28+0.28*c,v.y+0.81,v.z+c*1.28-0.28*s);
        p.velocity.set(spread*0.12+0.28,0.7+Math.random()*0.54,0.24);
        p.life = p.duration = 1.5 + Math.random()*0.85;
      }
      p.dust = dust && !steam;
      p.wet = wet && !steam;
    }
    const g = this.cloud.geometry, attr = g.attributes;
    let count = 0;
    const light = 1 - night * 0.91;
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const t = clamp(1 - p.life/p.duration, 0, 1);
      if (p.wet) p.velocity.y -= 6 * dt;
      p.pos.addScaledVector(p.velocity,dt);
      attr.position.setXYZ(count,p.pos.x,p.pos.y,p.pos.z);
      attr.tint.setXYZ(count,light * (p.dust ? 0.76 : 0.89), light * (p.dust ? 0.54 : 0.96), light * (p.dust ? 0.31 : 1));
      attr.kind.setX(count,p.kind);
      attr.size.setX(count,0.09 + t * (p.wet ? 0.67 : 1.12));
      attr.opacity.setX(count, (1 - t) * (p.steam ? 0.135 : p.wet ? 0.19 : 0.24));
      count++;
    }
    g.setDrawRange(0,count);
    this.cloud.visible = count > 0;
    if (count) {
      this.cloud.material.uniforms.height.value = height;
      for (const a of Object.values(attr)) a.needsUpdate = true;
    }
  }
}
