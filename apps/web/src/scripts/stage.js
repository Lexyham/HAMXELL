// Homepage stage: headline focus sweep and layered 3D emblem. Without JS or with reduced motion the static page stays.
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'REDUCED';
const title = document.getElementById('hero-h');
const mark = document.querySelector('.hero > .hero-mark');

if (!reduced && title) {
  const words = title.textContent.trim().split(/\s+/);
  title.setAttribute('aria-label', words.join(' '));
  let n = 0;
  title.replaceChildren(...words.flatMap((word, w) => {
    const box = document.createElement('span');
    box.className = 'word'; box.setAttribute('aria-hidden', 'true');
    for (const ch of word) {
      const s = document.createElement('span');
      s.className = 'ch'; s.textContent = ch; s.style.setProperty('--i', n++);
      box.append(s);
    }
    return w ? [' ', box] : [box];
  }));
  const last = title.lastElementChild;
  setInterval(() => {
    if (document.hidden) return;
    last.classList.remove('resweep'); void last.offsetWidth; last.classList.add('resweep');
  }, 4200);
}

if (mark) {
  const stage = document.createElement('div');
  const solid = document.createElement('div');
  stage.className = 'logo3d'; solid.className = 'logo3d-solid';
  mark.before(stage); stage.append(solid);
  // Depth layers reuse the official paths through <use>, so the logo geometry is never redrawn or duplicated.
  const NS = 'http://www.w3.org/2000/svg';
  const shape = document.createElementNS(NS, 'g');
  shape.id = 'hx-hero-shape';
  shape.append(...mark.children);
  mark.append(shape);
  for (let i = 10; i > 0; i--) {
    const layer = document.createElementNS(NS, 'svg');
    const use = document.createElementNS(NS, 'use');
    layer.setAttribute('viewBox', mark.getAttribute('viewBox'));
    layer.setAttribute('aria-hidden', 'true');
    layer.setAttribute('class', 'depth'); layer.style.setProperty('--z', i);
    use.setAttribute('href', '#hx-hero-shape');
    layer.append(use); solid.append(layer);
  }
  solid.append(mark);
  if (!reduced) {
    let px = 0, py = 0, queued = false;
    const draw = () => {
      queued = false;
      const turn = Math.min(scrollY / innerHeight, 1);
      solid.style.setProperty('--spread', `${3 + turn * 9}px`);
      solid.style.transform = `rotateX(${12 - py * 22}deg) rotateY(${-22 + px * 36 + turn * 70}deg)`;
    };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(draw); } };
    addEventListener('scroll', queue, { passive: true });
    stage.addEventListener('pointermove', (e) => {
      const r = stage.getBoundingClientRect();
      px = (e.clientX - r.left) / r.width - 0.5; py = (e.clientY - r.top) / r.height - 0.5; queue();
    });
    draw();
  }
}
