import zlib from 'node:zlib';
import { inspectArchive, extractEntry, ArchiveError } from './archive.js';

const MAX_TEXT = 1_000_000;
const xmlDecode = (s) => s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, x) => {
  if (x[0] === '#') { const n = x[1].toLowerCase() === 'x' ? parseInt(x.slice(2), 16) : Number(x.slice(1)); return Number.isFinite(n) && n <= 0x10ffff ? String.fromCodePoint(n) : ''; }
  return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[x.toLowerCase()] ?? '';
});
const xmlText = (xml) => xmlDecode(xml
  .replace(/<w:tab\b[^>]*\/>|<text:tab\b[^>]*\/>/g, '\t')
  .replace(/<w:(?:br|cr)\b[^>]*\/>|<text:line-break\b[^>]*\/>/g, '\n')
  .replace(/<\/(?:w:p|a:p|text:p|text:h|row|table:table-row)>/g, '\n')
  .replace(/<[^>]*>/g, ' ')).replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);

function pdfString(raw) {
  let s = raw.replace(/\\([nrtbf()\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' })[c] ?? c)
    .replace(/\\([0-7]{1,3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\\r?\n/g, '');
  return s;
}
function decodePdfHex(hex) {
  const b = Buffer.from(hex.replace(/\s/g, ''), 'hex');
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) { let out = ''; for (let i = 2; i + 1 < b.length; i += 2) out += String.fromCharCode(b.readUInt16BE(i)); return out; }
  return b.toString('latin1');
}
function extractPdf(buf) {
  const source = buf.toString('latin1'); const streams = []; let inflatedTotal = 0; const re = /<<(.*?)>>\s*stream\r?\n([\s\S]*?)\r?\nendstream/g;
  for (const m of source.matchAll(re)) {
    let data = Buffer.from(m[2], 'latin1');
    if (/\/FlateDecode/.test(m[1])) { try { data = zlib.inflateSync(data, { maxOutputLength: 12 * 1024 * 1024 }); } catch { continue; } }
    else if (/\/Filter\b/.test(m[1])) continue;
    inflatedTotal += data.length; if (inflatedTotal > 12 * 1024 * 1024) throw new ArchiveError('DOCUMENT_TOO_LARGE', 'Expanded PDF content exceeds the extraction limit');
    if (streams.length >= 1000) throw new ArchiveError('DOCUMENT_TOO_COMPLEX', 'PDF contains too many content streams');
    streams.push(data.toString('latin1'));
  }
  const chunks = [];
  for (const stream of streams) {
    for (const block of stream.matchAll(/BT([\s\S]*?)ET/g)) {
      const t = block[1];
      for (const m of t.matchAll(/\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:.|\n)*?)\]\s*TJ|<([\da-f\s]+)>\s*Tj/g)) {
        if (m[1] !== undefined) chunks.push(pdfString(m[1]));
        else if (m[2] !== undefined) for (const p of m[2].matchAll(/\(((?:\\.|[^\\)])*)\)|<([\da-f\s]+)>/g)) chunks.push(p[1] !== undefined ? pdfString(p[1]) : decodePdfHex(p[2]));
        else chunks.push(decodePdfHex(m[3]));
      }
      chunks.push('\n');
    }
  }
  // eslint-disable-next-line no-control-regex -- control characters are matched on purpose
  return chunks.join('').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT);
}

