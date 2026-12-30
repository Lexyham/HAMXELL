// Just enough of the PostgreSQL wire protocol (trust auth, text format) to run SQL services where `pg` is not installed.
import net from 'node:net';

const msg = (type, body) => { const h = Buffer.alloc(type ? 5 : 4); if (type) h.write(type); h.writeInt32BE(body.length + 4, type ? 1 : 0); return Buffer.concat([h, body]); };
const cstr = (s) => Buffer.from(`${s}\0`);
const int = (n, size) => { const b = Buffer.alloc(size); b.writeIntBE(n, 0, size); return b; };
const decode = (oid, v) => (oid === 16 ? v === 't' : [21, 23, 26].includes(oid) ? Number(v) : [114, 3802].includes(oid) ? JSON.parse(v) : oid === 1184 ? new Date(v.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')) : v);

async function connect({ path, database, user = 'postgres' }) {
  const sock = net.connect(path);
  let buf = Buffer.alloc(0); let current = null;
  const run = (bytes) => new Promise((resolve, reject) => { current = { resolve, reject, fields: [], rows: [], error: null }; sock.write(bytes); });
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 5 && buf.length >= buf.readInt32BE(1) + 1) {
      const type = String.fromCharCode(buf[0]); const body = buf.subarray(5, buf.readInt32BE(1) + 1); buf = buf.subarray(buf.readInt32BE(1) + 1);
      if (type === 'T') {
        let o = 2; current.fields = [];
        for (let i = 0; i < body.readInt16BE(0); i++) { const end = body.indexOf(0, o); current.fields.push({ name: body.toString('utf8', o, end), oid: body.readInt32BE(end + 7) }); o = end + 19; }
      } else if (type === 'D') {
        let o = 2; const row = {};
        for (const f of current.fields) { const n = body.readInt32BE(o); o += 4; row[f.name] = n < 0 ? null : decode(f.oid, body.toString('utf8', o, o + n)); o += Math.max(0, n); }
        current.rows.push(row);
      } else if (type === 'E') {
        const parts = Object.fromEntries(body.toString().split('\0').filter(Boolean).map((p) => [p[0], p.slice(1)]));
        current.error = Object.assign(new Error(parts.M), { code: parts.C });
      } else if (type === 'Z') { if (current.error) current.reject(current.error); else current.resolve({ rows: current.rows }); }
    }
  });
  await new Promise((r, j) => { sock.once('connect', r); sock.once('error', j); });
  await run(msg('', Buffer.concat([int(196608, 4), cstr('user'), cstr(user), cstr('database'), cstr(database), Buffer.from([0])])));
  let chain = Promise.resolve();
  return {
    query(text, params = []) {
      const values = params.map((p) => { if (p === null || p === undefined) return int(-1, 4); const v = Buffer.from(p instanceof Date ? p.toISOString() : String(p)); return Buffer.concat([int(v.length, 4), v]); });
      const go = () => run(Buffer.concat([msg('P', Buffer.concat([cstr(''), cstr(text), int(0, 2)])), msg('B', Buffer.concat([cstr(''), cstr(''), int(0, 2), int(values.length, 2), ...values, int(0, 2)])), msg('D', Buffer.concat([Buffer.from('P'), cstr('')])), msg('E', Buffer.concat([cstr(''), int(0, 4)])), msg('S', Buffer.alloc(0))]));
      const out = chain.then(go); chain = out.catch(() => {}); return out;
    },
    end() { sock.end(); },
  };
}

export async function createPool(options) {
  const idle = []; const all = []; const waiting = [];
  for (let i = 0; i < 6; i++) { const c = await connect(options); all.push(c); idle.push(c); }
  const acquire = () => (idle.length ? Promise.resolve(idle.pop()) : new Promise((r) => waiting.push(r)));
  const release = (c) => { const next = waiting.shift(); if (next) next(c); else idle.push(c); };
  return {
    async query(text, params) { const c = await acquire(); try { return await c.query(text, params); } finally { release(c); } },
    async connect() { const c = await acquire(); return { query: (t, p) => c.query(t, p), release: () => release(c) }; },
    end() { all.forEach((c) => c.end()); },
  };
}
