// Brendësia 3D e një banese, ndërtuar nga plani 2D i saj (muret, dyert, dritaret).
// Dy pamje: "Brenda" (si turi virtual: qëndron në një pozicion, shikon përreth me zvarritje dhe kalon te pozicioni tjetër
// duke prekur rrethet në dysheme) dhe "Nga lart" (maket me mure të prera).
// Të dhënat janë në public/interior/<lloji>.json (metra; X djathtas, Z poshtë në plan) dhe nxirren nga plani PDF.
// three.js ngarkohet vetëm kur hapet brendësia.

const EYE = 1.6; // lartësia e syve, në metra
const CUT = 1.3; // lartësia e mureve në pamjen nga lart
const SEE = 10; // rrathët shfaqen vetëm deri në këtë largësi (m)
const LOOK_DOWN = -0.3; // pamja fillestare pak nga dyshemeja, që të dalin rrathët

// Pozicionet e kalimit (metra në plan). 'chip' = del edhe në rreshtin e dhomave; 'yaw' = nga shikon kur vjen aty nga rreshti.
// yaw 0 = veri (lart në plan), π/2 = lindje, π = jug, -π/2 = perëndim.
const NODES = [
  { id: 'hyrja', n: 'Hyrja', x: -0.71, z: -5.14, yaw: Math.PI, chip: true },
  { id: 'korr1', n: 'Korridori', x: 0.1, z: -3.6 },
  { id: 'korr3', n: 'Korridori', x: 0.25, z: -0.8 },
  { id: 'korr2', n: 'Korridori', x: 0.1, z: 0.3 },
  { id: 'korrw', n: 'Korridori', x: -2.23, z: 0.3 },
  { id: 'banjo2', n: 'Banjo 2', x: -1.4, z: -0.88, yaw: Math.PI / 2, chip: true },
  { id: 'banjo1', n: 'Banjo 1', x: -3.9, z: 0.0, yaw: -Math.PI / 2, chip: true },
  { id: 'dhoma1', n: 'Dhoma 1', x: -3.21, z: 2.78, yaw: 0, chip: true },
  { id: 'dhoma2', n: 'Dhoma 2', x: -0.37, z: 2.78, yaw: 0, chip: true },
  { id: 'salloniv', n: 'Dhoma e ditës', x: 1.6, z: -2.2 },
  { id: 'kuzhina', n: 'Kuzhina', x: 2.56, z: -3.93, yaw: Math.PI, chip: true },
  { id: 'salloni', n: 'Dhoma e ditës', x: 2.39, z: -0.23, yaw: Math.PI, chip: true },
  { id: 'sallonj', n: 'Dhoma e ditës', x: 2.6, z: 2.2 },
];

