import zlib from 'node:zlib';

export function buildZip(files) {
  const locals = []; const cens = []; let off = 0;
  for (const f of files) {
    const name = Buffer.from(f.name); const data = Buffer.from(f.data ?? '');
    const method = f.method ?? 8; const comp = method === 8 ? zlib.deflateRawSync(data) : data;
    const crc = zlib.crc32(data);
    const csize = f.compressedSize ?? comp.length; const usize = f.uncompressedSize ?? data.length;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(f.flags ?? 0, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(csize, 18); lh.writeUInt32LE(usize, 22); lh.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6);
    cen.writeUInt16LE(f.flags ?? 0, 8); cen.writeUInt16LE(method, 10); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(csize, 20); cen.writeUInt32LE(usize, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(off, 42);
    locals.push(lh, name, comp); cens.push(cen, name); off += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(cens); const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(files.length, 8); eocd.writeUInt16LE(files.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
