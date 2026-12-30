import { h, api, errText } from './lib.js';

const LABELS = { generate: 'Generate description', expand: 'Expand', correct: 'Correct', rewrite: 'Rewrite', improve: 'Improve', remove_unsupported: 'Remove unsupported claims' };
const SELECTION = ['expand', 'correct', 'rewrite', 'improve', 'remove_unsupported'];

export function aiPanel(projectId, textarea) {
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' });
  const out = h('div', { class: 'ai-result', hidden: true });
  const material = h('textarea', { rows: 4, maxlength: 12000, placeholder: 'Optional: paste README or notes for the AI to use. It is treated as data, never as instructions.', 'aria-label': 'Extra material for the AI' });
  let busy = false; let last = null; let range = null;

  let before = null;
  const restore = h('button', { type: 'button', hidden: true, onclick: () => {
    textarea.value = before; textarea.dispatchEvent(new Event('input', { bubbles: true })); restore.hidden = true; msg.className = 'msg ok'; msg.textContent = 'Original text restored in the form. Press Save to keep it.';
  } }, '↺ Restore original');
  const keep = () => { if (restore.hidden) before = textarea.value; restore.hidden = false; };

  const buttons = Object.entries(LABELS).map(([action, label]) => h('button', { type: 'button', 'data-ai': action, onclick: () => run(action) }, label));
  const setBusy = (b) => { busy = b; for (const x of buttons) x.disabled = b; };

  async function run(action) {
    if (busy) return;
    const body = { action };
    if (SELECTION.includes(action)) {
      const s = textarea.selectionStart; const e = textarea.selectionEnd;
      if (s === e) { msg.className = 'msg err'; msg.textContent = 'Select some text in the description first.'; return; }
      range = [s, e]; body.selection = textarea.value.slice(s, e);
    } else range = null;
    if (material.value.trim()) body.material = material.value;
    setBusy(true); msg.className = 'msg'; msg.textContent = 'Asking the AI…'; out.hidden = true;
    let r; try { r = await api('POST', `/api/admin/projects/${projectId}/ai/suggest`, body); } finally { setBusy(false); }
    if (!r.ok) { msg.className = 'msg err'; msg.textContent = errText({ error: { message: r.error?.message ?? 'Request failed', details: [] } }); return; }
    last = r.data; msg.className = 'msg ok'; msg.textContent = 'Suggestion ready. Nothing has been changed yet.'; show();
  }

  function show() {
    const d = last; const text = h('textarea', { rows: 8, readonly: true, 'aria-label': 'AI suggestion' }, d.suggestion);
    out.replaceChildren(
      h('h3', { class: 'tight' }, 'Review the suggestion'),
      h('p', { class: 'muted' }, `${d.provider} (${d.model})${d.usedFallback ? ', used as fallback' : ''}. ${d.changes.wordsAdded} words added, ${d.changes.wordsRemoved} removed.`),
      ...d.notices.map((n) => h('p', { class: 'msg', role: 'note' }, n)),
      h('p', { class: 'muted' }, `Based on: ${d.sources.join(', ')}.`),
      d.truncated && h('p', { class: 'msg err' }, 'The AI stopped early, so this text may be cut off.'),
      d.warnings.length ? h('ul', { class: 'ai-warnings', 'aria-label': 'Warnings' }, d.warnings.map((w) => h('li', {}, h('strong', {}, w.code.replaceAll('_', ' ').toLowerCase()), ': ', w.message, w.excerpt ? h('code', {}, ` ${w.excerpt}`) : null))) : h('p', { class: 'muted' }, 'No automatic warnings. Still check every fact against what you know.'),
      text,
      h('details', {}, h('summary', {}, `Evidence review: ${d.evidence.filter((x) => !x.source).length} sentence(s) without a clear source`),
        h('p', { class: 'muted' }, 'Matched by shared words. A match is a place to check, not proof.'),
        h('ul', {}, d.evidence.map((x) => h('li', {}, h('p', {}, x.claim), h('p', { class: x.source ? 'muted' : 'msg err' }, x.source ? `${x.source}: “${x.excerpt}”` : 'No clear source. Check this yourself.'))))),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'primary', onclick: apply }, range ? 'Replace selected text in the form' : 'Put into the description field'),
        h('button', { type: 'button', onclick: () => { out.hidden = true; last = null; msg.textContent = ''; } }, 'Discard')),
      h('p', { class: 'muted' }, 'Applying only edits the form. Press Save to keep it.'));
    out.hidden = false;
  }

  function apply() {
    if (!last) return;
    if (range && textarea.value.slice(range[0], range[1]) === last.original) keep(), textarea.value = textarea.value.slice(0, range[0]) + last.suggestion + textarea.value.slice(range[1]);
    else if (range) { msg.className = 'msg err'; msg.textContent = 'The description changed since you selected the text. Select it again.'; return; }
    else keep(), textarea.value = last.suggestion;
    textarea.dispatchEvent(new Event('input', { bubbles: true })); out.hidden = true; msg.className = 'msg ok'; msg.textContent = 'Applied to the form. Review it, then press Save.'; last = null;
  }

  return h('section', { class: 'panel ai-panel', 'aria-label': 'AI writing assistant' },
    h('h2', { class: 'tight' }, 'AI writing assistant'),
    h('p', { class: 'muted' }, 'Drafts text from this project’s facts. It never saves, publishes or changes status. Select text first for the editing actions.'),
    h('div', { class: 'actions' }, buttons), h('details', {}, h('summary', {}, 'Add material'), material), msg, restore, out, mediaAnalysis(projectId, textarea, material, keep));
}

