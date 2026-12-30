// Page-name blinds: shown on the page reached through a header or footer link.
const KEY = 'hx-blinds';
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'off';
document.addEventListener('click', (e) => {
  const a = e.target.closest?.('#site-nav a, .footer-nav a');
  if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || a.target || a.pathname === location.pathname) return;
  try { sessionStorage.setItem(KEY, a.textContent.trim()); } catch { /* storage blocked */ }
});
let label = null;
try { label = sessionStorage.getItem(KEY); sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
if (label && !still()) {
  const box = document.createElement('div');
  box.className = 'blinds';
  box.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 6; i++) box.append(document.createElement('i'));
  box.append(Object.assign(document.createElement('b'), { textContent: label }));
  document.body.append(box);
  setTimeout(() => box.remove(), 800);
}
