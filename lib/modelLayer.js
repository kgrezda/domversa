// Shtresë e personalizuar e MapLibre që vizaton modelin 3D (GLB) me three.js.
// Modeli (public/models/objekti.glb): metra, Y lart, baza te y=0, qendra e planit te (0,0),
// i rreshtuar sipas boshteve të ndërtesës. Është thjeshtuar nga modeli i 3ds Max (2,2 MB në vend të 76 MB).

export const MODEL_URL = '/models/objekti.glb';

// Vendosja në hartë. Rregullohet me ?rregullo=1 në adresë; pastaj vlerat e reja ruhen këtu.
//  heading = drejtimi i boshtit +X të modelit, në gradë si busulla (0 = veri, 90 = lindje, nga veriu në drejtim të akrepave)
//  e, n    = zhvendosje në metra nga pika e objektit pilot (lindje +, veri +)
//  ground  = sa metra nga baza e modelit priten "nën tokë"
//  scale   = shkalla (1 = përmasat reale të modelit)
export const MODEL_PLACE = { heading: 139.5, e: -14.5, n: 78, ground: 0, scale: 1.081 };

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
  model.traverse((o) => { if (o.isMesh) o.material = mat; });
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);

  const scene = new THREE.Scene();
  scene.add(model);
  scene.add(new THREE.AmbientLight(0xffffff, 1.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-60, 100, 50);
  scene.add(sun);
  const camera = new THREE.Camera();

  const place = { ...MODEL_PLACE, ...place0 };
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

  const apply = () => { clip.constant = -place.ground; map.triggerRepaint(); };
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
