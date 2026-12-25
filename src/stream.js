import * as THREE from 'three';
import { TEX, LEAF_GAIN, FOLIAGE, noiseTexture } from './pbr.js';

// Every tile keeps the same perimeter vertices, even next to a finer tile.
// Share the original attributes (including the baked terrain shading).
export function tileIndices(x,z,size,stride,step) {
  const ids = [];
  for(let j=z;j<z+size;j+=step) for(let i=x;i<x+size;i+=step) {
    const a=j*stride+i, b=a+step*stride, c=b+step, d=a+step;
    if(step===1 || (i>x && j>z && i+step<x+size && j+step<z+size)) {
      ids.push(a,b,d,b,c,d);
      continue;
    }
    const mid=a+(stride+1)*step/2;
    function edge(v,inc,border) {
      if (!border) ids.push(mid,v,v+inc*step);
      else for(let k=0;k<step;k++,v+=inc) ids.push(mid,v,v+inc);
    }
    edge(a,stride,i===x);
    edge(b,1,j+step===z+size);
    edge(c,-stride,i+step===x+size);
    edge(d,-1,j===z);
  }
  return ids;
}

export function terrainTiles(world) {
  const {geometry,material} = world.terrain;
  const n=geometry.parameters.widthSegments, stride=n+1, size=60;
  const tiles=[];
  world.terrain.removeFromParent();
  for(let j=0;j<n;j+=size) for(let i=0;i<n;i+=size) {
    const bounds=new THREE.Box3(), p=new THREE.Vector3();
    for(let z=j;z<=j+size;z++) for(let x=i;x<=i+size;x++)
      bounds.expandByPoint(p.fromBufferAttribute(geometry.attributes.position,z*stride+x));
    if(!world.desert && bounds.max.y<-.2) continue;
    const levels=new Map();
    const level=step=>{
      if(!levels.has(step)) {
        const g=new THREE.BufferGeometry();
        g.attributes={...geometry.attributes};
        g.setIndex(tileIndices(i,j,size,stride,step));
        g.boundingSphere=bounds.getBoundingSphere(new THREE.Sphere());
        levels.set(step,g);
      }
      return levels.get(step);
    };
    const mesh=new THREE.Mesh(level(4),material);
    mesh.receiveShadow=true;
    world.group.add(mesh);
    tiles.push({bounds,level,mesh,levels});
  }
  // The monolithic index array is no longer rendered.
  geometry.setIndex(null);
  world.updateTerrain=(focus,q)=>{
    for(const {bounds,level,mesh} of tiles) {
      const dist=bounds.distanceToPoint(focus);
      mesh.geometry=level(dist<240*q?1:dist<760*q?2:4);
    }
  };
  world.releaseTerrain=()=>{
    for(const tile of tiles) for(const g of tile.levels.values()) g.dispose();
  };
}

// Ten thousand batches of plants and stones stand on the land and a few hundred
// are near enough to draw. A hidden object still costs a visit in every pass of
// every frame, so the scene lists only what is shown; the rest waits here.
export class Roster {
  constructor(land) {
    this.land = land;
    this.fixed = land.children.filter((o) => o.isInstancedMesh && !o.matrixAutoUpdate);
    this.known = new Set(this.fixed);
    for (const o of this.fixed) o.updateMatrixWorld(true);
  }
  update() {
    const rest = this.land.children.filter((o) => !this.known.has(o));
    for (const o of this.fixed) if (o.visible) rest.push(o);
    this.land.children = rest;
  }
  restore() { this.land.children = this.land.children.filter((o) => !this.known.has(o)).concat(this.fixed); }
}

// A ridge hides a batch only if an entire cross-section of the view cone
// clears its highest point. Include four cells for coarse terrain triangles.
export function behindRidge(world,eye,sphere) {
  const {center:c,radius:r}=sphere, dx=c.x-eye.x, dz=c.z-eye.z;
  if(dx*dx+dz*dz < (500+r)**2) return false;
  const {widthSegments:n,width}=world.terrain.geometry.parameters;
  const scale=n/width;
  for(const t of [.2,.4,.6]) {
    const x=(eye.x+t*dx)*scale+n/2, z=(eye.z+t*dz)*scale+n/2;
    const h=eye.y+(c.y+r-eye.y)*t+3, extent=r*t*scale+4;
    if(x<extent||z<extent||x+extent>n||z+extent>n) continue;
    let blocked=true;
    for(let j=Math.floor(z-extent);blocked && j<=Math.ceil(z+extent);j++)
      for(let i=Math.floor(x-extent);i<=Math.ceil(x+extent);i++)
        if(world.hgt[j*(n+1)+i]<=h) {blocked=false; break;}
    if(blocked) return true;
  }
  return false;
}

