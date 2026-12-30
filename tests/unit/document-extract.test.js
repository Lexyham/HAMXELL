import { describe, it, expect } from 'vitest';
import zlib from 'node:zlib';
import { extractDocumentText, inspectZipBuffer, extractZipTextEntry, extractZipEntryBuffer } from '../../server/src/core/document-extract.js';

function zip(files) {
  const local = []; const central = []; let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name); const data = Buffer.from(file.data); const compressed = zlib.deflateRawSync(data); const crc = zlib.crc32(data);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 6); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(compressed.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50); cd.writeUInt16LE((3 << 8) | 20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 8); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(compressed.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(name.length, 28); cd.writeUInt32LE(offset, 42);
    local.push(lh, name, compressed); central.push(cd, name); offset += lh.length + name.length + compressed.length;
  }
  const dir = Buffer.concat(central); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, dir, end]);
}

describe('Vault document extraction', () => {
  it('extracts plain text and preserves line breaks', () => expect(extractDocumentText(Buffer.from('first\nsecond'), 'notes.txt')).toBe('first\nsecond'));
  it('extracts text from simple PDF text operators', () => {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 42 >>\nstream\nBT (Hello Vault) Tj ET\nendstream\nendobj\n%%EOF');
    expect(extractDocumentText(pdf, 'note.pdf')).toContain('Hello Vault');
  });
  it('extracts DOCX main document XML from a safe ZIP container', () => {
    const docx = zip([{ name: 'word/document.xml', data: '<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>Vault document</w:t></w:r></w:p></w:body></w:document>' }]);
    expect(extractDocumentText(docx, 'note.docx')).toContain('Vault document');
  });
  it('resolves shared-string cells while extracting XLSX text', () => {
    const xlsx = zip([
      { name: 'xl/sharedStrings.xml', data: '<sst><si><t>Revenue</t></si><si><t>125</t></si></sst>' },
      { name: 'xl/worksheets/sheet1.xml', data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row></sheetData></worksheet>' },
    ]);
    expect(extractDocumentText(xlsx, 'report.xlsx')).toContain('Revenue\t125');
  });
  it('lists ZIP entries and extracts only a selected text file', () => {
    const archive = zip([{ name: 'docs/readme.md', data: '# Hello\nVault' }, { name: 'bin/image.png', data: 'not really an image' }]);
    expect(inspectZipBuffer(archive).map((e) => e.name)).toEqual(['docs/readme.md', 'bin/image.png']);
    expect(extractZipTextEntry(archive, 'docs/readme.md')).toContain('# Hello');
    expect(() => extractZipTextEntry(archive, 'bin/image.png')).toThrow();
    expect(extractZipEntryBuffer(archive, 'bin/image.png').data.toString()).toBe('not really an image');
  });
});
