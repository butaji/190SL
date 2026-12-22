import * as THREE from 'three';

// Count shared buffers and textures once. This is an allocation estimate,
// excluding browser/driver overhead, internal PMREM scratch space and programs.
export function estimateBytes(scene,targets,textures,renderer) {
  let bytes=0;
  const seen=new Set();
  function buffer(attr) {
    const a=attr?.array;
    if(!a || seen.has(a)) return;
    seen.add(a);
    bytes+=a.byteLength;
  }
  function texture(t) {
    if(!t?.isTexture || seen.has(t) || !renderer.properties.has(t)) return;
    seen.add(t);
    if(t.isCompressedTexture) {
      for(const mip of t.mipmaps) bytes+=mip.data.byteLength;
      return;
    }
    const image=t.isCubeTexture?t.image[0]:t.image;
    if(!image?.width) return;
    const bpp=t.type===THREE.HalfFloatType?8:t.type===THREE.FloatType?16:4;
    bytes+=image.width*image.height*bpp*(t.generateMipmaps?4/3:1)*(t.isCubeTexture?6:1);
  }
  function target(rt) {
    if(!rt || seen.has(rt) || !renderer.properties.has(rt)) return;
    seen.add(rt);
    texture(rt.texture);
    const color=rt.texture.type===THREE.HalfFloatType?8:4;
    const depth=rt.depthBuffer?4:0;
    bytes+=rt.width*rt.height*(rt.isWebGLCubeRenderTarget?6:1)*(depth+(color+depth)*rt.samples);
  }
  for(const rt of targets) target(rt);
  for(const t of textures) texture(t);
  scene.traverse(o=>{
    if(o.shadow) target(o.shadow.map);
    if(!o.geometry) return;
    buffer(o.instanceMatrix); buffer(o.instanceColor);
    if(!seen.has(o.geometry)) {
      seen.add(o.geometry);
      buffer(o.geometry.index);
      for(const a of Object.values(o.geometry.attributes)) buffer(a);
    }
    for(const mat of [o.material].flat()) if(mat && !seen.has(mat)) {
      seen.add(mat);
      for(const t of Object.values(mat)) texture(t);
    }
  });
  return bytes;
}

export function profiler(renderer,composer,inspect) {
  const panel=document.createElement('pre');
  panel.id='performance';
  panel.hidden=true;
  document.body.appendChild(panel);
  const gl=renderer.getContext(), info=renderer.info;
  let ext, start, stamp, frames, total, cpu, query, current, sample;
  const timings={}, pending=[];
  function poll() {
    if(!ext) return;
    const invalid=gl.getParameter(ext.GPU_DISJOINT_EXT);
    while(pending.length) {
      const batch=pending[0];
      if(!invalid && !gl.getQueryParameter(batch.at(-1)[1],gl.QUERY_RESULT_AVAILABLE)) break;
      pending.shift();
      for(const cost of Object.values(timings)) delete cost.gpu;
      let sum=0;
      for(const [key,q] of batch) {
        if(!invalid) {
          const ms=gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6;
          sum+=ms;
          timings[key].gpu=ms;
        }
        gl.deleteQuery(q);
      }
      sample=invalid?undefined:sum;
    }
  }
  function mark(key) {
    if(panel.hidden) return;
    const now=performance.now();
    if(current) {
      timings[current].cpu=now-stamp;
      if(query) gl.endQuery(ext.TIME_ELAPSED_EXT);
    }
    current=key;
    stamp=now;
    if(!key) return;
    timings[key]??={};
    if(query) {
      const q=gl.createQuery();
      gl.beginQuery(ext.TIME_ELAPSED_EXT,q);
      query.push([key,q]);
    }
  }
  const names=['Scene + shadows','Lens','Tone','Bloom','Grade','Resolve'];
  composer.passes.forEach((pass,i)=>{
    const render=pass.render.bind(pass);
    pass.render=(...args)=>{
      if(!panel.hidden) mark(names[i]);
      return render(...args);
    };
  });
  return {
    toggle(){
      panel.hidden=!panel.hidden;
      info.autoReset=panel.hidden;
      if(panel.hidden) {
        for(const batch of pending) for(const [,q] of batch) gl.deleteQuery(q);
        pending.length=0;
        return;
      }
      sample=undefined;
      ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
      panel.textContent='F3   ·   Measuring…';
      frames=total=cpu=0;
    },
    begin(dt){
      if(panel.hidden) return;
      for(const cost of Object.values(timings)) delete cost.cpu;
      info.reset();
      poll();
      query=ext && pending.length<3 && frames%8===0?[]:null;
      start=performance.now();
      total+=dt;
      mark('Simulation + sky');
    },
    mark,
    end(){
      if(panel.hidden) return;
      mark(null);
      if(query?.length) pending.push(query);
      cpu+=performance.now()-start;
      frames++;
      if(total<.5) return;
      const {tier,goal,mb,active,bytes,input}=inspect();
      const {calls,triangles}=info.render;
      const {width,height}=input;
      const out=renderer.domElement;
      const metric=sample===undefined?'cpu':'gpu';
      const costs=Object.entries(timings).filter(([,v])=>v[metric]!=null)
        .sort((a,b)=>b[1][metric]-a[1][metric]).slice(0,3);
      panel.textContent=[
        'F3   /   '+tier+'   ·   target '+goal+' fps',
        (frames/total).toFixed(1)+' fps   '+(1000*total/frames).toFixed(1)+' ms/frame',
        'CPU '+(cpu/frames).toFixed(1)+' ms   GPU '+(sample==null?'—':sample.toFixed(1)+' ms'),
        width+'×'+height+' to '+out.width+'×'+out.height,
        calls+' calls   '+triangles.toLocaleString()+' triangles',
        active.toLocaleString()+' active scenery instances',
        'GPU est. '+Math.round(bytes/1048576)+' / '+mb+' MiB',
        'Costliest passes · '+metric.toUpperCase()+' ms',
        ...costs.map(([k,v])=>k.padEnd(20)+v[metric].toFixed(2))
      ].join('\n');
      frames=total=cpu=0;
    }
  };
}
