const root = document.documentElement;
const button = document.getElementById('mode-toggle');
// The stylesheet states the mode in force as color-scheme: the visitor's choice, else the site default.
const current = () => root.dataset.mode || getComputedStyle(root).colorScheme.trim();
const sync = () => {
  const next = current() === 'light' ? 'dark' : 'light';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg-canvas').trim());
  if (!button) return;
  button.hidden = false;
  button.dataset.next = next;
  button.title = `Switch to ${next} mode`;
  button.setAttribute('aria-label', button.title);
  const text = button.querySelector('.mode-text');
  if (text) text.textContent = next === 'light' ? 'Light' : 'Dark';
};
button?.addEventListener('click', () => {
  root.dataset.mode = current() === 'light' ? 'dark' : 'light';
  // Trying a mode inside a private preview must not overwrite this browser's saved choice.
  if (!location.search.includes('preview=')) try { localStorage.setItem('hx-mode', root.dataset.mode); } catch { /* storage blocked: the choice lasts for this page */ }
  sync();
});
addEventListener('storage', (e) => {
  if (e.key !== 'hx-mode') return;
  if (e.newValue === 'light' || e.newValue === 'dark') root.dataset.mode = e.newValue; else delete root.dataset.mode;
  sync();
});
sync();
