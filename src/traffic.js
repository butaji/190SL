import * as THREE from 'three';
import { saloon, lamp, tail } from './saloons.js';
import { walker, stride } from './walkers.js';
import { lerp, clamp } from './util.js';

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
          const x=q.x+q.nx*6.6*side, z=q.z+q.nz*6.6*side;
          const y=world.heightRaw(x,z);
          if (world.collide(x,z,.65) || Math.abs(y-q.y)>.55) break;
          path.push(new THREE.Vector3(x,y,z));
        }
        if (path.length<6) continue;
        const person=walker(this.people.length);
        count++;
        scene.add(person.group);
        this.people.push({...person,path,turn:null});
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
      group.visible=dx*dx+dz*dz<350*350;
      if (!group.visible) continue;
      const rot=Math.atan2(lerp(a.tx,b.tx,t)*dir,lerp(a.tz,b.tz,t)*dir);
      group.position.set(x,lerp(a.y,b.y,t)+lerp(a.bank,b.bank,t)*1.8*dir+.04,z);
      group.rotation.set(-Math.atan2((b.y-a.y)*dir,2),rot,-Math.atan(lerp(a.bank,b.bank,t))*dir,'YXZ');
      if(d2<400) {
        const box=car.collision;
        box.x=x; box.z=z; box.rot=rot;
        this.world.moving.push(box);
      }
    }
    this.people.forEach((person,i)=>{
      const {group,path}=person;
      group.visible=Math.hypot(path[0].x-vehicle.x,path[0].z-vehicle.z)<130 && night<.85;
      if (!group.visible) return;
      // Up the path, a pause to look around, and back again.
      const rest=1.6, cycle=(this.time*.65+i*1.41)%(10+2*rest);
      const u=cycle<5?cycle:cycle<5+rest?5:cycle<10+rest?10+rest-cycle:0;
      const back=cycle>=5 && cycle<10+rest, way=back?10-u:u;
      const pace=Math.min(1,Math.max(0,Math.min(u,5-u)*6)), j=Math.min(4,Math.floor(u));
      const a=path[j], b=path[j+1];
      group.position.lerpVectors(a,b,u-j);
      const face=Math.atan2(b.x-a.x,b.z-a.z)+(back?Math.PI:0);
      person.turn??=face;
      person.turn+=Math.atan2(Math.sin(face-person.turn),Math.cos(face-person.turn))*(1-Math.exp(-dt*4));
      group.rotation.y=person.turn;
      stride(person,way*2,pace);
    });
  }
}
