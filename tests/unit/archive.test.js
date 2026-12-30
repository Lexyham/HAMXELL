import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import { readCentralDirectory, inspectArchive, findProblems, extractEntry, ArchiveError, DEFAULT_LIMITS } from '../../server/src/core/archive.js';

function buildZip(files) {
  const locals = []; const cens = []; let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name); const data = Buffer.from(f.data ?? '');
    const method = f.method ?? 8; const comp = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = zlib.crc32(data);
    const csize = f.compressedSize ?? comp.length; const usize = f.uncompressedSize ?? data.length;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(f.flags ?? 0, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(csize, 18); lh.writeUInt32LE(usize, 22); lh.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(((f.symlink ? 3 : 0) << 8) | 20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(f.flags ?? 0, 8); cen.writeUInt16LE(method, 10); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(csize, 20); cen.writeUInt32LE(usize, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(f.symlink ? (0o120777 << 16) >>> 0 : 0, 38); cen.writeUInt32LE(off, 42);
    locals.push(lh, name, comp); cens.push(cen, name); off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(cens); const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
const codes = (buf, limits) => findProblems(readCentralDirectory(buf, limits), limits).map((p) => p.code);

const PY_ZIP = Buffer.from('UEsDBBQAAAAIAPE1k11XRRXyGgAAAF8CAAAJAAAAUkVBRE1FLm1kU1ZwSc3N58pIzcnJVyjPL8pJGWWPsqnGBgBQSwMEFAAAAAgA8TWTXX8i568UAAAAEgAAAAwAAABzcmMvaW5kZXguanNLzs8rzs9J1cvJT9dQyshU0uQCAFBLAwQUAAAACADxNZNdAAAAAAIAAAAAAAAABQAAAGRvY3MvAwBQSwECFAMUAAAACADxNZNdV0UV8hoAAABfAgAACQAAAAAAAAAAAAAAgAEAAAAAUkVBRE1FLm1kUEsBAhQDFAAAAAgA8TWTXX8i568UAAAAEgAAAAwAAAAAAAAAAAAAAIABQQAAAHNyYy9pbmRleC5qc1BLAQIUAxQAAAAIAPE1k10AAAAAAgAAAAAAAAAFAAAAAAAAAAAAEAD9QX8AAABkb2NzL1BLBQYAAAAAAwADAKQAAACkAAAAAAA=', 'base64');

describe('reading real archives', () => {
  it('parses a zip made by another encoder and extracts verified content', () => {
    const entries = inspectArchive(PY_ZIP);
    expect(entries.map((e) => e.name)).toEqual(['README.md', 'src/index.js', 'docs/']);
    expect(extractEntry(PY_ZIP, entries[1]).toString()).toBe('console.log("hi")\n');
    expect(extractEntry(PY_ZIP, entries[0]).toString().startsWith('# Demo')).toBe(true);
  });
  it('rejects non-zip and truncated input', () => {
    expect(() => readCentralDirectory(Buffer.from('definitely not a zip file at all'))).toThrow();
    expect(() => readCentralDirectory(PY_ZIP.subarray(0, 60))).toThrow();
  });
});

describe('hostile archives are rejected before any inflation', () => {
  it.each([
    ['../evil.sh', 'PATH_TRAVERSAL'], ['a/../../evil', 'PATH_TRAVERSAL'], ['/etc/passwd', 'ABSOLUTE_PATH'], ['C:/Windows/x', 'DRIVE_LETTER'],
    ['..\\evil', 'BACKSLASH'], ['ok/\x07bell', 'CONTROL_CHARS'], ['a//b', 'EMPTY_SEGMENT'],
  ])('flags %j as %s', (name, code) => expect(codes(buildZip([{ name, data: 'x' }]))).toContain(code));
  it('flags symlinks, encrypted entries and unsupported methods', () => {
    expect(codes(buildZip([{ name: 'link', data: '/etc/passwd', symlink: true }]))).toContain('SYMLINK');
    expect(codes(buildZip([{ name: 'a', data: 'x', flags: 1 }]))).toContain('ENCRYPTED');
    expect(codes(buildZip([{ name: 'a', data: 'x', method: 12 }]))).toContain('METHOD_UNSUPPORTED');
  });
  it('flags duplicate names (case-insensitive)', () => expect(codes(buildZip([{ name: 'A.txt', data: '1' }, { name: 'a.TXT', data: '2' }]))).toContain('DUPLICATE'));
  it('flags excessive depth and name length', () => {
    expect(codes(buildZip([{ name: `${'d/'.repeat(25)}f`, data: 'x' }]))).toContain('TOO_DEEP');
    expect(codes(buildZip([{ name: 'n'.repeat(300), data: 'x' }]))).toContain('NAME_TOO_LONG');
  });
  it('flags a decompression bomb by ratio without inflating it', () => {
    const bomb = buildZip([{ name: 'zeros.txt', data: Buffer.alloc(5 * 1024 * 1024) }]);
    expect(bomb.length < 20000).toBe(true);
    expect(codes(bomb)).toContain('COMPRESSION_RATIO');
  });
  it('enforces entry-count, per-file and total limits', () => {
    const tiny = { ...DEFAULT_LIMITS, maxEntries: 2, maxEntryBytes: 10, maxTotalBytes: 15 };
    expect(() => readCentralDirectory(buildZip([{ name: 'a', data: '1' }, { name: 'b', data: '2' }, { name: 'c', data: '3' }]), tiny)).toThrow();
    expect(codes(buildZip([{ name: 'a', data: Buffer.alloc(11, 1) }]), tiny)).toContain('ENTRY_TOO_LARGE');
    expect(codes(buildZip([{ name: 'a', data: Buffer.alloc(9, 1) }, { name: 'b', data: Buffer.alloc(9, 2) }]), tiny)).toContain('TOTAL_TOO_LARGE');
  });
  it('inspectArchive throws ArchiveError with the problem list', () => {
    try { inspectArchive(buildZip([{ name: '../x', data: 'x' }])); throw new Error('should have thrown'); }
    catch (e) { expect(e instanceof ArchiveError).toBe(true); expect(e.code).toBe('ARCHIVE_REJECTED'); expect(e.details[0].code).toBe('PATH_TRAVERSAL'); }
  });
});

describe('extraction defends against lying headers', () => {
  it('refuses an entry whose real size exceeds the size it declared', () => {
    const real = Buffer.alloc(100_000, 65);
    const zip = buildZip([{ name: 'liar.txt', data: real, uncompressedSize: 10 }]);
    const [entry] = readCentralDirectory(zip);
    expect(() => extractEntry(zip, entry)).toThrow();
  });
  it('detects corrupted content via CRC', () => {
    const zip = buildZip([{ name: 'a.txt', data: 'hello world', method: 0 }]);
    const [entry] = readCentralDirectory(zip); const bad = Buffer.from(zip); bad[30 + 5] ^= 0xff;
    expect(() => extractEntry(bad, entry)).toThrow();
    expect(extractEntry(zip, entry).toString()).toBe('hello world');
  });
  it('respects the caller maxBytes', () => {
    const zip = buildZip([{ name: 'a.txt', data: Buffer.alloc(1000, 1) }]); const [entry] = readCentralDirectory(zip);
    expect(() => extractEntry(zip, entry, { maxBytes: 100 })).toThrow();
  });
});
