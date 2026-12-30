// Pure, dependency-free file validators shared by media uploads and inquiry attachments.
// Every check works on the bytes, never on the file name or the client's Content-Type.

export class FileRejected extends Error {
  /** @param {string} message */
  constructor(message) { super(message); this.name = 'FileRejected'; }
}

const ascii = (buf, from, to) => buf.subarray(from, to).toString('latin1');

/** @returns {'image/png'|'image/jpeg'|'image/webp'|null} */
export function sniffImage(buf) {
  if (buf.length > 12 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/** First-pass container check. ffprobe makes the real decision (no video track, readable duration). */
export function sniffAudio(buf) {
  if (buf.length < 12) return null;
  if (ascii(buf, 0, 3) === 'ID3') return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0 && (buf[1] & 0x06) !== 0) return 'mp3';
  if (ascii(buf, 0, 4) === 'OggS') return 'ogg';
  if (ascii(buf, 0, 4) === 'fLaC') return 'flac';
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WAVE') return 'wav';
  if (buf.length > 16 && ascii(buf, 4, 8) === 'ftyp') return 'm4a';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  return null;
}

// Name tokens that make a PDF do something when opened. Names may be written with #xx escapes, so they are decoded first.
const PDF_ACTIVE = /\/(JavaScript|JS|Launch|OpenAction|AA|EmbeddedFile|EmbeddedFiles|RichMedia|XFA|SubmitForm|ImportData|GoToR|GoToE|Encrypt)(?![A-Za-z0-9])/;

/**
 * Structural PDF check. It cannot see inside compressed object streams, so it is a filter, not a guarantee:
 * PDFs are always delivered as a download with a sandboxing CSP and `nosniff`.
 * @param {Buffer} buf
 */
export function validatePdf(buf) {
  if (buf.length < 32) throw new FileRejected('The PDF is empty or truncated');
  if (!/^%PDF-[12]\.\d/.test(ascii(buf, 0, 8))) throw new FileRejected('The file does not start like a PDF');
  if (!ascii(buf, Math.max(0, buf.length - 2048), buf.length).includes('%%EOF')) throw new FileRejected('The PDF is truncated (no end-of-file marker)');
  const text = ascii(buf, 0, buf.length).replace(/#([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
  const hit = PDF_ACTIVE.exec(text);
  if (hit) throw new FileRejected(`The PDF contains ${hit[1] === 'Encrypt' ? 'encryption' : 'active or embedded content'} (${hit[1]}) and cannot be accepted`);
  return { pages: (text.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length };
}

/** Plain text: valid UTF-8, no NUL or other control characters. */
export function validateText(buf) {
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { throw new FileRejected('The text file is not valid UTF-8'); }
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(s)) throw new FileRejected('The text file contains control characters');
  return { chars: s.length };
}

export const GLTF_LIMITS = Object.freeze({ nodes: 10_000, meshes: 2_000, materials: 1_000, textures: 256, images: 128, accessors: 20_000, bufferViews: 20_000, buffers: 8, animations: 100, scenes: 16 });
// Extensions that only reshape data the viewer already understands. Anything else that is *required* is refused.
export const GLTF_SAFE_REQUIRED = new Set(['KHR_materials_unlit', 'KHR_texture_transform', 'KHR_materials_emissive_strength', 'KHR_lights_punctual', 'KHR_mesh_quantization', 'KHR_materials_ior', 'KHR_materials_specular', 'KHR_materials_clearcoat', 'KHR_materials_sheen', 'KHR_materials_transmission', 'KHR_materials_volume']);
const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function dataUri(uri, allowed) {
  const m = /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/i.exec(uri);
  if (!m || !allowed.has(m[1].toLowerCase())) throw new FileRejected('The model refers to an external or unsupported resource; only embedded data is accepted');
  return Buffer.from(m[2], 'base64');
}

/**
 * glTF 2.0 validation for .glb (binary) and self-contained .gltf (JSON with embedded data: buffers).
 * It parses structure and limits; it does not render. External files and URLs are always refused.
 * @param {Buffer} buf
 * @param {{ maxBytes?: number }} [o]
 * @returns {{ format: 'glb'|'gltf', mimeType: string, stats: Record<string, number> }}
 */
export function validateGltf(buf, { maxBytes = 15 * 1024 * 1024 } = {}) {
  if (buf.length < 20) throw new FileRejected('The model file is empty or truncated');
  if (buf.length > maxBytes) throw new FileRejected(`The model must be at most ${maxBytes} bytes`);
  let json; let bin = null; let format;
  try {
    if (ascii(buf, 0, 4) === 'glTF') {
      format = 'glb';
      if (buf.readUInt32LE(4) !== 2) throw new FileRejected('Only glTF 2.0 binary files are accepted');
      if (buf.readUInt32LE(8) !== buf.length) throw new FileRejected('The GLB length header does not match the file size');
      let off = 12; const chunks = [];
      while (off < buf.length) {
        if (off + 8 > buf.length) throw new FileRejected('The GLB has a truncated chunk header');
        const len = buf.readUInt32LE(off); const type = buf.readUInt32LE(off + 4);
        if (len % 4 !== 0 || off + 8 + len > buf.length) throw new FileRejected('The GLB has a malformed chunk');
        chunks.push({ type, data: buf.subarray(off + 8, off + 8 + len) }); off += 8 + len;
      }
      if (chunks.length < 1 || chunks.length > 2 || chunks[0].type !== 0x4e4f534a || (chunks[1] && chunks[1].type !== 0x004e4942)) throw new FileRejected('The GLB must hold one JSON chunk and at most one binary chunk');
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(chunks[0].data));
      bin = chunks[1]?.data ?? null;
    } else if (buf[0] === 0x7b || /^\s*\{/.test(ascii(buf, 0, 64))) {
      format = 'gltf';
      json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf));
    } else throw new FileRejected('The file is neither a GLB nor a glTF document');
  } catch (e) {
    if (e instanceof FileRejected) throw e;
    throw new FileRejected('The model could not be parsed');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new FileRejected('The glTF document is not an object');
  if (typeof json.asset?.version !== 'string' || !json.asset.version.startsWith('2.')) throw new FileRejected('Only glTF 2.0 is accepted');
  const arr = (k) => { const v = json[k]; if (v === undefined) return []; if (!Array.isArray(v)) throw new FileRejected(`glTF "${k}" must be a list`); return v; };
  const stats = {};
  for (const [k, max] of Object.entries(GLTF_LIMITS)) { const n = arr(k).length; stats[k] = n; if (n > max) throw new FileRejected(`The model has too many ${k} (limit ${max})`); }
  for (const ext of arr('extensionsRequired')) if (!GLTF_SAFE_REQUIRED.has(ext)) throw new FileRejected(`The model requires an unsupported extension (${String(ext).slice(0, 60)})`);

  const buffers = arr('buffers'); const views = arr('bufferViews'); const images = arr('images');
  const sizes = buffers.map((b, i) => {
    if (!b || !Number.isInteger(b.byteLength) || b.byteLength < 0) throw new FileRejected('A buffer has no valid byteLength');
    if (b.uri === undefined) {
      if (format !== 'glb' || i !== 0 || !bin) throw new FileRejected('The model refers to an external buffer; only embedded data is accepted');
      if (b.byteLength > bin.length || bin.length - b.byteLength > 3) throw new FileRejected('The binary chunk does not match the buffer length');
      return b.byteLength;
    }
    const bytes = dataUri(String(b.uri), new Set(['application/octet-stream', 'application/gltf-buffer']));
    if (bytes.length < b.byteLength) throw new FileRejected('An embedded buffer is shorter than declared');
    return b.byteLength;
  });
  views.forEach((v) => {
    if (!v || !Number.isInteger(v.buffer) || v.buffer < 0 || v.buffer >= buffers.length) throw new FileRejected('A bufferView points at a missing buffer');
    const off = v.byteOffset ?? 0;
    if (!Number.isInteger(v.byteLength) || !Number.isInteger(off) || off < 0 || v.byteLength < 0 || off + v.byteLength > sizes[v.buffer]) throw new FileRejected('A bufferView reaches outside its buffer');
  });
  arr('accessors').forEach((a) => { if (a?.bufferView !== undefined && (!Number.isInteger(a.bufferView) || a.bufferView < 0 || a.bufferView >= views.length)) throw new FileRejected('An accessor points at a missing bufferView'); });
  images.forEach((img) => {
    let bytes;
    if (img?.uri !== undefined) bytes = dataUri(String(img.uri), IMAGE_MIMES);
    else if (Number.isInteger(img?.bufferView) && views[img.bufferView]) {
      const v = views[img.bufferView];
      if (!IMAGE_MIMES.has(String(img.mimeType))) throw new FileRejected('An embedded texture has an unsupported type');
      if (format === 'glb' && bin && v.buffer === 0) bytes = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
      else if (v.buffer !== 0 || format !== 'glb') bytes = null;
    } else throw new FileRejected('A texture image has no embedded data');
    if (bytes && !sniffImage(bytes)) throw new FileRejected('An embedded texture is not a PNG, JPEG or WebP image');
  });
  return { format, mimeType: format === 'glb' ? 'model/gltf-binary' : 'model/gltf+json', stats };
}

// ---- malware screening ---------------------------------------------------------------------------------------
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
/** @type {[string, Buffer][]} */
const EXEC_MAGIC = [
  ['Windows executable', Buffer.from('MZ')], ['ELF executable', Buffer.from([0x7f, 0x45, 0x4c, 0x46])],
  ['Mach-O executable', Buffer.from([0xfe, 0xed, 0xfa, 0xce])], ['Mach-O executable', Buffer.from([0xfe, 0xed, 0xfa, 0xcf])],
  ['Mach-O executable', Buffer.from([0xce, 0xfa, 0xed, 0xfe])], ['Mach-O executable', Buffer.from([0xcf, 0xfa, 0xed, 0xfe])],
  ['Java class or universal binary', Buffer.from([0xca, 0xfe, 0xba, 0xbe])], ['script', Buffer.from('#!')],
];

/**
 * Built-in screening that needs no external engine: the EICAR test signature, executables hiding behind a
 * document or image name, and PDF active content. It supplements a real scanner (see clamav.js), never replaces it.
 * @returns {{ status: 'CLEAN'|'INFECTED', engine: 'builtin', signature?: string }}
 */
export function scanBuiltin(buf) {
  if (buf.includes(EICAR)) return { status: 'INFECTED', engine: 'builtin', signature: 'EICAR-Test-File' };
  for (const [name, magic] of EXEC_MAGIC) if (buf.length >= magic.length && buf.subarray(0, magic.length).equals(magic)) return { status: 'INFECTED', engine: 'builtin', signature: `Heuristic.${String(name).replace(/\W+/g, '-')}` };
  return { status: 'CLEAN', engine: 'builtin' };
}

/** `attachment; filename="ascii"; filename*=UTF-8''encoded` with header-injection characters removed. */
export function attachmentDisposition(name) {
  // eslint-disable-next-line no-control-regex
  const clean = String(name ?? 'download').replace(/[\u0000-\u001f\u007f"\\/]/g, '').trim() || 'download';
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}
