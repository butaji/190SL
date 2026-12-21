import { clamp, lerp } from './util.js';

// Sample the same road as the tyre model, including across the loop seam.
export function pose(road,metres,lane) {
  const u=((metres/2)%road.length+road.length)%road.length, i=Math.floor(u), t=u-i;
  const a=road[i], b=road[(i+1)%road.length];
  const tx=lerp(a.tx,b.tx,t), tz=lerp(a.tz,b.tz,t);
  return {x:lerp(a.x,b.x,t)-tz*lane, y:lerp(a.y,b.y,t)+0.03,z:lerp(a.z,b.z,t)+tx*lane,
    yaw:Math.atan2(tx,tz),pitch:Math.atan((b.y-a.y)/2)};
}

// Optional guided ride. Sample curvature ahead to slow before bends.
// Any driving input immediately hands the current pose and speed back.
export function rideAlong(world,v,dt) {
  const q=world.roadQuery(v.x,v.z);
  if (q.i<0 || q.d>4 || v.damage?.disabled) return false;
  const road=world.road, m=(q.i+q.t)*2;
  const here=pose(road,m,1.68);
  if (Math.cos(v.yaw-here.yaw)<0.6) return false;
  const delta=(a,b)=>Math.atan2(Math.sin(a-b),Math.cos(a-b));
  let target=36;
  for (let j=0;j<110;j+=18) {
    const k=Math.abs(delta(pose(road,m+j+18,0).yaw,pose(road,m+j,0).yaw))/18;
    target=Math.min(target,Math.sqrt(5/Math.max(k,0.001)+8*j));
  }
  target*=1-0.65*(v.damage?.engine || 0);
  const dv=clamp(target-v.vx,-5*dt,3.3*dt);
  v.vx+=dv; v.vy=0; v.ax=dv/Math.max(dt,0.001);
  const lane=lerp(q.side,1.68,1-Math.exp(-dt*1.8));
  const p=pose(road,m+v.vx*dt,lane);
  v.r=delta(p.yaw,here.yaw)/Math.max(dt,0.001);
  v.ay=v.r*v.vx;
  v.x=p.x; v.z=p.z; v.yaw=p.yaw;
  v.hand=0; v.steer=clamp(v.r*2.4/Math.max(1,v.vx)/0.55,-1,1);
  v.gear=v.vx<11?1:v.vx<20?2:v.vx<29?3:4;
  v.rpm=Math.max(820,v.vx*[0,417,276,180,119][v.gear]);
  v.throttle=clamp(0.34+v.ax/5,0,1); v.brake=clamp(-v.ax/5,0,1);
  v.updateSuspension(dt);
  return true;
}

// Place the lens on the road tangent at each shot's own position.
// In a bend the camera follows the road rather than crossing the hillside.
export function director(camera,world,v,metres) {
  const shot = Math.floor(metres/142)%7, t = (metres%142)/142;
  const [ahead,lane,height,fov,lead] = [
    [-6.9,0.25+1.5*t,1.05,48,2.1],                 // low rear tracking
    [8.6,-0.8,0.78,34,0],                          // grille and driver
    [-16,-5.6,8+t*4,40,5],                         // high sweep
    [84-142*t,-6,1.25,clamp(1060/(Math.abs(84-142*t)+9),14,65),0],
    [-4.8,3.7,0.59,52,0.45],                       // wheel and rear wing
    [3.8-7.6*t,-2.8,1.13,56,0],                    // side pass
    [-10,0,2.4,39,4],
  ][shot];
  const p = pose(world.road,metres+ahead,lane);
  const focus = pose(world.road,metres+lead,1.65);
  camera.position.set(p.x,Math.max(p.y,world.heightRaw(p.x,p.z))+height,p.z);
  if (Math.abs(lane)>4) camera.position.y = Math.max(camera.position.y,v.y+2.4);
  // A crest can hide the car from a distant roadside lens.
  for (let k=1; k<=12 && Math.abs(ahead)>12; k++) {
    const t = k/13;
    const ground = world.heightRaw(lerp(p.x,focus.x,t),lerp(p.z,focus.z,t));
    const line = lerp(camera.position.y,focus.y+0.68,t);
    if (ground+0.45>line) camera.position.y += (ground+0.45-line)/(1-t);
  }
  camera.lookAt(focus.x,focus.y+0.68,focus.z);
  camera.fov=fov;
  camera.updateProjectionMatrix();
}