function extractOffice(buf, ext) {
  const entries = inspectArchive(buf, { maxArchiveBytes: 20 * 1024 * 1024, maxEntries: 500, maxEntryBytes: 8 * 1024 * 1024, maxTotalBytes: 30 * 1024 * 1024, maxRatio: 150, ratioFloorBytes: 64 * 1024, maxDepth: 15, maxNameLength: 255 });
  const selected = ext === 'docx' ? entries.filter((e) => /^word\/(document|header\d*|footer\d*)\.xml$/i.test(e.name))
    : ext === 'odt' ? entries.filter((e) => e.name === 'content.xml')
      : ext === 'pptx' ? entries.filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
        : ext === 'xlsx' ? entries.filter((e) => /^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/i.test(e.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })) : [];
  if (!selected.length) throw new ArchiveError('DOCUMENT_CONTENT_MISSING', 'No supported document text was found');
  if (ext === 'xlsx') {
    const sharedEntry = selected.find((e) => /sharedStrings\.xml$/i.test(e.name));
    const sharedXml = sharedEntry ? extractEntry(buf, sharedEntry, { maxBytes: 8 * 1024 * 1024 }).toString('utf8') : '';
    const shared = [...sharedXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gi)].map((m) => xmlText(m[1]));
    return selected.filter((e) => /worksheets\/sheet\d+\.xml$/i.test(e.name)).map((e) => {
      const xml = extractEntry(buf, e, { maxBytes: 8 * 1024 * 1024 }).toString('utf8');
      const rows = [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/gi)].map((row) => [...row[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/gi)].map((cell) => {
        const attrs = cell[1], body = cell[2]; const type = attrs.match(/\bt=["']([^"']+)["']/i)?.[1]; const value = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/i)?.[1];
        if (type === 's' && value !== undefined) return shared[Number(value)] ?? ''; if (type === 'inlineStr') return xmlText(body); return value === undefined ? xmlText(body) : xmlDecode(value);
      }).join('\t')).join('\n');
      return `${e.name}\n${rows}`;
    }).join('\n\n').slice(0, MAX_TEXT);
  }
  return selected.map((e) => `${e.name}\n${xmlText(extractEntry(buf, e, { maxBytes: 8 * 1024 * 1024 }).toString('utf8'))}`).join('\n\n').slice(0, MAX_TEXT);
}

export function extractDocumentText(buffer, filename) {
  const ext = String(filename).split('.').pop().toLowerCase();
  if (['txt', 'md', 'csv', 'json', 'xml', 'yaml', 'yml', 'toml', 'ini', 'conf', 'env', 'html', 'htm', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs', 'php', 'sh', 'bash', 'sql', 'css', 'scss', 'rtf'].includes(ext)) {
    let text = buffer.toString('utf8');
    if (ext === 'html' || ext === 'htm' || ext === 'xml') text = xmlText(text.replace(/<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>/gi, ' '));
    if (ext === 'rtf') text = text.replace(/\\'[\da-f]{2}/gi, (x) => String.fromCharCode(parseInt(x.slice(2), 16))).replace(/\\[a-z]+-?\d* ?|[{}]/gi, ' ');
    // eslint-disable-next-line no-control-regex -- control characters are matched on purpose
    return text.replace(/\u0000/g, '').slice(0, MAX_TEXT);
  }
  if (ext === 'pdf') return extractPdf(buffer);
  if (['docx', 'odt', 'pptx', 'xlsx'].includes(ext)) return extractOffice(buffer, ext);
  throw new ArchiveError('DOCUMENT_UNSUPPORTED', 'Text extraction is not supported for this file type');
}

export function inspectZipBuffer(buffer) {
  return inspectArchive(buffer).map((e) => ({ name: e.name, size: e.uncompressedSize, compressedSize: e.compressedSize, isDir: e.isDir, method: e.method }));
}
export function extractZipEntryBuffer(buffer, entryName, maxBytes = 5 * 1024 * 1024) {
  const entries = inspectArchive(buffer);
  const entry = entries.find((e) => e.name === entryName);
  if (!entry) throw new ArchiveError('ENTRY_NOT_FOUND', 'Archive entry was not found');
  if (entry.isDir) throw new ArchiveError('IS_DIRECTORY', 'Select a file, not a directory');
  if (entry.uncompressedSize > maxBytes) throw new ArchiveError('ENTRY_TOO_LARGE', `Selected archive entry exceeds ${Math.ceil(maxBytes / 1024 / 1024)} MB`);
  return { name: entry.name, data: extractEntry(buffer, entry, { maxBytes }) };
}

export function extractZipTextEntry(buffer, entryName) {
  const { name, data } = extractZipEntryBuffer(buffer, entryName, 2 * 1024 * 1024);
  const ext = name.split('.').pop().toLowerCase();
  const textTypes = new Set(['txt','md','csv','json','xml','yaml','yml','toml','ini','conf','env','html','htm','js','mjs','ts','tsx','jsx','py','rb','go','rs','java','kt','swift','c','h','cpp','hpp','cs','php','sh','bash','sql','css','scss','rtf','pdf','docx','odt','pptx','xlsx']);
  if (!textTypes.has(ext)) throw new ArchiveError('DOCUMENT_UNSUPPORTED', 'This archive entry is not a supported text document');
  return extractDocumentText(data, name);
}
