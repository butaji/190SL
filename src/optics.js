import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

// Reuse the opaque depth buffer. Paired samples cancel the slope of flat roads.
export function addOptics(composer, camera) {
  const target = composer.readBuffer;
  target.depthTexture = new THREE.DepthTexture(target.width, target.height);
  // In Auto the scene can render below output resolution. Resolve the
  // jittered samples into a full-sized history before grading and FXAA.
  let scaled;
  const scenePass=composer.passes[0];
  const drawScene=scenePass.render.bind(scenePass);
  scenePass.render=(renderer,write,read)=>drawScene(renderer,write,scaled||read);
  const pass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, depth: { value: null }, clip: { value: new THREE.Vector2(camera.near,camera.far) },
      previous: { value: null }, history: { value: false }, reprojection: { value: new THREE.Matrix4() },
      sun: { value: new THREE.Vector3() },
      wet: { value: 0 }, lens: { value: new THREE.Vector4() }, up: { value: new THREE.Vector3(0,1,0) },
      pixel: { value: new THREE.Vector2() }, speed: { value: 0 }, focus: { value: 0 }
    },
    vertexShader: 'varying vec2 uv0; void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `
      varying vec2 uv0;
      uniform sampler2D tDiffuse,depth,previous;
      uniform bool history;
      uniform mat4 reprojection;
      uniform vec3 sun;
      uniform vec2 clip,pixel;
      uniform float speed,focus,wet;
      uniform vec4 lens;
      uniform vec3 up;
      float z(vec2 p){
        float d=texture2D(depth,p).x;
        return clip.x*clip.y/(clip.y-d*(clip.y-clip.x));
      }
      // View position at a screen point, and back again.
      vec3 at(vec2 p,float d){return vec3((p*2.-1.+lens.zw)*d/lens.xy,-d);}
      vec2 screen(vec3 p){return .5+.5*(p.xy*lens.xy/-p.z-lens.zw);}
      // A wet road mirrors what stands on it. The road stores its film of
      // water in alpha, so dry pixels and everything else skip the march.
      vec3 puddle(vec3 col,float film,float dist){
        vec3 P=at(uv0,dist), V=normalize(P);
        float n=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
        float a=6.2831853*fract(n*7.13);
        vec3 N=normalize(up+vec3(cos(a),0.,sin(a))*.022*n*(1.6-film));
        vec3 R=reflect(V,N);
        float fres=.02+.98*pow(1.-max(dot(-V,N),0.),5.);
        float t=.1+.012*dist, last=0.;
        P+=N*(.02+.002*dist);
        for(int i=0;i<15;i++){
          vec3 q=P+R*t*(.85+.3*n);
          if(q.z>-.1) break;
          vec2 s=screen(q);
          if(any(greaterThan(abs(s-.5),vec2(.5)))) break;
          float behind=-q.z-z(s);
          if(behind>0. && behind<max(.35,(t-last)*1.5)){
            vec2 e=smoothstep(vec2(.5),vec2(.4),abs(s-.5));
            vec3 hit=min(texture2D(tDiffuse,s).rgb,vec3(12.));
            return mix(col,hit,min(1.,film*fres*2.2)*e.x*e.y*(1.-smoothstep(9.,14.5,float(i)))*.9);
          }
          last=t; t*=1.42;
        }
        return col;
      }
      void main(){
        vec4 source=texture2D(tDiffuse,uv0);
        vec3 col=source.rgb;
        float dist=z(uv0);
        float radius=clamp(.075*dist,.08,1.5);
        vec2 stepUV=pixel*clamp(radius/(dist*pixel.y)*.55,1.,12.);
        float occ=0.;
        for(int i=0;i<6;i++){
          float a=float(i)*2.4;
          vec2 offset=vec2(cos(a),sin(a))*stepUV*(.3+.14*float(i));
          vec2 dz=(dist-vec2(z(uv0+offset),z(uv0-offset)))/radius;
          float concavity=max(0.,dz.x+dz.y-.05);
          occ+=min(concavity,1.)*(1.-smoothstep(.6,1.6,max(abs(dz.x),abs(dz.y))));
        }
        col*=1.-occ*.09*(1.-smoothstep(35.,75.,dist));
        if(wet>.02 && source.a<.98 && dist<110.) col=puddle(col,(1.-source.a)*(1.-smoothstep(70.,110.,dist)),dist);
        vec2 motion=(uv0-.5)*speed*smoothstep(.24,.64,length(uv0-.5))*(1.-smoothstep(45.,140.,dist));
        float blur=focus>0.?smoothstep(3.,26.,abs(dist-focus))*2.25:0.;
        if(blur>.05 || length(motion)>.0001){
          vec3 sum=col;
          for(int i=0;i<6;i++){
            float a=float(i)*1.0472;
            vec2 du=pixel*blur*vec2(cos(a),sin(a))+motion*(float(i)/5.-.5);
            sum+=texture2D(tDiffuse,uv0+du).rgb;
          }
          col=mix(col,sum/7.,.78);
        }
        // Occlusion along a short ray toward the sun.
        vec2 ray=sun.xy-uv0;
        if (sun.z>0. && length(ray)<.65) {
          float light=0.;
          for(int i=0;i<12;i++)
            light+=smoothstep(180.,1200.,z(uv0+ray*(float(i)+.5)/12.));
          col+=vec3(1.,.77,.48)*sun.z*light*.023*(1.-smoothstep(.03,.65,length(ray)));
        }
        if(history){
          vec4 last=reprojection*vec4(uv0*2.-1.,texture2D(depth,uv0).x*2.-1.,1.);
          vec2 uvLast=.5+.5*last.xy/last.w;
          if(last.w>0. && all(lessThan(abs(uvLast-.5),vec2(.5)))){
            // Clamp the reprojected frame to this neighbourhood to reject trails.
            vec3 low=col, high=col;
            for(int i=0;i<4;i++){
              vec2 a=i==0?vec2(1,0):i==1?vec2(-1,0):i==2?vec2(0,1):vec2(0,-1);
              vec3 sampleCol=texture2D(tDiffuse,uv0+a*pixel).rgb;
              low=min(low,sampleCol); high=max(high,sampleCol);
            }
            vec3 old=clamp(texture2D(previous,uvLast).rgb,low,high);
            float weight=.62*(1.-smoothstep(.005,.055,length(uvLast-uv0)));
            col=mix(col,old,weight);
          }
        }
        gl_FragColor=vec4(col,1.);
      }`
  });
  pass.uniforms.depth.value = target.depthTexture;
  composer.addPass(pass);
  const fxaa = new ShaderPass(FXAAShader);
  const temporal = !matchMedia('(pointer: coarse)').matches;
  const previousVP = new THREE.Matrix4(), vp = new THREE.Matrix4();
  const jitter = [[-.375,.125],[.125,.375],[.375,-.125],[-.125,-.375]];
  let frame = 0;
  const u = pass.uniforms;
  const render = pass.render.bind(pass);
  pass.render = (renderer, write, read) => {
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    u.reprojection.value.copy(vp).invert().premultiply(previousVP);
    previousVP.copy(vp);
    render(renderer,write,scaled||read);
    if (temporal) {
      renderer.copyFramebufferToTexture(u.previous.value);
      u.history.value = true;
    }
  };
  const resize = (scale=1) => {
    if(scaled) {scaled.dispose(); scaled=null;}
    if(scale<1) {
      const w=Math.max(1,Math.round(target.width*scale)), h=Math.max(1,Math.round(target.height*scale));
      scaled=new THREE.WebGLRenderTarget(w,h,{type:THREE.HalfFloatType,depthTexture:new THREE.DepthTexture(w,h)});
    }
    const input=scaled||target;
    u.depth.value=input.depthTexture;
    u.history.value = false;
    if (temporal) {
      u.previous.value?.dispose();
      const texture = new THREE.FramebufferTexture(target.width,target.height);
      texture.type = THREE.HalfFloatType;
      texture.minFilter = texture.magFilter = THREE.LinearFilter;
      u.previous.value = texture;
    }
    pass.uniforms.pixel.value.set(1/input.width,1/input.height);
    fxaa.uniforms.resolution.value.set(1/target.width,1/target.height);
  };
  resize();
  return { fxaa, resize, temporal, get history(){return u.previous.value;}, get input(){return scaled||target;}, update(speed, focus, sky, wet=0) {
    camera.updateMatrixWorld();
    u.wet.value = wet;
    u.up.value.set(0,1,0).transformDirection(camera.matrixWorldInverse);
    const sun = u.sun.value.copy(sky.sunDir).transformDirection(camera.matrixWorldInverse);
    if (sun.z < -.35 && sky.sunDir.y>0) {
      sun.applyMatrix4(camera.projectionMatrix);
      sun.set(.5+.5*sun.x,.5+.5*sun.y,Math.max(0,1-sky.sunDir.y)*sky.sun.intensity/4);
    } else sun.z=0;
    if (temporal) {
      const [x,y] = jitter[frame++%4];
      camera.projectionMatrix.elements[8] += 2*x*u.pixel.value.x;
      camera.projectionMatrix.elements[9] += 2*y*u.pixel.value.y;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    const e=camera.projectionMatrix.elements;
    u.lens.value.set(e[0],e[5],e[8],e[9]);
    pass.uniforms.speed.value = Math.min(.028, Math.abs(speed)*.0008);
    pass.uniforms.focus.value = focus;
  }};
}
