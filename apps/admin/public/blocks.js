// Forms for the case-study blocks, shared by the add and edit flows.
import { h, api, errText } from './lib.js';
import { toLines, fromLines } from './block-lines.js';

async function uploadVideo(file, alt) {
  const r = await api('POST', `/api/admin/media/video?alt=${encodeURIComponent(alt || 'video')}`, file, true);
  if (!r.ok) throw new Error(errText(r));
  for (let i = 0; i < 90; i++) {
    const s = await api('GET', `/api/admin/media/${r.data.id}`);
    if (!s.ok) throw new Error(errText(s));
    if (s.data.processingStatus === 'READY') return s.data.id;
    if (s.data.processingStatus === 'FAILED') throw new Error(s.data.failureReason || 'The video could not be processed');
    await new Promise((res) => setTimeout(res, 2000));
  }
  throw new Error('The video is still processing. Wait a minute and add the block again; the upload is kept.');
}
async function upload(file, alt) {
  if (!file) throw new Error('Choose an image file.');
  const r = await api('POST', `/api/admin/media?alt=${encodeURIComponent(alt || 'image')}`, file, true);
  if (!r.ok) throw new Error(errText(r));
  return r.data.id;
}
async function uploadKind(kind, file, alt) {
  if (!file) throw new Error(`Choose a ${kind} file.`);
  const start = await api('POST', '/api/admin/media/uploads', {
    kind: kind.toUpperCase(), filename: file.name, size: file.size, alt: alt || file.name,
  });
  let mediaId;
  if (start.ok) {
    try {
      const parts = [];
      for (const part of start.data.parts) {
        const offset = (part.partNumber - 1) * start.data.partSize;
        const response = await fetch(part.url, { method: 'PUT', body: file.slice(offset, offset + start.data.partSize) });
        if (!response.ok) throw new Error(`Object storage rejected part ${part.partNumber}.`);
        const etag = response.headers.get('etag');
        if (!etag) throw new Error('Bucket CORS must expose the ETag response header for direct uploads.');
        parts.push({ partNumber: part.partNumber, etag });
      }
      const complete = await api('POST', `/api/admin/media/uploads/${start.data.id}/complete`, { parts });
      if (!complete.ok) throw new Error(errText(complete));
      mediaId = complete.data.id;
    } catch (error) {
      await api('DELETE', `/api/admin/media/uploads/${start.data.id}`).catch(() => {});
      if (error instanceof TypeError) throw new Error('Object storage upload failed. Check the bucket CORS settings and retry.', { cause: error });
      throw error;
    }
  } else if (start.error?.code === 'DIRECT_UPLOAD_UNAVAILABLE') {
    const query = new URLSearchParams({ alt: alt || file.name, name: file.name });
    const upload = await api('POST', `/api/admin/media/${kind}?${query}`, file, true);
    if (!upload.ok) throw new Error(errText(upload));
    mediaId = upload.data.id;
  } else {
    throw new Error(errText(start));
  }
  if (kind !== 'audio') return mediaId;
  for (let i = 0; i < 90; i++) {
    const status = await api('GET', `/api/admin/media/${mediaId}`);
    if (!status.ok) throw new Error(errText(status));
    if (status.data.processingStatus === 'READY') return mediaId;
    if (status.data.processingStatus === 'FAILED') throw new Error(status.data.failureReason || 'The audio could not be processed');
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new Error('The audio is still processing. Wait a minute and add the block again; the upload is kept.');
}

const str = (v) => (typeof v === 'string' ? v : '');
const rows = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const input = (label, name, value, attrs = {}) => h('label', {}, label, h('input', { name, value: str(value), ...attrs }));
const area = (label, name, value, lineCount) => h('label', {}, label, h('textarea', { name, rows: lineCount }, str(value)));
const fileInput = (label, name, accept, attrs = {}) => h('label', {}, label, h('input', { type: 'file', name, accept, ...attrs }));
const thumb = (id, label) => (id ? h('p', { class: 'muted' }, `${label}: `, h('img', { src: `/api/admin/media/${id}/raw`, alt: '', width: 96 })) : null);
const attached = (id, what) => (id ? h('p', { class: 'muted' }, `A ${what} is attached. Choose a file only to replace it.`) : null);
// A new file wins; otherwise the file already attached is kept.
const image = async (el, current, alt) => (el.files[0] || !current ? upload(el.files[0], alt) : current);
const asset = async (kind, el, current, alt) => (el.files[0] || !current ? uploadKind(kind, el.files[0], alt) : current);
// An untouched list is sent back exactly as stored.
const listValue = (el, original, keys) => (el.value === el.defaultValue && Array.isArray(original) ? original : fromLines(el.value, keys));
const METRIC = ['label', 'value', 'source']; const STEP = ['label', 'text']; const LINK = ['label', 'url'];
const NODE = ['id', 'label']; const EDGE = ['from', 'to', 'label'];

function galleryRows(items) {
  const ol = h('ol', { class: 'plain', 'aria-label': 'Images in this gallery' });
  const changed = () => ol.closest('form')?.dispatchEvent(new Event('change'));
  const move = (button, step) => { const li = button.closest('li'); const other = step < 0 ? li.previousElementSibling : li.nextElementSibling; if (!other) return; if (step < 0) other.before(li); else other.after(li); button.focus(); changed(); };
  ol.append(...rows(items).map((it, i) => h('li', { 'data-media': it.mediaId },
    thumb(it.mediaId, `Image ${i + 1}`),
    input(`Alt text for image ${i + 1}`, 'itemAlt', it.alt, { maxlength: 300 }), input(`Caption for image ${i + 1}`, 'itemCaption', it.caption, { maxlength: 300 }),
    h('div', { class: 'actions' }, h('button', { type: 'button', 'aria-label': `Move image ${i + 1} earlier`, onclick: (e) => move(e.currentTarget, -1) }, '↑'),
      h('button', { type: 'button', 'aria-label': `Move image ${i + 1} later`, onclick: (e) => move(e.currentTarget, 1) }, '↓'),
      h('button', { type: 'button', class: 'danger', onclick: (e) => { const form = ol.closest('form'); e.currentTarget.closest('li').remove(); form?.dispatchEvent(new Event('change')); } }, `Remove image ${i + 1}`)))));
  return ol;
}

/* build(data) draws the form, empty or filled. read(elements, data, form) returns what to send. */
export const BLOCKS = {
  rich_text: { label: 'Text', build: (d) => [area('Text (blank line = new paragraph)', 'body', d.body, 6)], read: (f) => ({ body: f.body.value, data: {} }) },
  statement: { label: 'Big statement', build: (d) => [area('Statement', 'text', d.text, 2)], read: (f) => ({ data: { text: f.text.value } }) },
  image: { label: 'Image', build: (d) => [thumb(d.mediaId, 'Current image'), fileInput('Image file', 'file', 'image/*'), input('Alt text (describes the image)', 'alt', d.alt, { maxlength: 300 }), input('Caption', 'caption', d.caption, { maxlength: 300 })],
    read: async (f, d) => ({ data: { mediaId: await image(f.file, d.mediaId, f.alt.value), alt: f.alt.value, caption: f.caption.value } }) },
  gallery: { label: 'Gallery', build: (d) => [rows(d.items).length ? galleryRows(d.items) : null, fileInput(rows(d.items).length ? 'Add image files' : 'Image files', 'files', 'image/*', { multiple: true }), area('One per new file, in order: alt | caption', 'meta', '', 4)],
    read: async (f, _d, form) => {
      const items = [...form.querySelectorAll('li[data-media]')].map((li) => ({ mediaId: li.dataset.media, alt: li.querySelector('[name="itemAlt"]').value, caption: li.querySelector('[name="itemCaption"]').value }));
      const meta = fromLines(f.meta.value, ['alt', 'caption']);
      for (const [i, file] of [...f.files.files].entries()) items.push({ mediaId: await upload(file, meta[i]?.alt), alt: meta[i]?.alt ?? '', caption: meta[i]?.caption ?? '' });
      return { data: { items } };
    } },
  video: { label: 'Video', build: (d) => [attached(d.mediaId, 'video'), fileInput('Video file (MP4, MOV or WebM, max 50 MB, 3 minutes)', 'file', 'video/mp4,video/quicktime,video/webm'), input('or Video URL (https)', 'url', d.url, { type: 'url' }),
      thumb(d.posterMediaId, 'Current poster'), fileInput('Poster image (optional; a replaced video gets a new one automatically)', 'poster', 'image/*'),
      d.posterMediaId ? h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'dropPoster' }), ' Remove the current poster') : null, input('Caption', 'caption', d.caption, { maxlength: 300 })],
    read: async (f, d) => {
      const file = f.file.files[0]; const url = f.url.value.trim();
      const data = { caption: f.caption.value };
      if (file) data.mediaId = await uploadVideo(file, f.caption.value);
      else if (url) data.url = url;
      else if (d.mediaId) data.mediaId = d.mediaId;
      if (f.poster.files[0]) data.posterMediaId = await upload(f.poster.files[0], 'Video poster');
      else data.posterMediaId = file || f.dropPoster?.checked ? null : d.posterMediaId ?? null;
      return { data };
    } },
  audio: { label: 'Audio', build: (d) => [attached(d.mediaId, 'audio file'), fileInput('Audio file', 'file', 'audio/*'), input('Caption', 'caption', d.caption, { maxlength: 300 })],
    read: async (f, d) => ({ data: { mediaId: await asset('audio', f.file, d.mediaId, f.caption.value), caption: f.caption.value } }) },
  document: { label: 'Document', build: (d) => [attached(d.mediaId, 'PDF'), fileInput('PDF file', 'file', 'application/pdf,.pdf'), input('Link title', 'title', d.title, { maxlength: 160, required: true }), input('Caption', 'caption', d.caption, { maxlength: 300 })],
    read: async (f, d) => ({ data: { mediaId: await asset('document', f.file, d.mediaId, f.title.value), title: f.title.value, caption: f.caption.value } }) },
  model: { label: '3D model', build: (d) => [attached(d.mediaId, '3D model'), fileInput('glTF or GLB file', 'file', '.gltf,.glb,model/gltf+json,model/gltf-binary'), input('Alternative text', 'alt', d.alt, { maxlength: 300, required: true }), input('Caption', 'caption', d.caption, { maxlength: 300 })],
    read: async (f, d) => ({ data: { mediaId: await asset('model', f.file, d.mediaId, f.alt.value), alt: f.alt.value, caption: f.caption.value } }) },
  before_after: { label: 'Before / after', build: (d) => [thumb(d.beforeMediaId, 'Current before image'), fileInput('Before image', 'before', 'image/*'), thumb(d.afterMediaId, 'Current after image'), fileInput('After image', 'after', 'image/*'), input('Before alt', 'ba', d.beforeAlt, { maxlength: 300 }), input('After alt', 'aa', d.afterAlt, { maxlength: 300 }), input('Caption', 'caption', d.caption, { maxlength: 300 })],
    read: async (f, d) => ({ data: { beforeMediaId: await image(f.before, d.beforeMediaId, f.ba.value), afterMediaId: await image(f.after, d.afterMediaId, f.aa.value), beforeAlt: f.ba.value, afterAlt: f.aa.value, caption: f.caption.value } }) },
  code: { label: 'Code', build: (d) => [input('Language', 'language', d.language, { maxlength: 30 }), area('Code', 'code', d.code, 8), input('Caption', 'caption', d.caption, { maxlength: 200 })], read: (f) => ({ data: { language: f.language.value, code: f.code.value, caption: f.caption.value } }) },
  metrics: { label: 'Verified results', build: (d) => [area('One per line: label | value | source (required)', 'items', toLines(d.items, METRIC), 4)], read: (f, d) => ({ data: { items: listValue(f.items, d.items, METRIC) } }) },
  timeline: { label: 'Timeline', build: (d) => [area('One per line: label | text', 'items', toLines(d.items, STEP), 4)], read: (f, d) => ({ data: { items: listValue(f.items, d.items, STEP) } }) },
  quote: { label: 'Quote', build: (d) => [area('Quote', 'text', d.text, 3), input('Attribution', 'attribution', d.attribution, { maxlength: 120 })], read: (f) => ({ data: { text: f.text.value, attribution: f.attribution.value } }) },
  callout: { label: 'Callout', build: (d) => [h('label', {}, 'Tone', h('select', { name: 'tone' }, ['note', 'warning', 'success'].map((o) => h('option', { value: o, selected: o === d.tone }, o)))), area('Text', 'text', d.text, 3)], read: (f) => ({ data: { tone: f.tone.value, text: f.text.value } }) },
  architecture_diagram: { label: 'Architecture', build: (d) => [area('Components, one per line: id | label', 'nodes', toLines(d.nodes, NODE), 4), area('Connections, one per line: fromId | toId | label', 'edges', toLines(d.edges, EDGE), 4), input('Caption', 'caption', d.caption, { maxlength: 300 })],
    read: (f, d) => ({ data: { nodes: listValue(f.nodes, d.nodes, NODE), edges: listValue(f.edges, d.edges, EDGE), caption: f.caption.value } }) },
  link_list: { label: 'Links', build: (d) => [area('One per line: label | https://…', 'items', toLines(d.items, LINK), 4)], read: (f, d) => ({ data: { items: listValue(f.items, d.items, LINK) } }) },
};
