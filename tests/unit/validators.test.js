import { describe, it, expect } from 'vitest';
import { sniffImage, sniffAudio, validatePdf, validateText, validateGltf, scanBuiltin, attachmentDisposition, FileRejected, GLTF_LIMITS } from '../../server/src/modules/media/validators.js';
import { validateBlock, mediaIdsOf } from '../../shared/validation/blocks.js';
import { makeGlb, pdf, png } from '../helpers.js';

const rejects = (fn, re) => { let err; try { fn(); } catch (e) { err = e; } expect(err).toBeInstanceOf(FileRejected); if (re) expect(err.message).toMatch(re); };

describe('sniffing', () => {
  it('recognises images and audio by signature, not by name', async () => {
    expect(sniffImage(await png())).toBe('image/png');
    expect(sniffImage(Buffer.from('GIF89a_____________'))).toBeNull();
    expect(sniffAudio(Buffer.from('ID3\x04\0\0\0\0\0\0\0\0\0'))).toBe('mp3');
    expect(sniffAudio(Buffer.from('RIFF\0\0\0\0WAVEfmt '))).toBe('wav');
    expect(sniffAudio(Buffer.from('OggS\0\x02\0\0\0\0\0\0'))).toBe('ogg');
    expect(sniffAudio(Buffer.from('<html>not audio at all</html>'))).toBeNull();
  });
});

describe('PDF validation', () => {
  it('accepts a plain PDF and counts pages', () => { expect(validatePdf(pdf()).pages).toBe(1); });
  it('rejects non-PDFs, truncated files, and a PDF hidden behind leading bytes', () => {
    rejects(() => validatePdf(Buffer.from('not a pdf, just some text padding padding')), /does not start/);
    rejects(() => validatePdf(Buffer.from('%PDF-1.4\n' + 'x'.repeat(100))), /truncated/);
    rejects(() => validatePdf(Buffer.concat([Buffer.from('MZ\0\0'), pdf()])), /does not start/);
  });
  it('rejects active content, including names written with #xx escapes', () => {
    rejects(() => validatePdf(pdf('/OpenAction<</S/JavaScript/JS(app.alert(1))>>')), /active or embedded/);
    rejects(() => validatePdf(pdf('/A<</S/#4Aava#53cript>>')), /JavaScript/);
    rejects(() => validatePdf(pdf('/Names<</EmbeddedFiles 9 0 R>>')), /EmbeddedFiles/);
    rejects(() => validatePdf(pdf('/Encrypt 5 0 R')), /encryption/);
  });
});

describe('text validation', () => {
  it('accepts UTF-8 text and rejects binary or control characters', () => {
    expect(validateText(Buffer.from('héllo\nwörld\t!')).chars).toBeGreaterThan(5);
    rejects(() => validateText(Buffer.from([0x68, 0x00, 0x69])), /control/);
    rejects(() => validateText(Buffer.from([0xff, 0xfe, 0xfd])), /UTF-8/);
  });
});