// Low-cost camera-facing cutouts for distant groves. Draw the silhouette
// from a side projection of the same leaf-card and trunk triangles once per
// species, so the far tree has the same extent as the near one (the dark
// core is inside the cards and is left out).
export function treeSprite(def) {
  const box=new THREE.Box3(), p=new THREE.Vector3(), color=new THREE.Color();
  const parts=def.parts.flatMap((parts,i)=>def.mats[i]==='core'?[]:parts);
  for(const g of parts) box.union(new THREE.Box3().setFromBufferAttribute(g.attributes.position));
  const width=Math.max(box.max.x,-box.min.x)*2, height=box.max.y-box.min.y;
  const canvas=document.createElement('canvas'), S=256;
  canvas.width=canvas.height=S;
  const ctx=canvas.getContext('2d');
  const X=x=>S/2+(S-2)*x/width, Y=y=>(S-2)*(box.max.y-y)/height+1;
  const atlas=TEX.leafAtlas?.image, cards=[];
  for(const g of parts) {
    const {position,color:colors,uv}=g.attributes, leaf=uv && atlas?.width>1;
    for(let i=0;i<(g.index?.count??position.count);i+=leaf?6:3) {
      const v=[0,1,2].map(j=>{const id=g.index?g.index.getX(i+j):i+j; p.fromBufferAttribute(position,id); return [X(p.x),Y(p.y),p.z,id];});
      color.fromBufferAttribute(colors,v[0][3]);
      if(leaf) cards.push({v,z:(v[0][2]+v[2][2])/2,k:color.g,cell:(uv.getX(v[0][3])>=.5?1:0)+(uv.getY(v[0][3])>=.5?0:2),hue:color.clone()});
      else {
        // wood goes first; the leaf material's gain is taken out of its colour
        // and the bark over it, which is far darker than the plain vertex colour
        if(!def.solid) color.multiplyScalar(1/LEAF_GAIN); const bark=def.solid?[1,1,1]:def.pale?[.36,.31,.23]:[.42,.35,.29]; color.r*=bark[0]; color.g*=bark[1]; color.b*=bark[2];
        ctx.beginPath(); for(const q of v) ctx.lineTo(q[0],q[1]);
        ctx.fillStyle=ctx.strokeStyle=color.getStyle(); ctx.fill(); ctx.stroke();
      }
    }
  }
  // the cluster picture in eight shades of this tree's colour
  const C=128, shades=new Map();
  const shade=c=>{
    const level=Math.min(7,Math.floor(c.k/Math.max(...cards.map(q=>q.k))*7.99)), key=c.cell+'-'+level;
    if(!shades.has(key)) {
      const t=document.createElement('canvas'); t.width=t.height=C;
      const q=t.getContext('2d'), a=atlas.width/2;
      q.drawImage(atlas,(c.cell%2)*a,Math.floor(c.cell/2)*a,a,a,0,0,C,C);
      q.globalCompositeOperation='multiply'; q.fillStyle=c.hue.getStyle(); q.fillRect(0,0,C,C);
      q.globalCompositeOperation='destination-in';
      q.drawImage(atlas,(c.cell%2)*a,Math.floor(c.cell/2)*a,a,a,0,0,C,C);
      shades.set(key,t);
    }
    return shades.get(key);
  };
  cards.sort((a,b)=>a.z-b.z);
  for(const c of cards) {
    const [a,b,d]=c.v, image=shade(c);
    ctx.setTransform((b[0]-a[0])/C,(b[1]-a[1])/C,(b[0]-d[0])/C,(b[1]-d[1])/C,a[0]-(b[0]-d[0]),a[1]-(b[1]-d[1]));
    ctx.drawImage(image,0,0);
  }
  ctx.setTransform(1,0,0,1,0,0);
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=2;
  const mat=new THREE.MeshStandardMaterial({map,alphaTest:.35,alphaToCoverage:true,roughness:1});
  if(cards.length) mat.color.setRGB(LEAF_GAIN*.97,LEAF_GAIN*.96,LEAF_GAIN*.95);
  mat.onBeforeCompile=sh=>{
    sh.uniforms.tNoise={value:noiseTexture()};
    sh.vertexShader='varying vec2 vLeafQ;\n'+sh.vertexShader.replace('#include <project_vertex>',`
      vec4 mvPosition=modelViewMatrix*instanceMatrix[3];
      mvPosition.xy+=position.xy*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
      vLeafQ=position.xy+fract(instanceMatrix[3].xz*.137)*40.;
      gl_Position=projectionMatrix*mvPosition;`)
      // a rounded crown: lit on the sun's side, darker on the other
      .replace('#include <defaultnormal_vertex>', `vec3 transformedNormal=normalize(normalMatrix*vec3(0.,1.,0.)*.75+vec3(position.x*${(1.5/width).toFixed(4)},0.,.35));`);
    // small mips lose thin leaves: give the cover back
    sh.fragmentShader=('varying vec2 vLeafQ;\n'+sh.fragmentShader).replace('#include <common>','#include <common>\n'+FOLIAGE).replace('#include <lights_fragment_end>','#include <lights_fragment_end>\nreflectedLight.indirectDiffuse+=diffuseColor.rgb*.42*irradiance;\nreflectedLight.directDiffuse*=.45; // leaves shade one another, as in the near crowns').replace('#include <alphatest_fragment>',`
      diffuseColor.a*=1.+.3*clamp(log2(length(fwidth(vMapUv))*180.),0.,3.);
      float leaves=foliage(vLeafQ,.1);
${def.solid?'':`diffuseColor.a*=mix(1.15,1.2*smoothstep(.02,.42,leaves),.8);
      diffuseColor.rgb*=.72+.56*leaves;`}
      #include <alphatest_fragment>`);
  };
  mat.customProgramCacheKey=()=>'sprite'+width.toFixed(3);
  return {geo:new THREE.PlaneGeometry(width,height).translate(0,box.min.y+height/2,0),mat};
}

