// Admin preference is intentionally independent from the public-site preference.
try {
  const mode = localStorage.getItem('hx-admin-mode');
  if (mode === 'light' || mode === 'dark') document.documentElement.dataset.mode = mode;
} catch { /* The server-selected site default remains usable. */ }
addEventListener('storage', (event) => {
  if (event.key !== 'hx-admin-mode') return;
  if (event.newValue === 'light' || event.newValue === 'dark') document.documentElement.dataset.mode = event.newValue;
  else delete document.documentElement.dataset.mode;
});
