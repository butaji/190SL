import * as THREE from 'three';
import { canvasTex } from './util.js';

// A single pair of course boards moves on to the next timing point.
export function timingBoards(scene) {
  const group = new THREE.Group();
  const face = new THREE.MeshStandardMaterial({ roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0.32 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x634733 });
  for (const side of [-1, 1]) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.048, 2, 8), wood);
    pole.position.set(side * 4.1, 0.98, 0);
    const sign = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1, 0.055), face);
    sign.position.set(side * 4.1, 1.6, 0);
    pole.castShadow = sign.castShadow = true;
    group.add(pole, sign);
  }
  group.visible = false;
  scene.add(group);
  let previous;
  return rally => {
    group.visible = !!rally && !rally.finished;
    if (!group.visible || rally.target === previous) return;
    const p = previous = rally.target;
    group.position.set(p.x, p.y, p.z);
    group.rotation.y = Math.atan2(-p.tx, -p.tz);
    const finish = rally.gate === rally.count;
    const board = canvasTex(256, 300, ctx => {
      ctx.fillStyle = '#fff4d6'; ctx.fillRect(0,0,256,300);
      ctx.fillStyle = finish ? '#141517' : '#ac2519';
      for (const y of [0,236]) for (let i = 0; i < 16; i++) {
        const row = Math.floor(i / 8);
        if ((row + i) % 2 === 0) ctx.fillRect((i % 8)*32, y + row*32, 32, 32);
      }
      ctx.textAlign = 'center';
      ctx.font = finish ? 'bold 64px Georgia' : 'bold 135px Georgia';
      ctx.fillText(finish ? 'FIN' : String(rally.gate).padStart(2,'0'),128,finish ? 172 : 196);
    });
    face.map?.dispose();
    face.map = face.emissiveMap = new THREE.CanvasTexture(board);
    face.map.colorSpace = THREE.SRGBColorSpace;
  };
}
