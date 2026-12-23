import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { canvasTex } from './util.js';

// Bake each miniature into one vertex-coloured mesh before instancing it.
function miniature(kind,far=false) {
  const pieces = [];
  function add(g, tint) {
    if (g.index) g = g.toNonIndexed();
    g.deleteAttribute('uv');
    const color = new THREE.Color(tint);
    const rgb = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < rgb.length; i += 3) color.toArray(rgb, i);
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    pieces.push(g);
  }
  function oval(x,y,z,w,h,d,angle,tint) {
    add(new THREE.SphereGeometry(1,far?6:16,far?4:12).scale(w,h,d).rotateZ(angle).translate(x,y,z),tint);
  }
  if (kind === 'croissant') {
    // Sweep overlapping rolls along a crescent. Each fold has a toasted edge.
    for (let i=-5; i<=5; i++) {
      const a=i*.29, r=1-.71*(Math.abs(i)/5)**1.5;
      const x=.64*Math.sin(a), y=.58*Math.cos(a)-.36;
      oval(x,y,0,.15*r+.072,.295*r,.32*r,-a,0xc95a10);
      oval(x,y+.026,.02,.14*r+.052,.29*r,.32*r,-a,i%2 ? 0xf39323 : 0xffb43c);
      oval(x,y+.07,.13*r,.078*r,.208*r,.192*r,-a,0xffcd65);
    }
    for (const side of [-1,1]) {
      oval(side*.58,-.4,0,.088,.2,.085,-side*.74,0xef8a1f);
    }
  } else if (kind === 'lemon') {
    oval(0,-.07,0,.6,.424,.42,.32,0xffcc18);
    for (const s of [-1,1]) oval(.565*s,-.07+.19*s,0,.12,.085,.083,.32,0xf7b40b);
    oval(.31,.38,0,.032,.24,.032,-.52,0x6a5822);
    oval(.08,.55,0,.375,.132,.073,-.27,0x448535);
    oval(.54,.55,0,.23,.105,.06,.57,0x80aa34);
    oval(-.14,.09,.38,.16,.047,.016,.36,0xffed87);
  } else if (kind === 'lavender') {
    for (let i=-3;i<=3;i++) {
      const a=i*.214, h=.82-.08*Math.abs(i), z=.042*(i%2);
      add(new THREE.CylinderGeometry(.018,.023,1.18,6).translate(0,.09,0).rotateZ(a).translate(0,-.18,z),0x64934c);
      for (let j=0;j<7;j++) {
        const t=h-j*.061, offset=(j%2 ? .032 : -.032);
        oval(-Math.sin(a)*t+offset,Math.cos(a)*t-.16,z,.077,.107,.081,a, [0xe0b8ff,0xb984fd,0x9160ce][j%3]);
      }
    }
    for (const s of [-1,1]) {
      oval(s*.119,-.23,.104,.147,.08,.065,s*.31,0xf55047);
      add(new THREE.BoxGeometry(.088,.34,.036).rotateZ(s*.42).translate(.09*s,-.42,.12),0xcf2533);
    }
    oval(0,-.24,.165,.076,.082,.07,0,0xffbb62);
  } else {
    // Sealed green glass, foil, a paper label and a little wax heart.
    const bottle = new THREE.LatheGeometry([[0,-.75],[.19,-.75],[.235,-.71],[.235,.06],
      [.22,.17],[.16,.27],[.106,.32],[.083,.47],[.076,.7],[0,.7]].map(p=>new THREE.Vector2(...p)),28);
    add(bottle,0x12614a);
    const band=(r,h,y,color)=>add(new THREE.CylinderGeometry(r,r,h,28).translate(0,y,0),color);
    band(.24,.405,-.276,0xffedbd);
    for (const y of [-.49,-.06]) band(.243,.034,y,0xffb52a);
    add(new THREE.CylinderGeometry(.087,.126,.35,24).translate(0,.509,0),0xffbd32);
    band(.104,.123,.704,0xffda68);
    band(.127,.055,.365,0xcc3030);
    for (const s of [-1,1]) oval(.046*s,-.26,.24,.069,.115,.025,-s*.62,0xb82134);
    oval(-.15,-.16,.19,.019,.26,.014,0,0xfff9d6);
    for (const g of pieces) g.rotateZ(-.31);
  }
  return mergeGeometries(pieces);
}

