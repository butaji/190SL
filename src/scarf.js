import * as THREE from 'three';

// Car axes are +X left, +Z forward. Wind is the velocity of the air in world XZ.
// The two tails share one mesh (one draw call); each tail is a 7 x 25 grid.
const W = 7, H = 25, N = W * H;
export class Scarf {
  constructor(parent, material) {
    this.air = new THREE.Vector2();
    this.phase = 0;
    this.scratch=Array.from({length:5},()=>new THREE.Vector3());
    this.knot = new THREE.Mesh(new THREE.SphereGeometry(0.041, 16, 10), material);
    this.knot.scale.set(1.18, 0.85, 1);
    this.knot.position.set(0.33, 1.07, -0.60);   // back of the passenger head (tools/people.py)
    parent.add(this.knot);
    const pos = new Float32Array(2 * N * 3), uv = new Float32Array(2 * N * 2), index = [];
    this.tails = [{ base: 0, side: -1 }, { base: N, side: 1 }];
    for (const { base } of this.tails) {
      for (let row = 0; row < H; row++) for (let j = 0; j < W; j++) {
        const v = base + row * W + j;
        uv[2 * v] = j / (W - 1); uv[2 * v + 1] = row / (H - 1);
      }
      for (let row = 0; row < H - 1; row++) for (let j = 0; j < W - 1; j++) {
        const a = base + row * W + j, c = a + W;
        index.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(index);
    this.geo = geo;
    const mesh = new THREE.Mesh(geo, material);
    mesh.position.copy(this.knot.position);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    this.update(0, {}, 0);
  }

  update(dt, { wind, yaw = 0, speed = 0, lateral = 0 }, open) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const x = wind?.x || 0, z = wind?.y || 0;
    const lag = 1 - Math.exp(-dt * 6);
    this.air.x += (x * c - z * s - lateral - this.air.x) * lag;
    this.air.y += (x * s + z * c - speed - this.air.y) * lag;
    const flow = this.air.length() * open;
    const lift = 1 - Math.exp(-flow * 0.14);
    this.phase = (this.phase + dt * (2.5 + Math.min(21, flow * 0.72))) % (Math.PI * 200);
    // Integrate unit tangents so flutter never stretches the fabric.
    const [tangent,across,normal,center,point]=this.scratch;
    const pos = this.geo.attributes.position;
    for (const { base, side } of this.tails) {
      const step = (0.14 + (0.51 + side * 0.095) * open * (0.18 + 0.82 * lift)) / 24;
      center.set(side * 0.014, 0, 0);
      for (let row = 0; row <= 24; row++) {
        const t = row / 24, wave = this.phase - 10 * t + side * 0.8;
        // In a tailwind the head deflects air around the knot.
        const bend = this.air.x / (flow + 3) * open;
        tangent.set(side * (0.18 + 0.22 * (1 - lift)) + bend + lift * t * 0.23 * Math.sin(wave),
          -0.92 + 1.21 * lift + lift * (0.16 + 0.37 * t) * Math.sin(wave + 1.1),
          -0.25 + Math.min(0, this.air.y) * open / (flow + 2));
        if (center.y < -0.105) tangent.y = Math.max(0, tangent.y);
        tangent.normalize();
        if (row) center.addScaledVector(tangent, step);
        across.set(-tangent.z, 0, tangent.x).normalize();
        across.applyAxisAngle(tangent, side * 0.48 + lift * t * 0.87 * Math.sin(wave * 0.7));
        normal.crossVectors(tangent, across);
        for (let j = 0; j <= 6; j++) {
          const u = j / 3 - 1;
          const width = 0.017 + 0.047 * Math.sin(t * 2.4);
          point.copy(center).addScaledVector(across, width * u)
            .addScaledVector(normal, 0.007 * Math.sin(u * 5 + wave * 0.5 * open))
            .addScaledVector(tangent, -0.04 * Math.abs(u) * t ** 16);
          pos.setXYZ(base + row * W + j, point.x, point.y, point.z);
        }
      }
    }
    pos.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}
