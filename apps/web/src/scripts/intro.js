import { TIMING, shouldPlayIntro, particleCount, makeParticles, particleState } from './intro-core.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ms = (s) => Math.round(s * 1000);

const root = $('#intro');
if (root) {
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'REDUCED';
  if (shouldPlayIntro({ pathname: location.pathname, reducedMotion })) play(root);
  else root.remove();
}

function play(el) {
  const guarded = $$('.site-header, main, .site-footer');
  guarded.forEach((n) => { n.inert = true; });
  el.hidden = false;

  const anims = [];
  const run = (target, frames, opts) => { const a = target.animate(frames, { fill: 'both', ...opts }); anims.push(a); return a; };
  const at = (phase, offset = 0) => ms(TIMING[phase][0] + offset);

  // Registration frame and load counter around the logo.
  const make = (cls) => { const n = document.createElement('span'); n.className = cls; return n; };
  const frameBox = make('intro-frame');
  for (let i = 0; i < 4; i++) frameBox.append(make('intro-mark'));
  const counter = make('intro-count');
  counter.textContent = '000';
  el.append(frameBox, counter);
  run(frameBox, [{ opacity: 0, transform: 'translate(-50%, -50%) scale(.15)' }, { opacity: 1, transform: 'translate(-50%, -50%) scale(1)' }], { duration: ms(0.7), easing: 'cubic-bezier(.16,.8,.25,1)' });
  const began = performance.now();
  const tick = (now) => {
    if (!el.isConnected) return;
    const done = Math.min((now - began) / ms(TIMING.part[0]), 1);
    counter.textContent = String(Math.round(done * 100)).padStart(3, '0');
    if (done < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  const big = $('.intro-emblem', el);
  const stage = $('.intro-stage', el);
  const block = $('.lockup-block', el);
  const tag = $('.lockup-tag', el);

  run($('.core', big), [{ transform: 'scale(0)' }, { transform: 'scale(1)' }], { duration: ms(0.4), easing: 'cubic-bezier(.2,.9,.3,1.2)' });
  $$('.logo-arc', big).forEach((r) => run(r, [{ opacity: 0 }, { opacity: 1 }], { duration: ms(0.4), easing: 'ease-out' }));
  $$('.logo-h', big).forEach((p, i) => run(p, [{ opacity: 0 }, { opacity: 1 }], { duration: ms(0.25), delay: at('petals', i * 0.08), easing: 'ease-out' }));
  run(big, [{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.65)' }], { duration: ms(0.25), delay: at('lockup'), easing: 'ease-in' });
  run(block, [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: ms(0.35), delay: at('lockup', 0.05), easing: 'ease-out' });

  if (tag) {
    const parts = tag.textContent.trim().split(/(?<=\.)\s+/);
    tag.replaceChildren(...parts.map((t, i) => {
      const s = document.createElement('span'); s.textContent = t; s.className = 'tag-part';
      run(s, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: ms(0.25), delay: at('lockup', 0.15 + i * 0.1), easing: 'ease-out' });
      return s;
    }));
  }

  const parting = run(el, [{ clipPath: 'inset(0 0 0% 0)' }, { clipPath: 'inset(0 0 100% 0)' }], { duration: ms(TIMING.part[1] - TIMING.part[0]), delay: at('part'), easing: 'ease-in-out' });
  run(stage, [{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }], { duration: ms(TIMING.part[1] - TIMING.part[0]), delay: at('part'), easing: 'ease-in-out' });

  const sweep = startSweep(el);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    sweep.stop();
    removeEventListener('pointerdown', skip);
    removeEventListener('wheel', skip);
    removeEventListener('touchmove', skip);
    removeEventListener('keydown', onKey);
    anims.forEach((a) => a.cancel());
    el.remove();
    guarded.forEach((n) => { n.inert = false; });
  };
  const skip = () => {
    if (done) return;
    removeEventListener('pointerdown', skip);
    removeEventListener('wheel', skip);
    removeEventListener('touchmove', skip);
    removeEventListener('keydown', onKey);
    sweep.stop();
    anims.forEach((a) => a.pause());
    el.animate([{ opacity: getComputedStyle(el).opacity }, { opacity: 0 }], { duration: 150, fill: 'both' }).finished.then(finish, finish);
  };
  const onKey = (e) => { if (e.key === 'Escape') skip(); };
  addEventListener('pointerdown', skip);
  addEventListener('wheel', skip, { passive: true });
  addEventListener('touchmove', skip, { passive: true });
  addEventListener('keydown', onKey);
  parting.finished.then(finish, () => { });
}

function startSweep(el) {
  const canvas = $('.intro-canvas', el);
  const count = particleCount({ saveData: navigator.connection?.saveData === true, cores: navigator.hardwareConcurrency ?? 8 });
  const ctx = canvas && count > 0 ? canvas.getContext('2d') : null;
  if (!ctx) return { stop() { } };
  const css = getComputedStyle(document.documentElement);
  const blue = css.getPropertyValue('--accent-blue').trim() || '#9A8CFF';
  const gold = css.getPropertyValue('--accent-gold').trim() || '#65E6B4';
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = innerWidth; const h = innerHeight;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const particles = makeParticles(count);
  const [from, to] = TIMING.lockup;
  const t0 = performance.now();
  let raf = 0; let stopped = false;
  const frame = (now) => {
    if (stopped) return;
    const progress = ((now - t0) / 1000 - from) / (to - from);
    ctx.clearRect(0, 0, w, h);
    if (progress >= 0 && progress <= 1) {
      for (const p of particles) {
        const s = particleState(p, progress, w, h);
        if (!s) continue;
        ctx.globalAlpha = s.alpha * 0.85;
        ctx.fillStyle = p.gold ? gold : blue;
        ctx.beginPath(); ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return { stop() { stopped = true; cancelAnimationFrame(raf); ctx.clearRect(0, 0, w, h); } };
}