export function badges(scene) {
  const pool = new THREE.Group();
  pool.name = 'souvenirs';
  scene.add(pool);
  const batch = (geo,mat) => {
    const mesh = new THREE.InstancedMesh(geo,mat,64);
    mesh.frustumCulled = false;
    mesh.layers.set(1);
    mesh.count = 0;
    pool.add(mesh);
    return mesh;
  };
  const models = {}, glow = { value: 1 };   // the inner glow that lifts them by day would burn out at night
  for (const kind of ['croissant','lemon','lavender','champagne']) {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors:true, roughness:kind==='champagne' ? .23 : .57,
      emissive:0x2c1806, emissiveIntensity:.32
    });
    mat.onBeforeCompile = shader => {
      shader.uniforms.glow = glow;
      shader.fragmentShader = 'uniform float glow;\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n totalEmissiveRadiance = (totalEmissiveRadiance + diffuseColor.rgb * .48) * glow; diffuseColor.rgb *= mix(.3, 1., glow);');
    };
    models[kind] = batch(miniature(kind),mat);
    models[kind+'Far'] = batch(miniature(kind,true),mat);
  }
  const glint = batch(new THREE.OctahedronGeometry(1),new THREE.MeshBasicMaterial({color:0xffdf80}));
  const shadowMap = new THREE.CanvasTexture(canvasTex(64,64,c => {
    const g = c.createRadialGradient(32,32,0,32,32,32);
    g.addColorStop(0,'#271603aa'); g.addColorStop(1,'#27160300');
    c.fillStyle = g; c.fillRect(0,0,64,64);
  }));
  const shadow = batch(new THREE.PlaneGeometry(1.45,0.8).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({map:shadowMap,transparent:true,depthWrite:false}));
  const obj = new THREE.Object3D();
  const batches=Object.values(models);
  const white=new THREE.Color(0xffffff),purple=new THREE.Color(0xb986ff),red=new THREE.Color(0xff6150);
  let time = 0;
  const bursts=[];
  return (dt,run,v,hit,night = 0) => {
    glow.value = 1 - .93 * Math.min(1, night);
    pool.visible = !!run;
    if (!run) { bursts.length = 0; return; }
    time += dt;
    if (hit) bursts.push({hit:run.attracts(hit) ? {...hit,x:v.x,z:v.z} : hit,start:time});
    for (const model of batches) model.count = 0;
    let count = 0, sparks = 0;
    for (const p of run.items) {
      if (p.taken || (p.x-v.x)**2 + (p.z-v.z)**2 > 185**2) continue;
      obj.scale.setScalar(1);
      obj.position.set(p.x,p.y+0.045,p.z);
      obj.rotation.set(0,p.yaw,0);
      obj.updateMatrix(); shadow.setMatrixAt(count,obj.matrix);
      // Pull the bonus souvenirs into the car as they approach pickup range.
      const pull = run.attracts(p) ? THREE.MathUtils.smoothstep(10-Math.hypot(p.x-v.x,p.z-v.z),0,6.2) : 0;
      obj.position.x += (v.x-p.x)*pull;
      obj.position.z += (v.z-p.z)*pull;
      obj.position.y = p.y+1.16+0.085*Math.sin(3*time+p.n);
      obj.rotation.y += (Math.cos(p.yaw-v.yaw)>0 ? Math.PI : 0) + 0.35*Math.sin(time*2+p.n);
      obj.rotation.z = .12*Math.sin(time*2.6+p.n);
      obj.updateMatrix();
      const model = models[(p.x-v.x)**2+(p.z-v.z)**2>32**2?p.kind+'Far':p.kind];
      model.setMatrixAt(model.count++,obj.matrix);
      count++;
    }
    shadow.count = count;
    while(bursts.length && time-bursts[0].start>=.55) bursts.shift();
    for (const b of bursts) {
      const t = (time-b.start)/0.55;
      for (let i=0; i<(b.hit.perfect ? 36 : b.hit.kind === 'champagne' ? 24 : 10) && sparks<64; i++) {
        const a = i*2.4, r = 0.38+(b.hit.perfect ? 2.1 : 1.05)*t;
        obj.position.set(b.hit.x+r*Math.sin(a),b.hit.y+0.86+t*(3+i%3)-2.8*t*t,b.hit.z+r*Math.cos(a));
        obj.scale.set(0.054,0.18,0.054).multiplyScalar(1-t);
        obj.rotation.set(t*4,a,a+t);
        obj.updateMatrix();
        glint.setColorAt(sparks, i%3 ? white : b.hit.kind==='lavender' ? purple : red);
        glint.setMatrixAt(sparks++,obj.matrix);
      }
    }
    glint.count = sparks;
    if (sparks) glint.instanceColor.needsUpdate = true;
    for (const m of pool.children) { m.visible=m.count>0; if(m.visible) m.instanceMatrix.needsUpdate=true; }
  };
}
