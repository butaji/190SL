import * as THREE from 'three';
import { canvasTex } from './util.js';
import { tours } from './souvenirs.js';

// Enamel touring badges with a rising sun and a rolled brass rim.
function face(tour) {
  const map = new THREE.CanvasTexture(canvasTex(256,256,c => {
    c.translate(128,128);
    c.fillStyle = tour.enamel;
    c.fillRect(-128,-128,256,256);
    c.fillStyle = c.strokeStyle = '#ffda75';
    c.lineWidth = 6;
    c.beginPath(); c.arc(0,0,114,0,Math.PI*2); c.stroke();
    c.beginPath(); c.arc(0,2,43,Math.PI,2*Math.PI); c.fill();
    for (let i=-4;i<=4;i++) {
      c.save(); c.rotate(i*0.32);
      c.beginPath(); c.moveTo(-5,-51); c.lineTo(0,-94); c.lineTo(5,-51); c.fill(); c.restore();
    }
    for (let j=0;j<3;j++) {
      const w = 92-10*j, y = 14+j*12;
      c.fillRect(-w,y,w*2,5);
    }
    c.font = 'bold 32px Georgia'; c.textAlign = 'center'; c.fillText('190 SL',0,78);
  }));
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({map, emissiveMap:map, emissive:0xffffff, emissiveIntensity:0.6,
    roughness:0.28, side:THREE.DoubleSide});
}

export function badges(scene) {
  const enamel = tours.map(face);
  const brass = new THREE.MeshStandardMaterial({color:0xffc34d,metalness:0.78,roughness:0.24,emissive:0xd07b08});
  const pool = new THREE.Group();
  scene.add(pool);
  const batch = (geo,mat) => {
    const mesh = new THREE.InstancedMesh(geo,mat,64);
    mesh.frustumCulled = false;
    mesh.count = 0;
    pool.add(mesh);
    return mesh;
  };
  const rim = batch(new THREE.TorusGeometry(0.59,0.096,10,48),brass);
  const disk = batch(new THREE.CircleGeometry(0.17,32),enamel[0]);
  const glint = batch(new THREE.OctahedronGeometry(1),new THREE.MeshBasicMaterial({color:0xffdf80}));
  const shadowMap = new THREE.CanvasTexture(canvasTex(64,64,c => {
    const g = c.createRadialGradient(32,32,0,32,32,32);
    g.addColorStop(0,'#271603aa'); g.addColorStop(1,'#27160300');
    c.fillStyle = g; c.fillRect(0,0,64,64);
  }));
  const shadow = batch(new THREE.PlaneGeometry(1.45,0.8).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({map:shadowMap,transparent:true,depthWrite:false}));
  const obj = new THREE.Object3D();
  let time = 0, bursts = [];
  return (dt,run,v,hit) => {
    pool.visible = !!run;
    if (!run) { bursts.length = 0; return; }
    time += dt;
    if (hit) bursts.push({hit:run.attracts(hit) ? {...hit,x:v.x,z:v.z} : hit,start:time});
    disk.material = enamel[tours.indexOf(run.tour)];
    let count = 0, sparks = 0;
    for (const p of run.items) {
      if (p.taken || (p.x-v.x)**2 + (p.z-v.z)**2 > 185**2) continue;
      obj.scale.setScalar(1);
      obj.position.set(p.x,p.y+0.045,p.z);
      obj.rotation.set(0,p.yaw,0);
      obj.updateMatrix(); shadow.setMatrixAt(count,obj.matrix);
      // Pull the bonus rings into the car as they approach pickup range.
      const pull = run.attracts(p) ? THREE.MathUtils.smoothstep(10-Math.hypot(p.x-v.x,p.z-v.z),0,6.2) : 0;
      obj.position.x += (v.x-p.x)*pull;
      obj.position.z += (v.z-p.z)*pull;
      obj.position.y = p.y+1.16+0.085*Math.sin(3*time+p.n);
      obj.rotation.y += (Math.cos(p.yaw-v.yaw)>0 ? Math.PI : 0) + 0.46*Math.sin(time*2+p.n);
      obj.updateMatrix();
      rim.setMatrixAt(count,obj.matrix);
      obj.translateY(-0.49);
      obj.updateMatrix();
      disk.setMatrixAt(count++,obj.matrix);
    }
    rim.count = disk.count = shadow.count = count;
    bursts = bursts.filter(b => time-b.start < 0.55);
    for (const b of bursts) {
      const t = (time-b.start)/0.55;
      for (let i=0; i<(b.hit.perfect ? 36 : 10) && sparks<64; i++) {
        const a = i*2.4, r = 0.38+(b.hit.perfect ? 2.1 : 1.05)*t;
        obj.position.set(b.hit.x+r*Math.sin(a),b.hit.y+0.86+t*(3+i%3)-2.8*t*t,b.hit.z+r*Math.cos(a));
        obj.scale.set(0.054,0.18,0.054).multiplyScalar(1-t);
        obj.rotation.set(t*4,a,a+t);
        obj.updateMatrix(); glint.setMatrixAt(sparks++,obj.matrix);
      }
    }
    glint.count = sparks;
    for (const m of pool.children) m.instanceMatrix.needsUpdate = true;
  };
}
