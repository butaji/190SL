// A travel diary. Each completed set of six reveals one note, even out of order.
const notes = [
  [
    'You said we’d share the croissant. I found the evidence on your scarf.',
    'We missed the ferry by a minute. Best minute of the summer.',
    'The baker waved us down. We’d left the map in his bread basket.',
    'There was sand in the glovebox for three winters after that swim.',
    'I can still hear you singing the trumpet part.',
    'I kept our café receipt. Two coffees, one croissant, a whole morning.'
  ], [
    'You picked the lemon with the leaf still on. It rode on the dash.',
    'The man at the market taught us to say “just one”. We bought twelve.',
    'We named every boat in the harbour after someone we missed.',
    'Your straw hat sailed farther than any of them.',
    'The lighthouse blinked twice. You flashed the headlights back.',
    'We saved a bottle for the people who pulled us out of the sand.',
    'We danced on the quay until the fishermen needed it back.',
    'I still cut a lemon open when I want to be there again.'
  ], [
    'You tucked lavender behind the mirror. The whole car smelled of June.',
    'A goat had the right of way. Then came the rest of the family.',
    'We turned the engine off to hear the cicadas.',
    'We got lost in a village with only two streets.',
    'The old woman at the fountain drew the way home on my hand.',
    'We took the other road.',
    'The air grew cold. You tied your scarf around both our hands.',
    'From the last bend we could see the sea again.',
    'I folded a sprig into the map to mark this spot.',
    'Years later, the map still opens here.'
  ]
];
// Each ribbon contains six souvenirs. The first teaches the pickup radius
// without a steering input, then the ribbons meander between the lanes.
export const tours = [
  { name: 'Corniche', kind: 'croissant', title: 'Croissants', notes: notes[0], x: -330, z: 375, count: 36, enamel: '#176570' },
  { name: 'Cap Soleil', kind: 'lemon', title: 'Menton lemons', notes: notes[1], x: 1080, z: 370, count: 48, enamel: '#a43329' },
  { name: 'Col des Cigales', kind: 'lavender', title: 'Lavender', notes: notes[2], x: -880, z: -700, count: 60, enamel: '#554279' },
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
      return { i, kind: step === 5 ? 'champagne' : tour.kind, x: p.x + lane*p.nx, z: p.z + lane*p.nz, y: p.y + (p.bank || 0) * lane + 0.03,
        yaw: Math.atan2(p.tx,p.tz), taken: saved[n] === '1', n };
    });
    this.cards = new Set();
    let cards = '';
    try { cards = localStorage.getItem(this.key+'-cards') || ''; } catch {}
    for (let i=0;i<tour.count/6;i++) {
      if (cards[i]==='1' || this.stars.has(i) || this.setComplete(i)) this.cards.add(i);
    }
    this.size = road.length;
    this.total = this.items.filter(p => p.taken).length;
  }
  setComplete(i) {
    return this.items.slice(i*6,i*6+6).every(p=>p.taken);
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
    try {
      localStorage.setItem(this.key, this.items.map(p => p.taken ? '1' : '0').join(''));
      localStorage.setItem(this.key+'-cards',Array.from({length:this.items.length/6},(_,i)=>this.cards.has(i)?'1':'0').join(''));
    } catch {}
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
      const group = Math.floor(p.n/6);
      p.postcard = this.setComplete(group) ? group : null;
      if (p.postcard !== null) this.cards.add(group);
      this.total++;
      this.save();
      return p;
    }
  }
}
