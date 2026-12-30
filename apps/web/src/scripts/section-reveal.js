// Progressive editorial reveals: content remains visible if the observer is unavailable.
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const targets = [...document.querySelectorAll('[data-section-reveal]')];
if (targets.length && !reduce.matches && document.documentElement.dataset.motion !== 'REDUCED' && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-visible');
      entry.target.classList.remove('reveal-pending');
      observer.unobserve(entry.target);
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });

  for (const target of targets) {
    target.classList.add('reveal-pending');
    observer.observe(target);
  }

  const onMotionChange = () => {
    if (!reduce.matches) return;
    for (const target of targets) {
      target.classList.remove('reveal-pending');
      target.classList.add('is-visible');
    }
    observer.disconnect();
  };
  reduce.addEventListener('change', onMotionChange);
  addEventListener('pagehide', () => {
    observer.disconnect();
    reduce.removeEventListener('change', onMotionChange);
  }, { once: true });
}
