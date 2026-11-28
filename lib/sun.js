// Pozita reale e diellit për Prishtinën (formula astronomike e njohur, pa librari).
// Azimuti jepet si busull (0 = veri, 90 = lindje, 180 = jug, 270 = perëndim), lartësia në gradë mbi horizont.

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = RAD * 23.4397;

// Katër stinët: data e fillimit (viti 2026) dhe ora e Kosovës atë ditë (dimër = UTC+1, verë = UTC+2).
export const SEASONS = [
  { id: 'pranvere', n: 'Pranverë', d: '21 mars', date: [2026, 3, 21], off: 1 },
  { id: 'vere', n: 'Verë', d: '21 qershor', date: [2026, 6, 21], off: 2 },
  { id: 'vjeshte', n: 'Vjeshtë', d: '23 shtator', date: [2026, 9, 23], off: 2 },
  { id: 'dimer', n: 'Dimër', d: '21 dhjetor', date: [2026, 12, 21], off: 1 },
];

// Stina e sotme, që të hapet me një stinë të arsyeshme.
export function currentSeason(now = new Date()) {
  const md = (now.getMonth() + 1) * 100 + now.getDate();
  if (md >= 1221 || md < 321) return SEASONS[3];
  if (md < 621) return SEASONS[0];
  if (md < 923) return SEASONS[1];
  return SEASONS[2];
}

// Pozita e diellit në një minutë të ditës lokale (0–1440) të stinës së dhënë.
export function sunAt(season, minute, lat, lng) {
  const [y, m, d] = season.date;
  const t = Date.UTC(y, m - 1, d) + (minute - season.off * 60) * 60000;
  const days = t / DAY_MS - 0.5 + J1970 - J2000;
  const M = RAD * (357.5291 + 0.98560028 * days); // anomalia mesatare
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI; // gjatësia ekliptike
  const dec = Math.asin(Math.sin(OBLIQUITY) * Math.sin(L));
  const ra = Math.atan2(Math.sin(L) * Math.cos(OBLIQUITY), Math.cos(L));
  const H = RAD * (280.16 + 360.9856235 * days) - RAD * -lng - ra; // këndi i orës
  const phi = RAD * lat;
  const alt = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const azSouth = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)); // nga jugu, pozitiv drejt perëndimit
  return { az: (azSouth / RAD + 180 + 360) % 360, alt: alt / RAD };
}

// Lindja dhe perëndimi i diellit (minuta lokale), me kufirin e zakonshëm –0,83°.
export function dayRange(season, lat, lng) {
  let rise = null, set = null;
  for (let min = 0; min <= 1440; min += 1) {
    const up = sunAt(season, min, lat, lng).alt > -0.833;
    if (up && rise === null) rise = min;
    if (up) set = min;
  }
  return { rise, set };
}

export const hhmm = (min) => { const t = Math.round(min); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); };

// "nga ku vjen dielli", p.sh. "nga jugperëndimi"
export function fromWhere(az) {
  const i = Math.round((((az % 360) + 360) % 360) / 45) % 8;
  return ['nga veriu', 'nga verilindja', 'nga lindja', 'nga juglindja', 'nga jugu', 'nga jugperëndimi', 'nga perëndimi', 'nga veriperëndimi'][i];
}
