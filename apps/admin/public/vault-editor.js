import { h } from './lib.js';

const ALLOWED = new Set(['P','DIV','BR','STRONG','B','EM','I','U','S','DEL','H1','H2','H3','H4','BLOCKQUOTE','UL','OL','LI','PRE','CODE','A','HR','TABLE','THEAD','TBODY','TR','TH','TD','INPUT','FONT']);
const safeUrl = (value) => { try { const u = new URL(value, location.origin); return ['http:', 'https:', 'mailto:'].includes(u.protocol) ? u.href : null; } catch { return null; } };
export function sanitizeRichHtml(input) {
  const doc = new DOMParser().parseFromString(String(input ?? ''), 'text/html');
  const clean = (node) => {
    for (const child of [...node.childNodes]) {
      if (child.nodeType === Node.COMMENT_NODE) { child.remove(); continue; }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      if (!ALLOWED.has(child.tagName)) { if (['SCRIPT','STYLE','IFRAME','OBJECT','EMBED','SVG','MATH','TEMPLATE'].includes(child.tagName)) { child.remove(); continue; } clean(child); child.replaceWith(...child.childNodes); continue; }
      const href = child.tagName === 'A' ? safeUrl(child.getAttribute('href') || '') : null;
      const checkbox = child.tagName === 'INPUT' && child.getAttribute('type') === 'checkbox'; const checked = checkbox && child.hasAttribute('checked');
      const face = child.tagName === 'FONT' && ['Arial','Georgia','Courier New','system-ui','sans-serif'].includes(child.getAttribute('face')) ? child.getAttribute('face') : null;
      const fontSize = child.tagName === 'FONT' && /^[1-7]$/.test(child.getAttribute('size') || '') ? child.getAttribute('size') : null;
      if (child.tagName === 'INPUT' && !checkbox) { child.remove(); continue; }
      for (const attr of [...child.attributes]) child.removeAttribute(attr.name);
      if (href) { child.setAttribute('href', href); child.setAttribute('rel', 'noopener noreferrer'); }
      if (checkbox) { child.setAttribute('type', 'checkbox'); if (checked) child.setAttribute('checked', ''); child.setAttribute('contenteditable', 'false'); }
      if (face) child.setAttribute('face', face); if (fontSize) child.setAttribute('size', fontSize);
      clean(child);
    }
  };
  clean(doc.body);
  return doc.body.innerHTML;
}

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function legacyToHtml(source) {
  const lines = String(source ?? '').split(/\r?\n/); const out = []; let list = '';
  const inline = (s) => escapeHtml(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
  const close = () => { if (list) { out.push(`</${list}>`); list = ''; } };
  let fence = null;
  const endFence = () => { out.push(`<pre><code>${escapeHtml(fence.join('\n'))}</code></pre>`); fence = null; };
  for (const line of lines) {
    if (fence) { if (/^```\s*$/.test(line)) endFence(); else fence.push(line); continue; }
    if (/^```[\w+#.-]*\s*$/.test(line)) { close(); fence = []; continue; }
    const m = line.match(/^(#{1,4})\s+(.*)$/); const task = line.match(/^\s*[-*]\s+\[([ xX])\]\s+(.*)$/); const li = line.match(/^\s*[-*]\s+(.*)$/); const quote = line.match(/^>\s?(.*)$/);
    if (task) { if (list !== 'ul') { close(); list = 'ul'; out.push('<ul>'); } out.push(`<li><input type="checkbox"${task[1] !== ' ' ? ' checked' : ''}> ${inline(task[2])}</li>`); }
    else if (li) { if (list !== 'ul') { close(); list = 'ul'; out.push('<ul>'); } out.push(`<li>${inline(li[1])}</li>`); }
    else { close(); if (m) out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); else if (quote) out.push(`<blockquote><p>${inline(quote[1])}</p></blockquote>`); else if (line.trim()) out.push(`<p>${inline(line)}</p>`); else out.push('<p><br></p>'); }
  }
  if (fence) endFence();
  close(); return out.join('');
}

const HIGHLIGHT_LIMIT = 20_000;
const KEYWORDS = new Set('and as async await break case catch class const continue def default delete do elif else enum export extends false False finally fn for from func function if impl import in insert interface into is let new nil None not null or package pub return select static struct super switch this throw true True try type typeof undefined update use var void where while with yield'.split(' '));
const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|(?<![^\s])(?:#|--)(?=\s|!)[^\n]*)|("(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`)|([A-Za-z_$][\w$]*)|(\d[\w.]*)/g;

/** Builds highlighted code from DOM text nodes only, so file and note content is never parsed as HTML. */
export function highlight(text) {
  const source = String(text); const code = h('code', {}); const pre = h('pre', { class: 'code' }, code);
  if (source.length > HIGHLIGHT_LIMIT) { code.textContent = source; return pre; }
  let last = 0;
  for (const m of source.matchAll(TOKEN)) {
    const [whole, comment, string, word, number] = m;
    const kind = comment ? 'com' : string ? 'str' : number ? 'num' : KEYWORDS.has(word) ? 'kw' : null;
    if (!kind) continue;
    code.append(source.slice(last, m.index), h('span', { class: `tok-${kind}` }, whole)); last = m.index + whole.length;
  }
  code.append(source.slice(last));
  return pre;
}

/** The read-only preview: sanitised markup, highlighted code blocks, inert task boxes. */
function renderPreview(target, html) {
  target.innerHTML = sanitizeRichHtml(html);
  for (const block of target.querySelectorAll('pre')) {
    for (const br of block.querySelectorAll('br')) br.replaceWith('\n');
    block.replaceWith(highlight(block.textContent));
  }
  for (const box of target.querySelectorAll('input[type=checkbox]')) box.disabled = true;
}

/** Accessible contenteditable rich-text editor; content is allow-list sanitized on load and save. */
export function noteEditor(body) {
  const status = h('span', { class: 'muted', role: 'status', 'aria-live': 'polite' }, 'Rich text');
  const preview = h('div', { class: 'note-preview', hidden: true, 'aria-label': 'Sanitized preview' });
  const update = () => { const text = body.innerText || ''; status.textContent = `${text.trim() ? text.trim().split(/\s+/).length : 0} words · ${text.length} characters`; };
  const command = (cmd, value = null) => { body.focus(); document.execCommand(cmd, false, value); body.dispatchEvent(new Event('input', { bubbles: true })); };
  const button = (label, cmd, value = null, title = label) => h('button', { type: 'button', title, 'aria-label': title, onclick: () => command(cmd, value) }, label);
  const linkButton = h('button', { type: 'button', title: 'Insert link', 'aria-label': 'Insert link', onclick: () => { const url = prompt('Link URL (https:// or mailto:)'); if (!url) return; const safe = safeUrl(url); if (!safe) return; command('createLink', safe); } }, 'Link');
  const previewButton = h('button', { type: 'button', title: 'Preview', 'aria-label': 'Preview', onclick: () => { preview.hidden = !preview.hidden; if (!preview.hidden) renderPreview(preview, body.innerHTML); previewButton.textContent = preview.hidden ? 'Preview' : 'Hide preview'; } }, 'Preview');
  const toolbar = h('div', { class: 'toolbar vault-rich-toolbar', role: 'toolbar', 'aria-label': 'Rich text formatting' },
    button('B', 'bold', null, 'Bold'), button('I', 'italic', null, 'Italic'), button('U', 'underline', null, 'Underline'), button('S', 'strikeThrough', null, 'Strikethrough'),
    h('select', { 'aria-label': 'Text style', onchange: (e) => { command('formatBlock', e.target.value); e.target.value = 'P'; } }, ['P','H1','H2','H3','BLOCKQUOTE','PRE'].map((v) => h('option', { value: v, selected: v === 'P' }, ({ P:'Paragraph', H1:'Heading 1', H2:'Heading 2', H3:'Heading 3', BLOCKQUOTE:'Quote', PRE:'Code block' })[v]))),
    h('select', { 'aria-label': 'Font family', onchange: (e) => command('fontName', e.target.value) }, ['Arial','Georgia','Courier New','system-ui','sans-serif'].map((v) => h('option', { value: v }, v))),
    h('select', { 'aria-label': 'Font size', onchange: (e) => command('fontSize', e.target.value) }, ['2','3','4','5','6'].map((v) => h('option', { value: v, selected: v === '3' }, ({ 2:'Small',3:'Normal',4:'Large',5:'Larger',6:'Huge' })[v]))),
    button('• List', 'insertUnorderedList'), button('1. List', 'insertOrderedList'), button('☐ Task', 'insertHTML', '<ul><li><input type="checkbox"> Task item</li></ul>'), button('←', 'outdent', null, 'Decrease indent'), button('→', 'indent', null, 'Increase indent'),
    linkButton, button('Unlink', 'unlink'), button('Table', 'insertHTML', '<table><tbody><tr><th>Heading</th><th>Heading</th></tr><tr><td>Cell</td><td>Cell</td></tr></tbody></table>'), button('Rule', 'insertHorizontalRule'),
    button('Undo', 'undo'), button('Redo', 'redo'), previewButton);
  toolbar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  body.addEventListener('input', update); body.addEventListener('change', (e) => { if (e.target.matches('input[type=checkbox]')) { if (e.target.checked) e.target.setAttribute('checked', ''); else e.target.removeAttribute('checked'); body.dispatchEvent(new Event('input', { bubbles: true })); } }); body.addEventListener('paste', (e) => { e.preventDefault(); const text = e.clipboardData?.getData('text/plain') ?? ''; command('insertText', text); });
  // Focus moving to a task box inside the editor is not leaving it; rebuilding then would swallow the click.
  body.addEventListener('blur', (e) => { if (body.contains(e.relatedTarget)) return; body.innerHTML = sanitizeRichHtml(body.innerHTML); update(); });
  update();
  return [toolbar, body, status, preview];
}

export function setEditorValue(body, value) {
  const text = String(value ?? '');
  const rich = text.match(/^<div data-hamxell-rich="1">([\s\S]*)<\/div>$/i);
  body.innerHTML = rich ? sanitizeRichHtml(rich[1]) : legacyToHtml(text);
}
export function getEditorValue(body) { return `<div data-hamxell-rich="1">${sanitizeRichHtml(body.innerHTML)}</div>`; }
