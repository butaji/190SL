import * as THREE from 'three';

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
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=128;
  const ctx=canvas.getContext('2d');
  for(const g of [...parts].reverse()) {
    const {position,color:colors}=g.attributes;
    for(let i=0;i<(g.index?.count??position.count);i+=3) {
      ctx.beginPath();
      for(let j=0;j<3;j++) {
        const id=g.index?g.index.getX(i+j):i+j;
        p.fromBufferAttribute(position,id);
        if(colors) color.fromBufferAttribute(colors,id);
        ctx.lineTo(64+127*p.x/width,127*(box.max.y-p.y)/height);
      }
      ctx.fillStyle=ctx.strokeStyle=color.getStyle();
      ctx.fill(); ctx.stroke();
    }
  }
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  const mat=new THREE.MeshLambertMaterial({map,alphaTest:.35});
  mat.onBeforeCompile=sh=>{
    sh.vertexShader=sh.vertexShader.replace('#include <project_vertex>',`
      vec4 mvPosition=modelViewMatrix*instanceMatrix[3];
      mvPosition.xy+=position.xy*vec2(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz));
      gl_Position=projectionMatrix*mvPosition;`)
      .replace('#include <defaultnormal_vertex>', 'vec3 transformedNormal=normalMatrix*vec3(0.,1.,0.);');
  };
  return {geo:new THREE.PlaneGeometry(width,height).translate(0,box.min.y+height/2,0),mat};
}
