// The only spotlights are the headlamps. This gives them the light of a real
// reflector and fluted lens in place of a plain cone. It has to be the first
// module to run: the shadow library takes its own copy of the lighting code as it
// loads, and would otherwise bring the plain cone back.
import * as THREE from 'three';

const at = 'light.color = spotLight.color * spotAttenuation;', chunk = THREE.ShaderChunk.lights_pars_begin;
if (!chunk.includes(at)) console.warn('headlamp profile: chunk has changed');
THREE.ShaderChunk.lights_pars_begin = chunk.replace(at, `
      // wide but flat: above the horizon the light dies away
      float rise = dot( spotLight.direction - light.direction, viewMatrix[ 1 ].xyz );
      float spread = mix( 1.0, 0.34, smoothstep( 0.03, 0.11, rise ) ) * mix( 1.0, 0.16, smoothstep( 0.10, 0.34, rise ) );
      // most of it goes far down the road and little to the ground close by, so the
      // lit patch fades in from the bumper instead of burning white there
      light.color = spotLight.color * spread * pow( spotAttenuation, 2.0 ) * mix( 0.03, 1.0, smoothstep( 0.0, 22.0, lightDistance ) );`);

// The tip of a cone or the middle of a cap can have no direction of its own:
// its normal has no length, and dividing by it turns the pixel into a white
// spark. Such a point simply faces the viewer.
{
  const chunk = THREE.ShaderChunk, plain = 'vec3 normal = normalize( vNormal );';
  if (!chunk.normal_fragment_begin.includes(plain)) console.error('normal chunk changed: guard not applied');
  chunk.normal_fragment_begin = chunk.normal_fragment_begin.replace(plain,
    'vec3 normal = dot( vNormal, vNormal ) > 1e-6 ? normalize( vNormal ) : normalize( vViewPosition );');
}
// The same on a sliver of a triangle under a bump map: seen edge on it has no
// area, and the relief comes out as nothing divided by nothing.
{
  const chunk = THREE.ShaderChunk, plain = 'return normalize( abs( fDet ) * surf_norm - vGrad );';
  if (!chunk.bumpmap_pars_fragment.includes(plain)) console.error('bump chunk changed: guard not applied');
  chunk.bumpmap_pars_fragment = chunk.bumpmap_pars_fragment.replace(plain,
    'vec3 bent = abs( fDet ) * surf_norm - vGrad; float size = dot( bent, bent ); return size > 1e-30 ? bent * inversesqrt( size ) : surf_norm;');
}