// Bushes of the maquis seen from across a slope: six of them on one sheet, each
// a few round cushions of small leaves, sunlit on top, dark underneath and in
// the folds between. Every plant picks its own and may stand mirrored.
export function maquisSprite(width, height, base) {
  const N=6, S=192, canvas=document.createElement('canvas'); canvas.width=S*N; canvas.height=S;
  const c=canvas.getContext('2d'); let seed=5; const q=()=>((seed=(seed*16807)%2147483647)/2147483647);
  for(let n=0;n<N;n++) {
    c.save(); c.beginPath(); c.rect(n*S,0,S,S); c.clip(); c.translate(n*S,0);
    const lobes=[], count=4+Math.floor(q()*4), tall=0.62+0.3*q();
    for(let i=0;i<count;i++) {
      const t=(i+0.5)/count*2-1+(q()-0.5)*0.25, r=S*(0.17+0.09*q())*(1-0.25*Math.abs(t));
      lobes.push({x:S/2+t*S*0.29,y:S-r*0.7-(1-t*t)*S*0.42*tall*q()**0.5,r,hue:q()});
    }
    lobes.push({x:S*(0.42+0.16*q()),y:S*0.72,r:S*0.26,hue:q()});
    lobes.sort((a,b)=>a.y-b.y);   // higher cushions stand behind
    for(const l of lobes) for(let k=0;k<620;k++) {
      // leaves on the front of a ball, thin at the rim
      const a=q()*6.283, d=Math.sqrt(q())*(1+0.10*q()), nx=Math.cos(a)*d, ny=Math.sin(a)*d, y=l.y+ny*l.r, x=l.x+nx*l.r;
      if(y>S+3||x<2||x>S-2) continue;
      const nz=Math.sqrt(Math.max(0,1-d*d)), up=Math.max(0,-ny*0.72+nz*0.55+nx*0.12), foot=Math.min(1,(S-y)/(S*0.30));
      const v=(0.34+0.80*up**1.1)*(0.50+0.50*foot)*(0.62+0.76*q());
      const g=[lerp3(84,104,l.hue),lerp3(98,104,l.hue),lerp3(56,62,l.hue)];
      c.fillStyle=`rgb(${g.map(h=>Math.min(255,Math.round(h*v*1.45))).join()})`;
      c.beginPath(); c.ellipse(x,y,1.3+1.5*q(),0.9+0.9*q(),q()*3.14,0,7); c.fill();
    }
    c.restore();
  }
  const map=new THREE.CanvasTexture(canvas); map.colorSpace=THREE.SRGBColorSpace; map.anisotropy=2;
  const mat=new THREE.MeshStandardMaterial({map,alphaTest:.4,alphaToCoverage:true,roughness:1});
  mat.color.setRGB(.40,.44,.42);
  mat.onBeforeCompile=sh=>{
    sh.vertexShader=sh.vertexShader.replace('#include <uv_vertex>',`#include <uv_vertex>
      { vec2 h=fract(instanceMatrix[3].xz*vec2(.371,.593)); float u=h.x<.5?1.-uv.x:uv.x; vMapUv.x=(floor(h.y*${N}.)+.008+u*.984)/${N}.; }`)
      .replace('#include <project_vertex>',`
      vec4 mvPosition=modelViewMatrix*instanceMatrix[3];
      mvPosition.xy+=position.xy*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
      gl_Position=projectionMatrix*mvPosition;`)
      .replace('#include <defaultnormal_vertex>', `vec3 transformedNormal=normalize(normalMatrix*vec3(0.,1.,0.)*.75+vec3(position.x*${(1.5/width).toFixed(4)},0.,.35));`);
    sh.fragmentShader=sh.fragmentShader.replace('#include <alphatest_fragment>',`
      // the sheet is black where nothing grows: take that back out of the rim
      diffuseColor.rgb/=max(diffuseColor.a,.25);
      diffuseColor.a*=1.+.25*clamp(log2(length(fwidth(vMapUv*vec2(${N}.,1.)))*140.),0.,3.);
      #include <alphatest_fragment>`);
  };
  mat.customProgramCacheKey=()=>'maquis'+width.toFixed(3);
  return {geo:new THREE.PlaneGeometry(width,height).translate(0,base+height/2,0),mat};
}
const lerp3=(a,b,t)=>a+(b-a)*t;
