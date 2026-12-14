import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { lerp, clamp } from './util.js';

function part(parent, geo, mat, x, y, z) {
  const mesh = new THREE.Mesh(geo,mat);
  mesh.position.set(x,y,z);
  mesh.castShadow = mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

const enamel = color => new THREE.MeshStandardMaterial({ color, roughness: .36 });
const tire = enamel(0x171616), glass = enamel(0x24363c);
const trim = new THREE.MeshStandardMaterial({color:0xcccccc,metalness:.85,roughness:.2});
const lamp = enamel(0xffeed4), tail = enamel(0xaf1914);
lamp.emissive.set(0xffdd97); tail.emissive.set(0xee2108);

function saloon(color) {
  const group = new THREE.Group();
  const paint = enamel(color);
  const box = (w,h,d,r,mat,x,y,z) => part(group,new RoundedBoxGeometry(w,h,d,2,r),mat,x,y,z);
  box(1.65,.68,4,.27,paint,0,.69,0);
  box(1.46,.68,2.27,.29,glass,0,1.13,-.16);
  box(1.44,.21,2.18,.1,paint,0,1.42,-.16);
  box(1.47,.48,.085,.04,paint,0,1.17,-.23);
  box(1.67,.045,3.72,.02,trim,0,.81,0);
  box(1.14,.26,.09,.04,tire,0,.68,1.98);
  for (const s of [-1,1]) {
    box(1.7,.12,.16,.055,trim,0,.42,1.98*s);
    part(group,new THREE.SphereGeometry(.124,12,8),lamp,.58*s,.79,1.93);
    box(.16,.24,.085,.04,tail,.62*s,.74,-1.98);
    for (const z of [-1.23,1.23]) {
      part(group,new THREE.CylinderGeometry(.335,.335,.19,16),tire,.76*s,.34,z).rotation.z=Math.PI/2;
      part(group,new THREE.CylinderGeometry(.19,.19,.2,16),trim,.77*s,.34,z).rotation.z=Math.PI/2;
    }
  }
  return group;
}

function walker(color) {
  const group = new THREE.Group(), limbs = [];
  const shirt=enamel(color), skin=enamel(0xb67951), pants=enamel(0x2b3948);
  part(group,new THREE.CapsuleGeometry(.185,.33,4,10),shirt,0,1.14,0).scale.z=.7;
  part(group,new THREE.SphereGeometry(.117,12,8),skin,0,1.59,0).scale.y=1.24;
  part(group,new THREE.CylinderGeometry(.1,.18,.09,16),enamel(0xd9bd83),0,1.715,0);
  for (const side of [-1,1]) {
    for (const arm of [false,true]) {
      const pivot=new THREE.Group();
      pivot.position.set(side*(arm?.222:.094),arm?1.36:.9,0);
      group.add(pivot);
      part(pivot,new THREE.CapsuleGeometry(arm?.052:.08,arm?.48:.71,4,8),arm?skin:pants,0,arm?-.26:-.43,0);
      if (!arm) part(pivot,new THREE.BoxGeometry(.15,.105,.26),tire,0,-.84,.045);
      limbs.push({pivot,sign:arm?-side:side});
    }
  }
  return {group,limbs};
}

export class Traffic {
  constructor(world, scene, scenery, start) {
    this.world=world;
    this.time=0;
    this.cars=[];
    this.people=[];
    const road=world.road;
    const colors=[0x89a7a3,0xaf4138,0xf0dcae,0x284056];
    for (let i=0;i<16;i++) {
      const group=saloon(colors[i%4]);
      scene.add(group);
      this.cars.push({group,collision:{hw:.83,hd:2},wait:0,index:(start+80+i*road.length/16)%road.length,dir:i%2?1:-1,speed:11});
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
        const person=walker(colors[count++%4]);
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
    this.people.forEach(({group,path,limbs},i)=>{
      group.visible=Math.hypot(path[0].x-vehicle.x,path[0].z-vehicle.z)<130 && night<.85;
      if (!group.visible) return;
      const cycle=(this.time*.65+i*1.41)%10;
      const u=cycle<5?cycle:10-cycle, j=Math.min(4,Math.floor(u));
      const a=path[j], b=path[j+1];
      group.position.lerpVectors(a,b,u-j);
      group.rotation.y=Math.atan2(b.x-a.x,b.z-a.z)+(cycle<5?0:Math.PI);
      for (const {pivot,sign} of limbs) pivot.rotation.x=sign*.4*Math.sin(this.time*6+i);
    });
  }
}