export async function openInterior(host, { url, texUrl, alphaUrl, title = '', onClose = () => {} }) {
  const [THREE, G] = await Promise.all([
    import('three'),
    fetch(url).then((r) => { if (!r.ok) throw new Error('Plani i brendësisë nuk u gjet'); return r.json(); }),
  ]);

  host.innerHTML = `
    <canvas class="in-cv"></canvas>
    <div class="in-fade"></div>
    <div class="in-bar"><button class="primary in-x" type="button">← Kthehu te harta</button><div class="in-chips" role="group" aria-label="Shko te dhoma"></div></div>
    <p class="in-title"></p>
    <div class="in-mode" role="group" aria-label="Pamja">
      <button type="button" data-m="fp">Brenda</button><button type="button" data-m="orbit">Nga lart</button><button type="button" class="in-tex" aria-pressed="false">Plani në dysheme</button>
    </div>
    <canvas class="in-mm" width="300" height="360" aria-hidden="true"></canvas>
    <p class="in-hint"></p>
    <div class="in-tip"></div>`;
  host.classList.add('open');
  const $ = (s) => host.querySelector(s);
  const canvas = $('.in-cv');
  $('.in-title').textContent = title;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xf3f1ec);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 300);
  const hemi = new THREE.HemisphereLight(0xffffff, 0xe3dccf, 1.7); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 0.75); sun.position.set(-6, 16, 9); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 45 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.02; scene.add(sun);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xf6f3ed, roughness: 0.95, metalness: 0 });
  const lineMat = new THREE.LineBasicMaterial({ color: 0x6d6a60 });
  const floorMat = new THREE.MeshStandardMaterial({ color: 0xe6e0d3, roughness: 1 });
  const balMat = new THREE.MeshStandardMaterial({ color: 0xc4bfb4, roughness: 1 });
  const glassMat = new THREE.MeshBasicMaterial({ color: 0x8fc7e6, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
  const ceilMat = new THREE.MeshBasicMaterial({ color: 0xf5f2ec, side: THREE.BackSide });
  const textures = [];

  // ---------- ndihmëse gjeometrie
  const shapeOf = (pts) => { const s = new THREE.Shape(); pts.forEach((p, i) => { if (i) s.lineTo(p[0], -p[1]); else s.moveTo(p[0], -p[1]); }); return s; };
  const pip = (pt, poly) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const a = poly[i], b = poly[j];
      if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < ((b[0] - a[0]) * (pt[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  };
  const extrude = (shape, h) => { const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }); g.rotateX(-Math.PI / 2); return g; };
  const addMesh = (parent, geo, mat, { cast = true, recv = true, edges = false } = {}) => {
    const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = recv; parent.add(m);
    if (edges) m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), lineMat));
    return m;
  };
  const box = (parent, x0, z0, x1, z1, y0, y1, mat, opt) => {
    const h = y1 - y0; if (h <= 0.001) return;
    const m = addMesh(parent, new THREE.BoxGeometry(Math.abs(x1 - x0), h, Math.abs(z1 - z0)), mat, opt);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  };
  const clearGroup = (g) => { while (g.children.length) { const o = g.children.pop(); o.traverse((n) => { if (n.geometry) n.geometry.dispose(); }); } };

  // ---------- dyshemeja, balkoni, tavani, plani si teksturë
  const floorGroup = new THREE.Group(); scene.add(floorGroup);
  const flatShape = (pts, mat, y) => {
    const g = new THREE.ShapeGeometry(shapeOf(pts)); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.position.y = y; floorGroup.add(m); return m;
  };
  flatShape(G.floor, floorMat, -0.001); flatShape(G.balcony, balMat, -0.001);
  const ceiling = flatShape(G.floor, ceilMat, G.H + 0.002); ceiling.receiveShadow = false; ceiling.visible = false;
  let overlay = null;
  if (texUrl && alphaUrl) {
    const L = new THREE.TextureLoader(), t = L.load(texUrl), a = L.load(alphaUrl);
    t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; textures.push(t, a);
    const pg = new THREE.PlaneGeometry(G.planW, G.planH); pg.rotateX(-Math.PI / 2);
    overlay = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ map: t, alphaMap: a, alphaTest: 0.5, side: THREE.DoubleSide }));
    overlay.position.y = 0.004; overlay.visible = false; scene.add(overlay);
  } else $('.in-tex').style.display = 'none';

  // ---------- muret dhe hapjet (dyer, dritare)
  const wallGroup = new THREE.Group(); scene.add(wallGroup);
  const outerW = G.walls.filter((w) => !w.hole), holeW = G.walls.filter((w) => w.hole);
  const build = (h) => {
    clearGroup(wallGroup);
    for (const o of outerW) {
      const s = shapeOf(o.pts);
      for (const hl of holeW) if (pip(hl.pts[0], o.pts)) s.holes.push(shapeOf(hl.pts));
      addMesh(wallGroup, extrude(s, h), wallMat, { edges: true });
    }
    for (const op of G.openings) {
      const [a, b] = op.rect, x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), z0 = Math.min(a[1], b[1]), z1 = Math.max(a[1], b[1]);
      const DH = 2.1, SILL = 0.9;
      if (h > DH) box(wallGroup, x0, z0, x1, z1, DH, h, wallMat, { edges: true }); // mbi derë ose dritare
      if (op.kind === 'window') box(wallGroup, x0, z0, x1, z1, 0, Math.min(SILL, h), wallMat, { edges: true }); // nën dritare
      if (op.kind !== 'door') { // xhami
        const y0 = op.kind === 'glass' ? 0 : SILL, y1 = Math.min(DH, h);
        if (y1 > y0) {
          if (op.ax === 'v') { const xm = (x0 + x1) / 2; box(wallGroup, xm - 0.01, z0, xm + 0.01, z1, y0, y1, glassMat, { cast: false, recv: false }); }
          else { const zm = (z0 + z1) / 2; box(wallGroup, x0, zm - 0.01, x1, zm + 0.01, y0, y1, glassMat, { cast: false, recv: false }); }
        }
      }
    }
  };

  // ---------- pamja e lirë ndërmjet dy pozicioneve: jashtë banesës, brenda mureve dhe dritareve = e bllokuar; dyert janë të lira
  const inWall = (x, z) => {
    for (const o of outerW) if (pip([x, z], o.pts) && !holeW.some((h) => pip([x, z], h.pts))) return true;
    return false;
  };
  const inRect = (x, z, r) => x >= Math.min(r[0][0], r[1][0]) && x <= Math.max(r[0][0], r[1][0]) && z >= Math.min(r[0][1], r[1][1]) && z <= Math.max(r[0][1], r[1][1]);
  const blocked = (x, z) => !pip([x, z], G.floor) || inWall(x, z) || G.openings.some((op) => op.kind !== 'door' && inRect(x, z, op.rect));
  const los = (a, b) => {
    const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.04);
    for (let i = 1; i < n; i += 1) { const t = i / n; if (blocked(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) return false; }
    return true;
  };

  // ---------- rrathët e kalimit në dysheme
  const markerGroup = new THREE.Group(); scene.add(markerGroup);
  const ringGeo = new THREE.RingGeometry(0.2, 0.3, 40); ringGeo.rotateX(-Math.PI / 2);
  const dotGeo = new THREE.CircleGeometry(0.11, 24); dotGeo.rotateX(-Math.PI / 2);
  const hitGeo = new THREE.CircleGeometry(0.6, 16); hitGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
  const dotMat = new THREE.MeshBasicMaterial({ color: 0x0b4f8a, transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
  const hitMat = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
  const hitMeshes = [];
  NODES.forEach((nd) => {
    const g = new THREE.Group(); g.position.set(nd.x, 0.03, nd.z); g.visible = false;
    const ring = new THREE.Mesh(ringGeo, ringMat), dot = new THREE.Mesh(dotGeo, dotMat), hit = new THREE.Mesh(hitGeo, hitMat);
    ring.renderOrder = 2; dot.renderOrder = 3; dot.position.y = 0.002; hit.userData.node = nd;
    g.add(ring, dot, hit); markerGroup.add(g); nd.mk = g; hitMeshes.push(hit);
  });

  const cam = { az: 0, pol: 0.8, dist: 19, tx: 0.3, tz: 0.9 };
  const fp = { x: NODES[0].x, z: NODES[0].z, yaw: Math.PI, pitch: LOOK_DOWN, keys: {} };
  let mode = 'fp', cur = NODES[0], travel = null;
  const aspect = () => host.clientWidth / Math.max(1, host.clientHeight);
  const fitDist = () => Math.max(19, 20.5 / aspect());
  const fpFov = () => (aspect() >= 1 ? 72 : Math.min(100, (2 * Math.atan(0.84 / aspect()) * 180) / Math.PI));

  const updateMarkers = () => {
    for (const nd of NODES) {
      const d = Math.hypot(nd.x - cur.x, nd.z - cur.z);
      nd.mk.visible = mode === 'fp' && !travel && nd !== cur && d <= SEE && los(cur, nd);
      nd.mk.scale.setScalar(Math.max(1, d / 3.2));
    }
  };
  const fadeEl = $('.in-fade');
  const cut = (nd) => { // kalim i menjëhershëm (nga rreshti i dhomave), me zbehje të shkurtër
    fadeEl.style.opacity = '1'; travel = { cut: true };
    setTimeout(() => {
      if (closed) return;
      cur = nd; fp.x = nd.x; fp.z = nd.z; if (nd.yaw !== undefined) fp.yaw = nd.yaw; fp.pitch = LOOK_DOWN; travel = null;
      if (mode !== 'fp') setMode('fp'); else updateMarkers();
      fadeEl.style.opacity = '0';
    }, 180);
  };
  const glide = (nd) => { // rrëshqitje e butë drejt një pozicioni që shihet
    const a = { x: fp.x, z: fp.z, yaw: fp.yaw, pitch: fp.pitch };
    travel = { t0: performance.now(), dur: 650, a, b: nd, ty: Math.atan2(nd.x - a.x, -(nd.z - a.z)) };
    updateMarkers();
  };
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const stepTravel = (now) => {
    const tr = travel; if (!tr || tr.cut) return;
    const p = Math.min(1, (now - tr.t0) / tr.dur), e = ease(p);
    fp.x = tr.a.x + (tr.b.x - tr.a.x) * e; fp.z = tr.a.z + (tr.b.z - tr.a.z) * e;
    const dy = ((tr.ty - tr.a.yaw + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
    fp.yaw = tr.a.yaw + dy * ease(Math.min(1, p / 0.6)); fp.pitch = tr.a.pitch + (LOOK_DOWN - tr.a.pitch) * e;
    if (p >= 1) { cur = tr.b; fp.x = cur.x; fp.z = cur.z; travel = null; updateMarkers(); }
  };

  // ↑ = te rrethi përpara (më afër drejtimit të shikimit); ↓ = kthim te pozicioni i mëparshëm
  const hist = [];
  const go = (nd) => { hist.push(cur); if (los(cur, nd)) glide(nd); else cut(nd); };
  const forward = () => {
    let best = null, bs = 1e9;
    for (const nd of NODES) {
      if (!nd.mk.visible) continue;
      const ang = Math.abs(((Math.atan2(nd.x - cur.x, -(nd.z - cur.z)) - fp.yaw + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      const d = Math.hypot(nd.x - cur.x, nd.z - cur.z);
      if (ang < 0.7 && d < bs) { bs = d; best = nd; }
    }
    if (best) go(best);
  };
  const back = () => { const prev = hist.pop(); if (prev) { if (los(cur, prev)) glide(prev); else cut(prev); } };

  const hint = $('.in-hint'), tip = $('.in-tip');
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const showHint = (t) => { hint.textContent = t; hint.style.animation = 'none'; void hint.offsetWidth; hint.style.animation = ''; };
  const setMode = (m) => {
    mode = m; host.dataset.mode = m; tip.style.display = 'none'; canvas.style.cursor = '';
    host.querySelectorAll('.in-mode [data-m]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.m === m)));
    fp.keys = {};
    if (m === 'fp') {
      build(G.H); ceiling.visible = true; hemi.intensity = 2.7; sun.intensity = 0.45;
      camera.fov = fpFov(); showHint(coarse ? 'Zvarrit për të parë përreth · prek një rreth në dysheme për të kaluar' : 'Zvarrit miun për të parë përreth · kliko një rreth në dysheme për të kaluar (ose ↑ përpara, ↓ mbrapa)');
    } else {
      build(CUT); ceiling.visible = false; hemi.intensity = 1.7; sun.intensity = 0.75;
      camera.fov = 38; camera.rotation.set(0, 0, 0);
      Object.assign(cam, { az: 0, pol: 0.8, dist: fitDist(), tx: 0.3, tz: 0.9 });
      showHint(coarse ? 'Zvarrit = rrotullo · dy gishta = zmadho dhe zhvendos' : 'Zvarrit = rrotullo · rrota e miut = zmadho · Shift ose butoni i djathtë = zhvendos');
    }
    camera.updateProjectionMatrix(); updateMarkers();
  };

  // ---------- rreshti i dhomave dhe butonat e pamjes
  const chips = $('.in-chips');
  ['hyrja', 'kuzhina', 'salloni', 'dhoma1', 'dhoma2', 'banjo1', 'banjo2'].map((id) => NODES.find((nd) => nd.id === id)).forEach((nd) => {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = nd.n;
    b.onclick = () => { if (!travel) { hist.push(cur); cut(nd); } };
    chips.appendChild(b);
  });
  host.querySelectorAll('.in-mode [data-m]').forEach((b) => { b.onclick = () => { if (b.dataset.m !== mode) setMode(b.dataset.m); }; });
  const texBtn = $('.in-tex');
  texBtn.onclick = () => { if (!overlay) return; overlay.visible = !overlay.visible; texBtn.setAttribute('aria-pressed', String(overlay.visible)); };

  // ---------- mbyllja
  let closed = false, raf = 0;
  const close = () => {
    if (closed) return; closed = true;
    cancelAnimationFrame(raf); ro.disconnect();
    window.removeEventListener('keydown', onKeyDown, true); window.removeEventListener('keyup', onKeyUp, true); window.removeEventListener('blur', onBlur);
    clearGroup(wallGroup); clearGroup(floorGroup); if (overlay) overlay.geometry.dispose();
    [ringGeo, dotGeo, hitGeo].forEach((g) => g.dispose());
    [wallMat, lineMat, floorMat, balMat, glassMat, ceilMat, ringMat, dotMat, hitMat, overlay && overlay.material].forEach((m) => m && m.dispose());
    textures.forEach((t) => t.dispose());
    renderer.dispose(); try { renderer.forceContextLoss(); } catch (e) { /* */ }
    host.classList.remove('open'); host.innerHTML = ''; delete host.dataset.mode;
    onClose();
  };
  const onKeyDown = (e) => {
    if (e.code === 'Escape') { e.stopPropagation(); close(); return; }
    if (mode !== 'fp') return;
    fp.keys[e.code] = true;
    if (!e.repeat && !travel) { if (e.code === 'ArrowUp') forward(); else if (e.code === 'ArrowDown') back(); }
    if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
  };
  const onKeyUp = (e) => { fp.keys[e.code] = false; };
  const onBlur = () => { fp.keys = {}; };
  window.addEventListener('keydown', onKeyDown, true); window.addEventListener('keyup', onKeyUp, true); window.addEventListener('blur', onBlur);
  $('.in-x').onclick = close;
  $('.in-x').focus();

  // ---------- shikimi me zvarritje, klikimi mbi rrathë, pamja nga lart
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const nodeAt = (cx, cy) => { // rrethi i parë që shihet (muret e fshehin)
    const r = canvas.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1); ray.setFromCamera(ndc, camera);
    const occ = wallGroup.children.filter((o) => o.material !== glassMat);
    const vis = hitMeshes.filter((h) => h.userData.node.mk.visible);
    const hit = ray.intersectObjects([...occ, ...vis], false)[0];
    return hit && hit.object.userData.node ? hit.object.userData.node : null;
  };
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  const ptrs = new Map();
  const pan = (dx, dy) => {
    const k = cam.dist * 0.0016, rx = Math.cos(cam.az), rz = -Math.sin(cam.az), fx = -Math.sin(cam.az), fz = -Math.cos(cam.az);
    cam.tx += (-rx * dx + fx * dy) * k; cam.tz += (-rz * dx + fz * dy) * k;
  };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), b: e.button });
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId);
    if (!p) { // pa shtypur (miu): theksim i rrethit nën kursor
      if (mode === 'fp' && !travel && e.pointerType === 'mouse') {
        const nd = nodeAt(e.clientX, e.clientY); canvas.style.cursor = nd ? 'pointer' : '';
        if (nd) { const r = host.getBoundingClientRect(); tip.textContent = nd.n; tip.style.left = e.clientX - r.left + 14 + 'px'; tip.style.top = e.clientY - r.top + 14 + 'px'; tip.style.display = 'block'; } else tip.style.display = 'none';
      }
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (mode === 'orbit') {
      if (ptrs.size === 1) {
        if (p.b === 2 || p.b === 1 || e.shiftKey) pan(dx, dy);
        else { cam.az -= dx * 0.006; cam.pol = Math.min(1.5, Math.max(0.001, cam.pol - dy * 0.006)); }
      } else if (ptrs.size === 2) {
        const o = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1];
        const d0 = Math.hypot(p.x - o.x, p.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y);
        if (d0 > 0 && d1 > 0) cam.dist = Math.min(60, Math.max(3, (cam.dist * d0) / d1));
        pan(dx / 2, dy / 2);
      }
    } else if (!travel) {
      fp.yaw -= dx * 0.0045; fp.pitch = Math.max(-1.25, Math.min(1.25, fp.pitch + dy * 0.0045));
    }
    p.x = e.clientX; p.y = e.clientY;
  });
  const endPtr = (e) => {
    const p = ptrs.get(e.pointerId); ptrs.delete(e.pointerId);
    if (!p || e.type !== 'pointerup' || mode !== 'fp' || travel) return;
    if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < 7 && performance.now() - p.t0 < 500) { const nd = nodeAt(e.clientX, e.clientY); if (nd) go(nd); }
  };
  canvas.addEventListener('pointerup', endPtr); canvas.addEventListener('pointercancel', endPtr);
  canvas.addEventListener('pointerleave', () => { tip.style.display = 'none'; });
  canvas.addEventListener('wheel', (e) => { if (mode !== 'orbit') return; e.preventDefault(); cam.dist = Math.min(60, Math.max(3, cam.dist * Math.exp(e.deltaY * 0.0012))); }, { passive: false });

  // ---------- harta e vogël (ku jam)
  const mm = $('.in-mm'), mx = mm.getContext('2d');
  const mb = (() => {
    let a = 1e9, b = -1e9, c = 1e9, d = -1e9;
    for (const p of [...G.floor, ...G.balcony]) { a = Math.min(a, p[0]); b = Math.max(b, p[0]); c = Math.min(c, p[1]); d = Math.max(d, p[1]); }
    const pad = 14, sc = Math.min((mm.width - 2 * pad) / (b - a), (mm.height - 2 * pad) / (d - c));
    return { sc, ox: (mm.width - (b - a) * sc) / 2 - a * sc, oz: (mm.height - (d - c) * sc) / 2 - c * sc };
  })();
  const mpt = (p) => [p[0] * mb.sc + mb.ox, p[1] * mb.sc + mb.oz];
  const mpath = (pts) => { mx.beginPath(); pts.forEach((p, i) => { const q = mpt(p); if (i) mx.lineTo(q[0], q[1]); else mx.moveTo(q[0], q[1]); }); mx.closePath(); };
  const drawMM = () => {
    mx.clearRect(0, 0, mm.width, mm.height); mx.fillStyle = 'rgba(255,255,255,.9)'; mx.fillRect(0, 0, mm.width, mm.height);
    mx.fillStyle = '#e6e0d3'; mpath(G.floor); mx.fill(); mx.fillStyle = '#d3cec3'; mpath(G.balcony); mx.fill();
    mx.fillStyle = '#2a2a28'; for (const o of outerW) { mpath(o.pts); mx.fill(); }
    mx.fillStyle = '#e6e0d3'; for (const h of holeW) { mpath(h.pts); mx.fill(); }
    for (const op of G.openings) {
      const a = mpt(op.rect[0]), b = mpt(op.rect[1]); mx.fillStyle = op.kind === 'door' ? '#e6e0d3' : '#8fc7e6';
      mx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]) || 3, Math.abs(b[1] - a[1]) || 3);
    }
    mx.fillStyle = 'rgba(11,79,138,.55)'; for (const nd of NODES) { const q = mpt([nd.x, nd.z]); mx.beginPath(); mx.arc(q[0], q[1], 5, 0, 7); mx.fill(); }
    const q = mpt([fp.x, fp.z]); mx.save(); mx.translate(q[0], q[1]); mx.rotate(fp.yaw);
    mx.fillStyle = 'rgba(224,60,40,.25)'; mx.beginPath(); mx.moveTo(0, 0); mx.arc(0, 0, 60, -Math.PI / 2 - 0.6, -Math.PI / 2 + 0.6); mx.closePath(); mx.fill();
    mx.fillStyle = '#e03c28'; mx.beginPath(); mx.arc(0, 0, 8, 0, 7); mx.fill(); mx.restore();
  };

  // ---------- madhësia dhe cikli i vizatimit
  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h;
    if (mode === 'fp') camera.fov = fpFov();
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize); ro.observe(host);
  resize();
  setMode('fp');
  let t0 = performance.now();
  const frame = () => {
    if (closed) return;
    const now = performance.now(), dt = Math.min(0.05, (now - t0) / 1000); t0 = now;
    if (mode === 'fp') {
      if (fp.keys.ArrowLeft) fp.yaw -= 1.8 * dt;
      if (fp.keys.ArrowRight) fp.yaw += 1.8 * dt;
      stepTravel(now);
      camera.position.set(fp.x, EYE, fp.z); camera.rotation.set(fp.pitch, -fp.yaw, 0, 'YXZ'); drawMM();
    } else {
      const sp = Math.sin(cam.pol), cp = Math.cos(cam.pol);
      camera.position.set(cam.tx + cam.dist * sp * Math.sin(cam.az), cam.dist * cp, cam.tz + cam.dist * sp * Math.cos(cam.az));
      camera.lookAt(cam.tx, 0, cam.tz);
    }
    renderer.render(scene, camera); raf = requestAnimationFrame(frame);
  };
  frame();

  // për testim
  const screen = (id) => { const nd = NODES.find((n) => n.id === id), v = new THREE.Vector3(nd.x, 0.03, nd.z).project(camera), r = canvas.getBoundingClientRect(); return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height]; };
  return { close, _t: { NODES, fp, blocked, los, glide, cut, setMode, screen, getMode: () => mode, getCur: () => cur.id, isTravel: () => !!travel, G } };
}
