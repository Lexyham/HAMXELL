// Real WebGL hero object: four dark H forms and four rings around a lit core.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export function sculpture(host, animate) {
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { return; }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
  camera.position.z = 13;
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.35;

  const dark = new THREE.MeshPhysicalMaterial({ color: 0x0b1110, metalness: 0.85, roughness: 0.24, clearcoat: 1 });
  const lime = new THREE.MeshStandardMaterial({ color: 0x65e6b4, emissive: 0x65e6b4, emissiveIntensity: 1.6 });
  const bar = (w, h, d, x) => { const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, 0.07), dark); m.position.x = x; return m; };
  const object = new THREE.Group();
  const parts = [0, 1, 2, 3].map((i) => {
    const h = new THREE.Group();
    h.add(bar(0.55, 2.6, 0.8, -0.65), bar(0.55, 2.6, 0.8, 0.65), bar(0.8, 0.5, 0.6, 0));
    const a = (i * Math.PI) / 2;
    h.userData = { dir: new THREE.Vector3(Math.cos(a), Math.sin(a), i % 2 ? 0.5 : -0.5) };
    h.rotation.set(0, i % 2 ? 0.5 : -0.5, a);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.13, 20, 48), dark);
    ring.position.set(Math.cos(a + Math.PI / 4) * 2.6, Math.sin(a + Math.PI / 4) * 2.6, 0);
    object.add(h, ring);
    return h;
  });
  const core = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 2), lime);
  object.add(core);
  scene.add(object);
  const glow = new THREE.PointLight(0x65e6b4, 30, 12);
  const blue = new THREE.DirectionalLight(0x2f5bff, 5); blue.position.set(-5, 3, 2);
  const rim = new THREE.DirectionalLight(0xffffff, 2); rim.position.set(4, 2, -3);
  const warm = new THREE.PointLight(0xff765e, 60, 14); warm.position.set(2.5, -2.5, 1.5);
  scene.add(glow, blue, rim, warm);

  let raf = 0; let seen = true; let drag = 0; let last = null; let time = 0;
  const render = () => {
    const spread = Math.min(1, Math.max(0, scrollY / innerHeight));
    for (const p of parts) p.position.copy(p.userData.dir).multiplyScalar(1.25 + spread * 1.1 + Math.sin(time * 0.8) * 0.08);
    object.rotation.set(-0.25 + Math.sin(time * 0.35) * 0.18, 0.55 + time * 0.22 + drag + spread, 0.15);
    renderer.render(scene, camera);
  };
  const loop = () => { time += 0.016; render(); raf = requestAnimationFrame(loop); };
  const sync = () => { cancelAnimationFrame(raf); if (animate() && seen && !document.hidden) loop(); else render(); };
  const size = () => {
    const s = host.clientWidth; if (!s) return;
    renderer.setSize(s, s, false); render();
  };
  host.append(canvas); host.classList.add('is-3d');
  new ResizeObserver(size).observe(host);
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; sync(); }).observe(host);
  document.addEventListener('visibilitychange', sync);
  canvas.addEventListener('pointerdown', (e) => { last = e.clientX; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => { if (last === null) return; drag += (e.clientX - last) * 0.01; last = e.clientX; render(); });
  for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { last = null; });
  canvas.addEventListener('webglcontextlost', () => { cancelAnimationFrame(raf); host.classList.remove('is-3d'); });
  size(); sync();
}