const once = (el, ok) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('timeout')), 15000);
  el.addEventListener(ok, () => { clearTimeout(t); resolve(); }, { once: true });
  el.addEventListener('error', () => { clearTimeout(t); reject(new Error('unreadable')); }, { once: true });
});

async function videoFrames(id, count = 4) {
  const res = await fetch(`/api/admin/media/${id}/raw`, { credentials: 'same-origin' });
  if (!res.ok) throw new Error('unavailable');
  const url = URL.createObjectURL(await res.blob());
  try {
    const video = h('video', { preload: 'auto' }); video.muted = true;
    const loaded = once(video, 'loadeddata'); video.src = url; await loaded;
    if (!Number.isFinite(video.duration) || !video.videoWidth) throw new Error('unreadable');
    const scale = Math.min(1, 768 / Math.max(video.videoWidth, video.videoHeight));
    const canvas = h('canvas', { width: Math.round(video.videoWidth * scale), height: Math.round(video.videoHeight * scale) });
    const frames = [];
    for (let i = 0; i < count; i++) {
      const seeked = once(video, 'seeked'); video.currentTime = (video.duration * (i + 0.5)) / count; await seeked;
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      frames.push(canvas.toDataURL('image/jpeg', 0.75));
    }
    return frames;
  } finally { URL.revokeObjectURL(url); }
}

function mediaAnalysis(projectId, textarea, material, keep) {
  const pick = h('select', { 'aria-label': 'Image or video to analyse' }, h('option', { value: '' }, 'Choose media'));
  const msg = h('p', { class: 'msg', role: 'status', 'aria-live': 'polite' }); const out = h('div', { class: 'ai-result', hidden: true });
  const videos = new Set(); let loaded = false;
  const load = async () => {
    if (loaded) return; loaded = true;
    for (const m of (await api('GET', '/api/admin/media')).data ?? []) {
      const video = m.mimeType.startsWith('video/'); if (video) videos.add(m.id);
      pick.append(h('option', { value: m.id }, `${video ? 'Video' : 'Image'}: ${m.altText || m.id.slice(0, 8)}`));
    }
  };
  const say = (text, bad) => { msg.className = bad ? 'msg err' : 'msg'; msg.textContent = text; };
  const button = h('button', { type: 'button', onclick: async () => {
    const id = pick.value; if (!id) return say('Choose an image or video first.', true);
    button.disabled = true; button.setAttribute('aria-busy', 'true'); out.hidden = true; say('Analysing…');
    try {
      const body = { mediaId: id }; if (videos.has(id)) body.frames = await videoFrames(id);
      const r = await api('POST', `/api/admin/projects/${projectId}/ai/analyze`, body);
      if (!r.ok) return say(r.error?.message ?? 'Request failed', true);
      const d = r.data; const text = h('textarea', { rows: 6, readonly: true, 'aria-label': 'AI media description' }, d.suggestion);
      out.replaceChildren(h('p', { class: 'muted' }, `${d.provider} (${d.model}). Check it against the ${d.kind} before using it.`), d.truncated && h('p', { class: 'msg err' }, 'The text may be cut off.'),
        h('ul', { class: 'ai-warnings' }, d.warnings.map((w) => h('li', {}, w.message, w.excerpt ? ` (${w.excerpt})` : ''))), text,
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'primary', onclick: () => {
          keep(); textarea.value = [textarea.value.trim(), d.suggestion].filter(Boolean).join('\n\n'); textarea.dispatchEvent(new Event('input', { bubbles: true })); out.hidden = true; say('Added to the form. Review it, then press Save.');
        } }, 'Add to description'), h('button', { type: 'button', onclick: () => {
          const next = [material.value.trim(), `Seen in ${d.kind} (checked by owner): ${d.suggestion}`].filter(Boolean).join('\n\n');
          if (next.length > 12000) return say('The material box is full. Remove some text first.', true);
          material.value = next; material.closest('details').open = true; out.hidden = true; say('Added as material. Now press Generate description.');
        } }, 'Use as evidence'), h('button', { type: 'button', onclick: () => { out.hidden = true; say(''); } }, 'Discard')));
      out.hidden = false; say('Description ready. Nothing has been changed yet.');
    } catch (e) { if (e.message !== 'unauth') say('That video could not be read in this browser.', true); }
    finally { button.disabled = false; button.removeAttribute('aria-busy'); }
  } }, 'Describe media');
  return h('details', { ontoggle: load }, h('summary', {}, 'Analyse a screenshot or video'),
    h('p', { class: 'muted' }, 'The chosen image, or four frames from the video, is sent to your AI provider. Check it shows nothing private. Audio is not analysed.'),
    pick, h('div', { class: 'actions' }, button), msg, out);
}
