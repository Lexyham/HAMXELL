const canPreview = () => matchMedia('(hover: hover) and (pointer: fine)').matches
  && !matchMedia('(prefers-reduced-motion: reduce)').matches && !navigator.connection?.saveData;

const found = new Map();
let stop = () => {};

async function videoUrl(slug) {
  if (!found.has(slug)) {
    const r = await fetch(`/api/v1/projects/${encodeURIComponent(slug)}`);
    if (!r.ok) return null;
    const block = (await r.json()).data?.sections?.find((s) => s.blockType === 'video' && s.data?.mediaId);
    found.set(slug, block ? `/media/${block.data.mediaId}` : null);
  }
  return found.get(slug);
}

for (const box of document.querySelectorAll('[data-preview]')) {
  const card = box.closest('a');
  const start = () => {
    stop();
    if (!canPreview()) return;
    let video = null; let cancelled = false;
    // The delay avoids downloading video for a pointer that is only passing over.
    const timer = setTimeout(async () => {
      const src = await videoUrl(box.dataset.preview).catch(() => null);
      if (cancelled || !src) return;
      video = Object.assign(document.createElement('video'), { muted: true, loop: true, playsInline: true, src, className: 'preview-video' });
      video.setAttribute('aria-hidden', 'true'); video.tabIndex = -1;
      video.addEventListener('playing', () => video.classList.add('is-playing'));
      box.append(video);
      video.play().catch(() => {});
    }, 200);
    stop = () => {
      cancelled = true; clearTimeout(timer);
      if (video) { video.pause(); video.removeAttribute('src'); video.load(); video.remove(); }
    };
  };
  card.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') start(); });
  card.addEventListener('focus', () => { if (card.matches(':focus-visible')) start(); });
  for (const type of ['pointerleave', 'blur']) card.addEventListener(type, () => stop());
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') stop(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
