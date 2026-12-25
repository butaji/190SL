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
