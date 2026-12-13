import * as THREE from 'three';

// Car axes are +X left, +Z forward. Wind is the velocity of the air in world XZ.
export class Scarf {
  constructor(parent, material) {
    this.air = new THREE.Vector2();
    this.phase = 0;
    this.knot = new THREE.Mesh(new THREE.SphereGeometry(0.041, 16, 10), material);
    this.knot.scale.set(1.18, 0.85, 1);
    this.knot.position.set(0.33, 1.165, -0.698);
    parent.add(this.knot);
    this.tails = [-1, 1].map(side => {
      const geo = new THREE.PlaneGeometry(1, 1, 6, 24);
      geo.attributes.position.setUsage(THREE.DynamicDrawUsage);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.copy(this.knot.position);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return { geo, side };
    });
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
    const tangent = new THREE.Vector3(), across = new THREE.Vector3(), normal = new THREE.Vector3();
    const center = new THREE.Vector3(), point = new THREE.Vector3();
    for (const { geo, side } of this.tails) {
      const pos = geo.attributes.position;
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
          pos.setXYZ(row * 7 + j, point.x, point.y, point.z);
        }
      }
      pos.needsUpdate = true;
      geo.computeVertexNormals();
    }
  }
}
