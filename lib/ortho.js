// Foto nga lart (ortofoto), vetëm brenda Lakrishtes.
// Ideja: harta kërkon vetëm pllakat që shihen në ekran, dhe këtu çdo pllakë pritet sipas kufirit të zonës.
// Pllakat jashtë zonës nuk shkarkohen fare, kështu faqja mbetet e lehtë.

export const ORTHO_PROTOCOL = 'dvortho';

// Burimi i fotove (Esri ka foto të vërteta deri në nivelin 18 mbi Lakrishte; niveli 19 është bosh). Mund të ndërrohet në Vercel (NEXT_PUBLIC_ORTHO_URL) pa prekur kodin,
// p.sh. kur të kemi ortofoton zyrtare ose një shërbim me licencë. Formati: https://…/{z}/{x}/{y}
export const ORTHO_URL = process.env.NEXT_PUBLIC_ORTHO_URL
  || 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const ORTHO_CREDIT = process.env.NEXT_PUBLIC_ORTHO_CREDIT || 'Esri, Maxar, Earthstar Geographics';

// Gjatësia/gjerësia gjeografike -> koordinata pllake (Web Mercator, si në çdo hartë me pllaka)
export const tileX = (lng, z) => ((lng + 180) / 360) * 2 ** z;
export const tileY = (lat, z) => {
  const s = Math.sin((lat * Math.PI) / 180);
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z;
};

// [perëndim, jug, lindje, veri] i unazës: jashtë kësaj kutie nuk kërkohet asnjë pllakë.
export function orthoBounds(ring) {
  const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

// Segmenti (a→b) prek katrorin [0,1]×[0,1]? (Liang–Barsky)
function segHitsBox(ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const p = [-dx, dx, -dy, dy], q = [ax, 1 - ax, ay, 1 - ay];
  let t0 = 0, t1 = 1;
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) { if (q[i] < 0) return false; continue; }
    const r = q[i] / p[i];
    if (p[i] < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
    else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}

// Si e mbulon zona pllakën (z, x, y):
//  'in'   = pllaka është krejt brenda zonës (përdoret ashtu siç është)
//  'edge' = kufiri i zonës e kalon pllakën (pritet)
//  'out'  = pllaka është krejt jashtë zonës (nuk shkarkohet)
export function tileCover(ring, z, x, y) {
  const p = ring.map(([lng, lat]) => [tileX(lng, z) - x, tileY(lat, z) - y]);
  const n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n];
    if (segHitsBox(a[0], a[1], b[0], b[1])) return 'edge';
  }
  // Kufiri nuk e prek pllakën: ose është krejt brenda, ose krejt jashtë. E vendos qendra e pllakës.
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if ((yi > 0.5) !== (yj > 0.5) && 0.5 < ((xj - xi) * (0.5 - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside ? 'in' : 'out';
}

// Funksioni që MapLibre e thërret për çdo pllakë foto. Vetëm në shfletues (përdor canvas dhe fetch).
export function makeOrthoLoader(ring) {
  const S = 256;
  let blank = null;
  const toPng = (cv) => new Promise((resolve, reject) => {
    cv.toBlob((b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error('png'))), 'image/png');
  });
  return async (params, abortController) => {
    const m = /(\d+)\/(\d+)\/(\d+)/.exec(params.url.replace(/^[^:]+:\/\//, ''));
    if (!m) throw new Error('ortho: adresë e pavlefshme');
    const z = +m[1], x = +m[2], y = +m[3];
    const cover = tileCover(ring, z, x, y);
    if (cover === 'out') {
      if (!blank) { const cv = document.createElement('canvas'); cv.width = cv.height = 1; blank = await toPng(cv); }
      return { data: blank.slice(0) };
    }
    const url = ORTHO_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y);
    const res = await fetch(url, { signal: abortController.signal });
    if (!res.ok) throw new Error('ortho: ' + res.status);
    const buf = await res.arrayBuffer();
    if (cover === 'in') return { data: buf };
    const bmp = await createImageBitmap(new Blob([buf]));
    const cv = document.createElement('canvas'); cv.width = cv.height = S;
    const ctx = cv.getContext('2d');
    ctx.beginPath();
    ring.forEach(([lng, lat], i) => {
      const px = (tileX(lng, z) - x) * S, py = (tileY(lat, z) - y) * S;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    });
    ctx.closePath(); ctx.clip();
    ctx.drawImage(bmp, 0, 0, S, S);
    if (bmp.close) bmp.close();
    return { data: await toPng(cv) };
  };
}
