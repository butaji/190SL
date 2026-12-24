import * as THREE from 'three';
import { boxUV, detailMaterial } from './pbr.js';
import { lite } from './device.js';
import { noise, fbm, smooth, rng } from './util.js';

// Long salt-flat approach, rising switchbacks, ridge and downhill sweep.
export const sierra = {
  desert: true,
  controls: [
    [-1250,1040],[-540,1040],[310,1040],[1040,1040],[1390,910],
    [1480,655],[1260,450],[960,325],[875,115],[1210,40],[1460,-120],
    [1380,-335],[1010,-435],[925,-615],[1120,-850],[900,-1080],
    [345,-1250],[-50,-1115],[-365,-1220],[-835,-1120],[-1270,-850],
    [-1400,-590],[-1080,-410],[-785,-195],[-980,-30],[-1380,135],
    [-1480,540],[-1450,875]
  ],
  relief(x,z) {
    const hills = 1-smooth(270,950,z);
    const ridges = Math.abs(noise(x/355,z/295));
    return 26+4*fbm(x/110,z/114,3) + hills*(106+77*fbm(x/620,z/490,4)
      + 67*ridges + 18*fbm(x/120,z/110,4));
  },
};
export const overlooks = [
  { name:'Las Salinas', x:-540,z:1040 },{name:'Piedra Roja',x:1260,z:450},
  { name:'Alto del Sol',x:345,z:-1250 },{name:'Barranco',x:-1080,z:-410},
];

