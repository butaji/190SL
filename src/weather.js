import * as THREE from 'three';

// Shared world-space inputs for fabric, leaves, water and rain.
export const wind = { value: new THREE.Vector2(2, -2) };
export const elapsed = { value: 0 };

export const drift = { value: new THREE.Vector2() };

export function sway(shader, strength) {
  Object.assign(shader.uniforms, { wind, elapsed });
  shader.vertexShader = 'uniform vec2 wind; uniform float elapsed;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>', `#include <begin_vertex>
    vec3 base = instanceMatrix[3].xyz;
    float gust = sin(elapsed * 2.2 + dot(base.xz,vec2(.46,.24)) + position.x);
    vec3 breeze = vec3(wind.x,0.,wind.y);
    vec2 localWind = vec2(dot(normalize(instanceMatrix[0].xyz),breeze),dot(normalize(instanceMatrix[2].xyz),breeze));
    transformed.xz += localWind * ${strength} * (0.64 + 0.36 * gust) * max(position.y,0.0);`);
}

export function updateWind(dt, raining) {
  elapsed.value += dt;
  const t = elapsed.value;
  const angle = -1.1 + Math.sin(t*.083)*1.22 + .25*Math.sin(t*.71);
  const speed = 3.3 + 1.2*Math.sin(t*1.38) + Math.sin(t*.48) + Number(raining)*5;
  wind.value.set(Math.cos(angle)*speed, Math.sin(angle)*speed);
  drift.value.addScaledVector(wind.value,dt);
}
