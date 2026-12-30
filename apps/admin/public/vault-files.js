import { confirmDanger } from './widgets.js';
import { highlight } from './vault-editor.js';
import { h, api, errText, askPin } from './lib.js';

let recording = null; let activeAudioUrl = null; let activeAudioPlayer = null; let audioContext = null; let drawFrame = 0;
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const audioExt = /\.(mp3|wav|ogg|m4a|aac|flac|webm)$/i;
const documentExt = /\.(pdf|docx|xlsx|pptx|odt|rtf|txt|md|csv|json|xml|yaml|yml|toml|ini|conf|env|html|htm|js|mjs|ts|tsx|jsx|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|php|sh|bash|sql|css|scss)$/i;

function drawPeaks(canvas, peaks, progress = 0) {
  const dpr = Math.min(devicePixelRatio || 1, 2); const w = Math.max(1, Math.floor(canvas.clientWidth * dpr)); const hgt = Math.floor(84 * dpr);
  if (canvas.width !== w || canvas.height !== hgt) { canvas.width = w; canvas.height = hgt; }
  const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, w, hgt); const mid = hgt / 2; const gap = Math.max(1, dpr); const bar = Math.max(1, (w - gap * peaks.length) / peaks.length);
  peaks.forEach((peak, i) => { const height = Math.max(2 * dpr, peak * mid * 0.9); ctx.fillStyle = i / peaks.length <= progress ? getComputedStyle(canvas).getPropertyValue('--gold') : getComputedStyle(canvas).getPropertyValue('--mu'); ctx.fillRect(i * (bar + gap), mid - height / 2, bar, height); });
}
function samplePeaks(data, count = 120) {
  const step = Math.max(1, Math.floor(data.length / count)); const out = [];
  for (let i = 0; i < count; i++) { let max = 0; for (let j = i * step; j < Math.min(data.length, (i + 1) * step); j++) max = Math.max(max, Math.abs(data[j])); out.push(max); }
  return out;
}
export function stopAudioPlayback() {
  cancelAnimationFrame(drawFrame); drawFrame = 0;
  if (activeAudioPlayer) { activeAudioPlayer.pause(); activeAudioPlayer.removeAttribute('src'); activeAudioPlayer.load(); activeAudioPlayer = null; }
  if (activeAudioUrl) URL.revokeObjectURL(activeAudioUrl); activeAudioUrl = null;
  if (audioContext) { audioContext.close().catch(() => {}); audioContext = null; }
}
export function stopRecording(discard = false) {
  if (!recording) return;
  const r = recording; recording = null; cancelAnimationFrame(drawFrame); drawFrame = 0;
  r.stream.getTracks().forEach((t) => t.stop());
  if (r.media.state !== 'inactive') { if (discard) r.media.onstop = null; r.media.stop(); }
  if (r.context) r.context.close().catch(() => {});
}
const b64 = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.onerror = no; r.readAsDataURL(f); });

