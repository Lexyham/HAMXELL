export function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start; let end;
  if (m[1] === '') { const n = Number(m[2]); if (n === 0) return 'invalid'; start = Math.max(0, size - n); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (!Number.isSafeInteger(start) || start >= size || end < start) return 'invalid';
  return { start, end };
}

export function byteResponse(bytes, rangeHeader, headers) {
  const base = { ...headers, 'Accept-Ranges': 'bytes' };
  const r = parseRange(rangeHeader, bytes.length);
  if (r === 'invalid') return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${bytes.length}` } });
  if (!r) return new Response(bytes, { headers: { ...base, 'Content-Length': String(bytes.length) } });
  const part = bytes.subarray(r.start, r.end + 1);
  return new Response(part, { status: 206, headers: { ...base, 'Content-Range': `bytes ${r.start}-${r.end}/${bytes.length}`, 'Content-Length': String(part.length) } });
}
