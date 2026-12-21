import { wind, drift } from './weather.js';
import * as THREE from 'three';
import { rng } from './util.js';

// Wrap the shower around the camera, keeping individual streaks in world space.
export class Rain {
  constructor(scene) {
    const rand = rng(1957), coords = [];
    for (let i = 0; i < 2700; i++) {
      const x = rand()*32, y = rand()*12, z = rand()*32;
      coords.push(x, y, z, x, y, z);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(coords,3));
    this.time = { value: 0 };
    const mat = new THREE.LineBasicMaterial({ color: 0xc1daeb, transparent: true, depthWrite: false });
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, {wind, drift, elapsed: this.time});
      sh.vertexShader = 'uniform vec2 wind,drift; uniform float elapsed;\n' + sh.vertexShader.replace('#include <begin_vertex>', `
        vec3 size = vec3(32.0,12.0,32.0);
        vec3 delta = vec3(drift.x,-10.5*elapsed,drift.y)-modelMatrix[3].xyz;
        vec3 transformed = mod(position+delta,size)-size*0.5;
        // Keep streaks outside the cabin.
        if (abs(transformed.x)<0.85 && abs(transformed.z)<0.85 && transformed.y<1.35) transformed.y -= 2.0;
        if (gl_VertexID % 2 == 1) transformed += vec3(wind.x*.014,-0.12-position.y*0.008,wind.y*.014);`);
    };
    this.lines = new THREE.LineSegments(g, mat);
    this.lines.layers.set(1);
    this.lines.frustumCulled = false;
    this.lines.visible = false;
    scene.add(this.lines);
  }

  update(dt, focus, active, night, detail=1) {
    this.lines.visible = active;
    if (!active) return;
    this.lines.geometry.setDrawRange(0,2*Math.min(2700,Math.floor(detail*2600)));
    this.time.value += dt;
    this.lines.position.copy(focus);
    this.lines.material.opacity = 0.24 - night * 0.16;
  }
}
