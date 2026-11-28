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
  model.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = true; o.receiveShadow = true; } });
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);

  const scene = new THREE.Scene();
  scene.add(model);
  scene.add(new THREE.AmbientLight(0xffffff, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  scene.add(sun, sun.target);
  const camera = new THREE.Camera();

  const place = { ...MODEL_PLACE, ...place0 };

  // Hijet: dielli ka drejtim real (busull), kamera e hijes mbulon vetëm kullën; një plan i tejdukshëm në tokë i merr hijet.
  const center = box.getCenter(new THREE.Vector3());
  const radius = box.getSize(new THREE.Vector3()).length() * 0.5 * 1.15;
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius, near: 10, far: 700 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.5;
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(600, 600),
    new THREE.ShadowMaterial({ color: 0x0b1020, opacity: 0.38, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.renderOrder = 1;
  scene.add(floor);
  const shadowDirty = () => { if (renderer) renderer.shadowMap.needsUpdate = true; };
  const updateSun = () => {
    const az = place.sunAz * D2R, alt = place.sunAlt * D2R, th = (90 - place.heading) * D2R;
    const E = Math.cos(alt) * Math.sin(az), N = Math.cos(alt) * Math.cos(az), U = Math.sin(alt);
    // nga busulla (lindje, veri, lart) në boshtet e vetë modelit
    const lx = E * Math.cos(th) + N * Math.sin(th), lz = E * Math.sin(th) - N * Math.cos(th);
    sun.position.set(center.x + lx * 300, center.y + U * 300, center.z + lz * 300);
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
      renderer.render(scene, camera);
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

  return { layer, place, pick, setPlacement(p) { Object.assign(place, p); apply(); } };
}
