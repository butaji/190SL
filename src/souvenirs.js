// Each ribbon contains six souvenirs. The first teaches the pickup radius
// without a steering input, then the ribbons meander between the lanes.
export const tours = [
  { name: 'Corniche', x: -330, z: 375, count: 36, enamel: '#176570' },
  { name: 'Cap Soleil', x: 1080, z: 370, count: 48, enamel: '#a43329' },
  { name: 'Col des Cigales', x: -880, z: -700, count: 60, enamel: '#554279' },
];

export class Collection {
  constructor(road, start, tour) {
    this.tour = tour;
    this.start = start;
    this.magnetStart = -1;
    this.key = '190sl-souvenirs-' + tour.name;
    let saved = '';
    try { saved = localStorage.getItem(this.key) || ''; } catch {}
    this.chain = 0;
    this.previous = -2;
    this.stars = new Set();
    try {
      const marks = localStorage.getItem(this.key+'-stars') || '';
      for (let i=0;i<tour.count/6;i++) if (marks[i]==='1') this.stars.add(i);
    } catch {}
    const lanes = [1.8,1.8,0,-1.65,0.45,1.8,-0.8,-1.8,1.25,0,1.8];
    this.items = Array.from({ length: tour.count }, (_, n) => {
      const group = Math.floor(n / 6), step = n % 6;
      const i = (start + 7 + group * 38 + step * 5) % road.length;
      const p = road[i], t = (1 - Math.cos(Math.PI * step / 5)) / 2;
      const lane = lanes[group] + (lanes[group + 1] - lanes[group]) * t;
      return { i, x: p.x + lane*p.nx, z: p.z + lane*p.nz, y: p.y + 0.03,
        yaw: Math.atan2(p.tx,p.tz), taken: saved[n] === '1', n };
    });
    this.size = road.length;
    this.total = this.items.filter(p => p.taken).length;
  }
  get complete() { return this.total === this.items.length; }
  get resumeIndex() {
    return (this.items.find(p => !p.taken).i - 7 + this.size) % this.size;
  }
  attracts(p) {
    return this.magnetStart >= 0 && p.n >= this.magnetStart && p.n < this.magnetStart+3;
  }
  replay() {
    this.magnetStart = -1;
    for (const p of this.items) p.taken = false;
    this.chain = 0;
    this.total = 0;
    this.save();
  }
  save() {
    try { localStorage.setItem(this.key, this.items.map(p => p.taken ? '1' : '0').join('')); } catch {}
  }
  collect(x, z, v) {
    // Sweep the car along the entire frame so fast passes still count.
    const dx = v.x-x, dz = v.z-z, length2 = dx*dx + dz*dz;
    if (length2 < 1e-9 || length2 > 100 || this.complete) return;
    for (const p of this.items) {
      if (p.taken || Math.abs(p.y-v.y) > 2) continue;
      const t = Math.max(0, Math.min(1, ((p.x-x)*dx + (p.z-z)*dz)/length2));
      if ((p.x-x-dx*t)**2 + (p.z-z-dz*t)**2 > (this.attracts(p) ? 3.8 : 1.45)**2) continue;
      p.taken = true;
      const step = p.n%6;
      this.chain = step===0 ? 1 : p.n === this.previous+1 && this.chain===step ? step+1 : 0;
      this.previous = p.n;
      p.perfect = this.chain===6;
      if (p.perfect) {
        this.magnetStart = p.n+1 < this.items.length ? p.n+1 : -1;
        this.stars.add(Math.floor(p.n/6));
        try {
          const marks = Array.from({length:this.tour.count/6},(_,i)=>this.stars.has(i)?'1':'0');
          localStorage.setItem(this.key+'-stars',marks.join(''));
        } catch {}
      }
      this.total++;
      this.save();
      return p;
    }
  }
}
