import { clamp } from './util.js';

// Game calibration, not crash-test data. Normal impact energy drives crush.
// A narrow obstacle concentrates the load. Sliding speed drives abrasion only.
export function crush(speed, width) {
  const concentration = width < 1.3 ? 1.22 : 1;
  return clamp((speed*speed - 4)*concentration / 420, 0, 1.65);
}

export function intact() {
  return { hits: [], pull: 0, engine: 0, structure: 0, wheels: [0,0,0,0],
    mounts: {}, detached: [], disabled: '' };
}

// Coordinates are in the body frame. Positive z is forward, positive x left.
export function damageSystems(state, x, z, energy, width) {
  const lost = [];
  const narrow = width < 1.3;
  function stress(key, load) {
    if (state.detached.includes(key) || load <= 0) return;
    state.mounts[key] = (state.mounts[key] || 0) + load;
    if (state.mounts[key] >= 1) {
      lost.push(key);
      state.detached.push(key);
    }
  }
  const front = z > 1.55, rear = z < -1.43;
  state.structure += energy*(front || rear ? 0.64 : 0.87);
  if (front) state.engine += energy*(1.18-0.45*Math.abs(x));
  if (front || rear) {
    const end = front ? 'front' : 'rear';
    stress(end, energy*1.65);
    for (const side of [-1,1]) {
      const lateral = Math.abs(x-side*0.67);
      const exposure = clamp(1-lateral/(narrow ? 1.03 : 1.48),0,1);
      stress(end+side,energy*2.55*exposure);
    }
  }
  if (x > 0.38 && Math.abs(z-0.62)<0.72) stress('mirror',energy*4);
  for (let i=0;i<4;i++) {
    const side = i%2 ? -1 : 1;
    const axle = i<2 ? 1.47 : -0.93;
    const lateral = Math.abs(x-side*0.72);
    const reach = clamp(1-lateral/(narrow ? 0.72 : 1.14),0,1)
      * clamp(1-Math.abs(z-axle)/1.65,0,1);
    const load = energy*reach;
    state.wheels[i] = Math.min(1.5,state.wheels[i]+load);
    if (i<2) state.pull = clamp(state.pull+side*load*0.16,-0.24,0.24);
    stress('wheel'+i,load/0.91);
  }
  state.disabled = state.wheels.some(w => w>=0.91) ? 'Wheel torn off' :
    state.engine >= 0.94 ? 'Engine failure' :
    state.wheels.some(w => w>=0.73) ? 'Suspension collapsed' :
    state.structure >= 1.12 ? 'Chassis failure' : '';
  return lost;
}
