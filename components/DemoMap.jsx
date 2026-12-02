'use client';

import { useEffect, useRef } from 'react';
import { LAKRISHTE_RING } from '@/lib/lakrishte';
import { CITIES, ZONES, COL, TINT, LBL, PILOT, PILOT_LNGLAT, ll, rectAround, zonesGeoJSON, containsPoint } from '@/lib/demoData';
import { ORTHO_PROTOCOL, ORTHO_CREDIT, orthoBounds, makeOrthoLoader } from '@/lib/ortho';
import { createModelLayer, MODEL_PLACE, MODEL_SIZE } from '@/lib/modelLayer';
import { SEASONS, currentSeason, sunAt, dayRange, hhmm, fromWhere } from '@/lib/sun';
import { interiorFor } from '@/lib/interiors';
import { ngjarje } from '@/lib/stats';
import { parseCsv, markBox, freshness, GRAY_DAYS, SIDES, SIDE_ORDER, BLOCKS, LEVELS, STATUS_LABEL } from '@/lib/facades';

// Vendi real i kullës në hartë (qendra) dhe kontura e planit të saj. Përdoren për kunjën, kamerën
// dhe për të mos vizatuar kutinë e OSM nën model.
const MODEL_LNGLAT = ll(MODEL_PLACE.e, MODEL_PLACE.n);
const MODEL_FOOT = (() => {
  const h = (MODEL_PLACE.heading * Math.PI) / 180, k = MODEL_PLACE.scale;
  const a1 = [Math.sin(h), Math.cos(h)], a2 = [Math.cos(h), -Math.sin(h)];
  const hx = (MODEL_SIZE.x / 2) * k + 3, hz = (MODEL_SIZE.z / 2) * k + 3;
  const pt = (u, v) => ll(MODEL_PLACE.e + u * hx * a1[0] + v * hz * a2[0], MODEL_PLACE.n + u * hx * a1[1] + v * hz * a2[1]);
  return { type: 'Polygon', coordinates: [[pt(-1, -1), pt(1, -1), pt(1, 1), pt(-1, 1), pt(-1, -1)]] };
})();

const eur = (n) => n.toLocaleString('de-DE') + ' €';
const STYLE_URL = 'https://tiles.openfreemap.org/styles/positron';
const H = 3.1; // lartësia e një kati, në metra
const FLOOR_GAP = 0.3; // hapësira horizontale ndërmjet kateve në ndërtesat 3D (që të numërohen katet), në metra
const PITCH = 45; // këndi i kyçur i pamjes (aksonometri); klienti mund ta rrotullojë hartën, por jo ta ngrejë/ulë
const SV_ZOOM = 16; // Street View ofrohet vetëm kur klienti është afër rrugës (zmadhim ≥ 16); nga larg nuk del asgjë
const START = { center: ll(1000, 300), zoom: 12.6, pitch: PITCH, bearing: 0 };
const fc = (features) => ({ type: 'FeatureCollection', features });
const LAK = { type: 'Polygon', coordinates: [LAKRISHTE_RING] };
// Çelësi i Google Maps Embed API (në Vercel: NEXT_PUBLIC_GOOGLE_MAPS_KEY). Pa çelës, Street View hapet në skedë të re.
const GMAPS_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_KEY || '';
// Tabela e fasadave (statuset). Në Vercel: NEXT_PUBLIC_BANESAT_URL = lidhja CSV e Google Sheet-it të publikuar; pa të, përdoret skedari në faqe.
const STALE_COL = '#9aa0a6'; // shenjë e pakonfirmuar (më e vjetër se GRAY_DAYS)
const BANESAT_URL = process.env.NEXT_PUBLIC_BANESAT_URL || '/data/fasadat.csv';

