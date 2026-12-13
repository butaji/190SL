import * as THREE from 'three';

// Copy the deformed assembly at its actual world pose before hiding the
// mounted original. Geometry stays shared and is restored only on repair.
export class Debris {
  constructor(scene, world) {
    this.scene = scene;
    this.world = world;
    this.pieces = [];
    this.box = new THREE.Box3();
    this.dark = new THREE.MeshStandardMaterial({color:0x37302c,roughness:0.51,metalness:0.44});
  }

  shed(parts, hit, key) {
    const body = new THREE.Group();
    for (const part of parts) {
      const clone = part.clone();
      part.matrixWorld.decompose(clone.position,clone.quaternion,clone.scale);
      clone.traverse(o => {
        if (!o.isMesh) return;
        if (o.material.emissive?.getHex() || o.material.isMeshBasicMaterial) o.material = this.dark;
      });
      body.add(clone);
    }
    this.box.setFromObject(body,true).getCenter(body.position);
    for (const child of body.children) child.position.sub(body.position);
    this.scene.add(body);
    const wheel = key.startsWith('wheel');
    const sign = hit.lx < 0 ? -1 : 1;
    const speed = Math.min(hit.v,30);
    const tangent = (wheel ? 0.26 : 0.14)*speed*sign;
    const velocity = new THREE.Vector3(hit.nx*1.3+hit.nz*tangent,0.4+speed*0.076,hit.nz*1.3-hit.nx*tangent);
    const axis = new THREE.Vector3(hit.nz,0.33*sign,-hit.nx).normalize();
    this.pieces.push({body,velocity,axis,spin:(wheel ? 1.1 : 0.32)*speed,age:0});
  }

  update(dt) {
    for (const p of this.pieces) {
      if (p.age > 5) continue;
      p.age += dt;
      const {body,velocity} = p, pos = body.position;
      velocity.y -= 9.81*dt;
      pos.addScaledVector(velocity,dt);
      body.rotateOnWorldAxis(p.axis,dt*p.spin);
      const bottom = this.box.setFromObject(body).min.y;
      const floor = this.world.heightAt(pos.x,pos.z);
      if (bottom < floor) {
        pos.y += floor-bottom;
        velocity.y = Math.abs(velocity.y)*0.26;
        const friction = Math.exp(-dt*8);
        velocity.x *= friction; velocity.z *= friction; p.spin *= friction;
      }
    }
  }

  clear() {
    for (const {body} of this.pieces) body.removeFromParent();
    this.pieces.length = 0;
  }
}
