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
      pixel: { value: new THREE.Vector2() }, shift: { value: new THREE.Vector2() }, speed: { value: 0 }, focus: { value: 0 }
    },
    vertexShader: 'varying vec2 uv0; void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `
      varying vec2 uv0;
      uniform sampler2D tDiffuse,depth,previous;
      uniform bool history;
      uniform mat4 reprojection;
      uniform vec3 sun;
      uniform vec2 clip,pixel;
      // Where this frame's sub-pixel jitter moved the picture. Every read undoes
      // it, so the output stands still and only the sampling points move.
      uniform vec2 shift;
      uniform float speed,focus;
      float z(vec2 p){
        float d=texture2D(depth,p-shift).x;
        return clip.x*clip.y/(clip.y-d*(clip.y-clip.x));
      }
      void main(){
        vec3 col=texture2D(tDiffuse,uv0-shift).rgb;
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
        vec2 motion=(uv0-.5)*speed*smoothstep(.24,.64,length(uv0-.5))*(1.-smoothstep(45.,140.,dist));
        float blur=focus>0.?smoothstep(3.,26.,abs(dist-focus))*2.25:0.;
        if(blur>.05 || length(motion)>.0001){
          vec3 sum=col;
          for(int i=0;i<6;i++){
            float a=float(i)*1.0472;
            vec2 du=pixel*blur*vec2(cos(a),sin(a))+motion*(float(i)/5.-.5);
            sum+=texture2D(tDiffuse,uv0+du-shift).rgb;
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
          vec4 last=reprojection*vec4(uv0*2.-1.,texture2D(depth,uv0-shift).x*2.-1.,1.);
          vec2 uvLast=.5+.5*last.xy/last.w;
          if(last.w>0. && all(lessThan(abs(uvLast-.5),vec2(.5)))){
            // Clamp the reprojected frame to this neighbourhood to reject trails.
            vec3 low=col, high=col;
            for(int i=0;i<4;i++){
              vec2 a=i==0?vec2(1,0):i==1?vec2(-1,0):i==2?vec2(0,1):vec2(0,-1);
              vec3 sampleCol=texture2D(tDiffuse,uv0+a*pixel-shift).rgb;
              low=min(low,sampleCol); high=max(high,sampleCol);
            }
            vec3 old=clamp(texture2D(previous,uvLast).rgb,low,high);
            float weight=.72*(1.-smoothstep(.005,.055,length(uvLast-uv0)));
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
  return { fxaa, resize, temporal, get history(){return u.previous.value;}, get input(){return scaled||target;}, update(speed, focus, sky) {
    u.clip.value.set(camera.near,camera.far);
    camera.updateMatrixWorld();
    const sun = u.sun.value.copy(sky.sunDir).transformDirection(camera.matrixWorldInverse);
    if (sun.z < -.35 && sky.sunDir.y>0) {
      sun.applyMatrix4(camera.projectionMatrix);
      sun.set(.5+.5*sun.x,.5+.5*sun.y,Math.max(0,1-sky.sunDir.y)*sky.sun.intensity/7.4);
    } else sun.z=0;
    // the steady view, before jitter: history lives in this frame of reference
    vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    if (temporal) {
      const [x,y] = jitter[frame++%4];
      u.shift.value.set(x*u.pixel.value.x,y*u.pixel.value.y);
      camera.projectionMatrix.elements[8] += 2*x*u.pixel.value.x;
      camera.projectionMatrix.elements[9] += 2*y*u.pixel.value.y;
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    }
    pass.uniforms.speed.value = Math.min(.028, Math.abs(speed)*.0008);
    pass.uniforms.focus.value = focus;
  }};
}
