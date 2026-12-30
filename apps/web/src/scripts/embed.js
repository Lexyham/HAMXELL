for (const box of document.querySelectorAll('[data-embed]')) {
  const button = box.querySelector('[data-embed-load]'); const status = box.querySelector('[data-embed-status]');
  if (!button) continue;
  const url = new URL(box.dataset.url); const own = location.hostname;
  // A frame from this site with scripts and same-origin could undo its own sandbox.
  if (url.hostname === own || url.hostname.endsWith(`.${own}`) || own.endsWith(`.${url.hostname}`)) { status.textContent = 'This preview is blocked because it points back to this site.'; continue; }
  button.hidden = false;
  document.addEventListener('securitypolicyviolation', (e) => {
    if (e.effectiveDirective !== 'frame-src') return;
    box.querySelector('iframe')?.remove(); status.textContent = 'The preview was blocked by this page’s security rules.';
  });
  button.addEventListener('click', () => {
    const frame = document.createElement('iframe');
    frame.title = 'Live preview'; frame.className = 'embed-frame'; frame.referrerPolicy = 'no-referrer';
    frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms'); frame.setAttribute('allow', '');
    const slow = setTimeout(() => { status.textContent = 'The preview is slow or blocked. Use the new tab link.'; }, 10000);
    // Browsers also fire load for pages that refuse framing, so the link below stays visible.
    frame.addEventListener('load', () => { clearTimeout(slow); status.textContent = 'If the frame is empty, the site does not allow embedding.'; });
    status.textContent = 'Loading…'; button.hidden = true; frame.src = url.href; status.after(frame);
  });
}
