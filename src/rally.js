// The road spline is sampled every two metres. Keep distances relative to the
// stage start so a run across the end of the closed spline behaves normally.
export const STAGES = [
  { name: 'Corniche', x: -330, z: 375, metres: 1000, gold: 43 },
  { name: 'Cap Soleil', x: 1080, z: 370, metres: 1400, gold: 65 },
  { name: 'Col des Cigales', x: -880, z: -700, metres: 1600, gold: 97 },
];

export function stamp(seconds) {
  const ticks = Math.round(seconds * 100);
  return Math.floor(ticks / 6000) + ':' + (ticks % 6000 / 100).toFixed(2).padStart(5, '0');
}

export function bestTime(stage, weather) {
  try { return Number(localStorage.getItem('190sl-time-' + stage.name + '-' + weather)) || null; }
  catch { return null; }
}

export class Rally {
  constructor(world, stage, start, weather) {
    this.world = world;
    this.stage = stage;
    this.start = start;
    this.weather = weather;
    this.best = bestTime(stage, weather);
    this.elapsed = 0;
    this.gate = 1;
    this.count = stage.metres / 200;
    this.running = false;
    this.finished = false;
    this.distance = 0;
    this.penalty = 0;
    this.direction = '';
    this.cooldown = 0;
  }

  index(metres) {
    const n = this.world.road.length;
    return (this.start + Math.round(metres / 2) + n) % n;
  }

  get target() { return this.world.road[this.index(this.gate * 200)]; }
  get total() { return this.elapsed + this.penalty; }

  recover(vehicle) {
    const point = Math.max(0, Math.min(this.distance, this.gate * 200 - 20));
    vehicle.placeOnRoad(this.index(point));
    if (this.running) this.penalty += 3;
  }

  update(dt, vehicle) {
    if (this.finished) return;
    if (!this.running && Math.abs(vehicle.vx) < 0.2) return;
    this.running = true;
    this.elapsed += dt;
    this.cooldown -= dt;
    const q = this.world.roadQuery(vehicle.x, vehicle.z);
    const impact = this.cooldown <= 0 && vehicle.impacts.some(hit => hit.v > 2.5);
    if (impact) { this.penalty += 2; this.cooldown = 1.5; }
    if (q.i < 0) { this.direction = 'Return to road'; return; }
    const n = this.world.road.length;
    this.distance = 2 * (((q.i + q.t - this.start + 1.5 * n) % n) - n / 2);
    const remaining = this.gate * 200 - this.distance;
    const facing = Math.sin(vehicle.yaw) * q.tx + Math.cos(vehicle.yaw) * q.tz;
    this.direction = '';
    if (remaining < -5) this.direction = 'Missed · B to reset';
    else if (q.d > 4.3) this.direction = 'Return to road';
    else if (facing < 0 || vehicle.vx < -1) this.direction = 'Wrong way';
    else if (remaining <= 0 && vehicle.vx > 0) {
      if (this.gate < this.count) {
        this.gate++;
        return 'Split ' + stamp(this.total) + (impact ? ' · +2s' : '');
      }
      this.finished = true;
      this.medal = this.total <= this.stage.gold ? 'Gold' : this.total <= this.stage.gold * 1.25 ? 'Silver' : 'Bronze';
      this.record = !this.best || this.total < this.best;
      if (this.record) {
        try { localStorage.setItem('190sl-time-' + this.stage.name + '-' + this.weather, String(this.total)); } catch {}
      }
      return this.medal + ' · ' + stamp(this.total) + (this.record ? ' · New best' : '');
    }
    if (impact) return 'Impact · +2s';
  }

  // Give advance warning of the next bend, looking further ahead at speed.
  paceNote(speed) {
    if (this.direction) return this.direction;
    const road = this.world.road, here = road[this.index(this.distance)];
    for (let d = 20; d <= Math.max(60, speed * 4); d += 10) {
      const p = road[this.index(this.distance + d)];
      const turn = Math.atan2(p.tx * here.tz - p.tz * here.tx, p.tx * here.tx + p.tz * here.tz);
      if (Math.abs(turn) > 0.28) return (turn > 0 ? '↰ Left' : '↱ Right') + ' · ' + d + ' m';
    }
    return (this.gate === this.count ? 'Finish' : 'Gate ' + this.gate + '/' + this.count) +
      ' · ' + Math.max(0, Math.ceil(this.gate * 200 - this.distance)) + ' m';
  }
}