async function pairs(f) {
  const text = await f.text();
  if (/\.json$/i.test(f.name)) { try { return Object.entries(JSON.parse(text)).filter(([, v]) => typeof v !== 'object'); } catch { return []; } }
  if (!/(^|\.)env(\.|$)/i.test(f.name)) return [];
  return text.split(/\r?\n/).map((l) => l.match(/^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^(")(.+)\1$|^(')(.*)\3$/, '$2$4')]);
}

export function filesPanel(noteId, env, say, reload) {
  const list = h('div', { class: 'vault-file-list' }); const gallery = h('div', { class: 'gallery' }); const output = h('div', { class: 'vault-file-output' });
  const status = h('p', { class: 'muted', role: 'status', 'aria-live': 'polite' }); let images = [];
  const clearAudio = () => stopAudioPlayback();
  const open = (a, pin) => api('POST', `/api/admin/vault/files/${a.id}/open`, { pin });
  const renderText = (name, text) => { clearAudio(); output.replaceChildren(h('div', { class: 'toolbar' }, h('strong', {}, name), h('button', { type: 'button', onclick: () => { const blob = new Blob([text], { type: 'text/plain;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = h('a', { href: url, download: `${name.replace(/[^\w.-]/g, '_')}.txt` }, 'Download extracted text'); output.prepend(a); setTimeout(() => URL.revokeObjectURL(url), 60_000); } }, 'Export text')), h('pre', { class: 'vault-extracted-text' }, text || '[No extractable text found]')); };
  const playAudio = async (a) => {
    const p = await askPin(`Play “${a.name}”`); if (!p) return;
    const x = await open(a, p.pin); if (!x.ok) return say(errText(x), 'err');
    clearAudio(); const blob = new Blob([fromB64(x.data.data)], { type: a.mime || 'audio/webm' }); activeAudioUrl = URL.createObjectURL(blob);
    const player = h('audio', { controls: true, preload: 'metadata', src: activeAudioUrl, 'aria-label': `Audio playback: ${a.name}` }); activeAudioPlayer = player;
    const canvas = h('canvas', { class: 'vault-waveform', role: 'img', 'aria-label': `Audio waveform for ${a.name}` }); const waveLabel = h('p', { class: 'muted' }, 'Decoding audio waveform…');
    output.replaceChildren(h('strong', {}, a.name), canvas, waveLabel, player);
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) throw new Error('Audio waveform unavailable');
      audioContext = new Ctx(); const decoded = await audioContext.decodeAudioData(await blob.arrayBuffer()); const peaks = samplePeaks(decoded.getChannelData(0));
      drawPeaks(canvas, peaks); waveLabel.textContent = `${decoded.duration.toFixed(1)} seconds · waveform`; const tick = () => { if (!activeAudioPlayer || !canvas.isConnected) return; drawPeaks(canvas, peaks, player.duration ? player.currentTime / player.duration : 0); drawFrame = requestAnimationFrame(tick); }; player.addEventListener('play', tick); player.addEventListener('pause', () => cancelAnimationFrame(drawFrame));
    } catch { waveLabel.textContent = 'Waveform preview is unavailable in this browser; audio playback remains available.'; }
    player.play().catch(() => say('Press play to start audio.', 'muted'));
  };
  const browseZip = async (a) => {
    const p = await askPin(`Browse ZIP “${a.name}”`); if (!p) return;
    const r = await api('POST', `/api/admin/vault/files/${a.id}/archive-list`, { pin: p.pin }); if (!r.ok) return say(errText(r), 'err');
    const entries = r.data.entries; const dlg = h('dialog', { class: 'modal vault-archive-dialog', 'aria-label': `Archive: ${a.name}` }, h('h2', {}, `Archive: ${a.name}`), h('p', { class: 'muted' }, `${entries.length} safe-listed entries. Files are inspected in memory; nothing is written to disk or executed. Selected files up to 5 MB can be downloaded.`));
    const rows = entries.map((entry) => h('div', { class: 'toolbar vault-archive-entry' }, h('span', {}, `${entry.isDir ? '📁' : '📄'} ${entry.name} · ${Math.ceil(entry.size / 1024)} KB`), !entry.isDir && h('button', { type: 'button', onclick: async () => {
      const pin = await askPin(`Extract file “${entry.name}”`); if (!pin) return; const x = await api('POST', `/api/admin/vault/files/${a.id}/archive-download`, { pin: pin.pin, path: entry.name });
      if (!x.ok) return say(errText(x), 'err'); const url = URL.createObjectURL(x.blob); const link = h('a', { href: url, download: entry.name.split('/').pop() }); document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } }, 'Download entry'), !entry.isDir && documentExt.test(entry.name) && h('button', { type: 'button', onclick: async () => {
      const pin = await askPin(`Extract text from “${entry.name}”`); if (!pin) return; const x = await api('POST', `/api/admin/vault/files/${a.id}/archive-extract`, { pin: pin.pin, path: entry.name });
      if (!x.ok) return say(errText(x), 'err'); dlg.close(); dlg.remove(); renderText(`${a.name} → ${entry.name}`, x.data.text);
    } }, 'Extract text')));
    dlg.append(...(rows.length ? rows : [h('p', { class: 'muted' }, 'Archive is empty.')]), h('div', { class: 'actions' }, h('button', { type: 'button', onclick: () => { dlg.close(); dlg.remove(); } }, 'Close'))); document.body.append(dlg); dlg.showModal();
  };
  const extractDoc = async (a) => {
    const p = await askPin(`Extract text from “${a.name}”`); if (!p) return;
    const r = await api('POST', `/api/admin/vault/files/${a.id}/document-text`, { pin: p.pin }); if (!r.ok) return say(errText(r), 'err'); renderText(a.name, r.data.text); say(`Extracted ${r.data.characters.toLocaleString()} characters.`, 'ok');
  };
  const previewText = async (a) => {
    const p = await askPin(`Preview “${a.name}”`); if (!p) return; const x = await open(a, p.pin); if (!x.ok) return say(errText(x), 'err');
    const text = new TextDecoder().decode(fromB64(x.data.data)); clearAudio(); output.replaceChildren(h('strong', {}, a.name), highlight(text.slice(0, 50_000)));
  };
  const downloadFile = async (a) => {
    const p = await askPin(`Download “${a.name}”`); if (!p) return; const x = await open(a, p.pin); if (!x.ok) return say(errText(x), 'err');
    const url = URL.createObjectURL(new Blob([fromB64(x.data.data)], { type: a.mime || 'application/octet-stream' })); const l = h('a', { href: url, download: a.name }); document.body.append(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const showImages = h('button', { type: 'button', hidden: true, onclick: async () => { const p = await askPin(`Show ${images.length} images`); if (!p) return; gallery.replaceChildren(); for (const a of images) { const x = await open(a, p.pin); if (!x.ok) return say(errText(x), 'err'); gallery.append(h('figure', {}, h('img', { src: `data:${a.mime};base64,${x.data.data}`, alt: a.name }), h('figcaption', { class: 'muted' }, a.name))); } } }, 'Show images');
  const load = async () => {
    const r = await api('GET', `/api/admin/vault/notes/${noteId}/files`); if (!r.ok) return say(errText(r), 'err');
    images = r.data.filter((a) => /^image\/(png|jpeg|gif|webp|avif)$/.test(a.mime)).slice(0, 12); showImages.hidden = !images.length; gallery.replaceChildren();
    list.replaceChildren(...(r.data.length ? r.data.map((a) => {
      const row = h('div', { class: 'vault-file-row' }, h('div', {}, h('strong', {}, a.name), h('span', { class: 'muted' }, ` · ${Math.ceil(a.size / 1024)} KB`)), h('div', { class: 'toolbar' },
        h('button', { type: 'button', onclick: () => downloadFile(a) }, 'Download'),
        (a.mime || '').startsWith('audio/') || audioExt.test(a.name) ? h('button', { type: 'button', onclick: () => playAudio(a) }, 'Play + waveform') : null,
        /\.zip$/i.test(a.name) ? h('button', { type: 'button', onclick: () => browseZip(a) }, 'Browse ZIP') : null,
        documentExt.test(a.name) ? h('button', { type: 'button', onclick: () => extractDoc(a) }, 'Extract text') : null,
        /\.(js|mjs|ts|jsx|tsx|json|py|sh|sql|css|html|yml|yaml|toml|ini|conf|md|txt)$/i.test(a.name) ? h('button', { type: 'button', onclick: () => previewText(a) }, 'Preview') : null,
        h('button', { type: 'button', class: 'danger', onclick: async () => { if (!await confirmDanger(`Delete “${a.name}”?`, 'Delete')) return; const d = await api('DELETE', `/api/admin/vault/files/${a.id}`); if (!d.ok) say(errText(d), 'err'); load(); } }, 'Delete'))); return row;
    }) : [h('p', { class: 'muted' }, 'No attachments yet.')]));
  };
  const add = async (f) => {
    if (f.size > 5_000_000) return say(`${f.name} is over 5 MB.`, 'err');
    const x = await api('POST', `/api/admin/vault/notes/${noteId}/files`, { name: f.name, mime: f.type.slice(0, 100), data: await b64(f) }); if (!x.ok) return say(errText(x), 'err');
    const rows = await pairs(f); if (rows.length && await confirmDanger(`Also add ${rows.length} values from ${f.name} as ${env} secrets?`, 'Add')) { let failed = 0; for (const [label, v] of rows) if (!(await api('POST', `/api/admin/vault/notes/${noteId}/secrets`, { label, environment: env, value: String(v), expiresAt: null })).ok) failed++; if (failed) say(`${failed} values could not be added.`, 'err'); return reload(); }
    load();
  };
  const all = async (files) => { for (const f of files) await add(f); };
  const pick = h('input', { type: 'file', multiple: true, 'aria-label': 'Add files or import audio', onchange: () => all([...pick.files]) });
  const recordButton = h('button', { type: 'button', onclick: async () => {
    if (recording) { stopRecording(); recordButton.textContent = 'Record with waveform'; return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); const chunks = []; const Ctx = window.AudioContext || window.webkitAudioContext; const context = Ctx ? new Ctx() : null; if (context?.state === 'suspended') await context.resume(); const analyser = context?.createAnalyser();
      if (context && analyser) { const source = context.createMediaStreamSource(stream); source.connect(analyser); analyser.fftSize = 1024; }
      const canvas = h('canvas', { class: 'vault-waveform', role: 'img', 'aria-label': 'Live microphone waveform' }); output.replaceChildren(h('strong', {}, 'Recording audio…'), canvas, h('p', { class: 'muted' }, 'Live waveform · recording stops automatically after 2 minutes.'));
      const media = new MediaRecorder(stream); recording = { media, stream, context }; media.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      media.onstop = () => { const mime = media.mimeType || 'audio/webm'; const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm'; add(new File(chunks, `recording-${Date.now()}.${ext}`, { type: mime })); };
      const draw = () => { if (!recording || !canvas.isConnected || !analyser) return; const data = new Uint8Array(analyser.fftSize); analyser.getByteTimeDomainData(data); const peaks = []; for (let i = 0; i < 96; i++) { const start = Math.floor(i * data.length / 96); let peak = 0; for (let j = start; j < Math.floor((i + 1) * data.length / 96); j++) peak = Math.max(peak, Math.abs(data[j] - 128) / 128); peaks.push(peak); } drawPeaks(canvas, peaks); drawFrame = requestAnimationFrame(draw); }; draw();
      media.start(250); recordButton.textContent = 'Stop recording'; setTimeout(() => { if (recording?.media === media) { stopRecording(); recordButton.textContent = 'Record with waveform'; } }, 120_000);
    } catch { say('Microphone unavailable or permission denied.', 'err'); }
  } }, 'Record with waveform');
  load();
  return h('div', { class: 'panel vault-files-panel', ondragover: (e) => e.preventDefault(), ondrop: (e) => { e.preventDefault(); all([...e.dataTransfer.files]); } },
    h('h3', { class: 'tight' }, 'Encrypted attachments, document extraction, ZIP browsing and audio waveform'), h('div', { class: 'toolbar' }, pick, recordButton, showImages), status, list, gallery, output);
}
