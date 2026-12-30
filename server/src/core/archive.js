import zlib from 'node:zlib';

export class ArchiveError extends Error {
  constructor(code, message, details = []) { super(message); this.name = 'ArchiveError'; this.code = code; this.details = details; }
}

/** @type {Readonly<Record<string, number>>} */
export const DEFAULT_LIMITS = Object.freeze({
  maxArchiveBytes: 50 * 1024 * 1024, maxEntries: 2000, maxEntryBytes: 25 * 1024 * 1024, maxTotalBytes: 100 * 1024 * 1024,
  maxRatio: 100, ratioFloorBytes: 64 * 1024, maxDepth: 20, maxNameLength: 255,
});

const SIG_EOCD = 0x06054b50, SIG_CEN = 0x02014b50, SIG_LOC = 0x04034b50;

export function readCentralDirectory(buf, limits = DEFAULT_LIMITS) {
  if (buf.length > limits.maxArchiveBytes) throw new ArchiveError('ARCHIVE_TOO_LARGE', 'Archive is too large');
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === SIG_EOCD) { eocd = i; break; }
  if (eocd < 0) throw new ArchiveError('NOT_A_ZIP', 'Not a ZIP archive');
  const total = buf.readUInt16LE(eocd + 10), cdSize = buf.readUInt32LE(eocd + 12), cdOff = buf.readUInt32LE(eocd + 16);
  if (total === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) throw new ArchiveError('ZIP64_UNSUPPORTED', 'ZIP64 archives are not supported');
  if (total > limits.maxEntries) throw new ArchiveError('TOO_MANY_ENTRIES', `More than ${limits.maxEntries} entries`);
  if (cdOff + cdSize > eocd) throw new ArchiveError('CORRUPT', 'Central directory out of bounds');
  const entries = []; let p = cdOff; const end = cdOff + cdSize;
  for (let i = 0; i < total; i++) {
    if (p + 46 > end || buf.readUInt32LE(p) !== SIG_CEN) throw new ArchiveError('CORRUPT', 'Bad central directory entry');
    const versionMadeBy = buf.readUInt16LE(p + 4), flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10);
    const crc32 = buf.readUInt32LE(p + 16), compressedSize = buf.readUInt32LE(p + 20), uncompressedSize = buf.readUInt32LE(p + 24);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const externalAttrs = buf.readUInt32LE(p + 38), localHeaderOffset = buf.readUInt32LE(p + 42);
    if (p + 46 + nlen + elen + clen > end) throw new ArchiveError('CORRUPT', 'Entry overruns central directory');
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    const unixMode = (versionMadeBy >> 8) === 3 ? externalAttrs >>> 16 : 0;
    entries.push({ name, method, flags, crc32, compressedSize, uncompressedSize, localHeaderOffset,
      isDir: name.endsWith('/'), encrypted: (flags & 1) === 1, isSymlink: (unixMode & 0o170000) === 0o120000 });
    p += 46 + nlen + elen + clen;
  }
  return entries;
}

