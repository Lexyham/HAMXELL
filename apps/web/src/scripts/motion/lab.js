import { WebGLRenderer, Scene, PerspectiveCamera, BufferGeometry, BufferAttribute, Points, PointsMaterial } from 'three';

export function lab(host, reduce) {
  let renderer;
  try { renderer = new WebGLRenderer({ alpha: true, antialias: false, powerPreference: 'low-power' }); }
  catch { return; } // The existing CSS treatment remains the fallback.
  const canvas = renderer.domElement; canvas.className = 'field'; host.append(canvas);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
  const scene = new Scene(); const camera = new PerspectiveCamera(55, 1, 0.1, 50); camera.position.z = 7;
  const positions = new Float32Array(1800 * 3);
  for (let i = 0; i < positions.length; i += 3) {
    const u = Math.random() * Math.PI * 2; const v = Math.random() * Math.PI * 2; const radius = 2.6 + Math.cos(v);
    positions.set([radius * Math.cos(u), radius * Math.sin(u), Math.sin(v)], i);
  }
  const geometry = new BufferGeometry(); geometry.setAttribute('position', new BufferAttribute(positions, 3));
  const material = new PointsMaterial({ color: getComputedStyle(document.documentElement).getPropertyValue('--accent-gold').trim(), size: 0.035 });
  const points = new Points(geometry, material); points.rotation.x = -0.9; scene.add(points);
  let seen = true; let disposed = false;
  const frame = (time) => { if (!disposed) { points.rotation.z = time * 0.00008; renderer.render(scene, camera); } };
  const sync = () => {
    if (disposed) return;
    canvas.hidden = reduce.matches;
    renderer.setAnimationLoop(seen && !document.hidden && !reduce.matches ? frame : null);
  };
  const resize = () => {
    const width = host.clientWidth; const height = host.clientHeight;
    if (!width || !height || disposed) return;
    renderer.setSize(width, height, false); camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.render(scene, camera);
  };
  const size = 'ResizeObserver' in window ? new ResizeObserver(resize) : null;
  const io = 'IntersectionObserver' in window ? new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; sync(); }) : null;
  size?.observe(host); io?.observe(host); if (!size) addEventListener('resize', resize); resize();
  const onVisibility = () => sync();
  const onMotion = () => sync();
  const onPageHide = (event) => {
    renderer.setAnimationLoop(null);
    if (!event.persisted) dispose();
  };
  const onPageShow = () => sync();
  function dispose() {
    if (disposed) return;
    disposed = true; renderer.setAnimationLoop(null); size?.disconnect(); io?.disconnect(); if (!size) removeEventListener('resize', resize);
    geometry.dispose(); material.dispose(); renderer.dispose(); canvas.remove();
    document.removeEventListener('visibilitychange', onVisibility);
    reduce.removeEventListener('change', onMotion);
    removeEventListener('pagehide', onPageHide);
    removeEventListener('pageshow', onPageShow);
  }
  document.addEventListener('visibilitychange', onVisibility);
  reduce.addEventListener('change', onMotion);
  addEventListener('pagehide', onPageHide);
  addEventListener('pageshow', onPageShow);
  sync();
}