describe('glTF validation', () => {
  it('accepts a valid GLB and reports its shape', () => {
    const r = validateGltf(makeGlb());
    expect(r).toMatchObject({ format: 'glb', mimeType: 'model/gltf-binary' }); expect(r.stats.meshes).toBe(1);
  });
  it('accepts a self-contained .gltf with an embedded buffer', () => {
    const uri = `data:application/octet-stream;base64,${Buffer.alloc(36).toString('base64')}`;
    const r = validateGltf(Buffer.from(JSON.stringify(JSON.parse(makeGlbJson((j) => { j.buffers[0].uri = uri; return j; })))));
    expect(r).toMatchObject({ format: 'gltf', mimeType: 'model/gltf+json' });
  });
  it('rejects external resources, bad headers, oversize and unsafe extensions', () => {
    rejects(() => validateGltf(makeGlb((j) => { j.buffers.push({ byteLength: 4, uri: 'https://evil.example/x.bin' }); return j; })), /external or unsupported/);
    rejects(() => validateGltf(makeGlb((j) => { j.buffers.push({ byteLength: 4, uri: 'file:///etc/passwd' }); return j; })), /external or unsupported/);
    rejects(() => validateGltf(makeGlb((j) => { j.images = [{ uri: 'textures/a.png' }]; return j; })), /external or unsupported/);
    rejects(() => validateGltf(makeGlb((j) => { j.extensionsRequired = ['VENDOR_run_this']; return j; })), /unsupported extension/);
    rejects(() => validateGltf(makeGlb((j) => { j.asset.version = '1.0'; return j; })), /2\.0/);
    rejects(() => validateGltf(makeGlb((j) => { j.bufferViews[0].byteLength = 9999; return j; })), /outside its buffer/);
    rejects(() => validateGltf(makeGlb((j) => { j.accessors[0].bufferView = 7; return j; })), /missing bufferView/);
    rejects(() => validateGltf(makeGlb((j) => { j.nodes = Array.from({ length: GLTF_LIMITS.nodes + 1 }, () => ({})); return j; })), /too many nodes/);
    rejects(() => validateGltf(makeGlb(), { maxBytes: 50 }), /at most 50 bytes/);
  });
  it('rejects a GLB whose length header lies, truncated files and arbitrary data', () => {
    const g = makeGlb(); g.writeUInt32LE(g.length + 4, 8);
    rejects(() => validateGltf(g), /length header/);
    rejects(() => validateGltf(makeGlb().subarray(0, 30)), /length header|malformed|truncated/);
    rejects(() => validateGltf(Buffer.from('MZ' + 'x'.repeat(40))), /neither a GLB/);
    rejects(() => validateGltf(Buffer.from('{"asset": {"version": "2.0"}, broken'.padEnd(40))), /could not be parsed/);
  });
  it('rejects an embedded texture that is not really an image', () => {
    const bin = Buffer.concat([Buffer.alloc(36), Buffer.from('<script>alert(1)</script>')]);
    rejects(() => validateGltf(makeGlb((j) => { j.bufferViews.push({ buffer: 0, byteOffset: 36, byteLength: 25 }); j.images = [{ bufferView: 1, mimeType: 'image/png' }]; return j; }, { bin })), /not a PNG, JPEG or WebP/);
  });
});

describe('media blocks', () => {
  const id = 'fa4d35a7-9114-4ef3-a858-a260293d2c8f';

  it('validates audio, document and model block data and extracts media references', () => {
    const blocks = [
      ['audio', { mediaId: id, caption: 'Listen' }],
      ['document', { mediaId: id, title: 'Technical brief', caption: 'PDF' }],
      ['model', { mediaId: id, alt: 'A small triangular mesh', caption: 'Rotate in the viewer' }],
    ];
    for (const [type, data] of blocks) {
      expect(validateBlock(type, data)).toMatchObject({ ok: true, data });
      expect(mediaIdsOf(type, data)).toEqual([id]);
    }
  });

  it('requires a title for documents and useful alternative text for models', () => {
    expect(validateBlock('document', { mediaId: id }).ok).toBe(false);
    expect(validateBlock('model', { mediaId: id, alt: ' ' }).ok).toBe(false);
  });
});
function makeGlbJson(patch) { return JSON.stringify(patch({ asset: { version: '2.0' }, buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }], accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }] })); }

describe('built-in scan and download headers', () => {
  it('flags the EICAR test string and executables, passes ordinary bytes', () => {
    const eicar = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
    expect(scanBuiltin(Buffer.from(`hello ${eicar}`))).toMatchObject({ status: 'INFECTED', signature: 'EICAR-Test-File' });
    expect(scanBuiltin(Buffer.from('MZ\x90\0\x03')).status).toBe('INFECTED');
    expect(scanBuiltin(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1])).status).toBe('INFECTED');
    expect(scanBuiltin(Buffer.from('#!/bin/sh\nrm -rf /')).status).toBe('INFECTED');
    expect(scanBuiltin(pdf()).status).toBe('CLEAN');
  });
  it('builds a safe Content-Disposition', () => {
    const h = attachmentDisposition('re"po\r\nrt é.pdf');
    expect(h).not.toMatch(/[\r\n]/); expect(h).toMatch(/^attachment; filename="[^"]*"; filename\*=UTF-8''/); expect(h).toContain('%C3%A9');
  });
});
