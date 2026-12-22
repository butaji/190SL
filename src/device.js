// What this machine can take. Small machines (tablets, phones, few cores or
// little memory) download compact textures and build a lighter scene; the
// quality level that Auto settled on is remembered for the next visit.
const KEY = '190sl-device';
const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
const nav = typeof navigator !== 'undefined' ? navigator : {};
let saved = {};
try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* private mode */ }

export const lite = touch || (nav.hardwareConcurrency || 8) <= 4 || (nav.deviceMemory || 8) <= 4;
export const savedLevel = Number.isInteger(saved.level) && saved.level >= 0 && saved.level < 4 ? saved.level : null;
export function rememberLevel(level) {
  if (saved.level === level) return;
  saved.level = level;
  try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* private mode */ }
}
// 'tex/hd/sunset.jpg' -> 'tex/lite/hd/sunset.webp' on small machines
export const texURL = (url) => (lite ? url.replace(/^tex\//, 'tex/lite/').replace(/\.\w+$/, '.webp') : url);
