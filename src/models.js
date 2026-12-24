// The 190 SL as it left Sindelfingen over the years. Only changes that can be
// seen from outside and that a source dates are here; `has` answers what a
// given car carries.
// Dates come from published production histories; the amber lamps are the least certain:
// wide door chrome 3/1956, larger tail lamps 6/1956, plate lamps moved into the
// rear overriders 7/1957, larger hardtop window 10/1959, recessed boot handle
// 8/1960, amber front indicators 6/1961.
export const MODELS = [
  { id: 'sport', year: 1955, from: 0, name: '1955 Sport', note: 'Racing trim: small screen, no bumpers, no roof', aero: true },
  { id: '1955', year: 1955, from: 1955.4, name: '1955', note: 'First cars: small tail lamps, plain doors' },
  { id: '1956', year: 1956, from: 1956.5, name: '1956', note: 'Large tail lamps, chrome along the doors' },
  { id: '1957', year: 1957, from: 1957.6, name: '1957', note: 'Plate lamps move into the overriders' },
  { id: '1959', year: 1959, from: 1959.8, name: '1959', note: 'Wider rear window in the hardtop' },
  { id: '1960', year: 1960, from: 1960.7, name: '1960', note: 'Recessed boot handle' },
  { id: '1961', year: 1961, from: 1961.5, name: '1961', note: 'Amber front indicators' },
];
export const modelOf = (id) => MODELS.find((m) => m.id === id) || MODELS[3];
export const has = (m) => ({
  aero: !!m.aero, bumpers: !m.aero, overriders: !m.aero && m.from >= 1956,
  doorChrome: m.from >= 1956.2, largeTail: m.from >= 1956.45, plateLamps: m.from < 1957.5, guardLamps: m.from >= 1957.5,
  wideWindow: m.from >= 1959.75, recessed: m.from >= 1960.6, amber: m.from >= 1961.4,
});
