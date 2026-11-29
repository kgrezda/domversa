// Shtresë e personalizuar e MapLibre që vizaton modelin 3D (GLB) me three.js.
// Modeli (public/models/objekti.glb): metra, Y lart, baza te y=0, qendra e planit te (0,0),
// i rreshtuar sipas boshteve të ndërtesës. Është thjeshtuar nga modeli i 3ds Max (2,2 MB në vend të 76 MB).

export const MODEL_URL = '/models/objekti.glb';

// Vendosja në hartë (vlera të rregulluara nga pronari më 28 nëntor 2026). Paneli i rregullimit (?rregullo=1) u hoq; ndodhet në historinë e Git (commit 41acaea).
//  heading = drejtimi i boshtit +X të modelit, në gradë si busulla (0 = veri, 90 = lindje, nga veriu në drejtim të akrepave)
//  e, n    = zhvendosje në metra nga pika e objektit pilot (lindje +, veri +)
//  ground  = sa metra nga baza e modelit priten "nën tokë"
//  scale   = shkalla (1 = përmasat reale të modelit)
//  sunAz   = nga cili drejtim vjen dielli, në gradë busulle (180 = jug, 270 = perëndim)
//  sunAlt  = lartësia e diellit mbi horizont, në gradë (sa më i ulët, aq më të gjata hijet)
export const MODEL_PLACE = { heading: 139.5, e: -14.5, n: 78, ground: 0, scale: 1.081, sunAz: 245, sunAlt: 38 };

// Përmasat e planit të modelit në metra (x, z), për të gjetur ku shtrihet kulla në hartë.
export const MODEL_SIZE = { x: 50.77, z: 53.09 };

const D2R = Math.PI / 180;

