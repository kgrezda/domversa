// Fasadat e objektit pilot si TABELË: çdo qelizë = një kat + një anë + një vend (V1, V2, ...) mbi fasadë.
// Tabela (public/data/fasadat.csv, ose Google Sheet i publikuar si CSV) mban vetëm statuset.
// Gjeometria (kutitë e kullave, nivelet e kateve) është këtu, e matur nga modeli GLB.
// Koordinatat janë ato të modelit: metra, X dhe Z horizontale, Y lart, baza te y = 0.

// Katër anët e objektit. 'axis' + 'sign' = boshti dhe kahu i normales nga jashtë.
// Orientimi i busullës del nga MODEL_PLACE.heading = 139.5 (boshti +X shikon nga juglindja).
// 'tang' = kahu që pamësi shikon nga e djathta kur qëndron përballë fasadës nga jashtë (V1 është majtas, V2 në mes, ...).
export const SIDES = {
  VL: { name: 'Verilindje', short: 'VL', bearing: 49.5, axis: 'z', sign: -1, tang: ['x', -1] },
  JL: { name: 'Juglindje', short: 'JL', bearing: 139.5, axis: 'x', sign: 1, tang: ['z', -1] },
  JP: { name: 'Jugperëndim', short: 'JP', bearing: 229.5, axis: 'z', sign: 1, tang: ['x', 1] },
  VP: { name: 'Veriperëndim', short: 'VP', bearing: 319.5, axis: 'x', sign: -1, tang: ['z', 1] },
};
export const SIDE_ORDER = ['VL', 'JL', 'JP', 'VP'];

// Nivelet: kodi -> [nga, deri] në metra. Podiumi P0..P4 (0-20 m), kullat K1..K19 (nga 20 m).
const towerLevels = {};
for (let i = 1; i <= 18; i += 1) towerLevels['K' + i] = [20 + 3 * (i - 1), 20 + 3 * i];
towerLevels.K19 = [74, 80];
export const LEVELS = { P0: [0, 5], P1: [5, 9], P2: [9, 13], P3: [13, 17], P4: [17, 20], ...towerLevels };

// Blloqet: kutia në plan (x, z), numri i vendeve për anë.
export const BLOCKS = {
  A: { name: 'Kulla A', x: [-22.75, -2.23], z: [-26.54, -1.93], slots: 3 },
  B: { name: 'Kulla B', x: [0.84, 25.05], z: [5.58, 26.09], slots: 3 },
  P: { name: 'Podiumi', x: [-25.39, 25.39], z: [-26.53, 26.54], slots: 6 },
};

export const STATUS_LABEL = { sale: 'Në shitje', rent: 'Me qira', new: 'E re (në ndërtim)' };

// Freskia e listimit: çdo rresht ka datën "Konfirmuar më". Pa konfirmim të ri shenja bëhet gri dhe pastaj fshihet.
export const GRAY_DAYS = 7;  // pas kaq ditësh pa konfirmim: gri ("po konfirmohet")
export const HIDE_DAYS = 28; // pas kaq ditësh: fshihet nga harta

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

// "S", "shitje", "Q", "qira", "E", "e re" ... -> 'sale' | 'rent' | 'new' | null
export function parseStatus(v) {
  const s = strip(v).toUpperCase();
  if (!s) return null;
  if (s.startsWith('RENT')) return 'rent';
  if (s[0] === 'S') return 'sale';
  if (s[0] === 'Q') return 'rent';
  if (s[0] === 'E' || s.startsWith('RE') || s[0] === 'N') return 'new';
  return null;
}

// "2026-11-29" ose "29.11.2026" (edhe 29/11/2026, dita së pari) -> milisekonda UTC; ndryshe null
export function parseDate(v) {
  const s = strip(v);
  if (!s) return null;
  let y, mo, d, m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; } else {
    m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/);
    if (!m) return null;
    d = +m[1]; mo = +m[2]; y = +m[3];
  }
  const t = Date.UTC(y, mo - 1, d);
  return Number.isFinite(t) ? t : null;
}

// conf: undefined = tabela nuk ka kolonën e datës (nuk ndiqet freskia); null = pa datë (pa konfirmim); numër = data.
export function freshness(conf, now = Date.now()) {
  if (conf === undefined) return 'ok';
  if (conf === null) return 'stale';
  const days = Math.floor((now - conf) / 86400000); // ditë të plota
  return days > HIDE_DAYS ? 'gone' : days > GRAY_DAYS ? 'stale' : 'ok';
}

const SIDE_BY_NAME = Object.fromEntries(SIDE_ORDER.map((id) => [strip(SIDES[id].name).toLowerCase(), id]));

// CSV i thjeshtë (me thonjëza). Kthen listën e qelizave të shënuara.
export function parseCsv(text) {
  const rows = [];
  let row = [], cur = '', q = false;
  const src = String(text || '').replace(/^﻿/, '');
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cur += '"'; i += 1; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (c !== '\r') cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  const head = (rows.shift() || []).map((h) => strip(h).toLowerCase());
  const ix = (n) => head.indexOf(n);
  const ib = ix('blloku'), ik = ix('kodi'), ia = ix('ana'), ic = ix('konfirmuar me');
  const il = ix('lloji'); // opsionale: lloji i banesës (p.sh. E1) për brendësinë 3D
  if (ib < 0 || ik < 0 || ia < 0) return [];
  const out = [];
  rows.forEach((r) => {
    const blk = strip(r[ib]).toUpperCase(), lvl = strip(r[ik]).toUpperCase();
    const side = SIDE_BY_NAME[strip(r[ia]).toLowerCase()];
    const b = BLOCKS[blk];
    if (!b || !LEVELS[lvl] || !side) return;
    const conf = ic >= 0 ? parseDate(r[ic]) : undefined;
    // Kullat kanë vetëm V1..V3; podiumi V1..V6.
    for (let s = 1; s <= b.slots; s += 1) {
      const col = ix('v' + s);
      const st = col >= 0 ? parseStatus(r[col]) : null;
      if (st) out.push({ blk, lvl, side, slot: s, st, conf, lloji: il >= 0 ? strip(r[il]).toUpperCase() : '' });
    }
  });
  return out;
}

// Kutia e hollë që vendoset pak jashtë fasadës për një qelizë: qendra dhe përmasat në koordinata të modelit.
export function markBox(m, off = 0.22, gap = 0.18) {
  const b = BLOCKS[m.blk], sd = SIDES[m.side], [y0, y1] = LEVELS[m.lvl];
  const [ta, ts] = sd.tang; // boshti dhe kahu i tangjentes
  const rng = { x: b.x, z: b.z };
  const [t0, t1] = rng[ta];
  const w = (t1 - t0) / b.slots;
  // V1 është majtas për pamësin: nëse tangjentja ecën drejt vlerave që rriten, majtas = vlera e vogël.
  const a = ts > 0 ? t0 + (m.slot - 1) * w : t1 - (m.slot - 1) * w;
  const tc = ts > 0 ? a + w / 2 : a - w / 2;
  const nc = sd.sign > 0 ? rng[sd.axis][1] + off / 2 : rng[sd.axis][0] - off / 2;
  const c = { x: 0, y: (y0 + y1) / 2, z: 0 }, s = { x: 0, y: y1 - y0 - gap, z: 0 };
  c[ta] = tc; s[ta] = w - gap;
  c[sd.axis] = nc; s[sd.axis] = off;
  return { c: [c.x, c.y, c.z], s: [s.x, s.y, s.z] };
}