export function findProblems(entries, limits = DEFAULT_LIMITS) {
  const problems = []; const add = (code, entry, message) => problems.push({ code, entry, message });
  const seen = new Set(); let total = 0;
  for (const e of entries) {
    const n = e.name;
    if (n.includes('\0')) add('NULL_BYTE', n, 'Entry name contains a NUL byte');
    if (/\p{Cc}/u.test(n)) add('CONTROL_CHARS', n, 'Entry name contains control characters');
    if (n.includes('\uFFFD')) add('BAD_ENCODING', n, 'Entry name is not valid UTF-8');
    if (n.includes('\\')) add('BACKSLASH', n, 'Backslashes are not allowed in entry names');
    if (n.startsWith('/')) add('ABSOLUTE_PATH', n, 'Absolute paths are not allowed');
    if (/^[a-zA-Z]:/.test(n)) add('DRIVE_LETTER', n, 'Drive-letter paths are not allowed');
    const segs = n.normalize('NFC').split('/'); if (e.isDir) segs.pop();
    if (segs.some((s) => s === '..')) add('PATH_TRAVERSAL', n, 'Path traversal segment');
    if (segs.some((s) => s === '')) add('EMPTY_SEGMENT', n, 'Empty path segment');
    if (segs.length > limits.maxDepth) add('TOO_DEEP', n, `Deeper than ${limits.maxDepth} levels`);
    if (Buffer.byteLength(n) > limits.maxNameLength) add('NAME_TOO_LONG', n, 'Entry name is too long');
    const key = n.normalize('NFC').toLowerCase();
    if (seen.has(key)) add('DUPLICATE', n, 'Duplicate entry name'); seen.add(key);
    if (e.encrypted) add('ENCRYPTED', n, 'Encrypted entries are not supported');
    if (e.isSymlink) add('SYMLINK', n, 'Symbolic links are not allowed');
    if (e.method !== 0 && e.method !== 8) add('METHOD_UNSUPPORTED', n, `Compression method ${e.method} is not supported`);
    if (e.uncompressedSize > limits.maxEntryBytes) add('ENTRY_TOO_LARGE', n, 'Entry exceeds the per-file limit');
    if (e.uncompressedSize >= limits.ratioFloorBytes && e.uncompressedSize / Math.max(e.compressedSize, 1) > limits.maxRatio) add('COMPRESSION_RATIO', n, 'Suspicious compression ratio');
    total += e.uncompressedSize;
  }
  if (total > limits.maxTotalBytes) add('TOTAL_TOO_LARGE', null, 'Total uncompressed size exceeds the limit');
  return problems;
}

export function inspectArchive(buf, limits = DEFAULT_LIMITS) {
  const entries = readCentralDirectory(buf, limits);
  const problems = findProblems(entries, limits);
  if (problems.length) throw new ArchiveError('ARCHIVE_REJECTED', 'Archive failed safety checks', problems);
  return entries;
}

export function extractEntry(buf, entry, { maxBytes = DEFAULT_LIMITS.maxEntryBytes } = {}) {
  if (entry.isDir) return Buffer.alloc(0);
  const cap = Math.min(maxBytes, entry.uncompressedSize);
  const lho = entry.localHeaderOffset;
  if (!Number.isSafeInteger(lho) || lho < 0 || lho + 30 > buf.length || buf.readUInt32LE(lho) !== SIG_LOC) throw new ArchiveError('CORRUPT', 'Bad local header');
  const localFlags = buf.readUInt16LE(lho + 6), localMethod = buf.readUInt16LE(lho + 8);
  const localNameLength = buf.readUInt16LE(lho + 26), localExtraLength = buf.readUInt16LE(lho + 28);
  const headerEnd = lho + 30 + localNameLength + localExtraLength;
  if (headerEnd > buf.length || localMethod !== entry.method || (localFlags & 1) !== (entry.flags & 1)) throw new ArchiveError('CORRUPT', 'Local and central directory headers disagree');
  const localName = buf.toString('utf8', lho + 30, lho + 30 + localNameLength);
  if (localName !== entry.name) throw new ArchiveError('CORRUPT', 'Local entry name does not match central directory');
  const start = headerEnd;
  const end = start + entry.compressedSize;
  if (end > buf.length) throw new ArchiveError('CORRUPT', 'Entry data out of bounds');
  const raw = buf.subarray(start, end);
  let out;
  try { out = entry.method === 0 ? Buffer.from(raw) : zlib.inflateRawSync(raw, { maxOutputLength: Math.max(cap, 1) }); }
  catch (e) { throw new ArchiveError(e?.code === 'ERR_BUFFER_TOO_LARGE' ? 'SIZE_MISMATCH' : 'CORRUPT', 'Entry could not be inflated within its declared size'); }
  if (out.length !== entry.uncompressedSize || out.length > maxBytes) throw new ArchiveError('SIZE_MISMATCH', 'Entry size does not match its header');
  if (typeof zlib.crc32 === 'function' && zlib.crc32(out) !== entry.crc32) throw new ArchiveError('CRC_MISMATCH', 'Entry failed its checksum');
  return out;
}