export async function createModelLayer(map, maplibregl, lngLat, place0 = MODEL_PLACE, url = MODEL_URL) {
  // three.js ngarkohet vetëm kur duhet (jo me hapjen e faqes).
  const THREE = await import('three');
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const gltf = await new GLTFLoader().loadAsync(url);
  const model = gltf.scene;

  const clip = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  // Një material gri për krejt modelin (njëlloj me ndërtesat e tjera), me prerje nën nivelin e tokës.
  const mat = new THREE.MeshLambertMaterial({ color: 0xe4e1db, flatShading: true, side: THREE.DoubleSide, clippingPlanes: [clip] });
  // Modeli GLB është thjeshtuar pa normale (vektorët që tregojnë nga ku "shikon" çdo faqe). Pa to, shaderi i hijes del NaN dhe
  // modeli nuk merr asnjë hije (as nga ndërtesat e tjera, as nga vetja); hedh hije mbi tokë, por nuk i pranon. Këtu i llogarisim.
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (o.geometry && !o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    o.material = mat; o.castShadow = true; o.receiveShadow = true;
  });
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);

  const scene = new THREE.Scene();
  scene.add(model);
  const amb = new THREE.AmbientLight(0xffffff, 1.9);
  scene.add(amb);
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  scene.add(sun, sun.target);
  const camera = new THREE.Camera();

  const place = { ...MODEL_PLACE, ...place0 };

  // Hijet: dielli ka drejtim real (busull), kamera e hijes mbulon vetëm kullën; një plan i tejdukshëm në tokë i merr hijet.
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() * 0.5 * 1.15;
  // Në fillim nuk ka asnjë hije (vetëm ngjyrat e statusit mbi kullë). Hijet ndizen vetëm kur klienti shtyp diellin (setSun).
  sun.castShadow = false;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 10, far: 1800 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.5;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(1600, 1600),
    new THREE.ShadowMaterial({ color: 0x0b1020, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.renderOrder = 1;
  floor.visible = false; // plani i hijes në tokë shfaqet vetëm me diellin e ndezur
  scene.add(floor);

  // Ndërtesat e tjera të Lakrishtes hedhin dhe marrin hije kur dielli real (insolimi) është i ndezur.
  // Vizatohen vetëm si "hije": materiali nuk jep ngjyrë, vetëm errëson aty ku bie hija, mbi ndërtesën e hartës poshtë.
  const bGroup = new THREE.Group();
  bGroup.visible = false;
  scene.add(bGroup);
  const bMat = new THREE.ShadowMaterial({ color: 0x0b1020, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const bMeshes = new Map();
  const bStats = { n: 0, known: 0, maxH: 0 }; // sa ndërtesa hedhin hije, sa kanë lartësi të njohur, më e larta (m)

  // lng/lat -> koordinata të modelit (x, z), me shkallën dhe drejtimin e vendosjes
  const toLocal = (c) => {
    const R = 111320, cosL = Math.cos(lngLat[1] * D2R), th = (90 - place.heading) * D2R;
    const e = ((c[0] - lngLat[0]) * R * cosL - place.e) / place.scale, n = ((c[1] - lngLat[1]) * R - place.n) / place.scale;
    return [e * Math.cos(th) + n * Math.sin(th), e * Math.sin(th) - n * Math.cos(th)];
  };
  // list = [{ key, g: GeoJSON Polygon/MultiPolygon, h: lartësia (m), m0: lartësia e bazës (m) }]; shtohen vetëm ato që s'janë shtuar më parë.
  const setBuildings = (list) => {
    let added = 0;
    (list || []).forEach((b) => {
      if (bMeshes.has(b.key) || !b.g) return;
      const polys = b.g.type === 'Polygon' ? [b.g.coordinates] : b.g.type === 'MultiPolygon' ? b.g.coordinates : [];
      const meshes = [];
      polys.forEach((rings) => {
        try {
          const pts = (r) => r.map((c) => { const [x, z] = toLocal(c); return new THREE.Vector2(x, -z); });
          const shape = new THREE.Shape(pts(rings[0]));
          rings.slice(1).forEach((hole) => shape.holes.push(new THREE.Path(pts(hole))));
          const m0 = b.m0 || 0, depth = Math.max(((b.h != null ? b.h : 6) - m0) / place.scale, 0.3);
          const mesh = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false }), bMat);
          mesh.rotation.x = -Math.PI / 2; // forma shtrihet drejt Y lart
          mesh.position.y = m0 / place.scale;
          mesh.castShadow = true; mesh.receiveShadow = true; mesh.renderOrder = 1;
          bGroup.add(mesh); meshes.push(mesh);
        } catch (e) { /* kontura e dëmtuar: kalohet */ }
      });
      bMeshes.set(b.key, meshes); added += meshes.length;
      bStats.n += 1; if (b.known) bStats.known += 1; bStats.maxH = Math.max(bStats.maxH, b.h != null ? b.h : 6);
    });
    if (added) { shadowDirty(); map.triggerRepaint(); }
  };

  // Shenjat e fasadës (nga tabela): kuti të tejdukshme pak jashtë fasadës, me ngjyrë sipas statusit.
  // Nuk hedhin hije dhe nuk hyjnë te klikimi i modelit (pick kontrollon vetëm 'model').
  const marks = new THREE.Group();
  marks.renderOrder = 2;
  scene.add(marks);
  const markMats = new Map();
  const markMat = (color) => {
    if (!markMats.has(color)) markMats.set(color, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide }));
    return markMats.get(color);
  };
  // Shenja e zgjedhur (hl) pulson me ngjyrën e vet (blu shitje, e kuqe qira, vjollcë e re) për disa sekonda,
  // që të dihet për cilën pronë bëhet fjalë, pastaj mbetet më e ndezur se të tjerat, me kontur të bardhë.
  const hlMats = new Map();
  const hlMat = (color) => {
    if (!hlMats.has(color)) hlMats.set(color, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    return hlMats.get(color);
  };
  const edgeMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95 });
  let pulseUntil = 0;
  // list = [{ c: [x, y, z], s: [gjerësi, lartësi, thellësi], color: '#rrggbb', hl: true/false, ref }]
  const setMarks = (list) => {
    while (marks.children.length) { const o = marks.children.pop(); o.geometry.dispose(); }
    (list || []).forEach((m) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(m.s[0], m.s[1], m.s[2]), m.hl ? hlMat(m.color) : markMat(m.color));
      mesh.position.set(m.c[0], m.c[1], m.c[2]);
      mesh.renderOrder = 2;
      mesh.userData.ref = m.ref;
      marks.add(mesh);
      if (m.hl) {
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), edgeMat);
        edges.position.copy(mesh.position); edges.renderOrder = 3; edges.raycast = () => {};
        marks.add(edges);
      }
    });
    pulseUntil = (list || []).some((m) => m.hl) ? performance.now() + 8000 : 0;
    map.triggerRepaint();
  };
  const shadowDirty = () => { if (renderer) renderer.shadowMap.needsUpdate = true; };
  // realSun = dielli real i insolimit (ndryshon fuqinë e dritës dhe të hijes sipas lartësisë); përndryshe drita e zakonshme e hartës.
  let realSun = false;
  const clamp01 = (v) => Math.max(0, Math.min(1, v));
  // Kamera e hijes: vetëm kulla (e imët) ose gjithë lagjja rreth saj (kur dielli real është i ndezur dhe ndërtesat e tjera hedhin hije).
  const shadowQuality = () => {
    const maxTex = renderer ? renderer.capabilities.maxTextureSize : 4096;
    const size = realSun ? (maxTex >= 8192 ? 4096 : 2048) : 2048, r = realSun ? 350 : radius;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 10, far: realSun ? 2500 : 1800 });
    sun.shadow.camera.updateProjectionMatrix();
  };
  const updateSun = () => {
    const az = place.sunAz * D2R, alt = place.sunAlt * D2R, th = (90 - place.heading) * D2R;
    if (realSun) {
      const k = clamp01(Math.sin(alt) * 1.6), warm = 1 - clamp01(place.sunAlt / 25);
      sun.intensity = 1.8 * k;
      sun.color.setRGB(1, 1 - 0.18 * warm, 1 - 0.38 * warm); // drita bëhet e ngrohtë kur dielli është i ulët
      amb.intensity = 1.0 + 0.9 * clamp01(Math.sin(alt) * 2.2);
      floor.material.opacity = 0.38 * k;
    } else {
      sun.intensity = 1.8; sun.color.setRGB(1, 1, 1); amb.intensity = 1.9; floor.material.opacity = 0.38;
    }
    bMat.opacity = floor.material.opacity;
    const E = Math.cos(alt) * Math.sin(az), N = Math.cos(alt) * Math.cos(az), U = Math.sin(alt);
    // nga busulla (lindje, veri, lart) në boshtet e vetë modelit
    const lx = E * Math.cos(th) + N * Math.sin(th), lz = E * Math.sin(th) - N * Math.cos(th);
    const dist = realSun ? 900 : 300; // me ndërtesat e tjera, dielli vendoset më larg që t'i mbulojë të gjitha
    sun.position.set(center.x + lx * dist, center.y + U * dist, center.z + lz * dist);
    sun.target.position.copy(center);
    sun.updateMatrixWorld(); sun.target.updateMatrixWorld();
    shadowDirty();
  };
  const mc = maplibregl.MercatorCoordinate.fromLngLat(lngLat, 0);
  const mpu = mc.meterInMercatorCoordinateUnits(); // sa njësi mercator është një metër në këtë vend
  const rotX = new THREE.Matrix4().makeRotationX(Math.PI / 2); // Y lart (glTF) -> Z lart (mercator)
  let renderer = null;
  let inv = null; // e anasjellta e matricës së fundit, për klikimin mbi model

  const layer = {
    id: 'objekti-3d',
    type: 'custom',
    renderingMode: '3d',
    onAdd(m, gl) {
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      renderer.localClippingEnabled = true;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false; // modeli është i palëvizshëm: hijet llogariten një herë (dhe kur ndryshon dielli/drejtimi)
      renderer.shadowMap.needsUpdate = true;
    },
    render(gl, arg) {
      if (!renderer) return;
      // MapLibre 4 e jep matricën direkt; versionet e reja e kanë brenda një objekti.
      const raw = arg && typeof arg.length === 'number' ? arg : arg && arg.defaultProjectionData && arg.defaultProjectionData.mainMatrix;
      if (!raw) return;
      const s = mpu * place.scale;
      const rotY = new THREE.Matrix4().makeRotationY((90 - place.heading) * D2R);
      const l = new THREE.Matrix4()
        .makeTranslation(mc.x + place.e * mpu, mc.y - place.n * mpu, 0)
        .scale(new THREE.Vector3(s, -s, s))
        .multiply(rotX)
        .multiply(rotY);
      camera.projectionMatrix.fromArray(raw).multiply(l);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      inv = camera.projectionMatrixInverse.clone();
      renderer.resetState();
      renderer.setViewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      const now = performance.now(), pulsing = pulseUntil > now;
      const op = pulsing ? 0.2 + 0.75 * (0.5 + 0.5 * Math.sin((now / 1000) * 2 * Math.PI * 1.3)) : 0.9;
      hlMats.forEach((m) => { m.opacity = op; });
      renderer.render(scene, camera);
      if (pulsing) map.triggerRepaint();
    },
    onRemove() { if (renderer) { renderer.dispose(); renderer = null; } },
  };

  const apply = () => { clip.constant = -place.ground; floor.position.y = place.ground + 0.12; updateSun(); map.triggerRepaint(); };
  apply();

  // A është shtypur modeli në këtë pikë të ekranit (px)? exact=false: vetëm kutia (më e shpejtë).
  const pick = (pt, exact = true) => {
    if (!inv || !renderer) return false;
    const el = map.getCanvas();
    const nx = (pt.x / el.clientWidth) * 2 - 1, ny = 1 - (pt.y / el.clientHeight) * 2;
    const a = new THREE.Vector3(nx, ny, -1).applyMatrix4(inv);
    const b = new THREE.Vector3(nx, ny, 1).applyMatrix4(inv);
    const dir = b.sub(a).normalize();
    if (!new THREE.Ray(a, dir).intersectsBox(box)) return false;
    return exact ? new THREE.Raycaster(a, dir).intersectObject(model, true).length > 0 : true;
  };

  // Cila shenjë ngjyrë është shtypur në këtë pikë të ekranit? Kthen m.ref të saj, ose null.
  // Nëse një pjesë e modelit është më afër syrit se shenja (shenja është pas ndërtesës), nuk llogaritet.
  const pickMark = (pt) => {
    if (!inv || !renderer || !marks.children.length) return null;
    const el = map.getCanvas();
    const nx = (pt.x / el.clientWidth) * 2 - 1, ny = 1 - (pt.y / el.clientHeight) * 2;
    const a = new THREE.Vector3(nx, ny, -1).applyMatrix4(inv);
    const b = new THREE.Vector3(nx, ny, 1).applyMatrix4(inv);
    const rc = new THREE.Raycaster(a, b.sub(a).normalize());
    const mh = rc.intersectObjects(marks.children, false)[0];
    if (!mh) return null;
    const oh = rc.intersectObject(model, true)[0];
    return !oh || mh.distance <= oh.distance + 0.05 ? mh.object.userData.ref || null : null;
  };

  // Dielli i insolimit: setSun(azimut, lartësi) në gradë busulle/horizonti; setSun(null) kthen dritën e zakonshme.
  const setSun = (az, alt) => {
    const was = realSun;
    realSun = az != null;
    bGroup.visible = realSun;
    if (realSun !== was) {
      // hijet (të kullës dhe të ndërtesave) ekzistojnë vetëm me diellin e ndezur; pa të, kulla duket pa hije
      sun.castShadow = realSun; floor.visible = realSun; mat.needsUpdate = true;
      shadowQuality();
    }
    place.sunAz = realSun ? az : MODEL_PLACE.sunAz;
    place.sunAlt = realSun ? alt : MODEL_PLACE.sunAlt;
    updateSun(); map.triggerRepaint();
  };

  return { layer, place, pick, pickMark, setSun, setMarks, setBuildings, buildingStats: () => ({ ...bStats }), setPlacement(p) { Object.assign(place, p); apply(); } };
}
