import * as THREE from 'three';
import { saloon, lamp, tail } from './saloons.js';
import { buildWalker } from './people.js';
import { lerp, clamp } from './util.js';

// summer 1957: rolled sleeves and wide trousers, cotton dresses
const DRESSED = [
  { sex: 'man', top: 0xe4ded0, bottom: 0x39434f, hat: true, tall: 1.03 }, { sex: 'woman', top: 0xc9d6d2, bottom: 0xa5483c, hat: false, tall: 1 },
  { sex: 'man', top: 0x7d94a6, bottom: 0x8d7f66, hat: false, tall: 1 }, { sex: 'woman', top: 0xe8dcb8, bottom: 0xe8dcb8, hat: true, tall: 0.98 },
  { sex: 'man', top: 0xa9563f, bottom: 0x2e2c2a, hat: true, tall: 0.98 }, { sex: 'woman', top: 0x33495f, bottom: 0x33495f, hat: false, tall: 1.02 },
  { sex: 'man', top: 0xd8d2c4, bottom: 0x5b5346, hat: false, tall: 1.05 }, { sex: 'woman', top: 0xe6e0d4, bottom: 0x5f7a63, hat: true, tall: 1 },
];
const STRIDE = 1.35, PACE = 1.3;   // metres per stride, metres per second

export class Traffic {
  constructor(world, scene, scenery, start) {
    this.world=world;
    this.time=0;
    this.cars=[];
    this.people=[];
    const road=world.road;
    const enamels=[0x7f9f9c,0x1d2226,0xd9cda8,0x8d3a30,0xb4b2a8,0x31465a,0x6f7f62,0xc9c4b6];
    for (let i=0;i<16;i++) {
      const group=saloon(['berline','fastback','berline','van'][i%4],enamels[(i*5)%enamels.length]);
      scene.add(group);
      this.cars.push({group,collision:{...group.userData.half},wait:0,index:(start+80+i*road.length/16)%road.length,dir:i%2?1:-1,speed:11});
    }
    // Only walk short, unobstructed stretches outside the carriageway.
    for (const center of [scenery.village,scenery.port]) {
      let count=0;
      for (let i=0;i<road.length && count<8;i+=6) {
        const p=road[i];
        if (Math.hypot(p.x-center.x,p.z-center.z)>125) continue;
        const side=count%2?1:-1, path=[];
        for (let j=0;j<=5;j++) {
          const q=road[(i+j)%road.length];
          const x=q.x+q.nx*5.2*side, z=q.z+q.nz*5.2*side;
          const y=world.heightRaw(x,z);
          if (world.collide(x,z,.65) || Math.abs(y-q.y)>.55) break;
          path.push(new THREE.Vector3(x,y,z));
        }
        if (path.length<6) continue;
        const person=buildWalker(DRESSED[count++%DRESSED.length]);
        scene.add(person.group);
        this.people.push({...person,path});
      }
    }
  }

  update(dt,vehicle,night) {
    this.time+=dt;
    const road=this.world.road;
    lamp.emissiveIntensity=night*3; tail.emissiveIntensity=.18+night;
    this.world.moving??=[];
    this.world.moving.length=0;
    for (const car of this.cars) {
      const {group,index,dir}=car;
      const i=Math.floor(index), t=index-i, a=road[i], b=road[(i+1)%road.length];
      const x=lerp(a.x+a.nx*1.8*dir,b.x+b.nx*1.8*dir,t);
      const z=lerp(a.z+a.nz*1.8*dir,b.z+b.nz*1.8*dir,t);
      const dx=vehicle.x-x, dz=vehicle.z-z;
      // Keep advancing the path every tick. Distant traffic only needs
      // occasional gap checks, and cannot interact with the player.
      const d2=dx*dx+dz*dz;
      car.wait-=dt;
      if(d2<100**2 || car.wait<=0) {
        const ahead=dir*(dx*a.tx+dz*a.tz);
        let gap=ahead>=0 && Math.abs(dx*a.nx+dz*a.nz)<1.95 ? ahead : Infinity;
        for (const other of this.cars) if (other!==car && other.dir===dir) {
          gap=Math.min(gap,((other.index-index)*dir+road.length)%road.length*2);
        }
        car.speed=clamp((gap-5)*.75,0,12);
        car.wait=.25;
      }
      car.index=(index+dir*dt*car.speed*.5+road.length)%road.length;
      for (const axle of group.userData.axles) axle.rotation.x=(axle.rotation.x+dt*car.speed/group.userData.roll)%(Math.PI*2);
      group.visible=dx*dx+dz*dz<350*350;
      if (!group.visible) continue;
      const rot=Math.atan2(lerp(a.tx,b.tx,t)*dir,lerp(a.tz,b.tz,t)*dir);
      group.position.set(x,lerp(a.y,b.y,t)+.04,z);
      group.rotation.set(-Math.atan2((b.y-a.y)*dir,2),rot,0,'YXZ');
      if(d2<400) {
        const box=car.collision;
        box.x=x; box.z=z; box.rot=rot;
        this.world.moving.push(box);
      }
    }
    this.people.forEach(({group,path,walk},i)=>{
      group.visible=Math.hypot(path[0].x-vehicle.x,path[0].z-vehicle.z)<130 && night<.85;
      if (!group.visible) return;
      const cycle=(this.time*PACE/2+i*1.41)%10;
      const u=cycle<5?cycle:10-cycle, j=Math.min(4,Math.floor(u));
      const a=path[j], b=path[j+1];
      group.position.lerpVectors(a,b,u-j);
      group.rotation.y=Math.atan2(b.x-a.x,b.z-a.z)+(cycle<5?0:Math.PI);
      walk(cycle*2/STRIDE*Math.PI*2);
    });
  }
}
