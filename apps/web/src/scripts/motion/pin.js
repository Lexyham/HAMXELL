import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
gsap.registerPlugin(ScrollTrigger);

export function pin(track, reduce) {
  const section = track.closest('section');
  const distance = () => Math.max(0, track.scrollWidth - track.clientWidth);
  if (reduce.matches || !distance()) return;
  const mm = gsap.matchMedia();
  mm.add('(min-width: 901px) and (prefers-reduced-motion: no-preference)', () => {
    const total = distance();
    track.scrollLeft = 0; section.classList.add('is-pinned');
    const tween = gsap.to(track, { x: -total, ease: 'none', scrollTrigger: { trigger: section, start: 'center center', end: `+=${total}`, pin: true, scrub: true } });
    // Keyboard users: bring a focused card into view by moving the page scroll.
    const focus = (e) => {
      const item = e.target.closest('.track-item'); const st = tween.scrollTrigger;
      if (item && e.target.matches(':focus-visible')) { section.scrollLeft = 0; scrollTo(0, st.start + Math.min(total, item.offsetLeft - track.firstElementChild.offsetLeft)); }
    };
    track.addEventListener('focusin', focus);
    return () => { section.classList.remove('is-pinned'); track.removeEventListener('focusin', focus); };
  });
  const release = (event) => { if (!event.persisted) mm.revert(); };
  // Do not use a one-shot listener: bfcache pagehide events intentionally
  // retain the GSAP context, but a later full exit still needs to revert it.
  addEventListener('pagehide', release);
}
