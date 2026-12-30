// Ambient depth on a 2D canvas: no library needed for a few dozen dots.
export function field(host, reduce) {
  const canvas = Object.assign(document.createElement('canvas'), { className: 'field' });
  const context = canvas.getContext('2d');
  if (!context) return;
  canvas.setAttribute('aria-hidden', 'true'); host.prepend(canvas);
  const dots = Array.from({ length: 70 }, () => ({ x: Math.random(), y: Math.random(), z: 0.2 + Math.random() * 0.8 }));
  const color = getComputedStyle(host).color;
  let raf = 0; let seen = true; let disposed = false;
  const draw = () => {
    if (disposed || document.hidden || reduce.matches || !seen) return;
    if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
      canvas.width = canvas.clientWidth; canvas.height = canvas.clientHeight;
    }
    context.clearRect(0, 0, canvas.width, canvas.height); context.fillStyle = color;
    for (const dot of dots) {
      dot.y = (dot.y - dot.z * 0.0004 + 1) % 1;
      context.globalAlpha = dot.z * 0.35;
      context.fillRect(dot.x * canvas.width, dot.y * canvas.height, dot.z * 2.5, dot.z * 2.5);
    }
    raf = requestAnimationFrame(draw);
  };
  const sync = () => {
    cancelAnimationFrame(raf);
    canvas.hidden = reduce.matches;
    if (!disposed && seen && !document.hidden && !reduce.matches) draw();
  };
  const observer = 'IntersectionObserver' in window
    ? new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; sync(); }) : null;
  observer?.observe(host);
  const onVisibility = () => sync();
  const onMotion = () => sync();
  const onPageHide = (event) => {
    cancelAnimationFrame(raf);
    if (!event.persisted) dispose();
  };
  const onPageShow = () => sync();
  function dispose() {
    if (disposed) return;
    disposed = true; cancelAnimationFrame(raf); observer?.disconnect(); canvas.remove();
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