export default function DemoMap() {
  const rootRef = useRef(null);

  useEffect(() => {
    let map, cancelled = false, anim = 0, enterTimer = 0, cleanup = () => {};
    const root = rootRef.current;
    const $ = (s) => root.querySelector(s);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Nëse shfletuesi e rikthen faqen nga memoria (shigjeta ←), harta është ende aty ku ishte.
    const onShow = (ev) => { if (ev.persisted) { try { sessionStorage.removeItem('dv-return'); } catch (e) { /* */ } } };
    window.addEventListener('pageshow', onShow);

    const shown = new Set(['sale', 'rent', 'new', 'none']);
    let selFloor = -1, selected = false, k = 1, entered = false, touched = false, orthoOn = false, orthoReady = true, orthoWarned = false;
    // Modeli 3D i objektit pilot (nga 3ds Max). 'loading' -> 'ready' ose 'failed' (atëherë përdoret kutia nga OSM).
    let modelApi = null, modelState = 'loading', modelStarted = false, loaded = false, lastPick = 0, lastHit = false;
    const pilot = { ...PILOT, fl: 0, placed: false, found: false };
    let cells = [], hl = new Set(), streetCache = null; // qelizat e shënuara nga tabela, qelizat e theksuara, rrugët pranë anëve

    const pilotColor = () => ['case',
      ['all', ['==', selected, true], ['==', ['get', 'fl'], selFloor]], '#ffb000',
      ['!', ['in', 'sale', ['literal', [...shown]]]], '#dedbd4',
      ['==', ['get', 'st'], 'empty'], TINT.sale,
      COL.sale];
    const grayColor = () => (shown.has('none') ? '#e4e1db' : '#efede9');

    const toast = (t) => {
      const el = $('.dv-toast'); el.textContent = t; el.classList.add('show');
      clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 2600);
    };

    (async () => {
      let maplibregl;
      try {
        maplibregl = (await import('maplibre-gl')).default;
        if (cancelled) return;
        // Fotot nga lart: çdo pllakë kalon këtu dhe pritet sipas kufirit të Lakrishtes.
        try { maplibregl.addProtocol(ORTHO_PROTOCOL, makeOrthoLoader(LAKRISHTE_RING)); } catch (e) { orthoReady = false; }
        map = new maplibregl.Map({ container: $('.dv-map'), style: STYLE_URL, ...START, minPitch: PITCH, maxPitch: PITCH, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: true } });
      } catch (e) { $('.dv-fail').style.display = 'grid'; return; }

      const EXT = ['bld-3d', 'pilot-floors'];
      let vec = null; // burimi vektorial i hartës bazë (OpenMapTiles)
      const setK = (v) => {
        k = v;
        EXT.forEach((l) => {
          if (!map.getLayer(l)) return;
          map.setPaintProperty(l, 'fill-extrusion-height', ['*', ['get', 'top'], k]);
          map.setPaintProperty(l, 'fill-extrusion-base', ['*', ['get', 'base'], k]);
        });
      };
      const grow = () => {
        if (reduce) { setK(1); return; }
        cancelAnimationFrame(anim);
        const t0 = performance.now();
        const step = (t) => { const p = Math.min(1, (t - t0) / 1400); setK(1 - Math.pow(1 - p, 3)); if (p < 1) anim = requestAnimationFrame(step); };
        anim = requestAnimationFrame(step);
      };
      const gkey = (c) => c.blk + c.lvl + c.side + c.st + c.fr;
      const colOf = (c) => (c.fr === 'stale' ? STALE_COL : COL[c.st]);
      const lblOf = (c) => (c.fr === 'stale' ? 'Po konfirmohet' : STATUS_LABEL[c.st]);
      // Shenjat ngjyrë mbi fasadat e modelit 3D, sipas tabelës dhe filtrit të statusit.
      // Shenjat e pakonfirmuara (gri) shfaqen vetëm kur filtri "Pa listim" është i ndezur.
      const applyMarks = () => {
        if (!modelApi) return;
        modelApi.setMarks(cells.filter((c) => shown.has(c.fr === 'stale' ? 'none' : c.st)).map((c) => ({ ...markBox(c), ref: c, hl: hl.has(c), color: colOf(c) })));
      };
      const loadFacades = async () => {
        const get = async (u) => { const r = await fetch(u, { cache: 'no-store' }); if (!r.ok) throw new Error(String(r.status)); return parseCsv(await r.text()); };
        try { cells = await get(BANESAT_URL); } catch (e) { try { cells = await get('/data/fasadat.csv'); } catch (e2) { cells = []; } }
        // freskia: më e vjetër se GRAY_DAYS -> gri; më e vjetër se HIDE_DAYS -> nuk shfaqet fare
        cells = cells.map((c) => ({ ...c, fr: freshness(c.conf) })).filter((c) => c.fr !== 'gone');
        if (!cancelled) applyMarks();
      };
      // Kur një objekt është i zgjedhur (paneli hapur), ndërtesat e tjera bëhen të tejdukshme, jo të fshehura, që objekti i analizuar të dallohet.
      // Me X (ose kur hiqet zgjedhja) kthehen në normalitet. Shtresa e modelit 3D vihet përpara ndërtesave të tejdukshme, që kulla të duket përmes tyre
      // (ndryshe ndërtesat e tejdukshme që ndodhen para kullës do ta fshihnin); normalisht vizatohet e fundit, që hijet të bien edhe mbi ndërtesat e tjera.
      const DIM = 0.5;
      let dimmed = false;
      const applyDim = () => {
        if (!map.getLayer('bld-3d')) return;
        map.setPaintProperty('bld-3d', 'fill-extrusion-opacity', selected ? DIM : (orthoOn ? 0.72 : 0.96));
        if (dimmed === selected || !map.getLayer('objekti-3d')) return;
        dimmed = selected;
        try { if (selected) map.moveLayer('objekti-3d', 'bld-3d'); else map.moveLayer('objekti-3d'); } catch (e) { /* renditja e shtresave nuk ndryshoi */ }
      };
      const paint = () => {
        applyMarks();
        if (!map.getLayer('pilot-floors')) return;
        map.setPaintProperty('pilot-floors', 'fill-extrusion-color', pilotColor());
        map.setPaintProperty('bld-3d', 'fill-extrusion-color', grayColor());
        applyDim();
        map.setLayoutProperty('pilot-sel', 'visibility', selected ? 'visible' : 'none');
      };

      // Gjen ndërtesën e OpenStreetMap që përmban pikën e objektit pilot.
      const findPilot = () => {
        if (!vec || modelState !== 'failed') return undefined; // kutia nga OSM përdoret vetëm nëse modeli 3D nuk ngarkohet
        const fs = map.querySourceFeatures(vec, { sourceLayer: 'building' });
        return fs.find((f) => f.geometry && containsPoint(f.geometry, MODEL_LNGLAT));
      };
      const placePilot = (hit) => {
        const geometry = hit ? hit.geometry : rectAround(30, 22);
        const h = (hit && hit.properties && hit.properties.render_height) || 21;
        pilot.fl = Math.max(6, Math.round(h / H));
        pilot.found = !!hit; pilot.placed = true;
        const listed = new Set(pilot.units.map((u) => u.fl));
        const floors = Array.from({ length: pilot.fl }, (_, f) => ({ type: 'Feature', geometry, properties: { fl: f, base: f * H, top: f * H + H - 0.35, st: listed.has(f) ? 'sale' : 'empty' } }));
        map.getSource('pilot').setData(fc(floors));
        map.getSource('pilot-foot').setData(fc([{ type: 'Feature', geometry, properties: {} }]));
      };

      // Modeli 3D ngarkohet vetëm kur klienti hyn në zonë ose afrohet (jo me hapjen e faqes).
      const ensureModel = () => {
        if (modelStarted || !loaded) return;
        modelStarted = true;
        loadFacades();
        (async () => {
          try {
            const api = await createModelLayer(map, maplibregl, PILOT_LNGLAT);
            if (cancelled) return;
            map.addLayer(api.layer);
            modelApi = api; modelState = 'ready'; pilot.found = true; pilot.placed = true;
            applyMarks(); syncBuildings(); applyDim();
            if (sunOn) sunUpdate();
          } catch (e) {
            console.warn('Modeli 3D nuk u ngarkua:', e); modelState = 'failed';
            if (!pilot.placed) { const hit = findPilot(); if (hit) placePilot(hit); }
          }
        })();
      };

      // Vetëm ndërtesat brenda Lakrishtes ngrihen në 3D; jashtë saj harta mbetet e sheshtë (më e qartë dhe më e lehtë).
      const lakB = new Map();
      // Ndërtesat e Lakrishtes i jepen shtresës 3D që të hedhin hije kur dielli real është i ndezur.
      const syncBuildings = () => {
        if (!modelApi) return;
        modelApi.setBuildings([...lakB.entries()].map(([key, arr]) => ({ key, g: arr[0].geometry, h: arr[0].properties.render_height, m0: arr[0].properties.render_min_height, known: arr[0].properties.known })));
      };
      // Çdo ndërtesë ndahet në kate (një vëllim për kat, me hapësirë të vogël ndërmjet), që të dallohet sa kate ka.
      const floorsOf = (g, rh, rmin) => {
        const h = rh != null ? rh : 6, m0 = rmin || 0, span = Math.max(h - m0, 0.5);
        const n = Math.max(1, Math.round(span / H)), fh = span / n;
        return Array.from({ length: n }, (_, i) => ({ type: 'Feature', geometry: g,
          properties: { render_height: h, render_min_height: m0, known: rh != null, fl: n, base: m0 + i * fh, top: m0 + (i + 1) * fh - (i < n - 1 ? FLOOR_GAP : 0) } }));
      };
      const collectLak = () => {
        if (!vec || map.getZoom() < 13.5) return;
        const before = lakB.size;
        map.querySourceFeatures(vec, { sourceLayer: 'building' }).forEach((f) => {
          const g = f.geometry; if (!g || (f.properties && f.properties.hide_3d)) return;
          const r = g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0][0] : null;
          if (!r || !r.length) return;
          let cx = 0, cy = 0; r.forEach((pt) => { cx += pt[0]; cy += pt[1]; }); cx /= r.length; cy /= r.length;
          if (!containsPoint(LAK, [cx, cy]) || containsPoint(g, MODEL_LNGLAT) || containsPoint(g, PILOT_LNGLAT) || containsPoint(MODEL_FOOT, [cx, cy])) return;
          const key = (f.id != null ? f.id : '') + ':' + r.length + ':' + r[0][0].toFixed(6) + ',' + r[0][1].toFixed(6);
          if (!lakB.has(key)) lakB.set(key, floorsOf(g, f.properties.render_height, f.properties.render_min_height));
        });
        if (lakB.size !== before) { map.getSource('lak-bld').setData(fc([...lakB.values()].flat())); syncBuildings(); }
      };

      const wide = () => window.innerWidth > 600;
      // Menytë "perde": qyteti lart, filtrat poshtë. Vetëm një menu e hapur njëherësh.
      const menus = [['.dv-citybtn', '.dv-citymenu'], ['.dv-filterbtn', '.dv-filtermenu']];
      const closeMenus = () => menus.forEach(([b, m]) => { $(m).classList.remove('open'); $(b).setAttribute('aria-expanded', 'false'); });
      const toggleMenu = (b, m) => {
        const open = !$(m).classList.contains('open');
        closeMenus();
        if (open) { $(m).classList.add('open'); $(b).setAttribute('aria-expanded', 'true'); }
      };
      const setCity = (c, zone) => {
        $('.dv-cityname').textContent = c.n;
        $('.dv-zone').textContent = zone ? '› ' + zone : '';
        $('.dv-citymenu').querySelectorAll('[data-c]').forEach((x) => x.setAttribute('aria-current', x.dataset.c === c.n));
      };
      const goCity = (c) => {
        closeMenus();
        if (c.on) { if (entered) leave(); else { root.classList.remove('away'); setCity(c); map.flyTo({ ...START, duration: reduce ? 0 : 2600 }); } return; }
        entered = false; closePanel(); root.classList.remove('entered'); root.classList.add('away'); setCity(c);
        map.flyTo({ center: c.c, zoom: 13.6, pitch: PITCH, bearing: 0, duration: reduce ? 0 : 3000, essential: true });
        toast(`${c.n}: zonat dhe objektet shtohen së shpejti.`);
      };
      const closePanel = () => { $('.dv-panel').classList.remove('open'); selected = false; selFloor = -1; hl = new Set(); paint(); };
      const enter = () => {
        if (entered) return; entered = true; ensureModel();
        root.classList.add('entered'); root.classList.remove('away'); setCity(CITIES[0], 'Lakrishte');
        setK(0);
        map.flyTo({ center: MODEL_LNGLAT, zoom: 16.4, pitch: PITCH, bearing: -22, duration: reduce ? 0 : 3800, essential: true });
        map.once('moveend', () => map.once('idle', () => { collectLak(); if (!pilot.placed) { const hit = findPilot(); if (hit) placePilot(hit); } grow(); }));
      };
      const leave = () => {
        entered = false; closePanel(); setSunMode(false); root.classList.remove('entered', 'away'); setCity(CITIES[0]);
        map.flyTo({ ...START, duration: reduce ? 0 : 2600 });
      };

      // Butonat "Hyr brenda" dhe "Kontakto shitësin" janë të fiksuar poshtë panelit; pjesa tjetër rrëshqet.
      // Brendësia 3D (nga plani 2D i banesës): ngarkohet vetëm kur klikohet "Hyr brenda".
      let interior = null, opening = false;
      const openTour = async (item, msg) => {
        const t = interiorFor(item && item.lloji);
        if (!t) { msg.textContent = 'Brendësia e këtij lloji banese ende nuk është shtuar.'; return; }
        if (interior || opening) return;
        opening = true; msg.textContent = 'Po hapet brendësia…';
        try {
          const { openInterior } = await import('@/lib/interiorViewer');
          if (cancelled) return;
          interior = await openInterior($('.dv-int'), {
            url: t.url, texUrl: t.tex, alphaUrl: t.alpha,
            title: `${pilot.name} · ${t.name} · plan i përafërt (provë)`,
            produktId: new URLSearchParams(window.location.search).get('produkt'), // link si ?produkt=sheen-chair
            onClose: () => { interior = null; msg.textContent = ''; },
          });
          msg.textContent = '';
        } catch (e) { interior = null; msg.textContent = 'Brendësia nuk u hap (duhet WebGL në shfletues). Provo përsëri ose në Chrome/Safari.'; }
        opening = false;
      };
      // Emri i shkurtër i pronës për statistikat (p.sh. "Kulla A · K05 · Veri" ose "Kati 5 · 72 m²").
      const emriProne = (item) => {
        if (!item) return '';
        if (item.blk !== undefined && BLOCKS[item.blk]) return `${BLOCKS[item.blk].name} · ${lvLabel(item.lvl)} · ${SIDES[item.side] ? SIDES[item.side].name : ''}`;
        return `Kati ${item.fl} · ${item.m} m²`;
      };
      const setFoot = (item) => {
        const f = $('.dv-foot');
        f.innerHTML = '<p class="msg"></p><div class="acts"><button class="primary" type="button" data-a="tour">Hyr brenda</button><button type="button" data-a="contact">Kontakto shitësin</button></div>';
        f.querySelector('[data-a=tour]').onclick = () => { ngjarje('Hyr brenda', { objekti: pilot.name, prona: emriProne(item) }); openTour(item, f.querySelector('.msg')); };
        f.querySelector('[data-a=contact]').onclick = () => { ngjarje('Kontakto shitësin', { objekti: pilot.name, prona: emriProne(item) }); f.querySelector('.msg').textContent = 'Në këtë version nuk dërgohet asnjë mesazh. Më vonë kërkesa shkon direkt te shitësi.'; };
      };
      const showUnit = (u, btn) => {
        selected = true; selFloor = u.fl; paint();
        $('.dv-panel').querySelectorAll('.unit').forEach((x) => x.setAttribute('aria-current', x === btn));
        $('.dv-det').innerHTML = `<p class="big">${eur(u.p)}</p>
          <dl><dt>Kati</dt><dd>${u.fl}${pilot.fl ? ' nga ' + pilot.fl : ''}</dd><dt>Struktura</dt><dd>${u.r}</dd><dt>Sipërfaqja</dt><dd>${u.m} m²</dd><dt>Orientimi</dt><dd>${u.o}</dd><dt>Për m²</dt><dd>${eur(Math.round(u.p / u.m))}</dd><dt>Statusi</dt><dd>Në shitje (çmim shembull)</dd></dl>`;
        setFoot(u);
        ngjarje('Listimi u hap', { objekti: pilot.name, prona: emriProne(u) });
      };

      // Rruga më e afërt me secilën anë të objektit (nga emrat e rrugëve të hartës bazë). Kthen null nëse harta s'i ka ngarkuar ende.
      const streetsBySide = () => {
        if (streetCache) return streetCache;
        if (!vec) return null;
        let fs = [];
        try { fs = map.querySourceFeatures(vec, { sourceLayer: 'transportation_name' }); } catch (e) { return null; }
        const [lng0, lat0] = PILOT_LNGLAT, R = 111320, cosL = Math.cos((lat0 * Math.PI) / 180);
        const xy = (c) => [(c[0] - lng0) * R * cosL, (c[1] - lat0) * R];
        const lines = [];
        fs.forEach((f) => {
          const nm = f.properties && (f.properties['name:latin'] || f.properties.name);
          const g = f.geometry;
          if (!nm || !g) return;
          const parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : [];
          parts.forEach((pl) => lines.push({ nm, pts: pl.map(xy) }));
        });
        if (!lines.length) return null;
        const dSeg = (p, a, b) => {
          const vx = b[0] - a[0], vy = b[1] - a[1], L = vx * vx + vy * vy;
          const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / L)) : 0;
          return Math.hypot(p[0] - (a[0] + t * vx), p[1] - (a[1] + t * vy));
        };
        const th = ((90 - MODEL_PLACE.heading) * Math.PI) / 180, kk = MODEL_PLACE.scale, b = BLOCKS.P;
        const toXY = (x, z) => [MODEL_PLACE.e + kk * (x * Math.cos(th) + z * Math.sin(th)), MODEL_PLACE.n + kk * (x * Math.sin(th) - z * Math.cos(th))];
        const out = {};
        SIDE_ORDER.forEach((id) => {
          const sd = SIDES[id], [ta] = sd.tang, probes = [];
          for (let i = 0; i < b.slots; i += 1) {
            const [t0, t1] = ta === 'x' ? b.x : b.z, t = t0 + ((i + 0.5) * (t1 - t0)) / b.slots;
            const n = (sd.axis === 'x' ? (sd.sign > 0 ? b.x[1] : b.x[0]) : (sd.sign > 0 ? b.z[1] : b.z[0])) + sd.sign * 10;
            probes.push(sd.axis === 'x' ? toXY(n, t) : toXY(t, n));
          }
          let best = null;
          lines.forEach((ln) => probes.forEach((p) => {
            for (let i = 0; i < ln.pts.length - 1; i += 1) {
              const d = dSeg(p, ln.pts[i], ln.pts[i + 1]);
              if (!best || d < best.d) best = { d, nm: ln.nm };
            }
          }));
          out[id] = best && best.d < 45 ? best.nm : '';
        });
        streetCache = out;
        return out;
      };

      // Qelizat e tabelës të grupuara: një rresht për kat + anë + status (vendet V1, V2... bashkohen).
      const groups = () => {
        const m = new Map();
        cells.forEach((c) => { const k = gkey(c); if (!m.has(k)) m.set(k, { ...c, slots: [] }); m.get(k).slots.push(c.slot); });
        const lv = (l) => (l[0] === 'K' ? 100 : 0) + Number(l.slice(1));
        return [...m.values()].sort((a, c) => (a.blk === c.blk ? lv(c.lvl) - lv(a.lvl) : a.blk < c.blk ? -1 : 1));
      };
      const lvLabel = (l) => (l[0] === 'K' ? 'Kati ' : 'Podiumi ') + l.slice(1);
      // Detajet e një banese (vendet në një kat dhe anë) dhe butonat e kontaktit.
      // one = paneli i një shenje: objekti, kati dhe ana janë në titull, kështu këtu mbeten vetëm detajet e tjera.
      const detailHtml = (g, one = false) => {
        const sd = SIDES[g.side], [y0, y1] = LEVELS[g.lvl], st = streetsBySide(), rr = st && st[g.side];
        return `${one ? '' : `<p class="big" style="color:${colOf(g)}">${lblOf(g)}</p>`}
          <dl>${one ? '' : `<dt>Objekti</dt><dd>${BLOCKS[g.blk].name}</dd><dt>Kati</dt><dd>${lvLabel(g.lvl)} · ${y0}–${y1} m</dd><dt>Ana</dt><dd>${sd.name} (${sd.bearing}°)</dd>`}<dt>Vendi</dt><dd>${g.slots.map((n) => 'V' + n).join(' + ')}${one ? '' : ' (nga e majta, shikuar nga jashtë)'}</dd>${rr ? `<dt>Rruga</dt><dd>${rr}</dd>` : ''}<dt>Konfirmuar</dt><dd>${g.conf ? new Date(g.conf).toLocaleDateString('de-DE') : 'pa datë'}${g.fr === 'stale' ? ` · më shumë se ${GRAY_DAYS} ditë, shitësi duhet ta konfirmojë` : ''}</dd></dl>`;
      };
      // Kamera drejt objektit (dhe, nëse jepet ana, kthehet drejt fasadës që shikon nga jashtë).
      const fitObject = (side, compact) => {
        const o = { center: MODEL_LNGLAT, zoom: Math.max(map.getZoom(), 17), pitch: PITCH, duration: reduce ? 0 : 900,
          padding: wide() ? { right: 390, top: 0, bottom: 0, left: 0 } : { bottom: window.innerHeight * (compact ? 0.32 : 0.42), top: 0, left: 0, right: 0 } };
        if (side) { const cur = map.getBearing(), want = (SIDES[side].bearing + 180) % 360; o.bearing = cur + (((want - cur + 540) % 360) - 180); }
        map.easeTo(o);
      };
      const showGroup = (g, btn) => {
        selected = true; hl = new Set(cells.filter((c) => gkey(c) === gkey(g))); applyMarks();
        $('.dv-panel').querySelectorAll('.unit').forEach((x) => x.setAttribute('aria-current', x === btn));
        $('.dv-det').innerHTML = detailHtml(g); setFoot(g);
        ngjarje('Listimi u hap', { objekti: pilot.name, prona: emriProne(g) });
        const cur = map.getBearing(), want = (SIDES[g.side].bearing + 180) % 360;
        map.easeTo({ bearing: cur + (((want - cur + 540) % 360) - 180), duration: reduce ? 0 : 900 });
      };
      // Klikimi mbi një shenjë ngjyrë: paneli tregon vetëm atë pronë, jo krejt objektin.
      // Vendet fqinje në të njëjtin kat/anë me të njëjtin status janë e njëjta banesë.
      const openMark = (c) => {
        const same = (x) => x.blk === c.blk && x.lvl === c.lvl && x.side === c.side && x.st === c.st && x.fr === c.fr;
        const run = [c];
        for (let n = c.slot - 1, x; (x = cells.find((y) => same(y) && y.slot === n)); n -= 1) run.unshift(x);
        for (let n = c.slot + 1, x; (x = cells.find((y) => same(y) && y.slot === n)); n += 1) run.push(x);
        const g = { ...c, slots: run.map((x) => x.slot) };
        selected = true; selFloor = -1; hl = new Set(run); paint();
        const p = $('.dv-panel');
        p.innerHTML = `<button class="pmin" type="button" aria-label="Zvogëlo ose zgjero"></button><button class="close" type="button" aria-label="Mbyll">✕</button>
          <div class="pbody"><p class="kick">${pilot.name} · ${BLOCKS[g.blk].name} · ${LEVELS[g.lvl][0]}–${LEVELS[g.lvl][1]} m</p><h2>${lvLabel(g.lvl)} · ${SIDES[g.side].name}</h2>
          <span class="stat" style="background:${colOf(g)}">${lblOf(g)}</span>
          <div class="det dv-det one">${detailHtml(g, true)}</div>
          <button class="more" type="button">Shiko të gjithë objektin</button></div><div class="pfoot dv-foot"></div>`;
        p.classList.remove('min'); p.classList.add('open', 'compact');
        p.querySelector('.close').onclick = closePanel;
        p.querySelector('.pmin').onclick = () => p.classList.toggle('min');
        p.querySelector('.more').onclick = openPanel;
        setFoot(g);
        ngjarje('Listimi u hap', { objekti: pilot.name, prona: emriProne(g) });
        fitObject(g.side, true);
      };
      const openPanel = () => {
        if (!pilot.placed) { const hit = findPilot(); if (hit) placePilot(hit); }
        selected = true; selFloor = -1; hl = new Set(); paint();
        const gs = groups();
        const us = [...pilot.units].sort((a, c) => c.fl - a.fl);
        const p = $('.dv-panel');
        const sts = streetsBySide();
        const streets = sts ? SIDE_ORDER.filter((id) => sts[id]).map((id) => `${SIDES[id].name}: ${sts[id]}`).join(' · ') : '';
        const list = gs.length
          ? gs.map((g, i) => `<button class="unit g" type="button" data-i="${i}"><span>${BLOCKS[g.blk].name}</span><span>${lvLabel(g.lvl)} · ${SIDES[g.side].name}</span><span class="p" style="color:${colOf(g)}">${lblOf(g)}</span></button>`).join('')
          : us.map((u, i) => `<button class="unit" type="button" data-i="${i}"><span>Kati ${u.fl}</span><span>${u.r} · ${u.m} m²</span><span class="p">${eur(u.p)}</span></button>`).join('');
        const cnt = { sale: 0, rent: 0, new: 0, stale: 0 };
        gs.forEach((g) => { cnt[g.fr === 'stale' ? 'stale' : g.st] += 1; });
        const counts = [cnt.sale && `${cnt.sale} në shitje`, cnt.rent && `${cnt.rent} me qira`, cnt.new && `${cnt.new} të reja`, cnt.stale && `${cnt.stale} po konfirmohen`].filter(Boolean).join(' · ');
        p.innerHTML = `<button class="pmin" type="button" aria-label="Zvogëlo ose zgjero"></button><button class="close" type="button" aria-label="Mbyll">✕</button>
          <div class="pbody"><p class="kick">Lakrishte${pilot.found ? (pilot.fl ? ` · ${pilot.fl} kate` : ' · objekt 3D') : ' · modeli 3D po përgatitet'}</p><h2>${pilot.name}</h2>
          <span class="stat" style="background:${gs.length ? 'var(--brand)' : COL.sale}">${gs.length ? `${gs.length} listime` : `${LBL.sale} · ${us.length} banesa`}</span>
          ${gs.length ? `<p class="kick">${counts}</p>` : ''}
          ${streets ? `<p class="kick">Rrugët pranë anëve: ${streets}</p>` : ''}
          <p class="kick">Zgjidh ${gs.length ? 'një listim: fasada e tij ndriçohet në objekt' : 'banesën: kati i saj ndriçohet në objekt'}.</p>
          <div class="units">${list}</div>
          <div class="det dv-det"><p class="kick">Asnjë banesë e zgjedhur.</p></div></div><div class="pfoot dv-foot"></div>`;
        p.classList.remove('min', 'compact'); p.classList.add('open');
        p.querySelector('.close').onclick = closePanel;
        p.querySelector('.pmin').onclick = () => p.classList.toggle('min');
        p.querySelectorAll('.unit').forEach((btn) => { btn.onclick = () => (gs.length ? showGroup(gs[+btn.dataset.i], btn) : showUnit(us[+btn.dataset.i], btn)); });
        ngjarje('Objekti u hap', { objekti: pilot.name });
        fitObject();
      };

      map.on('load', () => {
        const style = map.getStyle();
        const firstSymbol = (style.layers.find((l) => l.type === 'symbol') || {}).id;
        vec = (Object.entries(style.sources).find(([, src]) => src.type === 'vector') || [])[0] || null;
        // Numrat e adresave: të vegjël, gri të tejdukshëm, vetëm nga afër (për orientim te objekti).
        style.layers.filter((l) => l['source-layer'] === 'housenumber').forEach((l) => {
          try {
            map.setLayerZoomRange(l.id, 16, 24);
            map.setLayoutProperty(l.id, 'text-size', 11);
            map.setPaintProperty(l.id, 'text-color', 'rgba(30,33,40,0.85)');
            map.setPaintProperty(l.id, 'text-halo-color', 'rgba(255,255,255,0.7)');
            map.setPaintProperty(l.id, 'text-halo-width', 1);
          } catch (e) { /* stili mund të mos e ketë këtë shtresë */ }
        });
        map.addSource('zones', { type: 'geojson', data: zonesGeoJSON() });
        map.addSource('pilot', { type: 'geojson', data: fc([]) });
        map.addSource('pilot-foot', { type: 'geojson', data: fc([]) });
        // Zona aktive (Lakrishte): sipërfaqe e theksuar që mbetet e dukshme edhe nga afër, kufi i plotë me "shkëlqim".
        map.addLayer({ id: 'zones-fill', type: 'fill', source: 'zones', paint: {
          'fill-color': ['case', ['get', 'on'], '#1f6fd1', '#9d998f'],
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 12, ['case', ['get', 'on'], 0.38, 0.18], 14.2, ['case', ['get', 'on'], 0.24, 0.08], 15.2, ['case', ['get', 'on'], 0.12, 0], 17, ['case', ['get', 'on'], 0.07, 0]] } }, firstSymbol);
        map.addLayer({ id: 'zones-line', type: 'line', source: 'zones', filter: ['!', ['get', 'on']], paint: { 'line-color': '#8a867c', 'line-width': 1.2, 'line-dasharray': [3, 2], 'line-opacity': ['interpolate', ['linear'], ['zoom'], 12, 0.9, 15.2, 0] } }, firstSymbol);
        map.addLayer({ id: 'zone-active-halo', type: 'line', source: 'zones', filter: ['get', 'on'], layout: { 'line-join': 'round' }, paint: { 'line-color': '#1f6fd1', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 8, 16, 14], 'line-opacity': 0.22, 'line-blur': 2 } }, firstSymbol);
        map.addLayer({ id: 'zone-active-line', type: 'line', source: 'zones', filter: ['get', 'on'], layout: { 'line-join': 'round' }, paint: { 'line-color': '#0b4f8a', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 16, 4.5], 'line-opacity': 0.95 } }, firstSymbol);
        // Foto nga lart: burimi dhe shtresa janë gati por të fikura. Asgjë nuk shkarkohet derisa klienti ta ndezë opsionin.
        // Shtresa qëndron mbi hartën bazë dhe poshtë shkrimeve dhe zonës, dhe fotot ngarkohen vetëm brenda kutisë së Lakrishtes.
        if (orthoReady) {
          map.addSource('ortho', { type: 'raster', tiles: [`${ORTHO_PROTOCOL}://{z}/{x}/{y}`], tileSize: 256, minzoom: 12, maxzoom: 18, bounds: orthoBounds(LAKRISHTE_RING), attribution: ORTHO_CREDIT });
          map.addLayer({ id: 'ortho', type: 'raster', source: 'ortho', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 200 } }, 'zones-fill');
        }
        const ext = { 'fill-extrusion-opacity': 0.96, 'fill-extrusion-vertical-gradient': true };
        map.addSource('lak-bld', { type: 'geojson', data: fc([]) });
        map.addLayer({ id: 'bld-3d', type: 'fill-extrusion', source: 'lak-bld', minzoom: 13.5,
          paint: { ...ext, 'fill-extrusion-opacity-transition': { duration: 350, delay: 0 }, 'fill-extrusion-color': grayColor(), 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'base'] } });
        map.addLayer({ id: 'pilot-sel', type: 'line', source: 'pilot-foot', layout: { visibility: 'none' }, paint: { 'line-color': '#ffb000', 'line-width': 3 } }, 'bld-3d');
        map.addLayer({ id: 'pilot-floors', type: 'fill-extrusion', source: 'pilot',
          paint: { ...ext, 'fill-extrusion-color': pilotColor(), 'fill-extrusion-height': ['get', 'top'], 'fill-extrusion-base': ['get', 'base'] } });
        try { map.setLight({ anchor: 'viewport', color: '#ffffff', intensity: 0.38, position: [1.3, 200, 35] }); } catch (e) { /* drita është opsionale */ }

        ZONES.forEach((z) => {
          const el = document.createElement('div'); el.className = 'zl' + (z.on ? ' on' : '');
          el.innerHTML = `<b>${z.n}</b><span>${z.on ? '1 objekt · 4 banesa' : 'së shpejti'}</span>`;
          el.onclick = (ev) => { ev.stopPropagation(); z.on ? enter() : toast(`${z.n}: zona hapet së shpejti.`); };
          new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat(ll(z.x, z.y)).addTo(map);
        });
        loaded = true;
        // Kthimi nga Street View: harta rihapet aty ku ishte klienti.
        let back = null;
        try { back = JSON.parse(sessionStorage.getItem('dv-return') || 'null'); sessionStorage.removeItem('dv-return'); } catch (e) { back = null; }
        if (back && Date.now() - back.t < 3 * 3600 * 1000) {
          touched = true;
          if (back.e) { entered = true; root.classList.add('entered'); setCity(CITIES[0], 'Lakrishte'); }
          map.jumpTo({ center: back.c, zoom: back.z, pitch: back.p, bearing: back.b });
          toast('Mirë se u ktheve në DOMVERSA.');
        } else {
          enterTimer = setTimeout(() => { if (!entered && !touched) enter(); }, 2600);
        }
      });

      // Nëse përdoruesi afrohet vetë, objekti pilot vendoset sapo të ngarkohen ndërtesat.
      map.on('idle', () => {
        collectLak();
        if (map.getZoom() >= 14.5) ensureModel();
        if (pilot.placed || map.getZoom() < 14.5) return;
        const hit = findPilot();
        if (hit) placePilot(hit);
      });

      map.on('mousedown', () => { touched = true; });
      map.on('touchstart', () => { touched = true; });
      map.on('zoom', () => root.classList.toggle('near', map.getZoom() > 14.3));
      const pickAt = (pt) => map.queryRenderedFeatures(pt, { layers: ['pilot-floors', 'bld-3d', 'zones-fill'] });
      // Rrugët e hartës bazë (OpenMapTiles: shtresa 'transportation')
      let roadIds = null;
      const roadLayers = () => roadIds || (roadIds = map.getStyle().layers.filter((l) => l['source-layer'] === 'transportation' && l.type === 'line').map((l) => l.id));
      const roadAt = (pt) => {
        if (map.getZoom() < SV_ZOOM) return undefined;
        const pad = 8;
        return map.queryRenderedFeatures([[pt.x - pad, pt.y - pad], [pt.x + pad, pt.y + pad]], { layers: roadLayers() })[0];
      };
      let svPopup = null;
      // Nëse klienti largohet nga rruga, kartela e Street View mbyllet vetë.
      map.on('zoom', () => { if (svPopup && map.getZoom() < SV_ZOOM) { svPopup.remove(); svPopup = null; } });
      const streetView = (e) => {
        const road = roadAt(e.point);
        if (!road) return false;
        const { lng, lat } = e.lngLat;
        const name = road.properties && (road.properties['name:latin'] || road.properties.name);
        const url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)},${lng.toFixed(6)}`;
        if (svPopup) svPopup.remove();
        const el = document.createElement('div'); el.className = 'sv';
        el.innerHTML = `${name ? `<p class="sv-n">${name}</p>` : ''}` + (GMAPS_KEY
          ? '<button class="primary sv-a" type="button">Shiko Street View</button>'
          : `<a class="primary sv-a" href="${url}" rel="noopener noreferrer">Shiko Street View</a><p class="sv-h">Për t'u kthyer në DOMVERSA, përdor shigjetën ← të shfletuesit ose telefonit.</p>`);
        if (!GMAPS_KEY) el.querySelector('a').onclick = () => {
          try { sessionStorage.setItem('dv-return', JSON.stringify({ c: map.getCenter().toArray(), z: map.getZoom(), p: map.getPitch(), b: map.getBearing(), e: entered, t: Date.now() })); } catch (err) { /* pa ruajtje */ }
        };
        if (GMAPS_KEY) el.querySelector('button').onclick = () => { svPopup.remove(); openSV(lat, lng, name); };
        svPopup = new maplibregl.Popup({ closeButton: true, maxWidth: '260px', offset: 10 }).setLngLat(e.lngLat).setDOMContent(el).addTo(map);
        return true;
      };
      // Street View brenda DOMVERSA-s: harta mbetet poshtë e paprekur, butoni "Kthehu" e mbyll.
      const openSV = (lat, lng, name) => {
        const ov = $('.dv-sv');
        ov.querySelector('.sv-title').textContent = name ? `Street View · ${name}` : 'Street View';
        ov.querySelector('iframe').src = `https://www.google.com/maps/embed/v1/streetview?key=${encodeURIComponent(GMAPS_KEY)}&location=${lat.toFixed(6)},${lng.toFixed(6)}&fov=90&language=sq`;
        ov.classList.add('open'); ov.querySelector('.sv-back').focus();
      };
      const closeSV = () => { const ov = $('.dv-sv'); ov.classList.remove('open'); ov.querySelector('iframe').src = 'about:blank'; };
      $('.dv-sv .sv-back').onclick = closeSV;
      const onKey = (ev) => { if (ev.key === 'Escape') closeSV(); };
      window.addEventListener('keydown', onKey);
      map.on('click', (e) => {
        if (modelApi) { const mk = modelApi.pickMark(e.point); if (mk) { openMark(mk); return; } } // klikim mbi një shenjë ngjyrë: vetëm ajo pronë
        if (modelApi && modelApi.pick(e.point)) { openPanel(); return; } // klikim mbi modelin 3D të objektit pilot
        const fs = pickAt(e.point);
        const f = fs[0], lid = f && f.layer.id;
        if (lid === 'pilot-floors') { openPanel(); return; }
        if (lid === 'bld-3d') { closePanel(); toast(`Ky objekt${f.properties && f.properties.fl ? ` (rreth ${f.properties.fl} kate)` : ''} nuk ka ende banesa në listim.`); return; }
        if (streetView(e)) return;
        if (!f) { closePanel(); return; }
        if (f.properties.n === 'Lakrishte') { if (entered) closePanel(); else enter(); }
        else toast(`${f.properties.n}: zona hapet së shpejti.`);
      });
      map.on('mousemove', (e) => {
        const fs = pickAt(e.point), tip = $('.dv-tip');
        // Mbi modelin 3D (kontrollohet më së shumti një herë në 70 ms, se është punë e rëndë).
        if (modelApi) { const t = performance.now(); if (t - lastPick > 70) { lastPick = t; lastHit = modelApi.pick(e.point); } } else lastHit = false;
        // Kursori bëhet "dorë" mbi rrugë vetëm kur je afër (aty ofrohet Street View).
        map.getCanvas().style.cursor = lastHit || fs.length || roadAt(e.point) ? 'pointer' : '';
        if (!lastHit && (!fs[0] || fs[0].layer.id !== 'pilot-floors')) { tip.style.display = 'none'; return; }
        tip.textContent = `${pilot.name} · ${pilot.units.length} banesa në shitje`;
        tip.style.display = 'block'; tip.style.left = e.point.x + 14 + 'px'; tip.style.top = e.point.y + 14 + 'px';
      });
      map.on('mouseout', () => { $('.dv-tip').style.display = 'none'; });
      map.on('error', (e) => {
        console.warn(e && e.error);
        if (e && e.sourceId === 'ortho' && orthoOn && !orthoWarned) { orthoWarned = true; toast('Fotot nga lart nuk po ngarkohen tani. Provo përsëri pak më vonë.'); }
      });

      // Menyja e qyteteve
      const cm = $('.dv-citymenu');
      cm.innerHTML = CITIES.map((c) => `<button type="button" role="menuitem" data-c="${c.n}"><span>${c.n}</span><small>${c.on ? 'aktive' : 'së shpejti'}</small></button>`).join('');
      cm.querySelectorAll('[data-c]').forEach((btn) => { btn.onclick = () => goCity(CITIES.find((c) => c.n === btn.dataset.c)); });
      $('.dv-citybtn').onclick = (ev) => { ev.stopPropagation(); toggleMenu('.dv-citybtn', '.dv-citymenu'); };
      setCity(CITIES[0]);

      // Menyja e filtrave: Shitje, Qira, Të reja, Pa listim
      const LEG = [['sale', 'Shitje', COL.sale], ['rent', 'Qira', COL.rent], ['new', 'Të reja', COL.new], ['none', 'Pa listim', '#cfcac0']];
      const fm = $('.dv-filtermenu');
      fm.innerHTML = LEG.map(([s, l, c]) => `<button type="button" role="menuitemcheckbox" aria-checked="true" data-s="${s}"><i style="background:${c}"></i><span>${l}</span><b aria-hidden="true">✓</b></button>`).join('')
        + '<div class="sep" role="separator"></div>'
        + `<button type="button" role="menuitemcheckbox" aria-checked="false" data-o="1"${orthoReady ? '' : ' hidden'}><i class="photo"></i><span>Foto nga lart <small>· Lakrishte</small></span><b aria-hidden="true">✓</b></button>`;
      const filterLabel = () => { $('.dv-filtercount').textContent = (shown.size === LEG.length ? 'Të gjitha' : `${shown.size} nga ${LEG.length}`) + (orthoOn ? ' + foto' : ''); };
      // Foto nga lart: ndizet/fiket; ndërtesat 3D bëhen pak të tejdukshme që të duket fotoja poshtë tyre.
      const setOrtho = (on) => {
        if (!map.getLayer('ortho')) return;
        orthoOn = on;
        map.setLayoutProperty('ortho', 'visibility', on ? 'visible' : 'none');
        applyDim();
        fm.querySelector('[data-o]').setAttribute('aria-checked', on);
        root.classList.toggle('ortho-on', on);
        filterLabel();
        if (on && !entered && !root.classList.contains('away')) enter();
      };
      fm.querySelector('[data-o]').onclick = (ev) => { ev.stopPropagation(); setOrtho(!orthoOn); };
      fm.querySelectorAll('[data-s]').forEach((btn) => {
        btn.onclick = (ev) => {
          ev.stopPropagation();
          const s = btn.dataset.s; shown.has(s) ? shown.delete(s) : shown.add(s);
          btn.setAttribute('aria-checked', shown.has(s)); filterLabel(); paint();
        };
      });
      $('.dv-filterbtn').onclick = (ev) => { ev.stopPropagation(); toggleMenu('.dv-filterbtn', '.dv-filtermenu'); };
      filterLabel();
      const onDocClick = (ev) => { if (!ev.target.closest('.dv-citymenu, .dv-filtermenu')) closeMenus(); };
      document.addEventListener('click', onDocClick);
      cleanup = () => { if (interior) interior.close(); document.removeEventListener('click', onDocClick); window.removeEventListener('keydown', onKey); try { maplibregl.removeProtocol(ORTHO_PROTOCOL); } catch (e) { /* */ } };
      $('.dv-enter').onclick = enter;
      // ---------- Insolimi: dielli real gjatë ditës, katër stinët dhe hijet e kullës ----------
      const sunBtn = $('.dv-sunbtn'), sunBox = $('.dv-sun');
      const SLAT = PILOT_LNGLAT[1], SLNG = PILOT_LNGLAT[0];
      const sunSeasons = sunBox.querySelector('.sun-seasons'), sunRangeEl = sunBox.querySelector('.sun-range'), sunTime = sunBox.querySelector('.sun-time'),
        sunInfo = sunBox.querySelector('.sun-info'), sunArc = sunBox.querySelector('.sun-arc'), sunPlayBtn = sunBox.querySelector('.sun-play');
      const PLAY_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg>';
      const PAUSE_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M7 4.5h4v15H7zM13 4.5h4v15h-4z" fill="currentColor"/></svg>';
      let sunOn = false, sunPlay = false, sunRaf = 0, sunT0 = 0, sunMin = 0, baseLight = null;
      let season = currentSeason(), sunRange = dayRange(season, SLAT, SLNG), sunDot = null, sunRay = null;
      const AX = (az) => 24 + ((Math.max(40, Math.min(320, az)) - 40) / 280) * 252; // lindja majtas, jugu në mes, perëndimi djathtas
      const AY = (alt) => 96 - (Math.max(0, alt) / 75) * 80;
      const drawArc = () => {
        const pts = [];
        for (let m = sunRange.rise; m < sunRange.set; m += 10) { const p = sunAt(season, m, SLAT, SLNG); pts.push(AX(p.az).toFixed(1) + ',' + AY(p.alt).toFixed(1)); }
        const e = sunAt(season, sunRange.set, SLAT, SLNG); pts.push(AX(e.az).toFixed(1) + ',' + AY(e.alt).toFixed(1));
        sunArc.innerHTML = '<line class="hz" x1="10" y1="96" x2="290" y2="96"/><path class="path" d="M' + pts.join(' L') + '"/>'
          + [['Lindje', 90], ['Jug', 180], ['Perëndim', 270]].map(([t, a]) => `<text x="${AX(a).toFixed(1)}" y="112" text-anchor="middle">${t}</text>`).join('')
          + '<line class="ray" x1="0" y1="96" x2="0" y2="96"/><circle class="sundot" cx="0" cy="96" r="8"/>';
        sunRay = sunArc.querySelector('.ray'); sunDot = sunArc.querySelector('.sundot');
      };
      const sunUpdate = () => {
        const p = sunAt(season, sunMin, SLAT, SLNG), x = AX(p.az).toFixed(1), y = AY(p.alt).toFixed(1);
        sunTime.textContent = hhmm(sunMin);
        sunRangeEl.value = sunMin;
        if (sunDot) { sunDot.setAttribute('cx', x); sunDot.setAttribute('cy', y); sunRay.setAttribute('x1', x); sunRay.setAttribute('x2', x); sunRay.setAttribute('y1', y); }
        const bs = modelApi && modelApi.buildingStats ? modelApi.buildingStats() : null;
        sunInfo.textContent = `Lindja ${hhmm(sunRange.rise)} · Perëndimi ${hhmm(sunRange.set)} · Lartësia ${Math.round(Math.max(0, p.alt))}° · ${fromWhere(p.az)}`
          + (bs ? ` · Hije nga ${bs.n} ndërtesa (${bs.known} me lartësi të njohur, më e larta ${Math.round(bs.maxH)} m)` : '');
        if (sunOn) {
          const alt = Math.max(p.alt, 0.5);
          if (modelApi) modelApi.setSun(p.az, alt);
          // edhe ndërtesat e tjera në hartë marrin dritën nga i njëjti diell (anët e ndriçuara/të errëta)
          map.setLight({ anchor: 'map', position: [1.5, p.az, 90 - alt], intensity: 0.2 + 0.4 * Math.min(1, Math.sin((alt * Math.PI) / 180) * 1.6), color: alt < 20 ? '#ffe2c2' : '#ffffff' });
        }
      };
      const setSeason = (sn) => {
        const frac = sunRange.set > sunRange.rise && sunMin ? (sunMin - sunRange.rise) / (sunRange.set - sunRange.rise) : 0.5;
        season = sn; sunRange = dayRange(sn, SLAT, SLNG);
        sunMin = Math.round((sunRange.rise + frac * (sunRange.set - sunRange.rise)) / 5) * 5;
        sunRangeEl.min = sunRange.rise; sunRangeEl.max = sunRange.set; sunRangeEl.step = 5;
        sunSeasons.querySelectorAll('[data-season]').forEach((b) => b.setAttribute('aria-checked', b.dataset.season === sn.id));
        drawArc(); sunUpdate();
      };
      const sunStep = (t) => {
        if (!sunPlay) return;
        const dt = Math.min(100, t - sunT0); sunT0 = t;
        sunMin += (dt * (sunRange.set - sunRange.rise)) / 14000; // një ditë e plotë në rreth 14 sekonda
        if (sunMin > sunRange.set) sunMin = sunRange.rise;
        sunUpdate();
        sunRaf = requestAnimationFrame(sunStep);
      };
      const setPlay = (on) => {
        sunPlay = on; cancelAnimationFrame(sunRaf);
        sunPlayBtn.innerHTML = on ? PAUSE_SVG : PLAY_SVG;
        sunPlayBtn.setAttribute('aria-label', on ? 'Ndalo lëvizjen e diellit' : 'Luaj lëvizjen e diellit gjatë ditës');
        if (on) { sunT0 = performance.now(); sunRaf = requestAnimationFrame(sunStep); }
      };
      const setSunMode = (on) => {
        sunOn = on;
        sunBtn.setAttribute('aria-pressed', on);
        sunBox.classList.toggle('open', on);
        setCollapsed(false);
        if (on) { if (!baseLight) baseLight = map.getLight(); closeMenus(); sunUpdate(); }
        else { setPlay(false); if (modelApi) modelApi.setSun(null); if (baseLight) map.setLight(baseLight); }
      };
      sunSeasons.innerHTML = SEASONS.map((sn) => `<button type="button" role="radio" aria-checked="false" data-season="${sn.id}"><b>${sn.n}</b><small>${sn.d}</small></button>`).join('');
      sunSeasons.onclick = (ev) => { const b = ev.target.closest('[data-season]'); if (b) setSeason(SEASONS.find((sn) => sn.id === b.dataset.season)); };
      sunRangeEl.oninput = () => { setPlay(false); sunMin = +sunRangeEl.value; sunUpdate(); };
      sunPlayBtn.onclick = () => setPlay(!sunPlay);
      const sunHide = sunBox.querySelector('.sun-hide');
      const setCollapsed = (c) => {
        sunBox.classList.toggle('collapsed', c);
        sunHide.setAttribute('aria-expanded', !c);
        sunHide.setAttribute('aria-label', c ? 'Shfaq panelin e insolimit' : 'Fshih panelin e insolimit');
      };
      sunHide.onclick = () => setCollapsed(!sunBox.classList.contains('collapsed'));
      sunBtn.onclick = (ev) => { ev.stopPropagation(); setSunMode(!sunOn); };
      setPlay(false); setSeason(season);

      $('.dv-zin').onclick = () => map.zoomIn();
      $('.dv-zout').onclick = () => map.zoomOut();
      $('.dv-north').onclick = () => map.easeTo({ bearing: entered ? -22 : 0, pitch: PITCH, duration: reduce ? 0 : 700 });    })();

    return () => {
      cancelled = true; cancelAnimationFrame(anim); clearTimeout(enterTimer); cleanup(); window.removeEventListener('pageshow', onShow);
      if (map) map.remove();
    };
  }, []);

  return (
    <div className="dv" ref={rootRef}>
      <div className="dv-map" aria-label="Harta 3D e Prishtinës" />
      <header className="top">
        <div className="brand box">
          <b>DOMVERSA</b>
          <button className="citybtn dv-citybtn" type="button" aria-haspopup="menu" aria-expanded="false">
            <span className="dv-cityname">Prishtinë</span><span className="zone dv-zone" /><span className="caret" aria-hidden="true">▾</span>
          </button>
        </div>
      </header>
      <section className="intro box">
        <h1>Prishtina, e ndarë në zona</h1>
        <p>Zgjidh një zonë. Në pilot është hapur Lakrishtja: afrohu dhe ndërtesat ngrihen në 3D. Objektet me banesa në listim kanë ngjyrë. Rrotulloje hartën me dy gishta (ose me butonin e djathtë të miut).</p>
        <button className="primary dv-enter" type="button">Hyr në Lakrishte</button>
      </section>
      <div className="ctl">
        <button className="box dv-sunbtn" type="button" aria-label="Insolimi: dielli dhe hijet gjatë ditës" aria-pressed="false">
          <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="12" cy="12" r="4.2" /><path d="M12 2.5v2.6M12 18.9v2.6M2.5 12h2.6M18.9 12h2.6M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" /></svg>
        </button>
        <button className="box dv-zin" type="button" aria-label="Zmadho">+</button>
        <button className="box dv-zout" type="button" aria-label="Zvogëlo">−</button>
        <button className="box dv-north" type="button" aria-label="Kthe drejtimin">⌂</button>
      </div>
      <div className="box menu citymenu dv-citymenu" role="menu" aria-label="Zgjidh qytetin" />
      <div className="filters">
        <div className="box menu filtermenu dv-filtermenu" role="menu" aria-label="Çka të shfaqet" />
        <button className="box filterbtn dv-filterbtn" type="button" aria-haspopup="menu" aria-expanded="false">
          <span className="dots" aria-hidden="true"><i style={{ background: COL.sale }} /><i style={{ background: COL.rent }} /><i style={{ background: COL.new }} /></span>
          Shfaq: <span className="dv-filtercount">Të gjitha</span> <span className="caret" aria-hidden="true">▾</span>
        </button>
      </div>
      <p className="note">Harta dhe ndërtesat: OpenStreetMap. Kufiri i Lakrishtes është i vizatuar saktë; zonat e tjera janë ende të përafërta. Çmimet e banesave janë shembull.<span className="ortho-credit"> Foto nga lart: {ORTHO_CREDIT}.</span></p>
      <aside className="box dv-panel" aria-live="polite" />
      <aside className="box dv-sun" aria-label="Insolimi: dielli gjatë ditës">
        <button className="sun-hide" type="button" aria-label="Fshih panelin e insolimit" aria-expanded="true"><i aria-hidden="true" /></button>
        <div className="sun-h"><b>Insolimi · dielli</b><span>Lakrishte</span></div>
        <div className="sun-seasons" role="radiogroup" aria-label="Stina" />
        <svg className="sun-arc" viewBox="0 0 300 120" role="img" aria-label="Rruga e diellit nga lindja në perëndim" />
        <div className="sun-row">
          <button className="sun-play" type="button" aria-label="Luaj lëvizjen e diellit gjatë ditës" />
          <input className="sun-range" type="range" aria-label="Ora e ditës" />
          <output className="sun-time" />
        </div>
        <p className="sun-info" />
      </aside>
      <div className="dv-sv" role="dialog" aria-label="Street View">
        <div className="sv-bar">
          <button className="primary sv-back" type="button">← Kthehu te harta</button>
          <span className="sv-title">Street View</span>
          <b className="sv-brand">DOMVERSA</b>
        </div>
        <iframe title="Google Street View" src="about:blank" allowFullScreen loading="lazy" referrerPolicy="no-referrer-when-downgrade" />
      </div>
      <div className="dv-int" role="dialog" aria-label="Brendësia e banesës" />
      <div className="box dv-tip" />
      <div className="box dv-toast" role="status" />
      <div className="dv-fail"><p>Harta 3D nuk u hap në këtë shfletues (duhet WebGL). Provo në Chrome, Safari ose Firefox të përditësuar.</p></div>
    </div>
  );
}
