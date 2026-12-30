// Native controls provide the keyboard-accessible caption menu once tracks exist.
for (const video of document.querySelectorAll('.video-player video')) {
  const src = video.querySelector('source')?.getAttribute('src');
  if (!src) continue;
  fetch(`${src}/captions`).then((r) => (r.ok ? r.json() : null)).then((body) => {
    for (const { lang, label } of body?.data ?? []) {
      video.append(Object.assign(document.createElement('track'), { kind: 'captions', srclang: lang, label, src: `${src}/captions/${lang}` }));
    }
  }).catch(() => {});
}