export function scrubland(world, scene) {
  const random = rng(1996), road = world.road;
  const obj = new THREE.Object3D(), c = new THREE.Color();
  // A desert bunch: stems fanned out from one root, straw at the tips and grey
  // below. Normals point outwards and up, so a bush is lit as a round thing.
  const stems = rng(77), pos = [], nor = [], col = [], n = lite ? 44 : 96;
  for (let i=0;i<n;i++) {
    const a = stems()*6.283, t = Math.sqrt(stems())*1.2, f = stems()*6.283, w = (lite ? 0.016 : 0.010)+0.007*stems(), L = 0.55+0.5*stems(), v = 0.6+0.6*stems();
    const dx = Math.cos(a)*Math.sin(t), dy = Math.cos(t), dz = Math.sin(a)*Math.sin(t), ex = Math.cos(f)*w, ez = Math.sin(f)*w;
    const at = (l,k) => [0.05*Math.cos(a)+dx*l*0.75+ex*k, dy*l-0.10*l*l*Math.sin(t), 0.05*Math.sin(a)+dz*l*0.75+ez*k];
    const quad = [[0,-1],[0,1],[0.6*L,0.8],[0,-1],[0.6*L,0.8],[0.6*L,-0.8],[0.6*L,-0.8],[0.6*L,0.8],[L,0]];
    for (const [l,k] of quad) { pos.push(...at(l,k)); nor.push(dx*0.6,1,dz*0.6); const g = v*(0.45+0.95*l/L); col.push(g,g*0.98,g*0.9); }
  }
  const grass = new THREE.BufferGeometry();
  grass.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
  grass.setAttribute('normal',new THREE.Float32BufferAttribute(nor,3)); grass.normalizeNormals();
  grass.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
  const scrub = new THREE.MeshStandardMaterial({side:THREE.DoubleSide,vertexColors:true,roughness:0.95});
  // both faces of a stem take the light of the bush, not of their own back
  scrub.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>','#include <normal_fragment_begin>\nnormal *= faceDirection;'); };
  scrub.customProgramCacheKey = () => 'desert-bunch';
  const rock = boxUV(new THREE.DodecahedronGeometry(1,1),2);
  const stone = detailMaterial('rock',{roughness:0.98,normal:1.25});
  stone.vertexColors = false;
  const steel = new THREE.MeshStandardMaterial({color:0xb5b2aa,metalness:0.55,roughness:0.46});
  const rail = new THREE.BoxGeometry(0.13,0.28,2.15), post = new THREE.BoxGeometry(0.12,0.98,0.12);
  const blocks = new Map();
  function place(geo,mat,color) {
    const key = geo.id+':'+Math.floor(obj.position.x/390)+':'+Math.floor(obj.position.z/390);
    if (!blocks.has(key)) blocks.set(key,{geo,mat,items:[]});
    obj.updateMatrix();
    blocks.get(key).items.push([obj.matrix.clone(),color]);
  }
  road.forEach((p,i) => {
    const next = road[(i+1)%road.length];
    for (const side of [-1,1]) {
      if (side>0 ? p.wallL : p.wallR) {
        obj.position.set(p.x+side*p.nx*5.07,p.y+0.68,p.z+side*p.nz*5.07);
        obj.rotation.set(-Math.atan((next.y-p.y)/2),Math.atan2(p.tx,p.tz),0,'YXZ');
        obj.scale.setScalar(1); place(rail,steel,0xffffff);
        if (i%2===0) { obj.position.y -= 0.45; place(post,steel,0x9e9486); }
      }
      for (let j=0;j<6;j++) {
        const d = 5.5+random()**2*65;
        const x = p.x+p.nx*side*d+random()-0.5, z = p.z+p.nz*side*d+random()-0.5;
        const y = world.heightRaw(x,z);
        if (world.roadQuery(x,z).d<5.25) continue;
        const cliff = y>p.y+3 && d>12;
        const size = cliff ? 1.4+random()*4.2 : 0.18+random()**2*0.94;
        obj.rotation.set(0,random()*6.28,0);
        if (cliff || random()<0.16) {
          obj.position.set(x,y-size*0.28,z);
          obj.scale.set(size*1.25,size*(0.45+random()*0.5),size);
          obj.rotation.z = random()*0.53;
          place(rock,stone,random()<0.5 ? 0xad9274 : 0x96785c);
          if (size>0.85) world.addObstacle({x,z,r:size*0.87});
        } else {
          obj.position.set(x,y-0.05,z);
          obj.scale.set(size*1.25,size,size*1.25);
          place(grass,scrub,random()<0.5 ? 0xa19754 : 0x636439);
        }
      }
    }
  });
  const nearby=[];
  for (const {geo,mat,items} of blocks.values()) {
    const mesh = new THREE.InstancedMesh(geo,mat,items.length);
    items.forEach(([m,color],i)=>{ mesh.setMatrixAt(i,m); mesh.setColorAt(i,c.set(color)); });
    mesh.castShadow = geo!==grass;
    mesh.receiveShadow = true;
    if(geo===grass || geo===rock) {
      mesh.computeBoundingSphere();
      mesh.userData.limit=geo===grass?150:620;
      if(geo===grass) mesh.layers.set(1);
      nearby.push(mesh);
    }
    scene.add(mesh);
  }
  world.updateGroundCover=(focus,q=1)=>{
    let changed=false;
    for(const m of nearby) {
      const show=m.boundingSphere.distanceToPoint(focus)<m.userData.limit*q;
      if(show!==m.visible) {m.visible=show; changed=true;}
    }
    if(changed) world.roster?.update();
  };
  // An abandoned lookout on the flats, visible against the morning sky.
  const tower = new THREE.Group();
  const frame = new THREE.MeshStandardMaterial({color:0x5d4c3e,metalness:0.42});
  const beam = (x,y,z,w,h,d) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w,h,d),frame);
    tower.add(m); m.position.set(x,y,z); m.castShadow = true;
  };
  beam(0,4,0,0.52,9,0.52);
  for (const y of [8.5,9.6,12.1]) beam(0,y,0,3.2,0.13,2.9);
  for (const x of [-1.4,1.4]) for (const z of [-1.32,1.32]) beam(x,10.3,z,0.085,3.6,0.085);
  for (const z of [-0.3,0.3]) beam(0.75,4.3,z,0.045,8.6,0.045);
  for (let j=0;j<24;j++) beam(0.75,j*0.36,0,0.046,0.048,0.64);
  tower.position.set(-1130,world.heightRaw(-1130,1058),1058);
  scene.add(tower);
  world.addObstacle({x:-1130,z:1058,r:0.45});
  return {tower};
}
